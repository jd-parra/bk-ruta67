// Esquema del contrato v3 (CONTRATO_V3.md §14). Es ADITIVA: no borra tablas ni columnas del v2,
// para que sus pagos se puedan reactivar con PAGOS_V2 (§3.1). Las tablas del pago móvil
// (datos_pago_unidad y pagos_movil, §10) quedan para cuando se cierre ese diseño.

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export const up = (pgm) => {
  pgm.sql(`
    -- Usuarios: se entra con Google; el teléfono y la clave dejan de ser obligatorios (§7).
    ALTER TABLE pasaje.usuarios
      ALTER COLUMN telefono DROP NOT NULL,
      ALTER COLUMN clave_hash DROP NOT NULL,
      ADD COLUMN google_sub TEXT UNIQUE,
      -- Siempre en minúsculas, para buscar por correo sin importar cómo lo escribieron.
      ADD COLUMN correo TEXT UNIQUE CHECK (correo = lower(correo)),
      ADD COLUMN foto_url TEXT,
      -- Redondeada a 3 decimales (~100 m) antes de guardarse (§5).
      ADD COLUMN ubicacion_lat DOUBLE PRECISION CHECK (ubicacion_lat BETWEEN -90 AND 90),
      ADD COLUMN ubicacion_lng DOUBLE PRECISION CHECK (ubicacion_lng BETWEEN -180 AND 180),
      ADD COLUMN permisos JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(permisos) = 'object'),
      ADD COLUMN onboarding_omitidos TEXT[] NOT NULL DEFAULT '{}',
      ADD CONSTRAINT usuarios_ubicacion_completa_check
        CHECK ((ubicacion_lat IS NULL) = (ubicacion_lng IS NULL));

    -- Aparecen chofer y admin_linea. Los recolectores de hoy siguen siendo recolectores (§3.1).
    ALTER TABLE pasaje.usuarios DROP CONSTRAINT usuarios_rol_check;
    ALTER TABLE pasaje.usuarios ADD CONSTRAINT usuarios_rol_check
      CHECK (rol IN ('pasajero', 'chofer', 'recolector', 'admin_linea', 'central'));

    -- Qué líneas administra cada admin de línea.
    CREATE TABLE pasaje.usuarios_lineas (
      usuario_id UUID NOT NULL REFERENCES pasaje.usuarios (id) ON DELETE CASCADE,
      linea_id   UUID NOT NULL REFERENCES pasaje.lineas (id) ON DELETE CASCADE,
      PRIMARY KEY (usuario_id, linea_id)
    );
    CREATE INDEX usuarios_lineas_linea_idx ON pasaje.usuarios_lineas (linea_id);

    ALTER TABLE pasaje.lineas
      ADD COLUMN color TEXT NOT NULL DEFAULT '#6D28D9' CHECK (color ~ '^#[0-9A-Fa-f]{6}$');

    -- El trazo que ya existe se queda como el de ida. color NULL = el de la línea.
    ALTER TABLE pasaje.tramos
      ADD COLUMN color TEXT CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),
      ADD COLUMN vuelta_igual_ida BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN ida_desde TEXT,
      ADD COLUMN ida_hasta TEXT,
      ADD COLUMN trazo_vuelta JSONB
        CHECK (trazo_vuelta IS NULL OR jsonb_typeof(trazo_vuelta) = 'array'),
      ADD COLUMN archivado_en TIMESTAMPTZ;

    -- "Centro – Ejido" → desde "Centro", hasta "Ejido". Los que no siguen ese formato quedan
    -- vacíos y los completa el admin de la línea.
    UPDATE pasaje.tramos
    SET ida_desde = trim(split_part(nombre, ' – ', 1)),
        ida_hasta = trim(split_part(nombre, ' – ', 2))
    WHERE nombre LIKE '% – %';

    CREATE TABLE pasaje.paradas (
      id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tramo_id          UUID NOT NULL REFERENCES pasaje.tramos (id) ON DELETE CASCADE,
      sentido           TEXT NOT NULL CHECK (sentido IN ('ida', 'vuelta')),
      -- NUMERIC para poder meter una parada entre dos (orden 2.5) sin renumerar.
      orden             NUMERIC NOT NULL,
      nombre            TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
      lat               DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
      lng               DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
      tipo              TEXT NOT NULL CHECK (tipo IN ('fija', 'provisional')),
      motivo            TEXT,
      hasta             TIMESTAMPTZ,
      suspendida_motivo TEXT,
      suspendida_hasta  TIMESTAMPTZ,
      creada_por        TEXT CHECK (creada_por IN ('chofer', 'admin_linea', 'central')),
      creado_en         TIMESTAMPTZ NOT NULL DEFAULT now(),
      -- Una provisional siempre dice por qué, hasta cuándo y quién la puso; una fija, nunca.
      CONSTRAINT paradas_provisional_check CHECK (
        (tipo = 'provisional' AND motivo IS NOT NULL AND hasta IS NOT NULL
          AND creada_por IS NOT NULL AND suspendida_motivo IS NULL)
        OR (tipo = 'fija' AND motivo IS NULL AND hasta IS NULL AND creada_por IS NULL)
      ),
      CONSTRAINT paradas_suspension_completa_check
        CHECK ((suspendida_motivo IS NULL) = (suspendida_hasta IS NULL))
    );
    CREATE INDEX paradas_tramo_idx ON pasaje.paradas (tramo_id, sentido, orden);
    CREATE INDEX paradas_provisionales_hasta_idx ON pasaje.paradas (hasta)
      WHERE tipo = 'provisional';

    -- Las paradas del v2 (JSON en tramos.paradas) pasan a la tabla como fijas de ida, en el
    -- mismo orden. El JSON se queda: lo sigue usando el v2.
    INSERT INTO pasaje.paradas (tramo_id, sentido, orden, nombre, lat, lng, tipo)
    SELECT t.id, 'ida', p.orden, p.parada->>'nombre',
           (p.parada->>'lat')::double precision, (p.parada->>'lng')::double precision, 'fija'
    FROM pasaje.tramos t
    CROSS JOIN LATERAL jsonb_array_elements(t.paradas) WITH ORDINALITY AS p (parada, orden)
    WHERE t.paradas IS NOT NULL;

    CREATE TABLE pasaje.tramos_historial (
      id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      tramo_id      UUID NOT NULL REFERENCES pasaje.tramos (id) ON DELETE CASCADE,
      km            NUMERIC(6, 2) NOT NULL,
      tarifa_manual BIGINT,
      cambiado_por  UUID REFERENCES pasaje.usuarios (id) ON DELETE SET NULL,
      cambiado_en   TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX tramos_historial_tramo_idx ON pasaje.tramos_historial (tramo_id, cambiado_en DESC);

    CREATE TABLE pasaje.lineas_historial (
      id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      linea_id     UUID NOT NULL REFERENCES pasaje.lineas (id) ON DELETE CASCADE,
      tipo         TEXT NOT NULL CHECK (tipo IN ('urbana', 'suburbana')),
      cambiado_por UUID REFERENCES pasaje.usuarios (id) ON DELETE SET NULL,
      cambiado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX lineas_historial_linea_idx ON pasaje.lineas_historial (linea_id, cambiado_en DESC);

    -- recolector_id se queda y se usa en el v3. chofer_id empieza vacío: lo asigna el admin.
    ALTER TABLE pasaje.unidades
      ADD COLUMN chofer_id UUID UNIQUE REFERENCES pasaje.usuarios (id) ON DELETE SET NULL,
      ADD COLUMN fin_jornada_hasta TIMESTAMPTZ,
      ADD COLUMN ultimo_tramo_id UUID REFERENCES pasaje.tramos (id) ON DELETE SET NULL;

    CREATE TABLE pasaje.turnos (
      id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      unidad_id           UUID NOT NULL REFERENCES pasaje.unidades (id) ON DELETE CASCADE,
      chofer_id           UUID REFERENCES pasaje.usuarios (id) ON DELETE SET NULL,
      tramo_id            UUID NOT NULL REFERENCES pasaje.tramos (id),
      sentido             TEXT NOT NULL CHECK (sentido IN ('ida', 'vuelta')),
      estado              TEXT NOT NULL DEFAULT 'en_parada'
                          CHECK (estado IN ('en_parada', 'en_ruta')),
      salida_estimada_en  TIMESTAMPTZ,
      iniciado_en         TIMESTAMPTZ NOT NULL DEFAULT now(),
      -- Inicio, cada cambio (PUT /turno) y cada ubicación: mide el cierre por inactividad (§5.1).
      ultima_actividad_en TIMESTAMPTZ NOT NULL DEFAULT now(),
      terminado_en        TIMESTAMPTZ,
      motivo_fin          TEXT CHECK (motivo_fin IN (
                            'fuera_de_servicio', 'fin_de_jornada',
                            'sin_senal', 'unidad_reasignada', 'eliminado'
                          )),
      CONSTRAINT turnos_fin_completo_check CHECK ((terminado_en IS NULL) = (motivo_fin IS NULL))
    );
    -- Un solo turno abierto por unidad.
    CREATE UNIQUE INDEX turnos_abierto_unidad_uq ON pasaje.turnos (unidad_id)
      WHERE terminado_en IS NULL;
    CREATE INDEX turnos_abiertos_tramo_idx ON pasaje.turnos (tramo_id) WHERE terminado_en IS NULL;
    CREATE INDEX turnos_chofer_idx ON pasaje.turnos (chofer_id, iniciado_en DESC);

    CREATE TABLE pasaje.tramos_guardados (
      usuario_id UUID NOT NULL REFERENCES pasaje.usuarios (id) ON DELETE CASCADE,
      tramo_id   UUID NOT NULL REFERENCES pasaje.tramos (id) ON DELETE CASCADE,
      orden      INTEGER NOT NULL CHECK (orden >= 0),
      PRIMARY KEY (usuario_id, tramo_id),
      UNIQUE (usuario_id, orden)
    );

    CREATE TABLE pasaje.cache_geocodificacion (
      consulta   TEXT PRIMARY KEY,
      resultados JSONB NOT NULL,
      creado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS
      pasaje.cache_geocodificacion, pasaje.tramos_guardados, pasaje.turnos,
      pasaje.lineas_historial, pasaje.tramos_historial, pasaje.paradas, pasaje.usuarios_lineas;

    ALTER TABLE pasaje.unidades
      DROP COLUMN IF EXISTS chofer_id,
      DROP COLUMN IF EXISTS fin_jornada_hasta,
      DROP COLUMN IF EXISTS ultimo_tramo_id;

    ALTER TABLE pasaje.tramos
      DROP COLUMN IF EXISTS color,
      DROP COLUMN IF EXISTS vuelta_igual_ida,
      DROP COLUMN IF EXISTS ida_desde,
      DROP COLUMN IF EXISTS ida_hasta,
      DROP COLUMN IF EXISTS trazo_vuelta,
      DROP COLUMN IF EXISTS archivado_en;

    ALTER TABLE pasaje.lineas DROP COLUMN IF EXISTS color;

    -- Revertir falla a propósito si ya hay choferes, admins o usuarios sin teléfono o clave:
    -- el v2 no sabría qué hacer con ellos.
    ALTER TABLE pasaje.usuarios DROP CONSTRAINT usuarios_rol_check;
    ALTER TABLE pasaje.usuarios ADD CONSTRAINT usuarios_rol_check
      CHECK (rol IN ('pasajero', 'recolector', 'central'));
    ALTER TABLE pasaje.usuarios
      DROP CONSTRAINT IF EXISTS usuarios_ubicacion_completa_check,
      DROP COLUMN IF EXISTS google_sub,
      DROP COLUMN IF EXISTS correo,
      DROP COLUMN IF EXISTS foto_url,
      DROP COLUMN IF EXISTS ubicacion_lat,
      DROP COLUMN IF EXISTS ubicacion_lng,
      DROP COLUMN IF EXISTS permisos,
      DROP COLUMN IF EXISTS onboarding_omitidos,
      ALTER COLUMN telefono SET NOT NULL,
      ALTER COLUMN clave_hash SET NOT NULL;
  `);
};
