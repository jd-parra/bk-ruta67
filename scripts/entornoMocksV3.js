// Entorno de `npm run mocks`: BD de pruebas, pagos del v2 apagados (forma exacta del v3) y el
// client ID web con el que se firman los ID tokens de Google de prueba.
process.env.NODE_ENV = 'test';
process.env.PAGOS_V2 = 'false';
process.env.GOOGLE_CLIENT_ID_WEB = 'cliente-web-pruebas.apps.googleusercontent.com';
