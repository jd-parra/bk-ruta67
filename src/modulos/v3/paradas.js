import { Router } from 'express';
import { z } from 'zod';
import { proyectarEnTrazo } from '../../../shared/geo.js';
import { pool } from '../../bd/pool.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import { catalogo, paradaV3 } from './catalogo.js';
import {
  escritura,
  idParam,
  noExiste,
  nombre,
  obtenerLinea,
  punto,
  rol,
  sentido,
  tramoParams,
} from './comun.js';
import { buscarTramo, publicarTramo } from './rutasCatalogo.js';
import { contextoChofer, vencerOperacion } from './turnos.js';

export const rutasParadas = Router();
const autores = [
  autenticar(),
  exigirRol('chofer', 'admin_linea', 'central'),
  async (req, _res, next) => {
    if (req.usuario.rol === 'chofer') await vencerOperacion();
    next();
  },
];
const horas = z.number().min(1).max(12);
const datosProvisional = punto.extend({
  sentido,
  nombre,
  despuesDeParadaId: z.uuid().optional(),
  motivo: nombre,
  horas: horas.optional(),
});
const datosSuspension = z.object({ motivo: nombre, horas });
const id = validar(idParam, 'params');

async function autorizar(bd, usuario, lineaCodigo) {
  if (usuario.rol !== 'chofer') return obtenerLinea(bd, lineaCodigo, usuario);
  const { unidad } = await contextoChofer(bd, usuario);
  if (unidad.linea_codigo !== lineaCodigo) throw rol();
  return { id: unidad.linea_id };
}

function vencimiento(horas) {
  const ahora = Date.now();
  if (horas !== undefined) return new Date(ahora + horas * 3_600_000);
  const local = new Date(ahora - 4 * 3_600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1, 4));
}

function calcularOrden(recorrido, parada) {
  const paradas = recorrido.paradas;
  let indice = paradas.length - 1;
  if (parada.despuesDeParadaId) {
    indice = paradas.findIndex((p) => p.id === parada.despuesDeParadaId);
    if (indice < 0)
      throw new ErrorApp('VALIDACION', 'La parada indicada no pertenece a este recorrido');
  } else if (recorrido.trazo) {
    const { posicion } = proyectarEnTrazo([parada.lat, parada.lng], recorrido.trazo);
    const siguiente = paradas.findIndex(
      (p) => proyectarEnTrazo([p.lat, p.lng], recorrido.trazo).posicion > posicion,
    );
    if (siguiente >= 0) indice = siguiente - 1;
  }
  const anterior = paradas[indice]?.orden;
  const posterior = paradas[indice + 1]?.orden;
  if (anterior === undefined) return posterior === undefined ? 1 : posterior - 1;
  return posterior === undefined ? anterior + 1 : (anterior + posterior) / 2;
}

rutasParadas.post(
  '/lineas/:l/tramos/:t/paradas/provisionales',
  ...autores,
  validar(tramoParams, 'params'),
  validar(datosProvisional),
  async (req, res) => {
    const { l, t } = req.validado.params;
    const parada = await escritura(async (bd) => {
      const linea = await autorizar(bd, req.usuario, l);
      const tramo = await buscarTramo(bd, linea.id, t);
      const [datos] = await catalogo(bd, { lineaCodigo: l });
      const recorrido = datos.tramos.find((item) => item.id === tramo.id).recorridos[
        req.body.sentido
      ];
      const orden = calcularOrden(recorrido, req.body);
      const { sentido, nombre, lat, lng, motivo, horas } = req.body;
      const {
        rows: [fila],
      } = await bd.query(
        `
        INSERT INTO pasaje.paradas (tramo_id,sentido,orden,nombre,lat,lng,tipo,motivo,hasta,creada_por,creada_por_id)
        VALUES ($1,$2,$3,$4,$5,$6,'provisional',$7,$8,$9,$10) RETURNING *`,
        [
          tramo.id,
          sentido,
          orden,
          nombre,
          lat,
          lng,
          motivo,
          vencimiento(horas),
          req.usuario.rol,
          req.usuario.id,
        ],
      );
      return paradaV3(fila);
    });
    await publicarTramo(l, t);
    res.status(201).json(parada);
  },
);

async function editarParada(bd, id, usuario, tipo, editar) {
  const {
    rows: [referencia],
  } = await bd.query(
    `
    SELECT p.tramo_id,l.codigo AS linea_codigo,t.codigo AS tramo_codigo
    FROM pasaje.paradas p JOIN pasaje.tramos t ON t.id=p.tramo_id JOIN pasaje.lineas l ON l.id=t.linea_id
    WHERE p.id=$1 AND t.archivado_en IS NULL`,
    [id],
  );
  if (!referencia) throw noExiste('Esa parada no existe');
  const linea = await autorizar(bd, usuario, referencia.linea_codigo);
  await buscarTramo(bd, linea.id, referencia.tramo_codigo);
  const {
    rows: [parada],
  } = await bd.query('SELECT * FROM pasaje.paradas WHERE id=$1 FOR UPDATE', [id]);
  if (!parada) throw noExiste('Esa parada no existe');
  if (parada.tipo !== tipo)
    throw new ErrorApp('VALIDACION', 'Esta operación no se puede aplicar a ese tipo de parada');
  return { referencia, parada: await editar(parada) };
}

rutasParadas.put(
  '/paradas/:id/suspension',
  ...autores,
  id,
  validar(datosSuspension),
  async (req, res) => {
    const { referencia, parada } = await escritura((bd) =>
      editarParada(bd, req.validado.params.id, req.usuario, 'fija', async (fila) => {
        const {
          rows: [actualizada],
        } = await bd.query(
          `
      UPDATE pasaje.paradas SET suspendida_motivo=$2,suspendida_hasta=$3 WHERE id=$1
      RETURNING *,true AS suspendida_vigente`,
          [fila.id, req.body.motivo, vencimiento(req.body.horas)],
        );
        return paradaV3(actualizada);
      }),
    );
    await publicarTramo(referencia.linea_codigo, referencia.tramo_codigo);
    res.json(parada);
  },
);
rutasParadas.delete('/paradas/:id/suspension', ...autores, id, async (req, res) => {
  const { referencia } = await escritura((bd) =>
    editarParada(bd, req.validado.params.id, req.usuario, 'fija', (fila) =>
      bd.query(
        'UPDATE pasaje.paradas SET suspendida_motivo=NULL,suspendida_hasta=NULL WHERE id=$1',
        [fila.id],
      ),
    ),
  );
  await publicarTramo(referencia.linea_codigo, referencia.tramo_codigo);
  res.status(204).end();
});
rutasParadas.delete('/paradas/:id', ...autores, id, async (req, res) => {
  const { referencia } = await escritura((bd) =>
    editarParada(bd, req.validado.params.id, req.usuario, 'provisional', (fila) => {
      if (req.usuario.rol === 'chofer' && req.usuario.id !== fila.creada_por_id)
        throw rol('Solo quien creó la parada o el administrador puede quitarla');
      return bd.query('DELETE FROM pasaje.paradas WHERE id=$1', [fila.id]);
    }),
  );
  await publicarTramo(referencia.linea_codigo, referencia.tramo_codigo);
  res.status(204).end();
});

export async function vencerParadas() {
  const { rows } = await pool.query(`
    WITH eliminadas AS (
      DELETE FROM pasaje.paradas WHERE tipo='provisional' AND hasta<=now() RETURNING tramo_id
    ), levantadas AS (
      UPDATE pasaje.paradas SET suspendida_hasta=NULL,suspendida_motivo=NULL
      WHERE tipo='fija' AND suspendida_hasta<=now() RETURNING tramo_id
    )
    SELECT DISTINCT l.codigo AS linea,t.codigo AS tramo
    FROM (SELECT tramo_id FROM eliminadas UNION SELECT tramo_id FROM levantadas) p
    JOIN pasaje.tramos t ON t.id=p.tramo_id JOIN pasaje.lineas l ON l.id=t.linea_id
    WHERE t.archivado_en IS NULL`);
  await Promise.all(rows.map(({ linea, tramo }) => publicarTramo(linea, tramo)));
}
