import { vencerParadas } from '../modulos/v3/paradas.js';
import { vencerJornadas, vencerOperacion } from '../modulos/v3/turnos.js';
import { logger } from '../utils/logger.js';
import { esDomingoOFeriado } from '../../shared/tarifa.js';
import { feriadosRecientes, vigenteYProximo } from '../modulos/tabuladores/servicio.js';
import { catalogo } from '../modulos/v3/catalogo.js';
import { emitir } from '../tiempoReal/emisor.js';

export function programarOperacionV3() {
  let enCurso;
  let ultimaTarifa;

  async function publicarCambiosTarifa() {
    const ahora = new Date();
    const [{ tabulador }, feriados] = await Promise.all([
      vigenteYProximo(undefined, ahora),
      feriadosRecientes(),
    ]);
    const recargo = esDomingoOFeriado(ahora, feriados) ? tabulador.recargoDomingoFeriado : 0;
    const vigente = `${tabulador.id}/${recargo}`;
    if (ultimaTarifa !== undefined && ultimaTarifa !== vigente) {
      for (const linea of await catalogo()) {
        for (const tramo of linea.tramos) {
          emitir(`tramo:${linea.codigo}-${tramo.codigo}`, 'tramo:actualizado', tramo);
        }
      }
    }
    ultimaTarifa = vigente;
  }

  function correr() {
    if (enCurso) return;
    enCurso = vencerOperacion()
      .then(vencerParadas)
      .then(vencerJornadas)
      .then(publicarCambiosTarifa)
      .catch((err) => logger.error({ err }, 'No se pudo actualizar el estado operativo'))
      .finally(() => {
        enCurso = null;
      });
  }
  correr();
  const timer = setInterval(correr, 30_000);
  timer.unref();
  return {
    async stop() {
      clearInterval(timer);
      await enCurso;
    },
  };
}
