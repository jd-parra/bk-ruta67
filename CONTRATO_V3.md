# Pasaje: contrato v3

> **Estado: aprobado por el equipo (2026-12-03).** Los cambios se avisan antes de tocar código. Reemplaza por completo a `CONTRATO.md` (v2): los boletos firmados, el saldo y el cobro por NFC/QR **se desactivan y quedan ocultos, sin borrarse** (§3.1). Las tarifas por gaceta se quedan igual.
> Ciudad piloto: Mérida, Venezuela.
> **Cambio 2026-12-07:** el **recolector se queda** en el v3: va en su unidad fija (opcional) y ve el turno de esa unidad; lo que hace con los pagos móviles queda **pendiente** hasta que se defina el pago móvil (§10) (§1, §8.5).
> **Estado de implementación (2026-12-18):** el backend v3 está implementado en esta rama (`1f0400b`, 228 pruebas), pero aún no está desplegado; la app tiene las etapas 1-6 implementadas con mocks (typecheck verde, 67/67 pruebas). Falta integrar la app con la API real y completar las validaciones de dispositivo, además de resolver las etapas 7 y 8; el seguimiento detallado está en `jd-parra/ft-ruta67`, `docs/PLAN_V3.md`.
>
> **Cambio 2026-12-07:** el teléfono deja de ser obligatorio en el onboarding. Se entra solo con el correo de Google y el teléfono se pide antes del primer pago móvil (§7.2, §16).

---

## 1. Qué es

Una app para saber **qué autobuses pasan, por dónde, cuánto cuestan y cuántos van en camino ahora**, y para pagar el pasaje por **pago móvil** directo al autobús.

Tres usuarios, tres caras:

| Quién | Dónde | Qué hace |
|---|---|---|
| **Pasajero** | App móvil | Ve las rutas de los transportes y sus precios, cuántos autobuses hay en ruta y dónde van en un mapa interactivo. Guarda sus tramos para tenerlos a la mano. Busca qué autobuses lo llevan a una dirección. Paga por pago móvil |
| **Chofer** (el que maneja) | App móvil, modo chofer | Trabaja en **su unidad fija** (la asigna el admin de la línea). Elige el tramo que hará, lo cambia si hay un imprevisto (un accidente, un cierre), se pone fuera de servicio, pone paradas provisionales y valida los pagos móviles que le llegan. Con permiso: "terminé por hoy" y editar paradas |
| **Recolector** (el que cobra; opcional) | App móvil, modo recolector | Va en **su unidad fija** (la asigna el admin de la línea). Ve el turno de su unidad, pero no lo maneja: el tramo, el sentido, el estado, la ubicación y las paradas son del chofer. Su papel en los pagos móviles: **pendiente** (§10) |
| **Administrador de línea** | Panel web | Ajusta sus líneas y tramos (recorrido y paradas), los precios, las unidades y en qué línea está cada una, sus choferes (con sus permisos) y sus recolectores |

Además existe la **central** (los dueños de la plataforma): da de alta las líneas y a sus administradores, y carga el tabulador de la gaceta.

---

## 2. Glosario

| Término | Qué es | Ejemplo |
|---|---|---|
| **Línea** | La ruta como servicio: el nombre que todos conocen y la cooperativa que la trabaja. Es **urbana** o **suburbana**. **Las unidades pertenecen a una línea.** | "Mérida – Ejido" (suburbana) |
| **Tramo** | Un recorrido concreto dentro de la línea, de un punto a otro, con sus **km** (de ahí sale el precio), su trazo en el mapa y sus paradas. Una línea tiene uno o varios tramos. Es lo que el pasajero toma y guarda. | "Centro – Ejido" (9 km) y "Centro – La Parroquia" (6 km), los dos de "Mérida – Ejido" |
| **Sentido** | La dirección en que se hace un tramo: **ida** o **vuelta**. La vuelta puede ser el mismo camino al revés o uno distinto (§5.2). El pasajero no elige sentido: cada unidad dice hacia dónde va. | Ida: Centro → Ejido · Vuelta: Ejido → Centro |
| **Unidad** | Un autobús (buseta) concreto, con placa y número. Pertenece a una línea. | Unidad 102, placa AC456EF |
| **Turno** | El rato en que un chofer trabaja en **su unidad fija**, desde que lo empieza hasta que se pone fuera de servicio (o el backend lo cierra, §5.1). | |
| **En ruta** | Una unidad con un chofer en turno que reporta su ubicación. | |

---

## 3. Qué se desactiva y qué se queda del v2

| Se desactiva y queda oculto (**no se borra**) | Se queda (con cambios) |
|---|---|
| Boletos firmados, `shared/boleto.js`, `shared/protocolo.js`, llaves Ed25519 | Usuarios, roles y JWT propio (ahora se entra con Google) |
| NFC, HCE, QR, `/sync/cobros`, `/sync/recibos`, doble gasto, conflictos | **Tarifas por gaceta**: tabulador, `shared/tarifa.js`, feriados, descuentos y precio manual |
| Billetera, recargas, movimientos, reservas, `tarifaMaximaRed` | Líneas, tramos, trazo y paradas |
| `/recolector/paquete`, revocados, frecuentes | Unidades y su ubicación en vivo (`POST /ubicaciones`, `unidad:ubicacion`) |
| | Socket.IO, convenciones de la API y formato de errores |
| | Paleta morada |

Además cambian dos cosas que no son de pagos: aparece el rol `chofer` (el que maneja) al lado del `recolector`, que se queda (con su unidad fija; su papel en los pagos, pendiente), y la central deja de verificar la categoría del pasajero.

La rama `fix/boletos-aumento-pasaje` queda sin efecto.

### 3.1 Cómo se desactivan los pagos del v2

**Regla:** los pagos del v2 **no se borran**. Se apagan con una variable, se ocultan y se conservan (código, pruebas, mocks, tablas y módulos nativos) para poder reactivarlos.

**Backend:**
- Variable **`PAGOS_V2`** en `src/config/index.js`, por defecto `false`. Apagada:
  - las rutas del v2 no se montan (`/billetera`, `/recargas`, `/movimientos`, `/boletos*`, `/sync/cobros`, `/sync/recibos`, `/recolector/paquete`, `/recolector/cobros`, `/me/frecuentes`, y en la central `/central/conflictos`, `/central/usuarios/:id/bloqueo`, `/central/categorias/pendientes` y `/central/usuarios/:id/categoria`): responden `404 NO_ENCONTRADO`;
  - el job de vencer boletos no corre y no se emiten `cobro:confirmado` ni `paquete:actualizado`.
- **El recolector no se borra ni se convierte:** el rol `recolector`, sus usuarios y `unidades.recolector_id` se quedan igual y **se usan en el v3** (§8.5). Lo que se apaga son solo sus rutas del v2 (`/recolector/paquete`, `/recolector/cobros`); con `PAGOS_V2` encendido vuelven a funcionar como antes, sin adaptar nada.
- **No se borra nada:** los módulos del v2, `shared/boleto.js`, `shared/protocolo.js`, `tarifaMaximaRed`, las llaves de desarrollo y las pruebas se quedan. Los mocks del v2 pasan a `mocks/v2/`.
- **Base de datos:** las tablas del v2 se quedan. Las migraciones del v3 son **aditivas**: no borran tablas ni columnas que use el v2 (§14).
- **Pruebas:** las del v2 siguen corriendo, con `PAGOS_V2` encendido. Si un cambio del v3 las rompe, se adapta el código del v2; no se borra.

**App (detalle en el `PLAN_V3.md` del frontend, §1):**
- Variable **`EXPO_PUBLIC_PAGOS_V2`**, por defecto `false`. Apagada: las pantallas de pagos del v2 (Pagar por NFC/QR, Recargar, Historial, Cobrar, Cobros de hoy y el saldo de Inicio) no aparecen en la navegación, no arrancan sus tareas (renovar boletos, subir cobros y recibos) y la app no llama a los endpoints del v2.
- **No se borra nada:** el código, las pruebas y los módulos nativos (NFC, HCE, cámara, QR, SQLite) se quedan en el APK, para reactivar sin otro build. El HCE solo responde con la pantalla Pagar abierta, así que, oculta, nunca responde.

**Reactivar** es encender las dos variables. Puede hacer falta adaptar ese código al v3 (por ejemplo, entrar con Google), pero no reescribirlo.

---

## 4. Convenciones (iguales al v2)

- Base URL: `/api/v1`. JSON, `camelCase`, fechas ISO 8601 **UTC**, IDs UUID v4.
- **Dinero siempre en céntimos, entero.** `20000` = 200,00 Bs.
- Auth: `Authorization: Bearer <jwt>` en todo excepto `/auth/*` y `/publico/*`.
- Error: siempre `{ "error": { "codigo", "mensaje", "detalle?" } }`. `mensaje` se muestra tal cual al usuario.

---

## 5. Modelos

```ts
type Rol = "pasajero" | "chofer" | "recolector" | "admin_linea" | "central";
type Categoria = "general" | "estudiante" | "exonerado";   // exonerado = adulto mayor o persona con discapacidad
type Sentido = "ida" | "vuelta";

interface Usuario {
  id: string;
  nombre: string;
  correo: string | null;           // de Google
  fotoUrl: string | null;          // de Google
  telefono: string | null;         // 11 dígitos, empieza por 04; sin verificar
  rol: Rol;
  categoria: Categoria;            // la declara el pasajero; el chofer la ve al validar un pago
  ubicacion: { lat: number; lng: number } | null;  // redondeada a 3 decimales (~100 m)
  lineas: number[];                // solo admin_linea: códigos de las líneas que administra
  unidad?: Unidad | null;          // chofer y recolector: su unidad fija, asignada por el admin de la línea
  permisos?: Permisos;             // solo chofer (§8.5)
  onboarding?: Onboarding;         // solo pasajero (§7.2)
  creadoEn: string;
}

interface Permisos {
  cerrarJornada: boolean;          // puede marcar "terminé por hoy"
  editarParadas: boolean;          // puede editar el recorrido y las paradas fijas de los tramos de la línea de su unidad
}

interface Linea {
  id: string;
  codigo: number;                  // 1–65535
  nombre: string;
  tipo: "urbana" | "suburbana";    // decide cómo se calcula el precio (§6)
  color: string;                   // "#6D28D9", para el mapa
  tramos: Tramo[];
}

interface Tramo {
  id: string;
  codigo: number;                  // único dentro de la línea
  nombre: string;                  // "Centro – Ejido"
  km: number;
  tarifaManual: number | null;     // céntimos; si existe, gana sobre la gaceta (§6)
  tarifaCompleta: number;          // céntimos, la que se aplica hoy (gaceta o manual)
  precios: Record<Categoria, number>;  // lo que paga cada categoría ahora mismo (con recargo si es domingo o feriado)
  color: string;                   // por defecto el de la línea
  vueltaIgualIda: boolean;
  recorridos: { ida: Recorrido; vuelta: Recorrido };
}

interface Recorrido {
  sentido: Sentido;
  desde: string;                   // "Centro"
  hasta: string;                   // "Ejido": la app lo muestra como "hacia Ejido"
  trazo: [number, number][] | null;  // [lat, lng] en orden de este sentido
  paradas: Parada[];               // en orden de este sentido, fijas y provisionales vigentes
}

interface Parada {
  id: string;
  sentido: Sentido;
  orden: number;
  nombre: string;
  lat: number;
  lng: number;
  tipo: "fija" | "provisional";
  suspendida: { motivo: string; hasta: string } | null;   // solo fijas: hoy no se para aquí
  provisional: {                                         // solo provisionales
    motivo: string;                // "Accidente en la Av. Las Américas"
    hasta: string;                 // se vence sola
    creadaPor: "chofer" | "admin_linea" | "central";
  } | null;
}

interface Unidad {
  id: string;
  codigo: number;                  // número visible en la buseta
  placa: string;
  lineaCodigo: number;
}

type EstadoServicio = "en_parada" | "en_ruta" | "fuera_de_servicio" | "fin_de_jornada";

interface UnidadEnVivo {
  unidadCodigo: number;
  placa: string;
  lineaCodigo: number;
  tramoCodigo: number | null;
  sentido: Sentido | null;
  hacia: string | null;            // `hasta` del recorrido de su sentido
  estado: EstadoServicio;
  salidaEstimadaEn: string | null; // solo en_parada; null = sin hora definida
  finJornadaHasta: string | null;  // solo fin_de_jornada
  chofer: { nombre: string } | null;
  ubicacion: { lat: number; lng: number; actualizadoEn: string } | null;  // null = sin señal hace > 5 min
}

interface TramoEnVivo {
  linea: { codigo: number; nombre: string; color: string };
  tramo: Tramo;
  enRuta: number;                  // cuántas unidades en ruta ahora
  enParada: number;
  unidades: UnidadEnVivo[];        // en ruta, luego en parada, luego las que terminaron por hoy
}

interface TramoGuardado {
  lineaCodigo: number;
  tramoCodigo: number;
  orden: number;                   // el primero es el que abre la app
}
```

### 5.1 Qué unidades salen en un tramo

- Las que tienen un chofer en turno haciendo ese tramo, en cualquier sentido.
- Las que **terminaron por hoy** en ese tramo: salen al final, como "ya no sale hoy", hasta las 04:00 del día siguiente.
- Una unidad que lleva más de 5 min sin ubicación sale con `ubicacion: null` ("sin señal"). A los 20 min sin ubicación ni cambio de estado, el backend cierra el turno (`fuera_de_servicio`) y deja de salir. Se mide con `turnos.ultima_actividad_en`, que se actualiza al iniciar el turno, en cada cambio (`PUT /turno`: estado, tramo o sentido) y en cada ubicación; así cuenta también un turno que todavía no mandó ninguna ubicación.
- **El backend también cierra el turno** si el admin le cambia la unidad a un chofer que está trabajando, o si borra al chofer o la unidad. En todos los casos le avisa al chofer con `turno:cerrado` (§11), y la app apaga el envío de ubicación. Si la app no recibió el aviso (por ejemplo, estaba cerrada), `POST /ubicaciones` responde `409 SIN_TURNO` con el motivo: `mensaje` legible ("Tu turno se cerró: 20 min sin señal", "Te asignaron otra unidad") y `detalle: { motivo }` con los mismos valores del evento.

### 5.2 Ida y vuelta

Al editar un tramo, el admin de la línea (o un chofer con `editarParadas`) elige:
- **"La vuelta es igual a la ida"** (por defecto): se dibuja un solo trazo con sus paradas. La vuelta es el mismo camino al revés.
- **"La vuelta es distinta"**: la vuelta tiene su propio trazo y sus propias paradas.

El precio es el mismo en los dos sentidos.

---

## 6. Precios: tabulador de la gaceta (igual que en el v2)

El sistema guarda **distancias, no precios**. El precio sale del tabulador de la gaceta vigente:

1. El **Ministerio de Transporte** publica en Gaceta Oficial el pasaje urbano mínimo y una escala suburbana por km. El **Concejo Municipal** lo baja a un tabulador por ruta según la distancia.
2. La **central** carga cada tabulador con su fecha de entrada en vigencia (`POST /central/tabuladores`). Un tabulador futuro se muestra como "a partir del X sube a Y".
3. **Descuentos** (por ley): estudiante 50 %, exonerado (adulto mayor o persona con discapacidad) 50 %. Algunas gacetas suman un **recargo** en domingos y feriados.

```
tarifaCompleta = tramo.tarifaManual
              ?? (linea.tipo == "urbana" ? tab.urbanoMinimo : rango de tab.suburbano para tramo.km)
recargo        = esDomingoOFeriado(ahora) ? tab.recargoDomingoFeriado : 0
precio         = redondear(tarifaCompleta × (1 + recargo) × (1 − tab.descuentos[categoria]))
```

Ejemplo con la semilla (urbano mínimo 200 Bs; suburbano: hasta 10 km 280 Bs, más de 10 km 990 Bs):
- "Centro – Chorros de Milla" (urbana) → 200 Bs; estudiante 100 Bs.
- "Centro – Ejido" (suburbana, 9 km) → 280 Bs; estudiante 140 Bs.

La función ya existe en **`shared/tarifa.js`**, con pruebas. `tarifaMaximaRed` (lo que reservaban los boletos) se queda, sin uso mientras los pagos del v2 estén apagados.

**Lo que ajusta el administrador de la línea** ("ajuste de precios"):
- Los **km** de cada tramo y el **tipo** de la línea, que deciden el precio por gaceta.
- Una **tarifa manual** por tramo, para casos especiales (un acuerdo municipal propio de esa ruta). Gana sobre la gaceta. El panel muestra al lado lo que diría la gaceta, para que se note la diferencia.

Cada cambio de km, tipo o tarifa manual queda en el historial, con la fecha y quién lo hizo. Un pago reportado guarda el monto que se mostró en ese momento.

---

## 7. Entrar y onboarding

### 7.1 Entrar con Google (lo principal)

1. La app (o el panel) hace el inicio de sesión con Google y obtiene un **ID token**.
2. `POST /auth/google` `{ idToken, panel?: boolean }` → `200 { token, usuario, nuevo: boolean }`. El panel envía `panel: true` y la app omite el campo.
3. El backend verifica el token con Google. **El `aud` del token se valida contra el client ID web** (`GOOGLE_CLIENT_ID_WEB`): con el inicio de sesión nativo de Android, `aud` trae el client ID web y el de Android solo aparece en `azp`. El panel usa ese mismo client ID web. Luego busca al usuario por su cuenta de Google o por correo. En la app, si no existe, lo crea como `pasajero`. En el panel, solo `admin_linea` y `central` pueden entrar. Una cuenta sin acceso recibe `403 SIN_ACCESO` antes de que se cree o enlace un usuario. Si el ingreso se autoriza, devuelve el **JWT propio** de siempre.

Choferes, recolectores y admins de línea **no se registran solos**: el admin de la línea (o la central) los da de alta con su correo de Google. Cuando entran con Google por primera vez, la cuenta se enlaza y reciben su rol.

**Pendiente:** si se mantiene un acceso de respaldo con teléfono y clave (`POST /auth/login`) para choferes y recolectores sin cuenta de Google.

### 7.2 Onboarding guiado ("paso a paso")

Después del primer ingreso, la app va preguntando **solo lo que falta**, un paso a la vez, y en cada paso **explica para qué lo necesita**. El backend dice qué pasos faltan; los textos viven en la app.

```ts
interface Onboarding {
  completo: boolean;               // todos los pasos están listos u omitidos
  pasos: {
    id: "telefono" | "ubicacion" | "tramos" | "categoria";
    estado: "pendiente" | "listo" | "omitido";
    obligatorio: boolean;
  }[];
}
```

| Paso | Obligatorio | Para qué se le dice al usuario | Cómo se completa |
|---|---|---|---|
| `telefono` | No (**sí antes de pagar**) | "Tu número aparece en el pago móvil: así el chofer reconoce que el pago es tuyo." | `PATCH /me { telefono }` (se guarda sin verificar) |
| `ubicacion` | No | "Para mostrarte primero los tramos que pasan cerca de ti." | Permiso de ubicación o pin en el mapa → `PATCH /me { ubicacion }` |
| `tramos` | No | "Guarda los tramos que usas para verlos apenas abras la app." | Sugeridos cerca de su ubicación (§9) → `PUT /me/tramos` |
| `categoria` | No | "Si eres estudiante, adulto mayor o tienes una discapacidad, te mostramos el precio con descuento." | Elegir General, Estudiante o Exonerado y confirmar con `PATCH /me { categoria }`. También se puede cambiar desde Perfil. |

- `GET /me/onboarding` → `Onboarding`
- `POST /me/onboarding/omitir` `{ paso }` → `Onboarding` (solo pasos no obligatorios)
- Si la ubicación llega antes que los tramos, la app ya puede sugerir tramos cercanos en el paso siguiente.
- Mientras `completo` sea false, la app ofrece retomar el primer paso pendiente al abrir. Todos los pasos son opcionales y el pasajero puede ir a Inicio con pasos pendientes.
- La tarifa General se aplica por defecto. El paso queda `pendiente` hasta que el pasajero responda. Confirmar General lo deja `listo`. «Ahora no» lo deja `omitido` y conserva la tarifa vigente.
- **Teléfono después:** el primer ingreso usa solo el correo de Google, y el pasajero entra a Inicio sin teléfono. El paso `telefono` se puede omitir como los demás opcionales. Se exige al reportar un pago móvil: sin teléfono, `POST /pagos` responde `422 ONBOARDING_INCOMPLETO` y la app lleva al paso `telefono`.

---

## 8. Endpoints

### 8.1 Auth y perfil
- `POST /auth/google` `{ idToken, panel?: boolean }` → `{ token, usuario, nuevo }`. Con `panel: true`, una cuenta sin acceso recibe `403 SIN_ACCESO` (§7.1).
- `GET /me` → `Usuario`
- `PATCH /me` `{ nombre?, telefono?, categoria?, ubicacion?: { lat, lng } | null }` → `Usuario`. Teléfono repetido → `409 CONFLICTO`.
- `GET /me/onboarding` · `POST /me/onboarding/omitir` (§7.2)

### 8.2 Pasajero: rutas, precios y unidades
- `GET /lineas` → `Linea[]` (con tramos, precios, recorridos y paradas). También en `GET /publico/lineas`, sin auth.
- `GET /publico/tarifas` → `{ tabulador, proximo }` (ya existe)
- `GET /lineas/:lineaCodigo/tramos/:tramoCodigo/en-vivo` → `TramoEnVivo`
- `GET /mapa/unidades?tramos=1-1,3-2` → `UnidadEnVivo[]` (sin filtro: toda la red)
- `GET /me/tramos` → `TramoGuardado[]`
- `PUT /me/tramos` `{ tramos: TramoGuardado[] }` → `TramoGuardado[]` (reemplaza la lista; máximo 10)
- `GET /inicio` → `{ usuario, guardados: { tramo: TramoGuardado, enRuta: number }[], abierto: TramoEnVivo | null }`. `abierto` es el primero de los guardados.

### 8.3 Pasajero: ir a una dirección (§9)
- `GET /lugares/buscar?q=` → `{ nombre, direccion, lat, lng, fuente: "parada" | "mapa" }[]`
- `GET /destino?lat=&lng=&origenLat=&origenLng=` → `ResultadoDestino`

### 8.4 Pasajero: pago móvil (§10)
- `GET /unidades/:codigo/pago` → `{ unidad, tramo, monto, datosPago: DatosPago }`. Unidad sin datos de pago → `422 SIN_DATOS_PAGO`
- `POST /pagos` → `201 PagoMovil`
- `GET /me/pagos?limite=20` → `PagoMovil[]`

### 8.5 Chofer y recolector
**Turno:**
El chofer **no elige unidad**: trabaja siempre en la que le asignó el admin de la línea. Lo que sí puede cambiar es el tramo que hace.

- `GET /turno` → `{ turno: Turno | null, unidad: Unidad, permisos: Permisos }`. Chofer sin unidad asignada → `409 SIN_UNIDAD`.
- `POST /turno` `{ tramoCodigo, sentido }` → `Turno`: empieza a trabajar en su unidad. El tramo tiene que ser de la línea de su unidad (si no, `422 TRAMO_INVALIDO`).
- `PUT /turno` `{ tramoCodigo?, sentido?, estado?: "en_parada" | "en_ruta", salidaEnMin?: number | null }` → `Turno`: cambia de tramo (por ejemplo, por un accidente o un cierre en el que hacía) o de sentido, sale de la parada, etc. `salidaEnMin: null` = sin hora definida.
- `DELETE /turno` → `204`: **fuera de servicio**. Termina el turno y libera la unidad, que puede volver a salir más tarde.
- `DELETE /turno?finJornada=true` → `204`: **terminé por hoy**. Igual que el anterior, pero la unidad sale en su tramo como "ya no sale hoy" hasta las 04:00. Sin el permiso `cerrarJornada` → `403 SIN_PERMISO`.
- `POST /ubicaciones` `{ lat, lng }` → `204` (cada 30 s mientras hay turno; sin turno → `409 SIN_TURNO`)

**Pagos:**
- `GET /turno/pagos?estado=reportado` → `PagoMovil[]`
- `PUT /pagos/:id` `{ estado: "confirmado" | "rechazado", motivo? }` → `PagoMovil`

**Recolector** (opcional en cada unidad; un recolector por unidad y una unidad por recolector):
- Tiene **su unidad fija**, asignada por el admin de la línea, igual que el chofer. Sin unidad → `409 SIN_UNIDAD`.
- `GET /turno` → `{ turno: Turno | null, unidad: Unidad, permisos: null }`: ve el turno de su unidad (tramo, sentido y estado) para saber dónde va.
- **Pagos: pendiente.** Si el recolector valida, ve o no participa en los pagos móviles de su unidad se decide con el pago móvil (§10). Mientras tanto, los endpoints de pagos son solo del chofer.
- **No maneja el turno:** `POST`/`PUT`/`DELETE /turno`, `POST /ubicaciones` y las paradas son solo del chofer → `403 ROL_INVALIDO`. La ubicación la manda el teléfono del chofer.
- Una unidad sin recolector funciona igual.

**Paradas provisionales** (cualquier chofer en turno, **sin permiso**, en los tramos de la línea de su unidad, para imprevistos como un accidente o un desvío):
- `POST /lineas/:l/tramos/:t/paradas/provisionales` `{ sentido, nombre, lat, lng, despuesDeParadaId?, motivo, horas }` → `201 Parada`. Si no se manda `despuesDeParadaId`, el backend ubica la parada solo, según dónde cae el punto sobre el trazo de ese sentido (el chofer no tiene que elegirlo). `horas` de 1 a 12; por defecto, hasta el fin del día. Se vence sola.
- `PUT /paradas/:id/suspension` `{ motivo, horas }` → `Parada` ("hoy no paro aquí" en una fija) · `DELETE /paradas/:id/suspension` → `204`
- `DELETE /paradas/:id` → `204` (solo provisionales; la quita quien la creó, el admin de la línea o la central)

**Recorrido y paradas fijas** (con permiso `editarParadas`): el mismo endpoint que el admin, `PUT /admin/lineas/:l/tramos/:t/recorridos` (§8.6), limitado a la línea de su unidad. Sin permiso → `403 SIN_PERMISO`.

```ts
interface Turno {
  id: string;
  unidad: Unidad;
  tramoCodigo: number;
  sentido: Sentido;
  estado: "en_parada" | "en_ruta";
  salidaEstimadaEn: string | null;
  iniciadoEn: string;
}
```

### 8.6 Administrador de línea (panel)
Solo sobre las líneas que administra; otra línea → `403 ROL_INVALIDO`.
- **Líneas:** `GET /admin/lineas` · `PUT /admin/lineas/:codigo` `{ nombre?, tipo?, color? }`
- **Tramos:** `POST /admin/lineas/:codigo/tramos` `{ codigo, nombre, km }` · `PUT /admin/lineas/:codigo/tramos/:tramoCodigo` `{ nombre?, km?, tarifaManual?: number | null, color? }` · `DELETE …` (un tramo con pagos se archiva, no se borra). Un tramo suburbano fuera de la escala del tabulador → `422 TRAMO_INVALIDO`.
- **Recorridos:** `PUT /admin/lineas/:codigo/tramos/:tramoCodigo/recorridos` `{ vueltaIgualIda, ida: { desde, hasta, trazo, paradas: { id?, nombre, lat, lng }[] }, vuelta? }` → `Tramo`
- **Precios:** `GET /admin/lineas/:codigo/precios` → por tramo: precio por gaceta, tarifa manual, precio aplicado e historial de cambios.
- **Unidades:** `GET /admin/unidades` · `POST /admin/unidades` `{ codigo, placa, lineaCodigo }` · `PUT /admin/unidades/:id` `{ placa?, lineaCodigo? }` (solo entre sus líneas) · `DELETE /admin/unidades/:id`
- **Datos de pago por unidad:** `PUT /admin/unidades/:id/datos-pago` `{ banco, telefono, documento, titular }` → `DatosPago` (§10). `GET /admin/unidades` dice cuáles no tienen datos de pago.
- **Choferes:** `GET /admin/choferes` · `POST /admin/choferes` `{ nombre, correo, telefono?, unidadCodigo, permisos? }` · `PUT /admin/choferes/:id` `{ nombre?, unidadCodigo?, permisos? }` (cambiar la unidad de un chofer solo lo hace el admin) · `DELETE /admin/choferes/:id`
- **Recolectores:** `GET /admin/recolectores` · `POST /admin/recolectores` `{ nombre, correo, telefono?, unidadCodigo }` · `PUT /admin/recolectores/:id` `{ nombre?, unidadCodigo? }` · `DELETE /admin/recolectores/:id`. Sin permisos. Una unidad que ya tiene recolector → `409 CONFLICTO`
- **Paradas provisionales:** también puede crearlas y quitarlas (los mismos endpoints de §8.5).
- **Resumen:** `GET /admin/resumen?desde=` → unidades en ruta, pagos confirmados y montos por tramo y por unidad.

### 8.7 Central (panel)
- `POST /central/lineas` `{ codigo, nombre, tipo, color }` · `GET /central/lineas`
- `POST /central/admins` `{ nombre, correo, lineas }` · `PUT /central/admins/:id`
- `GET /central/tabuladores` · `POST /central/tabuladores` (ya existen: urbano mínimo, escala suburbana, descuentos, recargo y vigencia)
- `GET/POST/DELETE /central/feriados`
- Puede usar todos los endpoints de `/admin/*` sobre cualquier línea.

---

## 9. Ir a una dirección

El pasajero escribe una dirección o pone un pin en el mapa, y la app le muestra **los autobuses que van hacia allá**, o los que pasan más cerca si ninguno llega justo ahí.

### 9.1 Buscar la dirección

El mapa de la app es **Leaflet** con las imágenes (teselas) de **OpenStreetMap**. Leaflet dibuja el mapa, pero no convierte "Hospital Universitario" en coordenadas. Para eso se usa el buscador de OpenStreetMap, **Nominatim**, que es gratis y es la misma fuente del mapa.

`GET /lugares/buscar?q=hospital universitario`:
1. Primero busca entre los nombres de las paradas (sin servicio externo).
2. Luego consulta Nominatim **desde el backend**, limitado a Mérida, y guarda las respuestas en caché. Así la app no llama a Nominatim directamente y se respeta su límite de uso (1 consulta por segundo, sin datos del usuario).
3. Si Nominatim no encuentra una dirección, el pasajero puede poner el pin a mano.

Si más adelante Nominatim se queda corto con las direcciones de Mérida, se cambia de proveedor **solo en el backend**, sin tocar la app.

### 9.2 Resolver el destino

`GET /destino?lat=&lng=&origenLat=&origenLng=`

```ts
interface ResultadoDestino {
  exactos: OpcionDestino[];        // tramos que pasan a menos de 400 m del destino
  cercanos: OpcionDestino[];       // si no hay exactos: los 5 que pasan más cerca, con su distancia
}

interface OpcionDestino {
  linea: { codigo: number; nombre: string; color: string };
  tramo: { codigo: number; nombre: string; precios: Record<Categoria, number> };
  sentido: Sentido;                // el sentido que va hacia el destino
  hacia: string;
  bajarseEn: Parada | null;        // la parada más cercana al destino en ese sentido
  distanciaDestinoM: number;       // de esa parada (o del trazo) al destino, a pie
  unidades: UnidadEnVivo[];        // en ruta en ese sentido y que todavía no pasaron por el destino
}
```

Reglas:
- **"Que vaya en esa dirección":** para cada tramo cerca del destino se mira cada sentido. Una unidad cuenta si va en ese sentido y su posición sobre el trazo está **antes** del destino.
- **Con origen** (la ubicación del pasajero): el tramo además tiene que pasar cerca del origen, y el origen tiene que quedar antes del destino en ese sentido. Sin origen, solo se mira el destino.
- **Orden:** primero los que tienen unidades en camino, luego por distancia al destino.
- Las cuentas (distancia de un punto a un trazo y posición a lo largo de él) viven en `shared/geo.js`, con pruebas.

---

## 10. Pago móvil (**detalle a cerrar con Juan**)

Cada **unidad (buseta)** tiene sus propios datos de pago móvil, que carga el admin de la línea.

1. El pasajero toca la unidad en la que va (desde el tramo o desde el mapa). `GET /unidades/:codigo/pago` le muestra el **monto según su categoría** (calculado con §6) y los **datos de pago móvil de esa buseta**, con un botón para copiarlos.
2. Paga desde la app de su banco y vuelve a reportar: `POST /pagos` `{ unidadCodigo, tramoCodigo, monto, referencia, bancoOrigen }`. El teléfono de origen es el de su perfil.
   **El backend recalcula el monto** con el tramo y la categoría del pasajero (§6). Si el `monto` que manda la app no coincide (por ejemplo, el precio cambió entre que lo vio y lo reportó) → `422 MONTO_INVALIDO`, con el monto correcto en `detalle: { monto }`. Así nadie puede reportar menos de lo que corresponde.
3. El chofer de esa unidad recibe el aviso (`pago:reportado`) en su pantalla de pagos: nombre, categoría, monto, referencia y teléfono. Lo compara con la notificación de su banco y **confirma o rechaza**.
4. El pasajero recibe `pago:confirmado` o `pago:rechazado`.

```ts
interface DatosPago {
  banco: string;                   // "0102 - Banco de Venezuela"
  telefono: string;                // 11 dígitos
  documento: string;               // cédula o RIF: "V-12345678"
  titular: string;
}

interface PagoMovil {
  id: string;
  pasajero: { nombre: string; telefono: string; categoria: Categoria };
  unidadCodigo: number;
  lineaCodigo: number;
  tramoCodigo: number;
  monto: number;
  referencia: string;              // últimos 6 dígitos
  bancoOrigen: string;
  estado: "reportado" | "confirmado" | "rechazado";
  motivoRechazo: string | null;
  creadoEn: string;
  resueltoEn: string | null;
}
```

**Aviso al chofer con la app en segundo plano:** como mínimo, la pantalla Pagos se carga con `GET /turno/pagos` cada vez que se abre, así que ningún pago se pierde aunque el socket no esté conectado. Si además hace falta una notificación push se decide con Juan (abajo). Recomendación para la app: incluir `expo-notifications` en el dev build que ya se está preparando, para no tener que hacer otro build después.

**Pendiente con Juan:**
- Una misma referencia y banco no se pueden reportar dos veces (`409 CONFLICTO`). ¿Basta con eso?
- ¿Qué pasa con un pago que nadie confirma? Propuesta: queda "reportado" y el admin de la línea lo ve en su resumen.
- ¿El aviso al chofer va solo por socket y por la pantalla Pagos, o también por **notificación push**? Si es push, hace falta un proyecto de **Firebase** (su archivo de configuración va dentro del APK) y el backend envía las notificaciones. Configurarlo ahora evita otro dev build después.
- **El recolector y los pagos:** si confirma o rechaza los pagos de su unidad (junto con el chofer o en su lugar), si solo los ve, o si no participa. Si valida junto con el chofer, falta definir qué pasa cuando los dos ven el mismo pago.
- Más adelante: verificación automática contra el banco.

---

## 11. Tiempo real (Socket.IO)

`io(base, { auth: { token } })`. Salas: `usuario:<id>`, `tramo:<linea>-<tramo>`, `linea:<codigo>` (admins) y `central`.

El pasajero se suscribe a los tramos que está mirando con `tramo:escuchar { tramos: ["1-1"] }` / `tramo:dejar`. Máximo 20. Emitir `tramo:escuchar` para un tramo que ya se escucha no hace nada (no duplica eventos). Al reconectar, la app los vuelve a emitir. Al cerrar sesión, la app desconecta el socket.

| Evento | Payload | Quién lo recibe |
|---|---|---|
| `unidad:ubicacion` | `{ unidadCodigo, placa, lineaCodigo, tramoCodigo, sentido, hacia, estado, lat, lng, actualizadoEn }` (trae lo necesario para pintar una unidad nueva sin volver a pedir la lista) | `tramo:<l>-<t>`, `linea:<l>`, `central` |
| `unidad:estado` | `UnidadEnVivo` (al empezar o terminar un turno, o al cambiar de tramo, sentido o estado) | Las mismas salas, y las del tramo anterior si cambió |
| `tramo:actualizado` | `Tramo` (recorrido, paradas, provisionales que se crean o vencen, o precio) | `tramo:<l>-<t>` |
| `tarifa:aviso` | `{ mensaje, vigenteDesde }` (se cargó un tabulador nuevo) | Todos los pasajeros |
| `turno:cerrado` | `{ motivo: "sin_senal" \| "unidad_reasignada" \| "eliminado" }` (el backend cerró el turno, §5.1) | `usuario:<chofer>` |
| `pago:reportado` | `PagoMovil` | `usuario:<chofer de esa unidad>` (el recolector: pendiente, §10) |
| `unidad:estado` (a su recolector) | `UnidadEnVivo` de su unidad, para que vea el turno | `usuario:<recolector de esa unidad>` |
| `pago:confirmado` / `pago:rechazado` | `PagoMovil` | `usuario:<pasajero>` |

---

## 12. Errores

| HTTP | `codigo` | Cuándo |
|---|---|---|
| 400 | `VALIDACION` | Body mal formado |
| 401 | `NO_AUTENTICADO` | JWT faltante o vencido, o token de Google inválido |
| 403 | `ROL_INVALIDO` | Rol o línea equivocados para ese endpoint |
| 403 | `SIN_PERMISO` | El chofer no tiene el permiso que pide la acción (`cerrarJornada`, `editarParadas`) |
| 403 | `SIN_ACCESO` | Entró con Google una cuenta que no está dada de alta para el panel |
| 404 | `NO_ENCONTRADO` | Ruta o recurso que no existe |
| 409 | `CONFLICTO` | Dato repetido (teléfono, placa, referencia de pago, unidad que ya tiene recolector) |
| 409 | `SIN_UNIDAD` | El chofer o el recolector todavía no tiene una unidad asignada |
| 409 | `SIN_TURNO` | El chofer manda ubicación, valida pagos o pone paradas sin turno |
| 422 | `ONBOARDING_INCOMPLETO` | Intenta pagar sin teléfono |
| 422 | `SIN_DATOS_PAGO` | La unidad todavía no tiene datos de pago móvil cargados |
| 422 | `MONTO_INVALIDO` | El monto reportado no coincide con el que calcula el backend (`detalle.monto` trae el correcto) |
| 422 | `TRAMO_INVALIDO` | El tramo no es de esa línea, o un tramo suburbano queda fuera de la escala del tabulador |
| 429 | `DEMASIADOS_INTENTOS` | Límite de peticiones |
| 500 | `ERROR_INTERNO` | Lo demás |

---

## 13. Pantallas

### App: pasajero
1. **Entrar:** un botón grande "Continuar con Google".
2. **Onboarding paso a paso** (§7.2): una pantalla por paso, con el para qué y "Ahora no" en los opcionales.
3. **Inicio = mapa interactivo de tramos:**
   - Arriba, un **selector de tramos**: los guardados primero y luego "Todos los tramos" (agrupados por línea, con su precio).
   - Al elegir un tramo, el **mapa** dibuja su recorrido (ida y vuelta, si son distintas) y sus paradas (las provisionales con otro estilo), y muestra **"3 en ruta"**.
   - **Tu ubicación** siempre visible.
   - Un selector **Mapa / Cajas**. En Cajas, una tarjeta por autobús: número, placa, hacia dónde va, estado ("sale en 10 min", "ya no sale hoy") y "sin señal" si aplica.
   - **Al tocar un autobús** (en una caja o en el mapa), el mapa lo centra y lo pinta con un **color distinto** a los demás.
   - Botón para guardar el tramo (⭐).
4. **¿A dónde vas?:** buscador de direcciones o pin en el mapa → tramos y autobuses que van hacia allá, con dónde bajarse y el precio (§9).
5. **Precios:** lista de líneas y tramos con sus precios según su categoría, y aviso si viene un aumento.
6. **Pagar** (desde un autobús): monto, datos de pago móvil de esa buseta y reportar la referencia. Mis pagos.
7. **Perfil:** teléfono, categoría, ubicación, tramos guardados y cerrar sesión.

### App: chofer
1. **Empezar turno:** su unidad ya aparece (es la que le asignó el admin); solo elige el tramo y el sentido.
2. **En turno:** unidad, tramo y sentido actuales, con botones para **cambiar de tramo**, invertir el sentido, "en la parada (sale en 5 · 10 · 15 min · sin hora)" / "en ruta", **"Fuera de servicio"** y, si tiene el permiso, **"Terminé por hoy"**. Envía la ubicación cada 30 s, también con la pantalla bloqueada.
3. **Paradas:** "Poner parada provisional" (pin en el mapa, motivo, por cuántas horas) y "Hoy no paro aquí" sobre una fija. Con el permiso `editarParadas`, también editar el recorrido y las paradas fijas.
4. **Pagos:** lista de pagos reportados, con confirmar o rechazar.

### App: recolector
1. **Mi unidad:** su unidad y el turno actual (tramo, sentido, en parada o en ruta), solo para ver. Si no hay turno, "La unidad no ha salido".
2. **Pagos:** pendiente (§10).

### Panel web: administrador de línea
1. **Líneas y tramos:** tipo de línea, km de cada tramo, y dibujar el recorrido y las paradas en el mapa, ida y vuelta.
2. **Precios:** por tramo, lo que dice la gaceta, la tarifa manual (si hay) y el historial de cambios.
3. **Unidades:** alta, placa, línea y **datos de pago móvil** de cada una (marca las que no los tienen).
4. **Choferes y recolectores:** alta por correo y **la unidad fija de cada uno**. A los choferes, además, sus **permisos** ("terminé por hoy", editar paradas).
5. **Resumen:** mapa en vivo, unidades en ruta, paradas provisionales activas y pagos del día.

### Panel web: central
Líneas, administradores de línea, tabuladores de la gaceta y feriados.

---

## 14. Base de datos

Las migraciones del v3 son **aditivas**: no borran tablas ni columnas del v2, para que sus pagos se puedan reactivar (§3.1).

- **Se quedan sin uso** (pagos del v2 apagados): `boletos`, `cobros`, `conflictos`, `movimientos`, `billeteras`, `recargas`, `avisos`.
- **Se quedan igual:** `tabuladores`, `feriados`, `ubicaciones_unidad` (solo la última).
- **`usuarios`:** `google_sub UNIQUE NULL`, `correo UNIQUE NULL`, `foto_url`, `telefono UNIQUE NULL` (deja de ser obligatorio), `clave_hash NULL`, `rol`: se agregan `chofer` y `admin_linea`; `recolector` se queda y los recolectores que existen siguen siendo recolectores (§3.1), `categoria`, `categoria_confirmada BOOLEAN DEFAULT false`, `ubicacion_lat`/`ubicacion_lng`, `permisos JSONB DEFAULT '{}'`, `onboarding_omitidos TEXT[]`. `categoria_verificada` y `bloqueado` se quedan (los usa el v2).
- **`usuarios_lineas`** `(usuario_id, linea_id)`: qué líneas administra cada admin de línea.
- **`unidades.chofer_id`** `UUID UNIQUE NULL`: el chofer fijo de cada unidad (un chofer, una unidad).
- **`lineas`:** + `color`.
- **`tramos`:** se quedan `km` y `tarifa_manual`; + `color`, `vuelta_igual_ida`, `ida_desde`, `ida_hasta`, `trazo_vuelta`, `archivado_en`; el `trazo` actual se queda como el de ida.
- **`paradas`** `(id, tramo_id, sentido, orden NUMERIC, nombre, lat, lng, tipo, motivo, hasta, suspendida_motivo, suspendida_hasta, creada_por, creado_en)`, migrando el JSON de `tramos.paradas`.
- **`tramos_historial`** `(tramo_id, km, tarifa_manual, cambiado_por, cambiado_en)`.
- **`lineas_historial`** `(linea_id, tipo, cambiado_por, cambiado_en)`: el cambio de tipo de línea también cambia el precio, y queda registrado igual que el de km.
- **`unidades`:** `recolector_id` (ya `UNIQUE`) se queda **y se usa en el v3**: es el recolector fijo de la unidad, opcional. `chofer_id` empieza vacío: el admin asigna los choferes. + `fin_jornada_hasta`, `ultimo_tramo_id`.
- **`turnos`** `(id, unidad_id, chofer_id, tramo_id, sentido, estado, salida_estimada_en, iniciado_en, ultima_actividad_en, terminado_en, motivo_fin)`, con un índice único parcial que impide dos turnos abiertos en la misma unidad.
- **`tramos_guardados`** `(usuario_id, tramo_id, orden)`.
- **`datos_pago_unidad`** `(unidad_id PK, banco, telefono, documento, titular, actualizado_por, actualizado_en)`.
- **`pagos_movil`**, con `UNIQUE (banco_origen, referencia)`.
- **`cache_geocodificacion`** `(consulta, resultados, creado_en)`.

---

## 15. Orden sugerido (backend)

1. Migraciones aditivas del v3 y semilla v3. Apagar los pagos del v2 con `PAGOS_V2=false` (§3.1): sus rutas no se montan, pero el código, las pruebas y las tablas se quedan.
2. `POST /auth/google`, `/me`, onboarding.
3. Líneas, tramos, recorridos, paradas y precios por gaceta (`/lineas` y `/admin/*`).
4. Turnos del chofer (y la vista del recolector), permisos, ubicaciones, `en-vivo`, `/mapa/unidades` y el socket por tramo.
5. Paradas provisionales y suspensiones, con el job que las vence (el mismo que cierra turnos sin señal y limpia "terminé por hoy").
6. Tramos guardados e `/inicio`.
7. `shared/geo.js`, `/destino` y `/lugares/buscar`.
8. Pago móvil.
9. Mocks en `/mocks` para cada endpoint, desde el paso 2, para que la app y el panel avancen en paralelo.

**Formato de `/mocks`:** un archivo por respuesta, con el método y la ruta en el nombre, más una variante por cada error. Ejemplos: `GET_turno.json`, `GET_turno.409_SIN_UNIDAD.json`, `GET_lineas_1_tramos_1_en-vivo.json`. Los eventos del socket van en `mocks/socket/` (`unidad-ubicacion.json`). Los mensajes de error se escriben como los leería el usuario. Los mocks del v2 pasan a `mocks/v2/`. La app puede importar estos JSON directamente, para que haya una sola versión.

**Transición:** el v3 del backend se desarrolla en su propia rama y **`main` (y el servidor desplegado) siguen en v2** hasta que la app también esté en v3. Mientras tanto la app trabaja con mocks (sus etapas 1 a 6 no necesitan la API real). No hace falta un segundo servidor.

**Para después:** tiempo estimado de llegada, historial de recorridos, verificación del teléfono por SMS y verificación automática de pagos con el banco.

---

## 16. Decisiones

- ✅ **2026-12-15.** El onboarding queda completo al resolver u omitir todos los pasos y permite ir a Inicio con pasos pendientes. Confirmar General deja el paso listo; «Ahora no» lo omite conservando la tarifa vigente (§7.2). El ingreso con Google al panel se limita a `admin_linea` y `central` (§7.1).

- ✅ El pago del v3 es pago móvil directo al autobús, y el chofer lo valida.
- ✅ Los pagos del v2 (boletos, saldo, recargas, NFC/HCE/QR, sincronización de cobros) **no se borran: se desactivan y quedan ocultos** en el backend y en la app (§3.1), para poder reactivarlos.
- ✅ Los datos de pago móvil van **por unidad** (cada buseta tiene los suyos).
- ✅ Los precios salen del **tabulador de la gaceta**, por tipo de línea y km, como en el v2. El admin de la línea ajusta los km y puede poner una tarifa manual.
- ✅ Se entra con Google. El onboarding es guiado, paso a paso, y explica para qué sirve cada dato.
- ✅ Se entra solo con el correo de Google. El teléfono **no es obligatorio en el onboarding**: se pide antes del primer pago móvil (para reconocer los pagos) y por ahora se guarda **sin verificar** (cambio 2026-12-07).
- ✅ Las caras: pasajero, chofer y recolector (app) y administrador de línea (panel). La central da de alta líneas y admins y carga la gaceta.
- ✅ Cada chofer tiene **una unidad fija**, asignada por el admin de la línea. Al empezar el turno elige el tramo y el sentido, puede cambiar de tramo si hay un imprevisto, y termina con "Fuera de servicio".
- ✅ El admin de la línea da permisos a cada chofer: **"terminé por hoy"** y **editar paradas fijas**. Las **paradas provisionales** las pone cualquier chofer en turno, sin permiso, y se vencen solas.
- ✅ Inicio = selector de tramos + mapa con el recorrido, cuántos en ruta, vista en cajas, el autobús elegido resaltado y tu ubicación.
- ✅ "¿A dónde vas?": dirección o pin → autobuses que van hacia allá, o los más cercanos.
- ✅ Mapa: Leaflet con el mapa de **OpenStreetMap** (lo que ya usa la app). Búsqueda de direcciones: Nominatim (OpenStreetMap), consultado desde el backend con caché.
- ✅ Teselas de OpenStreetMap para el desarrollo y las pruebas.
- ⏳ Teselas para producción. Se sigue con el mapa de OpenStreetMap; lo que cambia es **desde dónde se sirve**, porque los servidores de la fundación (`tile.openstreetmap.org`) no admiten una app con tráfico real. **Recomendación:** para el piloto, servir nosotros el mapa de Mérida (por ejemplo, un archivo de Protomaps en nuestro servidor o un CDN: gratis y sin límites de terceros), o el plan gratuito de MapTiler si no se quiere mantener nada. Con Leaflet es cambiar una línea (la URL de las teselas). Decisión del equipo antes del piloto; no afecta al backend.
- ⏳ Acceso de respaldo con teléfono y clave para choferes (§7.1).
- ⏳ Detalles del pago móvil con Juan (§10).
- ✅ El **recolector se queda en el v3** (2026-12-07): es opcional en cada unidad, tiene unidad fija asignada por el admin (`unidades.recolector_id`) y ve el turno de su unidad. El turno (tramo, sentido, estado, ubicación y paradas) lo maneja solo el chofer. Los recolectores de hoy siguen siendo recolectores; solo se apagan sus rutas del v2 (§1, §3.1, §8.5, §14).
- ⏳ Qué hace el recolector con los pagos móviles: se define con el pago móvil (§10).
- ✅ Cierre por inactividad medido con `turnos.ultima_actividad_en` (inicio, cambios y ubicaciones) (§5.1) (2026-12-07).
- ✅ El cambio de tipo de línea queda en `lineas_historial`, igual que el de km en `tramos_historial` (§14) (2026-12-07).
- ✅ "Ajustar el tramo" = el chofer cambia el tramo que hace ante un imprevisto (accidente, cierre).
- ⏳ "Magic" en el onboarding: se interpretó como un asistente paso a paso. Se confirma en el desarrollo.
