import { CATEGORIAS } from '../../../shared/codigos.js';
import { calcularMonto, fechaVenezuela, tarifaCompleta } from '../../../shared/tarifa.js';
import { pool } from '../../bd/pool.js';
import { vigenteYProximo, feriadosRecientes } from '../tabuladores/servicio.js';
import { listarFeriados } from '../tabuladores/repositorio.js';
import { tramoInvalido } from './comun.js';

export function paradaV3(fila, sentido = fila.sentido) {
  return {
    id: fila.id,
    sentido,
    orden: Number(fila.orden),
    nombre: fila.nombre,
    lat: fila.lat,
    lng: fila.lng,
    tipo: fila.tipo,
    suspendida: fila.suspendida_vigente
      ? { motivo: fila.suspendida_motivo, hasta: new Date(fila.suspendida_hasta).toISOString() }
      : null,
    provisional:
      fila.tipo === 'provisional'
        ? {
            motivo: fila.motivo,
            hasta: new Date(fila.hasta).toISOString(),
            creadaPor: fila.creada_por,
          }
        : null,
  };
}

export async function catalogo(bd = pool, { lineaCodigo, usuarioId } = {}) {
  const ahora = new Date();
  const consulta = () =>
    bd.query(
      `
      SELECT l.id, l.codigo, l.nombre, l.tipo, l.color, coalesce(
        jsonb_agg(to_jsonb(t) || jsonb_build_object('paradas_v3', (
          SELECT coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object(
            'suspendida_vigente', p.suspendida_hasta > now()
          ) ORDER BY p.orden, p.id), '[]')
          FROM pasaje.paradas p WHERE p.tramo_id = t.id AND (p.tipo = 'fija' OR p.hasta > now())
        )) ORDER BY t.codigo) FILTER (WHERE t.id IS NOT NULL), '[]'
      ) AS tramos
      FROM pasaje.lineas l
      LEFT JOIN pasaje.tramos t ON l.id = t.linea_id AND t.archivado_en IS NULL
      WHERE ($1::int IS NULL OR l.codigo = $1)
        AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM pasaje.usuarios_lineas ul
          WHERE ul.usuario_id = $2 AND ul.linea_id = l.id))
      GROUP BY l.id ORDER BY l.codigo`,
      [lineaCodigo ?? null, usuarioId ?? null],
    );
  const [{ rows }, { tabulador }, feriados] =
    bd === pool
      ? await Promise.all([consulta(), vigenteYProximo(bd, ahora), feriadosRecientes()])
      : [
          await consulta(),
          await vigenteYProximo(bd, ahora),
          await listarFeriados(bd, fechaVenezuela(ahora).fecha),
        ];
  return rows.map((linea) => ({
    ...linea,
    tramos: linea.tramos.map((tramo) => {
      const ida = {
        sentido: 'ida',
        desde: tramo.ida_desde ?? tramo.nombre,
        hasta: tramo.ida_hasta ?? tramo.nombre,
        trazo: tramo.trazo,
        paradas: tramo.paradas_v3.filter((p) => p.sentido === 'ida').map((p) => paradaV3(p)),
      };
      const paradasVuelta = tramo.paradas_v3
        .filter((p) => p.sentido === 'vuelta')
        .map((p) => paradaV3(p));
      if (tramo.vuelta_igual_ida) {
        paradasVuelta.push(
          ...ida.paradas
            .filter((p) => p.tipo === 'fija')
            .reverse()
            .map((p, i) => ({ ...p, sentido: 'vuelta', orden: i + 1 })),
        );
        paradasVuelta.sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id));
      }
      const vuelta = {
        sentido: 'vuelta',
        desde: tramo.vuelta_desde ?? ida.hasta,
        hasta: tramo.vuelta_hasta ?? ida.desde,
        trazo: tramo.vuelta_igual_ida ? (ida.trazo?.slice().reverse() ?? null) : tramo.trazo_vuelta,
        paradas: paradasVuelta,
      };
      const datos = { ...tramo, tarifaManual: tramo.tarifa_manual };
      return {
        id: tramo.id,
        codigo: tramo.codigo,
        nombre: tramo.nombre,
        km: tramo.km,
        tarifaManual: datos.tarifaManual,
        tarifaCompleta: tarifaCompleta(linea, datos, tabulador),
        precios: Object.fromEntries(
          Object.values(CATEGORIAS).map((categoria) => [
            categoria,
            calcularMonto({
              linea,
              tramo: datos,
              tabulador,
              categoria,
              ocurridoEn: ahora,
              feriados,
            }),
          ]),
        ),
        color: tramo.color ?? linea.color,
        vueltaIgualIda: tramo.vuelta_igual_ida,
        recorridos: { ida, vuelta },
      };
    }),
  }));
}

export async function validarEscala(bd, lineaId) {
  const { rows } = await bd.query(
    `
    SELECT t.nombre, t.km FROM pasaje.tramos t JOIN pasaje.lineas l ON l.id = t.linea_id
    WHERE t.linea_id = $1 AND t.archivado_en IS NULL AND l.tipo = 'suburbana'`,
    [lineaId],
  );
  if (!rows.length) return;
  const { tabulador, todos } = await vigenteYProximo(bd);
  for (const tab of [tabulador, ...todos.filter((t) => new Date(t.vigenteDesde) > new Date())]) {
    const maximo = Math.max(...tab.suburbano.map((r) => r.hastaKm));
    const invalido = rows.find((t) => t.km > maximo);
    if (invalido)
      throw tramoInvalido(`El tramo "${invalido.nombre}" queda fuera de la escala suburbana`);
  }
}
