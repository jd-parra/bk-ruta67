const COLUMNAS = `id, nombre, telefono, clave_hash, rol, categoria, categoria_verificada,
  bloqueado, creado_en, google_sub, correo, foto_url, ubicacion_lat, ubicacion_lng, permisos,
  onboarding_omitidos, categoria_confirmada, eliminado_en`;

/**
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} id
 */
export async function buscarPorId(bd, id) {
  const { rows } = await bd.query(`SELECT ${COLUMNAS} FROM pasaje.usuarios WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} telefono
 */
export async function buscarPorTelefono(bd, telefono) {
  const { rows } = await bd.query(`SELECT ${COLUMNAS} FROM pasaje.usuarios WHERE telefono = $1`, [
    telefono,
  ]);
  return rows[0] ?? null;
}

/**
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} googleSub
 */
export async function buscarPorGoogleSub(bd, googleSub) {
  const { rows } = await bd.query(`SELECT ${COLUMNAS} FROM pasaje.usuarios WHERE google_sub = $1`, [
    googleSub,
  ]);
  return rows[0] ?? null;
}

/**
 * Busca por correo y bloquea la fila hasta el fin de la transacción (para enlazarla).
 * @param {import('pg').PoolClient} cliente dentro de una transacción
 * @param {string} correo en minúsculas
 */
export async function buscarPorCorreoParaEnlazar(cliente, correo) {
  const { rows } = await cliente.query(
    `SELECT ${COLUMNAS} FROM pasaje.usuarios WHERE correo = $1 FOR UPDATE`,
    [correo],
  );
  return rows[0] ?? null;
}

/**
 * Enlaza la cuenta de Google a un usuario que ya existía (dado de alta por correo).
 * @param {import('pg').PoolClient} cliente
 * @param {string} id
 * @param {{ sub: string, fotoUrl: string | null }} google
 */
export async function enlazarGoogle(cliente, id, { sub, fotoUrl }) {
  const { rows } = await cliente.query(
    `UPDATE pasaje.usuarios SET google_sub = $2, foto_url = coalesce($3, foto_url)
     WHERE id = $1 RETURNING ${COLUMNAS}`,
    [id, sub, fotoUrl],
  );
  return rows[0];
}

/**
 * Actualiza la foto si Google trae una distinta.
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {object} usuario fila
 * @param {string | null} fotoUrl
 */
export async function refrescarFoto(bd, usuario, fotoUrl) {
  if (!fotoUrl || fotoUrl === usuario.foto_url) return usuario;
  const { rows } = await bd.query(
    `UPDATE pasaje.usuarios SET foto_url = $2 WHERE id = $1 RETURNING ${COLUMNAS}`,
    [usuario.id, fotoUrl],
  );
  return rows[0];
}

/**
 * Crea un pasajero que entró con Google, sin teléfono ni clave. También le crea su billetera
 * vacía del v2, para que los pagos del v2 se puedan reactivar (§3.1).
 * @param {import('pg').PoolClient} cliente dentro de una transacción
 * @param {{ nombre: string, correo: string, sub: string, fotoUrl: string | null }} datos
 */
export async function crearPasajeroGoogle(cliente, { nombre, correo, sub, fotoUrl }) {
  const { rows } = await cliente.query(
    `INSERT INTO pasaje.usuarios (nombre, correo, google_sub, foto_url, rol, categoria_verificada)
     VALUES ($1, $2, $3, $4, 'pasajero', true)
     RETURNING ${COLUMNAS}`,
    [nombre, correo, sub, fotoUrl],
  );
  await cliente.query('INSERT INTO pasaje.billeteras (usuario_id) VALUES ($1)', [rows[0].id]);
  return rows[0];
}

/**
 * Cambia los datos del perfil que vengan definidos (§8.1). `ubicacion: null` la borra.
 * Cambiar la categoría la deja sin verificar para el v2, igual que el registro del v2.
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} id
 * @param {{ nombre?: string, telefono?: string, categoria?: string,
 *   ubicacion?: { lat: number, lng: number } | null }} cambios
 */
export async function actualizarPerfil(bd, id, { nombre, telefono, categoria, ubicacion }) {
  const campos = [];
  const valores = [id];
  const poner = (columna, valor) => campos.push(`${columna} = $${valores.push(valor)}`);
  if (nombre !== undefined) poner('nombre', nombre);
  if (telefono !== undefined) poner('telefono', telefono);
  if (categoria !== undefined) {
    poner('categoria', categoria);
    poner('categoria_verificada', categoria === 'general');
    poner('categoria_confirmada', true);
    campos.push("onboarding_omitidos = array_remove(onboarding_omitidos, 'categoria')");
  }
  if (ubicacion !== undefined) {
    poner('ubicacion_lat', ubicacion?.lat ?? null);
    poner('ubicacion_lng', ubicacion?.lng ?? null);
  }
  if (campos.length === 0) return buscarPorId(bd, id);
  const { rows } = await bd.query(
    `UPDATE pasaje.usuarios SET ${campos.join(', ')} WHERE id = $1 RETURNING ${COLUMNAS}`,
    valores,
  );
  return rows[0];
}

/**
 * Marca un paso del onboarding como omitido (sin repetirlo).
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} id
 * @param {string} paso
 */
export async function omitirPasoOnboarding(bd, id, paso) {
  const { rows } = await bd.query(
    `UPDATE pasaje.usuarios
     SET onboarding_omitidos = CASE WHEN $2 = ANY (onboarding_omitidos) THEN onboarding_omitidos
                                    ELSE array_append(onboarding_omitidos, $2) END
     WHERE id = $1 RETURNING ${COLUMNAS}`,
    [id, paso],
  );
  return rows[0];
}

/**
 * Códigos de las líneas que administra un admin de línea, en orden.
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} usuarioId
 * @returns {Promise<number[]>}
 */
export async function codigosLineasAdministradas(bd, usuarioId) {
  const { rows } = await bd.query(
    `SELECT l.codigo FROM pasaje.usuarios_lineas ul
     JOIN pasaje.lineas l ON l.id = ul.linea_id
     WHERE ul.usuario_id = $1 ORDER BY l.codigo`,
    [usuarioId],
  );
  return rows.map((fila) => fila.codigo);
}

/**
 * Cuántos tramos tiene guardados el usuario.
 * @param {import('pg').Pool | import('pg').PoolClient} bd
 * @param {string} usuarioId
 */
export async function contarTramosGuardados(bd, usuarioId) {
  const { rows } = await bd.query(
    'SELECT count(*)::int AS n FROM pasaje.tramos_guardados WHERE usuario_id = $1',
    [usuarioId],
  );
  return rows[0].n;
}

/**
 * Inserta un recolector (lo crea la central al asignarlo a una unidad).
 * @param {import('pg').PoolClient} cliente
 * @param {{ nombre: string, telefono: string, claveHash: string }} datos
 */
export async function crearRecolector(cliente, { nombre, telefono, claveHash }) {
  const { rows } = await cliente.query(
    `INSERT INTO pasaje.usuarios (nombre, telefono, clave_hash, rol)
     VALUES ($1, $2, $3, 'recolector')
     RETURNING ${COLUMNAS}`,
    [nombre, telefono, claveHash],
  );
  return rows[0];
}

/**
 * Inserta un pasajero con su billetera vacía.
 * @param {import('pg').PoolClient} cliente dentro de una transacción
 * @param {{ nombre: string, telefono: string, claveHash: string, categoria: string }} datos
 */
export async function crearPasajero(cliente, { nombre, telefono, claveHash, categoria }) {
  const { rows } = await cliente.query(
    `INSERT INTO pasaje.usuarios (nombre, telefono, clave_hash, rol, categoria, categoria_verificada)
     VALUES ($1, $2, $3, 'pasajero', $4, $5)
     RETURNING ${COLUMNAS}`,
    [nombre, telefono, claveHash, categoria, categoria === 'general'],
  );
  await cliente.query('INSERT INTO pasaje.billeteras (usuario_id) VALUES ($1)', [rows[0].id]);
  return rows[0];
}
