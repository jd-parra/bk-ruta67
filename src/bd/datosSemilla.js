// Datos semilla (CONTRATO.md §13, ampliados para el contrato v3). Los usuarios tienen UUID fijo
// para que los boletos de prueba y los mocks coincidan con la base de datos después de cada reinicio.
// Todos conservan teléfono y clave "1234" para el acceso de respaldo y las pruebas del v2; el
// correo es el de su cuenta de Google de prueba (§7.1).

export const USUARIOS_SEMILLA = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    telefono: '04140000001',
    correo: 'ana.pasajera@ruta67.test',
    clave: '1234',
    nombre: 'Ana Pasajera',
    rol: 'pasajero',
    categoria: 'estudiante',
    categoriaVerificada: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    telefono: '04140000004',
    correo: 'pedro.general@ruta67.test',
    clave: '1234',
    nombre: 'Pedro General',
    rol: 'pasajero',
    categoria: 'general',
    categoriaVerificada: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000005',
    telefono: '04140000005',
    correo: 'rosa.mayor@ruta67.test',
    clave: '1234',
    nombre: 'Rosa Mayor',
    rol: 'pasajero',
    categoria: 'exonerado',
    categoriaVerificada: true,
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    telefono: '04140000002',
    correo: 'luis.recolector@ruta67.test',
    clave: '1234',
    nombre: 'Luis Recolector',
    rol: 'recolector',
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    telefono: '04140000003',
    correo: 'central.merida@ruta67.test',
    clave: '1234',
    nombre: 'Central Mérida',
    rol: 'central',
  },
  {
    id: '00000000-0000-4000-8000-000000000006',
    telefono: '04140000006',
    correo: 'marta.recolectora@ruta67.test',
    clave: '1234',
    nombre: 'Marta Recolectora',
    rol: 'recolector',
  },
  {
    id: '00000000-0000-4000-8000-000000000007',
    telefono: '04140000007',
    correo: 'carlos.chofer@ruta67.test',
    clave: '1234',
    nombre: 'Carlos Chofer',
    rol: 'chofer',
    permisos: { cerrarJornada: true, editarParadas: true },
  },
  {
    id: '00000000-0000-4000-8000-000000000008',
    telefono: '04140000008',
    correo: 'jorge.chofer@ruta67.test',
    clave: '1234',
    nombre: 'Jorge Chofer',
    rol: 'chofer',
    permisos: { cerrarJornada: false, editarParadas: false },
  },
  {
    // Sin unidad asignada: para probar 409 SIN_UNIDAD.
    id: '00000000-0000-4000-8000-000000000009',
    telefono: '04140000009',
    correo: 'nelson.chofer@ruta67.test',
    clave: '1234',
    nombre: 'Nelson Chofer',
    rol: 'chofer',
    permisos: { cerrarJornada: false, editarParadas: false },
  },
  {
    id: '00000000-0000-4000-8000-000000000010',
    telefono: '04140000010',
    correo: 'elena.admin@ruta67.test',
    clave: '1234',
    nombre: 'Elena Admin',
    rol: 'admin_linea',
    lineas: [1, 3],
  },
];

export const TABULADOR_SEMILLA = {
  fuente: 'Gaceta Oficial, septiembre 2026 (valores de prueba)',
  vigenteDesde: '2026-09-01T04:00:00Z',
  descuentos: { general: 0, estudiante: 0.5, exonerado: 0.5 },
  recargoDomingoFeriado: 0,
  urbanoMinimo: 20000,
  suburbano: [
    { hastaKm: 10, monto: 28000 },
    { hastaKm: 9999, monto: 99000 },
  ],
};

export const LINEAS_SEMILLA = [
  {
    codigo: 1,
    nombre: 'Chorros de Milla',
    tipo: 'urbana',
    color: '#6D28D9',
    tramos: [
      {
        codigo: 1,
        nombre: 'Centro – Chorros de Milla',
        km: 5,
        desde: 'Centro',
        hasta: 'Chorros de Milla',
      },
      { codigo: 2, nombre: 'Centro – Milla', km: 3, desde: 'Centro', hasta: 'Milla' },
    ],
  },
  {
    codigo: 2,
    nombre: 'San Benito',
    tipo: 'urbana',
    color: '#0EA5E9',
    tramos: [
      { codigo: 1, nombre: 'Centro – San Benito', km: 4, desde: 'Centro', hasta: 'San Benito' },
    ],
  },
  {
    codigo: 3,
    nombre: 'Mérida – Ejido',
    tipo: 'suburbana',
    color: '#16A34A',
    tramos: [
      { codigo: 1, nombre: 'Centro – Ejido', km: 9, desde: 'Centro', hasta: 'Ejido' },
      { codigo: 2, nombre: 'Centro – La Parroquia', km: 6, desde: 'Centro', hasta: 'La Parroquia' },
    ],
  },
];

export const FERIADOS_SEMILLA = [
  { fecha: '2026-10-12', nombre: 'Día de la Resistencia Indígena' },
  { fecha: '2026-12-24', nombre: 'Nochebuena' },
  { fecha: '2026-12-25', nombre: 'Navidad' },
  { fecha: '2026-12-31', nombre: 'Fin de año' },
];

// Cada unidad tiene su chofer fijo y, opcionalmente, su recolector fijo (§8.5).
export const UNIDADES_SEMILLA = [
  { codigo: 101, placa: 'AB123CD', linea: 1, recolector: '04140000002', chofer: '04140000007' },
  { codigo: 102, placa: 'AC456EF', linea: 3, recolector: '04140000006', chofer: '04140000008' },
];

// Recorridos de PRUEBA (coordenadas aproximadas de Mérida), solo para desarrollo y pruebas: la
// semilla de producción (scripts/iniciarProduccion.js) no los carga. "lineaCodigo-tramoCodigo" →
// trazo de ida y paradas fijas de ida; la vuelta es igual a la ida (§5.2).
export const RECORRIDOS_SEMILLA = {
  '1-1': {
    trazo: [
      [8.5927, -71.1449],
      [8.6005, -71.1412],
      [8.6102, -71.1376],
      [8.6195, -71.1338],
      [8.629, -71.13],
    ],
    paradas: [
      { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
      { nombre: 'Av. 2 Lora', lat: 8.6102, lng: -71.1376 },
      { nombre: 'Chorros de Milla', lat: 8.629, lng: -71.13 },
    ],
  },
  '1-2': {
    trazo: [
      [8.5927, -71.1449],
      [8.5991, -71.1415],
      [8.605, -71.138],
    ],
    paradas: [
      { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
      { nombre: 'Milla', lat: 8.605, lng: -71.138 },
    ],
  },
  '2-1': {
    trazo: [
      [8.5927, -71.1449],
      [8.5872, -71.1521],
      [8.581, -71.16],
    ],
    paradas: [
      { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
      { nombre: 'San Benito', lat: 8.581, lng: -71.16 },
    ],
  },
  '3-1': {
    trazo: [
      [8.5927, -71.1449],
      [8.5835, -71.1612],
      [8.5734, -71.1803],
      [8.565, -71.195],
      [8.5562, -71.2168],
      [8.548, -71.237],
    ],
    paradas: [
      { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
      { nombre: 'Viaducto Campo Elías', lat: 8.5835, lng: -71.1612 },
      { nombre: 'La Parroquia', lat: 8.565, lng: -71.195 },
      { nombre: 'Ejido centro', lat: 8.548, lng: -71.237 },
    ],
  },
  '3-2': {
    trazo: [
      [8.5927, -71.1449],
      [8.5835, -71.1612],
      [8.5734, -71.1803],
      [8.565, -71.195],
    ],
    paradas: [
      { nombre: 'Plaza Bolívar', lat: 8.5927, lng: -71.1449 },
      { nombre: 'Viaducto Campo Elías', lat: 8.5835, lng: -71.1612 },
      { nombre: 'La Parroquia', lat: 8.565, lng: -71.195 },
    ],
  },
};
