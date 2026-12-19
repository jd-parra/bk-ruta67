import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distanciaM, proyectarEnTrazo } from '../geo.js';

test('proyecta sobre segmentos, devuelve distancia y conserva el sentido', () => {
  const ida = [
    [8.59, -71.15],
    [8.59, -71.14],
    [8.6, -71.14],
  ];
  const punto = [8.5901, -71.145];
  const a = proyectarEnTrazo(punto, ida);
  const b = proyectarEnTrazo(punto, ida.toReversed());
  assert(a.distancia > 10 && a.distancia < 12);
  assert(Math.abs(a.distancia - b.distancia) < 0.001);
  assert(
    Math.abs(a.posicion + b.posicion - distanciaM(ida[0], ida[1]) - distanciaM(ida[1], ida[2])) <
      0.01,
  );
  assert.equal(proyectarEnTrazo(punto, null), null);
  assert.equal(proyectarEnTrazo(ida[0], [ida[0], ida[0]]).distancia, 0);
});
