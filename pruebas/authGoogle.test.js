// Entrar con Google, perfil y onboarding (contrato v3 §7, §8.1).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { ipKeyGenerator } from 'express-rate-limit';
import { pool } from '../src/bd/pool.js';
import { limitarGoogle } from '../src/middlewares/limitar.js';
import { armarUsuario } from '../src/modulos/usuarios/perfil.js';
import { buscarPorId } from '../src/modulos/usuarios/repositorio.js';
import { fijarObtenedorCertificados } from '../src/modulos/auth/google.js';
import { API, TEL, app, como } from './ayudantes/api.js';
import { prepararBd } from './ayudantes/bd.js';
import { descargas, idTokenDe, llaveAjena, usarGoogleDePrueba } from './ayudantes/google.js';

before(async () => {
  await prepararBd();
  usarGoogleDePrueba();
});
after(async () => {
  fijarObtenedorCertificados(null);
  await pool.end();
});

const entrar = (idToken, panel) => request(app).post(`${API}/auth/google`).send({ idToken, panel });
const conToken = (token) => ({
  get: (ruta) => request(app).get(`${API}${ruta}`).set('Authorization', `Bearer ${token}`),
  patch: (ruta, cuerpo) =>
    request(app).patch(`${API}${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
  post: (ruta, cuerpo) =>
    request(app).post(`${API}${ruta}`).set('Authorization', `Bearer ${token}`).send(cuerpo),
});

const SOFIA = {
  sub: 'google-sofia',
  email: 'Sofia.Nueva@Gmail.com',
  name: 'Sofía Nueva',
  picture: 'https://lh3.googleusercontent.com/a/sofia',
};
// Con PAGOS_V2 encendido (así corren las pruebas) /me suma los dos campos del v2.
const CAMPOS_V2 = ['bloqueado', 'categoriaVerificada'];
const CAMPOS_BASE = [
  'categoria',
  'correo',
  'creadoEn',
  'fotoUrl',
  'id',
  'lineas',
  'nombre',
  'rol',
  'telefono',
  'ubicacion',
];
const camposDe = (...extra) => [...CAMPOS_BASE, ...extra, ...CAMPOS_V2].sort();
const PASOS_PENDIENTES = ['telefono', 'ubicacion', 'tramos', 'categoria'].map((id) => ({
  id,
  estado: 'pendiente',
  obligatorio: false,
}));

let tokenSofia;

describe('POST /auth/google', () => {
  test('primer ingreso: crea un pasajero sin teléfono, con su billetera del v2', async () => {
    const res = await entrar(idTokenDe(SOFIA));
    assert.equal(res.status, 200);
    assert.equal(res.body.nuevo, true);
    assert.equal(typeof res.body.token, 'string');
    const { usuario } = res.body;
    assert.deepEqual(Object.keys(usuario).sort(), camposDe('onboarding'));
    assert.equal(usuario.rol, 'pasajero');
    assert.equal(usuario.nombre, 'Sofía Nueva');
    assert.equal(usuario.correo, 'sofia.nueva@gmail.com');
    assert.equal(usuario.fotoUrl, SOFIA.picture);
    assert.equal(usuario.telefono, null);
    assert.equal(usuario.categoria, 'general');
    assert.equal(usuario.ubicacion, null);
    assert.deepEqual(usuario.lineas, []);
    assert.equal(usuario.onboarding.completo, false);
    assert.deepEqual(usuario.onboarding.pasos, PASOS_PENDIENTES);
    const billetera = await pool.query(
      'SELECT saldo_disponible FROM pasaje.billeteras WHERE usuario_id = $1',
      [usuario.id],
    );
    assert.deepEqual(billetera.rows, [{ saldo_disponible: 0 }]);
    tokenSofia = res.body.token;
  });

  test('segundo ingreso: el mismo usuario, nuevo false y foto al día', async () => {
    const primero = await conToken(tokenSofia).get('/me');
    const res = await entrar(
      idTokenDe({ ...SOFIA, picture: 'https://lh3.googleusercontent.com/b' }),
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.nuevo, false);
    assert.equal(res.body.usuario.id, primero.body.id);
    assert.equal(res.body.usuario.fotoUrl, 'https://lh3.googleusercontent.com/b');
  });

  test('panel: rechaza cuentas sin acceso antes de crear, enlazar o actualizar', async () => {
    const desconocido = { sub: 'google-sin-acceso', email: 'sin-acceso@gmail.com' };
    const pasajero = { sub: 'google-ana', email: 'ana.pasajera@ruta67.test' };
    const fotoGuardada = (await conToken(tokenSofia).get('/me')).body.fotoUrl;
    for (const cuenta of [desconocido, pasajero, { ...SOFIA, picture: 'https://x/panel' }]) {
      const res = await entrar(idTokenDe(cuenta), true);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.codigo, 'SIN_ACCESO');
    }
    const { rows } = await pool.query(
      'SELECT correo, google_sub FROM pasaje.usuarios WHERE correo IN ($1, $2)',
      [desconocido.email, pasajero.email],
    );
    assert.deepEqual(rows, [{ correo: pasajero.email, google_sub: null }]);
    assert.equal((await conToken(tokenSofia).get('/me')).body.fotoUrl, fotoGuardada);
    const app = await entrar(idTokenDe(desconocido), false);
    assert.equal(app.status, 200);
    assert.equal(app.body.nuevo, true);
    for (const ip of ['127.0.0.1', '::ffff:127.0.0.1', '::1']) {
      limitarGoogle.resetKey(ipKeyGenerator(ip));
    }
  });

  test('panel: admin de línea y central enlazan su cuenta y pueden volver a entrar', async () => {
    const correos = {
      admin_linea: 'elena.admin@ruta67.test',
      central: 'central.merida@ruta67.test',
    };
    for (const [rol, email] of Object.entries(correos)) {
      const sub = `google-panel-${rol}`;
      const idToken = idTokenDe({ sub, email });
      const ingreso = await entrar(idToken, true);
      assert.equal(ingreso.status, 200);
      assert.equal(ingreso.body.usuario.rol, rol);
      assert.equal(ingreso.body.nuevo, false);
      const { rows } = await pool.query(
        'SELECT google_sub FROM pasaje.usuarios WHERE correo = $1',
        [email],
      );
      assert.equal(rows[0].google_sub, sub);
      const reingreso = await entrar(idToken, true);
      assert.equal(reingreso.status, 200);
      assert.equal(reingreso.body.usuario.id, ingreso.body.usuario.id);
    }
  });

  test('sin nombre en Google usa la parte del correo antes de la @', async () => {
    const res = await entrar(idTokenDe({ sub: 'google-sin-nombre', email: 'rafa.m@gmail.com' }));
    assert.equal(res.status, 200);
    assert.equal(res.body.usuario.nombre, 'rafa.m');
  });

  test('un chofer dado de alta por correo enlaza su cuenta y recibe su rol y su unidad', async () => {
    const res = await entrar(
      idTokenDe({
        sub: 'google-carlos',
        email: 'carlos.chofer@ruta67.test',
        picture: 'https://x/c',
      }),
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.nuevo, false);
    const { usuario } = res.body;
    assert.deepEqual(Object.keys(usuario).sort(), camposDe('permisos', 'unidad'));
    assert.equal(usuario.rol, 'chofer');
    assert.equal(usuario.id, '00000000-0000-4000-8000-000000000007');
    assert.deepEqual(usuario.unidad, {
      id: usuario.unidad.id,
      codigo: 101,
      placa: 'AB123CD',
      lineaCodigo: 1,
    });
    assert.deepEqual(usuario.permisos, { cerrarJornada: true, editarParadas: true });
    const { rows } = await pool.query('SELECT google_sub FROM pasaje.usuarios WHERE id = $1', [
      usuario.id,
    ]);
    assert.equal(rows[0].google_sub, 'google-carlos');
  });

  test('un correo ya enlazado a otra cuenta de Google → 401', async () => {
    const res = await entrar(
      idTokenDe({ sub: 'google-impostor', email: 'carlos.chofer@ruta67.test' }),
    );
    assert.equal(res.status, 401);
    assert.equal(res.body.error.codigo, 'NO_AUTENTICADO');
    assert.equal(res.body.error.mensaje, 'Ese correo ya está enlazado a otra cuenta de Google');
  });

  test('correo sin verificar → 401 y no crea la cuenta', async () => {
    const res = await entrar(
      idTokenDe({ sub: 'google-sin-verificar', email: 'x@gmail.com', email_verified: false }),
    );
    assert.equal(res.status, 401);
    assert.equal(res.body.error.mensaje, 'Tu correo de Google no está verificado');
    const { rows } = await pool.query("SELECT 1 FROM pasaje.usuarios WHERE correo = 'x@gmail.com'");
    assert.equal(rows.length, 0);
  });

  test('token con otro aud, otro emisor, vencido, firmado con otra llave o basura → 401', async () => {
    const datos = { sub: 'google-malo', email: 'malo@gmail.com' };
    const tokens = {
      aud: idTokenDe(datos, { aud: 'client-id-de-android.apps.googleusercontent.com' }),
      iss: idTokenDe(datos, { iss: 'https://otro.example.com' }),
      vencido: idTokenDe(datos, { expiraEn: -3600 }),
      llaveAjena: idTokenDe(datos, { llave: llaveAjena }),
      basura: 'esto.no.es-un-token',
    };
    for (const [caso, token] of Object.entries(tokens)) {
      const res = await entrar(token);
      assert.equal(res.status, 401, caso);
      assert.equal(res.body.error.codigo, 'NO_AUTENTICADO', caso);
      assert.equal(
        res.body.error.mensaje,
        'No pudimos verificar tu cuenta de Google. Intenta de nuevo',
      );
    }
  });

  test('un kid desconocido vuelve a pedir los certificados (Google rota sus llaves)', async () => {
    const antes = descargas.n;
    const res = await entrar(
      idTokenDe({ sub: 'google-x', email: 'x2@gmail.com' }, { kid: 'otra' }),
    );
    assert.equal(res.status, 401);
    assert.equal(descargas.n, antes + 1);
  });

  test('sin idToken → 400 VALIDACION', async () => {
    const res = await request(app).post(`${API}/auth/google`).send({});
    assert.equal(res.status, 400);
    assert.equal(res.body.error.codigo, 'VALIDACION');
  });
});

describe('GET /me según el rol', () => {
  test('recolector: su unidad fija, sin permisos ni onboarding', async () => {
    const res = await como(TEL.LUIS).get('/me');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), camposDe('unidad'));
    assert.equal(res.body.unidad.codigo, 101);
  });

  test('chofer sin unidad asignada: unidad null', async () => {
    const res = await como('04140000009').get('/me');
    assert.equal(res.body.rol, 'chofer');
    assert.equal(res.body.unidad, null);
    assert.deepEqual(res.body.permisos, { cerrarJornada: false, editarParadas: false });
  });

  test('admin de línea: las líneas que administra', async () => {
    const res = await como('04140000010').get('/me');
    assert.deepEqual(Object.keys(res.body).sort(), camposDe());
    assert.deepEqual(res.body.lineas, [1, 3]);
  });

  test('central: sin líneas, unidad ni onboarding', async () => {
    const res = await como(TEL.CENTRAL).get('/me');
    assert.deepEqual(Object.keys(res.body).sort(), camposDe());
    assert.deepEqual(res.body.lineas, []);
  });

  test('con PAGOS_V2 apagado no trae categoriaVerificada ni bloqueado', async () => {
    const fila = await buscarPorId(pool, '00000000-0000-4000-8000-000000000001');
    const usuario = await armarUsuario(fila, { incluirV2: false });
    assert.deepEqual(Object.keys(usuario).sort(), [...CAMPOS_BASE, 'onboarding'].sort());
  });
});

describe('PATCH /me', () => {
  test('guarda teléfono, nombre y categoría', async () => {
    const res = await conToken(tokenSofia).patch('/me', {
      telefono: '04241234567',
      nombre: 'Sofía N.',
      categoria: 'estudiante',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.telefono, '04241234567');
    assert.equal(res.body.nombre, 'Sofía N.');
    assert.equal(res.body.categoria, 'estudiante');
  });

  test('la ubicación se guarda redondeada a 3 decimales y null la borra', async () => {
    const res = await conToken(tokenSofia).patch('/me', {
      ubicacion: { lat: 8.598765, lng: -71.144449 },
    });
    assert.deepEqual(res.body.ubicacion, { lat: 8.599, lng: -71.144 });
    const { rows } = await pool.query(
      "SELECT ubicacion_lat, ubicacion_lng FROM pasaje.usuarios WHERE google_sub = 'google-sofia'",
    );
    assert.deepEqual(rows[0], { ubicacion_lat: 8.599, ubicacion_lng: -71.144 });

    const borrada = await conToken(tokenSofia).patch('/me', { ubicacion: null });
    assert.equal(borrada.body.ubicacion, null);
  });

  test('teléfono de otra cuenta → 409 CONFLICTO', async () => {
    const res = await conToken(tokenSofia).patch('/me', { telefono: TEL.ANA });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.codigo, 'CONFLICTO');
    assert.equal(res.body.error.mensaje, 'Ese teléfono ya está registrado en otra cuenta');
  });

  test('datos inválidos → 400 VALIDACION', async () => {
    for (const cuerpo of [
      { telefono: '123' },
      { categoria: 'vip' },
      { ubicacion: { lat: 91, lng: 0 } },
      { nombre: ' ' },
    ]) {
      const res = await conToken(tokenSofia).patch('/me', cuerpo);
      assert.equal(res.status, 400, JSON.stringify(cuerpo));
      assert.equal(res.body.error.codigo, 'VALIDACION');
    }
  });

  test('cualquier rol puede cambiar su nombre; el rol no se puede cambiar', async () => {
    const res = await como(TEL.LUIS).patch('/me', { nombre: 'Luis R.', rol: 'central' });
    assert.equal(res.status, 200);
    assert.equal(res.body.nombre, 'Luis R.');
    assert.equal(res.body.rol, 'recolector');
  });

  test('una cuenta de Google con teléfono pero sin clave no entra por /auth/login', async () => {
    const res = await request(app)
      .post(`${API}/auth/login`)
      .send({ telefono: '04241234567', clave: '1234' });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.codigo, 'NO_AUTENTICADO');
  });
});

describe('onboarding', () => {
  let tokenNuevo;
  before(async () => {
    tokenNuevo = (await entrar(idTokenDe({ sub: 'google-onb', email: 'onb@gmail.com' }))).body
      .token;
  });

  test('GET /me/onboarding: todo pendiente y nada obligatorio', async () => {
    const res = await conToken(tokenNuevo).get('/me/onboarding');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['completo', 'pasos']);
    assert.equal(res.body.completo, false);
    assert.deepEqual(res.body.pasos, PASOS_PENDIENTES);
  });

  test('cada dato que llega deja su paso listo', async () => {
    await conToken(tokenNuevo).patch('/me', {
      telefono: '04269998877',
      ubicacion: { lat: 8.59, lng: -71.14 },
      categoria: 'exonerado',
    });
    const { rows } = await pool.query(
      `INSERT INTO pasaje.tramos_guardados (usuario_id, tramo_id, orden)
       SELECT u.id, t.id, 0 FROM pasaje.usuarios u, pasaje.tramos t
       WHERE u.google_sub = 'google-onb' LIMIT 1 RETURNING usuario_id`,
    );
    assert.equal(rows.length, 1);
    const res = await conToken(tokenNuevo).get('/me/onboarding');
    assert.deepEqual(
      res.body.pasos.map((p) => p.estado),
      ['listo', 'listo', 'listo', 'listo'],
    );
    assert.equal(res.body.completo, true);
  });

  test('omitir un paso lo marca omitido (sin repetirlo) y /me lo refleja', async () => {
    const primero = await conToken(tokenSofia).post('/me/onboarding/omitir', { paso: 'tramos' });
    const segundo = await conToken(tokenSofia).post('/me/onboarding/omitir', { paso: 'tramos' });
    assert.equal(primero.status, 200);
    assert.deepEqual(segundo.body, primero.body);
    const tramos = segundo.body.pasos.find((p) => p.id === 'tramos');
    assert.deepEqual(tramos, { id: 'tramos', estado: 'omitido', obligatorio: false });

    const { rows } = await pool.query(
      "SELECT onboarding_omitidos FROM pasaje.usuarios WHERE google_sub = 'google-sofia'",
    );
    assert.deepEqual(rows[0].onboarding_omitidos, ['tramos']);
    const perfil = await conToken(tokenSofia).get('/me');
    assert.deepEqual(perfil.body.onboarding, segundo.body);
  });

  test('General por defecto queda pendiente, se puede omitir o confirmar desde Perfil', async () => {
    const idToken = idTokenDe({ sub: 'google-general', email: 'general@gmail.com' });
    const { body } = await entrar(idToken);
    const api = conToken(body.token);
    assert.equal(body.usuario.categoria, 'general');
    assert.equal(body.usuario.onboarding.pasos.at(-1).estado, 'pendiente');

    for (const paso of ['telefono', 'ubicacion', 'tramos']) {
      const res = await api.post('/me/onboarding/omitir', { paso });
      assert.equal(res.body.completo, false);
    }
    const omitido = await api.post('/me/onboarding/omitir', { paso: 'categoria' });
    assert.equal(omitido.body.completo, true);
    assert.equal(omitido.body.pasos.at(-1).estado, 'omitido');
    assert.equal((await api.get('/me')).body.categoria, 'general');

    const confirmado = await api.patch('/me', { categoria: 'general' });
    assert.equal(confirmado.status, 200);
    assert.equal(confirmado.body.onboarding.completo, true);
    assert.equal(confirmado.body.onboarding.pasos.at(-1).estado, 'listo');
    const reingreso = await entrar(idToken);
    assert.deepEqual(reingreso.body.usuario.onboarding, confirmado.body.onboarding);
  });

  test('un paso que no existe → 400', async () => {
    const res = await conToken(tokenSofia).post('/me/onboarding/omitir', { paso: 'cedula' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.codigo, 'VALIDACION');
  });

  test('el onboarding es solo del pasajero → 403 ROL_INVALIDO', async () => {
    for (const res of [
      await como('04140000007').get('/me/onboarding'),
      await como('04140000007').post('/me/onboarding/omitir', { paso: 'telefono' }),
    ]) {
      assert.equal(res.status, 403);
      assert.equal(res.body.error.codigo, 'ROL_INVALIDO');
    }
  });
});
