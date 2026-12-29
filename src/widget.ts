import { render, h } from 'preact'
import App from './App'
import { PortalApp } from './components/PortalApp'
import { BookButtonApp } from './components/BookButtonApp'
import { CompraConfirmada } from './components/CompraConfirmada'
import type { WidgetProps } from './types'
import { createShadowContainer, readCommonAttrs, venueDe } from './shared-styles'
import { AvisoDelPaquete } from './components/ui/AvisoDelPaquete'
import { OrderApp } from './order/components/OrderApp'
import { OrderStoreContext, createOrderStore, type OrderStore } from './order/store'
import { modoDeSalida, urlDeSalida } from './order/salida'
import { leerSesion } from './lib/sesionDeCliente'
import { createT, fijarIdioma } from './i18n'

// ==================== <avoqado-booking> ====================
// Full all-in-one widget (booking flow + portal + credit packs)

/**
 * hz:nube0000:na4160b6: el estado del widget (negocio, paso, sesión de la clienta) es UNO para toda la página. Con dos
 * `<avoqado-booking>` de dos negocios, el segundo pisaba al primero (nombre, encabezado y sesión). Hasta que el estado sea
 * por instancia, el primero que entra manda y uno de OTRO negocio no se monta: enseña la liga a su página de reservas.
 * ponytail: un negocio por página; el estado por instancia (o el iframe de la Fase 2) lo quitaría.
 */
const widgetsDeReservas = new Set<AvoqadoBookingWidget>()
function negocioQueMandaEnLaPagina(): string | null {
  for (const w of widgetsDeReservas) if (w.isConnected) return venueDe(w)
  return null
}

class AvoqadoBookingWidget extends HTMLElement {
  private _container: HTMLDivElement | null = null
  private _cedido = false
  /** ¿BookingFlow ya está oyendo? */
  private _oye = false
  /**
   * hz:05efe1a4:D4: lo último que se pidió (cuenta, paquetes, reservación) cuando nadie oía; se entrega una vez, al montar. Si
   * widget.js todavía no llega, `public/index.html` lo deja aquí: por eso va con `declare`, un valor inicial lo borraría.
   */
  declare _pedido?: CustomEvent

  constructor() {
    super()
    this.addEventListener('_avq_listo', () => {
      this._oye = true
      const pedido = this._pedido
      this._pedido = undefined
      if (pedido) this.dispatchEvent(pedido)
    })
  }

  private _pide(tipo: string, detail?: unknown) {
    const pedido = new CustomEvent(tipo, { bubbles: false, detail })
    if (this._oye) this.dispatchEvent(pedido)
    else this._pedido = pedido
  }

  static get observedAttributes() {
    return ['venue', 'locale', 'theme', 'accent-color', 'mode', 'service-id', 'button-text', 'flow-type', 'hide-venue-header', 'hide-chat-fab', 'show-identity']
  }

  connectedCallback() {
    const { container } = createShadowContainer(this)
    this._container = container
    widgetsDeReservas.add(this)
    this._render()
  }

  disconnectedCallback() {
    widgetsDeReservas.delete(this)
    this._oye = false
    if (this._container) render(null, this._container)
    // Si mandaba éste, el que seguía (y estaba cedido) ya puede montarse.
    for (const w of widgetsDeReservas) if (w._cedido) w._render()
  }

  attributeChangedCallback(atributo: string) {
    if (!this._container) return
    // Cambió el negocio que manda: primero ceden los demás, para que la reserva del anterior no siga abierta debajo de la nueva.
    if (atributo === 'venue') for (const w of widgetsDeReservas) if (w !== this) w._render()
    this._render()
  }

  open() { this.dispatchEvent(new CustomEvent('_avq_open', { bubbles: false })) }
  close() { this.dispatchEvent(new CustomEvent('_avq_close', { bubbles: false })) }
  /** Open the customer portal (sign in / sign up / account). Used by the
   *  hosted page top-nav "Mi Cuenta" link so the host doesn't need to reach
   *  into the widget's internal state. */
  showAccount() { this._pide('_avq_show_account') }
  /** Open the credit-packs picker modal. Used by the hosted page's top-nav
   *  "Comprar créditos" button so the customer can buy a pack without
   *  scrolling to the inline banner. The widget renders a modal listing
   *  every available pack and hands off to the existing CheckoutModal on
   *  pick. */
  showCreditPacks() { this._pide('_avq_show_credit_packs') }
  /** Open the Manage Booking screen for a specific reservation. Used by the
   *  hosted page when the URL has `?manage=<cancelSecret>` (e.g. from the
   *  reminder email CTA) so the customer lands directly in their booking
   *  detail instead of having to find it manually. */
  showManageBooking(cancelSecret: string) {
    this._pide('_avq_show_manage', { cancelSecret })
  }
  /** D684a: close «Tu Reservación» (and forget the saved reservation) before the host navigates to another tab. No-op elsewhere. */
  leaveManageBooking() { this.dispatchEvent(new CustomEvent('_avq_leave_manage', { bubbles: false })) }

  private getProps(): WidgetProps {
    const common = readCommonAttrs(this)
    // Whitelist accepted flow types — anything else (including missing attr or
    // typos) collapses to 'unified' so unknown values can never break rendering.
    const rawFlowType = this.getAttribute('flow-type')
    const flowType: WidgetProps['flowType'] =
      rawFlowType === 'appointments' || rawFlowType === 'classes' ? rawFlowType : 'unified'
    return {
      ...common,
      mode: (this.getAttribute('mode') ?? 'inline') as 'inline' | 'button' | 'popup',
      serviceId: this.getAttribute('service-id') ?? undefined,
      buttonText: this.getAttribute('button-text') ?? undefined,
      flowType,
      hideVenueHeader: this.getAttribute('hide-venue-header') === 'true',
      hideChatFab: this.getAttribute('hide-chat-fab') === 'true',
      showIdentity: this.getAttribute('show-identity') === 'true',
      hostElement: this,
    }
  }

  private _render() {
    if (!this._container) return
    const venue = venueDe(this)
    const manda = negocioQueMandaEnLaPagina()
    this._cedido = manda !== null && manda !== venue
    if (this._cedido) {
      // Sin readCommonAttrs: ligaría la sesión de la clienta a ESTE negocio y le quitaría la suya al que manda.
      const t = createT(this.getAttribute('locale') === 'en' ? 'en' : 'es')
      render(
        // hz:8c06746c:D2: si aquí fue donde compró, se lo dice aunque estas reservas no se monten (codex r3 #3).
        h('div', null, h('div', { class: 'avq-root', 'data-avq-theme': this.getAttribute('theme') ?? 'light' }, h(AvisoDelPaquete, { venue, t })), h('p', { style: { margin: 0, padding: '16px', fontSize: '15px', lineHeight: 1.5 } },
          t('widget.otroNegocioEnLaPagina'), ' ',
          h('a', { href: `https://book.avoqado.io/${encodeURIComponent(venue)}`, target: '_blank', rel: 'noopener' }, t('widget.abrirSuPagina')))),
        this._container,
      )
      return
    }
    render(h(App, this.getProps()), this._container)
  }
}

// ==================== <avoqado-portal> ====================
// Standalone customer portal (login/register/account dashboard)

class AvoqadoPortalWidget extends HTMLElement {
  private _container: HTMLDivElement | null = null

  static get observedAttributes() {
    return ['venue', 'locale', 'theme', 'accent-color']
  }

  connectedCallback() {
    const { container } = createShadowContainer(this)
    this._container = container
    this._render()
  }

  disconnectedCallback() {
    if (this._container) render(null, this._container)
  }

  attributeChangedCallback() {
    if (this._container) this._render()
  }

  private _render() {
    if (!this._container) return
    const common = readCommonAttrs(this)
    render(h(PortalApp, { ...common, hostElement: this }), this._container)
  }
}

// ==================== <avoqado-book-button> ====================
// Button that opens a modal with the full booking flow

class AvoqadoBookButton extends HTMLElement {
  private _container: HTMLDivElement | null = null

  static get observedAttributes() {
    return ['venue', 'locale', 'theme', 'accent-color', 'button-text', 'service-id']
  }

  connectedCallback() {
    const { container } = createShadowContainer(this)
    this._container = container
    this._render()
  }

  disconnectedCallback() {
    if (this._container) render(null, this._container)
  }

  attributeChangedCallback() {
    if (this._container) this._render()
  }

  private _render() {
    if (!this._container) return
    const common = readCommonAttrs(this)
    render(h(BookButtonApp, {
      ...common,
      buttonText: this.getAttribute('button-text') ?? undefined,
      serviceId: this.getAttribute('service-id') ?? undefined,
      hostElement: this,
    }), this._container)
  }
}

// ==================== <avoqado-order> ====================
// Tienda de pedidos en línea. Lee sus atributos SIN `readCommonAttrs`: ésa reapunta la sesión de reservas al venue y una
// tienda junto a un <avoqado-booking> de otro negocio se la movería. Cada elemento tiene su propio OrderStore.

class AvoqadoOrderWidget extends HTMLElement {
  private _container: HTMLDivElement | null = null
  private store: OrderStore | null = null
  private storeKey = ''
  /** hz:a5bfc2b4:D1: `?salida=` de la página de la tienda. Se lee al entrar: crear el pedido cambia la barra y la tienda sigue siendo ésta. */
  private salida: string | null = null

  static get observedAttributes() {
    return ['venue', 'locale', 'theme', 'accent-color', 'tracking', 'channel']
  }

  connectedCallback() {
    // Moverlo de lugar lo desconecta y lo vuelve a conectar: la sombra ya existe.
    if (!this._container) this._container = createShadowContainer(this).container
    this.salida = modoDeSalida(new URL(window.location.href))
    this._render()
  }

  /** La tienda normal, sin `?salida=` en la barra (recargar ya no regresa a la salida). */
  private _verTienda = () => {
    this.salida = null
    const url = new URL(window.location.href)
    url.searchParams.delete('salida')
    window.history.replaceState(window.history.state, '', url)
    this._render()
  }

  /** De regreso en la carta de su salida: la barra deja el seguimiento del pedido que canceló (recargar regresa aquí, no a ése). */
  private _verSalida = () => window.history.replaceState(window.history.state, '', urlDeSalida(this.salida!))

  disconnectedCallback() {
    if (this._container) render(null, this._container)
    this.store?.dispose()
    this.store = null
  }

  attributeChangedCallback() {
    if (this._container && this.isConnected) this._render()
  }

  private _render() {
    const container = this._container
    if (!container) return
    const venue = venueDe(this)
    const locale = this.getAttribute('locale') === 'en' ? 'en' : 'es'
    fijarIdioma(locale)
    const tracking = this.getAttribute('tracking') || null
    const channel = this.getAttribute('channel') === 'qr' ? 'QR' : 'LINK'
    // Fase 2: de regreso de Stripe (lo pone la página hospedada desde `?pago`). Sólo cuenta al crear la tienda de ese pedido.
    const pago = this.getAttribute('pago')
    const salida = tracking ? null : this.salida
    // Otro negocio, idioma o pedido = otra tienda (el carrito sigue guardado por negocio).
    const key = `${venue}|${locale}|${tracking ?? ''}|${channel}|${salida ?? ''}`
    if (!this.store || key !== this.storeKey) {
      this.store?.dispose()
      this.store = venue
        ? createOrderStore(venue, {
            locale, trackingToken: tracking, host: this, channel,
            abrir: this.getAttribute('abrir'),
            paymentReturn: !tracking || !pago ? null : pago === 'cancelado' ? 'cancelled' : 'returned',
            salida: salida ? { codigo: salida, verTienda: this._verTienda, verSalida: this._verSalida } : null,
          })
        : null
      this.storeKey = key
      this.removeAttribute('abrir') // sólo la primera vez: cambiar el idioma no lo vuelve a abrir
    }
    if (!this.store) return void render(null, container)
    container.setAttribute('data-avq-theme', this.getAttribute('theme') ?? 'light')
    render(
      h(OrderStoreContext.Provider, { value: this.store }, h(OrderApp, { key, accentColor: this.getAttribute('accent-color') ?? undefined })),
      container,
    )
  }
}

// ==================== <avoqado-compra> ====================
// Kiosco: la página del celular tras pagar un paquete (`book.avoqado.io/<negocio>/compra`). La monta `public/index.html`, que
// ya quitó `?s=` de la barra y le pasa el id de la sesión de Stripe en `sesion`.

class AvoqadoCompraWidget extends HTMLElement {
  private _container: HTMLDivElement | null = null

  connectedCallback() {
    if (!this._container) this._container = createShadowContainer(this).container
    render(h(CompraConfirmada, { venue: venueDe(this), sesion: this.getAttribute('sesion') }), this._container)
  }

  disconnectedCallback() {
    if (this._container) render(null, this._container)
  }
}

// ==================== La sesión, para la página del QR de llegada ====================
//
// Asistencia verificada (Codex r3 #5): la página del QR (`public/index.html`) es JS suelto y no ve el respaldo EN MEMORIA de
// la sesión (cuando el navegador no deja guardar nada). Se le presta el MISMO lector del portal: sólo devuelve el token del
// negocio que se pide, nunca otra cosa.
;(window as unknown as { __avqTokenDeSesion?: (slug: string) => string | null }).__avqTokenDeSesion = (slug: string) =>
  leerSesion(slug)?.token ?? null

// ==================== Register custom elements ====================

if (!customElements.get('avoqado-booking')) {
  customElements.define('avoqado-booking', AvoqadoBookingWidget)
}
if (!customElements.get('avoqado-portal')) {
  customElements.define('avoqado-portal', AvoqadoPortalWidget)
}
if (!customElements.get('avoqado-book-button')) {
  customElements.define('avoqado-book-button', AvoqadoBookButton)
}
if (!customElements.get('avoqado-order')) {
  customElements.define('avoqado-order', AvoqadoOrderWidget)
}
if (!customElements.get('avoqado-compra')) {
  customElements.define('avoqado-compra', AvoqadoCompraWidget)
}

// ==================== Auto-discovery ====================
// Scan for [data-avoqado] elements and mount the corresponding widget.
// Usage: <div data-avoqado="booking" data-venue="my-venue"></div>

const COMPONENT_MAP: Record<string, string> = {
  booking: 'avoqado-booking',
  portal: 'avoqado-portal',
  'book-button': 'avoqado-book-button',
  order: 'avoqado-order',
}

// Transfer data-* attributes to the custom element
function transferAttrs(source: HTMLElement, target: HTMLElement) {
  const attrMap: Record<string, string> = {
    'data-venue': 'venue',
    'data-locale': 'locale',
    'data-theme': 'theme',
    'data-accent-color': 'accent-color',
    'data-mode': 'mode',
    'data-service-id': 'service-id',
    'data-button-text': 'button-text',
    'data-flow-type': 'flow-type',
  }
  for (const [dataAttr, widgetAttr] of Object.entries(attrMap)) {
    const val = source.getAttribute(dataAttr)
    if (val) target.setAttribute(widgetAttr, val)
  }
}

function autoDiscover() {
  const elements = document.querySelectorAll<HTMLElement>('[data-avoqado]')
  elements.forEach(el => {
    // Skip if already mounted
    if (el.hasAttribute('data-avoqado-mounted')) return

    const type = el.getAttribute('data-avoqado') ?? ''
    const tagName = COMPONENT_MAP[type]
    if (!tagName) return

    const widget = document.createElement(tagName)
    transferAttrs(el, widget)
    el.appendChild(widget)
    el.setAttribute('data-avoqado-mounted', 'true')
  })
}

// Run auto-discovery when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', autoDiscover)
} else {
  autoDiscover()
}
