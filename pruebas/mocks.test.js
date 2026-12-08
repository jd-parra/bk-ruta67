// Los mocks del v3 siguen el formato del contrato v3 §15 (no necesita BD).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const CARPETA = new URL('../mocks/', import.meta.url);
// MÉTODO_ruta[.variante].json; una variante de error es ESTADO_CODIGO.
const NOMBRE = /^(GET|POST|PUT|PATCH|DELETE)_[a-z0-9_-]+(\.[A-Za-z0-9_-]+)?\.json$/;
const VARIANTE_ERROR = /\.(\d{3})_([A-Z_]+)\.json$/;

const archivos = readdirSync(CARPETA).filter((nombre) => nombre.endsWith('.json'));

test('cada mock del v3 se llama MÉTODO_ruta[.variante].json', () => {
  assert.ok(archivos.length > 0);
  for (const archivo of archivos) assert.match(archivo, NOMBRE);
});

test('las variantes de error traen el código de su nombre y un mensaje para el usuario', () => {
  for (const archivo of archivos.filter((nombre) => VARIANTE_ERROR.test(nombre))) {
    const [, , codigo] = VARIANTE_ERROR.exec(archivo);
    const { error } = JSON.parse(readFileSync(new URL(archivo, CARPETA), 'utf8'));
    assert.equal(error.codigo, codigo, archivo);
    assert.ok(error.mensaje.length > 0, archivo);
  }
});

test('los mocks del v2 se conservan en mocks/v2/', () => {
  const v2 = readdirSync(new URL('v2/', CARPETA));
  assert.ok(v2.includes('auth-login.json'));
  assert.ok(v2.includes('sync-cobros-ok.json'));
});
