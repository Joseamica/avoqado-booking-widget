import type { CobroDeLaCita,
  PublicVenueInfo,
  PublicAvailabilityResponse,
  PublicClassSessionRangeResponse,
  PublicCreateReservationRequest,
  PublicBookingResult,
  PublicReservationDetail,
  CreditPackPublic,
  CustomerCreditBalance,
  CustomerPortalData,
  ModifierSelection,
  MiDescuento,
  MiPedido,
  MiTarjeta,
  PaginaDeMiCuenta,
  PaginaDeMisReservasDeClase,
  CompraDelKiosco,
} from '../types'
import {
  aplicarRenovacion, epocaDe, renovarLaPagina, soltarLaPagina, tokenDeLaPagina, type FichaNueva, type SesionEmitida, type Superficie,
} from '../lib/sesionDeCliente'
import { lectorDe } from '../state/booking'
import { tDeLaPagina } from '../i18n'

const BASE = (import.meta.env?.VITE_API_URL as string | undefined)
  || 'https://api.avoqado.io/api/v1/public'

const fallaDeSesion = (status: number, code: string, message: string, enviado: string | null | undefined) =>
  Object.assign(new Error(message), { status, data: { message, code }, enviado })

/**
 * `sesion`: la pantalla manda con la sesión de la página (`token` vacío = invitada: sigue invitada). W1, alcance A:
 * - se manda con la sesión de ESTA superficie mientras siga guardada (`tokenDeLaPagina`, UNA lectura; la renovada si otra pestaña la
 *   renovó). Si ya no está (salió en otra pestaña o página, entró otra ficha), la superficie queda sin sesión y se responde un 401 sin
 *   tocar la red;
 * - todo 401 de una llamada con sesión la cierra (codex-r3 H4);
 * - una LECTURA que se pidió en otra época de la sesión de la superficie no se publica (codex-r3 H1). Una escritura nunca se descarta;
 * - si el SERVIDOR la renueva (`x-customer-session`, S6), se guarda y la superficie sigue con la renovada. Los errores llevan `enviado`.
 * W4: `superficie` (reservas por omisión): «Mi cuenta» dentro de la tienda manda con la sesión de la TIENDA (`pedidos`), nunca con la
 * de reservas, y su 401 sólo suelta la de la tienda.
 * W6: `pideReentrarNoCierra` («Cambiar mi número»): su 401 `CUSTOMER_REAUTH_REQUIRED` sólo dice que ESTA sesión no probó un contacto
 * (sigue sirviendo para lo demás), así que el cuerpo se lee antes de soltarla (con el tope de 20 s): cualquier otro 401, o un cuerpo que
 * no llega, la suelta igual.
 */
async function request<T>(
  url: string, init?: RequestInit, sesion?: { slug: string; token?: string | null; superficie?: Superficie; pideReentrarNoCierra?: boolean },
): Promise<T> {
  const sup = sesion?.superficie ?? 'reservas'
  const leer = sesion ? lectorDe(sesion.slug, sup) : null
  const enviado = sesion?.token ? tokenDeLaPagina(sesion.slug, sup, leer!, sesion.token) : null
  const epoca = sesion ? epocaDe(sesion.slug, sup) : 0
  if (sesion?.token && !enviado) throw fallaDeSesion(401, 'CUSTOMER_SESSION_CLOSED', 'Tu sesión se cerró. Entra otra vez.', sesion.token)
  // codex-r7 H3: lo autenticado nunca espera más de 20 s (sin red o un cuerpo que no llega dicen «sin conexión», no giran).
  const res = await fetch(url, {
    ...init,
    ...(sesion?.token && !init?.signal ? { signal: conTope() } : {}),
    headers: {
      'Content-Type': 'application/json',
      'ngrok-skip-browser-warning': '1',
      ...(init?.headers ?? {}),
      ...(enviado ? { Authorization: `Bearer ${enviado}` } : {}),
    },
  })
  if (sesion && enviado && aplicarRenovacion(sesion.slug, res.headers, enviado)) renovarLaPagina(sesion.slug, sup, enviado, leer!)
  if (!res.ok) {
    // codex-r7 H3: el 401 suelta la sesión ANTES de leer el cuerpo (un cuerpo que no llega no la deja activa).
    const conCuerpo = res.status === 401 && !!sesion?.pideReentrarNoCierra
    if (res.status === 401 && sesion && enviado && !conCuerpo) soltarLaPagina(sesion.slug, sup, enviado, leer!)
    let err: any
    // hz:a71fa74a:D2: `message` es lo que pintan las pantallas, así que nunca dice «HTTP 429». Sin JSON legible (el tope de peticiones contesta
    // en texto plano; un proxy, en HTML) va el texto de la página; el 429 en JSON trae su mensaje sólo en español y también se traduce.
    try { err = await res.json() } catch { err = { message: tDeLaPagina(res.status === 429 ? 'errors.muchoMovimiento' : 'errors.generic') } }
    if (err?.code === 'RATE_LIMIT_EXCEEDED') err.message = tDeLaPagina('errors.muchoMovimiento')
    if (conCuerpo && enviado && err?.code !== 'CUSTOMER_REAUTH_REQUIRED') soltarLaPagina(sesion!.slug, sup, enviado, leer!)
    const e = Object.assign(new Error(err.message ?? 'Request failed'), { status: res.status, data: err, enviado })
    throw e
  }
  const datos = res.status === 204 ? undefined : await res.json()
  // Después de leer el cuerpo (codex-r5 E4): lo último que pudo cambiar antes de entregarlo.
  if (sesion && enviado && (init?.method ?? 'GET') === 'GET' && epocaDe(sesion.slug, sup) !== epoca) {
    throw fallaDeSesion(409, 'CUSTOMER_SESSION_CHANGED', 'Tu sesión cambió mientras cargaba.', enviado)
  }
  return datos as T
}

/**
 * La liga que el cliente abre para guardar su tarjeta en Wallet.
 *
 * `BASE` ya trae el prefijo `/api/v1/public`, asi que aqui solo cuelga la ruta.
 * El id va codificado por higiene, aunque hoy sea un cuid sin caracteres raros.
 */
export function walletPassUrl(slug: string, customerId: string): string {
  return `${BASE}/venues/${encodeURIComponent(slug)}/wallet/apple/${encodeURIComponent(customerId)}`
}

export async function getVenueInfo(slug: string): Promise<PublicVenueInfo> {
  const info: PublicVenueInfo = await request(`${BASE}/venues/${slug}/info`, { signal: conTope() })
  if (!info.specialDates?.length) return info
  return { ...info, operatingHours: { ...info.operatingHours, fechas: info.specialDates } }
}

export function getAvailability(slug: string, params: {
  date: string
  duration?: number
  partySize?: number
  productId?: string
  productIds?: string[]
  staffId?: string
  windowSemantics?: 'base'
  /**
   * Optional flow filter. Server narrows the candidate products it considers
   * when computing slots. Useful when the customer is on /clases (only show
   * class sessions) vs /citas (only show appointments). Omit for the legacy
   * unified behavior.
   */
  type?: 'class' | 'appointment'
}): Promise<PublicAvailabilityResponse> {
  const q = new URLSearchParams({ date: params.date, serviceDay: 'true' }) // hz:dfe25992:D33: la noche completa de ese día, con su madrugada
  if (params.duration) q.append('duration', String(params.duration))
  if (params.partySize) q.append('partySize', String(params.partySize))
  if (params.productId) q.append('productId', params.productId)
  if (params.productIds?.length) q.append('productIds', params.productIds.join(','))
  if (params.staffId) q.append('staffId', params.staffId)
  if (params.windowSemantics) q.append('windowSemantics', params.windowSemantics)
  if (params.type) q.append('type', params.type)
  return request(`${BASE}/venues/${slug}/availability?${q}`, { signal: conTope() }) // hz:dfe25992:D32: sin tope, «Cargando…» giraba para siempre
}

/**
 * Range-mode availability used by the date-first class-sessions listing.
 * Returns sessions across all CLASS products of the venue between dateFrom and
 * dateTo (server caps the window at +60 days). Designed for `/clases` host page.
 */
export function getClassSessionsRange(slug: string, params: {
  dateFrom: string  // YYYY-MM-DD
  dateTo?: string   // YYYY-MM-DD; defaults server-side to dateFrom + 30d
  productId?: string  // optional scope to one CLASS product
}): Promise<PublicClassSessionRangeResponse> {
  const q = new URLSearchParams({ dateFrom: params.dateFrom, type: 'class' })
  if (params.dateTo) q.append('dateTo', params.dateTo)
  if (params.productId) q.append('productId', params.productId)
  return request(`${BASE}/venues/${slug}/availability?${q}`, { signal: conTope() })
}

export function createReservation(
  slug: string,
  data: PublicCreateReservationRequest,
  /** The page's session (empty = guest, stays guest). W1 (scope A): sent with the page's session while it is still stored;
   *  if not, the page drops to guest and this rejects with a local 401 (nothing is sent). */
  token?: string,
): Promise<PublicBookingResult> {
  return request(`${BASE}/venues/${slug}/reservations`, {
    method: 'POST',
    body: JSON.stringify(data),
    signal: conTope(), // hz:ebce2124:D2: también sin sesión. Pide el SERVIDOR de hz:0f02ba7c:D5: repetirla lleva el mismo número y es la misma
  }, { slug, token })
}

/** hz:cf6cbc51:D1: lo que la cita paga hoy y en la cita. Sólo lee: no aparta ni guarda nada. */
export function cotizarCita(
  slug: string,
  data: { productIds: string[]; partySize?: number; modifierSelections?: ModifierSelection[] },
): Promise<CobroDeLaCita> {
  // Tope de 10 s (Codex D1 r3 #8): sin respuesta, «Reserva cita» deja de esperar y el SERVIDOR calcula al guardar.
  return request(`${BASE}/venues/${slug}/reservations/quote`, { method: 'POST', body: JSON.stringify(data), signal: conTope(10_000) })
}

// ==================== Slot Hold (Square countdown UX) ====================
export interface CreateHoldRequest {
  startsAt: string  // ISO 8601
  endsAt: string    // ISO 8601
  productIds?: string[]
  classSessionId?: string
  partySize?: number
  fingerprint?: string
  staffId?: string
  modifierSelections?: ModifierSelection[]
  windowSemantics?: 'base'
  /** hz:a71fa74a:D7: el número que escogió la página (`nuevoNumeroDeApartado`). Un SERVIDOR de antes lo ignora y contesta el suyo. */
  holdId?: string
}

/** cuid v1 (`c` + 24), como los del SERVIDOR. Sin `randomUUID`: falta fuera de HTTPS. */
export function nuevoNumeroDeApartado(): string {
  return 'c' + Array.from(crypto.getRandomValues(new Uint8Array(24)), b => (b % 36).toString(36)).join('')
}

export interface CreateHoldResponse {
  holdId: string
  expiresAt: string  // ISO 8601 — widget reads this to drive the countdown
  ttlSeconds: number
  /** Server-selected Staff.id when the customer chose "anyone". */
  staffId?: string
}

/** Creates a SlotHold and returns its id + expiry. The widget plumbs the
 *  holdId onto its createReservation call so the server can consume it
 *  transactionally on success. Falls back gracefully (no hold) if this 404s. */
export function createHold(
  slug: string,
  data: CreateHoldRequest,
  /**
   * 🔴 Fase 1 — obligatorio de facto cuando el negocio aprueba clientes: la ruta del hold
   * ahora pasa por el gate, y sin `Authorization` el server ve un invitado y responde
   * `CUSTOMER_AUTH_REQUIRED` — incluso a alguien YA APROBADO. Era la única llamada del widget
   * que no mandaba el token. Sigue siendo opcional porque los venues sin aprobación admiten
   * invitados, que es el caso de todos los demás.
   */
  token?: string,
): Promise<CreateHoldResponse> {
  return request(`${BASE}/venues/${slug}/reservations/hold`, {
    method: 'POST',
    body: JSON.stringify(data),
  }, { slug, token })
}

/** Releases a hold the customer no longer needs (e.g. went back to pick a
 *  different slot). Idempotent — missing hold returns 204. */
export function cancelHold(slug: string, holdId: string): Promise<void> {
  return request(`${BASE}/venues/${slug}/reservations/hold/${holdId}`, { method: 'DELETE', signal: conTope() }) // hz:341cde6e:D1: sin tope, «Reservando...» no acababa
}

/** Absolute/configured endpoint for the unload-time keepalive cleanup. */
export function holdReleaseUrl(slug: string, holdId: string): string {
  return `${BASE}/venues/${encodeURIComponent(slug)}/reservations/hold/${encodeURIComponent(holdId)}`
}

/** Kiosco: la compra de un paquete por el id de su sesión de Stripe. Sin sesión de clienta: el id es la llave (contrato §3). */
export function getPackPurchase(slug: string, sessionId: string): Promise<CompraDelKiosco> {
  return request(`${BASE}/venues/${encodeURIComponent(slug)}/pack-purchase/${encodeURIComponent(sessionId)}`)
}

export function getReservation(slug: string, cancelSecret: string, signal: AbortSignal = conTope()): Promise<PublicReservationDetail> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}`, { signal })
}

/**
 * `expectedConfirmationCode`: la reserva que la clienta VE (hz:ea4f509b:D2). Si ya cambió, el servidor contesta 409 RESERVATION_CHANGED y
 * no cancela. Repetir la misma cancelación (hz:cf6cbc51:D1) contesta «Cancelada» con lo que ya quedó.
 */
export function cancelReservation(
  slug: string,
  cancelSecret: string,
  reason?: string,
  expectedConfirmationCode?: string,
  signal?: AbortSignal,
  /** hz:6ecaa6e1:D2: las clases que el diálogo prometió devolver; si ya se devolverían menos, 409 REFUND_CHANGED y no se cancela. */
  expectedCreditsRefunded?: number,
): Promise<{
  confirmationCode: string; status: string; cancelledAt: string; depositStatus?: string | null; refundStatus?: string | null; creditsRefunded?: number
}> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason, expectedConfirmationCode, expectedCreditsRefunded }),
    signal,
  })
}

/**
 * hz:0e9fdf20:D1: la liga para pagar el anticipo que pidió el personal, o `paid` si ya estaba pagado. hz:0f02ba7c:D5: o la página de pago con
 * que nació una reserva en línea; `envio` es la marca con que regresa.
 */
export function payRequestedDeposit(
  slug: string,
  cancelSecret: string,
  body: { successUrl?: string; cancelUrl: string },
  signal?: AbortSignal,
): Promise<{ checkoutUrl?: string; paid?: true; envio?: string | null }> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/deposit/checkout`, { method: 'POST', body: JSON.stringify(body), signal })
}

export function rescheduleReservation(
  slug: string,
  cancelSecret: string,
  // Clase: cancela esta reserva y reserva la nueva en un paso (hz:ea4f509b:D2); responde la NUEVA. La liga de siempre ya la abre.
  // `expectedConfirmationCode`: la reserva que la clienta VE; si ya cambió, 409 RESERVATION_CHANGED sin tocar nada.
  // `expectedStartsAt`: la hora de la clase nueva que la clienta vio; si el negocio la movió, 409 CLASS_TIME_CHANGED.
  // `changeKey`: la llave de ESTE cambio; repetirlo con la misma tras perder la respuesta contesta la nueva que ya se hizo.
  body: { classSessionId: string; spotIds?: string[]; expectedConfirmationCode?: string; expectedStartsAt?: string; changeKey?: string },
): Promise<{ confirmationCode: string; cancelSecret?: string; status: string; startsAt: string; endsAt: string; partySize: number; spotIds: string[] }> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/reschedule`, {
    method: 'POST',
    body: JSON.stringify(body),
    // r13: siempre con plazo; al vencer, la respuesta es dudosa y la gestión lo dice (sin reenvío). `conTope` (AbortController + reloj) y
    // no `AbortSignal.timeout`: éste no existe en Safari < 16, donde cada envío fallaría.
    signal: conTope(15_000),
  })
}

// ---- Appointment reschedule (scoped by cancelSecret; excludes self server-side) ----

/** Offered slots of the SAME service for `date`, excluding the reservation being
 *  moved (so adjacent/overlapping slots show). */
export function getRescheduleAvailability(
  slug: string,
  cancelSecret: string,
  params: { date: string },
): Promise<PublicAvailabilityResponse> {
  const q = new URLSearchParams({ date: params.date, serviceDay: 'true' })
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/reschedule/availability?${q}`, { signal: conTope() })
}

/** Reserve the target appointment slot for ~10 min before confirming. */
export function createRescheduleHold(
  slug: string,
  cancelSecret: string,
  body: { startsAt: string; endsAt: string },
): Promise<CreateHoldResponse> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/reschedule/hold`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

/** Confirm an appointment reschedule to `startsAt` (consuming the hold). Sin tope a propósito (hz:dfe25992:D31): los 15 s de la clase sirven
 *  porque allá el SERVIDOR deja de guardar a los 10 s; en citas no, y diríamos «no supimos» de un cambio que sigue en curso. */
export function rescheduleAppointment(
  slug: string,
  cancelSecret: string,
  body: { startsAt: string; holdId?: string },
): Promise<{ confirmationCode: string; status: string; startsAt: string; endsAt: string }> {
  return request(`${BASE}/venues/${slug}/reservations/${cancelSecret}/reschedule`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

// ==================== Credit Packs ====================

export async function getCreditPacks(
  slug: string,
  productId?: string,
  /** hz:58b8415a:D2: la reserva que se arma; con ella cada paquete dice si llega al horario y si la paga. */
  reserva?: { startsAt: string; seats: number },
): Promise<CreditPackPublic[]> {
  const q = new URLSearchParams()
  if (productId) q.append('productId', productId)
  if (reserva) {
    q.append('startsAt', reserva.startsAt)
    q.append('seats', String(reserva.seats))
  }
  const qs = q.toString()
  const crudos: CreditPackPublic[] = await request(`${BASE}/venues/${slug}/credit-packs${qs ? `?${qs}` : ''}`)
  // hz:3a184f5b:D3: el SERVIDOR manda los precios (Decimal) como texto; comparados así, «1000» < «200». Aquí, la única entrada, pasan
  // a número, como dice el tipo.
  const packs = crudos.map(p => ({
    ...p,
    price: Number(p.price),
    items: (p.items ?? []).map(i => (i.product ? { ...i, product: { ...i.product, price: Number(i.product.price) } } : i)),
  }))
  // Se marca de qué selección es el veredicto: la página sólo lo usa para esa misma (un servidor viejo no lo manda).
  return reserva
    ? packs.map(p => ({ ...p, paraHorario: reserva.startsAt, paraLugares: reserva.seats, paraProducto: productId }))
    : packs
}

/**
 * Credit balance of the LOGGED-IN customer (Fase 0.B).
 *
 * The server now resolves the balance from the session token — never from
 * email/phone (knowing someone's email used to be enough to see and spend
 * their credits). Without a token the server answers 401
 * `CUSTOMER_AUTH_REQUIRED`; callers should skip the call for guests.
 */
export function getCustomerCredits(slug: string, params: {
  seats?: number
  productId?: string
  /** Multi-service /appointments: pass every selected productId so the server
   *  returns balances for any of them in a single round trip. Wins over
   *  `productId` when both are present. */
  productIds?: string[]
  /** hz:58b8415a:D2: el horario que se reserva; con él cada saldo trae `sirve`/`motivo` del SERVIDOR. */
  startsAt?: string
  /** En una clase: su id (el SERVIDOR usa su hora vigente y sabe si ya tiene lugar con su Ilimitado). */
  classSessionId?: string
}, token: string): Promise<CustomerCreditBalance> {
  const q = new URLSearchParams()
  if (params.seats != null) q.append('seats', String(params.seats))
  if (params.productIds && params.productIds.length > 0) {
    q.append('productIds', params.productIds.join(','))
  } else if (params.productId) {
    q.append('productId', params.productId)
  }
  if (params.classSessionId) q.append('classSessionId', params.classSessionId)
  else if (params.startsAt) q.append('startsAt', params.startsAt)
  return request<CustomerCreditBalance>(`${BASE}/venues/${slug}/credit-packs/balance?${q}`, undefined, { slug, token }).then(r =>
    // Se marca de qué selección es el veredicto (horario y lugares que pidió ESTA página): `cubreLugares` sólo lo usa para la misma.
    params.startsAt && params.seats != null
      ? {
          ...r,
          purchases: r.purchases.map(p => ({
            ...p,
            itemBalances: p.itemBalances.map(b => ({ ...b, paraHorario: params.startsAt, paraLugares: params.seats })),
          })),
        }
      : r,
  )
}

/**
 * Fase 0.B: with a session token the purchase is bound to THAT customer
 * (server puts `customerId` in the Stripe metadata and fulfills by id, never
 * by the email typed in the form). Guests (no token) still buy by contact.
 */
export function createPackCheckout(slug: string, packId: string, data: {
  email?: string; phone?: string; successUrl: string; cancelUrl: string
  /** hz:cc60a312:D1: la clase que se está confirmando; el SERVIDOR coteja su hora actual con la vigencia del paquete. */
  paraLaClase?: string
  /** hz:79185340:D6: lo que la clienta VIO en la tarjeta que tocó (`queVioAlPagar`); si el paquete ya es otro, 409 `KIOSK_PACK_CHANGED`. */
  shown?: { priceCents: number; validityDays: number | null; startsOnFirstClass?: boolean; version?: string }
}, token?: string | null): Promise<{ checkoutUrl: string }> {
  // D656 (codex-r2): también la invitada (sin token) corta a los 20 s, cuerpo incluido: mientras responde, el candado de compra de la
  // página está tomado y una petición colgada no puede dejar muertos los «Comprar» del negocio.
  return request(`${BASE}/venues/${slug}/credit-packs/${packId}/checkout`, {
    method: 'POST',
    body: JSON.stringify(data),
    signal: conTope(),
  }, { slug, token })
}

// ==================== Customer Portal ====================

/**
 * Fase 0.B — "can this customer create a reservation here?" Composed by the
 * server in this order: PLAN (venue has RESERVATIONS·PRO) → PUBLIC_BOOKING_OFF
 * (venue turned public booking off) → APPROVAL (Fase 1: per-customer approval).
 * `blockedBy` is the FIRST one that fails. Present on login / register /
 * otp-verify / portal responses; optional because older servers omit it.
 */
export interface BookingAccess {
  status: 'APPROVED' | 'PENDING' | 'REJECTED'
  canCreateReservation: boolean
  blockedBy?: 'PLAN' | 'PUBLIC_BOOKING_OFF' | 'APPROVAL'
}

export interface AuthResponse {
  token: string
  customer: {
    id: string
    firstName: string | null
    lastName: string | null
    email: string | null
    phone: string | null
  }
  bookingAccess?: BookingAccess
}

export function customerLogin(slug: string, data: { email: string; password: string }): Promise<AuthResponse> {
  return request(`${BASE}/venues/${slug}/customer/login`, {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

/**
 * Entrar nunca gira para siempre: sin respuesta en 20 s se corta y la pantalla dice «Sin conexión». Repetir no duplica nada: un
 * código ya usado se rechaza y una ficha nueva repetida encuentra la que ya se creó (S7).
 */
function conTope(ms = 20_000): AbortSignal {
  const c = new AbortController()
  setTimeout(() => c.abort(), ms)
  return c.signal
}

export function requestOtp(slug: string, data: { phone?: string; email?: string }): Promise<{ ok: true }> {
  return request(`${BASE}/venues/${slug}/auth/otp/request`, { method: 'POST', body: JSON.stringify(data), signal: conTope() })
}

/**
 * W2 (S7): entrar a la sesión ÚNICA con el código. Sin ficha con ese contacto, el SERVIDOR no crea nada y devuelve la prueba para
 * preguntar «¿Ya eres cliente?». `vincular` = la prueba del PRIMER contacto: se liga a la ficha que encuentre éste. No activa
 * reservas (el SERVIDOR lo hace al reservar o abrir el portal).
 */
export function verifyOtp(
  slug: string,
  data: { phone?: string; email?: string; code: string; vincular?: string },
): Promise<SesionEmitida | FichaNueva> {
  return request(`${BASE}/venues/${slug}/auth/otp/verify`, {
    method: 'POST',
    body: JSON.stringify({ ...data, purpose: 'SESSION', alNoEncontrar: 'PREGUNTAR' }),
    signal: conTope(),
  })
}

/** W2 (S7): Google. Un correo que Google no da por suyo responde 409 `GOOGLE_EMAIL_NOT_TRUSTED` y el código ya va a ese correo. */
export function entrarConGoogle(slug: string, data: { idToken: string; vincular?: string }): Promise<SesionEmitida | FichaNueva> {
  return request(`${BASE}/venues/${slug}/auth/google`, {
    method: 'POST',
    body: JSON.stringify({ ...data, alNoEncontrar: 'PREGUNTAR' }),
    signal: conTope(),
  })
}

/** W2 (S7): «No, es mi primera vez». La identidad sale sólo de la prueba firmada; `firstName` es obligatorio en la tienda (14-oct). */
export function crearFichaNueva(slug: string, data: { pruebaPendiente: string; firstName: string }): Promise<SesionEmitida> {
  return request(`${BASE}/venues/${slug}/auth/session/nueva-ficha`, { method: 'POST', body: JSON.stringify(data), signal: conTope() })
}

export function getCustomerPortal(slug: string, token: string, superficie: Superficie = 'reservas'): Promise<CustomerPortalData> {
  return request(`${BASE}/venues/${slug}/customer/portal`, {
    signal: conTope(), // codex-r1 #5: recién entrada, «Mi cuenta» no gira para siempre
  }, { slug, token, superficie })
}

/**
 * Task 10: las reservas de clase de la clienta en la MISMA ventana que el horario (`dateFrom`/`dateTo` iguales a los del rango): una
 * página de 100; para todas, se sigue `nextCursor`. Un SERVIDOR viejo responde 404: el horario sólo se queda sin marcas.
 */
export function getMisReservasDeClase(
  slug: string,
  params: { dateFrom: string; dateTo: string; cursor?: string },
  token: string,
): Promise<PaginaDeMisReservasDeClase> {
  const q = new URLSearchParams({ dateFrom: params.dateFrom, dateTo: params.dateTo })
  if (params.cursor) q.append('cursor', params.cursor)
  return request(`${BASE}/venues/${slug}/customer/class-reservations?${q}`, undefined, { slug, token })
}

// W4 (S13): las páginas siguientes de «Mi cuenta» (el portal trae la primera de cada una) y «Guardar en mi cuenta».
const pagina = <T>(lista: string) => (slug: string, token: string, cursor: string, superficie: Superficie = 'reservas') =>
  request<PaginaDeMiCuenta<T>>(`${BASE}/venues/${slug}/customer/${lista}?cursor=${encodeURIComponent(cursor)}`, { signal: conTope() }, { slug, token, superficie })
export const listarMisPedidos = pagina<MiPedido>('orders')
export const listarMisTarjetas = pagina<MiTarjeta>('gift-cards')
export const listarMisDescuentos = pagina<MiDescuento>('discounts')

/** 409 `GIFT_CARD_ALREADY_SAVED` = de otra clienta; 404 = código que no es de una tarjeta viva de este negocio. No mueve saldo. */
export function guardarTarjeta(slug: string, token: string, code: string, superficie: Superficie = 'reservas'): Promise<{ giftCardId: string; last4: string; saldo: number }> {
  return request(`${BASE}/venues/${slug}/customer/gift-cards/claim`, { method: 'POST', body: JSON.stringify({ code }), signal: conTope() }, { slug, token, superficie })
}

/**
 * W6 (S8): «Cambiar mi número». El código va por WhatsApp al número NUEVO. 401 `CUSTOMER_REAUTH_REQUIRED` = esta sesión no probó un
 * contacto (token de reservas de hoy o contraseña): «Entra otra vez para cambiar tu número», sin cerrarla.
 */
export function pedirCambioDeNumero(slug: string, token: string, phone: string, superficie: Superficie = 'reservas'): Promise<{ ok: true }> {
  return request(`${BASE}/venues/${slug}/customer/phone/request`, { method: 'POST', body: JSON.stringify({ phone }), signal: conTope() },
    { slug, token, superficie, pideReentrarNoCierra: true })
}

/**
 * W6 (S8): confirma el código y responde la sesión de REEMPLAZO (versión nueva: todas las de antes de esa ficha dejan de valer). 409
 * `TELEFONO_DE_OTRA_FICHA` = el número es de otra ficha y no se movió nada.
 */
export function confirmarCambioDeNumero(
  slug: string, token: string, phone: string, code: string, superficie: Superficie = 'reservas',
): Promise<SesionEmitida> {
  return request(`${BASE}/venues/${slug}/customer/phone/verify`, { method: 'POST', body: JSON.stringify({ phone, code }), signal: conTope() },
    { slug, token, superficie, pideReentrarNoCierra: true })
}

export function updateCustomerProfile(slug: string, token: string, data: {
  firstName?: string; lastName?: string
}): Promise<{ customer: AuthResponse['customer'] }> {
  return request(`${BASE}/venues/${slug}/customer/profile`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }, { slug, token })
}

/**
 * 🔴 Se decide por user-agent y se ofrece SIEMPRE la salida al otro sistema. La
 * detección falla en tablets raras y navegadores con user-agent modificado; sin la
 * liga de escape, ese cliente se queda sin forma de guardar su tarjeta.
 *
 * Ante la duda gana iPhone: es el camino que ya funciona en producción.
 */
export function esAndroid(ua: string): boolean {
  return /android/i.test(ua) && !/windows phone/i.test(ua)
}

export function googleWalletPassUrl(slug: string, customerId: string): string {
  return `${BASE}/venues/${encodeURIComponent(slug)}/wallet/google/${encodeURIComponent(customerId)}`
}
