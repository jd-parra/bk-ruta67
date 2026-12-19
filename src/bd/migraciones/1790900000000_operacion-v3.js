export const up = (pgm) =>
  pgm.sql(`
  ALTER TABLE pasaje.tramos ADD COLUMN vuelta_desde TEXT, ADD COLUMN vuelta_hasta TEXT;
  ALTER TABLE pasaje.paradas ADD COLUMN creada_por_id UUID
    REFERENCES pasaje.usuarios (id) ON DELETE SET NULL;
  ALTER TABLE pasaje.usuarios ADD COLUMN ultimo_cierre_turno TEXT;
  ALTER TABLE pasaje.unidades ADD COLUMN archivada_en TIMESTAMPTZ;
  ALTER TABLE pasaje.usuarios ADD COLUMN eliminado_en TIMESTAMPTZ;
`);

export const down = (pgm) =>
  pgm.sql(`
  ALTER TABLE pasaje.usuarios DROP COLUMN eliminado_en, DROP COLUMN ultimo_cierre_turno;
  ALTER TABLE pasaje.unidades DROP COLUMN archivada_en;
  ALTER TABLE pasaje.paradas DROP COLUMN creada_por_id;
  ALTER TABLE pasaje.tramos DROP COLUMN vuelta_desde, DROP COLUMN vuelta_hasta;
`);
