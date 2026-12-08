process.env.NODE_ENV = 'test';
process.env.PAGOS_V2 = 'true';
// Las pruebas firman sus propios ID tokens de Google con este aud (pruebas/ayudantes/google.js).
process.env.GOOGLE_CLIENT_ID_WEB = 'cliente-web-pruebas.apps.googleusercontent.com';
