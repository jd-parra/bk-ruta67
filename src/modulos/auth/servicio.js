import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { CODIGOS_ERROR, ROLES } from '../../../shared/codigos.js';
import { config } from '../../config/index.js';
import { conTransaccion, pool } from '../../bd/pool.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import * as usuarios from '../usuarios/repositorio.js';
import { verificarIdTokenGoogle } from './google.js';

const COSTO_BCRYPT = 10;
const VIOLACION_UNIQUE = '23505';
const ROLES_PANEL = new Set([ROLES.ADMIN_LINEA, ROLES.CENTRAL]);

/**
 * Registra un pasajero. Si la categoría no es "general" queda pendiente de verificación.
 * @param {{ nombre: string, telefono: string, clave: string, categoria: string }} datos
 * @returns {Promise<{ token: string, usuario: object }>}
 * @throws {ErrorApp} CONFLICTO si el teléfono ya existe
 */
export async function registrar({ nombre, telefono, clave, categoria }) {
  const claveHash = await hashearClave(clave);
  try {
    const usuario = await conTransaccion((cliente) =>
      usuarios.crearPasajero(cliente, { nombre, telefono, claveHash, categoria }),
    );
    return { token: firmarToken(usuario), usuario };
  } catch (error) {
    if (error.code === VIOLACION_UNIQUE) {
      throw new ErrorApp(CODIGOS_ERROR.CONFLICTO, 'Ese teléfono ya está registrado');
    }
    throw error;
  }
}

/**
 * @param {{ telefono: string, clave: string }} credenciales
 * @returns {Promise<{ token: string, usuario: object }>}
 * @throws {ErrorApp} NO_AUTENTICADO si el teléfono o la clave no coinciden
 */
export async function iniciarSesion({ telefono, clave }) {
  const usuario = await usuarios.buscarPorTelefono(pool, telefono);
  // Quien entró con Google puede tener teléfono pero no clave (§7.1).
  const claveCorrecta = usuario?.clave_hash && (await bcrypt.compare(clave, usuario.clave_hash));
  if (!claveCorrecta || usuario.eliminado_en) {
    throw new ErrorApp(CODIGOS_ERROR.NO_AUTENTICADO, 'Teléfono o clave incorrectos');
  }
  return { token: firmarToken(usuario), usuario };
}

/**
 * POST /auth/google (§7.1): verifica el ID token, busca al usuario por su cuenta de Google o por
 * correo. La app puede crear un pasajero; el panel exige una cuenta con acceso.
 * @param {{ idToken: string, panel?: boolean }} datos
 * @returns {Promise<{ token: string, usuario: object, nuevo: boolean }>}
 * @throws {ErrorApp} NO_AUTENTICADO si el token no vale, el correo no está verificado o ese
 *   correo ya está enlazado a otra cuenta de Google
 */
export async function entrarConGoogle({ idToken, panel = false }) {
  const google = await verificarIdTokenGoogle(idToken, config.google.clienteIdWeb);
  try {
    return await buscarOCrearConGoogle(google, panel);
  } catch (error) {
    // Dos primeros ingresos simultáneos de la misma cuenta: el segundo ya encuentra al usuario.
    if (!esViolacionUnique(error)) throw error;
    return buscarOCrearConGoogle(google, panel);
  }
}

function verificarAccesoGoogle(usuario, panel) {
  if (usuario?.eliminado_en) throw new ErrorApp(CODIGOS_ERROR.SIN_ACCESO, 'Esa cuenta ya no tiene acceso');
  if (panel && !ROLES_PANEL.has(usuario?.rol)) {
    throw new ErrorApp(CODIGOS_ERROR.SIN_ACCESO, 'Esta cuenta no tiene acceso al panel');
  }
}

function buscarOCrearConGoogle(google, panel) {
  return conTransaccion(async (cliente) => {
    const enlazado = await usuarios.buscarPorGoogleSub(cliente, google.sub);
    if (enlazado) {
      verificarAccesoGoogle(enlazado, panel);
      const usuario = await usuarios.refrescarFoto(cliente, enlazado, google.fotoUrl);
      return { token: firmarToken(usuario), usuario, nuevo: false };
    }
    if (!google.correoVerificado) {
      throw new ErrorApp(CODIGOS_ERROR.NO_AUTENTICADO, 'Tu correo de Google no está verificado');
    }
    const porCorreo = await usuarios.buscarPorCorreoParaEnlazar(cliente, google.correo);
    verificarAccesoGoogle(porCorreo, panel);
    if (porCorreo?.google_sub) {
      throw new ErrorApp(
        CODIGOS_ERROR.NO_AUTENTICADO,
        'Ese correo ya está enlazado a otra cuenta de Google',
      );
    }
    const usuario = porCorreo
      ? await usuarios.enlazarGoogle(cliente, porCorreo.id, google)
      : await usuarios.crearPasajeroGoogle(cliente, {
          ...google,
          nombre: google.nombre ?? google.correo.split('@')[0],
        });
    return { token: firmarToken(usuario), usuario, nuevo: !porCorreo };
  });
}

/**
 * Verifica un JWT y devuelve el id del usuario.
 * @param {string} token
 * @returns {string} id del usuario
 * @throws {ErrorApp} NO_AUTENTICADO si el token es inválido o venció
 */
export function verificarToken(token) {
  try {
    return jwt.verify(token, config.jwt.secreto, { algorithms: ['HS256'] }).sub;
  } catch {
    throw new ErrorApp(CODIGOS_ERROR.NO_AUTENTICADO, 'Tu sesión venció, vuelve a entrar');
  }
}

/** @param {string} clave @returns {Promise<string>} */
export function hashearClave(clave) {
  return bcrypt.hash(clave, COSTO_BCRYPT);
}

/** ¿El error es una violación de UNIQUE de Postgres? */
export function esViolacionUnique(error) {
  return error?.code === VIOLACION_UNIQUE;
}

function firmarToken(usuario) {
  return jwt.sign({ rol: usuario.rol }, config.jwt.secreto, {
    subject: usuario.id,
    expiresIn: config.jwt.expira,
    algorithm: 'HS256',
  });
}
