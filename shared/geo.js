const RADIO_TIERRA_M = 6_371_008.8;
const radianes = (grados) => (grados * Math.PI) / 180;

export function distanciaM(a, b) {
  const dLat = radianes(b[0] - a[0]);
  const dLng = radianes(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radianes(a[0])) * Math.cos(radianes(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIO_TIERRA_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function proyectarEnTrazo(punto, trazo) {
  if (!trazo?.length) return null;
  const escalaLng = Math.cos(radianes(punto[0]));
  let longitud = 0;
  let mejor = { distancia: distanciaM(punto, trazo[0]), posicion: 0 };
  for (let i = 1; i < trazo.length; i++) {
    const a = trazo[i - 1];
    const b = trazo[i];
    const dx = (b[1] - a[1]) * escalaLng;
    const dy = b[0] - a[0];
    const cuadrado = dx ** 2 + dy ** 2;
    const fraccion =
      cuadrado === 0
        ? 0
        : Math.max(
            0,
            Math.min(1, ((punto[1] - a[1]) * escalaLng * dx + (punto[0] - a[0]) * dy) / cuadrado),
          );
    const proyeccion = [a[0] + (b[0] - a[0]) * fraccion, a[1] + (b[1] - a[1]) * fraccion];
    const distancia = distanciaM(punto, proyeccion);
    const segmento = distanciaM(a, b);
    if (distancia < mejor.distancia)
      mejor = { distancia, posicion: longitud + segmento * fraccion };
    longitud += segmento;
  }
  return mejor;
}
