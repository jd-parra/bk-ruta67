// Perfil del usuario en el contrato v3: GET/PATCH /me y onboarding (§7.2, §8.1).
import { CODIGOS_ERROR, ROLES } from '../../../shared/codigos.js';
import { config } from '../../config/index.js';
import { pool } from '../../bd/pool.js';
import { ErrorApp } from '../../utils/ErrorApp.js';
import { esViolacionUnique } from '../auth/servicio.js';
import { buscarUnidadFija } from '../unidades/repositorio.js';
import { serializarUnidadV3 } from '../unidades/serializadores.js';
import { armarOnboarding, esPasoObligatorio } from './onboarding.js';
import * as usuarios from './repositorio.js';

const PERMISOS_POR_DEFECTO = Object.freeze({ cerrarJornada: false, editarParadas: false });
const DECIMALES_UBICACION = 1000; // 3 decimales ≈ 100 m (§5)

/**
 * Fila de `pasaje.usuarios` → `Usuario` del contrato v3 (§5), con su unidad, líneas, permisos u
 * onboarding según el rol. Con los pagos del v2 encendidos suma `categoriaVerificada` y
 * `bloqueado`, que usa la app del v2.
 * @param {object} fila
 * @param {{ bd?: import('pg').Pool | import('pg').PoolClient, incluirV2?: boolean }} [opciones]
 * @returns {Promise<object>}
 */
export async function armarUsuario(fila, { bd = pool, incluirV2 = config.pagosV2 } = {}) {
  const usuario = {
    id: fila.id,
    nombre: fila.nombre,
    correo: fila.correo,
    fotoUrl: fila.foto_url,
    telefono: fila.telefono,
    rol: fila.rol,
    categoria: fila.categoria,
    ubicacion:
      fila.ubicacion_lat === null ? null : { lat: fila.ubicacion_lat, lng: fila.ubicacion_lng },
    lineas:
      fila.rol === ROLES.ADMIN_LINEA ? await usuarios.codigosLineasAdministradas(bd, fila.id) : [],
  };
  if (fila.rol === ROLES.CHOFER || fila.rol === ROLES.RECOLECTOR) {
    const unidad = await buscarUnidadFija(bd, fila.id, fila.rol);
    usuario.unidad = unidad ? serializarUnidadV3(unidad) : null;
  }
  if (fila.rol === ROLES.CHOFER) usuario.permisos = { ...PERMISOS_POR_DEFECTO, ...fila.permisos };
  if (fila.rol === ROLES.PASAJERO) usuario.onboarding = await onboardingDe(bd, fila);
  usuario.creadoEn = fila.creado_en.toISOString();
  if (incluirV2) {
    usuario.categoriaVerificada = fila.categoria_verificada;
    usuario.bloqueado = fila.bloqueado;
  }
  return usuario;
}

/**
 * PATCH /me. La ubicación se guarda redondeada a 3 decimales.
 * @param {string} usuarioId
 * @param {{ nombre?: string, telefono?: string, categoria?: string,
 *   ubicacion?: { lat: number, lng: number } | null }} cambios
 * @returns {Promise<object>} fila actualizada
 * @throws {ErrorApp} CONFLICTO si el teléfono ya es de otra cuenta
 */
export async function actualizarPerfil(usuarioId, cambios) {
  const ubicacion = cambios.ubicacion && {
    lat: redondear(cambios.ubicacion.lat),
    lng: redondear(cambios.ubicacion.lng),
  };
  try {
    return await usuarios.actualizarPerfil(pool, usuarioId, {
      ...cambios,
      ...(cambios.ubicacion !== undefined && { ubicacion }),
    });
  } catch (error) {
    if (esViolacionUnique(error)) {
      throw new ErrorApp(CODIGOS_ERROR.CONFLICTO, 'Ese teléfono ya está registrado en otra cuenta');
    }
    throw error;
  }
}

/**
 * GET /me/onboarding.
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {object} fila usuario
 * @returns {Promise<object>} `Onboarding` del contrato
 */
export async function onboardingDe(bd, fila) {
  return armarOnboarding(fila, await usuarios.contarTramosGuardados(bd, fila.id));
}

/**
 * POST /me/onboarding/omitir: solo pasos no obligatorios.
 * @param {object} fila usuario
 * @param {string} paso
 * @throws {ErrorApp} VALIDACION si el paso es obligatorio
 */
export async function omitirPaso(fila, paso) {
  if (esPasoObligatorio(paso)) {
    throw new ErrorApp(CODIGOS_ERROR.VALIDACION, 'Este paso no se puede saltar');
  }
  const actualizado = await usuarios.omitirPasoOnboarding(pool, fila.id, paso);
  return onboardingDe(pool, actualizado);
}

function redondear(coordenada) {
  return Math.round(coordenada * DECIMALES_UBICACION) / DECIMALES_UBICACION;
}
