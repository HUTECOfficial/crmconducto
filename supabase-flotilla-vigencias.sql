-- Vigencia por unidad de flotilla: cada unidad se da de alta en distinta fecha durante el año
-- (inicio propio) y normalmente termina con la póliza (fin = fin de la póliza, editable).
ALTER TABLE flotilla_unidades
  ADD COLUMN IF NOT EXISTS vigencia_inicio DATE,
  ADD COLUMN IF NOT EXISTS vigencia_fin DATE;

ALTER TABLE flotilla_unidades DROP CONSTRAINT IF EXISTS flotilla_unidades_vigencia_valida;
ALTER TABLE flotilla_unidades ADD CONSTRAINT flotilla_unidades_vigencia_valida
  CHECK (vigencia_inicio IS NULL OR vigencia_fin IS NULL OR vigencia_fin > vigencia_inicio);

NOTIFY pgrst, 'reload schema';
