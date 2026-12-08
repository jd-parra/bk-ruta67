// ID tokens de Google falsos pero bien firmados: el backend los verifica de verdad (RS256, aud,
// iss, vencimiento) contra una llave RSA que las pruebas le dan en lugar de las de Google.
import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../src/config/index.js';
import { fijarObtenedorCertificados } from '../../src/modulos/auth/google.js';

export const KID = 'llave-pruebas-1';
const UNA_HORA_MS = 60 * 60 * 1000;

const generarPar = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

const par = generarPar();
/** Otra llave con el mismo kid: su firma no debe valer. */
export const llaveAjena = generarPar().privateKey;

/** Lleva la cuenta de cuántas veces el backend pidió los certificados. */
export const descargas = { n: 0 };

/** Hace que el backend use la llave de prueba. Llamar en `before`. */
export function usarGoogleDePrueba() {
  descargas.n = 0;
  fijarObtenedorCertificados(async () => {
    descargas.n += 1;
    return { certificados: { [KID]: par.publicKey }, duracionMs: UNA_HORA_MS };
  });
}

/**
 * Firma un ID token como lo haría Google para el client ID web.
 * @param {object} [datos] campos del token (sub, email, name, picture, email_verified…)
 * @param {{ llave?: string, kid?: string, aud?: string, iss?: string, expiraEn?: string | number }} [opciones]
 */
export function idTokenDe(datos = {}, opciones = {}) {
  const {
    llave = par.privateKey,
    kid = KID,
    aud = config.google.clienteIdWeb,
    iss = 'https://accounts.google.com',
    expiraEn = '1h',
  } = opciones;
  return jwt.sign({ email_verified: true, ...datos }, llave, {
    algorithm: 'RS256',
    keyid: kid,
    audience: aud,
    issuer: iss,
    expiresIn: expiraEn,
  });
}
