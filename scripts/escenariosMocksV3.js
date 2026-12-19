import { mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { pool } from '../src/bd/pool.js';
import { configurarEmisor } from '../src/tiempoReal/emisor.js';
import { vencerOperacion } from '../src/modulos/v3/turnos.js';

export async function operacion(llamar, carpeta) {
  const grabar = (metodo, ruta, quien, cuerpo, variante) =>
    llamar(metodo, ruta, { quien, cuerpo, variante });
  const get = (ruta, quien = 'ana', variante) => grabar('get', ruta, quien, undefined, variante);
  const eventos = new Map();
  configurarEmisor((_sala, evento, datos) => eventos.set(evento, datos));
  await get('/central/lineas', 'central');
  await grabar('post', '/central/lineas', 'central', {
    codigo: 8,
    nombre: 'Línea de muestra',
    tipo: 'urbana',
    color: '#6532AA',
  });
  const admin = await grabar('post', '/central/admins', 'central', {
    nombre: 'Ana Admin',
    correo: 'admin.ejemplo@ruta67.test',
    lineas: [8],
  });
  await grabar('put', `/central/admins/${admin.id}`, 'central', { nombre: 'Ana Administradora' });
  await get('/central/tabuladores', 'central');
  const { tabulador } = await llamar('get', '/publico/tarifas', { guardarComo: false });
  const { fuente, descuentos, recargoDomingoFeriado, urbanoMinimo, suburbano } = tabulador;
  await grabar('post', '/central/tabuladores', 'central', {
    fuente,
    descuentos,
    recargoDomingoFeriado,
    urbanoMinimo: urbanoMinimo + 1000,
    suburbano: suburbano.map((r) => ({ ...r, hastaKm: Math.min(r.hastaKm, 30) })),
    vigenteDesde: '2099-01-01T08:00:00.000Z',
  });
  await get('/publico/tarifas', '');
  await get('/central/feriados', 'central');
  await grabar('post', '/central/feriados', 'central', {
    fecha: '2090-11-20',
    nombre: 'Feriado de ejemplo',
  });
  await grabar('delete', '/central/feriados/2090-11-20', 'central');
  await get('/admin/lineas', 'elena');
  await grabar('put', '/admin/lineas/1', 'elena', { color: '#712DDD' });
  await grabar('put', '/admin/lineas/2', 'elena', { color: '#712DDD' }, '403_ROL_INVALIDO');
  await grabar('post', '/admin/lineas/1/tramos', 'elena', {
    codigo: 8,
    nombre: 'Tramo de muestra',
    km: 7,
  });
  await grabar(
    'post',
    '/admin/lineas/3/tramos',
    'elena',
    { codigo: 8, nombre: 'Tramo largo', km: 9999 },
    '422_TRAMO_INVALIDO',
  );
  await grabar('put', '/admin/lineas/1/tramos/8', 'elena', { tarifaManual: 30000 });
  await get('/admin/lineas/1/precios', 'elena');
  await grabar('delete', '/admin/lineas/1/tramos/8', 'elena');
  const [
    {
      tramos: [tramo],
    },
  ] = await llamar('get', '/lineas', { quien: 'ana', guardarComo: false });
  await grabar('put', '/admin/lineas/1/tramos/1/recorridos', 'carlos', {
    vueltaIgualIda: false,
    ida: {
      ...tramo.recorridos.ida,
      paradas: tramo.recorridos.ida.paradas.map(({ id, nombre, lat, lng }) => ({
        id,
        nombre,
        lat,
        lng,
      })),
    },
    vuelta: {
      ...tramo.recorridos.vuelta,
      trazo: tramo.recorridos.vuelta.trazo.map(([lat, lng], i) => [
        lat + (i === 2 ? 0.001 : 0),
        lng,
      ]),
      paradas: tramo.recorridos.vuelta.paradas.map(({ nombre, lat, lng }) => ({
        nombre,
        lat,
        lng,
      })),
    },
  });
  await get('/admin/unidades', 'elena');
  const unidad = await grabar('post', '/admin/unidades', 'elena', {
    codigo: 301,
    placa: 'ABC301',
    lineaCodigo: 1,
  });
  await grabar('put', `/admin/unidades/${unidad.id}`, 'elena', { placa: 'ABD301' });
  await get('/admin/choferes', 'elena');
  await get('/admin/recolectores', 'elena');
  const chofer = await grabar('post', '/admin/choferes', 'elena', {
    nombre: 'Chofer de muestra',
    correo: 'chofer.ejemplo@ruta67.test',
    unidadCodigo: 301,
  });
  await grabar('put', `/admin/choferes/${chofer.id}`, 'elena', {
    nombre: 'Chofer adicional',
    permisos: { editarParadas: true },
  });
  const recolector = await grabar('post', '/admin/recolectores', 'elena', {
    nombre: 'Recolector de muestra',
    correo: 'recolector.ejemplo@ruta67.test',
    unidadCodigo: 301,
  });
  await grabar('put', `/admin/recolectores/${recolector.id}`, 'elena', {
    nombre: 'Recolector adicional',
  });
  await grabar('delete', `/admin/recolectores/${recolector.id}`, 'elena');
  await grabar('delete', `/admin/choferes/${chofer.id}`, 'elena');
  await grabar('delete', `/admin/unidades/${unidad.id}`, 'elena');
  await get('/turno', 'carlos', 'sin-turno');
  await get('/turno', 'nelson', '409_SIN_UNIDAD');
  await grabar(
    'post',
    '/turno',
    'carlos',
    { tramoCodigo: 99, sentido: 'ida' },
    '422_TRAMO_INVALIDO',
  );
  await grabar('post', '/turno', 'carlos', { tramoCodigo: 1, sentido: 'ida' });
  await get('/turno', 'carlos');
  await get('/turno', 'luis', 'recolector');
  await grabar('post', '/turno', 'luis', { tramoCodigo: 1, sentido: 'ida' }, '403_ROL_INVALIDO');
  await grabar('delete', '/turno?finJornada=true', 'jorge', undefined, '403_SIN_PERMISO');
  const punto = { lat: tramo.recorridos.ida.trazo[0][0], lng: tramo.recorridos.ida.trazo[0][1] };
  await grabar('put', '/turno', 'carlos', { estado: 'en_ruta' });
  await grabar('post', '/ubicaciones', 'carlos', punto);
  await grabar('post', '/ubicaciones', 'luis', punto, '403_ROL_INVALIDO');
  await get('/lineas/1/tramos/1/en-vivo');
  await get('/lineas/1/tramos/2/en-vivo', 'ana', 'sin-unidades');
  await get('/mapa/unidades');
  await get('/admin/resumen', 'elena');
  const provisional = await grabar('post', '/lineas/1/tramos/1/paradas/provisionales', 'carlos', {
    ...punto,
    nombre: 'Parada temporal',
    motivo: 'Obras',
    horas: 12,
    sentido: 'ida',
  });
  const fija = tramo.recorridos.ida.paradas[0];
  await grabar('put', `/paradas/${fija.id}/suspension`, 'carlos', {
    motivo: 'Cierre temporal',
    horas: 12,
  });
  await get('/lineas');
  await get('/publico/lineas', '');
  await grabar('delete', `/paradas/${fija.id}/suspension`, 'carlos');
  await grabar('delete', `/paradas/${provisional.id}`, 'carlos');
  await get('/inicio', 'ana', 'sin-guardados');
  const guardados = [
    { lineaCodigo: 1, tramoCodigo: 1, orden: 0 },
    { lineaCodigo: 3, tramoCodigo: 1, orden: 1 },
    { lineaCodigo: 1, tramoCodigo: 2, orden: 2 },
  ];
  await grabar('put', '/me/tramos', 'ana', { tramos: guardados.slice(0, 1) }, 'uno');
  await get('/inicio', 'ana', 'un-guardado');
  await grabar('put', '/me/tramos', 'ana', { tramos: guardados });
  await get('/me/tramos');
  await get('/inicio');
  await grabar(
    'put',
    '/me/tramos',
    'ana',
    { tramos: Array(11).fill(guardados[0]) },
    '400_VALIDACION',
  );
  const destino = tramo.recorridos.ida.trazo.at(-1);
  await get(`/destino?lat=${destino[0]}&lng=${destino[1]}`);
  await get(
    `/destino?lat=${destino[0]}&lng=${destino[1]}&origenLat=${punto.lat}&origenLng=${punto.lng}`,
    'ana',
    'con-origen',
  );
  await get('/destino?lat=9&lng=-71', 'ana', 'cercanos');
  await buscarLugarDeMuestra(fija, get);
  await grabar('post', '/turno', 'jorge', { tramoCodigo: 1, sentido: 'ida' }, 'en-parada');
  await grabar('put', '/turno', 'jorge', { salidaEnMin: 8 }, 'salida-estimada');
  await get('/mapa/unidades', 'ana', 'salida-estimada');
  await pool.query(
    "UPDATE pasaje.ubicaciones_unidad SET actualizado_en=now()-interval '6 minutes'",
  );
  await get('/mapa/unidades', 'ana', 'sin-senal');
  await grabar('delete', '/turno?finJornada=true', 'carlos', undefined, 'fin-jornada');
  await get('/mapa/unidades', 'ana', 'fin-jornada');
  await grabar('delete', '/turno', 'jorge');
  await get('/mapa/unidades', 'ana', 'fuera-de-servicio');
  await grabar('post', '/turno', 'carlos', { tramoCodigo: 1, sentido: 'ida' }, 'nuevo-turno');
  await pool.query(
    "UPDATE pasaje.turnos SET ultima_actividad_en=now()-interval '21 minutes' WHERE terminado_en IS NULL",
  );
  await vencerOperacion();
  await grabar('post', '/ubicaciones', 'carlos', punto, '409_SIN_TURNO');
  const sockets = new URL('socket/', carpeta);
  mkdirSync(sockets, { recursive: true });
  for (const [evento, datos] of eventos) {
    writeFileSync(
      new URL(`${evento.replace(':', '-')}.json`, sockets),
      `${JSON.stringify(datos, null, 2)}\n`,
    );
  }
}

async function buscarLugarDeMuestra(fija, get) {
  const servidor = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify([
        { name: 'Mérida', display_name: 'Mérida, Venezuela', lat: 8.59, lon: -71.14 },
      ]),
    );
  });
  await new Promise((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const anterior = process.env.NOMINATIM_URL;
  process.env.NOMINATIM_URL = `http://127.0.0.1:${servidor.address().port}/search`;
  try {
    await get(`/lugares/buscar?q=${encodeURIComponent(fija.nombre)}`);
  } finally {
    if (anterior === undefined) delete process.env.NOMINATIM_URL;
    else process.env.NOMINATIM_URL = anterior;
    await new Promise((resolve) => servidor.close(resolve));
  }
}
