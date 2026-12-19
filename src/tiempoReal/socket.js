// Socket.IO (CONTRATO.md §11): io(base, { auth: { token } }).
import { Server } from 'socket.io';
import { ROLES } from '../../shared/codigos.js';
import { pool } from '../bd/pool.js';
import { config } from '../config/index.js';
import { verificarToken } from '../modulos/auth/servicio.js';
import { buscarPorId, codigosLineasAdministradas } from '../modulos/usuarios/repositorio.js';
import { logger } from '../utils/logger.js';
import { configurarEmisor } from './emisor.js';
import { SALAS } from './eventos.js';

/**
 * Levanta Socket.IO sobre el servidor HTTP y conecta el emisor.
 * @param {import('node:http').Server} servidorHttp
 * @returns {Server}
 */
export function iniciarTiempoReal(servidorHttp) {
  const io = new Server(servidorHttp, { cors: { origin: config.corsOrigenes } });

  io.use(async (socket, next) => {
    try {
      const usuario = await buscarPorId(pool, verificarToken(socket.handshake.auth?.token ?? ''));
      if (!usuario || usuario.bloqueado || usuario.eliminado_en)
        throw new Error('usuario inexistente');
      socket.data.usuario = usuario;
      socket.data.lineas =
        usuario.rol === ROLES.ADMIN_LINEA ? await codigosLineasAdministradas(pool, usuario.id) : [];
      next();
    } catch {
      next(new Error('NO_AUTENTICADO'));
    }
  });

  io.on('connection', (socket) => {
    const { id, rol } = socket.data.usuario;
    socket.join(SALAS.usuario(id));
    socket.join(SALAS.rol(rol));
    if (rol === ROLES.CENTRAL) socket.join(SALAS.CENTRAL);
    for (const codigo of socket.data.lineas) socket.join(`linea:${codigo}`);
    const tramos = new Set();
    for (const evento of ['tramo:escuchar', 'tramo:dejar']) {
      socket.on(evento, (datos, confirmar) => {
        const entrada = datos?.tramos;
        const error = () => {
          if (typeof confirmar === 'function')
            confirmar({
              error: { codigo: 'VALIDACION', mensaje: 'Puedes escuchar hasta 20 tramos v?lidos' },
            });
        };
        if (
          !Array.isArray(entrada) ||
          entrada.length > 20 ||
          entrada.some(
            (valor) =>
              typeof valor !== 'string' ||
              !/^[1-9]\d{0,4}-[1-9]\d{0,4}$/.test(valor) ||
              valor.split('-').some((codigo) => Number(codigo) > 65535),
          )
        )
          return error();
        const escuchar = evento === 'tramo:escuchar';
        if (escuchar && new Set([...tramos, ...entrada]).size > 20) return error();
        for (const tramo of entrada) {
          if (escuchar) {
            tramos.add(tramo);
            socket.join(`tramo:${tramo}`);
          } else {
            tramos.delete(tramo);
            socket.leave(`tramo:${tramo}`);
          }
        }
        if (typeof confirmar === 'function') confirmar({ ok: true });
      });
    }
    logger.info(`socket conectado: ${rol} ${id}`);
  });

  configurarEmisor((sala, evento, datos) => {
    if (sala === SALAS.TODOS) io.emit(evento, datos);
    else io.to(sala).emit(evento, datos);
  });
  return io;
}
