import { Router } from 'express';
import { z } from 'zod';
import { tarifaCompleta } from '../../../shared/tarifa.js';
import { pool } from '../../bd/pool.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { emitir } from '../../tiempoReal/emisor.js';
import { invalidarCaches } from '../../utils/cache.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import { vigenteYProximo } from '../tabuladores/servicio.js';
import { catalogo, validarEscala } from './catalogo.js';
import {
  codigo,
  codigoParam,
  color,
  escritura,
  lat,
  lng,
  noExiste,
  nombre,
  obtenerLinea,
  punto,
  rol,
  tipo,
  tramoParams,
} from './comun.js';

export const rutasCatalogoV3 = Router();
const panel = [autenticar(), exigirRol('admin_linea', 'central')];
const central = [autenticar(), exigirRol('central')];
const parametroLinea = validar(z.object({ l: codigoParam }), 'params');
const parametrosTramo = validar(tramoParams, 'params');
const datosLinea = z.object({ nombre, tipo, color });
const baseTramo = z.object({ nombre, km: z.number().min(0.01).max(9999.99).multipleOf(0.01) });
const cambiosTramo = baseTramo
  .extend({ tarifaManual: z.number().int().nonnegative().nullable(), color })
  .partial();
const recorrido = z.object({
  desde: nombre,
  hasta: nombre,
  trazo: z
    .array(z.tuple([lat, lng]))
    .min(2)
    .max(500)
    .nullable(),
  paradas: z.array(punto.extend({ id: z.uuid().optional(), nombre })).max(100),
});
const recorridos = z
  .object({ vueltaIgualIda: z.boolean(), ida: recorrido, vuelta: recorrido.optional() })
  .refine((datos) => datos.vueltaIgualIda || datos.vuelta, 'Ingresa el recorrido de vuelta');

export async function buscarTramo(bd, lineaId, codigoTramo) {
  const {
    rows: [tramo],
  } = await bd.query(
    `
    SELECT * FROM pasaje.tramos
    WHERE linea_id = $1 AND codigo = $2 AND archivado_en IS NULL FOR UPDATE`,
    [lineaId, codigoTramo],
  );
  if (!tramo) throw noExiste('Ese tramo no existe');
  return tramo;
}

export async function publicarTramo(lineaCodigo, tramoCodigo) {
  const [linea] = await catalogo(pool, { lineaCodigo });
  const tramo = linea?.tramos.find((t) => t.codigo === tramoCodigo);
  if (tramo) emitir(`tramo:${lineaCodigo}-${tramoCodigo}`, 'tramo:actualizado', tramo);
  return tramo;
}

rutasCatalogoV3.get('/lineas', autenticar(), async (_req, res) => res.json(await catalogo()));
rutasCatalogoV3.get('/publico/lineas', async (_req, res) => res.json(await catalogo()));
rutasCatalogoV3.get('/central/lineas', ...central, async (_req, res) => res.json(await catalogo()));
rutasCatalogoV3.post(
  '/central/lineas',
  ...central,
  validar(datosLinea.extend({ codigo })),
  async (req, res) => {
    const {
      codigo: codigoLinea,
      nombre: nombreLinea,
      tipo: tipoLinea,
      color: colorLinea,
    } = req.body;
    await escritura((bd) =>
      bd.query('INSERT INTO pasaje.lineas (codigo, nombre, tipo, color) VALUES ($1, $2, $3, $4)', [
        codigoLinea,
        nombreLinea,
        tipoLinea,
        colorLinea,
      ]),
    );
    invalidarCaches();
    res.status(201).json((await catalogo(pool, { lineaCodigo: codigoLinea }))[0]);
  },
);
rutasCatalogoV3.get('/admin/lineas', ...panel, async (req, res) => {
  res.json(
    await catalogo(pool, { usuarioId: req.usuario.rol === 'central' ? undefined : req.usuario.id }),
  );
});
rutasCatalogoV3.put(
  '/admin/lineas/:l',
  ...panel,
  parametroLinea,
  validar(datosLinea.partial()),
  async (req, res) => {
    const { l } = req.validado.params;
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, l, req.usuario);
      const { nombre: nombreLinea, tipo: tipoLinea, color: colorLinea } = req.body;
      await bd.query('UPDATE pasaje.lineas SET nombre=$2, tipo=$3, color=$4 WHERE id=$1', [
        linea.id,
        nombreLinea ?? linea.nombre,
        tipoLinea ?? linea.tipo,
        colorLinea ?? linea.color,
      ]);
      if (tipoLinea && tipoLinea !== linea.tipo) {
        await validarEscala(bd, linea.id);
        await bd.query(
          'INSERT INTO pasaje.lineas_historial (linea_id,tipo,cambiado_por) VALUES ($1,$2,$3)',
          [linea.id, tipoLinea, req.usuario.id],
        );
      }
    });
    invalidarCaches();
    const [linea] = await catalogo(pool, { lineaCodigo: l });
    for (const tramo of linea.tramos)
      emitir(`tramo:${l}-${tramo.codigo}`, 'tramo:actualizado', tramo);
    res.json(linea);
  },
);
rutasCatalogoV3.post(
  '/admin/lineas/:l/tramos',
  ...panel,
  parametroLinea,
  validar(baseTramo.extend({ codigo })),
  async (req, res) => {
    const { l } = req.validado.params;
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, l, req.usuario);
      const {
        rows: [tramo],
      } = await bd.query(
        'INSERT INTO pasaje.tramos (linea_id,codigo,nombre,km) VALUES ($1,$2,$3,$4) RETURNING id',
        [linea.id, req.body.codigo, req.body.nombre, req.body.km],
      );
      await validarEscala(bd, linea.id);
      await registrarPrecio(bd, tramo.id, req.body.km, null, req.usuario.id);
    });
    invalidarCaches();
    res.status(201).json(await publicarTramo(l, req.body.codigo));
  },
);
rutasCatalogoV3.put(
  '/admin/lineas/:l/tramos/:t',
  ...panel,
  parametrosTramo,
  validar(cambiosTramo),
  async (req, res) => {
    const { l, t } = req.validado.params;
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, l, req.usuario);
      const tramo = await buscarTramo(bd, linea.id, t);
      const km = req.body.km ?? tramo.km;
      const manual =
        req.body.tarifaManual === undefined ? tramo.tarifa_manual : req.body.tarifaManual;
      await bd.query(
        'UPDATE pasaje.tramos SET nombre=$2,km=$3,tarifa_manual=$4,color=$5 WHERE id=$1',
        [tramo.id, req.body.nombre ?? tramo.nombre, km, manual, req.body.color ?? tramo.color],
      );
      await validarEscala(bd, linea.id);
      if (km !== tramo.km || manual !== tramo.tarifa_manual) {
        await registrarPrecio(bd, tramo.id, km, manual, req.usuario.id);
      }
    });
    invalidarCaches();
    res.json(await publicarTramo(l, t));
  },
);
rutasCatalogoV3.delete(
  '/admin/lineas/:l/tramos/:t',
  ...panel,
  parametrosTramo,
  async (req, res) => {
    const { l, t } = req.validado.params;
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, l, req.usuario);
      const tramo = await buscarTramo(bd, linea.id, t);
      const { rowCount } = await bd.query(
        'SELECT 1 FROM pasaje.turnos WHERE tramo_id=$1 AND terminado_en IS NULL',
        [tramo.id],
      );
      if (rowCount) throw new ErrorApp('CONFLICTO', 'Hay unidades trabajando en ese tramo');
      await bd.query('DELETE FROM pasaje.tramos_guardados WHERE tramo_id=$1', [tramo.id]);
      const {
        rows: [{ conHistorial }],
      } = await bd.query(
        `
        SELECT (EXISTS (SELECT 1 FROM pasaje.turnos WHERE tramo_id=$1)
          OR EXISTS (SELECT 1 FROM pasaje.cobros WHERE tramo_id=$1)) AS "conHistorial"`,
        [tramo.id],
      );
      if (conHistorial)
        await bd.query('UPDATE pasaje.tramos SET archivado_en=now() WHERE id=$1', [tramo.id]);
      else await bd.query('DELETE FROM pasaje.tramos WHERE id=$1', [tramo.id]);
    });
    invalidarCaches();
    res.status(204).end();
  },
);

async function registrarPrecio(bd, tramoId, km, manual, usuarioId) {
  await bd.query(
    'INSERT INTO pasaje.tramos_historial (tramo_id,km,tarifa_manual,cambiado_por) VALUES ($1,$2,$3,$4)',
    [tramoId, km, manual, usuarioId],
  );
}

rutasCatalogoV3.get('/admin/lineas/:l/precios', ...panel, parametroLinea, async (req, res) => {
  const { l } = req.validado.params;
  res.json(
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, l, req.usuario);
      const [{ tramos }] = await catalogo(bd, { lineaCodigo: l });
      const { tabulador } = await vigenteYProximo(bd);
      const { rows } = await bd.query(
        `
      SELECT h.tramo_id, h.km, h.tarifa_manual AS "tarifaManual", h.cambiado_por AS "cambiadoPor",
        h.cambiado_en AS "cambiadoEn" FROM pasaje.tramos_historial h
      JOIN pasaje.tramos t ON t.id=h.tramo_id WHERE t.linea_id=$1 ORDER BY h.cambiado_en DESC`,
        [linea.id],
      );
      const { rows: historialTipo } = await bd.query(
        `
      SELECT tipo,cambiado_por AS "cambiadoPor",cambiado_en AS "cambiadoEn"
      FROM pasaje.lineas_historial WHERE linea_id=$1 ORDER BY cambiado_en DESC`,
        [linea.id],
      );
      return tramos.map((tramo) => ({
        tramoCodigo: tramo.codigo,
        nombre: tramo.nombre,
        km: tramo.km,
        precioGaceta: tarifaCompleta(linea, { km: tramo.km }, tabulador),
        tarifaManual: tramo.tarifaManual,
        precioAplicado: tramo.tarifaCompleta,
        precios: tramo.precios,
        historial: rows
          .filter((fila) => fila.tramo_id === tramo.id)
          .map(({ tramo_id: _id, ...fila }) => fila),
        historialTipo,
      }));
    }),
  );
});

rutasCatalogoV3.put(
  '/admin/lineas/:l/tramos/:t/recorridos',
  autenticar(),
  exigirRol('admin_linea', 'central', 'chofer'),
  parametrosTramo,
  validar(recorridos),
  async (req, res) => {
    const { l, t } = req.validado.params;
    await escritura(async (bd) => {
      const linea = await lineaParaRecorrido(bd, l, req.usuario);
      const tramo = await buscarTramo(bd, linea.id, t);
      const { ida, vueltaIgualIda } = req.body;
      const vuelta = vueltaIgualIda ? null : req.body.vuelta;
      await guardarFijas(bd, tramo.id, 'ida', ida.paradas);
      await guardarFijas(bd, tramo.id, 'vuelta', vuelta?.paradas ?? []);
      await bd.query(
        `UPDATE pasaje.tramos SET vuelta_igual_ida=$2, ida_desde=$3, ida_hasta=$4,
        trazo=$5, vuelta_desde=$6, vuelta_hasta=$7, trazo_vuelta=$8, paradas=$9 WHERE id=$1`,
        [
          tramo.id,
          vueltaIgualIda,
          ida.desde,
          ida.hasta,
          ida.trazo === null ? null : JSON.stringify(ida.trazo),
          vuelta?.desde ?? null,
          vuelta?.hasta ?? null,
          vuelta?.trazo == null ? null : JSON.stringify(vuelta.trazo),
          JSON.stringify(ida.paradas.map(({ nombre, lat, lng }) => ({ nombre, lat, lng }))),
        ],
      );
    });
    invalidarCaches();
    res.json(await publicarTramo(l, t));
  },
);

async function lineaParaRecorrido(bd, codigoLinea, usuario) {
  if (usuario.rol !== 'chofer') return obtenerLinea(bd, codigoLinea, usuario);
  const {
    rows: [linea],
  } = await bd.query(
    `
    SELECT l.id, u.permisos FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
    JOIN pasaje.usuarios u ON u.id=un.chofer_id
    WHERE un.chofer_id=$1 AND l.codigo=$2 AND un.archivada_en IS NULL FOR UPDATE OF l, un`,
    [usuario.id, codigoLinea],
  );
  if (!linea) throw rol();
  if (!linea.permisos.editarParadas)
    throw new ErrorApp('SIN_PERMISO', 'No tienes permiso para editar el recorrido');
  return linea;
}

async function guardarFijas(bd, tramoId, sentido, paradas) {
  const conservar = [];
  for (const [i, parada] of paradas.entries()) {
    const valores = [tramoId, sentido, i + 1, parada.nombre, parada.lat, parada.lng];
    const {
      rows: [fila],
    } = parada.id
      ? await bd.query(
          `UPDATE pasaje.paradas SET orden=$3,nombre=$4,lat=$5,lng=$6
          WHERE tramo_id=$1 AND sentido=$2 AND tipo='fija' AND id=$7 RETURNING id`,
          [...valores, parada.id],
        )
      : await bd.query(
          `INSERT INTO pasaje.paradas (tramo_id,sentido,orden,nombre,lat,lng,tipo)
          VALUES ($1,$2,$3,$4,$5,$6,'fija') RETURNING id`,
          valores,
        );
    if (!fila || conservar.includes(fila.id))
      throw new ErrorApp(
        'VALIDACION',
        'La parada fija no pertenece a este recorrido o está repetida',
      );
    conservar.push(fila.id);
  }
  await bd.query(
    "DELETE FROM pasaje.paradas WHERE tramo_id=$1 AND sentido=$2 AND tipo='fija' AND NOT (id=ANY($3::uuid[]))",
    [tramoId, sentido, conservar],
  );
}
