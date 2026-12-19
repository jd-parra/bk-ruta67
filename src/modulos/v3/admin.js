import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../bd/pool.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { validar } from '../../middlewares/validar.js';
import { invalidarCaches } from '../../utils/cache.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import { armarUsuario } from '../usuarios/perfil.js';
import { buscarPorId } from '../usuarios/repositorio.js';
import { serializarUnidadV3 } from '../unidades/serializadores.js';
import {
  codigo,
  correo,
  escritura,
  fecha,
  idParam,
  noExiste,
  nombre,
  obtenerLinea,
  permisos,
  rol,
  telefono,
} from './comun.js';
import { avisarCierre, cerrarTurno, unidadesVivas } from './turnos.js';

export const rutasAdminV3 = Router();
const panel = [autenticar(), exigirRol('central', 'admin_linea')];
const central = [autenticar(), exigirRol('central')];
const id = validar(idParam, 'params');
const placa = z.string().trim().toUpperCase().min(5).max(10);
const datosUnidad = z.object({ codigo, placa, lineaCodigo: codigo });
const datosPersona = z.object({
  nombre,
  correo,
  telefono: telefono.optional(),
  unidadCodigo: codigo,
});
const datosAdmin = z.object({
  nombre,
  correo,
  lineas: z.array(codigo).refine((codigos) => new Set(codigos).size === codigos.length),
});
const conAcceso = `($1::uuid IS NULL OR EXISTS (SELECT 1 FROM pasaje.usuarios_lineas ul
  WHERE ul.usuario_id=$1 AND ul.linea_id=un.linea_id))`;
const alcance = (usuario) => (usuario.rol === 'central' ? null : usuario.id);

async function buscarUnidad(bd, campo, valor, usuario) {
  const {
    rows: [unidad],
  } = await bd.query(
    `
    SELECT un.*, l.codigo AS linea_codigo, ${conAcceso} AS autorizada
    FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
    WHERE un.${campo}=$2 AND un.archivada_en IS NULL FOR UPDATE OF un`,
    [alcance(usuario), valor],
  );
  if (!unidad) throw noExiste('Esa unidad no existe');
  if (!unidad.autorizada) throw rol();
  return unidad;
}

rutasAdminV3.get('/admin/unidades', ...panel, async (req, res) => {
  const { rows } = await pool.query(
    `
    SELECT un.*,l.codigo AS linea_codigo FROM pasaje.unidades un JOIN pasaje.lineas l ON l.id=un.linea_id
    WHERE un.archivada_en IS NULL AND ${conAcceso} ORDER BY un.codigo`,
    [alcance(req.usuario)],
  );
  res.json(
    rows.map((fila) => ({
      ...serializarUnidadV3(fila),
      choferId: fila.chofer_id,
      recolectorId: fila.recolector_id,
    })),
  );
});
rutasAdminV3.post('/admin/unidades', ...panel, validar(datosUnidad), async (req, res) => {
  const { codigo, placa, lineaCodigo } = req.body;
  res.status(201).json(
    await escritura(async (bd) => {
      const linea = await obtenerLinea(bd, lineaCodigo, req.usuario);
      const {
        rows: [unidad],
      } = await bd.query(
        `
      INSERT INTO pasaje.unidades (codigo,placa,linea_id) VALUES ($1,$2,$3) RETURNING *`,
        [codigo, placa, linea.id],
      );
      return serializarUnidadV3({ ...unidad, linea_codigo: linea.codigo });
    }),
  );
});
rutasAdminV3.put(
  '/admin/unidades/:id',
  ...panel,
  id,
  validar(datosUnidad.omit({ codigo: true }).partial()),
  async (req, res) => {
    const { cierre, unidad } = await escritura(async (bd) => {
      const linea =
        req.body.lineaCodigo === undefined
          ? null
          : await obtenerLinea(bd, req.body.lineaCodigo, req.usuario);
      const unidad = await buscarUnidad(bd, 'id', req.validado.params.id, req.usuario);
      const cambiaLinea = linea && linea.id !== unidad.linea_id;
      const cierre = cambiaLinea ? await cerrarTurno(bd, unidad, 'unidad_reasignada') : null;
      const {
        rows: [actualizada],
      } = await bd.query(
        `
      UPDATE pasaje.unidades SET placa=$2,linea_id=$3,
        fin_jornada_hasta=CASE WHEN $4 THEN NULL ELSE fin_jornada_hasta END,
        ultimo_tramo_id=CASE WHEN $4 THEN NULL ELSE ultimo_tramo_id END WHERE id=$1 RETURNING *`,
        [
          unidad.id,
          req.body.placa ?? unidad.placa,
          linea?.id ?? unidad.linea_id,
          Boolean(cambiaLinea),
        ],
      );
      return {
        cierre,
        unidad: serializarUnidadV3({
          ...actualizada,
          linea_codigo: linea?.codigo ?? unidad.linea_codigo,
        }),
      };
    });
    await avisarCierre(cierre);
    res.json(unidad);
  },
);
rutasAdminV3.delete('/admin/unidades/:id', ...panel, id, async (req, res) => {
  const cierre = await escritura(async (bd) => {
    const unidad = await buscarUnidad(bd, 'id', req.validado.params.id, req.usuario);
    const cierre = await cerrarTurno(bd, unidad, 'eliminado');
    for (const usuarioId of [unidad.chofer_id, unidad.recolector_id].filter(Boolean)) {
      await guardarAlcancePersona(bd, usuarioId, unidad.linea_id);
    }
    await bd.query(
      `UPDATE pasaje.unidades SET archivada_en=now(),chofer_id=NULL,recolector_id=NULL,
      fin_jornada_hasta=NULL WHERE id=$1`,
      [unidad.id],
    );
    return cierre;
  });
  await avisarCierre(cierre);
  res.status(204).end();
});

for (const [ruta, rolPersona, columna] of [
  ['/admin/choferes', 'chofer', 'chofer_id'],
  ['/admin/recolectores', 'recolector', 'recolector_id'],
]) {
  const esquema =
    rolPersona === 'chofer' ? datosPersona.extend({ permisos: permisos.optional() }) : datosPersona;
  rutasAdminV3.get(ruta, ...panel, async (req, res) => {
    const { rows } = await pool.query(
      `
      SELECT u.* FROM pasaje.usuarios u LEFT JOIN pasaje.unidades un ON un.${columna}=u.id
        AND un.archivada_en IS NULL
      WHERE u.rol=$2 AND u.eliminado_en IS NULL AND (${conAcceso} OR
        (un.id IS NULL AND EXISTS (SELECT 1 FROM pasaje.usuarios_lineas propias
          JOIN pasaje.usuarios_lineas gestionadas ON gestionadas.linea_id=propias.linea_id
          WHERE propias.usuario_id=u.id AND gestionadas.usuario_id=$1)))
      ORDER BY u.nombre,u.id`,
      [alcance(req.usuario), rolPersona],
    );
    res.json(await Promise.all(rows.map((fila) => armarUsuario(fila))));
  });
  rutasAdminV3.post(ruta, ...panel, validar(esquema), async (req, res) => {
    const persona = await escritura(async (bd) => {
      const unidad = await buscarUnidad(bd, 'codigo', req.body.unidadCodigo, req.usuario);
      disponible(unidad, columna);
      const {
        rows: [persona],
      } = await bd.query(
        `
        INSERT INTO pasaje.usuarios (nombre,correo,telefono,rol,permisos) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [
          req.body.nombre,
          req.body.correo,
          req.body.telefono ?? null,
          rolPersona,
          req.body.permisos ?? {},
        ],
      );
      await bd.query(`UPDATE pasaje.unidades SET ${columna}=$2 WHERE id=$1`, [
        unidad.id,
        persona.id,
      ]);
      await guardarAlcancePersona(bd, persona.id, unidad.linea_id);
      return armarUsuario(persona, { bd });
    });
    res.status(201).json(persona);
  });
  rutasAdminV3.put(
    `${ruta}/:id`,
    ...panel,
    id,
    validar(esquema.omit({ correo: true }).partial()),
    async (req, res) => {
      const { persona, cierre } = await escritura(async (bd) => {
        const { persona, unidad } = await buscarPersona(
          bd,
          req.validado.params.id,
          rolPersona,
          columna,
          req.usuario,
        );
        let cierre = null;
        if (req.body.unidadCodigo !== undefined && req.body.unidadCodigo !== unidad?.codigo) {
          const destino = await buscarUnidad(bd, 'codigo', req.body.unidadCodigo, req.usuario);
          disponible(destino, columna);
          if (unidad) {
            if (rolPersona === 'chofer')
              cierre = await cerrarTurno(bd, unidad, 'unidad_reasignada');
            await bd.query(`UPDATE pasaje.unidades SET ${columna}=NULL WHERE id=$1`, [unidad.id]);
          }
          await bd.query(`UPDATE pasaje.unidades SET ${columna}=$2 WHERE id=$1`, [
            destino.id,
            persona.id,
          ]);
          await guardarAlcancePersona(bd, persona.id, destino.linea_id);
        }
        const {
          rows: [actualizada],
        } = await bd.query(
          `
        UPDATE pasaje.usuarios SET nombre=$2,telefono=$3,permisos=permisos || $4::jsonb WHERE id=$1 RETURNING *`,
          [
            persona.id,
            req.body.nombre ?? persona.nombre,
            req.body.telefono ?? persona.telefono,
            req.body.permisos ?? {},
          ],
        );
        return { persona: await armarUsuario(actualizada, { bd }), cierre };
      });
      await avisarCierre(cierre);
      res.json(persona);
    },
  );
  rutasAdminV3.delete(`${ruta}/:id`, ...panel, id, async (req, res) => {
    const cierre = await escritura(async (bd) => {
      const { persona, unidad } = await buscarPersona(
        bd,
        req.validado.params.id,
        rolPersona,
        columna,
        req.usuario,
      );
      const cierre =
        unidad && rolPersona === 'chofer' ? await cerrarTurno(bd, unidad, 'eliminado') : null;
      if (unidad)
        await bd.query(`UPDATE pasaje.unidades SET ${columna}=NULL WHERE id=$1`, [unidad.id]);
      await bd.query('UPDATE pasaje.usuarios SET eliminado_en=now() WHERE id=$1', [persona.id]);
      return cierre;
    });
    await avisarCierre(cierre);
    res.status(204).end();
  });
}

function disponible(unidad, columna) {
  if (unidad[columna])
    throw new ErrorApp('CONFLICTO', 'Esa unidad ya tiene una persona asignada para ese rol');
}

async function buscarPersona(bd, id, rolPersona, columna, usuario) {
  const {
    rows: [persona],
  } = await bd.query(
    `
    SELECT u.*,un.id AS unidad_id FROM pasaje.usuarios u LEFT JOIN pasaje.unidades un ON un.${columna}=u.id
    WHERE u.id=$1 AND u.rol=$2 AND u.eliminado_en IS NULL`,
    [id, rolPersona],
  );
  if (!persona) throw noExiste('Esa cuenta no existe');
  const unidad = persona.unidad_id
    ? await buscarUnidad(bd, 'id', persona.unidad_id, usuario)
    : null;
  if (unidad && unidad[columna] !== id)
    throw new ErrorApp('CONFLICTO', 'La asignación cambió. Inténtalo de nuevo');
  if (!unidad && usuario.rol !== 'central') {
    const { rowCount } = await bd.query(
      `
      SELECT 1 FROM pasaje.usuarios_lineas propias JOIN pasaje.usuarios_lineas gestionadas
        ON gestionadas.linea_id=propias.linea_id WHERE propias.usuario_id=$1 AND gestionadas.usuario_id=$2`,
      [id, usuario.id],
    );
    if (!rowCount) throw rol();
  }
  const { rowCount } = await bd.query(
    'SELECT id FROM pasaje.usuarios WHERE id=$1 AND eliminado_en IS NULL FOR UPDATE',
    [id],
  );
  if (!rowCount) throw noExiste('Esa cuenta no existe');
  return { persona, unidad };
}

async function guardarAlcancePersona(bd, usuarioId, lineaId) {
  await bd.query('DELETE FROM pasaje.usuarios_lineas WHERE usuario_id=$1', [usuarioId]);
  await bd.query('INSERT INTO pasaje.usuarios_lineas (usuario_id,linea_id) VALUES ($1,$2)', [
    usuarioId,
    lineaId,
  ]);
}

rutasAdminV3.post('/central/admins', ...central, validar(datosAdmin), async (req, res) => {
  res.status(201).json(
    await escritura(async (bd) => {
      const {
        rows: [fila],
      } = await bd.query(
        "INSERT INTO pasaje.usuarios (nombre,correo,rol) VALUES ($1,$2,'admin_linea') RETURNING id",
        [req.body.nombre, req.body.correo],
      );
      await guardarLineasAdmin(bd, fila.id, req.body.lineas);
      return armarUsuario(await buscarPorId(bd, fila.id), { bd });
    }),
  );
});
rutasAdminV3.put(
  '/central/admins/:id',
  ...central,
  id,
  validar(datosAdmin.partial()),
  async (req, res) => {
    res.json(
      await escritura(async (bd) => {
        const {
          rows: [fila],
        } = await bd.query(
          `
      UPDATE pasaje.usuarios SET nombre=coalesce($2,nombre),correo=coalesce($3,correo),
        google_sub=CASE WHEN $3 IS NOT NULL AND $3<>correo THEN NULL ELSE google_sub END
      WHERE id=$1 AND rol='admin_linea' RETURNING id`,
          [req.validado.params.id, req.body.nombre ?? null, req.body.correo ?? null],
        );
        if (!fila) throw noExiste('Esa cuenta de administración no existe');
        if (req.body.lineas) await guardarLineasAdmin(bd, fila.id, req.body.lineas);
        return armarUsuario(await buscarPorId(bd, fila.id), { bd });
      }),
    );
  },
);

async function guardarLineasAdmin(bd, usuarioId, codigos) {
  const { rows } = await bd.query('SELECT id FROM pasaje.lineas WHERE codigo=ANY($1::int[])', [
    codigos,
  ]);
  if (rows.length !== codigos.length) throw noExiste('Una de las líneas no existe');
  await bd.query('DELETE FROM pasaje.usuarios_lineas WHERE usuario_id=$1', [usuarioId]);
  await bd.query('INSERT INTO pasaje.usuarios_lineas SELECT $1, unnest($2::uuid[])', [
    usuarioId,
    rows.map((l) => l.id),
  ]);
}

rutasAdminV3.get('/central/feriados', ...central, async (_req, res) => {
  const { rows } = await pool.query(
    'SELECT fecha::text,nombre FROM pasaje.feriados ORDER BY fecha',
  );
  res.json(rows);
});
rutasAdminV3.post(
  '/central/feriados',
  ...central,
  validar(z.object({ fecha: z.iso.date(), nombre })),
  async (req, res) => {
    const {
      rows: [feriado],
    } = await escritura((bd) =>
      bd.query(
        'INSERT INTO pasaje.feriados (fecha,nombre) VALUES ($1,$2) RETURNING fecha::text,nombre',
        [req.body.fecha, req.body.nombre],
      ),
    );
    invalidarCaches();
    res.status(201).json(feriado);
  },
);
rutasAdminV3.delete(
  '/central/feriados/:fecha',
  ...central,
  validar(z.object({ fecha: z.iso.date() }), 'params'),
  async (req, res) => {
    const { rowCount } = await pool.query('DELETE FROM pasaje.feriados WHERE fecha=$1', [
      req.validado.params.fecha,
    ]);
    if (!rowCount) throw noExiste('Ese feriado no existe');
    invalidarCaches();
    res.status(204).end();
  },
);
rutasAdminV3.get(
  '/admin/resumen',
  ...panel,
  validar(z.object({ desde: fecha.optional() }), 'query'),
  async (req, res) => {
    const { rows } = await pool.query(
      'SELECT l.codigo FROM pasaje.lineas l JOIN pasaje.usuarios_lineas ul ON ul.linea_id=l.id WHERE ul.usuario_id=$1',
      [req.usuario.id],
    );
    const codigos = new Set(rows.map((linea) => linea.codigo));
    const unidades = (await unidadesVivas()).filter(
      (u) =>
        u.estado === 'en_ruta' && (req.usuario.rol === 'central' || codigos.has(u.lineaCodigo)),
    );
    res.json({ unidadesEnRuta: unidades.length });
  },
);
