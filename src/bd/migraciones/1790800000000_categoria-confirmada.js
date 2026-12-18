/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export const up = (pgm) => {
  pgm.addColumn(
    { schema: 'pasaje', name: 'usuarios' },
    {
      categoria_confirmada: { type: 'boolean', notNull: true, default: false },
    },
  );
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export const down = (pgm) => {
  pgm.dropColumn({ schema: 'pasaje', name: 'usuarios' }, 'categoria_confirmada');
};
