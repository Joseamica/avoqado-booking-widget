import type { CreateOrderBody, CreatedCardOrder, CreatedOrder, EleccionDeBeneficios, GuardadoVista, Menu, MenuDeLaRed, Quote, QuoteItem, StoreInfo, Tracking, TrackingResponse } from './types'
import type { PagadoAlLlegar } from '../types'
import { aplicarRenovacion, soltarLaPagina, type SesionEmitida } from '../lib/sesionDeCliente'
import { loadSession } from './session'

export const API_BASE: string =
  (import.meta.env?.VITE_API_URL as string | undefined) || 'https://api.avoqado.io/api/v1/public'

/** Lo más que un envío puede ir en camino: después, el navegador lo corta. */
export const TIMEOUT_MS = 15_000

/**
 * Un error de la API con las dos formas del servidor unidas: la pública `{success:false, code, error, details}` y la global
 * `{message, code?, details?}`. `network` = no hubo respuesta usable (sin red, 15 s sin respuesta): el desenlace es desconocido.
 * `final` = el servidor dejó GUARDADO ese rechazo (`final: true` en el cuerpo): con esa llave nunca cambiará. Sin la marca, un 404
 * (p. ej. el slug cambió un rato) no dice nada del pedido: la llave se conserva.
 */
export class ApiError extends Error {
  status: number
  code?: string
  details?: unknown
  network: boolean
  final: boolean

  constructor(message: string, status: number, code?: string, details?: unknown, network = false, final = false) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.network = network
    this.final = final
  }
}

const offline = () => new ApiError('Sin conexión', 0, undefined, undefined, true)

/**
 * Los GET no llevan cabeceras propias (petición simple: sin preflight en cada sondeo); un POST con cuerpo lleva
 * `Content-Type: application/json`. Devuelve el JSON tal cual (sin desenvolver `data`).
 */
export async function send<T>(
  path: string,
  opts: {
    method?: 'POST'; body?: unknown; headers?: Record<string, string>; sesion?: { slug: string; token: string }
    /** `false`: el 401 puede no ser de sesión (`PHONE_VERIFICATION_REQUIRED`): se lee el cuerpo y quien llama decide si la suelta. */
    soltarAntes?: boolean
  } = {},
): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    let res: Response
    try {
      res = await fetch(API_BASE + path, {
        method: opts.method ?? 'GET',
        headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: ctrl.signal,
      })
    } catch {
      throw offline()
    }
    // W1: una sesión de más de un día regresa renovada en `x-customer-session` (también en una respuesta de error).
    if (opts.sesion) aplicarRenovacion(opts.sesion.slug, res.headers, opts.sesion.token)
    // codex-r8 H4: el 401 suelta la sesión ANTES de leer el cuerpo, como reservas y portal (un cuerpo que no llega no la deja activa).
    const { slug, token } = opts.sesion ?? {}
    if (res.status === 401 && slug && token && opts.soltarAntes !== false) soltarLaPagina(slug, 'pedidos', token, () => loadSession(slug))
    const body: any = await res.json().catch(() => null)
    // Un 2xx sin JSON legible (portal cautivo, lectura abortada) no dice qué pasó: se trata como sin red.
    if (res.ok) {
      if (body === null) throw offline()
      return body as T
    }
    const code = body?.code ?? (res.status === 429 ? 'RATE_LIMIT_EXCEEDED' : undefined)
    throw new ApiError(body?.error ?? body?.message ?? `HTTP ${res.status}`, res.status, code, body?.details, false, body?.final === true)
  } finally {
    clearTimeout(timer)
  }
}

export const ordering = (slug: string) => `/venues/${encodeURIComponent(slug)}/ordering`
export const data = <T>(p: Promise<{ data: T }>) => p.then(r => r.data)

export const getInfo = (slug: string) => data(send<{ data: StoreInfo }>(`${ordering(slug)}/info`))

/**
 * Los precios de `paquetes` son Decimal en el SERVIDOR y llegan como TEXTO («"1000"»; el resto de la carta ya llega en número). Se vuelven
 * número AQUÍ, donde entra la carta: de aquí en adelante (la carta, el precio por sesión, el carrito guardado) todo precio es `number`.
 */
export const leerMenu = ({ paquetes, ...carta }: MenuDeLaRed): Menu =>
  paquetes
    ? {
        ...carta,
        paquetes: paquetes.map(p => ({
          ...p, price: Number(p.price), items: p.items.map(i => ({ ...i, product: { ...i.product, price: Number(i.product.price) } })),
        })),
      }
    : carta

/** Con `salida` (hz:a5bfc2b4:D1), la carta de la hora en que sale de esa clase: sólo para la dueña de la reserva. */
export const getMenu = (slug: string, salida?: { codigo: string; token: string }) =>
  data(send<{ data: MenuDeLaRed }>(
    `${ordering(slug)}/menu${salida ? `?salida=${encodeURIComponent(salida.codigo)}` : ''}`,
    salida && { headers: { Authorization: `Bearer ${salida.token}` }, sesion: { slug, token: salida.token } },
  )).then(leerMenu)

/**
 * W3 (S10): con la sesión de la página (`token`) la cotización trae sus beneficios y aplica lo elegido. `salida`: el código de su reserva.
 * `usarPaquetes` (hz:a5bfc2b4:D1): y cubre lo que ya pagó en un paquete; los paquetes son de una cuenta: sin sesión no se pide.
 */
export const quote = (slug: string, items: QuoteItem[], opts: { token?: string | null; beneficios?: EleccionDeBeneficios; salida?: string } = {}) =>
  data(
    send<{ data: Quote }>(`${ordering(slug)}/quote`, {
      method: 'POST',
      body: {
        items, ...(opts.token ? { usarPaquetes: true } : {}),
        ...(opts.token && opts.beneficios && Object.keys(opts.beneficios).length ? { beneficios: opts.beneficios } : {}),
        ...(opts.salida ? { salidaCodigo: opts.salida } : {}),
      },
      ...(opts.token ? { headers: { Authorization: `Bearer ${opts.token}` }, sesion: { slug, token: opts.token } } : {}),
    }),
  )

/**
 * 201 al crear, 200 si es una repetición de la misma llave: `data.replay` lo dice. Con tarjeta (fase 2) no hay token (no se pide
 * el código) ni `Authorization`, y la respuesta es el borrador con su `checkoutUrl`.
 */
export const createOrder = (slug: string, body: CreateOrderBody, opts: { idempotencyKey: string; token?: string }) =>
  data(
    send<{ data: CreatedOrder | CreatedCardOrder }>(`${ordering(slug)}/orders`, {
      method: 'POST',
      body,
      headers: { 'Idempotency-Key': opts.idempotencyKey, ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
      ...(opts.token ? { sesion: { slug, token: opts.token } } : {}),
      // Regresión de la r9a: sólo el pedido de «Nadie» sin teléfono puede recibir `PHONE_VERIFICATION_REQUIRED` con una sesión válida;
      // ése lee el cuerpo (tope de 15 s) y `doSubmit` suelta la sesión si el 401 no es de teléfono. Los demás, antes del cuerpo.
      soltarAntes: !!body.customer.phone,
    }),
  )

/**
 * hz:16b4e757:D4: cómo terminó un pedido cuya respuesta se perdió. `CERRADO`: no se creó y con esa llave ya nunca se crea. `EXISTE`: su
 * seguimiento; con tarjeta, el estado del borrador y su página de pago. Si el banco no da la página, 502 `CARD_PROVIDER_UNAVAILABLE`.
 */
export type Desenlace =
  | { estado: 'CERRADO' }
  | {
      estado: 'EXISTE'; trackingToken: string; orderNumber: string; guardado?: true; status?: string; checkoutUrl?: string
      /** hz:be9ff982:D1: pagado (o confirmándose) y espera a que llegue, como en el seguimiento. */
      alLlegar?: PagadoAlLlegar
    }
export const resolveOrder = (slug: string, idempotencyKey: string) =>
  data(send<{ data: Desenlace }>(`${ordering(slug)}/orders/resolve`, { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey } }))

/** Un pedido guardado (pagar al llegar) que todavía no llega a caja responde `{ guardado }`; tras «Ya llegó», el seguimiento de hoy. */
export const getTracking = (slug: string, trackingToken: string) =>
  data(send<{ data: TrackingResponse }>(`${ordering(slug)}/orders/${encodeURIComponent(trackingToken)}`))

/** Un guardado responde su vale ya cancelado (`{ guardado }`); una cuenta ya nacida, sólo `{ status }` (nunca un `Tracking` completo). */
export const cancelOrder = (slug: string, trackingToken: string) =>
  data(
    send<{ data: { guardado: GuardadoVista } | { status: string } }>(`${ordering(slug)}/orders/${encodeURIComponent(trackingToken)}/cancel`, {
      method: 'POST',
    }),
  )

/**
 * Fase 2: el comensal volvió de Stripe sin pagar. Nunca cancela un pedido: suelta la página de pago y responde lo mismo que el
 * seguimiento (`PAYMENT_NOT_COMPLETED`, o el estado del pedido si otra pestaña ya pagó).
 */
export const abandonPayment = (slug: string, trackingToken: string) =>
  data(send<{ data: Tracking }>(`${ordering(slug)}/orders/${encodeURIComponent(trackingToken)}/abandon-payment`, { method: 'POST' }))

// El OTP vive fuera de /ordering y responde sin `success`/`data`.
const otp = (slug: string) => `/venues/${encodeURIComponent(slug)}/auth/otp`

export async function requestOrderingOtp(slug: string, phone: string): Promise<void> {
  await send(`${otp(slug)}/request`, { method: 'POST', body: { phone } })
}

/**
 * W2: el código de «Mi equipo» entrega la sesión ÚNICA (S7, `purpose: 'SESSION'`), la misma de «Mi cuenta» y reservas. Sin
 * `alNoEncontrar`: un teléfono sin ficha la crea como hoy (el pedido está esperando; «¿Ya eres cliente?» vive en «Entrar»).
 */
export const verifyOrderingOtp = (slug: string, phone: string, code: string) =>
  send<SesionEmitida>(`${otp(slug)}/verify`, { method: 'POST', body: { phone, code, purpose: 'SESSION' } })
