import { armarUsuario, actualizarPerfil, omitirPaso, onboardingDe } from '../usuarios/perfil.js';
import { pool } from '../../bd/pool.js';
import { serializarUsuario } from '../usuarios/serializadores.js';
import * as servicio from './servicio.js';

// v2: registro y login por teléfono devuelven el usuario con la forma del v2.
export async function registrar(req, res) {
  const { token, usuario } = await servicio.registrar(req.body);
  res.status(201).json({ token, usuario: serializarUsuario(usuario) });
}

export async function iniciarSesion(req, res) {
  const { token, usuario } = await servicio.iniciarSesion(req.body);
  res.json({ token, usuario: serializarUsuario(usuario) });
}

// v3 (§7.1, §8.1).
export async function entrarConGoogle(req, res) {
  const { token, usuario, nuevo } = await servicio.entrarConGoogle(req.body);
  res.json({ token, usuario: await armarUsuario(usuario), nuevo });
}

export async function yo(req, res) {
  res.json(await armarUsuario(req.usuario));
}

export async function cambiarPerfil(req, res) {
  res.json(await armarUsuario(await actualizarPerfil(req.usuario.id, req.body)));
}

export async function verOnboarding(req, res) {
  res.json(await onboardingDe(pool, req.usuario));
}

export async function omitirPasoOnboarding(req, res) {
  res.json(await omitirPaso(req.usuario, req.body.paso));
}
