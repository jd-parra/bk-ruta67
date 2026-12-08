import { CODIGOS_ERROR } from '../../shared/codigos.js';

/** Estado HTTP por defecto de cada código (CONTRATO.md §12). */
const ESTADO_POR_CODIGO = {
  [CODIGOS_ERROR.VALIDACION]: 400,
  [CODIGOS_ERROR.NO_AUTENTICADO]: 401,
  [CODIGOS_ERROR.ROL_INVALIDO]: 403,
  [CODIGOS_ERROR.CUENTA_BLOQUEADA]: 403,
  [CODIGOS_ERROR.SIN_PERMISO]: 403,
  [CODIGOS_ERROR.SIN_ACCESO]: 403,
  [CODIGOS_ERROR.NO_ENCONTRADO]: 404,
  [CODIGOS_ERROR.CONFLICTO]: 409,
  [CODIGOS_ERROR.SIN_UNIDAD]: 409,
  [CODIGOS_ERROR.SIN_TURNO]: 409,
  [CODIGOS_ERROR.SALDO_INSUFICIENTE]: 422,
  [CODIGOS_ERROR.TRAMO_INVALIDO]: 422,
  [CODIGOS_ERROR.ONBOARDING_INCOMPLETO]: 422,
  [CODIGOS_ERROR.SIN_DATOS_PAGO]: 422,
  [CODIGOS_ERROR.MONTO_INVALIDO]: 422,
  [CODIGOS_ERROR.DEMASIADOS_INTENTOS]: 429,
  [CODIGOS_ERROR.ERROR_INTERNO]: 500,
};

/**
 * Error de negocio que el manejadorErrores convierte en
 * `{ error: { codigo, mensaje, detalle? } }`.
 */
export class ErrorApp extends Error {
  /**
   * @param {string} codigo uno de CODIGOS_ERROR
   * @param {string} mensaje texto apto para mostrar al usuario
   * @param {{ estado?: number, detalle?: unknown }} [opciones]
   */
  constructor(codigo, mensaje, { estado, detalle } = {}) {
    super(mensaje);
    this.name = 'ErrorApp';
    this.codigo = codigo;
    this.estado = estado ?? ESTADO_POR_CODIGO[codigo] ?? 400;
    this.detalle = detalle;
  }
}
