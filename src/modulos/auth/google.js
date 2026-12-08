// Verifica el ID token de Google (contrato v3 §7.1) sin dependencias extra: RS256 con los
// certificados públicos de Google, que se guardan en memoria el tiempo que Google indica.
import jwt from 'jsonwebtoken';
import { CODIGOS_ERROR } from '../../../shared/codigos.js';
import { ErrorApp } from '../../utils/ErrorApp.js';

const URL_CERTIFICADOS = 'https://www.googleapis.com/oauth2/v1/certs';
const EMISORES_GOOGLE = ['accounts.google.com', 'https://accounts.google.com'];
const DURACION_POR_DEFECTO_MS = 60 * 60 * 1000;
const TOLERANCIA_RELOJ_SEG = 60;

let obtenerCertificados = descargarCertificados;
let cache = { certificados: {}, venceEn: 0 };

/**
 * @typedef {object} CuentaGoogle
 * @property {string} sub id estable de la cuenta de Google
 * @property {string} correo en minúsculas
 * @property {boolean} correoVerificado
 * @property {string | null} nombre
 * @property {string | null} fotoUrl
 */

/**
 * Verifica firma, `aud` (client ID web), `iss` y vencimiento del ID token.
 * @param {string} idToken
 * @param {string | null} clienteIdWeb GOOGLE_CLIENT_ID_WEB
 * @returns {Promise<CuentaGoogle>}
 * @throws {ErrorApp} NO_AUTENTICADO si el token no es válido; ERROR_INTERNO si falta el client ID
 */
export async function verificarIdTokenGoogle(idToken, clienteIdWeb) {
  if (!clienteIdWeb) {
    throw new ErrorApp(
      CODIGOS_ERROR.ERROR_INTERNO,
      'El inicio de sesión con Google no está disponible',
    );
  }
  const kid = jwt.decode(idToken, { complete: true })?.header?.kid;
  if (!kid) throw tokenInvalido();

  const llave = (await certificados())[kid] ?? (await certificados({ renovar: true }))[kid];
  if (!llave) throw tokenInvalido();

  let datos;
  try {
    datos = jwt.verify(idToken, llave, {
      algorithms: ['RS256'],
      audience: clienteIdWeb,
      issuer: EMISORES_GOOGLE,
      clockTolerance: TOLERANCIA_RELOJ_SEG,
    });
  } catch {
    throw tokenInvalido();
  }
  if (!datos.sub || !datos.email) throw tokenInvalido();

  return {
    sub: datos.sub,
    correo: datos.email.toLowerCase(),
    correoVerificado: datos.email_verified === true || datos.email_verified === 'true',
    nombre: datos.name?.trim() || null,
    fotoUrl: datos.picture || null,
  };
}

/**
 * Solo pruebas: cambia de dónde salen los certificados y vacía la caché.
 * @param {(() => Promise<{ certificados: Record<string, string>, duracionMs: number }>) | null} funcion
 *   null vuelve a descargarlos de Google
 */
export function fijarObtenedorCertificados(funcion) {
  obtenerCertificados = funcion ?? descargarCertificados;
  cache = { certificados: {}, venceEn: 0 };
}

async function certificados({ renovar = false } = {}) {
  if (renovar || Date.now() >= cache.venceEn) {
    const { certificados: nuevos, duracionMs } = await obtenerCertificados();
    cache = { certificados: nuevos, venceEn: Date.now() + duracionMs };
  }
  return cache.certificados;
}

async function descargarCertificados() {
  const respuesta = await fetch(URL_CERTIFICADOS);
  if (!respuesta.ok) {
    throw new Error(`No se pudieron leer los certificados de Google (${respuesta.status})`);
  }
  const maxAge = /max-age=(\d+)/.exec(respuesta.headers.get('cache-control') ?? '')?.[1];
  return {
    certificados: await respuesta.json(),
    duracionMs: maxAge ? Number(maxAge) * 1000 : DURACION_POR_DEFECTO_MS,
  };
}

function tokenInvalido() {
  return new ErrorApp(
    CODIGOS_ERROR.NO_AUTENTICADO,
    'No pudimos verificar tu cuenta de Google. Intenta de nuevo',
  );
}
