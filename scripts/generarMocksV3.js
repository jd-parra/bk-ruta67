// Genera mocks/*.json del contrato v3 con respuestas REALES de la API (BD de pruebas local), para
// la app y el panel (CONTRATO_V3.md §15). Un archivo por respuesta: método y ruta en el nombre,
// más una variante por error (`PATCH_me.409_CONFLICTO.json`) o por rol (`GET_me.chofer.json`).
//   npm run mocks
// Borra y vuelve a sembrar la BD de pruebas; nunca toca la de desarrollo ni Supabase.
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import request from 'supertest';
import { operacion } from './escenariosMocksV3.js';
import { crearApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { pool } from '../src/bd/pool.js';
import { migrar } from '../src/bd/migrar.js';
import { sembrar } from '../src/bd/semilla.js';
import { idTokenDe, usarGoogleDePrueba } from '../pruebas/ayudantes/google.js';

if (config.entorno !== 'test' || config.pagosV2) {
  console.error('Corre con NODE_ENV=test y PAGOS_V2=false (npm run mocks lo hace por ti)');
  process.exit(1);
}

const bdPruebas = new URL(process.env.DATABASE_URL_PRUEBAS ?? 'invalid:');
const bdDesarrollo = new URL(process.env.DATABASE_URL);
const esLocal = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
const mismoDestino =
  esLocal(bdDesarrollo) &&
  (bdPruebas.port || '5432') === (bdDesarrollo.port || '5432') &&
  decodeURIComponent(bdPruebas.pathname) === decodeURIComponent(bdDesarrollo.pathname);
if (
  !esLocal(bdPruebas) ||
  !['postgres:', 'postgresql:'].includes(bdPruebas.protocol) ||
  mismoDestino
) {
  throw new Error(
    'Configura DATABASE_URL_PRUEBAS con una base PostgreSQL local distinta de DATABASE_URL',
  );
}

const app = crearApp();
const CARPETA = process.env.MOCKS_V3_DIR
  ? pathToFileURL(resolve(process.env.MOCKS_V3_DIR) + sep)
  : new URL('../mocks/', import.meta.url);
const tokens = {};

/** `('patch', '/me/onboarding/omitir', '409_CONFLICTO')` → `PATCH_me_onboarding_omitir.409_CONFLICTO.json` */
function guardar(metodo, ruta, cuerpo, variante) {
  const nombre = `${metodo.toUpperCase()}${ruta.replace(/\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, '/id').replaceAll('/', '_')}`;
  const archivo = variante ? `${nombre}.${variante}.json` : `${nombre}.json`;
  writeFileSync(new URL(archivo, CARPETA), `${JSON.stringify(cuerpo, null, 2)}\n`);
}

/** Llama a la API; si se pasa `variante`, también guarda la respuesta con ese nombre. */
async function llamar(metodo, ruta, { quien, token, cuerpo, variante, guardarComo } = {}) {
  let peticion = request(app)[metodo](`/api/v1${ruta}`);
  const bearer = token ?? tokens[quien];
  if (bearer) peticion = peticion.set('Authorization', `Bearer ${bearer}`);
  const res = await (cuerpo ? peticion.send(cuerpo) : peticion);
  const esperado = /^\d{3}_/.test(variante ?? '') ? Number(variante.slice(0, 3)) : null;
  if (esperado) {
    assert.equal(res.status, esperado, JSON.stringify(res.body));
    assert.equal(res.body.error?.codigo, variante.slice(4));
  } else {
    assert(res.status < 300, JSON.stringify(res.body));
  }
  if (guardarComo !== false)
    guardar(
      metodo,
      ruta.split('?')[0],
      res.status === 204 ? null : res.body,
      variante ?? guardarComo,
    );
  return res.body;
}

async function iniciarSesiones() {
  for (const [quien, telefono] of Object.entries({
    ana: '04140000001',
    luis: '04140000002',
    carlos: '04140000007',
    elena: '04140000010',
    central: '04140000003',
    jorge: '04140000008',
    nelson: '04140000009',
  })) {
    const login = await llamar('post', '/auth/login', {
      cuerpo: { telefono, clave: '1234' },
      guardarComo: false,
    });
    tokens[quien] = login.token;
  }
}

async function authGoogle() {
  const sofia = await llamar('post', '/auth/google', {
    cuerpo: {
      idToken: idTokenDe({
        sub: '109876543210987654321',
        email: 'sofia.nueva@gmail.com',
        name: 'Sofía Nueva',
        picture: 'https://lh3.googleusercontent.com/a/ejemplo',
      }),
    },
  });
  tokens.sofia = sofia.token;
  await llamar('post', '/auth/google', { cuerpo: {}, variante: '400_VALIDACION' });
  await llamar('post', '/auth/google', {
    cuerpo: { idToken: 'token-de-google-vencido-o-falso' },
    variante: '401_NO_AUTENTICADO',
  });
  await llamar('post', '/auth/google', {
    cuerpo: {
      idToken: idTokenDe({ sub: '109876543210987654321', email: 'sofia.nueva@gmail.com' }),
      panel: true,
    },
    variante: '403_SIN_ACCESO',
  });
}

async function perfil() {
  await llamar('get', '/me', { quien: 'ana' });
  await llamar('get', '/me', { quien: 'carlos', variante: 'chofer' });
  await llamar('get', '/me', { quien: 'luis', variante: 'recolector' });
  await llamar('get', '/me', { quien: 'elena', variante: 'admin_linea' });
  await llamar('get', '/me', { variante: '401_NO_AUTENTICADO' });

  await llamar('patch', '/me', {
    quien: 'sofia',
    cuerpo: { telefono: '04241234567', ubicacion: { lat: 8.5927, lng: -71.1449 } },
  });
  await llamar('patch', '/me', {
    quien: 'sofia',
    cuerpo: { telefono: '1234' },
    variante: '400_VALIDACION',
  });
  await llamar('patch', '/me', {
    quien: 'sofia',
    cuerpo: { telefono: '04140000001' },
    variante: '409_CONFLICTO',
  });
}

async function onboarding() {
  await llamar('get', '/me/onboarding', { quien: 'sofia' });
  await llamar('get', '/me/onboarding', { quien: 'carlos', variante: '403_ROL_INVALIDO' });
  await llamar('post', '/me/onboarding/omitir', { quien: 'sofia', cuerpo: { paso: 'tramos' } });
  await llamar('post', '/me/onboarding/omitir', {
    quien: 'sofia',
    cuerpo: { paso: 'categoria' },
    variante: 'categoria',
  });
  await llamar('patch', '/me', {
    quien: 'sofia',
    cuerpo: { categoria: 'general' },
    variante: 'general_confirmada',
  });
  await llamar('post', '/me/onboarding/omitir', {
    quien: 'sofia',
    cuerpo: { paso: 'cedula' },
    variante: '400_VALIDACION',
  });
}

async function main() {
  mkdirSync(CARPETA, { recursive: true });
  await migrar({ silencioso: true });
  await sembrar();
  usarGoogleDePrueba();

  await iniciarSesiones();
  await authGoogle();
  await perfil();
  await onboarding();
  await operacion(llamar, CARPETA);

  console.log('mocks/ actualizados');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
