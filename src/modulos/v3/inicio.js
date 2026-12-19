import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../bd/pool.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { armarUsuario } from '../usuarios/perfil.js';
import { catalogo } from './catalogo.js';
import { codigo, escritura, tramoInvalido } from './comun.js';
import { armarEnVivo, unidadesVivas } from './turnos.js';

export const rutasInicio = Router();
const pasajero = [autenticar(), exigirRol('pasajero')];
const guardado = z.object({
  lineaCodigo: codigo,
  tramoCodigo: codigo,
  orden: z.number().int().min(0).max(2147483647),
});
const lista = z
  .array(guardado)
  .max(10, 'Puedes guardar hasta 10 tramos')
  .refine(
    (tramos) =>
      new Set(tramos.map((t) => `${t.lineaCodigo}-${t.tramoCodigo}`)).size === tramos.length &&
      new Set(tramos.map((t) => t.orden)).size === tramos.length,
    'Hay tramos u órdenes repetidos',
  );

async function listar(bd, usuarioId) {
  const { rows } = await bd.query(
    `
    SELECT l.codigo AS "lineaCodigo",t.codigo AS "tramoCodigo",g.orden
    FROM pasaje.tramos_guardados g JOIN pasaje.tramos t ON t.id=g.tramo_id
    JOIN pasaje.lineas l ON l.id=t.linea_id
    WHERE g.usuario_id=$1 AND t.archivado_en IS NULL ORDER BY g.orden`,
    [usuarioId],
  );
  return rows;
}

rutasInicio.get('/me/tramos', ...pasajero, async (req, res) =>
  res.json(await listar(pool, req.usuario.id)),
);
rutasInicio.put(
  '/me/tramos',
  ...pasajero,
  validar(z.object({ tramos: lista })),
  async (req, res) => {
    res.json(
      await escritura(async (bd) => {
        await bd.query('SELECT 1 FROM pasaje.usuarios WHERE id=$1 FOR UPDATE', [req.usuario.id]);
        await bd.query('DELETE FROM pasaje.tramos_guardados WHERE usuario_id=$1', [req.usuario.id]);
        for (const { lineaCodigo, tramoCodigo, orden } of req.body.tramos) {
          const { rowCount } = await bd.query(
            `
        INSERT INTO pasaje.tramos_guardados (usuario_id,tramo_id,orden)
        SELECT $1,t.id,$4 FROM pasaje.tramos t JOIN pasaje.lineas l ON l.id=t.linea_id
        WHERE l.codigo=$2 AND t.codigo=$3 AND t.archivado_en IS NULL FOR SHARE OF t`,
            [req.usuario.id, lineaCodigo, tramoCodigo, orden],
          );
          if (!rowCount) throw tramoInvalido();
        }
        return listar(bd, req.usuario.id);
      }),
    );
  },
);
rutasInicio.get('/inicio', ...pasajero, async (req, res) => {
  const [usuario, guardados, lineas, unidades] = await Promise.all([
    armarUsuario(req.usuario),
    listar(pool, req.usuario.id),
    catalogo(),
    unidadesVivas(),
  ]);
  const vistas = guardados.flatMap((guardado) => {
    const linea = lineas.find((l) => l.codigo === guardado.lineaCodigo);
    const tramo = linea?.tramos.find((t) => t.codigo === guardado.tramoCodigo);
    return tramo ? [{ guardado, vivo: armarEnVivo(linea, tramo, unidades) }] : [];
  });
  res.json({
    usuario,
    guardados: vistas.map(({ guardado, vivo }) => ({ tramo: guardado, enRuta: vivo.enRuta })),
    abierto: vistas[0]?.vivo ?? null,
  });
});
