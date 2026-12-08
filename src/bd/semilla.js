// Borra todos los datos y carga la semilla (CONTRATO.md §13 más lo del contrato v3).
//   npm run bd:semilla
// Se niega a correr en producción.
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { config } from '../config/index.js';
import { conTransaccion, pool } from './pool.js';
import {
  FERIADOS_SEMILLA,
  LINEAS_SEMILLA,
  RECORRIDOS_SEMILLA,
  TABULADOR_SEMILLA,
  UNIDADES_SEMILLA,
  USUARIOS_SEMILLA,
} from './datosSemilla.js';

const COSTO_BCRYPT = 10;
const TABLAS = [
  'cache_geocodificacion',
  'tramos_guardados',
  'turnos',
  'lineas_historial',
  'tramos_historial',
  'paradas',
  'usuarios_lineas',
  'avisos',
  'ubicaciones_unidad',
  'movimientos',
  'conflictos',
  'cobros',
  'boletos',
  'unidades',
  'tramos',
  'lineas',
  'feriados',
  'tabuladores',
  'recargas',
  'billeteras',
  'usuarios',
];

/**
 * Vacía las tablas y carga la semilla, todo en una transacción.
 * @returns {Promise<void>}
 * @throws {Error} en producción
 */
export async function sembrar() {
  if (config.entorno === 'production') throw new Error('La semilla no se corre en producción');

  const usuariosConHash = await Promise.all(
    USUARIOS_SEMILLA.map(async (u) => ({
      ...u,
      claveHash: await bcrypt.hash(u.clave, COSTO_BCRYPT),
    })),
  );

  await conTransaccion(async (cliente) => {
    await cliente.query(`TRUNCATE ${TABLAS.map((t) => `pasaje.${t}`).join(', ')} CASCADE`);
    await insertarUsuarios(cliente, usuariosConHash);
    await insertarTabulador(cliente, TABULADOR_SEMILLA);
    await insertarFeriados(cliente, FERIADOS_SEMILLA);
    const idsLineas = await insertarLineas(cliente, LINEAS_SEMILLA);
    await insertarRecorridos(cliente, RECORRIDOS_SEMILLA, idsLineas);
    await insertarAdminsLinea(cliente, USUARIOS_SEMILLA, idsLineas);
    await insertarUnidades(cliente, UNIDADES_SEMILLA, idsLineas);
  });
}

async function insertarUsuarios(cliente, usuarios) {
  for (const u of usuarios) {
    await cliente.query(
      `INSERT INTO pasaje.usuarios
         (id, nombre, telefono, correo, clave_hash, rol, categoria, categoria_verificada, permisos)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        u.id,
        u.nombre,
        u.telefono,
        u.correo ?? null,
        u.claveHash,
        u.rol,
        u.categoria ?? 'general',
        u.categoriaVerificada ?? false,
        JSON.stringify(u.permisos ?? {}),
      ],
    );
    if (u.rol === 'pasajero') {
      await cliente.query('INSERT INTO pasaje.billeteras (usuario_id) VALUES ($1)', [u.id]);
    }
  }
}

export async function insertarTabulador(cliente, t) {
  await cliente.query(
    `INSERT INTO pasaje.tabuladores
       (fuente, vigente_desde, descuentos, recargo_domingo_feriado, urbano_minimo, suburbano)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      t.fuente,
      t.vigenteDesde,
      JSON.stringify(t.descuentos),
      t.recargoDomingoFeriado,
      t.urbanoMinimo,
      JSON.stringify(t.suburbano),
    ],
  );
}

export async function insertarFeriados(cliente, feriados) {
  for (const { fecha, nombre } of feriados) {
    await cliente.query('INSERT INTO pasaje.feriados (fecha, nombre) VALUES ($1, $2)', [
      fecha,
      nombre,
    ]);
  }
}

/** @returns {Promise<Map<number, string>>} código de línea → id */
export async function insertarLineas(cliente, lineas) {
  const ids = new Map();
  for (const linea of lineas) {
    const { rows } = await cliente.query(
      `INSERT INTO pasaje.lineas (codigo, nombre, tipo, color)
       VALUES ($1, $2, $3, coalesce($4, '#6D28D9')) RETURNING id`,
      [linea.codigo, linea.nombre, linea.tipo, linea.color ?? null],
    );
    ids.set(linea.codigo, rows[0].id);
    for (const tramo of linea.tramos) {
      await cliente.query(
        `INSERT INTO pasaje.tramos (linea_id, codigo, nombre, km, ida_desde, ida_hasta)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          rows[0].id,
          tramo.codigo,
          tramo.nombre,
          tramo.km,
          tramo.desde ?? null,
          tramo.hasta ?? null,
        ],
      );
    }
  }
  return ids;
}

/**
 * Trazo de ida y paradas fijas de ida de cada tramo (la vuelta es igual a la ida).
 * @param {import('pg').PoolClient} cliente
 * @param {Record<string, { trazo: number[][], paradas: { nombre: string, lat: number, lng: number }[] }>} recorridos
 * @param {Map<number, string>} idsLineas
 */
async function insertarRecorridos(cliente, recorridos, idsLineas) {
  for (const [clave, { trazo, paradas }] of Object.entries(recorridos)) {
    const [lineaCodigo, tramoCodigo] = clave.split('-').map(Number);
    const { rows } = await cliente.query(
      'UPDATE pasaje.tramos SET trazo = $3 WHERE linea_id = $1 AND codigo = $2 RETURNING id',
      [idsLineas.get(lineaCodigo), tramoCodigo, JSON.stringify(trazo)],
    );
    for (const [indice, parada] of paradas.entries()) {
      await cliente.query(
        `INSERT INTO pasaje.paradas (tramo_id, sentido, orden, nombre, lat, lng, tipo)
         VALUES ($1, 'ida', $2, $3, $4, $5, 'fija')`,
        [rows[0].id, indice + 1, parada.nombre, parada.lat, parada.lng],
      );
    }
  }
}

async function insertarAdminsLinea(cliente, usuarios, idsLineas) {
  for (const admin of usuarios.filter((u) => u.lineas)) {
    for (const codigo of admin.lineas) {
      await cliente.query(
        'INSERT INTO pasaje.usuarios_lineas (usuario_id, linea_id) VALUES ($1, $2)',
        [admin.id, idsLineas.get(codigo)],
      );
    }
  }
}

async function insertarUnidades(cliente, unidades, idsLineas) {
  const idPorTelefono = (telefono) => USUARIOS_SEMILLA.find((u) => u.telefono === telefono)?.id;
  for (const unidad of unidades) {
    await cliente.query(
      `INSERT INTO pasaje.unidades (codigo, placa, linea_id, recolector_id, chofer_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        unidad.codigo,
        unidad.placa,
        idsLineas.get(unidad.linea),
        idPorTelefono(unidad.recolector) ?? null,
        idPorTelefono(unidad.chofer) ?? null,
      ],
    );
  }
}

const esLlamadaDirecta = process.argv[1] === fileURLToPath(import.meta.url);
if (esLlamadaDirecta) {
  sembrar()
    .then(() => console.log('Semilla cargada'))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
