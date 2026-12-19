import '../scripts/entornoMocksV3.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { io } from 'socket.io-client';
import request from 'supertest';
import { pool } from '../src/bd/pool.js';
import { iniciarTiempoReal } from '../src/tiempoReal/socket.js';
import { corteSiguiente, vencerOperacion } from '../src/modulos/v3/turnos.js';
import { vencerParadas } from '../src/modulos/v3/paradas.js';
import { API, TEL, app, como, tokenDe } from './ayudantes/api.js';
import { prepararBd } from './ayudantes/bd.js';

const ana = como(TEL.ANA);
const central = como(TEL.CENTRAL);
const elena = como('04140000010');
const carlos = como('04140000007');
const jorge = como('04140000008');
const luis = como(TEL.LUIS);

before(prepararBd);
after(() => pool.end());

async function esperar(peticion, estado = 200) {
  const { status, body } = await peticion;
  assert.equal(status, estado, JSON.stringify(body));
  return body;
}

test('catálogo, alcance administrativo, recorridos, precios y feriados', async () => {
  const lineas = await esperar(ana.get('/lineas'));
  assert.deepEqual(await esperar(request(app).get(API + '/publico/lineas')), lineas);
  const { recorridos, precios } = lineas[0].tramos[0];
  assert.deepEqual(recorridos.vuelta.trazo, recorridos.ida.trazo.toReversed());
  assert.deepEqual(Object.keys(precios), ['general', 'estudiante', 'exonerado']);
  await esperar(elena.put('/admin/lineas/2', { nombre: 'Ajena' }), 403);
  await esperar(
    central.post('/central/lineas', {
      codigo: 8,
      nombre: 'Pruebas',
      tipo: 'urbana',
      color: '#123456',
    }),
    201,
  );
  await esperar(
    central.post('/central/admins', {
      nombre: 'Nueva Admin',
      correo: 'nueva@example.org',
      lineas: [8],
    }),
    201,
  );
  const { tabulador } = await esperar(request(app).get(API + '/publico/tarifas'));
  await esperar(
    central.post('/central/tabuladores', {
      ...tabulador,
      vigenteDesde: '2099-01-01T08:00:00.000Z',
      suburbano: [{ hastaKm: 30, monto: 30000 }],
    }),
    201,
  );
  await esperar(
    elena.post('/admin/lineas/3/tramos', { codigo: 50, nombre: 'Muy lejos', km: 9999 }),
    422,
  );
  const actualizado = await esperar(elena.put('/admin/lineas/1/tramos/1', { tarifaManual: 40000 }));
  assert.equal(actualizado.tarifaCompleta, 40000);
  const filas = await esperar(elena.get('/admin/lineas/1/precios'));
  assert.equal(filas[0].historial[0].tarifaManual, 40000);
  await esperar(elena.put('/admin/lineas/1/tramos/1', { tarifaManual: null }));
  await esperar(central.post('/central/feriados', { fecha: '2089-01-01', nombre: 'Feriado' }), 201);
  await esperar(central.delete('/central/feriados/2089-01-01'), 204);
  const cambio = {
    vueltaIgualIda: false,
    ida: {
      ...recorridos.ida,
      paradas: recorridos.ida.paradas.map(({ id, nombre, lat, lng }) => ({ id, nombre, lat, lng })),
    },
    vuelta: {
      desde: 'Otro inicio',
      hasta: 'Otro destino',
      trazo: recorridos.vuelta.trazo,
      paradas: [],
    },
  };
  await esperar(jorge.put('/admin/lineas/1/tramos/1/recorridos', cambio), 403);
  assert.equal(
    (await esperar(carlos.put('/admin/lineas/1/tramos/1/recorridos', cambio))).recorridos.vuelta
      .hasta,
    'Otro destino',
  );
});

test('turnos, recolector, ubicación, fin de jornada e inactividad', async () => {
  assert.equal(
    corteSiguiente(new Date('2026-12-19T06:00:00Z')).toISOString(),
    '2026-12-20T08:00:00.000Z',
  );
  assert.equal((await esperar(luis.get('/turno'))).permisos, null);
  assert.equal((await esperar(como('04140000009').get('/turno'), 409)).error.codigo, 'SIN_UNIDAD');
  await esperar(luis.post('/ubicaciones', { lat: 8.59, lng: -71.14 }), 403);
  await esperar(carlos.post('/turno', { tramoCodigo: 99, sentido: 'ida' }), 422);
  const turno = await esperar(carlos.post('/turno', { tramoCodigo: 1, sentido: 'ida' }));
  assert.deepEqual((await esperar(luis.get('/turno'))).turno, turno);
  await esperar(carlos.put('/turno', { salidaEnMin: 5 }));
  await esperar(carlos.put('/turno', { estado: 'en_ruta' }));
  await esperar(carlos.post('/ubicaciones', { lat: 8.59, lng: -71.14 }), 204);
  let vivo = await esperar(ana.get('/lineas/1/tramos/1/en-vivo'));
  assert.equal(vivo.enRuta, 1);
  assert.equal(vivo.unidades[0].ubicacion.lat, 8.59);
  assert.deepEqual(await esperar(ana.get('/mapa/unidades?tramos=2-1')), []);
  await pool.query("UPDATE pasaje.ubicaciones_unidad SET actualizado_en=now()-interval '6 min'");
  vivo = await esperar(ana.get('/lineas/1/tramos/1/en-vivo'));
  assert.equal(vivo.unidades[0].ubicacion, null);
  await esperar(jorge.delete('/turno?finJornada=true'), 403);
  await esperar(carlos.delete('/turno?finJornada=true'), 204);
  vivo = await esperar(ana.get('/lineas/1/tramos/1/en-vivo'));
  assert.equal(vivo.unidades[0].estado, 'fin_de_jornada');
  await esperar(carlos.post('/turno', { tramoCodigo: 1, sentido: 'ida' }));
  await pool.query(
    "UPDATE pasaje.turnos SET ultima_actividad_en=now()-interval '21 min' WHERE terminado_en IS NULL",
  );
  await vencerOperacion();
  const error = await esperar(carlos.post('/ubicaciones', { lat: 8.59, lng: -71.14 }), 409);
  assert.deepEqual(error.error.detalle, { motivo: 'sin_senal' });
  assert.equal((await esperar(luis.get('/turno'))).turno, null);
});

test('paradas provisionales, suspensiones y vencimientos', async () => {
  await esperar(carlos.post('/turno', { tramoCodigo: 1, sentido: 'ida' }));
  const [linea] = await esperar(ana.get('/lineas'));
  const [primera, segunda] = linea.tramos[0].recorridos.ida.paradas;
  const tramo = '/lineas/1/tramos/1/paradas/provisionales';
  const datos = {
    sentido: 'ida',
    nombre: 'Desvío de prueba',
    lat: 8.59,
    lng: -71.14,
    motivo: 'Obras',
    horas: 1,
  };
  const parada = await esperar(
    carlos.post(tramo, { ...datos, despuesDeParadaId: primera.id }),
    201,
  );
  assert(parada.orden > primera.orden && parada.orden < segunda.orden);
  const fija = await esperar(
    carlos.put(`/paradas/${primera.id}/suspension`, { motivo: 'Obras', horas: 1 }),
  );
  assert.equal(fija.suspendida.motivo, 'Obras');
  await pool.query(
    "UPDATE pasaje.paradas SET hasta=now()-interval '1 minute' WHERE tipo='provisional'",
  );
  await pool.query(
    "UPDATE pasaje.paradas SET suspendida_hasta=now()-interval '1 minute' WHERE id=$1",
    [primera.id],
  );
  await vencerParadas();
  const [actualizada] = await esperar(ana.get('/lineas'));
  assert.equal(actualizada.tramos[0].recorridos.ida.paradas[0].suspendida, null);
  assert(!actualizada.tramos[0].recorridos.ida.paradas.some((p) => p.id === parada.id));
});

test('guardados, onboarding, inicio y destino', async () => {
  assert.equal((await esperar(ana.get('/inicio'))).abierto, null);
  const tramos = [
    { lineaCodigo: 1, tramoCodigo: 1, orden: 1 },
    { lineaCodigo: 3, tramoCodigo: 1, orden: 0 },
  ];
  assert.deepEqual(await esperar(ana.put('/me/tramos', { tramos })), tramos.toReversed());
  await esperar(
    ana.put('/me/tramos', { tramos: [{ lineaCodigo: 1, tramoCodigo: 99, orden: 0 }] }),
    422,
  );
  assert.deepEqual(await esperar(ana.get('/me/tramos')), tramos.toReversed());
  assert.equal((await esperar(ana.get('/inicio'))).abierto.linea.codigo, 3);
  const { pasos } = await esperar(ana.get('/me/onboarding'));
  assert.equal(pasos.find((p) => p.id === 'tramos').estado, 'listo');
  const [
    {
      tramos: [{ recorridos }],
    },
  ] = await esperar(ana.get('/lineas'));
  const parada = recorridos.ida.paradas[0];
  const lugares = await esperar(ana.get('/lugares/buscar?q=' + encodeURIComponent(parada.nombre)));
  assert.equal(lugares[0].fuente, 'parada');
  const destino = await esperar(ana.get(`/destino?lat=${parada.lat}&lng=${parada.lng}`));
  assert(destino.exactos.length > 0);
  assert.deepEqual(destino.cercanos, []);
  assert((await esperar(ana.get('/destino?lat=9&lng=-71'))).cercanos.length > 0);
  await esperar(ana.get('/destino?lat=9&lng=-71&origenLat=8'), 400);
});

test('socket suscrito, reasignación y bloqueo de pagos', async () => {
  const server = http.createServer(app);
  const ioServidor = iniciarTiempoReal(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const socket = io(`http://127.0.0.1:${server.address().port}`, {
    auth: { token: await tokenDe(TEL.ANA) },
  });
  try {
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve);
      socket.once('connect_error', reject);
    });
    assert.deepEqual(
      await socket.timeout(2000).emitWithAck('tramo:escuchar', { tramos: ['1-1', '1-1'] }),
      { ok: true },
    );
    const mensaje = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Falta unidad:ubicacion')), 2500);
      socket.once('unidad:ubicacion', (datos) => {
        clearTimeout(timer);
        resolve(datos);
      });
    });
    await esperar(carlos.post('/ubicaciones', { lat: 8.59, lng: -71.14 }), 204);
    assert.equal((await mensaje).tramoCodigo, 1);
    await esperar(carlos.delete('/turno?finJornada=true'), 204);
    const aviso = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Falta unidad:estado en el tramo anterior')),
        2500,
      );
      const recibir = (datos) => {
        if (datos.estado === 'fin_de_jornada') return;
        clearTimeout(timer);
        socket.off('unidad:estado', recibir);
        resolve(datos);
      };
      socket.on('unidad:estado', recibir);
    });
    await esperar(carlos.post('/turno', { tramoCodigo: 2, sentido: 'vuelta' }));
    assert.equal((await aviso).tramoCodigo, 2);
    await esperar(
      elena.post('/admin/unidades', { codigo: 304, placa: 'ABC304', lineaCodigo: 1 }),
      201,
    );
    const [chofer] = (await esperar(elena.get('/admin/choferes'))).filter(
      (u) => u.unidad.codigo === 101,
    );
    await esperar(elena.put(`/admin/choferes/${chofer.id}`, { unidadCodigo: 304 }));
    const error = await esperar(carlos.post('/ubicaciones', { lat: 8.59, lng: -71.14 }), 409);
    assert.equal(error.error.detalle.motivo, 'unidad_reasignada');
    await esperar(ana.get('/billetera'), 404);
    await esperar(luis.get('/recolector/paquete'), 404);
    await esperar(ana.post('/pagos', {}), 404);
    await esperar(central.get('/central/resumen'), 404);
    await esperar(central.put(`/central/unidades/${chofer.unidad.id}`, { lineaCodigo: 3 }), 404);
  } finally {
    socket.disconnect();
    await ioServidor.close();
  }
});
