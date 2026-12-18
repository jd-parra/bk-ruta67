// Onboarding guiado del pasajero (contrato v3 §7.2). El backend dice qué pasos faltan; los
// textos viven en la app. Función pura: los datos de la BD entran como parámetros.
import { CATEGORIAS } from '../../../shared/codigos.js';

export const PASOS_ONBOARDING = Object.freeze(['telefono', 'ubicacion', 'tramos', 'categoria']);

/** Ninguno es obligatorio: el teléfono se exige recién al pagar (cambio 2026-12-07). */
const PASOS_OBLIGATORIOS = new Set();

export const ESTADOS_PASO = Object.freeze({
  PENDIENTE: 'pendiente',
  LISTO: 'listo',
  OMITIDO: 'omitido',
});

/** ¿El paso ya tiene su dato? Las categorías especiales existentes ya cuentan como elegidas. */
const PASO_LISTO = {
  telefono: (usuario) => usuario.telefono !== null,
  ubicacion: (usuario) => usuario.ubicacion_lat !== null,
  tramos: (_usuario, tramosGuardados) => tramosGuardados > 0,
  categoria: (usuario) => usuario.categoria_confirmada || usuario.categoria !== CATEGORIAS.GENERAL,
};

/**
 * @param {string} paso
 * @returns {boolean}
 */
export function esPasoObligatorio(paso) {
  return PASOS_OBLIGATORIOS.has(paso);
}

/**
 * Arma el `Onboarding` del contrato.
 * @param {object} usuario fila de `pasaje.usuarios`
 * @param {number} tramosGuardados cuántos tramos tiene guardados
 * @returns {{ completo: boolean, pasos: { id: string, estado: string, obligatorio: boolean }[] }}
 */
export function armarOnboarding(usuario, tramosGuardados) {
  const omitidos = new Set(usuario.onboarding_omitidos ?? []);
  const pasos = PASOS_ONBOARDING.map((id) => ({
    id,
    estado: estadoDelPaso(id, usuario, tramosGuardados, omitidos),
    obligatorio: esPasoObligatorio(id),
  }));
  return { completo: !pasos.some((paso) => paso.estado === ESTADOS_PASO.PENDIENTE), pasos };
}

function estadoDelPaso(id, usuario, tramosGuardados, omitidos) {
  if (PASO_LISTO[id](usuario, tramosGuardados)) return ESTADOS_PASO.LISTO;
  if (omitidos.has(id)) return ESTADOS_PASO.OMITIDO;
  return ESTADOS_PASO.PENDIENTE;
}
