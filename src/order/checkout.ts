// Envío del pedido sin duplicados. Reglas (spec §5.3 y notas de las tareas 5 y 6):
// - Un intento = una llave, guardada antes de mandar.
// - Tienda normal (hz:16b4e757:D4): un pedido se manda UNA vez. Sin una respuesta que lo decida (red, 5xx, o un rechazo sin la marca `final`)
//   no se repite: se pregunta al SERVIDOR cómo terminó (`desenlace`), que si no existe lo cierra para siempre. Existe ⇒ ve su pedido; cerrado
//   ⇒ vuelve a su pantalla, con todo como estaba, y «Pedir» manda lo que ve con otra llave. Mientras no se sabe, ninguna pestaña pide otro.
// - Salida de una clase: mientras no haya respuesta DEFINITIVA (red, 5xx, 408, 429, 401 y un 404 sin `final`) «Reintentar» manda ese mismo
//   cuerpo con esa llave.
// - El teléfono que se verifica es el del cuerpo que se va a mandar.
// - «Nadie» (tienda híbrida): el pedido de caja va sin teléfono y no pasa por el código; con la sesión de la página si la hay (W3: sus
//   beneficios). Un 401 PHONE_VERIFICATION_REQUIRED pide los datos de «Mi equipo».
// - Fase 2: pagar con tarjeta no pide el código; el pago en Stripe es la prueba. Va con la sesión de la página si la hay (W3 c); en
//   «Nadie» la exige (D661, abajo). El modo es el del cuerpo que se manda.
// - D661: en «Nadie» la tarjeta (el cuerpo de tarjeta SIN teléfono) es de la clienta de la sesión: sin sesión se va a entrar, sin mandar
//   nada ni guardar un intento. Si la tarjeta ya no se acepta o está llena, se dice en una línea y se deja lista «Pagar en caja».
// - Para la salida de una clase (hz:a5bfc2b4:D1): el camino de «al llegar» con su reserva y la hora que vio. Su intento, su carrito y la petición
//   en vuelo van por `store.ambito`, no por el negocio: nunca se cruzan con los de la tienda ni con los de otra salida.
import { effect, signal, type Signal } from '@preact/signals'
import { ApiError, createOrder, getTracking, quote, resolveOrder, TIMEOUT_MS, verifyOrderingOtp, type Desenlace } from './api'
import {
  abrirIntento, anotarPedido, autorizarIntento, beginAttempt, cambiarLlave, cerrarIntento, cerrarSinPedido, esSuyo, intentosSinResolver, llaveDelCarrito, llaveDelPedido, loMandoAqui, miEnvio, miIntento,
  olvidarEnvio, pendingAttempt, reautorizarIntento, soloEsteToque, soltarIntento, sonLaMisma, vencio,
  type IntentoDeLaTienda,
} from './attempt'
import { desdeUnica, loadLastOrder, loadSession, recordarSalida, samePhone, saveLastOrder, type OrderingSession } from './session'
import {
  abrirPagina, alCambiarLaPagina, clienteDelToken, entrarAqui, epocaDe, epocaDelNegocio, fijarPagina, paginaDe, salidaDe, sesionParaMandar,
  soltarLaPagina, type ClienteDeSesion, type SesionEmitida,
} from '../lib/sesionDeCliente'
import { camposDeModalidad, camposDeSalida, esAlLlegar, soloTarjeta, tarjetaAlLlegar } from './alLlegar'
import { esPack, setAparte, toQuoteItems } from './cart'
import { expectedTotalFromQuote } from './money'
import { createOrderT } from './i18n'
import { emitOrderCreated } from './events'
import { guardarHoraVista, horaVista, type SalidaDisponible } from './salida'
import type { OrderStore, Screen } from './store'
import {
  isFinalStatus, type OnlineOrderStatus, type BeneficioElegido, type CreateOrderBody, type CreatedCardOrder, type CreatedOrder, type EleccionDeBeneficios, type PaymentMode, type Quote,
  type QuoteIssue, type QuoteItem, type QuotePack, type StoreInfo, type StoreReason, type StoreStatus,
} from './types'

export type SubmitResult =
  /**
   * `recuperado` (hz:16b4e757:D4): existía desde antes (se perdió su respuesta) y lo dijo el SERVIDOR.
   * `items`: lo que llevaba; falta si no se sabe o si este toque pedía otra cosa. `llave`: la de su pedido.
   */
  | { kind: 'created'; order: CreatedOrder | CreatedCardOrder | Existente; items?: QuoteItem[]; recuperado?: true; llave?: string }
  /** hz:16b4e757:D4: ese pedido no llegó y ya nunca va a llegar: su carrito y sus datos siguen ahí, y «Pedir» manda lo que ve. */
  | { kind: 'noLlego' }
  /** hz:16b4e757:D4: otra pestaña cambió el carrito y éste no es el que confirmó: no salió nada, y se le enseña como está. */
  | { kind: 'carritoCambio' }
  | { kind: 'needsOtp' }
  /**
   * El negocio pasó a «Mi equipo» y el pedido salió sin teléfono: el anónimo (401 PHONE_VERIFICATION_REQUIRED) o la tarjeta de «Nadie»
   * (el 400 sin código «Escribe tu teléfono», ronda 1 M4). La pantalla pide WhatsApp; el intento ya se soltó.
   */
  | { kind: 'needsPhone' }
  /** Para una salida, W3-r3: el token con que salió el intento recibió 401: sólo entrar otra vez lo termina (el intento se queda). */
  | { kind: 'needsSesion' }
  /** En la tienda normal, su sesión ya no vale (401): nada se creó. Al carrito, que lo dice con calma y se cotiza sin ella. */
  | { kind: 'sesionCerrada' }
  /**
   * D661: la tarjeta en «Nadie» va con su cuenta: a entrar y de regreso a «Tus datos». Sin sesión no se manda nada; un intento de
   * «Mi equipo» con tarjeta y sin sesión que recibió 401 (el negocio pasó a «Nadie», ronda 1 M4) ya se soltó.
   */
  | { kind: 'entrarParaPagar' }
  /**
   * Paquete en el folio: un paquete sólo se pide con cuenta. Sin sesión (o con la sesión vencida: `PACK_NEEDS_SESSION`) se va a entrar y se
   * regresa al CARRITO, con todo intacto (a diferencia de la tarjeta, que regresa a «Tus datos»). No es un error ni deja un intento.
   */
  | { kind: 'entrarParaPaquete' }
  /**
   * D661: la tarjeta no se puede ahora: en «Nadie», ya no se acepta, hay muchos pagos en línea, el tope de pagos sin terminar o el monto
   * (ronda 1 M5), y se paga en caja; en cualquier modo, CARD_PAYMENT_NOT_ACCEPTED (ronda 2, Ruling 59). Se relee /info y la caja queda
   * elegida si existe. El intento se soltó.
   */
  | { kind: 'tarjetaNoDisponible'; message: string }
  /**
   * `body` = el cuerpo enviado con el total nuevo (sin lo que ya no está): se manda (con OTRA llave) sólo si la persona confirma.
   * `motivo` (W3): `SIN_SESION` = la sesión se cerró (va sin beneficios); `PAQUETE` = su paquete cubre menos que al pedir (hz:a5bfc2b4:D1); un
   * beneficio = ése ya no está (p. ej. el premio se usó). `descartados`: los que ya no están, también con `PAQUETE`.
   * `paquetes` (paquete en el folio): lo que cambió es un paquete (`PACK_CHANGED`); los que cambiaron, como quedaron.
   * hz:a5bfc2b4:D1: `body` null = con el total nuevo no se puede mandar igual (`paraConfirmar`): sin «Confirmar», «Pedir» lo arma con lo que se ve.
   */
  | { kind: 'priceChanged'; quote: Quote; body: CreateOrderBody | null; motivo?: Motivo; descartados?: BeneficioElegido[]; paquetes?: QuotePack[] }
  /** `quote`: la cotización nueva de un `PRICE_CHANGED` / `PACK_CHANGED` que ya no se puede pedir así (`ok: false`). */
  | { kind: 'cartInvalid'; issues: QuoteIssue[]; quote?: Quote }
  | { kind: 'storeUnavailable'; status: StoreStatus; reason: StoreReason }
  | { kind: 'error'; message: string; retryable: boolean }
  /**
   * Pedir sin caja prendida: 409 `MODALIDAD_CAMBIO` (definitivo, el intento se borra). La tienda relee `/info` completo antes de dejar
   * confirmar otra vez (`store.releerTrasCambio`); el siguiente toque es un intento nuevo con lo que ya se ve.
   */
  | { kind: 'modalidadCambio' }
  /**
   * hz:a5bfc2b4:D1: un `SALIDA_*` definitivo (el intento se borra). `oferta`: cómo quedó su salida. Si todavía puede (cambió de hora, o pidió más
   * de lo que cabe), se le dice qué hacer y el siguiente toque es otro pedido; si ya no, lo dice la franja. Su carrito nunca se toca.
   */
  | { kind: 'salidaRechazada'; oferta: SalidaDisponible; cambioDeHora: boolean }
  /** …y la reserva no es de esa cuenta (404, no definitivo: el intento se queda): la misma puerta que al abrir (`AJENA`). */
  | { kind: 'salidaAjena' }
  /**
   * Pasada por familias (Ruling 84): la respuesta llegó cuando la sesión que la mandó ya no está en la tienda (salió, entró otra, o la
   * página ya es de otra clienta). Lo que toca al intento se hizo igual; la pantalla no la pinta: ni Stripe, ni el seguimiento guardado,
   * ni la pregunta del precio.
   */
  | { kind: 'ajena' }

type Existente = Extract<Desenlace, { estado: 'EXISTE' }>
type T = ReturnType<typeof createOrderT>

/**
 * Para una salida: ¿el servidor dio un desenlace? Sin red, 5xx (también un 502/504 de proxy con HTML), 408, 429 y 401 no lo dan. Un 404 tampoco,
 * salvo que traiga `final: true`: el 404 del resolver (el slug cambió un rato) llega ANTES de cualquier decisión guardada, y un
 * envío anterior con esa llave todavía puede crear el pedido. Un servidor que aún no manda `final` deja el 404 pendiente (seguro).
 */
export const isDefinitive = (e: ApiError): boolean =>
  !e.network && e.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status) && (e.status !== 404 || e.final)

/** Texto para una falla de la API. El 429 en texto plano llega con message «HTTP 429»: se elige por `code`. */
export function errorText(t: T, e: unknown): string {
  if (!(e instanceof ApiError) || e.network) return t('common.offline')
  if (e.code === 'RATE_LIMIT_EXCEEDED') return t('checkout.rateLimited')
  if (e.status >= 500) return t('checkout.serverError')
  return e.message || t('checkout.failed')
}

/** W3: por qué cambió el precio al pedir. */
export type Motivo = 'SIN_SESION' | 'PAQUETE' | BeneficioElegido

/** Lo elegido sin lo que ya no está (`fuera`); `undefined` si no queda nada. */
function sinLosDe(e: EleccionDeBeneficios | undefined, fuera: BeneficioElegido[]): EleccionDeBeneficios | undefined {
  const b: EleccionDeBeneficios = {
    ...(e?.premioId && !fuera.includes('PREMIO') ? { premioId: e.premioId } : {}),
    ...(e?.puntos && !fuera.includes('PUNTOS') ? { puntos: e.puntos } : {}),
    ...(e?.cupon && !fuera.includes('CUPON') ? { cupon: e.cupon } : {}),
  }
  return Object.keys(b).length ? b : undefined
}

/** W3: lo elegido que la cotización ofreció y no descartó: lo mismo con que se calculó su total (el `expectedTotal`). */
export function beneficiosCotizados(store: OrderStore, q: Quote): EleccionDeBeneficios | undefined {
  const e = checkouts.get(store)?.eleccion.value ?? {} // sin abrir la página: armar el cuerpo no es abrir la tienda
  // Sin nada de beneficios en la cotización, se cotizó sin sesión: no se manda nada (sería `SIN_SESION`).
  if (!q.oferta && !q.aplicados && !q.beneficios) return undefined
  const o = q.oferta
  // codex-w3-r1 #2: sin `oferta` (sin calcular por carga, o la recotización de un PRICE_CHANGED) lo elegido va igual: se calcula al
  // pedir, o ya está en su total. Con `oferta`, sólo lo que se ofreció.
  const ofrecido = !o ? e : {
    ...(e.premioId && o.premio?.id === e.premioId ? { premioId: e.premioId } : {}),
    ...(e.puntos && o.puntos ? { puntos: e.puntos } : {}),
    ...(e.cupon && o.cupon ? { cupon: e.cupon } : {}),
  }
  return sinLosDe(ofrecido, q.descartados ?? [])
}

/**
 * Lo que la clienta está viendo en `q`, la cotización de ESTOS `items` (`lineIndex` es su posición). Paquete en el folio: cada paquete que compra
 * va con su versión. hz:a5bfc2b4:D1: cada producto, con las unidades que cubre su paquete; si ya no cubre nada, sin el campo. Sin nada de eso
 * (o con un SERVIDOR viejo) los renglones no cambian.
 */
const conLoCotizado = (items: QuoteItem[], q: Quote): QuoteItem[] =>
  items.map((i, n) => {
    if (i.creditPackId) return { ...i, packVersion: q.packs?.find(p => p.creditPackId === i.creditPackId)?.packVersion }
    const { conPaquete: _, ...resto } = i
    const unidades = q.lines.find(l => l.lineIndex === n)?.conPaquete?.unidades ?? 0
    return unidades > 0 ? { ...resto, conPaquete: unidades } : resto
  })

/** Las unidades que paga su paquete en estos renglones. */
const cubiertas = (items: QuoteItem[]) => items.reduce((n, i) => n + (i.conPaquete ?? 0), 0)

export function buildOrderBody(
  store: OrderStore,
  input: { customer: { name: string; phone?: string; email?: string }; note: string | null; paymentMode?: PaymentMode },
): CreateOrderBody {
  const quote = store.quote.value
  if (!quote) throw new Error('buildOrderBody sin cotización')
  const email = input.customer.email?.trim()
  const note = input.note?.trim()
  const beneficios = beneficiosCotizados(store, quote)
  // Pedir sin caja prendida: la modalidad y la ventana que la clienta VE en el toque viajan en este cuerpo (y en `lastBody`): el envío tras
  // el código y cada reintento de la misma llave mandan lo visto, aunque `/info` cambie después. «Al llegar» se paga en caja, salvo con la
  // tarjeta que /info ofrece para eso (hz:be9ff982:D1); para la salida de una clase, siempre en caja. En $0 (hz:a5bfc2b4:D1) no hay qué cobrarle a
  // la tarjeta: el SERVIDOR la rechaza.
  const info = store.info.value
  const enCaja = !!store.salida || (esAlLlegar(info) && !tarjetaAlLlegar(info))
  const paymentMode = (!enCaja && quote.total > 0 && input.paymentMode) || 'PAY_AT_PICKUP'
  const modalidad = store.salida ? camposDeSalida(store.salida) : camposDeModalidad(info, paymentMode)
  return {
    items: conLoCotizado(toQuoteItems(store.cart.value), quote),
    paymentMode,
    expectedTotal: expectedTotalFromQuote(quote.total),
    customer: { name: input.customer.name.trim(), ...(input.customer.phone ? { phone: input.customer.phone } : {}), ...(email ? { email } : {}) },
    channel: store.channel,
    ...(note ? { note } : {}),
    ...(beneficios ? { beneficios } : {}),
    ...modalidad,
  }
}

/** Estado del envío de UNA tienda (dos `<avoqado-order>` nunca lo comparten). */
/**
 * `payment`: lo que eligió la persona en «¿Cómo quieres pagar?». Sin elegir, tarjeta si el negocio la acepta; en «Nadie», sólo con sesión
 * (ronda 1, Ruling 46: si no, «Pagar en caja»).
 */
export interface CheckoutDraft {
  note: string; name: string; dial: string; national: string; email: string; accepted: boolean; payment?: PaymentMode
  /** Ya se llenó con los datos de su cuenta (`llenarConSuCuenta`): lo que cambie o borre después es suyo. */
  deSuCuenta?: true
}
const borradorVacio = (): CheckoutDraft => ({ note: '', name: '', dial: '52', national: '', email: '', accepted: false })
/**
 * `gen` (pasada por familias, familia del Ruling 84): la sesión con que llegó la respuesta que dejó el aviso. Si cambia (salió, entró otra
 * o la tienda se quedó sin ella), el aviso de esa sesión se va: su «Confirmar» mandaría el cuerpo (nombre, beneficios) de la anterior.
 */
export type Feedback =
  | { kind: 'sesionParaTerminar'; gen?: Generacion }
  /** `premio`: la etiqueta del premio que ya se usó (para decirlo: «Tu café gratis ya se usó en otro pedido»). `paquetes`: los que cambiaron. */
  | {
      kind: 'priceChanged'; total: number; body: CreateOrderBody | null; motivo?: Motivo; descartados?: BeneficioElegido[]; premio?: string
      paquetes?: QuotePack[]; gen?: Generacion
    }
  /** hz:a5bfc2b4:D1: entró a media compra y su paquete cubre algo (`recotizarAlEntrar`): lo ve antes de pedir. */
  | { kind: 'paqueteCubre'; total: number; gen?: Generacion }
  /** `tono`: no es un fallo, es algo que revisar antes de pedir otra vez (ámbar); sin él lo decide `CheckoutStatus` por el texto. */
  | { kind: 'error'; message: string; retryable: boolean; tono?: 'warn' }
/**
 * `sinRed`: la última pregunta no salió. `tarda`: lleva 30 s sin saberse; se dice, con cómo preguntarle al negocio. `puedeYa`: «Comprobar ahora»
 * sirve (ni hay una pregunta en camino ni el SERVIDOR pidió esperar).
 */
export interface Averigua { sinRed: boolean; tarda: boolean; puedeYa: boolean }
export interface Checkout {
  busy: Signal<boolean>
  /** Ocupada sólo porque cotiza otra vez al entrar (`recotizarAlEntrar`): no va ningún pedido en camino. */
  recotiza: Signal<boolean>
  feedback: Signal<Feedback | null>
  /** Hay un intento sin desenlace: para una salida, el que espera su «Reintentar»; en la tienda normal, el que se está por comprobar al abrir. */
  pending: Signal<boolean>
  /** hz:16b4e757:D4: se le está preguntando al SERVIDOR cómo terminó su pedido. */
  averigua: Signal<Averigua | null>
  /** Adelanta la espera entre pregunta y pregunta. */
  despertar: (() => void) | null
  /** hz:a5bfc2b4:D1: la hora de su salida cambió con la tienda abierta y todavía no manda un pedido nuevo (`horaNueva`). */
  cambioDeHora: Signal<boolean>
  /** hz:a5bfc2b4:D1: ella cambió algo de lo que mandaría para su salida desde el último envío. */
  cambio: boolean
  /** El último cuerpo que se pidió mandar: el que se manda tras verificar el código. */
  lastBody: Signal<CreateOrderBody | null>
  /** Los renglones que tenía enfrente cuando tocó «Pedir» (o «Confirmar»): lo que sigue solo, tras su código o un precio nuevo, es para ésos y no otros. */
  confirmo: string | null
  /** …y la llave de ese carrito: si otra pestaña ya pidió con ella, lo que sigue solo tras el código no sale, aunque el carrito quedara igual (r13 #1). */
  confirmoLlave: string | undefined
  draft: Signal<CheckoutDraft>
  /** Hora (ms) del último código de WhatsApp pedido por teléfono: volver a la pantalla del código no manda otro antes de 30 s. */
  otpSentAt: Map<string, number>
  /**
   * D17: los teléfonos cuyo ÚLTIMO código el SERVIDOR dijo que NO salió (`OTP_SEND_FAILED`). Vive aquí y no en la pantalla: una respuesta
   * que llega después de salir y volver la ve la pantalla nueva (codex-r2 #1). Uno por teléfono: el de A no toca el de B (codex-r3).
   */
  otpNoSalio: Signal<ReadonlySet<string>>
  /** D17: el número de la última petición de código de cada teléfono. Una respuesta sólo cuenta si sigue siendo la última del suyo. */
  otpPeticion: Map<string, number>
  /** W3: lo que la clienta eligió usar en este pedido (premio, puntos, cupón). Sólo se manda lo que la cotización ofreció. */
  eleccion: Signal<EleccionDeBeneficios>
  /** W3: un 401 soltó la sesión de la página en esta tienda: el carrito lo dice con calma y ofrece entrar otra vez. */
  sesionCerrada: Signal<boolean>
  /** W4: la tienda tiene sesión (el guardián): el menú dice «Mi cuenta»; sin ella, «Entrar». */
  conSesion: Signal<boolean>
  /** Plan 2 r3 #1: la ficha (`sub`) de la sesión de la tienda; `null` sin sesión o si no se lee. El aviso de un guardado la compara. */
  clientaDeLaPagina: Signal<string | null>
  /** Plan 2 r3 #2: sube cuando una respuesta tardía (de una sesión que ya salió) deja la referencia del último pedido: la tienda la relee. */
  referencia: Signal<number>
  /** hz:a5bfc2b4:D1: en este paso por «Tus datos» su pedido llevó algo de su cuenta. Aquí y no en la pantalla: `EnCamino` la tapa y la crea otra vez. */
  llevoLoSuyo: boolean
  /** D661: se fue a entrar para pagar con tarjeta: al entrar regresa a «Tus datos». La tienda lo lee (y lo apaga) al llegar a «entrar». */
  paraPagar: boolean
  /**
   * Limpieza final (Ruling 77): la ficha de la última sesión que tuvo la tienda (aunque ya se haya perdido por un 401). Si llega la de OTRA,
   * lo de la anterior se vacía; `null` tras su «Cerrar sesión» (lo que se escriba después ya es de quien sigue).
   */
  clienta: string | null
}
const checkouts = new WeakMap<OrderStore, Checkout>()
/** ¿Pide leer algo y tocar otra vez? «El precio cambió», «Ya sólo quedan 2 lugares»… */
export const pideRevisar = (f: Feedback | null): boolean =>
  f?.kind === 'priceChanged' || f?.kind === 'paqueteCubre' || (f?.kind === 'error' && !!f.tono)
/** Algo que revisar antes de pedir otra vez (`Feedback.tono`). */
const revisa = (message: string): Feedback => ({ kind: 'error', message, retryable: false, tono: 'warn' })
/**
 * hz:a5bfc2b4:D1: la hora que dice «Tu salida cambió: ahora es a las 10:00…», siempre la de la oferta de AHORA; `null`, no sale: no cambió, ya no
 * puede pedir (lo dice la franja), se está mandando, o hay un pedido sin resolver (ahí lo que toca es saber si llegó: «Reintentar»).
 */
export function horaNueva(store: OrderStore): string | null {
  const c = checkoutOf(store)
  const o = store.salida?.oferta.value
  return c.cambioDeHora.value && o?.permitido && !c.busy.value && !c.pending.value ? o.salida : null
}
/** Al carrito, que conserva lo pedido; vacío, a la carta (sin renglones no enseña la franja). */
export const alCarrito = (store: OrderStore): void => store.go(store.cart.value.length ? 'cart' : 'menu')
/**
 * hz:16b4e757:D4: el suyo que la tienda averigua sin que ella toque nada: lo mandó esta pestaña (recargó: ya nadie oye ese envío), o ya no puede ir
 * en camino desde otra. Antes no: preguntar lo cerraría, y ella acaba de confirmarlo allá. Con el reloj del aparato atrasado no se espera más.
 */
const yaNoVaEnCamino = (slug: string, i: IntentoDeLaTienda) => {
  const hace = Date.now() - i.startedAt
  return loMandoAqui(slug, i) || hace < 0 || hace >= TIMEOUT_MS
}
const porAveriguar = (slug: string) => intentosSinResolver(slug).find(i => esSuyo(slug, i) && yaNoVaEnCamino(slug, i))
/** hz:16b4e757:D4: en la tienda normal, ¿queda un pedido SUYO sin saber cómo terminó? */
const quedaPorSaber = (store: OrderStore): boolean => !!miIntento(store.slug)
/** ¿Está en una pantalla que habla de su carrito? */
const conSuCarrito = (store: OrderStore): boolean => ['cart', 'details', 'otp', 'whatsapp'].includes(store.screen.peek())
/** hz:16b4e757:D4: otra pestaña cambió su carrito: lo ve como está y se le dice. */
function carritoCambio(store: OrderStore): void {
  checkoutOf(store).feedback.value = revisa(createOrderT(store.locale)(store.cart.value.length ? 'checkout.carritoCambio' : 'checkout.carritoVacio'))
  alCarrito(store)
}
/** …y si cambió mientras se mandaba o entraba a su cuenta, en «Tus datos» ya no hay cotización que confirmar: a su carrito, que se cotiza otra vez. */
const sinCotizarAlCarrito = (store: OrderStore): void => {
  if (!store.salida && store.screen.value === 'details' && !store.quote.value) alCarrito(store)
}
/** La flecha de «Entrar»: a donde estaba. */
export function regresar(store: OrderStore, a: Screen): void {
  store.go(a)
  sinCotizarAlCarrito(store)
}
/** hz:a5bfc2b4:D1: lo que ella decide de su pedido, lo escriba en la pantalla que sea (la nota va en el carrito). */
const loSuyo = (store: OrderStore, { draft: { value: d }, eleccion }: Checkout): string =>
  JSON.stringify([toQuoteItems(store.cart.value), d.name.trim(), d.email.trim(), d.note.trim(), eleccion.value])
/**
 * hz:a5bfc2b4:D1: un pedido para una salida que quedó sin respuesta se suelta, con su «Reintentar», cuando ya no decide nada: el SERVIDOR dijo que
 * para esa salida no se puede, o ella cambió algo y «Pedir» manda lo que ve. Si aquél sí se creó, el SERVIDOR lo dice («Ya pediste»: uno por
 * reserva). Con uno en camino no: manda su respuesta.
 */
function soltarSiYaNoCuenta(store: OrderStore, c: Checkout): void {
  const cerrada = store.salida?.oferta.value?.permitido === false
  if (!store.salida || c.busy.peek() || !(cerrada || c.cambio) || !pendingAttempt(store.ambito)) return
  soltarIntento(store.ambito)
  c.pending.value = false
  // Lo que falló se queda dicho (si no, tras «Pedir» no pasaría nada), sin su «Reintentar»; cerrada, lo dice la franja.
  const f = c.feedback.peek()
  c.feedback.value = !cerrada && f?.kind === 'error' ? { ...f, retryable: false } : null
}
/**
 * Lo que una clienta escribió en «Tus datos» y eligió usar (premio, puntos, cupón; hz:a5bfc2b4:D1: o no usar, «Pagarlo aparte») no se queda
 * para la siguiente; el carrito sí. Sin nada aparte no se toca: cambiarlo borra la cotización.
 */
function vaciarLoSuyo(store: OrderStore, c: Checkout): void {
  c.draft.value = borradorVacio()
  c.eleccion.value = {}
  const cart = store.cart.peek()
  if (cart.some(l => !esPack(l) && l.aparte)) store.cart.value = cart.reduce((q, l) => setAparte(q, l.lineId, false), cart)
}
export function checkoutOf(store: OrderStore): Checkout {
  let c = checkouts.get(store)
  if (!c) {
    const feedback = signal<Feedback | null>(null)
    const deSalida = store.salida && pendingAttempt(store.ambito)
    c = {
      busy: signal(false),
      recotiza: signal(false),
      feedback,
      pending: signal(!!deSalida),
      averigua: signal(null),
      despertar: null,
      cambioDeHora: signal(false),
      // Pudo cambiar su carrito y recargar con el envío todavía en camino: se nota comparándolo con lo que ése lleva.
      cambio: !!deSalida && !sameItems(toQuoteItems(store.cart.value), deSalida.body.items),
      lastBody: signal(null),
      confirmo: null,
      confirmoLlave: undefined,
      // hz:a5bfc2b4:D1: para una salida, la nota del pedido sin respuesta vuelve a su borrador al recargar (su reserva es de una sola cuenta). En la
      // tienda normal no: quien sigue puede ser otra.
      draft: signal({ ...borradorVacio(), note: deSalida?.body.note || '' }),
      otpSentAt: new Map(),
      otpNoSalio: signal(new Set<string>()),
      otpPeticion: new Map(),
      eleccion: signal({}),
      sesionCerrada: signal(false),
      conSesion: signal(false),
      clientaDeLaPagina: signal(null),
      referencia: signal(0),
      llevoLoSuyo: false,
      paraPagar: false,
      clienta: null,
    }
    // W1 (alcance A): abrir la tienda abre la página de ese negocio (la primera vez en el documento; recrear la tienda no relee).
    abrirPagina(store.slug, 'pedidos', leerPedidos(store.slug))
    const abierta = paginaDe(store.slug, 'pedidos')
    c.conSesion.value = !!abierta
    c.clientaDeLaPagina.value = abierta ? clienteDelToken(abierta.token) : null
    c.clienta = abierta && clienteDelToken(abierta.token)
    if (!store.salida) c.pending.value = !!porAveriguar(store.slug) || !!miEnvio(store.slug) // con la página ya abierta: se sabe de quién es
    // r12, la pantalla no miente: si la tienda pierde su sesión (por donde sea: ya no está guardada, un 401 al cotizar o al pedir), lo
    // cotizado con ella ya no vale (se vuelve a cotizar sin sesión) y se dice con calma. Si entra otra vez, el aviso se va.
    // ponytail: un oyente por tienda creada, sin quitarlo al recrearla (pesa un cierre); si se recrean miles, devolver un «dejar de oír».
    const slug = store.slug
    alCambiarLaPagina((s, afecta, misma) => {
      if (s !== slug) return
      // Ronda 5: «Cerrar sesión» en cualquier superficie del negocio (también reservas, en esta misma página): su intento ya no se enseña aquí.
      c!.pending.value = store.salida ? !!pendingAttempt(store.ambito) : c!.pending.peek() && quedaPorSaber(store)
      // Pasada por familias (familia del Ruling 84): un aviso que dejó la respuesta de otra sesión se va con ella.
      const f = c!.feedback.value
      const gen = generacionDe(slug)
      if (f && 'gen' in f && f.gen && (f.gen.salida !== gen.salida || f.gen.identidad !== gen.identidad)) c!.feedback.value = null
      if (misma || !afecta.includes('pedidos')) return
      const p = paginaDe(slug, 'pedidos')
      c!.conSesion.value = !!p
      c!.clientaDeLaPagina.value = p ? clienteDelToken(p.token) : null
      c!.sesionCerrada.value = !p
      if (!p) store.quote.value = null
      // Limpieza final: llegó la sesión de OTRA clienta sin su «Cerrar sesión» (tras un 401, o tras salir en reservas): lo de la anterior
      // se vacía. Si vuelve la misma, lo suyo se queda.
      const ahora = p && clienteDelToken(p.token)
      if (ahora && c!.clienta && ahora !== c!.clienta) vaciarLoSuyo(store, c!)
      if (ahora) c!.clienta = ahora
      // hz:16b4e757:D4: entró ELLA y el suyo la esperaba: se averigua, y no puede pedir otro mientras. Si se fue, se deja de averiguar.
      // Con el código de su pedido no: lo averigua ese mismo «Pedir», que sale en cuanto entra y sabe qué confirmó (Codex v3 r6). En «Entrar» y en su
      // WhatsApp, al salir de ahí (`averiguarAlVolver`).
      if (ahora && !c!.busy.peek() && EN_LA_TIENDA.has(store.screen.peek())) void comprobar(store, false)
      c!.despertar?.()
    })
    // La cotización y la pregunta de «el precio cambió» valen sólo para el carrito que se cotizó: si cambia (también desde
    // la carta), ya no valen y «Continuar» espera la cotización nueva. OrderApp crea esto en su primer pintado.
    let first = true
    store.cart.subscribe(() => {
      if (!first) {
        feedback.value = null
        store.quote.value = null
      }
      first = false
    })
    store.screen.subscribe(s => {
      if (s !== 'details') c!.llevoLoSuyo = false
    })
    store.cambioAfuera.subscribe(n => {
      if (!n) return
      // Se pidió, o lo vació, en la otra: la nota de esta pestaña era de ese pedido.
      if (!store.cart.peek().length) c!.draft.value = { ...c!.draft.peek(), note: '' }
      // Con un pedido en camino (o averiguándose) lo dice su respuesta.
      if (!c!.busy.peek() && conSuCarrito(store)) carritoCambio(store)
    })
    // hz:a5bfc2b4:D1: su salida ya no es a la hora con que llenó su carrito, haya cambiado con la tienda abierta o cerrada: se le dice, en la
    // pantalla que sea, hasta que pida. La guardada no se cambia aquí: si recarga con el aviso a la vista, vuelve a salir. Lo que se le preguntó
    // con la hora de antes se va.
    let salia = store.salida && horaVista(store.ambito)
    store.salida?.oferta.subscribe(o => {
      if (!o?.permitido) return
      if (!salia) guardarHoraVista(store.ambito, o.salida)
      else if (salia !== o.salida) {
        c!.cambioDeHora.value = true
        if (pideRevisar(feedback.value)) feedback.value = null
      }
      salia = o.salida
    })
    if (store.salida) {
      let antes = loSuyo(store, c)
      let deSuCuenta = c.draft.value.deSuCuenta
      effect(() => {
        const ahora = loSuyo(store, c!)
        const d = c!.draft.value
        // Lo que llenó la tienda con los datos de su cuenta (`llenarConSuCuenta`) no lo cambió ella.
        if (ahora !== antes && d.deSuCuenta === deSuCuenta) {
          c!.cambio = true
          // «El precio cambió · Confirmar» lleva lo de antes: se va, y «Pedir» manda lo que ve (Ruling 58).
          if (feedback.peek()?.kind === 'priceChanged') feedback.value = null
        }
        antes = ahora
        deSuCuenta = d.deSuCuenta
        soltarSiYaNoCuenta(store, c!)
      })
    } else {
      // hz:16b4e757:D4: igual en la tienda normal, con lo que sea que cambie en «Tus datos» (también el teléfono, el medio de pago o la casilla).
      effect(() => {
        void [c!.draft.value, c!.eleccion.value]
        if (feedback.peek()?.kind === 'priceChanged') feedback.value = null
      })
    }
    checkouts.set(store, c)
  }
  return c
}

/** El pedido que espera el código: para una salida, el del intento sin respuesta; si no, el último que se pidió mandar. */
export const porVerificar = (store: OrderStore): CreateOrderBody | null =>
  (store.salida && pendingAttempt(store.ambito)?.body) || checkoutOf(store).lastBody.value
export const phoneToVerify = (store: OrderStore): string | null => porVerificar(store)?.customer.phone ?? null

/**
 * Verifica el código y guarda la sesión ÚNICA (W2: también abre «Mi cuenta» y reservas). `loadSession` la usa con el teléfono que el
 * SERVIDOR probó, que es este mismo número en su forma canónica (`samePhone`).
 */
export async function verifyPhone(store: OrderStore, phone: string, code: string): Promise<boolean> {
  const antes = epocaDelNegocio(store.slug)
  const r = await verifyOrderingOtp(store.slug, phone, code)
  // codex-r8 H3: llegó después de «Cerrar sesión» u otro cambio de sesión en la página: no guarda, no revive y no se manda el pedido.
  if (epocaDelNegocio(store.slug) !== antes) return false
  // Entró aquí: la tienda adopta EXACTAMENTE la que guardó (r11), nunca una que otra pestaña escriba después.
  if (entrarAqui(store.slug, 'pedidos', { token: r.token, customer: r.customer, contactos: r.contactos, guardadaEn: Date.now() }, desdeUnica) !== 'fallo' && store.salida)
    reautorizarIntento(store.ambito, r.token)
  return true
}

const leerPedidos = (slug: string) => () => loadSession(slug)

/**
 * La sesión con que pide la tienda: la de la página (el guardián, `tokenDeLaPagina`), mientras siga guardada (la renovada cuenta como
 * la misma). Si ya no (salió en otra pestaña, entró otra ficha u otra prueba del teléfono), queda sin sesión; nunca toma otra.
 */
function sesionDeLaTienda(store: OrderStore): OrderingSession | null {
  checkoutOf(store) // abre la página si la tienda todavía no se pintó
  // r11: UNA lectura; lo que se valida es lo que se manda. Si ya no es la guardada, la suelta (y el oyente de `checkoutOf` lo dice).
  return sesionParaMandar(store.slug, 'pedidos', leerPedidos(store.slug))
}

/** Pedir sin caja prendida: el teléfono de la sesión de la tienda, para que «Tus datos» nazca con él. */
export const telefonoDeLaSesion = (store: OrderStore): string | null => sesionDeLaTienda(store)?.phone ?? null
/** El mismo, para pintarlo: leerlo aquí nunca suelta la sesión (si ya no es la guardada, `null`; eso se decide al tocar). */
export const telefonoParaDecir = (store: OrderStore): string | null => {
  const s = loadSession(store.slug)
  return s?.identidad === paginaDe(store.slug, 'pedidos')?.identidad ? s?.phone ?? null : null
}

/**
 * hz:a5bfc2b4:D1: para una salida siempre hay sesión: «Tus datos» nace con el nombre y el correo de su cuenta, y ella los puede cambiar. Una sola
 * vez por cuenta y sólo lo que esté vacío; si entra otra, el borrador ya nació de nuevo (`vaciarLoSuyo`). En la tienda normal no: ahí el nombre
 * sólo es el que ella teclea (W2 c, regla de parada).
 */
export function llenarConSuCuenta(store: OrderStore): void {
  const { draft } = checkoutOf(store)
  const s = sesionDeLaTienda(store)
  if (!s || draft.value.deSuCuenta) return
  const cuenta = s.datos as ClienteDeSesion | undefined
  const nombre = [cuenta?.firstName ?? s.name, cuenta?.lastName].filter(Boolean).join(' ')
  draft.value = { ...draft.value, name: draft.value.name || nombre, email: draft.value.email || (cuenta?.email ?? ''), deSuCuenta: true }
}

/** Un 401 del token con que pidió la tienda: el guardián lo suelta (si es de su sesión, también la renovación) y queda sin sesión. */
export const soltar401 = (store: OrderStore, token: string | undefined) => {
  if (token) soltarLaPagina(store.slug, 'pedidos', token, leerPedidos(store.slug))
}

/**
 * W3: cotiza con la sesión de la página y lo elegido (sin sesión, como hoy). (b) Un 401 suelta la sesión por el guardián y se vuelve a
 * cotizar sin ella; el carrito lo dice con calma (`sesionCerrada`).
 */
export async function cotizar(store: OrderStore, items: QuoteItem[]): Promise<Quote> {
  const c = checkoutOf(store)
  const s = sesionDeLaTienda(store)
  const epoca = epocaDe(store.slug, 'pedidos')
  let q: Quote
  try {
    q = await quote(store.slug, items, s ? { token: s.token, beneficios: c.eleccion.value, ...(store.salida ? { salida: store.salida.codigo } : {}) } : {})
  } catch (e) {
    if (!s || !(e instanceof ApiError) || e.status !== 401) throw e
    soltar401(store, s.token)
    if (store.salida) throw e // sin su cuenta no hay salida: la tienda ya le pide entrar
    return cotizar(store, items)
  }
  // r12: la sesión de la tienda cambió mientras volaba (se perdió, o entró otra): esa respuesta ya no es de nadie; se cotiza de nuevo.
  return epocaDe(store.slug, 'pedidos') === epoca ? q : cotizar(store, items)
}

/**
 * hz:a5bfc2b4:D1: entró a su cuenta a media compra: lo que se cotizó sin su sesión le cobraría completo lo que ya pagó con su paquete. Se cotiza
 * otra vez con ella, con el botón ocupado. `true` = no cubre nada (o ya lo había visto): todo sigue como estaba. `false` = hay algo que ver antes
 * de pedir: lo que cubre, en «Tus datos», o que no se pudo cotizar, en el carrito (lo dice y reintenta). Para una salida, un pedido sin respuesta
 * sale igual; en la tienda normal también se cotiza: aquél nunca vuelve a mandarse, y lo que salga después es un pedido nuevo (hz:16b4e757:D4).
 */
export async function recotizarAlEntrar(store: OrderStore): Promise<boolean> {
  if (store.salida && pendingAttempt(store.ambito)) return true
  const c = checkoutOf(store)
  const cambios = store.cambioAfuera.peek()
  const pantalla = store.screen.value
  const antes = store.quote.value
  const deAntes = store.cart.value
  store.quote.value = null
  c.recotiza.value = true
  c.busy.value = true
  let cart: typeof deAntes
  let q: Quote | null
  do {
    cart = store.cart.value
    q = await cotizar(store, toQuoteItems(cart)).catch(() => null)
  } while (q && store.cart.value !== cart) // el carrito cambió mientras volaba: ésa ya no es la suya
  c.busy.value = false
  c.recotiza.value = false
  const ahi = store.screen.value === pantalla
  // hz:16b4e757:D4: mientras tanto lo cambió en otra pestaña: no es el que estaba viendo.
  if (store.cambioAfuera.peek() !== cambios && conSuCarrito(store)) {
    carritoCambio(store)
    return false
  }
  if (!ahi && store.screen.value !== 'details') return false // se fue: el carrito se cotiza solo
  if (!q?.ok) {
    store.go('cart')
    return false
  }
  const visto = c.lastBody.value
  const yaVisto = visto?.expectedTotal === expectedTotalFromQuote(q.total) && visto.items.some(i => i.conPaquete)
  if (!yaVisto && q.lines.some(l => l.conPaquete?.unidades)) {
    store.quote.value = q
    c.feedback.value = { kind: 'paqueteCubre', total: q.total, gen: generacionDe(store.slug) }
    store.go('details')
    return false
  }
  store.quote.value = (c.conSesion.value && cart === deAntes && antes) || q
  return ahi
}

/**
 * (e) Entró otra vez desde la tienda (`EntrarConCuenta`): la página toma esa sesión y se vuelve al carrito, que cotiza con ella.
 * W4: desde «Mi cuenta» (`volverA` null) se queda ahí. D661: si entró para pagar con tarjeta, regresa a «Tus datos» (`'details'`).
 */
export function entroEnLaTienda(store: OrderStore, r: SesionEmitida, volverA: 'cart' | 'details' | null = 'cart'): void {
  const c = checkoutOf(store)
  // r11: adopta la sesión con que entró (`EntrarConCuenta` ya la guardó), sin releer lo guardado.
  fijarPagina(store.slug, 'pedidos', desdeUnica({ token: r.token, customer: r.customer, contactos: r.contactos, guardadaEn: Date.now() }))
  // hz:a5bfc2b4:D1: para una salida, el intento la esperaba aunque nadie haya tocado «Reintentar» (la puerta salió sola, o recargó): sin esto, el
  // de la anterior se le quedaba a la que entra.
  if (store.salida) {
    autorizarIntento(store.ambito, { requiereEntrar: true })
    reautorizarIntento(store.ambito, r.token, true) // un intento que esperaba entrar sale con ésta (misma llave y cuerpo), si es de ella
    c.pending.value = !!pendingAttempt(store.ambito) // ronda 5: si entró otra, el de la anterior se soltó
  }
  c.sesionCerrada.value = false
  c.feedback.value = null
  if (volverA) store.go(volverA)
  if (volverA === 'details' && !quedaPorSaber(store)) return void recotizarAlEntrar(store)
  // El suyo que quedó sin respuesta ya se está averiguando (`comprobar`), y lo cotizado sin su sesión no se confirma: si no llegó, a su carrito.
  if (volverA === 'details') store.quote.value = null
  sinCotizarAlCarrito(store)
}

/**
 * W4: «Cerrar sesión» en «Mi cuenta» de la tienda. Salió ella: el carrito no dice «Tu sesión se cerró». Ronda 4: su intento pendiente ya
 * no se enseña (`soltarLaPagina`; el oyente de `checkoutOf` lo ve). Ronda 5: lo que escribió en «Tus datos» y lo que eligió usar tampoco se quedan para quien sigue (el carrito sí, como siempre).
 */
export function salioEnLaTienda(store: OrderStore): void {
  const c = checkoutOf(store)
  soltarLaPagina(store.slug, 'pedidos', undefined, leerPedidos(store.slug))
  c.sesionCerrada.value = false
  c.feedback.value = null
  c.cambioDeHora.value = false
  vaciarLoSuyo(store, c)
  c.clienta = null
}

/**
 * Pasada por familias (Ruling 83): el pedido que ya no cambia con lo que se toca: lo que se manda es SIEMPRE el medio que se ve (y, «al llegar»,
 * la hora que se dijo: hz:be9ff982:D1). Con un intento pendiente (sólo una salida), el suyo (lo que «Reintentar» manda; mientras, el radio no se mueve); con «El precio cambió» a la vista, el de su cuerpo (lo que «Confirmar» manda; cambiar el radio
 * quita la pregunta, Ruling 58). Limpieza final (1): con un envío en camino, el que va (su intento guardado o, antes de guardarlo, lo que
 * se pidió mandar): «Confirmar» quita la pregunta al salir y `pending` se pone al llegar la respuesta. `null`: el que elija la persona.
 */
export function cuerpoFijo(store: OrderStore): CreateOrderBody | null {
  const c = checkoutOf(store)
  const f = c.feedback.value
  const guardado = () => pendingAttempt(store.ambito)?.body
  return (c.busy.value ? guardado() ?? c.lastBody.value : null)
    ?? (c.pending.value ? guardado() : null)
    ?? (f?.kind === 'priceChanged' ? f.body : null)
}

/**
 * Pasada por familias (Ruling 83): para una salida, «Empezar de nuevo» suelta A PROPÓSITO el intento sin respuesta. Ajuste final (Ruling 111):
 * «Tus datos» sólo lo ofrece con la cuenta desactivada (ni «Reintentar» ni entrar otra vez lo pueden traer).
 */
export function empezarDeNuevo(store: OrderStore): void {
  const c = checkoutOf(store)
  soltarIntento(store.ambito)
  c.pending.value = false
  c.feedback.value = null
}

/** ¿Se puede guardar? Sin sessionStorage no hay intento y sin localStorage no hay sesión: pedir código sería en balde. */
export function storageWorks(): boolean {
  try {
    for (const s of [sessionStorage, localStorage]) {
      s.setItem('avq_order_probe', '1')
      s.removeItem('avq_order_probe')
    }
    return true
  } catch {
    return false
  }
}

/** Abre la página de pago (Stripe). Un objeto para que las pruebas lo cambien: jsdom no navega. */
export const nav = { assign: (url: string): void => location.assign(url) }

/**
 * ¿El mismo carrito? Sin `packVersion` ni `conPaquete`: el carrito no los lleva (los pone la cotización al pedir). `aparte` sí es suyo, salvo
 * `sinAparte`: para vaciar lo que ya se pidió (si entró otra, `vaciarLoSuyo` se lo quitó al carrito, pero son los mismos productos).
 */
const sameItems = (a: QuoteItem[], b: QuoteItem[], sinAparte = false) => {
  const fuera = ['packVersion', 'conPaquete', ...(sinAparte ? ['aparte'] : [])]
  const texto = (items: QuoteItem[]) => JSON.stringify(items, (k, v) => (fuera.includes(k) ? undefined : v))
  return texto(a) === texto(b)
}

/** Qué renglones hay en su carrito: vaciarlo y armar lo mismo otra vez es otra compra. */
const renglones = (store: OrderStore): string => store.cart.value.map(l => l.lineId).join()
const losQueConfirmo = (store: OrderStore): boolean => [null, renglones(store)].includes(checkoutOf(store).confirmo)

// Una petición a la vez por negocio, o por salida (como el intento guardado: `ambito`).
const inflight = new Map<string, Promise<SubmitResult>>()
/** Sólo para pruebas: otra pestaña, o la misma recargada, no sabe de las peticiones de antes (con `documentoNuevoParaPruebas`). */
export const otraPestanaParaPruebas = (): void => inflight.clear()

/**
 * Ruling 84, para una salida (en la tienda normal, `esSuyo`): la sesión con que sale un pedido: la marca de «Cerrar sesión» del negocio (cambia al salir en cualquier página o pestaña)
 * y la sesión de la tienda.
 */
interface Generacion { salida: string | null; identidad: string | null }
const generacionDe = (slug: string): Generacion => ({ salida: salidaDe(slug), identidad: paginaDe(slug, 'pedidos')?.identidad ?? null })
/**
 * Ruling 84: ¿la respuesta ya es de otra sesión? Sí si salió (aquí, en reservas o en otra pestaña), si entró alguien en la tienda, o si el
 * pedido (un reintento) salió con una clienta y la tienda ya tiene a OTRA (las dos fichas legibles). Que la tienda se quede sin sesión (un
 * 401, también el de esta misma respuesta) no la vuelve de otra: se pinta como siempre (W3-r3).
 */
function esAjena(slug: string, al: Generacion, token: string | undefined): boolean {
  const p = paginaDe(slug, 'pedidos')
  const suya = token ? clienteDelToken(token) : null
  const deAhora = p && clienteDelToken(p.token)
  return salidaDe(slug) !== al.salida || (!!p && p.identidad !== al.identidad) || (!!suya && !!deAhora && suya !== deAhora)
}

/**
 * hz:a5bfc2b4:D1: el cuerpo de «Confirmar» cuando el total nuevo cruza $0: el medio de antes ya no sirve. En $0, para recoger (una tarjeta de $0 no
 * existe). `null` = así no se puede mandar: «al llegar» en caja pide su WhatsApp y no lo trae, o ya hay algo que pagar y no hay pago en caja.
 */
function paraConfirmar(info: StoreInfo | null, antes: CreateOrderBody, total: number): CreateOrderBody | null {
  if (total === 0 && antes.paymentMode === 'CARD_ONLINE') {
    const { modalidad: _m, abrimosVisto: _a, valeHastaVisto: _v, ...resto } = antes
    const campos = camposDeModalidad(info)
    return campos.modalidad && !antes.customer.phone ? null : { ...resto, paymentMode: 'PAY_AT_PICKUP', ...campos }
  }
  return total > 0 && Number(antes.expectedTotal) === 0 && soloTarjeta(info) ? null : antes
}

/** `body` `null` (sólo la tienda normal): no pide nada, sólo averigua cómo terminó el intento que quedó sin respuesta. */
export function submitOrder(store: OrderStore, body: CreateOrderBody | null): Promise<SubmitResult> {
  const running = inflight.get(store.ambito)
  if (running) return running // también si tocó «Pedir» justo cuando se empezaba a averiguar el suyo de antes: ve cómo terminó ése
  const p = (store.salida ? pedirParaSalida(store, body!) : pedir(store, body))
    .finally(() => { if (inflight.get(store.ambito) === p) inflight.delete(store.ambito) })
  inflight.set(store.ambito, p)
  return p
}

/** Lo que tarda en volver a preguntar: 1.5 s, 3, 6… hasta 30. Si el SERVIDOR dijo «demasiadas» (429), 30 s. */
const PREGUNTA_MS = 1_500
const PREGUNTA_MAX_MS = 30_000
/** Sin saberse en este rato, se dice que tarda y cómo preguntarle al negocio. */
const TARDA_MS = 30_000
/** Espera, pero se adelanta si vuelve la red, si regresa a la pestaña o con «Comprobar ahora»; `sinAdelantar`, sólo si se fue (`despertar`). */
const espera = (c: Checkout, ms: number, sinAdelantar: boolean) =>
  new Promise<void>(listo => {
    const fin = () => {
      c.despertar = null
      clearTimeout(timer)
      window.removeEventListener('online', fin)
      document.removeEventListener('visibilitychange', alVolver)
      listo()
    }
    const alVolver = () => { if (document.visibilityState === 'visible') fin() }
    const timer = setTimeout(fin, ms)
    c.despertar = fin
    if (sinAdelantar) return
    window.addEventListener('online', fin)
    document.addEventListener('visibilitychange', alVolver)
  })

/** «Comprobar ahora». */
export function comprobarAhora(store: OrderStore): void {
  const c = checkoutOf(store)
  if (c.averigua.peek()?.puedeYa) c.despertar?.()
}

/**
 * hz:16b4e757:D4: le pregunta al SERVIDOR cómo terminó ese pedido hasta que lo diga. Lo que no se entiende (red, 5xx, 429, el banco que no da la
 * página, 404 de un slug que cambió, un portal cautivo) no decide nada: se vuelve a preguntar. Nunca se manda el pedido otra vez. `null`: quien lo
 * pidió ya no está en la tienda.
 */
async function desenlace(store: OrderStore, intento: IntentoDeLaTienda): Promise<Desenlace | null> {
  const c = checkoutOf(store)
  const di = (cambio: Partial<Averigua>) => { c.averigua.value = { sinRed: false, tarda: false, puedeYa: false, ...c.averigua.peek(), ...cambio } }
  di({})
  const reloj = setTimeout(() => di({ tarda: true }), TARDA_MS)
  // Si la computadora se suspendió aquí, al despertar puede haber otra persona: vencido, ya no se averigua.
  const sigueSuyo = () => !vencio(intento) && esSuyo(store.slug, intento)
  try {
    // El que otra pestaña acaba de mandar puede ir en camino: preguntar ya lo cerraría (r12 #3). Se espera a que se sepa allá, o a que ya no pueda llegar.
    while (!yaNoVaEnCamino(store.slug, intento) && miIntento(store.slug)?.key === intento.key) await new Promise(ok => setTimeout(ok, 500))
    for (let n = 0; sigueSuyo(); n++) {
      let demasiadas = false
      try {
        const r = await resolveOrder(store.slug, intento.key)
        if (r?.estado === 'CERRADO' || (r?.estado === 'EXISTE' && typeof r.trackingToken === 'string')) return sigueSuyo() ? r : null
        di({ sinRed: false })
      } catch (e) {
        demasiadas = e instanceof ApiError && e.status === 429
        di({ sinRed: !(e instanceof ApiError) || e.network })
      }
      di({ puedeYa: !demasiadas })
      await espera(c, demasiadas ? PREGUNTA_MAX_MS : Math.min(PREGUNTA_MS * 2 ** n, PREGUNTA_MAX_MS), demasiadas)
      di({ puedeYa: false })
    }
    return null
  } finally {
    clearTimeout(reloj)
    c.averigua.value = null
  }
}

/** Averigua cómo terminó un intento y lo cierra. El de quien ya no está se queda: si vuelve, se averigua otra vez. */
async function resolver(store: OrderStore, intento: IntentoDeLaTienda, ahora: CreateOrderBody | null): Promise<SubmitResult> {
  const r = await desenlace(store, intento)
  if (!r) return { kind: 'ajena' }
  if (r.estado === 'EXISTE') return creado(store, intento, r, ahora)
  const loCerro = cerrarSinPedido(store.slug, intento)
  // Si otra pestaña hizo el pedido mientras tanto, la tienda lo recuerda (relee su último pedido).
  checkoutOf(store).referencia.value++
  // Otra pestaña lo supo antes y ya se lo dijo allá (quizá hasta volvió a pedir): sin un toque aquí, no se le dice que lo pida otra vez (r10 #3), y
  // con uno, sólo si su carrito sigue siendo aquel (r11 #5).
  if (loCerro) return { kind: 'noLlego' }
  if (!ahora) return { kind: 'ajena' }
  // …y si allá ya lo volvió a pedir y todavía no se sabe, ése es el suyo: se averigua, no se le dice que lo pida otra vez (r13 #3).
  const otro = miIntento(store.slug)
  if (otro) return resolver(store, otro, ahora)
  store.releerCarrito()
  return { kind: losQueConfirmo(store) ? 'noLlego' : 'carritoCambio' }
}

/** Existe: queda como su último pedido, se cierra el intento y, con tarjeta por pagar, se abre su página. `ahora`: lo que pide este toque. */
function creado(
  store: OrderStore, intento: IntentoDeLaTienda, order: CreatedOrder | CreatedCardOrder | Existente, ahora: CreateOrderBody | null,
): SubmitResult {
  const { slug } = store
  const { cliente, body, key } = intento
  // Ruling 84: de otra sesión, ni se avisa ni se abre su página de pago. El intento se queda: si vuelve, lo ve (`comprobar`).
  if (!esSuyo(slug, intento)) return { kind: 'ajena' }
  // El borrador de tarjeta todavía no tiene folio (nace con el pedido, al confirmarse el pago).
  const orderNumber = 'orderNumber' in order ? order.orderNumber : ''
  // Con una llave que sólo mandó este toque, el `replay` es del navegador: Chrome reenvía solo la petición si la conexión se corta antes de la
  // respuesta. Es lo que ella acaba de pedir, no uno de antes.
  const repetido = 'replay' in order && order.replay && !soloEsteToque(slug, intento)
  // Si otra pestaña ya lo había cerrado, también lo anotó, y desde entonces pudo hacer otro o cancelar ese pago: esta respuesta es vieja. Y uno
  // que ya existía (`replay`) no tapa a otro más nuevo.
  const pendiente = intentosSinResolver(slug).some(i => i.key === key)
  anotarPedido(slug, intento, order.trackingToken)
  // Primero el pedido guardado y luego cerrar el intento: si algo muere en medio, al volver se averigua otra vez y es el mismo pedido.
  if (pendiente && !(repetido && loadLastOrder(slug))) {
    const anon = body?.paymentMode === 'PAY_AT_PICKUP' && !body.customer.phone
    saveLastOrder(slug, {
      trackingToken: order.trackingToken, orderNumber,
      ...(anon ? { name: body.customer.name } : {}), ...(cliente ? { cliente, salio: intento.salio } : {}),
    })
  }
  // Stripe sólo con un borrador que espera el pago y su liga: uno que ya avanzó o venció va al seguimiento (`send`). hz:be9ff982:D1: mientras no se
  // sepa si pagó (`sinResolver`), aunque ya no haya página (venció, o el banco confirma el que se prepara al llegar), la misma compra lo reusa: con
  // otra llave se abriría otra página de pago. La misma regla que el seguimiento (TrackingScreen), que la suelta en cuanto el pago se resuelve.
  const sinResolver = order.status === 'AWAITING_PAYMENT' || ('alLlegar' in order && order.alLlegar?.pagado === false)
  const pagina = 'checkoutUrl' in order && order.status === 'AWAITING_PAYMENT' && /^https:\/\//.test(order.checkoutUrl ?? '') ? order.checkoutUrl! : null
  // `repetido` sin haberlo mandado aquí: el SERVIDOR compara todo menos la nota y el correo, así que no se sabe si lleva lo de este toque.
  const seSabe = !!body && (!repetido || !!intento.retoma)
  const vigente = cerrarIntento(slug, seSabe ? intento : { ...intento, body: undefined }, sinResolver ? { trackingToken: order.trackingToken } : undefined)
  olvidarEnvio(slug)
  // Si este toque pedía otra cosa (caja en vez de tarjeta, otra nota…), o ése ya terminó (no se pagó, se entregó…), se le enseña cuál es, sin llevarla
  // a pagarlo ni quitarle lo de su carrito. Sin un toque (recargó, entró a su cuenta) la tienda no decide por ella (Codex v3 r6): al banco va con
  // «Continuar al pago», y con algo escrito o elegido aquí, el carrito se queda.
  const { draft, eleccion } = checkoutOf(store)
  const esElMismo = seSabe && !(order.status && isFinalStatus(order.status as OnlineOrderStatus))
    && (ahora ? sonLaMisma(ahora, body!) : !draft.value.note.trim() && !Object.values(eleccion.value).some(Boolean))
  const items = esElMismo ? body!.items : undefined
  // Si está viendo otro pedido, no se le saca de ahí ni se le cambia la liga de la barra (éste ya quedó como su último pedido).
  if (store.screen.value !== 'tracking') {
    // Aquí (una vez por respuesta del servidor) y no en `send`: un doble toque comparte esta petición y no repite el evento.
    if (store.host) emitOrderCreated(store.host, slug, { trackingToken: order.trackingToken, orderNumber })
    if (ahora && pagina && vigente && esElMismo) nav.assign(pagina)
  }
  return {
    kind: 'created', order, llave: key, ...(items ? { items } : {}),
    ...('estado' in order || !items ? { recuperado: true as const } : {}),
  }
}

/** La tienda normal. */
async function pedir(store: OrderStore, body: CreateOrderBody | null): Promise<SubmitResult> {
  const { slug } = store
  const t = createOrderT(store.locale)
  // Antes de nada, el SUYO que haya quedado sin respuesta, de la pestaña que sea (el de otra persona no la frena). Si llegó, se le enseña; si no, se
  // le dice y lo confirma otra vez. Este toque ya no manda nada: mientras se averiguaba pudo pedir en otra pestaña y armar otra compra (r11 #1 y #3).
  // Sin un toque, también lo que mandó ESTA pestaña y otra ya averiguó: la que lo mandó también lo ve.
  const previo = body ? miIntento(slug) : porAveriguar(slug) ?? miEnvio(slug)
  if (previo) return resolver(store, previo, body)
  if (!body) return { kind: 'ajena' }
  // Lo que confirmó es lo que hay en su carrito AHORA: si otra pestaña lo cambió (o ya lo pidió), no sale nada y lo ve como está.
  store.releerCarrito()
  // «Pagarlo aparte» no cuenta: si entró otra con el código, se quita (`vaciarLoSuyo`), y nadie más tocó su carrito.
  const c = checkoutOf(store)
  const yaSePidio = c.confirmo !== null && c.confirmoLlave !== llaveDelCarrito(slug)
  if (yaSePidio || !losQueConfirmo(store) || !sameItems(toQuoteItems(store.cart.value), body.items, true)) return { kind: 'carritoCambio' }
  // Con el almacenamiento bloqueado la sesión no se guardaría: se pediría un código tras otro sin poder pedir nunca.
  if (!storageWorks()) return { kind: 'error', message: t('checkout.noStorage'), retryable: false }
  const card = body.paymentMode === 'CARD_ONLINE'
  const { phone } = body.customer
  // Sin teléfono (el pedido de «Nadie») no hay nada que verificar ni código; si la página tiene sesión, va con ella (W3: sus beneficios).
  const anon = !card && !phone
  const session = sesionDeLaTienda(store)
  // El mismo texto que se verificó cuenta siempre (samePhone pide 10 dígitos y no reconoce números más cortos).
  if (!card && phone && (!session?.phone || (session.phone !== phone && !samePhone(session.phone, phone)))) return { kind: 'needsOtp' }
  // D661: la tarjeta de «Nadie» va sin teléfono y SIEMPRE con la sesión (de ella es el apartado y su saldo a favor). Sin ella el SERVIDOR
  // contestaría 401 (no crea nada): se va a entrar antes, sin mandar ni guardar un intento.
  if (card && !phone && !session) return { kind: 'entrarParaPagar' }
  // Paquete en el folio: lo mismo para un paquete (el SERVIDOR contestaría `PACK_NEEDS_SESSION`): a entrar, sin mandar ni guardar nada.
  if (!session && body.items.some(i => i.creditPackId)) return { kind: 'entrarParaPaquete' }
  const token = session?.token
  const intento = abrirIntento(slug, body)
  if (!intento) return { kind: 'error', message: t('checkout.noStorage'), retryable: false }
  let order: CreatedOrder | CreatedCardOrder
  try {
    // W3: la sesión de la página va también en «Nadie» y con tarjeta (c): así el SERVIDOR aplica lo elegido y liga el folio a ella.
    order = await createOrder(slug, body, { idempotencyKey: intento.key, token })
    if (typeof order?.trackingToken !== 'string') throw new Error('respuesta sin pedido')
  } catch (e) {
    // Esa llave ya la usó, o la cerró, otra pestaña: este envío no creó nada. Si hay pedido, se le enseña; si no, quizá ya pidió allá con la que
    // sigue: no sale nada solo, lo decide ella. Sin `body`: lo que haya con esa llave no es lo que éste mandó.
    if (e instanceof ApiError && e.code === 'IDEMPOTENCY_KEY_CONFLICT') return resolver(store, { ...intento, body: undefined }, body)
    // Sólo un rechazo que el SERVIDOR dejó guardado decide solo (lo guarda para quien lo mandó: por eso todas las pestañas pasan juntas a la llave
    // que sigue). Lo demás (también un rechazo de antes de tomar la llave) se averigua: un envío que va tarde todavía podría crear el pedido.
    if (e instanceof ApiError && e.final) {
      if (!esSuyo(slug, intento)) return { kind: 'ajena' }
      cerrarSinPedido(slug, intento)
    } else {
      const r = await resolver(store, intento, body)
      // Cerrado: si hubo un rechazo se dice ése; sin él, que no llegó.
      if (r.kind !== 'noLlego' || !(e instanceof ApiError) || e.network || e.status >= 500 || e.status === 408) return r
    }
    // Su cuenta está desactivada: la sesión rechazada no se queda guardada (codex-r4 R4-4).
    if (e.code === 'CUSTOMER_INACTIVE') {
      soltar401(store, token)
      return { kind: 'error', message: t('checkout.inactive'), retryable: false }
    }
    if (e.status === 401) {
      const alLlegar = body.modalidad === 'AL_LLEGAR'
      if (e.code === 'PHONE_VERIFICATION_REQUIRED' && anon) return { kind: 'needsPhone' }
      // Ronda 1 M4: con tarjeta de «Mi equipo» (con teléfono, sin sesión) y el negocio ya en «Nadie», donde la tarjeta pide su cuenta.
      if (e.code === 'PHONE_VERIFICATION_REQUIRED' && card && !token) return { kind: 'entrarParaPagar' }
      if (token || alLlegar) {
        soltar401(store, token)
        return card || anon ? { kind: 'sesionCerrada' } : { kind: 'needsOtp' }
      }
    }
    return rechazo(store, e, body, token)
  }
  return creado(store, intento, order, body)
}

/**
 * hz:16b4e757:D4: al abrir la tienda, o al entrar a su cuenta, ¿cómo terminó el pedido suyo que quedó sin respuesta (recargó, el celular cerró la
 * pestaña…)? Tapa la pantalla mientras se sabe. El de otra persona espera a que ella vuelva.
 */
export async function comprobar(store: OrderStore, alAbrir = true): Promise<void> {
  if (store.salida || (alAbrir && store.screen.peek() === 'tracking')) return // viendo un pedido: al salir de ahí (`averiguarAlVolver`)
  const c = checkoutOf(store)
  if (porAveriguar(store.slug) || (alAbrir && miEnvio(store.slug))) return void (await send(store, null))
  // Otra pestaña lo supo entre que ésta abrió y preguntó: ya no hay qué esperar, y su último pedido puede ser otro.
  if (c.pending.peek()) c.referencia.value++
  c.pending.value = false
}

/** Donde averiguar no le interrumpe nada: ni un código, ni entrar a su cuenta, ni ver otro pedido. (La ficha de un producto abierta, tampoco: `mira`.) */
export const EN_LA_TIENDA: ReadonlySet<Screen> = new Set(['menu', 'product', 'cart', 'details'])
/**
 * hz:16b4e757:D4: con la tienda a la vista, ¿quedó uno suyo sin respuesta en otra pestaña (la cerró, el celular la durmió)? También lo averigua ésta
 * (r9 #2), ése y ningún otro, cuando ya no puede ir en camino (`porAveriguar`). Se vuelve a mirar cada vez que ella cambia de pantalla: lo que
 * esperó a que terminara de entrar o saliera de su seguimiento, se averigua ahí (r10). Devuelve cómo dejar de oír.
 */
export function averiguarAlVolver(store: OrderStore): () => void {
  if (store.salida) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const mira = () => {
    clearTimeout(timer)
    const { busy, pending } = checkoutOf(store)
    const alAbrir = pending.peek() // abrió viendo un pedido
    if (document.visibilityState !== 'visible' || !EN_LA_TIENDA.has(store.screen.peek()) || store.productId.peek() || !(alAbrir || quedaPorSaber(store))) return
    if (!busy.peek() && (alAbrir || porAveriguar(store.slug))) void comprobar(store, alAbrir)
    timer = setTimeout(mira, 1_000) // ocupada, o queda otro que todavía puede ir en camino (r12 #5)
  }
  const pronto = () => {
    clearTimeout(timer)
    timer = setTimeout(mira, 0)
  }
  // Después de lo que haga quien cambió de pantalla (cotizar, mandar).
  const dejar = [store.screen.subscribe(pronto), store.productId.subscribe(pronto)]
  document.addEventListener('visibilitychange', mira)
  window.addEventListener('pageshow', mira)
  window.addEventListener('storage', mira)
  return () => {
    for (const f of dejar) f()
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', mira)
    window.removeEventListener('pageshow', mira)
    window.removeEventListener('storage', mira)
  }
}

/**
 * hz:16b4e757:D4: «Continuar al pago»: abre la página de pago vigente de ESE borrador, desde el navegador que lo mandó y si es de quien está en la
 * tienda (la página trae sus datos: `llaveDelPedido`). El seguimiento le pregunta antes al banco: si ya pagó, la canceló o venció,
 * no se abre. Si pagó hace segundos en otra pestaña y nadie lo sabe aún, se abre y el banco dice «Todo listo», sin cobrar otra vez (medido el 22-dic).
 * `sigue`: ¿ella sigue en esa pantalla? `false`: no se abrió.
 */
export async function continuarAlPago(store: OrderStore, trackingToken: string, sigue = () => true): Promise<boolean> {
  const porPagar = await getTracking(store.slug, trackingToken)
  const llave = llaveDelPedido(store.slug, trackingToken)
  if (!llave || 'guardado' in porPagar || porPagar.status !== 'AWAITING_PAYMENT') return false
  const r = await resolveOrder(store.slug, llave)
  if (r.estado !== 'EXISTE' || r.trackingToken !== trackingToken || r.status !== 'AWAITING_PAYMENT' || !/^https:\/\//.test(r.checkoutUrl ?? '')) return false
  // Mientras se esperaba pudo irse de ese seguimiento (y quizá regresar y cancelarlo), o salir ella y entrar otra (Codex v3 r7 y r8).
  if (!sigue() || llaveDelPedido(store.slug, trackingToken) !== llave) return false
  nav.assign(r.checkoutUrl!)
  return true
}

/** Para la salida de una clase: «al llegar», siempre con la sesión de su cuenta y su teléfono. */
async function pedirParaSalida(store: OrderStore, body: CreateOrderBody): Promise<SubmitResult> {
  const { slug, ambito } = store
  const t = createOrderT(store.locale)
  let attempt = pendingAttempt(ambito)
  if (!attempt && !storageWorks()) return { kind: 'error', message: t('checkout.noStorage'), retryable: false }
  const vista = sesionDeLaTienda(store)
  // hz:a5bfc2b4:D1: sin su sesión no sale nada, tampoco «Confirmar» el precio nuevo: el intento, si lo hay, espera a que entre (la puerta ya se
  // lo pide). Nunca al código de WhatsApp: quien toca puede ser otra persona, y le llegaría a la anterior.
  if (!vista) {
    autorizarIntento(ambito, { requiereEntrar: true })
    return { kind: 'needsSesion' }
  }
  if (attempt?.requiereEntrar) return { kind: 'needsOtp' }
  if (!attempt) {
    const { phone } = body.customer
    if (phone && (!vista.phone || (vista.phone !== phone && !samePhone(vista.phone, phone)))) return { kind: 'needsOtp' }
    // W3-r3: ANTES de mandar se guarda todo lo que sale: llave, cuerpo y token.
    attempt = beginAttempt(ambito, body, vista.token)
    if (!attempt) return { kind: 'error', message: t('checkout.noStorage'), retryable: false }
    checkoutOf(store).cambioDeHora.value = false // éste ya contesta «Tu salida cambió»; si no llevaba esa hora, el SERVIDOR lo dice
    if (body.salidaVista) guardarHoraVista(ambito, body.salidaVista)
  }
  // W3-r3: un reintento reenvía EXACTAMENTE lo guardado, nunca la sesión de ahora.
  const token = attempt.token !== undefined ? attempt.token ?? undefined : vista.token
  // Ruling 84: la respuesta es de la sesión que la mandó. Si al llegar ya salió, entró otra, o la tienda ya tiene a otra clienta, lo del
  // intento se hace igual pero nada se pinta. Se mira al llegar, antes de lo que la misma respuesta haga con la sesión.
  const generacion = generacionDe(slug)
  let ajena: boolean | undefined
  const r = await mandar()
  return ajena ? { kind: 'ajena' } : r

  async function mandar(): Promise<SubmitResult> {
    const { key, body: suyo } = attempt!
    let order: CreatedOrder | CreatedCardOrder
    try {
      order = await createOrder(slug, suyo, { idempotencyKey: key, token })
      ajena = esAjena(slug, generacion, token)
      if (typeof order?.trackingToken !== 'string') throw new Error('respuesta sin pedido')
    } catch (e) {
      ajena ??= esAjena(slug, generacion, token)
      if (!(e instanceof ApiError) || !isDefinitive(e)) {
        // Desenlace desconocido: el intento queda tal cual.
        // 401 CUSTOMER_INACTIVE: volver a verificar no sirve (el servidor contesta lo mismo). El intento NO se resuelve: queda
        // hasta que se cierre la pestaña (sessionStorage); sólo una respuesta definitiva lo borra.
        if (e instanceof ApiError && e.code === 'CUSTOMER_INACTIVE') {
          soltar401(store, token)
          return { kind: 'error', message: t('checkout.inactive'), retryable: false }
        }
        if (e instanceof ApiError && e.status === 401) {
          // W3-r3: el token guardado ya no vale. El SERVIDOR lo rechazó antes de tocar el pedido; el intento se queda y sólo entrar otra vez,
          // con el código, lo termina (la MISMA llave y cuerpo): nunca se reintenta con el viejo.
          soltar401(store, token)
          autorizarIntento(ambito, { requiereEntrar: true })
          return { kind: 'needsOtp' }
        }
        if (e instanceof ApiError && e.code === 'SALIDA_NO_ENCONTRADA') return { kind: 'salidaAjena' }
        return { kind: 'error', message: e instanceof ApiError && e.code === 'VENUE_NOT_FOUND' ? t('store.notFound') : errorText(t, e), retryable: true }
      }
      soltarIntento(ambito)
      return rechazo(store, e, suyo, token)
    }
    // El de una salida no ocupa el lugar del último pedido de la tienda: lo trae el SERVIDOR (`YA_PEDISTE`, y «Mi cuenta» en cualquier celular).
    recordarSalida(slug, order.trackingToken, store.salida!.codigo) // para «Pedir algo más» desde el seguimiento abierto aparte
    soltarIntento(ambito)
    if (!ajena && store.host) emitOrderCreated(store.host, slug, { trackingToken: order.trackingToken, orderNumber: 'orderNumber' in order ? order.orderNumber : '' })
    return { kind: 'created', order, items: suyo.items }
  }
}

/** Lo que dice un rechazo del SERVIDOR (4xx) cuando ese pedido ya no se va a crear. `body`, `token`: con lo que se mandó. */
function rechazo(store: OrderStore, e: ApiError, body: CreateOrderBody, token: string | undefined): SubmitResult {
  const t = createOrderT(store.locale)
  const cardNadie = body.paymentMode === 'CARD_ONLINE' && !body.customer.phone
  const alLlegar = body.modalidad === 'AL_LLEGAR'
  const details = (e.details ?? {}) as any
  if (e.code?.startsWith('SALIDA_')) return { kind: 'salidaRechazada', oferta: details, cambioDeHora: e.code === 'SALIDA_CAMBIO' }
  // Paquete en el folio: `PACK_CHANGED` (el dueño cambió las clases, la vigencia o el precio del paquete después de cotizar) es lo mismo que
  // el precio: la cotización nueva, y sólo con el toque se manda otro pedido (otra llave) con la versión que ya se ve.
  if ((e.code === 'PRICE_CHANGED' || e.code === 'PACK_CHANGED') && details.quote) {
    // Codex r2: si además algo ya no está disponible, su total no trae ese renglón y el SERVIDOR rechazaría el «Confirmar»: no se pregunta,
    // es un carrito inválido como cualquier otro.
    if (details.quote.ok === false) return { kind: 'cartInvalid', issues: details.quote.issues ?? [], quote: details.quote }
    // W3: sin sesión va sin beneficios; si uno ya no está, sin ése. El cuerpo a confirmar es el de la cotización nueva.
    const sinSesion = details.motivo === 'SIN_SESION'
    // codex-w3-r1 #3: con tarjeta, el total exacto con beneficios viene aparte (`totalEstricto`) cuando la cotización salió degradada.
    const quote: Quote = typeof details.totalEstricto === 'number' ? { ...details.quote, total: details.totalEstricto } : details.quote
    const fuera: BeneficioElegido[] = details.descartados ?? details.quote.descartados ?? []
    const base = paraConfirmar(store.info.value, body, quote.total)
    const { beneficios: antes, ...resto } = base ?? body
    const beneficios = sinSesion ? undefined : sinLosDe(antes, fuera)
    const items = conLoCotizado(resto.items, quote)
    const motivo: Motivo | undefined = sinSesion ? 'SIN_SESION' : cubiertas(resto.items) > cubiertas(items) ? 'PAQUETE' : fuera[0]
    const paquetes = quote.packs?.filter(p => resto.items.some(i => i.creditPackId === p.creditPackId && i.packVersion !== p.packVersion)) ?? []
    return {
      kind: 'priceChanged',
      quote,
      body: base && { ...resto, items, ...(beneficios ? { beneficios } : {}), expectedTotal: expectedTotalFromQuote(quote.total) },
      ...(e.code === 'PACK_CHANGED' || paquetes.length ? { paquetes } : {}),
      ...(motivo ? { motivo } : {}),
      ...(!sinSesion && fuera[0] ? { descartados: fuera } : {}),
    }
  }
  // Paquete en el folio: la sesión venció entre «Agregar» y «Pedir». Nada se creó (el intento ya se soltó): a entrar, de vuelta al carrito.
  // El token que mandó no lo acepta: se suelta como un 401, para que «Entrar» pida una sesión nueva.
  if (e.code === 'PACK_NEEDS_SESSION') {
    soltar401(store, token)
    return { kind: 'entrarParaPaquete' }
  }
  if (e.code === 'CART_INVALID') return { kind: 'cartInvalid', issues: details.issues ?? [] }
  // Nada de sus campos se pinta: `send` relee /info completo (modo, medios de pago, horario) antes de dejar confirmar otra vez.
  if (e.status === 409 && e.code === 'MODALIDAD_CAMBIO') return { kind: 'modalidadCambio' }
  // D661: la tarjeta de «Nadie» se ofrece sólo mientras una caja avisa (puede irse entre cargar y pagar) y tiene cupo por sucursal.
  // Ninguna de las dos es «la tienda no recibe pedidos» (nunca `ORDERING_*`): en caja se sigue pagando. Ronda 2 (Ruling 59): la tarjeta
  // que ya no se acepta SIEMPRE relee /info, también en «Mi equipo» (el negocio pudo cambiar de modo: el SERVIDOR revisa la tarjeta antes
  // que la sesión) y deja la caja elegida si existe; «Elige pagar al recoger» sólo si esa opción existe.
  if (e.code === 'CARD_PAYMENT_NOT_ACCEPTED')
    return {
      kind: 'tarjetaNoDisponible',
      message: t(cardNadie ? 'checkout.cardNadieUnavailable'
        : store.info.value?.paymentModes?.payAtPickup ? 'checkout.cardNotAccepted' : 'checkout.cardNotAcceptedOnly'),
    }
  if (cardNadie && e.code === 'CARD_ONLINE_QUEUE_FULL') return { kind: 'tarjetaNoDisponible', message: t('checkout.cardNadieBusy') }
  // hz:be9ff982:D1 (Ruling 49): «al llegar» el tope cuenta los que esperan (también pagados) y los que no terminó de pagar. Es uno para los
  // dos medios: pasarla a caja no serviría.
  if (alLlegar && e.code === 'TOO_MANY_PENDING_ORDERS') return { kind: 'error', message: t('checkout.alLlegar.enEspera'), retryable: false }
  // Ronda 1 M5: el tope por cliente (cuenta páginas de pago sin terminar; en «Nadie» nadie «responde») y el monto fuera de lo que se paga
  // con tarjeta. En caja sí se puede.
  if (cardNadie && e.code === 'TOO_MANY_PENDING_ORDERS') return { kind: 'tarjetaNoDisponible', message: t('checkout.cardNadiePending') }
  if (cardNadie && e.code === 'CARD_AMOUNT_OUT_OF_RANGE') return { kind: 'tarjetaNoDisponible', message: t('checkout.cardNadieAmount') }
  // Ronda 1 M4: el negocio pasó a «Mi equipo» y la tarjeta de «Nadie» va sin teléfono: lo pide el 400 sin código del esquema (sólo su
  // texto lo distingue de otro 400 de validación). Como el pedido anónimo: la pantalla pide WhatsApp.
  if (cardNadie && e.status === 400 && !e.code && e.message.includes('Escribe tu teléfono')) return { kind: 'needsPhone' }
  if (e.status === 409 && e.code?.startsWith('ORDERING_'))
    return {
      kind: 'storeUnavailable',
      status: details.status ?? (e.code.slice('ORDERING_'.length) as StoreStatus),
      reason: details.reason ?? null,
    }
  // Los 400 del paquete (`PACK_PAY_AT_COUNTER`, `PACK_NOT_FOR_LATER`, `PACK_NADIE_ONLY`) se dicen en el idioma de la tienda, por código.
  const packKey = `cart.issues.${e.code}`
  const message =
    e.code?.startsWith('PACK_') && t(packKey) !== packKey ? t(packKey)
    : e.code === 'TOO_MANY_PENDING_ORDERS' ? t('checkout.tooManyPending')
    : e.code === 'TOO_MANY_UNPAID_FOLIOS' ? t('checkout.tooManyUnpaid')
    : e.code === 'ZERO_TOTAL' ? t('checkout.zeroTotal')
    : e.code === 'PLAN_REQUIRED' ? t('store.disabled')
    : e.code === 'VENUE_NOT_FOUND' ? t('store.notFound')
    : e.code === 'IDEMPOTENCY_KEY_CONFLICT' ? t('checkout.failed')
    // hz:a5bfc2b4:D1: su paquete cubrió lo demás y lo que queda no llega al mínimo: donde sólo se paga con tarjeta, qué hacer.
    : e.code === 'CARD_AMOUNT_OUT_OF_RANGE' ? t('checkout.cardAmountOutOfRange')
      + (soloTarjeta(store.info.value) && cubiertas(body.items) > 0 && Number(body.expectedTotal) < Number(details.minAmount)
        ? ` ${t('checkout.cardAmountCovered')}` : '')
    : errorText(t, e)
  return { kind: 'error', message, retryable: false }
}

/**
 * Manda (o, con `null`, averigua el que quedó sin respuesta) y aplica el resultado a la tienda: pantalla, banner, pregunta del precio. `sigueSolo`: no es
 * un toque, es el que siguió tras su código (vale lo que confirmó entonces, `confirmo`).
 */
export async function send(store: OrderStore, body: CreateOrderBody | null, sigueSolo = false): Promise<SubmitResult> {
  const c = checkoutOf(store)
  c.busy.value = true
  c.cambio = false
  c.feedback.value = null
  if (body) c.lastBody.value = body
  if (body && !sigueSolo) {
    c.confirmo = renglones(store)
    c.confirmoLlave = llaveDelCarrito(store.slug)
  }
  if (body && !store.salida) store.notice.value = null // «Este pedido ya lo habías mandado» era del de antes
  let r: SubmitResult
  // Lo que de verdad se manda: para una salida, el intento pendiente si existe (`pedirParaSalida` hace lo mismo).
  const sentItems = ((store.salida && pendingAttempt(store.ambito)?.body) || body)?.items
  try {
    r = await submitOrder(store, body)
  } finally {
    store.releerCarrito() // todavía ocupada: si cambió, lo dice la respuesta
    c.busy.value = false
    c.pending.value = !!store.salida && !!pendingAttempt(store.ambito)
  }
  // ¿El carrito de la pantalla es el que se mandó? Con un intento viejo (p. ej. tras recargar) puede no serlo.
  const isSentCart = (items = sentItems, sinAparte = false) => !!items && sameItems(toQuoteItems(store.cart.value), items, sinAparte)
  // Viendo su pedido (abrió su seguimiento mientras se averiguaba otro) no se le cambia de pantalla.
  const enSeguimiento = store.screen.value === 'tracking'
  switch (r.kind) {
    case 'created': {
      // Sin saber qué llevaba (se cerró sesión: sus datos ya no están), o si pedía otra cosa, el carrito de la pantalla se queda.
      const esElCarrito = !!r.items && isSentCart(r.items, true) && (!!store.salida || llaveDelCarrito(store.slug) === r.llave)
      if (!store.salida && !esElCarrito) cambiarLlave(store.slug, r.llave)
      if (esElCarrito) store.cart.value = []
      if (esElCarrito || !r.recuperado) c.draft.value = { ...c.draft.value, note: '' }
      // Lo que ve no es todo lo que estaba pidiendo: se le dice, también si otra pestaña ya vació su carrito (r9 #1).
      const queda = store.cart.value.length > 0
      if (!store.salida && !enSeguimiento && (queda || (body && !r.items)))
        store.notice.value = createOrderT(store.locale)(queda ? 'checkout.yaMandado' : 'checkout.yaMandadoVacio')
      store.quote.value = null
      if (enSeguimiento) break
      store.trackingToken.value = r.order.trackingToken
      store.go('tracking')
      break
    }
    case 'noLlego':
      // En otra pestaña ya lo pidió (o lo vació) mientras se averiguaba: no se le dice que lo vuelva a pedir.
      if (body && !store.cart.value.length) {
        carritoCambio(store)
        break
      }
      c.feedback.value = revisa(createOrderT(store.locale)(store.cart.value.length ? 'checkout.noLlego' : 'checkout.noLlegoVacio'))
      // Donde estaba, con todo como lo dejó; al abrir la tienda, a su carrito.
      if (!enSeguimiento && store.screen.value !== 'details') alCarrito(store)
      break
    case 'carritoCambio':
      carritoCambio(store)
      break
    case 'sesionCerrada':
      store.go('cart')
      break
    case 'needsOtp':
      store.go('otp')
      break
    case 'needsSesion':
      c.feedback.value = { kind: 'sesionParaTerminar', gen: generacionDe(store.slug) }
      break
    case 'entrarParaPagar':
      // D661: entra y regresa a «Tus datos» con su carrito y lo que escribió; ahí «Pedir» ya paga con su sesión.
      c.paraPagar = true
      // Ronda 1 M4: llegó por un intento de «Mi equipo» y el negocio ya está en «Nadie»: la pantalla se pone al día (como needsPhone).
      if (store.info.value && store.info.value.requiresAcceptance !== false) {
        store.info.value = { ...store.info.value, requiresAcceptance: false }
        void store.refreshInfo()
      }
      store.go('entrar')
      break
    case 'entrarParaPaquete':
      // Entra y regresa al carrito (`paraPagar` sigue apagado): el paquete y lo demás siguen ahí, y el carrito se cotiza con su sesión.
      store.go('entrar')
      break
    case 'tarjetaNoDisponible':
      // D661: una línea (ámbar en «Nadie», CheckoutStatus; la de «Mi equipo», como hoy) y la caja lista si existe; nunca una pantalla de
      // error ni un carrito perdido. /info al día: si la tarjeta ya no se ofrece, la opción se va (o el formulario pasa al otro modo).
      c.draft.value = { ...c.draft.value, payment: 'PAY_AT_PICKUP' }
      c.feedback.value = { kind: 'error', message: r.message, retryable: false }
      void store.refreshInfo()
      break
    case 'needsPhone':
      // Ahora la pantalla pide WhatsApp y la casilla: se cambia en el acto y se confirma con el servidor.
      if (store.info.value) store.info.value = { ...store.info.value, requiresAcceptance: true }
      void store.refreshInfo()
      c.feedback.value = { kind: 'error', message: createOrderT(store.locale)('checkout.needsPhone'), retryable: false }
      store.go('details')
      break
    case 'priceChanged':
      // …y con los mismos renglones: si lo vació y lo armó igual, su nota ya no es la que se mandó (r12 #4).
      if (isSentCart() && (!!store.salida || losQueConfirmo(store))) {
        // W3: lo que ya no está sale de la elección (el siguiente «Pedir» ya no lo manda); la etiqueta del premio, para decirlo.
        const premio = store.quote.value?.oferta?.premio?.etiqueta
        // codex-w3-r2 #4: TODOS los descartados salen de la elección.
        if (r.descartados?.length) c.eleccion.value = sinLosDe(c.eleccion.value, r.descartados) ?? {}
        store.quote.value = r.quote
        c.feedback.value = {
          kind: 'priceChanged', total: r.quote.total, body: r.body, gen: generacionDe(store.slug),
          ...(r.motivo ? { motivo: r.motivo } : {}), ...(r.descartados ? { descartados: r.descartados } : {}),
          ...(r.descartados?.[0] === 'PREMIO' && premio ? { premio } : {}),
          ...(r.paquetes ? { paquetes: r.paquetes } : {}),
        }
      } else {
        // Se reintentó un intento viejo (otro carrito): «Confirmar» mandaría lo que ya no está en pantalla. Al carrito, que
        // se cotiza solo; el intento viejo ya se resolvió (el servidor no creó nada).
        store.quote.value = null
        c.feedback.value = {
          kind: 'error', message: createOrderT(store.locale)(r.paquetes ? 'checkout.packChangedReview' : 'checkout.priceChangedReview'), retryable: false,
        }
        store.go('cart')
      }
      break
    case 'cartInvalid':
      // El carrito vuelve a cotizar al entrar y cuelga los issues de cada renglón. Si ya se estaba en él no se vuelve a montar: la cotización
      // nueva, si vino, se pinta aquí (sólo si es la de este carrito: sus avisos van por número de renglón).
      if (r.quote && isSentCart()) store.quote.value = r.quote
      store.go('cart')
      break
    case 'storeUnavailable':
      if (store.info.value) store.info.value = { ...store.info.value, status: r.status, reason: r.reason }
      void store.refreshInfo()
      // Al carrito, que conserva lo pedido y dice el motivo (la pantalla del código no tiene ese aviso).
      store.go('cart')
      break
    case 'modalidadCambio':
      // Lo de la pantalla ya no vale: «Actualizando…» (confirmar apagado) hasta releer /info completo; carrito y datos se quedan.
      c.feedback.value = { kind: 'error', message: createOrderT(store.locale)('checkout.alLlegar.cambio'), retryable: false }
      void store.releerTrasCambio()
      store.go('details')
      break
    case 'salidaRechazada': {
      const o = r.oferta
      const t = createOrderT(store.locale)
      store.salida?.poner(o)
      if (r.cambioDeHora) c.cambioDeHora.value = true // también si la tienda ya tenía la nueva: su pedido llevaba la de antes
      else if (o.permitido) c.feedback.value = revisa(o.libres === 1 ? t('salida.quedaUno') : t('salida.quedan', { n: o.libres }))
      // Cambió la hora: ahí mismo, con la nueva a la vista (del código no: ahí ni se ve ni se confirma). Si no cabe o ya no se puede, al
      // carrito: la franja dice por qué.
      if (!r.cambioDeHora || store.screen.value === 'otp') alCarrito(store)
      break
    }
    case 'salidaAjena':
      // Debajo de la puerta queda su carrito: ahí sigue si entra con la cuenta dueña.
      if (store.salida) store.salida.puerta.value = 'AJENA'
      alCarrito(store)
      break
    case 'error':
      c.feedback.value = { kind: 'error', message: r.message, retryable: r.retryable }
      break
  }
  sinCotizarAlCarrito(store)
  soltarSiYaNoCuenta(store, c)
  return r
}

/** «Reintentar» de una salida: SÓLO el intento pendiente. Sin intento no se inventa uno (podría duplicar un pedido que sí llegó). */
export async function retry(store: OrderStore): Promise<SubmitResult | null> {
  const p = pendingAttempt(store.ambito)
  if (p) return send(store, p.body)
  checkoutOf(store).feedback.value = null
  checkoutOf(store).pending.value = false
  return null
}
