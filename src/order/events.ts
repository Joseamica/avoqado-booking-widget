// Eventos públicos de `<avoqado-order>` (la página del negocio los escucha). Los de reservas no se renombran.
import { abrirSuPagina } from '../lib/recuadro'
import type { CreatedOrder, OnlineOrderStatus, Tracking } from './types'

export const ORDER_CREATED = 'avoqado:pedido-creado'
export interface OrderCreatedDetail { orderNumber: string; trackingToken: string; trackingUrl: string }

/** Espejo de `ORDERING_STOREFRONT_BASE_URL` del servidor: en un host `pedidos.*` (staging incluido) se usa el propio origen. */
export const storefront = () => (location.hostname.startsWith('pedidos.') ? location.origin : 'https://pedidos.avoqado.io')

/**
 * hz:dfe25992:D26: la tienda pegada en un recuadro (así lo encierra Wix) sólo enseña la carta: la página de pago no abre ahí dentro. Tocar un
 * producto, un paquete o `cuenta` abre la página de la tienda ya en eso, y el carrito nace allá. `false`: no es un recuadro, o el sitio no deja.
 */
export const abrirEnSuPagina = ({ slug, locale }: { slug: string; locale: string }, que: string): boolean =>
  abrirSuPagina(slug, `?abrir=${encodeURIComponent(que)}`, locale, storefront())

/** La página de seguimiento de un pedido (la misma liga del correo y del evento de creado). */
export const trackingUrl = (slug: string, trackingToken: string): string =>
  `${storefront()}/${encodeURIComponent(slug)}/pedido/${encodeURIComponent(trackingToken)}`

export function emitOrderCreated(target: EventTarget, slug: string, order: Pick<CreatedOrder, 'orderNumber' | 'trackingToken'>): void {
  const detail: OrderCreatedDetail = {
    orderNumber: order.orderNumber,
    trackingToken: order.trackingToken,
    trackingUrl: trackingUrl(slug, order.trackingToken),
  }
  target.dispatchEvent(new CustomEvent(ORDER_CREATED, { detail, bubbles: true, composed: true }))
}

/** hz:16b4e757:D4: del seguimiento volvió al menú («Pedir algo más»): la barra de la página hospedada deja de ser la de ese pedido. */
export const emitMenuAbierto = (target: EventTarget): void =>
  void target.dispatchEvent(new CustomEvent('avoqado:menu-abierto', { bubbles: true, composed: true }))

/** La tienda ya sabe el nombre real del restaurante (llegó `/info`): la página hospedada lo pone en su título. */
export const STORE_LOADED = 'avoqado:tienda-cargada'
export interface StoreLoadedDetail { slug: string; name: string }

export function emitStoreLoaded(target: EventTarget, detail: StoreLoadedDetail): void {
  target.dispatchEvent(new CustomEvent(STORE_LOADED, { detail, bubbles: true, composed: true }))
}

/**
 * W4 (P2-6): el seguimiento (o el aviso del menú) vio que un folio cambió entre dos lecturas (pagado, vencido, cancelado…). «Mi cuenta»
 * de ese negocio, en cualquier elemento de la página, se vuelve a leer. Sale del host (o del documento) y llega al documento.
 */
export const FOLIO_CAMBIO = 'avoqado:folio-cambio'
export interface FolioCambioDetail { slug: string; trackingToken: string; status: OnlineOrderStatus; paid: boolean }

/**
 * Avisa sólo si `antes` existe y cambió su estado, su «pagado», su espera (hz:be9ff982:D1: venció, o ya llegó) o su devolución; la primera lectura
 * no es un cambio.
 */
export function avisarSiCambio(target: EventTarget | null, slug: string, trackingToken: string, antes: Tracking | null, ahora: Tracking): void {
  const dice = (r: Tracking) => [r.status, !!r.paid, r.alLlegar?.vencido, r.refund?.status, !!r.refundedAt].join()
  if (!antes || dice(antes) === dice(ahora)) return
  const detail: FolioCambioDetail = { slug, trackingToken, status: ahora.status, paid: !!ahora.paid }
  ;(target ?? document).dispatchEvent(new CustomEvent(FOLIO_CAMBIO, { detail, bubbles: true, composed: true }))
}
