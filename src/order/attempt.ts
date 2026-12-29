// Un intento de pedido = una Idempotency-Key, guardada ANTES del POST. Si no se puede guardar, no se envía.
// - Tienda normal (hz:16b4e757:D4): hay UN carrito por negocio y navegador, con la llave de su pedido (Stripe: «deriva la llave de un objeto del
//   usuario, como el carrito»), y el intento va junto a él, en localStorage: lo ven las demás pestañas y sobrevive a que el celular cierre ésta. Si la
//   respuesta se pierde no se vuelve a mandar: se pregunta al SERVIDOR cómo terminó (`checkout.ts`, `desenlace`).
// - Para la salida de una clase (hz:a5bfc2b4:D1): en sessionStorage, y mientras no haya respuesta DEFINITIVA se reintenta ese cuerpo con esa llave.
import type { CreateOrderBody } from './types'
import { loadSession } from './session'
import { loadCart, revisarRenglones, storageKey as carritoKey, type Cart } from './cart'
import { clienteDelToken, llaveCompraConTarjeta, llaveIntentoDePedido, paginaDe, salidaDe, sesionParaMandar } from '../lib/sesionDeCliente'

/**
 * El de una salida. W3-r3: un reintento es REENVIAR LA MISMA PETICIÓN (la regla de Stripe y Square). Con la llave y el cuerpo se guarda, ANTES de mandar,
 * la autorización exacta con que sale: `token` (`null` = sin sesión). Todo reintento manda eso, nunca la sesión de ahora: la huella del
 * SERVIDOR (llave, cuerpo y la clienta que resuelve ESE token) es la misma por construcción. Se borra con el intento al resolverse.
 * `requiereEntrar`: ese token recibió 401 (vencido o revocado); sólo entrar otra vez lo reemplaza. Un intento de antes de este cambio
 * no trae `token` (`undefined`): sale con la sesión de ahora, como entonces.
 * `porSesion` (pulido W5): sólo para el aviso; quedó pendiente porque se cerró la sesión y ya entró otra vez. No cambia lo que se manda.
 */
export interface PendingAttempt {
  key: string; body: CreateOrderBody; startedAt: number; token?: string | null; requiereEntrar?: boolean; porSesion?: boolean
}

const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/
/** Por negocio o, para la salida de una clase, por `ambitoDeSalida` (hz:a5bfc2b4:D1): el de una nunca trae el de la tienda ni el de otra. */
const storageKey = llaveIntentoDePedido

/**
 * D661 ronda 2 #1 (Ruling 54, enmendada en la ronda 3): las compras con tarjeta en curso de un negocio se comparten entre las pestañas
 * del navegador (localStorage). Pedir otra vez reusa la llave de una SÓLO si manda exactamente el mismo cuerpo (carrito, medio, nombre,
 * teléfono, correo, nota y premios) con la misma sesión (o ninguna en las dos): recibe el mismo borrador y la misma página de pago, nunca
 * un segundo cobro; otra clienta en el mismo navegador, o un dato corregido, es otra compra. La sesión se compara por su identidad
 * (`identidadDe`: ficha, versión y contactos probados), no por su token, que el SERVIDOR renueva (ronda 4, Minor C).
 * Pasada por familias (Ruling 82): UN registro por compra. Se anota cuando el SERVIDOR contesta su borrador sin pagar (hz:16b4e757:D4: hasta
 * entonces lo cuida el intento, que también es de todas las pestañas) y vive mientras se puede pagar: se suelta con una respuesta que ya
 * sabe si se pagó, cuando el seguimiento ve el pago resuelto, al «Cerrar sesión» (`soltarLaPagina`, todas), o a los 35 min
 * de la última vez que se supo de ella (lo que el SERVIDOR deja su página: 30 + 5); vencida, se borra al leerla.
 */
interface CompraConTarjeta { key: string; huella: string; hasta: number; trackingToken?: string }
const compraKey = llaveCompraConTarjeta
const COMPRA_MS = 35 * 60_000
// ponytail: tope fijo de 5 compras vivas por negocio y navegador, ordenadas por su última actividad; con más en 35 min, la más vieja deja
// de compartirse (su copia exacta haría otro borrador). Subirlo si alguien de verdad lleva más compras distintas a la vez.
const COMPRAS_MAX = 5
/**
 * La misma compra es el mismo texto: sin `channel` (si abrió por el QR o por la liga; sólo es para medir, y al volver del banco cambia: Codex v3 r11 #2)
 * y con sus campos en un solo orden («Confirmar» el precio nuevo los arma en otro: r12 #2).
 */
const normal = (huella: string) => JSON.stringify(JSON.parse(huella), (k, v) =>
  k === 'channel' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)
const huellaDe = (body: CreateOrderBody, identidad: string | null) => normal(JSON.stringify([identidad, body]))
export const sonLaMisma = (a: CreateOrderBody, b: CreateOrderBody): boolean => huellaDe(a, null) === huellaDe(b, null)

function comprasEnCurso(slug: string): CompraConTarjeta[] {
  try {
    const crudo = JSON.parse(localStorage.getItem(compraKey(slug)) ?? '[]')
    // `attempt.key`: como la anotaba la versión anterior de la tienda.
    const todas: any[] = (Array.isArray(crudo) ? crudo : []).map(c => (c?.attempt ? { ...c, key: c.attempt.key, attempt: undefined } : c))
    const vivas = (todas.filter(c => typeof c?.huella === 'string' && typeof c.hasta === 'number' && Date.now() < c.hasta
      && typeof c.key === 'string' && KEY_RE.test(c.key)) as CompraConTarjeta[])
      .map(c => ({ ...c, huella: normal(c.huella) })) // la versión publicada la anotaba tal cual
    // Vencidas (o dañadas): sus datos y su sesión no se quedan en el navegador (ronda 3, Minor 2).
    if (vivas.length !== todas.length || !Array.isArray(crudo)) guardarCompras(slug, vivas)
    return vivas
  } catch {
    return []
  }
}
/** De la actividad más vieja a la más nueva: al pasar del tope sale la primera. */
function guardarCompras(slug: string, compras: CompraConTarjeta[]): void {
  try {
    if (compras.length) localStorage.setItem(compraKey(slug), JSON.stringify(compras.slice(-COMPRAS_MAX)))
    else localStorage.removeItem(compraKey(slug))
  } catch {
    /* sin almacenamiento compartido: cada pestaña la suya, como antes */
  }
}
/** El seguimiento de `trackingToken` vio su pago resuelto (pagado o no completado): otra compra igual ya es nueva; las demás siguen. */
export function soltarCompraConTarjeta(slug: string, trackingToken: string): void {
  const compras = comprasEnCurso(slug)
  const quedan = compras.filter(c => c.trackingToken !== trackingToken)
  if (quedan.length !== compras.length) guardarCompras(slug, quedan)
}

/** 32 bytes de `crypto.getRandomValues` en base64url sin relleno (43 caracteres). Sin `randomUUID`: falta fuera de HTTPS. */
export function newAttemptKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** ---------- Tienda normal: el carrito y su llave ---------- */

/**
 * `llave`: con la que sale su pedido. Cambia, una sola vez y para todas las pestañas, en cuanto se sabe cómo terminó lo que se mandó con ella
 * (`cambiarLlave`) o si el carrito ya es de otra persona (`paraPedir`): así una llave lleva siempre un solo contenido. `salio`: la marca de
 * «Cerrar sesión» de cuando se le puso. `cliente`: la última cuenta con que se pidió; si su sesión se vence a media compra, sigue siendo de ella.
 */
interface Guardado { lineas: Cart; llave?: string; salio?: string | null; cliente?: string | null; cambio: number }
/** Lo que dura desde su último cambio. Se mira al abrir la tienda: a quien la tiene abierta no se le quita. */
const CARRITO_MS = 24 * 60 * 60_000
/** Con el almacenamiento bloqueado o lleno, el de esta pestaña. */
const enMemoria = new Map<string, Guardado>()

function leerGuardado(slug: string): Guardado | null {
  const m = enMemoria.get(slug)
  if (m) return m
  try {
    const g = JSON.parse(localStorage.getItem(carritoKey(slug)) ?? 'null')
    return Array.isArray(g?.lineas) && typeof g.cambio === 'number' ? { ...g, llave: KEY_RE.test(g.llave) ? g.llave : undefined } : null
  } catch {
    return null
  }
}
function guardar(slug: string, g: Guardado): void {
  enMemoria.delete(slug)
  try {
    if (g.lineas.length) localStorage.setItem(carritoKey(slug), JSON.stringify(g))
    else localStorage.removeItem(carritoKey(slug))
  } catch {
    enMemoria.set(slug, g)
  }
}
const otraLlave = (slug: string) => {
  try {
    return { llave: newAttemptKey(), salio: salidaDe(slug) }
  } catch {
    return { llave: undefined } // sin `crypto` no se pide: `abrirIntento` lo dice
  }
}
/** Los renglones, tal como están guardados (`texto`, para saber si cambiaron) y ya revisados. */
export function leerCarrito(slug: string): { texto: string; lineas: Cart } {
  const lineas = leerGuardado(slug)?.lineas ?? []
  return { texto: JSON.stringify(lineas), lineas: revisarRenglones(lineas) }
}
export function guardarCarrito(slug: string, lineas: Cart): void {
  const g = leerGuardado(slug)
  guardar(slug, { ...(g?.llave ? g : otraLlave(slug)), lineas, cambio: Date.now() })
}
/**
 * El carrito con que abre la tienda. La versión anterior guardaba uno por pestaña: el de la primera que recarga pasa a ser el de todas, con la llave de
 * su pedido sin respuesta si lo hay (si sí se hizo, ese carrito ya es ese pedido); el de las demás se va.
 */
export function abrirCarrito(slug: string): Cart {
  const g = leerGuardado(slug)
  const deAntes = loadCart(slug)
  try {
    sessionStorage.removeItem(carritoKey(slug))
  } catch {
    /* sin almacenamiento no había */
  }
  if (g && Date.now() - g.cambio < CARRITO_MS) return revisarRenglones(g.lineas)
  const llave = deAntes.length ? leerIntentos('sessionStorage', slug)[0]?.key : undefined
  if (g || deAntes.length) guardar(slug, { lineas: deAntes, ...(llave ? { llave, salio: salidaDe(slug) } : otraLlave(slug)), cambio: Date.now() })
  return deAntes
}
export const llaveDelCarrito = (slug: string): string | undefined => leerGuardado(slug)?.llave
/** Ya se sabe cómo terminó lo que se mandó con esa llave: lo que quede en el carrito es otra compra. Si otra pestaña ya la cambió, nada. */
export function cambiarLlave(slug: string, llave: string | undefined, por?: string): void {
  const g = leerGuardado(slug)
  if (g?.llave && g.llave === llave) guardar(slug, { ...g, ...(por ? { llave: por } : otraLlave(slug)) })
}
/**
 * El carrito, listo para mandarse: con otra llave si alguien cerró sesión desde que se le puso, o si con ella espera respuesta el pedido de otra
 * persona. `cliente`: la cuenta con que sale, si hay.
 */
function paraPedir(slug: string, cliente: string | null): Guardado {
  const g: Partial<Guardado> = leerGuardado(slug) ?? {}
  const nadieSalio = g.salio === salidaDe(slug)
  // También los que ya vencieron: en una pestaña abierta desde ayer, su llave se olvida con ellos.
  const sirve = g.llave && nadieSalio && !(['localStorage', 'sessionStorage'] as const).some(a => leerIntentos(a, slug, true).some(i => i.key === g.llave))
  const listo = { lineas: [], ...g, ...(sirve ? {} : otraLlave(slug)), cliente: cliente ?? (nadieSalio ? g.cliente : null), cambio: Date.now() }
  guardar(slug, listo)
  return listo
}

/** ---------- Tienda normal: de quién es cada pedido ---------- */

/** Con qué llave se hizo cada pedido y de quién es: una sola cuenta para todas las pestañas (Codex v3 r7). Sin sus datos. */
interface Hecho { pedido: string; llave: string; cliente?: string | null; salio?: string | null }
const hechosKey = (slug: string) => `avq_order_hechos:${slug}`
// ponytail: los últimos 50 por negocio y navegador; de uno más viejo ya no sale «Continuar al pago» (su página dura 35 min).
const HECHOS_MAX = 50

function hechos(slug: string): Hecho[] {
  try {
    const todos = JSON.parse(localStorage.getItem(hechosKey(slug)) ?? '[]')
    return (Array.isArray(todos) ? todos : []).filter(h => typeof h?.pedido === 'string' && KEY_RE.test(h.llave))
  } catch {
    return []
  }
}
/** Es de quien lo mandó: si ya estaba, no cambia de dueña. `i` ya se comprobó suyo; el de la versión anterior no traía la marca de «Cerrar sesión». */
export function anotarPedido(slug: string, i: IntentoDeLaTienda, pedido: string): void {
  const otros = hechos(slug)
  if (otros.some(h => h.llave === i.key)) return
  try {
    const { cliente, salio = salidaDe(slug) } = i
    localStorage.setItem(hechosKey(slug), JSON.stringify([...otros, { pedido, llave: i.key, cliente, salio }].slice(-HECHOS_MAX)))
  } catch {
    /* sin almacenamiento no sale «Continuar al pago» */
  }
}
/** ¿Sólo lo mandó este toque? Nadie había pedido con esa llave, y el guardado sigue siendo éste. Se mira antes de `anotarPedido`. */
export const soloEsteToque = (slug: string, i: IntentoDeLaTienda): boolean =>
  !i.retoma && !hechos(slug).some(h => h.llave === i.key) && intentosSinResolver(slug).some(x => x.key === i.key && x.startedAt === i.startedAt)
/** La llave de ese pedido, si es de quien está ahora en la tienda. */
export const llaveDelPedido = (slug: string, pedido: string): string | undefined =>
  hechos(slug).find(h => h.pedido === pedido && esSuyo(slug, { key: h.llave, startedAt: 0, cliente: h.cliente, salio: h.salio }))?.llave

/** Lo que mandó ESTA pestaña y todavía no le enseña. */
const envioKey = (slug: string) => `avq_order_envio:${slug}`
/** …si sí se hizo y ya lo averiguó otra (Codex v3 r6): al recargar, la que lo mandó también lo ve. */
export function miEnvio(slug: string): IntentoDeLaTienda | undefined {
  try {
    const i = JSON.parse(sessionStorage.getItem(envioKey(slug)) ?? 'null')
    return i && hechos(slug).some(h => h.llave === i.key) && esSuyo(slug, i) ? i : undefined
  } catch {
    return undefined
  }
}
/** ¿Lo mandó esta pestaña? */
export function loMandoAqui(slug: string, i: IntentoDeLaTienda): boolean {
  try {
    return JSON.parse(sessionStorage.getItem(envioKey(slug)) ?? 'null')?.key === i.key || leerIntentos('sessionStorage', slug).some(x => x.key === i.key)
  } catch {
    return false
  }
}
export function olvidarEnvio(slug: string): void {
  try {
    sessionStorage.removeItem(envioKey(slug))
  } catch {
    /* sin almacenamiento no se anotó */
  }
}

/** ---------- Tienda normal: el intento ---------- */

/**
 * De quién es, para no enseñárselo a otra: la ficha y la identidad de la sesión con que salió (`null`, sin sesión) y la marca de «Cerrar
 * sesión» de ese momento. Nunca su token. `body` e `identidad` faltan tras su «Cerrar sesión» (`soltarLaPagina`): la llave se queda, sus datos no.
 * `retoma`: es la compra con tarjeta que ya esperaba su pago. `vale`: hasta cuándo se le guarda, si es «al llegar» (hasta 48 h).
 */
export interface IntentoDeLaTienda {
  key: string; body?: CreateOrderBody; startedAt: number; cliente?: string | null; identidad?: string | null; salio?: string | null; retoma?: true; vale?: number
}
/** El de quien se fue espera a que vuelva, a lo más esto (o lo que valga). */
const INTENTO_MS = 24 * 60 * 60_000
export const vencio = (i: IntentoDeLaTienda): boolean => Date.now() > Math.max(i.startedAt + INTENTO_MS, i.vale ?? 0)

/** Los de un almacén. La versión anterior de la tienda guardaba uno solo, en sessionStorage y con su token. */
function leerIntentos(almacen: 'localStorage' | 'sessionStorage', slug: string, conVencidos = false): IntentoDeLaTienda[] {
  try {
    const crudo = JSON.parse(window[almacen].getItem(storageKey(slug)) ?? '[]')
    return (Array.isArray(crudo) ? crudo : [crudo])
      .filter(a => typeof a?.key === 'string' && KEY_RE.test(a.key) && (conVencidos || !vencio(a)))
      .map(({ token, ...a }) => ({
        ...a, cliente: a.cliente ?? (typeof token === 'string' ? clienteDelToken(token) : null),
        // La versión anterior no anotaba la marca de «Cerrar sesión»: si alguien salió después de mandarlo, no es de quien sigue (Codex v3 r8).
        ...(a.salio === undefined && parseInt(salidaDe(slug) ?? '', 10) > a.startedAt ? { salio: null } : {}),
      }))
  } catch {
    return [] // dañado o sin almacenamiento: no hay intento que leer ahí
  }
}
function guardarIntentos(almacen: 'localStorage' | 'sessionStorage', slug: string, intentos: IntentoDeLaTienda[]): void {
  if (intentos.length) window[almacen].setItem(storageKey(slug), JSON.stringify(intentos))
  else window[almacen].removeItem(storageKey(slug))
}
/** Los que no se sabe cómo terminaron, de este navegador: de la pestaña y de la persona que sean. */
export const intentosSinResolver = (slug: string): IntentoDeLaTienda[] => [...leerIntentos('localStorage', slug), ...leerIntentos('sessionStorage', slug)]
/** El de quien está ahora en la tienda. */
export const miIntento = (slug: string): IntentoDeLaTienda | undefined => intentosSinResolver(slug).find(i => esSuyo(slug, i))

/** Guarda el intento y lo devuelve; `null` si no se pudo (y entonces NO se envía). Quien llama ya resolvió el suyo de antes. */
export function abrirIntento(slug: string, body: CreateOrderBody): IntentoDeLaTienda | null {
  const p = paginaDe(slug, 'pedidos')
  const identidad = p?.identidad ?? null
  const huella = huellaDe(body, identidad)
  // Armó otra vez a mano una compra con tarjeta que espera su pago: la retoma.
  const compra = seComparte(body) ? comprasEnCurso(slug).find(c => c.huella === huella) : undefined
  try {
    const { llave, cliente = null } = paraPedir(slug, p && clienteDelToken(p.token))
    let key = llave
    if (compra) {
      cambiarLlave(slug, key, compra.key)
      key = compra.key
    }
    if (!key) return null // sin `crypto` no hay llave, y sin llave no se envía
    const suyo = { key, startedAt: Date.now(), cliente, salio: salidaDe(slug) }
    const intento: IntentoDeLaTienda = {
      ...suyo, body, identidad, ...(compra ? { retoma: true as const } : {}), ...(body.valeHastaVisto ? { vale: Date.parse(body.valeHastaVisto) } : {}),
    }
    guardarIntentos('localStorage', slug, [...leerIntentos('localStorage', slug).filter(i => i.key !== key), intento])
    sessionStorage.setItem(envioKey(slug), JSON.stringify(suyo))
    return intento
  } catch {
    return null
  }
}

/**
 * ¿Es de quien está ahora en la tienda? Con sesión, si es la misma ficha (o la misma identidad). Lo que salió sin sesión, o si ahora no la
 * hay (se venció), mientras nadie haya tocado «Cerrar sesión» desde entonces. El de otra espera a que ella vuelva.
 */
export function esSuyo(slug: string, i: IntentoDeLaTienda): boolean {
  const nadieSalio = i.salio === undefined || i.salio === salidaDe(slug)
  // Alguien salió desde entonces, quizá en otra pestaña: la sesión de ésta cuenta sólo si sigue siendo la guardada.
  const p = nadieSalio ? paginaDe(slug, 'pedidos') : sesionParaMandar(slug, 'pedidos', () => loadSession(slug))
  const ficha = p && clienteDelToken(p.token)
  if (ficha && i.cliente) return ficha === i.cliente
  if (p && i.identidad) return p.identidad === i.identidad
  return nadieSalio
}

/** Lo saca de los pendientes; sólo ÉSE. `false`: otra pestaña ya lo había sacado. */
function quitarIntento(slug: string, i: IntentoDeLaTienda): boolean {
  let estaba = false
  for (const almacen of ['localStorage', 'sessionStorage'] as const) {
    const todos = leerIntentos(almacen, slug)
    const otros = todos.filter(x => x.key !== i.key)
    if (otros.length === todos.length) continue
    estaba = true
    try {
      guardarIntentos(almacen, slug, otros)
    } catch {
      /* sin almacenamiento no hubo intento */
    }
  }
  return estaba
}

/**
 * Ya se sabe cómo terminó. `borrador`: con tarjeta, el que espera su pago; armar lo mismo otra vez lo retoma (sin él, si estaba anotado se
 * suelta). `false`: otra pestaña ya lo había cerrado y ese pago ya no está pendiente (quizá lo canceló): la respuesta es vieja y no se anota.
 */
export function cerrarIntento(slug: string, i: IntentoDeLaTienda, borrador?: { trackingToken?: string }): boolean {
  const estaba = quitarIntento(slug, i)
  const compras = comprasEnCurso(slug)
  const suya = compras.find(c => c.key === i.key)
  const huella = suya?.huella ?? (estaba && i.body && huellaDe(i.body, i.identidad ?? null))
  const otras = compras.filter(c => c !== suya)
  // Su página sigue abierta (pedir otra vez puede renovarla en el SERVIDOR): los 35 min vuelven a contar (ronda 3, Minor 3) y pasa al final.
  if (borrador && huella) guardarCompras(slug, [...otras, { key: i.key, huella, hasta: Date.now() + COMPRA_MS, ...borrador }])
  else if (suya) guardarCompras(slug, otras)
  return estaba || !!suya
}
/**
 * Terminó sin pedido, y con esa llave ya nunca habrá uno: el siguiente «Pedir» de ese carrito, en la pestaña que sea, sale con otra. `false`: otra
 * pestaña ya lo había cerrado.
 */
export function cerrarSinPedido(slug: string, i: IntentoDeLaTienda): boolean {
  cambiarLlave(slug, i.key)
  return cerrarIntento(slug, i)
}

/** ---------- La salida de una clase ---------- */

/**
 * ¿La misma compra, hecha otra vez, recupera su llave? Con tarjeta. «Al llegar» y con algo cubierto por su paquete
 * (hz:a5bfc2b4:D1) sólo lo anota la versión anterior de la tienda, si quedó abierta en otra pestaña con el suyo sin respuesta. El de la salida de una
 * clase no: el SERVIDOR ya admite uno por reserva, y a la llave de uno cancelado le contesta el cancelado.
 */
export const seComparte = (body: CreateOrderBody): boolean =>
  body.paymentMode === 'CARD_ONLINE' || (!body.salidaCodigo && (body.modalidad === 'AL_LLEGAR' || body.items.some(i => i.conPaquete)))

/**
 * Guarda el intento y lo devuelve; `null` si no se pudo guardar (y entonces NO se envía). Si ya hay uno sin desenlace devuelve
 * ESE (su llave y su cuerpo): nunca hay dos llaves vivas para la misma salida.
 */
export function beginAttempt(ambito: string, body: CreateOrderBody, token: string | null = null): PendingAttempt | null {
  const pending = pendingAttempt(ambito)
  if (pending) return pending
  try {
    const attempt: PendingAttempt = { key: newAttemptKey(), body, startedAt: Date.now(), token }
    sessionStorage.setItem(storageKey(ambito), JSON.stringify(attempt))
    return attempt
  } catch {
    return null
  }
}

export function pendingAttempt(ambito: string): PendingAttempt | null {
  try {
    const a = JSON.parse(sessionStorage.getItem(storageKey(ambito)) ?? 'null')
    return a && typeof a.key === 'string' && KEY_RE.test(a.key) && a.body ? (a as PendingAttempt) : null
  } catch {
    return null
  }
}

/** Cambia la autorización del intento pendiente: `requiereEntrar` tras un 401; o, al entrar otra vez, el token nuevo. */
export function autorizarIntento(ambito: string, cambio: { token?: string; requiereEntrar?: boolean; porSesion?: boolean }): void {
  const a = pendingAttempt(ambito)
  if (!a) return
  try {
    sessionStorage.setItem(storageKey(ambito), JSON.stringify({ ...a, ...cambio }))
  } catch {
    /* sin almacenamiento no hubo intento guardado */
  }
}
/**
 * Al entrar otra vez: si el intento pendiente esperaba una sesión (su token recibió 401), sale con ésta (misma llave y cuerpo).
 * `alEntrarConCuenta` (ronda 5, Ruling 77): si entró OTRA clienta (la ficha de los dos tokens), el intento de la anterior se suelta sin
 * entregárselo: su cuerpo y su llave (y lo que un envío anterior haya creado con ellos) son de la anterior. Con el código de WhatsApp no:
 * prueba el teléfono del propio intento, y soltarlo haría otra llave (un segundo pedido si el primero se creó). Sin poder leer alguna de las
 * dos fichas, como antes.
 */
export function reautorizarIntento(ambito: string, token: string, alEntrarConCuenta = false): void {
  const a = pendingAttempt(ambito)
  if (!a?.requiereEntrar) return
  const suya = a.token ? clienteDelToken(a.token) : null
  const entra = clienteDelToken(token)
  if (!alEntrarConCuenta || !suya || !entra || suya === entra)
    return autorizarIntento(ambito, { token, requiereEntrar: false, porSesion: true })
  try {
    sessionStorage.removeItem(storageKey(ambito))
  } catch {
    /* sin almacenamiento no hubo intento */
  }
}

/** Se va: una respuesta DEFINITIVA del servidor (creado, precio cambiado, carrito inválido…), o «Empezar de nuevo» (Ruling 83). */
export function soltarIntento(ambito: string): void {
  try {
    sessionStorage.removeItem(storageKey(ambito))
  } catch {
    /* sin almacenamiento no hubo intento guardado */
  }
}
