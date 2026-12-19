import { Router } from 'express';
import { z } from 'zod';
import { fechaVenezuela } from '../../../shared/tarifa.js';
import { pool } from '../../bd/pool.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { emitir } from '../../tiempoReal/emisor.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import { serializarUnidadV3 } from '../unidades/serializadores.js';
import { catalogo } from './catalogo.js';
import {
  codigo,
  escritura,
  noExiste,
  punto,
  sentido,
  tramoInvalido,
  tramoParams,
} from './comun.js';

const motivos = {
  sin_senal: 'Tu turno se cerró: 20 min sin señal',
  unidad_reasignada: 'Te asignaron otra unidad',
  eliminado: 'Se eliminó tu asignación',
};
const ordenEstados = ['en_ruta', 'en_parada', 'fin_de_jornada', 'fuera_de_servicio'];
const estado = z.enum(['en_parada', 'en_ruta']);
const lectura = [autenticar(), exigirRol('chofer', 'recolector')];
const chofer = [autenticar(), exigirRol('chofer')];
export const rutasTurnos = Router();

export function corteSiguiente(ahora = new Date()) {
  const corte = new Date(`${fechaVenezuela(ahora).fecha}T08:00:00.000Z`);
  corte.setUTCDate(corte.getUTCDate() + 1);
  return corte;
}

async function asignada(bd, usuario, bloquear = false) {
  const columna = usuario.rol === 'chofer' ? 'chofer_id' : 'recolector_id';
  const {
    rows: [unidad],
  } = await bd.query(
    `
    SELECT un.*,l.codigo AS linea_codigo,t.codigo AS ultimo_tramo_codigo
    FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
    LEFT JOIN pasaje.tramos t ON t.id=un.ultimo_tramo_id
    WHERE un.${columna}=$1 AND un.archivada_en IS NULL ${bloquear ? 'FOR UPDATE OF un' : ''}`,
    [usuario.id],
  );
  return unidad;
}

function requiereUnidad(unidad) {
  if (!unidad) throw new ErrorApp('SIN_UNIDAD', 'Aún no tienes una unidad asignada');
  return unidad;
}

async function buscarAbierto(bd, unidadId) {
  const {
    rows: [turno],
  } = await bd.query(
    `
    SELECT tu.*, t.codigo AS tramo_codigo FROM pasaje.turnos tu JOIN pasaje.tramos t ON t.id=tu.tramo_id
    WHERE tu.unidad_id=$1 AND tu.terminado_en IS NULL`,
    [unidadId],
  );
  return turno;
}

function salidaTurno(turno, unidad) {
  return {
    id: turno.id,
    unidad: serializarUnidadV3(unidad),
    tramoCodigo: turno.tramo_codigo,
    sentido: turno.sentido,
    estado: turno.estado,
    salidaEstimadaEn: turno.salida_estimada_en,
    iniciadoEn: turno.iniciado_en,
  };
}

export async function cerrarTurno(bd, unidad, motivo, finJornadaHasta = null) {
  const turno = await buscarAbierto(bd, unidad.id);
  if (!turno) return null;
  await bd.query('UPDATE pasaje.turnos SET terminado_en=now(),motivo_fin=$2 WHERE id=$1', [
    turno.id,
    motivo,
  ]);
  await bd.query('UPDATE pasaje.unidades SET fin_jornada_hasta=$2,ultimo_tramo_id=$3 WHERE id=$1', [
    unidad.id,
    finJornadaHasta,
    turno.tramo_id,
  ]);
  await bd.query('DELETE FROM pasaje.ubicaciones_unidad WHERE unidad_id=$1', [unidad.id]);
  if (motivos[motivo]) {
    await bd.query('UPDATE pasaje.usuarios SET ultimo_cierre_turno=$2 WHERE id=$1', [
      turno.chofer_id,
      motivo,
    ]);
  }
  const [datos] = finJornadaHasta ? await unidadesVivas(bd, [unidad.codigo]) : [];
  return { unidad, turno, motivo, datos };
}

export async function avisarCierre(cierre) {
  if (!cierre) return;
  const { unidad, turno, motivo, datos } = cierre;
  if (motivos[motivo]) emitir(`usuario:${turno.chofer_id}`, 'turno:cerrado', { motivo });
  if (datos) emitirUnidad(unidad, 'unidad:estado', datos);
  else emitirFueraServicio(unidad, turno.tramo_codigo);
}

function emitirFueraServicio(unidad, tramoCodigo) {
  emitirUnidad(unidad, 'unidad:estado', {
    unidadCodigo: unidad.codigo,
    placa: unidad.placa,
    lineaCodigo: unidad.linea_codigo,
    tramoCodigo,
    sentido: null,
    hacia: null,
    estado: 'fuera_de_servicio',
    salidaEstimadaEn: null,
    finJornadaHasta: null,
    chofer: null,
    ubicacion: null,
  });
}

async function sinTurno(bd, usuarioId) {
  const {
    rows: [usuario],
  } = await bd.query('SELECT ultimo_cierre_turno FROM pasaje.usuarios WHERE id=$1', [usuarioId]);
  const motivo = usuario?.ultimo_cierre_turno;
  return new ErrorApp(
    'SIN_TURNO',
    motivos[motivo] ?? 'No tienes un turno activo',
    motivo ? { detalle: { motivo } } : undefined,
  );
}

export async function contextoChofer(bd, usuario) {
  const unidad = await asignada(bd, usuario, true);
  const turno = unidad && (await buscarAbierto(bd, unidad.id));
  if (!turno) throw await sinTurno(bd, usuario.id);
  return { unidad, turno };
}

async function tramoDeUnidad(bd, unidad, codigoTramo) {
  const {
    rows: [tramo],
  } = await bd.query(
    `
    SELECT id,codigo FROM pasaje.tramos WHERE linea_id=$1 AND codigo=$2 AND archivado_en IS NULL FOR SHARE`,
    [unidad.linea_id, codigoTramo],
  );
  if (!tramo) throw tramoInvalido();
  return tramo;
}

export async function unidadesVivas(bd = pool, codigos = null) {
  const { rows } = await bd.query(
    `
    SELECT un.codigo AS "unidadCodigo", un.placa, l.codigo AS "lineaCodigo", t.codigo AS "tramoCodigo",
      tu.sentido, CASE WHEN tu.sentido='ida' THEN coalesce(t.ida_hasta,t.nombre)
        WHEN t.vuelta_igual_ida THEN coalesce(t.ida_desde,t.nombre)
        ELSE coalesce(t.vuelta_hasta,t.ida_desde,t.nombre) END AS hacia,
      CASE WHEN abierto.id IS NULL THEN 'fin_de_jornada' ELSE tu.estado END AS estado,
      CASE WHEN abierto.id IS NOT NULL AND tu.estado='en_parada' THEN tu.salida_estimada_en END AS "salidaEstimadaEn",
      CASE WHEN abierto.id IS NULL THEN un.fin_jornada_hasta END AS "finJornadaHasta",
      CASE WHEN u.id IS NOT NULL THEN jsonb_build_object('nombre',u.nombre) END AS chofer,
      CASE WHEN abierto.id IS NOT NULL AND ub.actualizado_en > now()-interval '5 minutes'
        THEN jsonb_build_object('lat',ub.lat,'lng',ub.lng) END AS ubicacion,
      ub.actualizado_en
    FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
    LEFT JOIN pasaje.turnos abierto ON abierto.unidad_id=un.id AND abierto.terminado_en IS NULL
    JOIN LATERAL (
      SELECT tt.* FROM pasaje.turnos tt WHERE tt.unidad_id=un.id AND
        (tt.id=abierto.id OR (abierto.id IS NULL AND un.fin_jornada_hasta>now()
          AND tt.tramo_id=un.ultimo_tramo_id AND tt.motivo_fin='fin_de_jornada'))
      ORDER BY tt.iniciado_en DESC LIMIT 1
    ) tu ON true
    JOIN pasaje.tramos t ON t.id=tu.tramo_id AND t.archivado_en IS NULL
    LEFT JOIN pasaje.usuarios u ON u.id=tu.chofer_id
    LEFT JOIN pasaje.ubicaciones_unidad ub ON ub.unidad_id=un.id
    WHERE un.archivada_en IS NULL
      AND (abierto.id IS NULL OR abierto.ultima_actividad_en>now()-interval '20 minutes')
      AND ($1::int[] IS NULL OR un.codigo=ANY($1))
    ORDER BY un.codigo`,
    [codigos],
  );
  return rows
    .map(({ actualizado_en, ...fila }) => ({
      ...fila,
      ubicacion: fila.ubicacion && { ...fila.ubicacion, actualizadoEn: actualizado_en },
    }))
    .sort((a, b) => ordenEstados.indexOf(a.estado) - ordenEstados.indexOf(b.estado));
}

function emitirUnidad(unidad, evento, datos, tramoAnterior) {
  const salas = new Set(['central', `linea:${unidad.linea_codigo}`]);
  for (const tramo of [datos.tramoCodigo, tramoAnterior]) {
    if (tramo != null) salas.add(`tramo:${unidad.linea_codigo}-${tramo}`);
  }
  if (evento === 'unidad:estado' && unidad.recolector_id)
    salas.add(`usuario:${unidad.recolector_id}`);
  emitir([...salas], evento, datos);
}

export function armarEnVivo(linea, tramo, unidades) {
  const seleccion = unidades.filter(
    (u) => u.lineaCodigo === linea.codigo && u.tramoCodigo === tramo.codigo,
  );
  return {
    linea: { codigo: linea.codigo, nombre: linea.nombre, color: linea.color },
    tramo,
    enRuta: seleccion.filter((u) => u.estado === 'en_ruta').length,
    enParada: seleccion.filter((u) => u.estado === 'en_parada').length,
    unidades: seleccion,
  };
}

rutasTurnos.get('/turno', ...lectura, async (req, res) => {
  await vencerOperacion();
  const { unidad, turno } = await escritura(async (bd) => {
    const unidad = requiereUnidad(await asignada(bd, req.usuario, true));
    return { unidad, turno: await buscarAbierto(bd, unidad.id) };
  });
  res.json({
    turno: turno ? salidaTurno(turno, unidad) : null,
    unidad: serializarUnidadV3(unidad),
    permisos:
      req.usuario.rol === 'chofer'
        ? { cerrarJornada: false, editarParadas: false, ...req.usuario.permisos }
        : null,
  });
});
rutasTurnos.post(
  '/turno',
  ...chofer,
  validar(z.object({ tramoCodigo: codigo, sentido })),
  async (req, res) => {
    await vencerOperacion();
    const { unidad, turno, datos } = await escritura(async (bd) => {
      const unidad = requiereUnidad(await asignada(bd, req.usuario, true));
      if (await buscarAbierto(bd, unidad.id))
        throw new ErrorApp('CONFLICTO', 'Ya tienes un turno activo');
      const tramo = await tramoDeUnidad(bd, unidad, req.body.tramoCodigo);
      const {
        rows: [turno],
      } = await bd.query(
        `
      INSERT INTO pasaje.turnos (unidad_id,chofer_id,tramo_id,sentido) VALUES ($1,$2,$3,$4) RETURNING *`,
        [unidad.id, req.usuario.id, tramo.id, req.body.sentido],
      );
      await bd.query(
        'UPDATE pasaje.unidades SET fin_jornada_hasta=NULL,ultimo_tramo_id=$2 WHERE id=$1',
        [unidad.id, tramo.id],
      );
      await bd.query('DELETE FROM pasaje.ubicaciones_unidad WHERE unidad_id=$1', [unidad.id]);
      await bd.query('UPDATE pasaje.usuarios SET ultimo_cierre_turno=NULL WHERE id=$1', [
        req.usuario.id,
      ]);
      const [datos] = await unidadesVivas(bd, [unidad.codigo]);
      return { unidad, turno: { ...turno, tramo_codigo: tramo.codigo }, datos };
    });
    const anterior = unidad.fin_jornada_hasta > new Date() ? unidad.ultimo_tramo_codigo : null;
    emitirUnidad(unidad, 'unidad:estado', datos, anterior);
    res.json(salidaTurno(turno, unidad));
  },
);
rutasTurnos.put(
  '/turno',
  ...chofer,
  validar(
    z
      .object({
        tramoCodigo: codigo,
        sentido,
        estado,
        salidaEnMin: z.number().int().min(0).max(1440).nullable(),
      })
      .partial(),
  ),
  async (req, res) => {
    await vencerOperacion();
    const { unidad, actualizado, anterior, datos } = await escritura(async (bd) => {
      const { unidad, turno } = await contextoChofer(bd, req.usuario);
      const tramo = await tramoDeUnidad(bd, unidad, req.body.tramoCodigo ?? turno.tramo_codigo);
      const nuevoEstado = req.body.estado ?? turno.estado;
      let salida = null;
      if (nuevoEstado === 'en_parada') {
        if (req.body.salidaEnMin === undefined) salida = turno.salida_estimada_en;
        else if (req.body.salidaEnMin !== null)
          salida = new Date(Date.now() + req.body.salidaEnMin * 60_000);
      }
      const {
        rows: [actualizado],
      } = await bd.query(
        `
        UPDATE pasaje.turnos SET tramo_id=$2,sentido=$3,estado=$4,salida_estimada_en=$5,ultima_actividad_en=now()
        WHERE id=$1 RETURNING *`,
        [turno.id, tramo.id, req.body.sentido ?? turno.sentido, nuevoEstado, salida],
      );
      const [datos] = await unidadesVivas(bd, [unidad.codigo]);
      return {
        unidad,
        actualizado: { ...actualizado, tramo_codigo: tramo.codigo },
        anterior: turno.tramo_codigo,
        datos,
      };
    });
    emitirUnidad(unidad, 'unidad:estado', datos, anterior);
    res.json(salidaTurno(actualizado, unidad));
  },
);
rutasTurnos.delete(
  '/turno',
  ...chofer,
  validar(z.object({ finJornada: z.enum(['true', 'false']).optional() }), 'query'),
  async (req, res) => {
    await vencerOperacion();
    const fin = req.validado.query.finJornada === 'true';
    if (fin && !req.usuario.permisos.cerrarJornada)
      throw new ErrorApp('SIN_PERMISO', 'No tienes permiso para cerrar la jornada');
    const cierre = await escritura(async (bd) => {
      const unidad = requiereUnidad(await asignada(bd, req.usuario, true));
      return cerrarTurno(
        bd,
        unidad,
        fin ? 'fin_de_jornada' : 'fuera_de_servicio',
        fin ? corteSiguiente() : null,
      );
    });
    await avisarCierre(cierre);
    res.status(204).end();
  },
);
rutasTurnos.post(
  '/ubicaciones',
  autenticar({ permitirEliminado: true }),
  exigirRol('chofer'),
  validar(punto),
  async (req, res) => {
    await vencerOperacion();
    const { unidad, datos } = await escritura(async (bd) => {
      const { unidad, turno } = await contextoChofer(bd, req.usuario);
      await bd.query('UPDATE pasaje.turnos SET ultima_actividad_en=now() WHERE id=$1', [turno.id]);
      await bd.query(
        `
      INSERT INTO pasaje.ubicaciones_unidad (unidad_id,lat,lng,actualizado_en) VALUES ($1,$2,$3,now())
      ON CONFLICT (unidad_id) DO UPDATE SET lat=$2,lng=$3,actualizado_en=now()`,
        [unidad.id, req.body.lat, req.body.lng],
      );
      const [datos] = await unidadesVivas(bd, [unidad.codigo]);
      return { unidad, datos };
    });
    if (datos?.ubicacion) {
      const { unidadCodigo, placa, lineaCodigo, tramoCodigo, sentido, hacia, estado, ubicacion } =
        datos;
      emitirUnidad(unidad, 'unidad:ubicacion', {
        unidadCodigo,
        placa,
        lineaCodigo,
        tramoCodigo,
        sentido,
        hacia,
        estado,
        ...ubicacion,
      });
    }
    res.status(204).end();
  },
);

rutasTurnos.get(
  '/lineas/:l/tramos/:t/en-vivo',
  autenticar(),
  validar(tramoParams, 'params'),
  async (req, res) => {
    const { l, t } = req.validado.params;
    const [[linea], unidades] = await Promise.all([
      catalogo(pool, { lineaCodigo: l }),
      unidadesVivas(),
    ]);
    const tramo = linea?.tramos.find((item) => item.codigo === t);
    if (!tramo) throw noExiste('Ese tramo no existe');
    res.json(armarEnVivo(linea, tramo, unidades));
  },
);
rutasTurnos.get(
  '/mapa/unidades',
  autenticar(),
  validar(
    z.object({
      tramos: z
        .string()
        .regex(/^\d{1,5}-\d{1,5}(,\d{1,5}-\d{1,5})*$/)
        .max(239)
        .refine((tramos) =>
          tramos.split(/[-,]/).every((valor) => codigo.safeParse(Number(valor)).success),
        )
        .optional(),
    }),
    'query',
  ),
  async (req, res) => {
    const filtro = req.validado.query.tramos
      ?.split(',')
      .map((clave) => clave.split('-').map(Number).join('-'));
    const unidades = await unidadesVivas();
    res.json(
      filtro
        ? unidades.filter((u) => filtro.includes(`${u.lineaCodigo}-${u.tramoCodigo}`))
        : unidades,
    );
  },
);

export async function vencerOperacion() {
  const cierres = await escritura(async (bd) => {
    const { rows } = await bd.query(`
      SELECT un.*,l.codigo AS linea_codigo FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
      JOIN pasaje.turnos t ON t.unidad_id=un.id AND t.terminado_en IS NULL
      WHERE t.ultima_actividad_en<=now()-interval '20 minutes' ORDER BY un.id FOR UPDATE OF un SKIP LOCKED`);
    const cierres = [];
    for (const unidad of rows) {
      const turno = await buscarAbierto(bd, unidad.id);
      if (turno && Date.now() - turno.ultima_actividad_en.getTime() >= 1_200_000) {
        cierres.push(await cerrarTurno(bd, unidad, 'sin_senal'));
      }
    }
    return cierres;
  });
  await Promise.all(cierres.map(avisarCierre));
}

export async function vencerJornadas() {
  const { rows } = await pool.query(`
    UPDATE pasaje.unidades un SET fin_jornada_hasta=NULL
    FROM pasaje.tramos t, pasaje.lineas l
    WHERE un.fin_jornada_hasta<=now() AND un.ultimo_tramo_id=t.id AND un.linea_id=l.id
    RETURNING un.codigo,un.placa,un.recolector_id,l.codigo AS linea_codigo,t.codigo AS tramo_codigo`);
  for (const unidad of rows) emitirFueraServicio(unidad, unidad.tramo_codigo);
}
