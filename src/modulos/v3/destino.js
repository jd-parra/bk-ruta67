import { Router } from 'express';
import { z } from 'zod';
import { distanciaM, proyectarEnTrazo } from '../../../shared/geo.js';
import { pool, conTransaccion } from '../../bd/pool.js';
import { autenticar } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { catalogo } from './catalogo.js';
import { unidadesVivas } from './turnos.js';

export const rutasDestino = Router();
const RADIO_M = 400;
const BBOX = '-71.33,8.72,-71.02,8.48';
const normalizar = (valor) =>
  valor.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
const coordenada = (min, max) =>
  z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number)
    .pipe(z.number().min(min).max(max));
const lat = coordenada(-90, 90);
const lng = coordenada(-180, 180);
const consultaDestino = z
  .object({ lat, lng, origenLat: lat.optional(), origenLng: lng.optional() })
  .refine(
    ({ origenLat, origenLng }) => (origenLat === undefined) === (origenLng === undefined),
    'Envía las dos coordenadas del origen',
  );

export function resolverDestino(lineas, unidades, destino, origen) {
  const opciones = [];
  for (const linea of lineas) {
    for (const tramo of linea.tramos) {
      for (const recorrido of Object.values(tramo.recorridos)) {
        const trazo = recorrido.trazo ?? recorrido.paradas.map((p) => [p.lat, p.lng]);
        const llegada = proyectarEnTrazo(destino, trazo);
        if (!llegada) continue;
        if (origen) {
          const inicio = proyectarEnTrazo(origen, trazo);
          if (inicio.distancia >= RADIO_M || inicio.posicion >= llegada.posicion) continue;
        }
        const paradas = recorrido.paradas
          .filter((p) => !p.suspendida)
          .map((p) => ({
            parada: p,
            distancia: distanciaM([p.lat, p.lng], destino),
          }))
          .sort((a, b) => a.distancia - b.distancia);
        const candidatas = unidades.filter(
          (u) =>
            u.lineaCodigo === linea.codigo &&
            u.tramoCodigo === tramo.codigo &&
            u.sentido === recorrido.sentido &&
            u.estado === 'en_ruta' &&
            u.ubicacion &&
            proyectarEnTrazo([u.ubicacion.lat, u.ubicacion.lng], trazo).posicion < llegada.posicion,
        );
        opciones.push({
          exacto: llegada.distancia < RADIO_M,
          linea: { codigo: linea.codigo, nombre: linea.nombre, color: linea.color },
          tramo: { codigo: tramo.codigo, nombre: tramo.nombre, precios: tramo.precios },
          sentido: recorrido.sentido,
          hacia: recorrido.hasta,
          bajarseEn: paradas[0]?.parada ?? null,
          distanciaDestinoM: Math.round(paradas[0]?.distancia ?? llegada.distancia),
          unidades: candidatas,
        });
      }
    }
  }
  opciones.sort(
    (a, b) =>
      Number(b.unidades.length > 0) - Number(a.unidades.length > 0) ||
      a.distanciaDestinoM - b.distanciaDestinoM,
  );
  const exactos = opciones.filter((o) => o.exacto).map(sinMarca);
  return { exactos, cercanos: exactos.length ? [] : opciones.slice(0, 5).map(sinMarca) };
}

function sinMarca({ exacto: _exacto, ...opcion }) {
  return opcion;
}

rutasDestino.get('/destino', autenticar(), validar(consultaDestino, 'query'), async (req, res) => {
  const { lat, lng, origenLat, origenLng } = req.validado.query;
  const [lineas, unidades] = await Promise.all([catalogo(), unidadesVivas()]);
  res.json(
    resolverDestino(
      lineas,
      unidades,
      [lat, lng],
      origenLat === undefined ? undefined : [origenLat, origenLng],
    ),
  );
});

rutasDestino.get(
  '/lugares/buscar',
  autenticar(),
  validar(
    z.object({
      q: z.string().trim().min(2).max(150),
      confirmada: z.enum(['true', 'false']).optional(),
    }),
    'query',
  ),
  async (req, res) => {
    const { q, confirmada } = req.validado.query;
    const { rows } = await pool.query(`
    SELECT DISTINCT ON (p.nombre,p.lat,p.lng) p.nombre,l.nombre AS direccion,p.lat,p.lng,'parada' AS fuente
    FROM pasaje.paradas p JOIN pasaje.tramos t ON t.id=p.tramo_id JOIN pasaje.lineas l ON l.id=t.linea_id
    WHERE t.archivado_en IS NULL AND (p.tipo='fija' OR p.hasta>now())
    ORDER BY p.nombre,p.lat,p.lng,l.codigo`);
    const clave = normalizar(q);
    const paradas = rows.filter((p) => normalizar(p.nombre).includes(clave)).slice(0, 8);
    const mapa = await geocodificar(q, clave, confirmada === 'true');
    res.json([...paradas, ...mapa]);
  },
);

async function geocodificar(consulta, clave, confirmada) {
  const proveedor = process.env.NOMINATIM_URL;
  if (!proveedor) return [];
  let url;
  try {
    url = new URL(proveedor);
  } catch {
    return [];
  }
  if (!['https:', 'http:'].includes(url.protocol)) return [];
  if (url.hostname === 'nominatim.openstreetmap.org' && !confirmada) return [];
  const cacheClave = `${url.origin}${url.pathname}|${clave}`;
  const cache = async (bd) =>
    (
      await bd.query(
        `
    SELECT resultados FROM pasaje.cache_geocodificacion
    WHERE consulta=$1 AND creado_en>now()-interval '30 days'`,
        [cacheClave],
      )
    ).rows[0]?.resultados;
  const existente = await cache(pool);
  if (existente) return existente;
  return conTransaccion(async (bd) => {
    // El mismo servidor puede tener varias instancias. La BD serializa los accesos al proveedor.
    const {
      rows: [{ libre }],
    } = await bd.query('SELECT pg_try_advisory_xact_lock(67302) AS libre');
    if (!libre) return [];
    const reciente = await cache(bd);
    if (reciente) return reciente;
    const { rowCount } = await bd.query(`
      SELECT 1 FROM pasaje.cache_geocodificacion WHERE consulta='__pasaje_nominatim__'
        AND creado_en>clock_timestamp()-interval '1 second'`);
    if (rowCount) return [];
    await bd.query(`
      INSERT INTO pasaje.cache_geocodificacion (consulta,resultados,creado_en)
      VALUES ('__pasaje_nominatim__','[]',clock_timestamp())
      ON CONFLICT (consulta) DO UPDATE SET creado_en=clock_timestamp()`);
    url.search = new URLSearchParams({
      q: consulta,
      format: 'jsonv2',
      viewbox: BBOX,
      bounded: '1',
      countrycodes: 've',
      limit: '5',
    });
    let resultados;
    try {
      const respuesta = await fetch(url, {
        signal: AbortSignal.timeout(2800),
        headers: { 'User-Agent': 'Pasaje-Ruta67/3', 'Accept-Language': 'es-VE' },
      });
      if (!respuesta.ok) return [];
      const datos = await respuesta.json();
      if (!Array.isArray(datos)) return [];
      resultados = datos.flatMap((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!item.display_name || !(lat >= 8.48 && lat <= 8.72 && lng >= -71.33 && lng <= -71.02))
          return [];
        return [
          {
            nombre: item.name || item.display_name.split(',')[0],
            direccion: item.display_name,
            lat,
            lng,
            fuente: 'mapa',
          },
        ];
      });
    } catch {
      return [];
    }
    await bd.query(
      `
      INSERT INTO pasaje.cache_geocodificacion (consulta,resultados) VALUES ($1,$2)
      ON CONFLICT (consulta) DO UPDATE SET resultados=$2,creado_en=now()`,
      [cacheClave, JSON.stringify(resultados)],
    );
    return resultados;
  });
}
