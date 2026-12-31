import type { CreditPackPublic, PagadoAlLlegar, SalidaDePedido } from '../types'

// Espejo del contrato público de «Pedidos en línea» (avoqado-server, rutas /venues/:slug/ordering/* y /auth/otp/*).
// Nombres exactos del servidor; dinero en PESOS como `number`, salvo `expectedTotal` y `CreatedOrder.total` («206.00»).

export type StoreStatus = 'OPEN' | 'CLOSED' | 'PAUSED' | 'OFFLINE' | 'DISABLED'
/** `NO_PAYMENT_MODE` (fase 2): abierta, pero sin ningún medio de pago vivo; va con `PAUSED` y sin `pausedUntil`. */
export type StoreReason = null | 'NOT_ENABLED' | 'MANUAL_PAUSE' | 'OUTSIDE_HOURS' | 'NO_DEVICE' | 'TOO_BUSY' | 'NO_PAYMENT_MODE'

export type Weekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday'
/** Hora local del negocio; una franja `22:00–02:00` cruza la medianoche. */
export interface HoursRange { open: string; close: string }
export interface DayHours { enabled: boolean; ranges: HoursRange[] }
/** `null` en `StoreInfo.hours` = sin restricción de horario. */
export type WeeklyHours = Record<Weekday, DayHours>

export interface VenueContact { address: string | null; phone: string | null }

/** «Pedir y pagar al llegar»: el SERVIDOR dice si se puede pedir con la tienda cerrada. Aditivo: un servidor viejo no lo manda. */
export type AlLlegarInfo =
  | { permitido: true; abrimos: string | null; valeHasta: string }
  | { permitido: false; abrimos: null; valeHasta: null }
/** Espejo del contrato del SERVIDOR; la tienda sólo manda `'AL_LLEGAR'` (nunca `'AHORA'`). */
export type Modalidad = 'AL_LLEGAR' | 'AHORA'

export interface StoreInfo {
  venue: { slug: string; name: string | null; timezone: string | null; currency: string }
  /** `heroImageUrl` (la portada) es aditivo: un servidor viejo no lo manda y la tienda sale sin foto. */
  brand: { logo: string | null; logoFull: string | null; primaryColor: string | null; secondaryColor: string | null; heroImageUrl?: string | null }
  status: StoreStatus
  reason: StoreReason
  /** ISO; sólo en una pausa con hora vigente que NO es la del gerente. Aditivo: un servidor viejo no lo manda. */
  pausedUntil?: string | null
  hours: WeeklyHours | null
  /**
   * `cardOnline` (fase 2) es aditivo: un servidor viejo no lo manda y la tienda sólo ofrece pagar al recoger. D661: en «Nadie» también
   * puede venir (la tarjeta con sesión, junto a pagar en caja); el SERVIDOR la ofrece sólo mientras una caja avisa, así que puede irse.
   */
  paymentModes: { payAtPickup: boolean; cardOnline?: boolean }
  alLlegar?: AlLlegarInfo | null
  /**
   * hz:be9ff982:D1, aditivo: con la caja apagada, la tarjeta se ofrece igual (se cobra al pedir y se prepara cuando ella llegue), con esta ventana
   * (ISO). También puede venir con `OPEN` si ninguna caja contesta (`cardOnline: false`): ahí pagar en caja sigue siendo un pedido de ahora.
   */
  tarjetaAlLlegar?: { valeHasta: string; abrimos: string | null } | null
  /**
   * D661, aditivo: el SERVIDOR puede devolver como saldo a favor. La tienda ya no lo usa para prometer nada (pasada por familias, Ruling
   * 87): devolver, y a dónde, lo decide el negocio, y «No lo recogió» se queda con el cobro.
   */
  storeCredit?: boolean
  minOrderAmount: number
  estimatedPrepMinutes: number
  acceptTimeoutMinutes: number
  contact?: VenueContact
  /** Relativa al API público (`/venues/<venueId>/privacy-notice`): se le antepone `API_BASE`. */
  privacyNoticePath?: string
  /**
   * Tienda híbrida (etapa 1), aditivo: `false` = «Nadie» (nadie confirma; se pide con el nombre y se paga en caja con un folio).
   * Falta en un servidor viejo: se lee como «Mi equipo» (`!== false`).
   */
  requiresAcceptance?: boolean
  /** ISO del cierre de la franja de ahora (el último pedido para pagar en caja es 10 min antes); `null` sin horario. Aditivo. */
  closesAt?: string | null
  /**
   * D16, aditivo: `false` = el negocio no tiene nada de cuenta (sellos, puntos, descuentos, cupones, tarjetas, saldo a favor ni
   * paquetes): la tienda no invita a «Entrar». Falta en un servidor viejo (o si no se pudo calcular): se invita como antes.
   */
  cuentaConBeneficios?: boolean
}

export interface MenuModifier { id: string; name: string; price: number }
export interface MenuModifierGroup {
  id: string
  name: string
  description?: string | null
  required: boolean
  allowMultiple: boolean
  minSelections: number
  maxSelections: number | null
  modifiers: MenuModifier[]
}
export interface MenuProduct {
  id: string
  name: string
  description: string | null
  price: number
  imageUrl: string | null
  soldOut: boolean
  modifierGroups: MenuModifierGroup[]
}
export interface MenuCategory { id: string; name: string; productCount: number; products: MenuProduct[] }
/**
 * `paquetes` (paquete en el folio), aditivo: los paquetes de clases que se venden en la tienda (la misma forma de `/credit-packs`).
 * Sólo viene en «Nadie» y con paquetes a la venta; un SERVIDOR viejo no lo manda y la tienda sale sin «Paquetes».
 * `salida` (hz:a5bfc2b4:D1), opcional: la hora (ISO) con que el SERVIDOR calculó la carta de una salida.
 */
export interface Menu { generatedAt: string; truncated: boolean; categories: MenuCategory[]; paquetes?: CreditPackPublic[]; salida?: string }

type ConPrecioDeRed<T> = Omit<T, 'price'> & { price: string | number }
type RenglonDePaquete = CreditPackPublic['items'][number]
/** La carta como LLEGA por la red: los precios de los paquetes pueden venir en texto. `leerMenu` (api.ts) la vuelve `Menu`. */
export type MenuDeLaRed = Omit<Menu, 'paquetes'> & {
  paquetes?: (Omit<ConPrecioDeRed<CreditPackPublic>, 'items'> & { items: (Omit<RenglonDePaquete, 'product'> & { product: ConPrecioDeRed<RenglonDePaquete['product']> })[] })[]
}

/** Un renglón del carrito tal como lo reciben `/quote` y `/orders`. `modifiers[].quantity` es por unidad del platillo. */
export interface QuoteItem {
  /** Exactamente uno de `productId` o `creditPackId` (un paquete va con `quantity: 1`). */
  productId?: string
  creditPackId?: string
  /** Sólo en `/orders` y sólo en un paquete: el `packVersion` de la cotización que la clienta vio (ver `QuotePack`). */
  packVersion?: string
  quantity: number
  modifiers?: { modifierId: string; quantity?: number }[]
  note?: string
  /** hz:a5bfc2b4:D1: ella eligió «Pagarlo aparte»: no se cubre con su paquete. Va al cotizar y al pedir. */
  aparte?: true
  /** hz:a5bfc2b4:D1, sólo en `/orders`: las unidades que VIO cubiertas. Si ya no alcanzan, el SERVIDOR contesta 409 `PRICE_CHANGED`. */
  conPaquete?: number
}
export interface QuoteLine {
  productId: string
  name: string
  quantity: number
  unitPrice: number
  modifiers: { modifierId: string; name: string; quantity: number; price: number }[]
  note: string | null
  lineTotal: number
  /** Renglón (desde 0) del carrito al que pertenece; un SERVIDOR viejo no lo manda (se empareja por posición). */
  lineIndex?: number
  /** hz:a5bfc2b4:D1, opcional: las unidades que cubre su paquete (ya descontadas en `lineTotal`; los extras no) y cuántas le quedarían. */
  conPaquete?: { unidades: number; quedan: number }
  /** hz:a5bfc2b4:D1, opcional: las que su paquete podría cubrir si ella no lo pagara `aparte`. */
  podrias?: number
}
/** Lo que trae un paquete: `sessions` = las sesiones de los renglones NO ilimitados (`null` si todo es ilimitado); `validityDays` `null` = no vence. */
export interface PackContents {
  sessions: number | null
  unlimited: boolean
  validityDays: number | null
  /** hz:79185340:D6: los días se cuentan desde la primera clase reservada. El SERVIDOR sólo lo manda cuando es `true` (uno viejo, nunca). */
  startsOnFirstClass?: boolean
  /** hz:05efe1a4:D2: sólo con `startsOnFirstClass`: los tipos de lo que trae el paquete. */
  productTypes?: string[]
  /** hz:cf6cbc51:D5: los nombres de las clases para las que sirve, en orden. Sólo viene si son varias (un SERVIDOR viejo, nunca). */
  goodFor?: string[]
}
/**
 * Un paquete cotizado: su importe cae en el renglón `lineIndex` del carrito. `packVersion` (opaco; cambia si cambia lo que se compra: precio,
 * vigencia o sesiones) regresa tal cual en el pedido: si ya no es el vigente, 409 `PACK_CHANGED`. Opcionales: un SERVIDOR viejo no los manda.
 */
export interface QuotePack {
  lineIndex: number; creditPackId: string; name: string; unitPrice: number; lineTotal: number
  packVersion?: string; packContents?: PackContents
}
export interface QuoteIssue {
  code:
    | 'EMPTY_CART'
    | 'TOO_MANY_LINES'
    | 'QUANTITY_INVALID'
    | 'PRODUCT_UNAVAILABLE'
    | 'MODIFIER_INVALID'
    | 'MODIFIER_GROUP_REQUIRED'
    | 'MODIFIER_GROUP_SINGLE'
    | 'MODIFIER_GROUP_MAX'
    | 'BELOW_MINIMUM'
    | 'PACK_UNAVAILABLE'
    | 'PACK_DUPLICATE'
    | 'PACK_NEEDS_SESSION'
    | 'PACK_NADIE_ONLY'
  productId?: string
  creditPackId?: string
  groupId?: string
  /** Índice (desde 0) del renglón del carrito; falta en los avisos del pedido entero (p. ej. BELOW_MINIMUM). */
  lineIndex?: number
  message: string
}
/** W3 (S10/S11): lo que la clienta eligió usar; sólo cuenta con sesión. La MISMA forma al cotizar y al pedir. */
export type BeneficioElegido = 'CUPON' | 'PREMIO' | 'PUNTOS'
export interface EleccionDeBeneficios { premioId?: string; puntos?: number; cupon?: string }
export interface Quote {
  ok: boolean
  lines: QuoteLine[]
  /** Los paquetes del carrito, cada uno con su `lineIndex`; falta si el carrito no trae paquetes. */
  packs?: QuotePack[]
  subtotal: number
  /** S10: con sesión y beneficios calculados, el total CON beneficios (el que se manda como `expectedTotal`). */
  total: number
  minOrderAmount: number
  issues: QuoteIssue[]
  // ── S10, opcionales y sólo con sesión.
  /** `calculados: false` = no se simularon (mucha carga): se calculan al pedir. */
  beneficios?: { calculados: boolean }
  /**
   * D8: `lineIndex` (sólo PREMIO de producto gratis) = el renglón (desde 0) de `items` donde cae. hz:8095744c:D14: un PREMIO de varias partes
   * manda `renglones` en su lugar: cada renglón que regala y cuánto. Un SERVIDOR viejo no los manda.
   */
  aplicados?: {
    tipo: 'DESCUENTO' | 'CUPON' | 'PREMIO' | 'PUNTOS'
    nombre: string
    monto: number
    lineIndex?: number
    renglones?: { lineIndex: number; monto: number }[]
  }[]
  /** Lo que el negocio tiene prendido y ella puede usar. `cupon`: hay un cupón vigente que la tienda puede aplicar (se escribe). */
  oferta?: {
    /** D8: `lineIndex` = el renglón de `items` donde cae (si lo eligió) o caería (si no); falta si no es de producto gratis. */
    premio: { id: string; etiqueta: string; lineIndex?: number } | null
    /**
     * W1 (SERVIDOR con la fase 1 de la tarjeta de sellos, opcional): el premio es un producto concreto y la cuenta no lo trae.
     * `faltante` ya viene armado en español («Agrega Café para usar el premio»): se dice tal cual. Un SERVIDOR viejo no lo manda.
     */
    premioPorCompletar?: { premioId: string; nombre: string; faltante: string }
    /**
     * `usables` (SERVIDOR con W7 A1, opcional): lo que el canje usaría y descontaría pidiendo `maxPuntos`, con su misma regla y en su
     * punto de la cadena; `monto` 0 = ya no cabe. Un SERVIDOR viejo no lo manda.
     */
    puntos: { saldo: number; minimo: number; valorPorPunto: number; maxPuntos: number; usables?: { puntos: number; monto: number } } | null
    cupon: boolean
  }
  /** Lo elegido que ya no está disponible (premio usado, puntos de más, cupón agotado). */
  descartados?: BeneficioElegido[]
}

export type PaymentMode = 'PAY_AT_PICKUP' | 'CARD_ONLINE'
export interface CreateOrderBody {
  items: QuoteItem[]
  paymentMode: PaymentMode
  /** El `total` de la última cotización con dos decimales: «206.00». */
  expectedTotal: string
  /** `phone` falta en «Nadie» (sólo el nombre; D661: también con tarjeta, que va con la sesión); en «Mi equipo» sigue siendo obligatorio. */
  customer: { name: string; phone?: string; email?: string }
  note?: string
  whatsappConsent?: boolean
  /** De dónde pidió la clienta (el QR del negocio o una liga); aditivo, lo llena la tarea de la liga. */
  channel?: 'QR' | 'LINK'
  /** W3 (S11): lo que eligió usar; sólo con sesión (sin ella el SERVIDOR responde `PRICE_CHANGED` con `motivo: 'SIN_SESION'`). */
  beneficios?: EleccionDeBeneficios
  /** «Al llegar» (pagar en caja con la tienda cerrada, o con tarjeta: hz:be9ff982:D1); lo que la clienta VIO, para que el SERVIDOR detecte si cambió. */
  modalidad?: Modalidad
  abrimosVisto?: string | null
  valeHastaVisto?: string
  /** hz:a5bfc2b4:D1: para la salida de qué reserva es y a qué hora sale, como se le enseñó (ISO). Van los dos o ninguno. */
  salidaCodigo?: string
  salidaVista?: string
}

export type OnlineOrderStatus =
  /** Fase 2: el borrador de tarjeta espera el pago (todavía no es pedido ni tiene folio). */
  | 'AWAITING_PAYMENT'
  /** Fase 2: el pago no se completó (vencido o abandonado); final. */
  | 'PAYMENT_NOT_COMPLETED'
  | 'PENDING_ACCEPTANCE'
  | 'ACCEPTED'
  | 'READY'
  | 'COMPLETED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED_BY_CUSTOMER'
  | 'CANCELLED_BY_STAFF'
const FINAL_STATUSES: OnlineOrderStatus[] = ['COMPLETED', 'REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_STAFF', 'PAYMENT_NOT_COMPLETED']
/** El pedido ya no cambia: el seguimiento deja de sondear y la tienda olvida «el pedido en curso». */
export const isFinalStatus = (s: OnlineOrderStatus): boolean => FINAL_STATUSES.includes(s)
export type RejectReason = 'OUT_OF_ITEMS' | 'CLOSED' | 'TOO_BUSY' | 'OTHER' | 'PAYMENT_FAILED'
/** Fase 2: lo que el comensal ve de su tarjeta. `RELEASING` = liberación decidida, todavía sin confirmar. */
export type CardStatus = 'AUTHORIZED' | 'CONFIRMING' | 'CAPTURED' | 'RELEASING' | 'RELEASED'

export interface CreatedOrder {
  orderId: string
  onlineOrderId: string
  trackingToken: string
  /** En una repetición (200), el estado vigente del pedido. */
  status: OnlineOrderStatus
  orderNumber: string
  total: string
  acceptDeadlineAt: string
  replay: boolean
  /** Presente cuando el pedido quedó guardado para pagar al llegar. */
  guardado?: { valeHasta: string; abrimos: string | null }
}

/**
 * Fase 2: respuesta al pedir con tarjeta (201). En una repetición `status` es el vigente y `checkoutUrl` puede venir vacío (la
 * página de pago ya venció o el pago ya avanzó): sólo se abre Stripe con `AWAITING_PAYMENT` y una liga.
 */
export interface CreatedCardOrder {
  trackingToken: string
  checkoutUrl: string
  status: string
  total: string
  replay: boolean
  /** hz:be9ff982:D1, opcional: sólo en la repetición de uno que espera a que ella llegue; `pagado: false`, el banco sigue confirmando. */
  alLlegar?: PagadoAlLlegar
}

export interface TrackingItem {
  name: string; quantity: number; note: string | null; modifiers: { name: string; quantity: number }[]
  /** R67, opcionales (PESOS): precio de una pieza y total del renglón. */
  unitPrice?: number; total?: number
  /** Paquete en el folio, opcional: el renglón es un paquete de clases (el renglón dice «Paquete»). */
  esPaquete?: boolean
  /** Opcional, sólo en un renglón de paquete: sus sesiones ya están en la cuenta de la clienta (entregado y no devuelto). */
  creditPackDelivered?: boolean
}
export interface Tracking {
  orderNumber: string
  status: OnlineOrderStatus
  paymentMode: PaymentMode
  /** Fase 2: `null` al recoger; aditivo (un servidor viejo no lo manda). */
  cardStatus?: CardStatus | null
  venueName: string
  venueSlug: string
  items: TrackingItem[]
  total: number
  paid: boolean
  estimatedReadyAt: string | null
  acceptDeadlineAt: string
  rejectReason: RejectReason | null
  createdAt: string
  canCancel: boolean
  venueTimezone?: string
  venueContact?: VenueContact
  /** Tienda híbrida (etapa 1), aditivos: un folio de «Nadie» tiene `requiresAcceptance: false`. */
  requiresAcceptance?: boolean
  channel?: 'QR' | 'LINK' | null
  /** R67, opcionales: el nombre con que se pidió y cuándo quedó pagada la cuenta (ISO). */
  customerName?: string | null
  paidAt?: string | null
  /** R79, opcionales (PESOS): lo ya abonado y lo que falta. Con abono la cuenta no vence (R18). */
  amountPaid?: number
  remaining?: number
  /** S14, opcionales (PESOS): las filas de descuento de la cuenta (hasta 10) y cuántas son en total. */
  beneficios?: { nombre: string; monto: number }[]
  beneficiosTotal?: number
  /** S14: lo que la clienta usó en este folio ya regresó a su cuenta (el folio se anuló). */
  beneficioRegresado?: boolean
  /** S14: lo que sumó con esta cuenta pagada (sello con el avance de SU cartilla, y puntos); `null` = nada (nunca «no sumaste»). */
  lealtad?: { sello?: { ganados: number; meta: number }; puntos?: number } | null
  /** D661, opcionales (ISO): el cierre del día lo dio por «No lo recogió»; o se cerró como «Devuelto» (el 100 %). Faltan en un borrador. */
  notPickedUpAt?: string | null
  refundedAt?: string | null
  /**
   * D661: la devolución del cobro con tarjeta, leída de sus filas reales; sin devolución no viene. Sólo dice el estado del DINERO, no si
   * fue parcial o total (en «Mi equipo» una parcial ya llega `DONE`): «Devuelto» es `refundedAt`. `REVERSED` = el banco la regresó y el
   * negocio todavía la debe.
   */
  refund?: { status: 'PENDING' | 'DONE' | 'REVERSED'; medio: 'TARJETA' | 'SALDO' | 'EFECTIVO' | 'TRANSFERENCIA' }
  /** hz:a5bfc2b4:D1, opcional: es para la salida de esa clase; `hora` (ISO), la de hoy. */
  salida?: SalidaDePedido
  /** hz:a5bfc2b4:D1, opcional: ya está pagado y todavía no se prepara. Viene siempre que espera, aunque `salida` no venga o no traiga `sale`. */
  enEspera?: true
  alLlegar?: PagadoAlLlegar
  /** Opcional: la tarjeta se soltó porque el total cambió mientras pagaba. `total` (PESOS): el nuevo; `null` = no se pudo calcular. */
  precioNuevo?: { total: number | null }
}

/** Un pedido guardado (pagar al llegar): el seguimiento lo enseña como vale, sin estado de cocina. */
export interface GuardadoVista {
  folio: string
  status: 'GUARDADO' | 'VENCIDO' | 'CANCELADO'
  valeHasta: string
  abrimos: string | null
  total: string
  lines: Array<{ name: string | null; quantity: number; note: string | null; modifiers: Array<{ name: string | null; quantity: number }>; esPaquete?: boolean }>
  /** hz:a5bfc2b4:D1, opcional: es para la salida de esa clase; `hora` (ISO), la de hoy. */
  salida?: { hora: string; clase: string }
  /** hz:a5bfc2b4:D1, opcional: la zona del negocio, como en `Tracking` (un SERVIDOR viejo no la manda: la de `/info`). */
  venueTimezone?: string
  /** hz:a5bfc2b4:D1, opcional, como en `Tracking`: lo que usó en este pedido ya regresó a su cuenta. */
  beneficioRegresado?: boolean
}
export type TrackingResponse = Tracking | { guardado: GuardadoVista }

export interface OrderingCustomer {
  id: string
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
}
