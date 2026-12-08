import { Router } from 'express';
import { ROLES } from '../../../shared/codigos.js';
import { config } from '../../config/index.js';
import { autenticar, exigirRol } from '../../middlewares/autenticar.js';
import { limitarGoogle, limitarLogin, limitarRegistro } from '../../middlewares/limitar.js';
import { validar } from '../../middlewares/validar.js';
import * as controlador from './controlador.js';
import {
  esquemaGoogle,
  esquemaLogin,
  esquemaOmitirPaso,
  esquemaPerfil,
  esquemaRegistro,
} from './esquemas.js';

export const rutasAuth = Router();

rutasAuth.post('/auth/google', limitarGoogle, validar(esquemaGoogle), controlador.entrarConGoogle);
// Acceso de respaldo con teléfono y clave: pendiente en el v3 (§7.1), se queda montado.
rutasAuth.post('/auth/login', limitarLogin, validar(esquemaLogin), controlador.iniciarSesion);
// El alta por teléfono es del v2: en el v3 se entra con Google.
if (config.pagosV2) {
  rutasAuth.post(
    '/auth/registro',
    limitarRegistro,
    validar(esquemaRegistro),
    controlador.registrar,
  );
}

// Un usuario bloqueado igual puede ver su perfil (ahí ve que está bloqueado).
rutasAuth.get('/me', autenticar({ permitirBloqueado: true }), controlador.yo);
rutasAuth.patch('/me', autenticar(), validar(esquemaPerfil), controlador.cambiarPerfil);
rutasAuth.get('/me/onboarding', autenticar(), exigirRol(ROLES.PASAJERO), controlador.verOnboarding);
rutasAuth.post(
  '/me/onboarding/omitir',
  autenticar(),
  exigirRol(ROLES.PASAJERO),
  validar(esquemaOmitirPaso),
  controlador.omitirPasoOnboarding,
);
