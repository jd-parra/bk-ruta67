import { z } from 'zod';
import { conTransaccion } from '../../bd/pool.js';
import { ErrorApp } from '../../utils/ErrorApp.js';

export const codigo = z.number().int().min(1).max(65535);
export const codigoParam = z.string().regex(/^\d+$/).transform(Number).pipe(codigo);
export const nombre = z.string().trim().min(1).max(150);
export const tipo = z.enum(['urbana', 'suburbana']);
export const color = z.string().regex(/^#[a-f\d]{6}$/i);
export const sentido = z.enum(['ida', 'vuelta']);
export const lat = z.number().min(-90).max(90);
export const lng = z.number().min(-180).max(180);
export const punto = z.object({ lat, lng });
export const fecha = z.iso.datetime({ offset: true });
export const idParam = z.object({ id: z.uuid() });
export const tramoParams = z.object({ l: codigoParam, t: codigoParam });
export const correo = z.email().transform((valor) => valor.toLowerCase());
export const telefono = z.string().regex(/^04\d{9}$/);
export const permisos = z.object({
  cerrarJornada: z.boolean().optional(),
  editarParadas: z.boolean().optional(),
});
export const rol = (mensaje = 'No tienes acceso a esta línea') =>
  new ErrorApp('ROL_INVALIDO', mensaje);
export const noExiste = (mensaje) => new ErrorApp('NO_ENCONTRADO', mensaje);
export const tramoInvalido = (mensaje = 'Ese tramo no está disponible en la línea') =>
  new ErrorApp('TRAMO_INVALIDO', mensaje);

export async function escritura(operacion) {
  try {
    return await conTransaccion(operacion);
  } catch (error) {
    if (['23503', '23505'].includes(error.code)) {
      throw new ErrorApp('CONFLICTO', 'El dato ya está registrado o tiene historial asociado');
    }
    throw error;
  }
}

export async function obtenerLinea(bd, codigoLinea, usuario) {
  const {
    rows: [linea],
  } = await bd.query('SELECT * FROM pasaje.lineas WHERE codigo = $1 FOR UPDATE', [codigoLinea]);
  if (!linea) throw noExiste('Esa línea no existe');
  if (usuario.rol === 'central') return linea;
  const { rowCount } = await bd.query(
    'SELECT 1 FROM pasaje.usuarios_lineas WHERE usuario_id = $1 AND linea_id = $2',
    [usuario.id, linea.id],
  );
  if (!rowCount) throw rol();
  return linea;
}
