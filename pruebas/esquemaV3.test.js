// Migraciones aditivas y semilla del contrato v3 (CONTRATO_V3.md §14).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../src/bd/pool.js';
import { migrar } from '../src/bd/migrar.js';
import { sembrar } from '../src/bd/semilla.js';
import { prepararBd } from './ayudantes/bd.js';

before(prepararBd);
after(() => pool.end());

const CARLOS = '00000000-0000-4000-8000-000000000007';
const NELSON = '00000000-0000-4000-8000-000000000009';

const consultar = async (sql, params) => (await pool.query(sql, params)).rows;
const idUnidad = async (codigo) =>
  (await consultar('SELECT id FROM pasaje.unidades WHERE codigo = $1', [codigo]))[0].id;
const idTramo = async (linea, tramo) =>
  (
    await consultar(
      `SELECT t.id FROM pasaje.tramos t JOIN pasaje.lineas l ON l.id = t.linea_id
       WHERE l.codigo = $1 AND t.codigo = $2`,
      [linea, tramo],
    )
  )[0].id;

describe('semilla v3', () => {
  test('cada unidad tiene su chofer fijo y su recolector fijo', async () => {
    const filas = await consultar(`
      SELECT un.codigo, ch.nombre AS chofer, re.nombre AS recolector
      FROM pasaje.unidades un
      LEFT JOIN pasaje.usuarios ch ON ch.id = un.chofer_id
      LEFT JOIN pasaje.usuarios re ON re.id = un.recolector_id
      ORDER BY un.codigo`);
    assert.deepEqual(filas, [
      { codigo: 101, chofer: 'Carlos Chofer', recolector: 'Luis Recolector' },
      { codigo: 102, chofer: 'Jorge Chofer', recolector: 'Marta Recolectora' },
    ]);
  });

  test('Nelson es chofer sin unidad y Carlos tiene los dos permisos', async () => {
    const filas = await consultar(
      `SELECT u.id, u.permisos, un.codigo FROM pasaje.usuarios u
       LEFT JOIN pasaje.unidades un ON un.chofer_id = u.id
       WHERE u.id = ANY($1) ORDER BY u.id`,
      [[CARLOS, NELSON]],
    );
    assert.deepEqual(filas, [
      { id: CARLOS, permisos: { cerrarJornada: true, editarParadas: true }, codigo: 101 },
      { id: NELSON, permisos: { cerrarJornada: false, editarParadas: false }, codigo: null },
    ]);
  });

  test('Elena administra las líneas 1 y 3', async () => {
    const filas = await consultar(`
      SELECT u.rol, l.codigo FROM pasaje.usuarios_lineas ul
      JOIN pasaje.usuarios u ON u.id = ul.usuario_id
      JOIN pasaje.lineas l ON l.id = ul.linea_id
      ORDER BY l.codigo`);
    assert.deepEqual(filas, [
      { rol: 'admin_linea', codigo: 1 },
      { rol: 'admin_linea', codigo: 3 },
    ]);
  });

  test('todos los usuarios tienen correo de Google en minúsculas', async () => {
    const filas = await consultar('SELECT correo FROM pasaje.usuarios');
    for (const { correo } of filas) assert.match(correo, /^[a-z.]+@ruta67\.test$/);
  });

  test('líneas con color y tramos con desde/hasta, trazo de ida y paradas fijas en orden', async () => {
    const lineas = await consultar('SELECT codigo, color FROM pasaje.lineas ORDER BY codigo');
    assert.deepEqual(
      lineas.map((l) => l.color),
      ['#6D28D9', '#0EA5E9', '#16A34A'],
    );
    const [ejido] = await consultar(
      `SELECT ida_desde, ida_hasta, vuelta_igual_ida, color, jsonb_array_length(trazo) AS puntos
       FROM pasaje.tramos WHERE id = $1`,
      [await idTramo(3, 1)],
    );
    assert.deepEqual(ejido, {
      ida_desde: 'Centro',
      ida_hasta: 'Ejido',
      vuelta_igual_ida: true,
      color: null,
      puntos: 6,
    });
    const paradas = await consultar(
      `SELECT nombre, sentido, tipo, orden::int AS orden FROM pasaje.paradas
       WHERE tramo_id = $1 ORDER BY orden`,
      [await idTramo(3, 1)],
    );
    assert.deepEqual(
      paradas.map((p) => [p.orden, p.nombre, p.sentido, p.tipo]),
      [
        [1, 'Plaza Bolívar', 'ida', 'fija'],
        [2, 'Viaducto Campo Elías', 'ida', 'fija'],
        [3, 'La Parroquia', 'ida', 'fija'],
        [4, 'Ejido centro', 'ida', 'fija'],
      ],
    );
  });
});

describe('restricciones del esquema v3', () => {
  test('un solo turno abierto por unidad; uno cerrado no estorba', async () => {
    const unidad = await idUnidad(101);
    const tramo = await idTramo(1, 1);
    const abrir = () =>
      pool.query(
        `INSERT INTO pasaje.turnos (unidad_id, chofer_id, tramo_id, sentido)
         VALUES ($1, $2, $3, 'ida') RETURNING id`,
        [unidad, CARLOS, tramo],
      );
    const { rows } = await abrir();
    await assert.rejects(abrir(), /turnos_abierto_unidad_uq/);

    await pool.query(
      `UPDATE pasaje.turnos SET terminado_en = now(), motivo_fin = 'fuera_de_servicio'
       WHERE id = $1`,
      [rows[0].id],
    );
    const otro = await abrir();
    assert.equal(otro.rowCount, 1);
    await pool.query('DELETE FROM pasaje.turnos');
  });

  test('un turno cerrado siempre dice por qué', async () => {
    await assert.rejects(
      pool.query(
        `INSERT INTO pasaje.turnos (unidad_id, tramo_id, sentido, terminado_en)
         VALUES ($1, $2, 'ida', now())`,
        [await idUnidad(101), await idTramo(1, 1)],
      ),
      /turnos_fin_completo_check/,
    );
  });

  test('un chofer no puede ser el fijo de dos unidades', async () => {
    await assert.rejects(
      pool.query('UPDATE pasaje.unidades SET chofer_id = $1 WHERE codigo = 102', [CARLOS]),
      /unidades_chofer_id_key/,
    );
  });

  test('teléfono y clave opcionales; el teléfono sigue siendo único', async () => {
    await pool.query(
      `INSERT INTO pasaje.usuarios (nombre, rol, correo, google_sub)
       VALUES ('Sin Teléfono 1', 'pasajero', 'sin1@ruta67.test', 'g-1'),
              ('Sin Teléfono 2', 'pasajero', 'sin2@ruta67.test', 'g-2')`,
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO pasaje.usuarios (nombre, rol, telefono) VALUES ('Copia', 'pasajero', '04140000001')`,
      ),
      /usuarios_telefono_key/,
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO pasaje.usuarios (nombre, rol, correo) VALUES ('Copia', 'pasajero', 'sin1@ruta67.test')`,
      ),
      /usuarios_correo_key/,
    );
    await pool.query("DELETE FROM pasaje.usuarios WHERE google_sub IN ('g-1', 'g-2')");
  });

  test('correo en mayúsculas, rol desconocido o ubicación a medias → rechazados', async () => {
    for (const [sql, restriccion] of [
      ["(nombre, rol, correo) VALUES ('X', 'pasajero', 'Ana@X.com')", 'usuarios_correo_check'],
      ["(nombre, rol) VALUES ('X', 'conductor')", 'usuarios_rol_check'],
      ["(nombre, rol, ubicacion_lat) VALUES ('X', 'pasajero', 8.5)", 'usuarios_ubicacion'],
    ]) {
      await assert.rejects(
        pool.query(`INSERT INTO pasaje.usuarios ${sql}`),
        new RegExp(restriccion),
      );
    }
  });

  test('una parada provisional necesita motivo, hasta y quién la creó', async () => {
    const tramo = await idTramo(1, 1);
    await assert.rejects(
      pool.query(
        `INSERT INTO pasaje.paradas (tramo_id, sentido, orden, nombre, lat, lng, tipo)
         VALUES ($1, 'ida', 1.5, 'Desvío', 8.6, -71.14, 'provisional')`,
        [tramo],
      ),
      /paradas_provisional_check/,
    );
    const { rowCount } = await pool.query(
      `INSERT INTO pasaje.paradas
         (tramo_id, sentido, orden, nombre, lat, lng, tipo, motivo, hasta, creada_por)
       VALUES ($1, 'ida', 1.5, 'Desvío', 8.6, -71.14, 'provisional', 'Accidente',
               now() + interval '2 hours', 'chofer')`,
      [tramo],
    );
    assert.equal(rowCount, 1);
    await pool.query("DELETE FROM pasaje.paradas WHERE tipo = 'provisional'");
  });
});

describe('migración de los datos del v2', () => {
  // Baja las migraciones del v3 con la BD vacía, carga un tramo como lo dejaba el v2 (paradas en
  // JSON) y las vuelve a subir.
  before(async () => {
    await pool.query('TRUNCATE pasaje.usuarios, pasaje.lineas, pasaje.tabuladores CASCADE');
    await migrar({ direccion: 'down', cantidad: 2, silencioso: true });
    const { rows } = await pool.query(
      `INSERT INTO pasaje.lineas (codigo, nombre, tipo) VALUES (9, 'Vieja', 'urbana') RETURNING id`,
    );
    await pool.query(
      `INSERT INTO pasaje.tramos (linea_id, codigo, nombre, km, paradas) VALUES
         ($1, 1, 'Centro – Santa Juana', 4, $2),
         ($1, 2, 'Circuito', 3, NULL)`,
      [
        rows[0].id,
        JSON.stringify([
          { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
          { nombre: 'Santa Juana', lat: 8.58, lng: -71.15 },
        ]),
      ],
    );
    await migrar({ silencioso: true });
  });
  after(sembrar);

  test('las paradas del JSON pasan a la tabla como fijas de ida, en orden', async () => {
    const filas = await consultar(`
      SELECT t.codigo, p.orden::int AS orden, p.nombre, p.lat, p.lng, p.sentido, p.tipo
      FROM pasaje.paradas p JOIN pasaje.tramos t ON t.id = p.tramo_id
      ORDER BY t.codigo, p.orden`);
    assert.deepEqual(filas, [
      {
        codigo: 1,
        orden: 1,
        nombre: 'Plaza Bolívar',
        lat: 8.5927,
        lng: -71.1449,
        sentido: 'ida',
        tipo: 'fija',
      },
      {
        codigo: 1,
        orden: 2,
        nombre: 'Santa Juana',
        lat: 8.58,
        lng: -71.15,
        sentido: 'ida',
        tipo: 'fija',
      },
    ]);
  });

  test('el JSON se queda (lo usa el v2) y desde/hasta salen del nombre', async () => {
    const filas = await consultar(`
      SELECT codigo, ida_desde, ida_hasta, jsonb_array_length(paradas) AS paradas_json,
             vuelta_igual_ida
      FROM pasaje.tramos ORDER BY codigo`);
    assert.deepEqual(filas, [
      {
        codigo: 1,
        ida_desde: 'Centro',
        ida_hasta: 'Santa Juana',
        paradas_json: 2,
        vuelta_igual_ida: true,
      },
      { codigo: 2, ida_desde: null, ida_hasta: null, paradas_json: null, vuelta_igual_ida: true },
    ]);
  });

  test('la línea toma el color morado por defecto', async () => {
    assert.deepEqual(await consultar('SELECT color FROM pasaje.lineas'), [{ color: '#6D28D9' }]);
  });

  test('las tablas del v2 siguen ahí y no se crean las del pago móvil', async () => {
    const tablas = (
      await consultar(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = 'pasaje'`,
      )
    ).map((t) => t.table_name);
    for (const tabla of [
      'boletos',
      'cobros',
      'conflictos',
      'movimientos',
      'billeteras',
      'recargas',
      'avisos',
    ]) {
      assert.ok(tablas.includes(tabla), tabla);
    }
    for (const tabla of ['datos_pago_unidad', 'pagos_movil']) {
      assert.equal(tablas.includes(tabla), false, tabla);
    }
  });
});
