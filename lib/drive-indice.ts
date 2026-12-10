import type { SupabaseClient } from '@supabase/supabase-js'
import { terminosBusqueda } from './busqueda'
import { MIME_CARPETA, idUnidadDrive, listarCambios, listarPagina, tokenInicialCambios, type ArchivoDrive } from './google-drive'

/**
 * Índice de la unidad compartida en Supabase (tabla drive_archivos, ver supabase-drive.sql).
 * La primera vez se lista toda la unidad (se reanuda por partes si no alcanza el tiempo);
 * después sólo se piden los cambios, que normalmente es una sola llamada a Drive.
 */

export interface FilaDrive {
  id: string
  nombre: string
  mime_type: string
  es_carpeta: boolean
  padre_id: string | null
  tamano: number | null
  modificado_en: string | null
  modificado_por: string | null
  enlace: string | null
}

export interface ArchivoIndice extends FilaDrive {
  ruta: string
}

export const COLUMNAS_INDICE = 'id, nombre, mime_type, es_carpeta, padre_id, ruta, tamano, modificado_en, modificado_por, enlace'

export function filaDesdeArchivo(archivo: ArchivoDrive, driveId: string): FilaDrive {
  const padre = archivo.parents?.[0]
  return {
    id: archivo.id,
    nombre: archivo.name,
    mime_type: archivo.mimeType,
    es_carpeta: archivo.mimeType === MIME_CARPETA,
    padre_id: padre && padre !== driveId ? padre : null,
    tamano: archivo.size ? Number(archivo.size) : null,
    modificado_en: archivo.modifiedTime || null,
    modificado_por: archivo.lastModifyingUser?.displayName || null,
    enlace: archivo.webViewLink || null,
  }
}

/**
 * Ruta de cada fila a partir de su carpeta: las carpetas que ya están en el índice traen su ruta;
 * las que llegan en el mismo lote (una carpeta nueva con sus archivos) se resuelven aquí.
 */
async function conRutas(db: SupabaseClient, filas: FilaDrive[]): Promise<Array<FilaDrive & { ruta: string }>> {
  const enLote = new Map(filas.map(fila => [fila.id, fila]))
  const caminos = new Map<string, string>()
  const fuera = Array.from(new Set(filas.map(fila => fila.padre_id).filter((id): id is string => !!id && !enLote.has(id))))
  for (let i = 0; i < fuera.length; i += 200) {
    const { data, error } = await db.from('drive_archivos').select('id, nombre, ruta').in('id', fuera.slice(i, i + 200))
    if (error) throw error
    for (const carpeta of data || []) caminos.set(carpeta.id, carpeta.ruta ? `${carpeta.ruta} / ${carpeta.nombre}` : carpeta.nombre)
  }
  const rutaDe = (fila: FilaDrive, profundidad = 0): string => {
    if (!fila.padre_id || profundidad > 50) return ''
    const conocida = caminos.get(fila.padre_id)
    if (conocida !== undefined) return conocida
    const padre = enLote.get(fila.padre_id)
    if (!padre) return ''
    const rutaPadre = rutaDe(padre, profundidad + 1)
    const camino = rutaPadre ? `${rutaPadre} / ${padre.nombre}` : padre.nombre
    caminos.set(padre.id, camino)
    return camino
  }
  return filas.map(fila => ({ ...fila, ruta: rutaDe(fila) }))
}

async function guardarFilas(db: SupabaseClient, filas: Array<FilaDrive & { ruta?: string }>) {
  for (let i = 0; i < filas.length; i += 500) {
    const { error } = await db.from('drive_archivos').upsert(filas.slice(i, i + 500).map(fila => ({ ...fila, sincronizado_en: new Date().toISOString() })))
    if (error) throw error
  }
}

async function borrarFilas(db: SupabaseClient, ids: string[]) {
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await db.from('drive_archivos').delete().in('id', ids.slice(i, i + 200))
    if (error) throw error
  }
}

export interface ResultadoSync {
  estado: 'listo' | 'en-curso' | 'ocupado'
  completo: boolean
  procesados: number
  ultimaSync: string | null
}

const CANDADO_MS = 3 * 60_000

/**
 * Pone el índice al día. `limiteMs` acota cuánto trabaja una llamada (las funciones de Vercel
 * tienen tiempo máximo); si el listado inicial no terminó, la siguiente llamada lo continúa.
 * Con `siPasaronMs`, no hace nada si la última sincronización es más reciente que eso.
 */
export async function sincronizarDrive(db: SupabaseClient, { limiteMs = 45_000, siPasaronMs = 0 } = {}): Promise<ResultadoSync> {
  const inicio = Date.now()
  const driveId = idUnidadDrive()

  const { data: previo, error: errorPrevio } = await db.from('drive_sync_estado').select('*').eq('id', 1).single()
  if (errorPrevio) throw errorPrevio
  if (previo.completo && previo.drive_id === driveId && previo.ultima_sync && Date.now() - Date.parse(previo.ultima_sync) < siPasaronMs) {
    return { estado: 'listo', completo: true, procesados: 0, ultimaSync: previo.ultima_sync }
  }

  // Candado: sólo una sincronización a la vez (la fila se actualiza de forma atómica).
  const { data: tomado, error: errorCandado } = await db.from('drive_sync_estado')
    .update({ en_curso_desde: new Date().toISOString() })
    .eq('id', 1)
    .or(`en_curso_desde.is.null,en_curso_desde.lt.${new Date(Date.now() - CANDADO_MS).toISOString()}`)
    .select('*')
  if (errorCandado) throw errorCandado
  if (!tomado?.length) return { estado: 'ocupado', completo: !!previo.completo, procesados: 0, ultimaSync: previo.ultima_sync }

  let estado = tomado[0]
  let procesados = 0
  try {
    // Si cambió la unidad configurada, se empieza de cero.
    if (estado.drive_id !== driveId) {
      const { error } = await db.from('drive_archivos').delete().neq('id', '')
      if (error) throw error
      estado = { ...estado, drive_id: driveId, pagina_inicial: null, token_cambios: null, completo: false }
    }

    if (!estado.completo) {
      // El token de cambios se toma ANTES de listar, para no perder lo que se edite mientras tanto.
      if (!estado.token_cambios) estado.token_cambios = await tokenInicialCambios()
      let pagina: string | undefined = estado.pagina_inicial || undefined
      do {
        const respuesta = await listarPagina(pagina)
        await guardarFilas(db, respuesta.files.map(archivo => filaDesdeArchivo(archivo, driveId)))
        procesados += respuesta.files.length
        pagina = respuesta.nextPageToken
        await db.from('drive_sync_estado').update({ drive_id: driveId, pagina_inicial: pagina || null, token_cambios: estado.token_cambios }).eq('id', 1)
      } while (pagina && Date.now() - inicio < limiteMs)
      if (pagina) return { estado: 'en-curso', completo: false, procesados, ultimaSync: estado.ultima_sync }
      const { error } = await db.rpc('drive_recalcular_rutas')
      // Con cientos de miles de archivos rebasa el límite de 8 s de la API de Supabase.
      if (error?.code === '57014') {
        throw new Error("Las rutas tardaron demasiado: corre `set statement_timeout = '15min'; select drive_recalcular_rutas(); update drive_sync_estado set completo = true where id = 1;` en el SQL Editor de Supabase")
      }
      if (error) throw error
      estado.completo = true
    } else {
      let token: string = estado.token_cambios
      while (Date.now() - inicio < limiteMs) {
        const respuesta = await listarCambios(token)
        const vigentes = respuesta.changes.filter(cambio => !cambio.removed && cambio.file && !cambio.file.trashed)
        const borrados = respuesta.changes.filter(cambio => cambio.removed || !cambio.file || cambio.file.trashed).map(cambio => cambio.fileId)
        const filas = await conRutas(db, vigentes.map(cambio => filaDesdeArchivo(cambio.file!, driveId)))
        await guardarFilas(db, filas)
        await borrarFilas(db, borrados)
        // Una carpeta renombrada o movida cambia la ruta de todo lo que tiene dentro.
        const carpetas = filas.filter(fila => fila.es_carpeta).map(fila => fila.id)
        for (let i = 0; i < carpetas.length; i += 100) {
          const { error } = await db.rpc('drive_recalcular_subarbol', { carpetas: carpetas.slice(i, i + 100) })
          if (error) throw error
        }
        procesados += respuesta.changes.length
        if (respuesta.newStartPageToken) { token = respuesta.newStartPageToken; break }
        token = respuesta.nextPageToken!
      }
      estado.token_cambios = token
    }

    const ultimaSync = new Date().toISOString()
    await db.from('drive_sync_estado').update({ completo: estado.completo, token_cambios: estado.token_cambios, ultima_sync: ultimaSync }).eq('id', 1)
    return { estado: 'listo', completo: estado.completo, procesados, ultimaSync }
  } finally {
    await db.from('drive_sync_estado').update({ en_curso_desde: null }).eq('id', 1)
  }
}

/**
 * Cada palabra debe aparecer en el nombre o en la carpeta (sin importar acentos ni mayúsculas)
 * y al menos una en el nombre. Ver drive_buscar en supabase-drive.sql.
 */
export async function buscarEnIndice(db: SupabaseClient, busqueda: string, limite = 80): Promise<ArchivoIndice[]> {
  const terminos = terminosBusqueda(busqueda).map(termino => termino.replace(/[%_\\]/g, '')).filter(Boolean).slice(0, 8)
  if (!terminos.length) return []
  const { data, error } = await db.rpc('drive_buscar', { terminos, limite }).select(COLUMNAS_INDICE)
  if (error) throw error
  return data as unknown as ArchivoIndice[]
}

/** Contenido de una carpeta (`null` = raíz de la unidad): carpetas primero, luego por nombre. */
export async function contenidoCarpeta(db: SupabaseClient, carpetaId: string | null): Promise<ArchivoIndice[]> {
  let consulta = db.from('drive_archivos').select(COLUMNAS_INDICE)
  consulta = carpetaId ? consulta.eq('padre_id', carpetaId) : consulta.is('padre_id', null)
  const { data, error } = await consulta.order('es_carpeta', { ascending: false }).order('nombre').limit(2000)
  if (error) throw error
  return data as ArchivoIndice[]
}

/** Registra al momento un archivo o carpeta recién creado desde el CRM (sin esperar la sincronización). */
export async function indexarArchivo(db: SupabaseClient, archivo: ArchivoDrive): Promise<ArchivoIndice> {
  const [fila] = await conRutas(db, [filaDesdeArchivo(archivo, idUnidadDrive())])
  await guardarFilas(db, [fila])
  return fila
}
