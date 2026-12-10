-- ============================================================
-- EJECUTAR ESTE SQL EN SUPABASE → SQL Editor
-- Índice de la unidad compartida "Conducto Archivos" (Google Drive).
-- El CRM busca aquí (milisegundos) y la API de Drive sólo se usa para mantenerlo al día.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS drive_archivos (
  id              TEXT PRIMARY KEY,                -- id del archivo en Drive
  nombre          TEXT NOT NULL,
  mime_type       TEXT NOT NULL,
  es_carpeta      BOOLEAN NOT NULL DEFAULT FALSE,
  padre_id        TEXT,                            -- NULL = está en la raíz de la unidad
  ruta            TEXT NOT NULL DEFAULT '',        -- carpeta donde vive: "ROCIO / Clientes / Juan"
  tamano          BIGINT,
  modificado_en   TIMESTAMPTZ,
  modificado_por  TEXT,
  enlace          TEXT,
  -- Minúsculas y sin acentos (igual que normalizarBusqueda en lib/busqueda.ts).
  busqueda        TEXT GENERATED ALWAYS AS (
    lower(translate(nombre || ' ' || ruta, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'))
  ) STORED,
  sincronizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_drive_archivos_busqueda ON drive_archivos USING GIN (busqueda gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_drive_archivos_padre ON drive_archivos (padre_id);
CREATE INDEX IF NOT EXISTS idx_drive_archivos_modificado ON drive_archivos (modificado_en DESC);
-- Sólo carpetas (≈41 mil filas): buscarlas por nombre y recorrerlas por id sin leer toda la tabla.
CREATE INDEX IF NOT EXISTS idx_drive_carpetas_nombre ON drive_archivos (nombre) WHERE es_carpeta;
CREATE INDEX IF NOT EXISTS idx_drive_carpetas_id ON drive_archivos (id) WHERE es_carpeta;

-- Una sola fila: hasta dónde va la sincronización.
CREATE TABLE IF NOT EXISTS drive_sync_estado (
  id                 INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  drive_id           TEXT,
  pagina_inicial     TEXT,         -- pageToken del listado completo (se reanuda si se corta)
  token_cambios      TEXT,         -- startPageToken de la API de cambios
  completo           BOOLEAN NOT NULL DEFAULT FALSE,
  ultima_sync        TIMESTAMPTZ,
  en_curso_desde     TIMESTAMPTZ   -- candado para que no corran dos a la vez
);
INSERT INTO drive_sync_estado (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- Recalcula la ruta de cada archivo a partir de sus carpetas. Sólo toca las filas que cambian.
CREATE OR REPLACE FUNCTION drive_recalcular_rutas() RETURNS VOID LANGUAGE sql AS $$
  WITH RECURSIVE carpetas(id, camino) AS (
    SELECT id, nombre FROM drive_archivos WHERE es_carpeta AND padre_id IS NULL
    UNION ALL
    SELECT h.id, c.camino || ' / ' || h.nombre
    FROM drive_archivos h JOIN carpetas c ON h.padre_id = c.id
    WHERE h.es_carpeta
  )
  UPDATE drive_archivos d SET ruta = c.camino
  FROM carpetas c
  WHERE d.padre_id = c.id AND d.ruta IS DISTINCT FROM c.camino;

  UPDATE drive_archivos SET ruta = '' WHERE padre_id IS NULL AND ruta <> '';
$$;

-- Igual, pero sólo dentro de las carpetas indicadas (se usa al renombrar o mover una carpeta).
-- La ruta de esas carpetas ya debe estar al día.
CREATE OR REPLACE FUNCTION drive_recalcular_subarbol(carpetas TEXT[]) RETURNS VOID LANGUAGE sql AS $$
  WITH RECURSIVE arbol(id, camino) AS (
    SELECT id, CASE WHEN ruta = '' THEN nombre ELSE ruta || ' / ' || nombre END
    FROM drive_archivos WHERE id = ANY(carpetas) AND es_carpeta
    UNION ALL
    SELECT h.id, a.camino || ' / ' || h.nombre
    FROM drive_archivos h JOIN arbol a ON h.padre_id = a.id
    WHERE h.es_carpeta
  )
  UPDATE drive_archivos d SET ruta = a.camino
  FROM arbol a
  WHERE d.padre_id = a.id AND d.ruta IS DISTINCT FROM a.camino;
$$;

-- Búsqueda: cada palabra debe estar en el nombre o en la carpeta, y al menos una en el nombre
-- (así "axa" no devuelve las decenas de miles de archivos que sólo viven en una carpeta AXA).
CREATE OR REPLACE FUNCTION drive_normalizar(texto TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(translate(texto, 'ÁÉÍÓÚÜÑáéíóúüñ', 'AEIOUUNaeiouun'))
$$;

CREATE INDEX IF NOT EXISTS idx_drive_archivos_nombre ON drive_archivos USING GIN (drive_normalizar(nombre) gin_trgm_ops);

-- `terminos` llegan normalizados y sin % ni _ (lib/drive-indice.ts).
CREATE OR REPLACE FUNCTION drive_buscar(terminos TEXT[], limite INT DEFAULT 80)
RETURNS SETOF drive_archivos LANGUAGE plpgsql STABLE AS $$
DECLARE
  en_todo TEXT := '';
  en_nombre TEXT := 'FALSE';
  termino TEXT;
BEGIN
  FOREACH termino IN ARRAY terminos LOOP
    en_todo := en_todo || format(' AND busqueda LIKE %L', '%' || termino || '%');
    en_nombre := en_nombre || format(' OR drive_normalizar(nombre) LIKE %L', '%' || termino || '%');
  END LOOP;
  RETURN QUERY EXECUTE 'SELECT * FROM drive_archivos WHERE TRUE' || en_todo || ' AND (' || en_nombre || ')'
    || ' ORDER BY es_carpeta DESC, modificado_en DESC NULLS LAST LIMIT ' || least(greatest(limite, 1), 200);
END
$$;

-- Sólo el servidor (llave service_role) lee y escribe: sin políticas, el navegador no tiene acceso.
ALTER TABLE drive_archivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE drive_sync_estado ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- Clientes ↔ carpetas de Drive
-- confirmado: es su carpeta · sugerido: falta que alguien lo confirme · descartado: no es (no se vuelve a sugerir)
-- ============================================================
CREATE TABLE IF NOT EXISTS cliente_carpetas_drive (
  cliente_id      UUID NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  carpeta_id      TEXT NOT NULL,
  estado          TEXT NOT NULL DEFAULT 'sugerido' CHECK (estado IN ('confirmado', 'sugerido', 'descartado')),
  origen          TEXT NOT NULL CHECK (origen IN ('nombre', 'palabras', 'poliza', 'manual')),
  detalle         TEXT,
  actualizado_por TEXT,
  actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (cliente_id, carpeta_id)
);
CREATE INDEX IF NOT EXISTS idx_cliente_carpetas_drive_carpeta ON cliente_carpetas_drive (carpeta_id);
ALTER TABLE cliente_carpetas_drive ENABLE ROW LEVEL SECURITY;
