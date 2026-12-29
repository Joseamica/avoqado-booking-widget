// Al cambiar de pantalla hacia adelante (carrito, datos, código, seguimiento): la tienda sube a su inicio SÓLO si su borde de arriba
// quedó sobre la ventana, y el foco va al titular de la pantalla nueva (en el código, a su primera caja).
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, resolveOrder: vi.fn(async () => ({ estado: 'CERRADO' })), quote: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn(), getTracking: vi.fn(), requestOrderingOtp: vi.fn() }
})
vi.mock('../../api/booking', async () => {
  const actual = await vi.importActual<typeof import('../../api/booking')>('../../api/booking')
  return { ...actual, getCustomerPortal: vi.fn(), getCreditPacks: vi.fn(), requestOtp: vi.fn(), verifyOtp: vi.fn(), pedirCambioDeNumero: vi.fn() }
})
import * as bookingApi from '../../api/booking'
import { ApiError, getTracking, quote, requestOrderingOtp } from '../api'
import { checkoutOf, entroEnLaTienda, salioEnLaTienda } from '../checkout'
import type { OrderStore, Screen } from '../store'
import type { GuardadoVista, Tracking } from '../types'
import { OrderApp } from './OrderApp'
import { infoOf, makeStore, menuOf, product, withStore } from './testKit'

const scrollIntoView = vi.fn()
beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.useFakeTimers()
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }) // el seguimiento no sondea con la pestaña oculta
  Element.prototype.scrollIntoView = scrollIntoView
  vi.mocked(quote).mockReset()
  vi.mocked(quote).mockResolvedValue({ ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] })
  vi.mocked(requestOrderingOtp).mockReset()
  vi.mocked(requestOrderingOtp).mockResolvedValue(undefined)
  vi.mocked(getTracking).mockReset()
  vi.mocked(getTracking).mockResolvedValue({
    orderNumber: '42', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a',
    items: [{ name: 'Flautas de pollo', quantity: 2, note: null, modifiers: [] }], total: 170, paid: false, estimatedReadyAt: null,
    acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null, createdAt: '2026-10-17T19:00:00Z', canCancel: true,
    venueTimezone: 'America/Mexico_City', venueContact: { address: 'Calle 1', phone: '555 123 4567' },
  } as Tracking)
})
afterEach(() => {
  cleanup()
  localStorage.clear() // el último pedido (avq_order_last:*) no se hereda entre pruebas
  vi.restoreAllMocks()
  vi.useRealTimers()
  delete (Element.prototype as any).scrollIntoView
  scrollIntoView.mockReset()
})

/** Una tienda con un renglón en el carrito, lista para pasar por todas las pantallas (el código necesita el pedido a verificar). */
function setup() {
  const s = makeStore(infoOf(), menuOf(product()))
  s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [] }]
  checkoutOf(s).lastBody.value = {
    items: [{ productId: 'p1', quantity: 2, modifiers: [] }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '170.00',
    customer: { name: 'Ana', phone: '+525544422262' },
  }
  s.trackingToken.value = 'T'.repeat(32)
  return s
}
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
/** Cambia de pantalla (los efectos de la pantalla nueva corren al cerrar el primer `act`) y deja correr lo que ellos piden (el seguimiento). */
const go = async (s: OrderStore, to: Screen) => {
  await act(() => { s.go(to) })
  await flush()
}
// jsdom no maqueta: la prueba decide el `top` de la raíz de la tienda en la ventana (0 si no dice nada).
const placeRoot = (top: () => number) =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const y = this.matches('.avq-o-root') ? top() : 0
    return { top: y, bottom: y + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y, toJSON: () => ({}) } as DOMRect
  })
const heading = (name: string) => screen.getByRole('heading', { name }) as HTMLElement

describe('cambio de pantalla hacia adelante: la tienda sube a su inicio sólo si hace falta', () => {
  it('con el borde de arriba a la vista no se mueve nada; sobre la ventana, sube la RAÍZ de la tienda a su inicio y nunca el host', async () => {
    let rootTop = 0
    placeRoot(() => rootTop)
    const host = document.body.appendChild(document.createElement('div'))
    const s = setup()
    render(withStore(s, <OrderApp />), { container: host })
    const root = host.querySelector('.avq-o-root')!
    // A la vista (la persona no se ha desplazado): ni al carrito ni a «Tus datos» se mueve la página.
    await go(s, 'cart')
    await go(s, 'details')
    expect(scrollIntoView).not.toHaveBeenCalled()
    // Se desplazó la ventana (el borde de arriba de la tienda quedó 120 px arriba): a cada pantalla de adelante sube, y SÓLO la tienda.
    rootTop = -120
    for (const to of ['cart', 'details', 'otp', 'tracking'] as const) {
      scrollIntoView.mockClear()
      await go(s, to)
      expect(scrollIntoView, to).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0], to).toBe(root)
      expect(scrollIntoView.mock.calls[0][0], to).toEqual({ block: 'start' })
    }
    expect(scrollIntoView.mock.contexts).not.toContain(host)
    host.remove()
  })
  it('volver a la carta no cambia nada de hoy: ni sube la tienda ni mueve el foco', async () => {
    placeRoot(() => -300)
    const s = setup()
    render(withStore(s, <OrderApp />))
    await go(s, 'cart')
    scrollIntoView.mockClear()
    await go(s, 'menu')
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
    expect(screen.queryByRole('heading', { name: 'Tu pedido' })).toBeNull()
  })
  it('al cargar la página no se mueve nada (no hay cambio de pantalla): ni la carta, ni el carrito, ni el seguimiento', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    placeRoot(() => -300)
    for (const first of ['menu', 'cart', 'tracking'] as const) {
      const s = setup()
      s.go(first)
      render(withStore(s, <OrderApp />))
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      expect(scrollIntoView, first).not.toHaveBeenCalled()
      expect(focus.mock.contexts.filter(el => (el as HTMLElement).matches?.('.avq-o-title')), first).toEqual([])
      expect(document.activeElement, first).toBe(document.body)
      cleanup()
    }
  })
})

describe('cambio de pantalla hacia adelante: el foco va al titular de la pantalla nueva', () => {
  it('«Tu pedido», «Tus datos» y el titular del seguimiento reciben el foco (tabindex -1, sin mover la página); en el código, su primera caja', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const s = setup()
    render(withStore(s, <OrderApp />))
    const focusedWith = (el: HTMLElement) => focus.mock.calls[focus.mock.contexts.lastIndexOf(el)]?.[0]
    for (const [to, name] of [['cart', 'Tu pedido'], ['details', 'Tus datos']] as const) {
      await go(s, to)
      const h = heading(name)
      expect(document.activeElement, name).toBe(h)
      expect(h.getAttribute('tabindex'), name).toBe('-1')
      expect(focusedWith(h), name).toEqual({ preventScroll: true })
    }
    // El código: el foco va a la primera caja (ahí se escribe), no al titular.
    await go(s, 'otp')
    const boxes = screen.getAllByRole('textbox') as HTMLInputElement[]
    expect(document.activeElement).toBe(boxes[0])
    expect(document.activeElement).not.toBe(heading('Escribe tu código'))
    // El seguimiento carga sus datos al llegar: el titular aparece después y entonces recibe el foco.
    vi.mocked(getTracking).mockClear()
    await go(s, 'tracking')
    expect(getTracking).toHaveBeenCalled()
    const h = heading('Esperando que el negocio acepte')
    expect(document.activeElement).toBe(h)
    expect(h.getAttribute('tabindex')).toBe('-1')
    expect(focusedWith(h)).toEqual({ preventScroll: true })
  })
  it('mientras el pedido va en camino lo toma «Enviando tu pedido…» (hz:16b4e757:D4); al irse, el titular de la pantalla donde estaba', async () => {
    const s = setup()
    render(withStore(s, <OrderApp />))
    await go(s, 'details')
    await act(() => { checkoutOf(s).busy.value = true })
    expect(document.activeElement).toBe(heading('Enviando tu pedido…'))
    await act(() => { checkoutOf(s).busy.value = false })
    expect(document.activeElement).toBe(heading('Tus datos'))
  })
  it('también al regresar a una pantalla de adelante (de «Tus datos» al carrito)', async () => {
    const s = setup()
    render(withStore(s, <OrderApp />))
    await go(s, 'cart')
    await go(s, 'details')
    await go(s, 'cart')
    expect(document.activeElement).toBe(heading('Tu pedido'))
  })
  it('nunca jala el foco de otro lado: si la persona (o la página del sitio) ya tiene el foco en otro elemento, ahí se queda', async () => {
    const s = setup()
    render(withStore(s, <OrderApp />))
    const elsewhere = document.body.appendChild(document.createElement('input'))
    elsewhere.focus()
    await go(s, 'cart')
    expect(document.activeElement).toBe(elsewhere)
    await go(s, 'tracking') // el titular aparece más tarde: tampoco entonces
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
  it('si la persona toma el foco antes de que llegue el titular del seguimiento, no se lo quita', async () => {
    let arrive!: (t: Tracking) => void
    vi.mocked(getTracking).mockReturnValue(new Promise(resolve => { arrive = resolve }))
    const s = setup()
    render(withStore(s, <OrderApp />))
    await go(s, 'tracking')
    const elsewhere = document.body.appendChild(document.createElement('input'))
    elsewhere.focus()
    await act(async () => {
      arrive({
        orderNumber: '42', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a', items: [],
        total: 170, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null,
        createdAt: '2026-10-17T19:00:00Z', canCancel: true,
      } as Tracking)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
  it('dentro de la sombra de <avoqado-order>: el foco queda en el titular de la sombra y sólo se desplaza un elemento de la tienda (nunca el host)', async () => {
    placeRoot(() => -80)
    const host = document.body.appendChild(document.createElement('div'))
    const mount = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'))
    const s = setup()
    render(withStore(s, <OrderApp />), { container: mount })
    await go(s, 'cart')
    // Desde el documento sólo se ve el host: lo que importa es shadowRoot.activeElement.
    expect(document.activeElement).toBe(host)
    expect(host.shadowRoot!.activeElement).toBe(within(mount).getByRole('heading', { name: 'Tu pedido' }))
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(mount.contains(scrollIntoView.mock.contexts[0] as Node)).toBe(true)
    expect(scrollIntoView.mock.contexts).not.toContain(host)
    host.remove()
  })
})

describe('un doble toque no cae en lo que aparece: tras cambiar la vista, la tienda ignora los clics de 400 ms', () => {
  // Salsa obligatoria, de una. «Queso extra» (+$12.50) es la opción que quedaría bajo el segundo toque de la fila.
  const withSalsa = () => product({
    modifierGroups: [{
      id: 'g1', name: 'Salsa', required: true, allowMultiple: false, minSelections: 1, maxSelections: 1,
      modifiers: [{ id: 'm1', name: 'Verde', price: 0 }, { id: 'm2', name: 'Queso extra', price: 12.5 }],
    }],
  })
  /** El reloj falso no avanza solo: la prueba dice cuánto tarda la persona entre un toque y otro. */
  const later = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  const rowBtn = () => screen.getByRole('button', { name: 'Agregar Flautas de pollo' })
  const queso = () => screen.getByLabelText(/Queso extra/) as HTMLInputElement
  const addBtn = () => screen.getByRole('button', { name: /^Agregar \$/ }) as HTMLButtonElement
  const bar = () => screen.getByRole('button', { name: /^Ver pedido/ })

  it('fila → ficha: el primer toque abre la ficha y el segundo, que cae en una opción, no la marca; a los 401 ms sí', async () => {
    const s = makeStore(infoOf(), menuOf(withSalsa()))
    render(withStore(s, <OrderApp />))
    fireEvent.click(rowBtn()) // el primer toque pasa: antes no cambió nada
    expect(s.productId.value).toBe('p1')
    fireEvent.click(queso()) // el segundo, en el mismo instante
    expect(queso().checked).toBe(false)
    expect(addBtn().textContent).toBe('Agregar $85') // sin el sobreprecio que nadie eligió
    await later(399)
    fireEvent.click(queso()) // (cada toque se mira solo: dos toques en el radio lo marcarían y lo quitarían)
    expect(queso().checked).toBe(false)
    await later(2)
    fireEvent.click(queso()) // a los 401 ms ya es un toque de verdad
    expect(queso().checked).toBe(true)
    expect(addBtn().textContent).toBe('Agregar $97.50')
  })
  it('«Agregar» → «Ver pedido»: el segundo toque, que cae en la barra que aparece al cerrar, no abre el carrito; a los 401 ms sí', async () => {
    const s = makeStore(infoOf(), menuOf(product()))
    render(withStore(s, <OrderApp />))
    fireEvent.click(rowBtn())
    await later(1000) // la persona mira la ficha
    fireEvent.click(addBtn()) // el primer toque de «Agregar» pasa: agrega y cierra
    expect(s.cart.value).toHaveLength(1)
    expect(s.productId.value).toBeNull()
    fireEvent.click(bar())
    await later(399)
    fireEvent.click(bar())
    expect(s.screen.value).toBe('menu')
    await later(2)
    fireEvent.click(bar())
    expect(s.screen.value).toBe('cart')
  })
  it('cuenta la hora del TOQUE (timeStamp), no la de atenderlo: un segundo toque sellado a los 100 ms y atendido a los 600 (hilo trabado) tampoco pasa', async () => {
    const s = makeStore(infoOf(), menuOf(withSalsa()))
    render(withStore(s, <OrderApp />))
    const opened = performance.now()
    fireEvent.click(rowBtn())
    await later(600)
    const tap = new MouseEvent('click', { bubbles: true, cancelable: true })
    Object.defineProperty(tap, 'timeStamp', { value: opened + 100 })
    fireEvent(queso(), tap)
    expect(queso().checked).toBe(false)
    expect(s.productId.value).toBe('p1')
  })
  it('con teclado (Enter y Espacio dan clics con detail 0) también vale la regla, y dos teclas a más de 400 ms una de otra funcionan', async () => {
    const s = makeStore(infoOf(), menuOf(withSalsa()))
    render(withStore(s, <OrderApp />))
    fireEvent.click(rowBtn(), { detail: 0 }) // Enter en la fila
    expect(s.productId.value).toBe('p1')
    fireEvent.click(queso(), { detail: 0 }) // una tecla repetida al instante, no
    expect(queso().checked).toBe(false)
    await later(450)
    fireEvent.click(queso(), { detail: 0 }) // Espacio en la opción
    expect(queso().checked).toBe(true)
    await later(450)
    fireEvent.click(addBtn(), { detail: 0 }) // Enter en «Agregar»
    expect(s.cart.value).toHaveLength(1)
    await later(450)
    fireEvent.click(bar(), { detail: 0 }) // Enter en «Ver pedido»
    expect(s.screen.value).toBe('cart')
  })
})

describe('W3: el aviso del menú con un folio (volvió a abrir el QR)', () => {
  const folio = (over: Partial<Tracking> = {}) => ({
    orderNumber: 'W7K3P', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a',
    items: [], total: 134, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:42:00Z', rejectReason: null,
    createdAt: '2026-10-17T19:12:00Z', canCancel: true, venueTimezone: 'America/Mexico_City', requiresAcceptance: false, ...over,
  } as Tracking)
  const open = async () => {
    const s = makeStore(infoOf(), menuOf(product()))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W7K3P' }))
    render(withStore(s, <OrderApp />))
    await flush()
    return s
  }
  it('sin pagar: «Tu folio W7K3P» / «Paga en caja antes de las 13:42.» / «Ver», que lleva al seguimiento', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio())
    const s = await open()
    expect(screen.getByText('Tu folio W7K3P')).toBeTruthy()
    expect(screen.getByText('Paga en caja antes de las 13:42.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
  })
  it('ya pagado: «Tu pedido W7K3P está pagado»', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    await open()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ver' })).toBeTruthy()
  })
  it('«Mi equipo» sigue con «Tienes un pedido en curso»', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio({ requiresAcceptance: true }))
    await open()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
  })
  it('m1: un folio vencido sin dinero NO borra el aviso: «Tu folio» y «Ver» llevan al seguimiento', async () => {
    vi.setSystemTime(new Date('2026-10-17T19:50:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', canCancel: false }))
    const s = await open()
    expect(screen.getByText('Tu folio W7K3P')).toBeTruthy()
    expect(screen.getByText('Se canceló. Si ya pagaste en caja, ábrelo para ver si ya se registró.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Se venció|No se te cobró nada/)
    expect(localStorage.getItem(`avq_order_last:${s.slug}`)).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
  })
  it('m1: vencido pero con dinero llegado tarde: «Tu pedido W7K3P está pagado»', async () => {
    vi.setSystemTime(new Date('2026-10-17T20:30:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    await open()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
  })
  it('W3c: vencido y pagado se recuerda aunque pasen más de 2 h (el servidor lo revive)', async () => {
    vi.setSystemTime(new Date('2026-10-17T23:00:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    await open()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
  })
  it('m1: pasadas 2 h de su hora, el vencido sí se olvida', async () => {
    vi.setSystemTime(new Date('2026-10-17T21:45:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', canCancel: false }))
    const s = await open()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    expect(localStorage.getItem(`avq_order_last:${s.slug}`)).toBeNull()
  })
  it('R79 #2: cancelado por el negocio sin dinero se recuerda («Se canceló…»), no dice «pagado»', async () => {
    vi.setSystemTime(new Date('2026-10-17T19:50:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'CANCELLED_BY_STAFF', canCancel: false }))
    await open()
    expect(screen.getByText('Tu folio W7K3P')).toBeTruthy()
    expect(screen.getByText('Se canceló. Si ya pagaste en caja, ábrelo para ver si ya se registró.')).toBeTruthy()
  })
  it('R79 #4: con abono el aviso no promete que se cancela: «Ya pagaste $50 · Falta $84: págalo en caja»', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio({ amountPaid: 50, remaining: 84 }))
    await open()
    expect(screen.getByText('Ya pagaste $50 · Falta $84: págalo en caja')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/antes de las/)
  })
  it('R82 #5: el aviso se relee cada 30 s; si la clienta abona mientras está en el menú, cambia al texto del abono (sin hora límite)', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio())
    await open()
    expect(screen.getByText('Paga en caja antes de las 13:42.')).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(folio({ amountPaid: 50, remaining: 84 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.getByText('Ya pagaste $50 · Falta $84: págalo en caja')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/antes de las/)
  })
  it('R82 #5: al volver a la pestaña se relee; si ya está pagado, lo dice, y al ser final deja de releer', async () => {
    vi.mocked(getTracking).mockResolvedValue(folio())
    await open()
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'COMPLETED', paid: true, canCancel: false }))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    const n = vi.mocked(getTracking).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(getTracking).toHaveBeenCalledTimes(n)
  })
  it('Wc1-m1: un cancelado con `paid` se olvida pasadas 24 h de su hora', async () => {
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'CANCELLED_BY_STAFF', paid: true, canCancel: false }))
    const s = await open()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    expect(localStorage.getItem(`avq_order_last:${s.slug}`)).toBeNull()
  })
  it('tope: un vencido con `paid` que nadie revive se olvida pasadas 24 h', async () => {
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z'))
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    const s = await open()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    expect(localStorage.getItem(`avq_order_last:${s.slug}`)).toBeNull()
  })
  it('una respuesta vieja no pisa a la nueva (lecturas que se traslapan)', async () => {
    let slow!: (t: Tracking) => void
    vi.mocked(getTracking).mockResolvedValue(folio())
    await open()
    vi.mocked(getTracking).mockReturnValueOnce(new Promise<Tracking>(r => { slow = r })) // la lenta sale primero
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
    await act(async () => { slow(folio()) }) // llega tarde con el estado viejo
    await flush()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
  })
  it('R85 #4: el aviso de un EXPIRED pagado se borra al pasar las 24 h aunque las lecturas fallen', async () => {
    vi.setSystemTime(new Date('2026-10-18T12:30:00Z')) // 23 h después de la hora límite (19:42Z)... aún dentro
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', paid: true, canCancel: false, acceptDeadlineAt: '2026-10-17T19:42:00Z' }))
    const s = await open()
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy() // la red falla pero aún no vence
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z'))
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    expect(localStorage.getItem(`avq_order_last:${s.slug}`)).toBeNull()
    const n = vi.mocked(getTracking).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(getTracking).toHaveBeenCalledTimes(n)
  })
})

// ───────────────────────── W4: «Entrar» / «Mi cuenta» dentro de la tienda ─────────────────────────
import { borrarSesion as borrarLaSesion, fijarPagina as fijarLaPagina, guardarSesion as guardarLaSesion, leerSesion as leerLaSesion, paginaDe as paginaDeLa } from '../../lib/sesionDeCliente'
import { desdeUnica } from '../session'
const ANA = { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '+525544422262' }
/** Un token legible (su `sub` es la ficha), como los que firma el SERVIDOR. */
const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
const TEL_ANA = { tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }
const portalDeAna = () => ({
  customer: { ...ANA, loyaltyPoints: 340, totalVisits: 1 }, credits: { purchases: [] }, reservations: { upcoming: [], past: [] },
  puntos: { saldo: 340, valor: 34 }, pedidos: { items: [], total: 0, nextCursor: null }, tarjetas: { items: [], total: 0, nextCursor: null },
  descuentos: { items: [], total: 0, nextCursor: null }, saldoAFavor: null, premioDisponible: null, otraFicha: null, invitadaRequiereEntrar: false,
}) as any
/** La tienda con Ana adentro (su sesión guardada y adoptada por la superficie de la tienda). */
function tiendaConAna(info = infoOf({ requiresAcceptance: false })) {
  const s = makeStore(info, menuOf(product()))
  const sesion = { token: 'tok-A', customer: ANA, contactos: [TEL_ANA], guardadaEn: Date.now() }
  guardarLaSesion(s.slug, sesion)
  fijarLaPagina(s.slug, 'pedidos', desdeUnica(sesion))
  return s
}

describe('W4: «Entrar» / «Mi cuenta» en la tienda', () => {
  beforeEach(() => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(portalDeAna())
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
  })

  it('sin sesión: «Entrar» arriba del menú lleva a «Entra a tu cuenta»; «Pedir sin cuenta» regresa al menú', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.queryByRole('button', { name: 'Mi cuenta' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Entrar' })) })
    await flush()
    expect(s.screen.value).toBe('cuenta')
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    expect(screen.getByText('Para pedir no necesitas cuenta: basta tu nombre.')).toBeTruthy()
    vi.advanceTimersByTime(500) // el guardia de doble toque
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Pedir sin cuenta' })) })
    expect(s.screen.value).toBe('menu')
    expect(bookingApi.getCustomerPortal).not.toHaveBeenCalled()
  })

  it('con sesión: «Mi cuenta» lee el portal con la sesión de la TIENDA; «Cerrar sesión» vuelve al menú con «Entrar» y sin «Tu sesión se cerró»', async () => {
    const s = tiendaConAna()
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(bookingApi.getCustomerPortal).toHaveBeenCalledWith(s.slug, 'tok-A', 'pedidos')
    expect(screen.getByText('Hola, Ana')).toBeTruthy()
    expect(screen.getByText('340 puntos')).toBeTruthy()
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' })) })
    await flush()
    expect(s.screen.value).toBe('menu')
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeTruthy()
    expect(leerLaSesion(s.slug)).toBeNull()
    expect(paginaDeLa(s.slug, 'pedidos')).toBeNull()
    expect(checkoutOf(s).sesionCerrada.value).toBe(false)
  })

  it('«Mi cuenta» de la tienda nunca toma la sesión que otra superficie guardó después: se queda sin sesión y lo dice con calma', async () => {
    const s = tiendaConAna()
    render(withStore(s, <OrderApp />))
    await flush()
    // Otra superficie del documento (o otra pestaña) entró como Bea.
    borrarLaSesion(s.slug)
    guardarLaSesion(s.slug, { token: 'tok-B', customer: { ...ANA, id: 'c2', firstName: 'Bea' }, contactos: [TEL_ANA], guardadaEn: Date.now() })
    vi.mocked(bookingApi.getCustomerPortal).mockImplementation((await vi.importActual<typeof import('../../api/booking')>('../../api/booking')).getCustomerPortal)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText('Hola, Bea')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    vi.unstubAllGlobals()
  })

  it('«Nadie» sin sesión: «Tus datos» ofrece «¿Tienes premios o paquetes en Flautas?» y «Entrar» lleva a la pantalla de entrar; con sesión, no sale', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
    s.go('details')
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByText('¿Tienes premios o paquetes en Flautas?')).toBeTruthy()
    expect(screen.getByText('Entra para usarlos en este pedido.')).toBeTruthy()
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Entrar' })) })
    expect(s.screen.value).toBe('entrar')
    cleanup()
    const conAna = tiendaConAna()
    conAna.cart.value = s.cart.value
    conAna.go('details')
    render(withStore(conAna, <OrderApp />))
    await flush()
    expect(screen.queryByText('¿Tienes premios o paquetes en Flautas?')).toBeNull()
  })

  // D16: el SERVIDOR dice si el negocio tiene algo de cuenta (sellos, puntos, descuentos, cupones, tarjetas, saldo a favor, paquetes).
  it('D16: sin nada de cuenta (`cuentaConBeneficios: false`) no sale «Entrar» ni «¿Tienes premios?»; con sesión, «Mi cuenta» sí (sus pedidos y «Cerrar sesión»)', async () => {
    const sinCuenta = infoOf({ requiresAcceptance: false, cuentaConBeneficios: false })
    const s = makeStore(sinCuenta, menuOf(product()))
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByRole('heading', { name: 'Flautas' })).toBeTruthy() // la cabecera sí está; sólo falta el botón
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mi cuenta' })).toBeNull()
    cleanup()
    const conAna = tiendaConAna(sinCuenta)
    render(withStore(conAna, <OrderApp />))
    await flush()
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('Hola, Ana')).toBeTruthy()
    vi.advanceTimersByTime(500) // el guardia de doble toque
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' })) })
    await flush()
    // Al salir ya no hay sesión: tampoco «Entrar», porque el negocio no tiene nada de cuenta.
    expect(conAna.screen.value).toBe('menu')
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mi cuenta' })).toBeNull()
    cleanup()
    const d = makeStore(sinCuenta, menuOf(product()))
    d.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
    d.go('details')
    render(withStore(d, <OrderApp />))
    await flush()
    expect(screen.queryByText('¿Tienes premios o paquetes en Flautas?')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Entrar' })).toBeNull()
  })

  it('D16: con algo de cuenta (`true`) sale «Entrar» y «¿Tienes premios?», igual que sin el campo (SERVIDOR viejo)', async () => {
    const conCuenta = infoOf({ requiresAcceptance: false, cuentaConBeneficios: true })
    render(withStore(makeStore(conCuenta, menuOf(product())), <OrderApp />))
    await flush()
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeTruthy()
    cleanup()
    render(withStore(tiendaConAna(conCuenta), <OrderApp />))
    await flush()
    expect(screen.getByRole('button', { name: 'Mi cuenta' })).toBeTruthy()
    cleanup()
    const d = makeStore(conCuenta, menuOf(product()))
    d.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
    d.go('details')
    render(withStore(d, <OrderApp />))
    await flush()
    expect(screen.getByText('¿Tienes premios o paquetes en Flautas?')).toBeTruthy()
  })

  it('el aviso del menú ve cambiar su folio (pagado) ⇒ avisa avoqado:folio-cambio con su negocio', async () => {
    const folioPorPagar = {
      orderNumber: 'W7K3P', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a', items: [], total: 134,
      paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:42:00Z', rejectReason: null, createdAt: '2026-10-17T19:12:00Z',
      canCancel: true, venueTimezone: 'America/Mexico_City', requiresAcceptance: false,
    } as Tracking
    vi.mocked(getTracking).mockResolvedValue(folioPorPagar)
    const s = makeStore(infoOf(), menuOf(product()))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W7K3P' }))
    const oido = vi.fn()
    document.addEventListener('avoqado:folio-cambio', oido)
    render(withStore(s, <OrderApp />))
    await flush()
    expect(oido).not.toHaveBeenCalled() // la primera lectura no es un cambio
    vi.mocked(getTracking).mockResolvedValue({ ...folioPorPagar, status: 'ACCEPTED', paid: true, canCancel: false })
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(oido).toHaveBeenCalledTimes(1)
    expect(oido.mock.calls[0][0].detail).toMatchObject({ slug: s.slug, trackingToken: 'T'.repeat(32), status: 'ACCEPTED', paid: true })
    document.removeEventListener('avoqado:folio-cambio', oido)
  })
})

describe('W4: «Mi cuenta» de la tienda al volver a abrirla', () => {
  beforeEach(() => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
  })

  it('enseña lo anterior de ESA sesión con «Actualizando…» mientras relee', async () => {
    const s = tiendaConAna()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValueOnce(portalDeAna()).mockImplementationOnce(() => new Promise(() => {}))
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('340 puntos')).toBeTruthy()
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' })) })
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('340 puntos')).toBeTruthy()
    expect(screen.getByText('Actualizando…')).toBeTruthy()
    expect(bookingApi.getCustomerPortal).toHaveBeenCalledTimes(2)
  })

  it('hz:be9ff982:D1: lo pagado que venció dice a quién pedirle la devolución, con el teléfono de la tienda', async () => {
    const s = tiendaConAna()
    s.info.value = { ...s.info.value!, contact: { address: null, phone: '55 1234 5678' } }
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue({ ...portalDeAna(), pedidos: { total: 1, nextCursor: null, items: [{
      folio: 'W7K3P', estado: 'ACCEPTED', pagado: true, total: 134, trackingToken: 'T'.repeat(32), creadoEl: '2026-10-17T19:12:00Z', pagoEnLinea: true, tarjeta: 'COBRADA',
      alLlegar: { pagado: true, valeHasta: '2026-10-17T19:30:00Z', vencido: true },
    }] } })
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getAllByText('Tu pedido venció sin que lo recogieras. Pide tu devolución a Flautas al 55 1234 5678 con tu folio.').length).toBeGreaterThan(0)
  })

  it('sin sesión, la entrada dice el nombre del negocio de la tienda', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByText(/en Flautas\./)).toBeTruthy()
  })
})

describe('W4 codex-w4-r3 #1: dos tiendas del mismo negocio en una página', () => {
  it('la que enseña «Usar en caja» lo cierra cuando la otra ya leyó la tarjeta bloqueada', async () => {
    const { createOrderStore } = await import('../store')
    const slug = `doble${Date.now()}`
    const sesion = { token: 'tok-A', customer: ANA, contactos: [TEL_ANA], guardadaEn: Date.now() }
    guardarLaSesion(slug, sesion)
    const [a, b] = [createOrderStore(slug, { locale: 'es' }), createOrderStore(slug, { locale: 'es' })]
    for (const s of [a, b]) { s.info.value = infoOf({ requiresAcceptance: false }); s.menu.value = menuOf(product()) }
    const viva = { ...portalDeAna(), tarjetas: { items: [{ id: 'g1', last4: 'HB7T', saldo: 350, venceEl: null, codigo: 'K7Q2-9DXM-4R8H-HB7T-Q', estado: 'ACTIVA', disponible: true }], total: 1, nextCursor: null } }
    const bloqueada = { ...portalDeAna(), tarjetas: { items: [{ id: 'g1', last4: 'HB7T', saldo: 0, venceEl: null, codigo: null, estado: 'BLOQUEADA', disponible: false }], total: 1, nextCursor: null } }
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValueOnce(viva).mockResolvedValueOnce(bloqueada)
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    const [ca, cb] = [document.body.appendChild(document.createElement('div')), document.body.appendChild(document.createElement('div'))]
    render(withStore(a, <OrderApp />), { container: ca })
    render(withStore(b, <OrderApp />), { container: cb })
    await flush()
    await act(async () => { fireEvent.click(within(ca).getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(within(ca).getByRole('button', { name: 'Usar en caja' })) })
    expect(within(ca).getByText('K7Q2-9DXM-4R8H-HB7T-Q')).toBeTruthy()
    await act(async () => { fireEvent.click(within(cb).getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(within(cb).getByText('Bloqueada: pregunta en caja.')).toBeTruthy()
    expect(within(ca).queryByText('K7Q2-9DXM-4R8H-HB7T-Q')).toBeNull()
    expect(within(ca).queryByText('$350.00')).toBeNull()
    expect(within(ca).getByText('Bloqueada: pregunta en caja.')).toBeTruthy()
  })
})

describe('pulido W6: UN solo «atrás» en la tienda, y regresa un paso', () => {
  beforeEach(() => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(bookingApi.requestOtp).mockReset()
    vi.mocked(bookingApi.requestOtp).mockResolvedValue(undefined as any)
  })
  const tocar = async (el: HTMLElement) => {
    vi.advanceTimersByTime(500) // el guardia de doble toque de la tienda
    await act(async () => { fireEvent.click(el) })
    await flush()
  }
  const atrases = () => screen.queryAllByRole('button', { name: /atrás|volver/i })

  it('entrar desde «Tus datos»: sin «← Atrás» propio; la flecha de la tienda regresa un paso y, al inicio, a «Tus datos»', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
    s.quote.value = { ok: true, lines: [], subtotal: 85, total: 85, minOrderAmount: 0, issues: [] } as any
    s.go('details')
    render(withStore(s, <OrderApp />))
    await flush()
    await tocar(screen.getByRole('button', { name: 'Entrar' }))
    expect(s.screen.value).toBe('entrar')
    await tocar(screen.getByRole('button', { name: 'Seguir con correo' }))
    expect(screen.getByRole('heading', { name: 'Entrar con código por correo' })).toBeTruthy()
    expect(atrases()).toHaveLength(1) // sólo la flecha de la tienda
    await tocar(screen.getByRole('button', { name: 'Atrás' }))
    expect(s.screen.value).toBe('entrar')
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    expect(atrases()).toHaveLength(1)
    await tocar(screen.getByRole('button', { name: 'Volver a tu pedido' }))
    expect(s.screen.value).toBe('details')
  })

  it('entrar desde el carrito: al inicio, la flecha regresa al carrito', async () => {
    const s = makeStore(infoOf(), menuOf(product()))
    s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
    s.go('cart')
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { s.go('entrar') })
    await flush()
    await tocar(screen.getByRole('button', { name: 'Volver a tu pedido' }))
    expect(s.screen.value).toBe('cart')
  })

  it('«Mi cuenta» sin sesión: con el correo abierto, la flecha regresa a «Entra a tu cuenta» (no al menú); de ahí, al menú', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    await tocar(screen.getByRole('button', { name: 'Seguir con correo' }))
    expect(atrases()).toHaveLength(1)
    await tocar(screen.getByRole('button', { name: 'Atrás' }))
    expect(s.screen.value).toBe('cuenta')
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    await tocar(screen.getByRole('button', { name: 'Volver al menú' }))
    expect(s.screen.value).toBe('menu')
  })

  it('un doble toque en la flecha regresa UN paso, no dos: el segundo (al instante) no saca de la pantalla', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    await tocar(screen.getByRole('button', { name: 'Seguir con correo' }))
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Atrás' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' })) }) // el segundo toque, al instante
    await flush()
    expect(s.screen.value).toBe('cuenta')
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
  })

  it('codex-pulido-r1 #3: la flecha ya regresa un paso en cuanto el paso nuevo se pinta (antes de cualquier otro toque)', async () => {
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    vi.advanceTimersByTime(500)
    // Clic nativo, fuera de act: sólo corren las microtareas (lo que el navegador termina antes de atender el siguiente toque).
    ;(screen.getByRole('button', { name: 'Seguir con correo' }) as HTMLButtonElement).click()
    for (let i = 0; i < 30; i++) await Promise.resolve()
    expect(screen.getByRole('heading', { name: 'Entrar con código por correo' })).toBeTruthy()
    expect(document.querySelector('.avq-o-entrar > .avq-o-back')!.getAttribute('aria-label')).toBe('Atrás')
  })

  it('«Usar en caja»: la flecha regresa a «Mi cuenta», no al menú', async () => {
    const s = tiendaConAna()
    const viva = { ...portalDeAna(), tarjetas: { items: [{ id: 'g1', last4: 'HB7T', saldo: 350, venceEl: null, codigo: 'K7Q2-9DXM-4R8H-HB7T-Q', estado: 'ACTIVA', disponible: true }], total: 1, nextCursor: null } }
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(viva)
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    await tocar(screen.getByRole('button', { name: 'Usar en caja' }))
    expect(screen.getByText('K7Q2-9DXM-4R8H-HB7T-Q')).toBeTruthy()
    await tocar(screen.getByRole('button', { name: 'Atrás' }))
    expect(s.screen.value).toBe('cuenta')
    expect(screen.queryByText('K7Q2-9DXM-4R8H-HB7T-Q')).toBeNull()
    expect(screen.getByText('Hola, Ana')).toBeTruthy()
  })

  it('«Cambiar mi número» con el código pedido: sin «← Atrás» propio; la flecha regresa al número y luego a «Mi cuenta»', async () => {
    const s = tiendaConAna()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(portalDeAna())
    s.go('cuenta')
    render(withStore(s, <OrderApp />))
    await flush()
    await tocar(screen.getByRole('button', { name: 'Cambiar mi número' }))
    vi.mocked(bookingApi.pedirCambioDeNumero).mockResolvedValue({ ok: true })
    fireEvent.input(screen.getByPlaceholderText('Tu número de teléfono'), { target: { value: '5510000999' } })
    await tocar(screen.getByRole('button', { name: 'Enviar código' }))
    expect(screen.getByText(/Pedimos tu código por WhatsApp/)).toBeTruthy()
    expect(atrases().filter(b => b.textContent?.includes('Atrás'))).toHaveLength(0)
    await tocar(screen.getByRole('button', { name: 'Atrás' }))
    expect(screen.queryByText(/Pedimos tu código por WhatsApp/)).toBeNull()
    expect(screen.getByRole('heading', { name: 'Cambiar mi número' })).toBeTruthy()
    await tocar(screen.getByRole('button', { name: 'Atrás' }))
    expect(s.screen.value).toBe('cuenta')
    expect(screen.getByText('Hola, Ana')).toBeTruthy()
  })
})

describe('D661: la tarjeta en línea de «Nadie» en la portada y en el aviso del pedido', () => {
  const T32 = 'T'.repeat(32)
  const pedido = {
    orderNumber: 'W7K3P', status: 'PENDING_ACCEPTANCE', paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', requiresAcceptance: false,
    venueName: 'Flautas', venueSlug: 'a', items: [], total: 134, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:42:00Z',
    rejectReason: null, createdAt: '2026-10-17T19:32:00Z', canCancel: false, venueTimezone: 'America/Mexico_City',
  } as Tracking

  it('el chip de cómo se paga: «En línea o en caja» con la tarjeta; sin ella, «Pagas en caja»', async () => {
    render(withStore(makeStore(infoOf({ requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } }), menuOf(product())), <OrderApp />))
    await flush()
    expect(screen.getByText('En línea o en caja')).toBeTruthy()
    expect(screen.queryByText('Pagas en caja')).toBeNull()
    cleanup()
    render(withStore(makeStore(infoOf({ requiresAcceptance: false }), menuOf(product())), <OrderApp />))
    await flush()
    expect(screen.getByText('Pagas en caja')).toBeTruthy()
  })

  it('el aviso del pedido: apartado, «Tienes un pedido en curso» (nunca «Paga en caja»); cobrado, «Tu pedido W7K3P está pagado»', async () => {
    vi.mocked(getTracking).mockResolvedValue(pedido)
    const s = makeStore(infoOf({ requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } }), menuOf(product()))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: T32, orderNumber: 'W7K3P' }))
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
    expect(screen.queryByText(/Paga en caja antes/)).toBeNull()
    vi.mocked(getTracking).mockResolvedValue({ ...pedido, status: 'ACCEPTED', cardStatus: 'CAPTURED', paid: true })
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.getByText('Tu pedido W7K3P está pagado')).toBeTruthy()
    // Pagado pero devolviéndose: ya no se le dice «está pagado».
    vi.mocked(getTracking).mockResolvedValue({ ...pedido, status: 'ACCEPTED', cardStatus: 'CAPTURED', paid: true, refund: { status: 'PENDING', medio: 'TARJETA' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(screen.queryByText('Tu pedido W7K3P está pagado')).toBeNull()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
  })
})

describe('(f) el aviso del menú con un pedido guardado (pagar al llegar)', () => {
  const gv = (over: Partial<GuardadoVista> = {}): GuardadoVista => ({
    folio: 'W4K7', status: 'GUARDADO', valeHasta: '2026-12-05T20:00:00.000Z', abrimos: null, total: '84.00', lines: [], ...over,
  })
  const open = async () => {
    const s = makeStore(infoOf(), menuOf(product()))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7' }))
    render(withStore(s, <OrderApp />))
    await flush()
    return s
  }
  it('GUARDADO: «Tu pedido W4K7 · se prepara al llegar» y «Ver» lleva al seguimiento', async () => {
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    const s = await open()
    expect(screen.getByText('Tu pedido W4K7 · se prepara al llegar')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
  })
  it('Plan 2 r1 #3: «Mi cuenta» enseña el folio guardado (la cuenta no lo lista) y «Ver» lleva a su vale', async () => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(portalDeAna())
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    const s = tiendaConAna()
    // Plan 2 r2 #2: lo guardó la sesión de Ana (su ficha va con la referencia).
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', cliente: ANA.id }))
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('Tu pedido de hoy')).toBeTruthy()
    expect(screen.getByText('W4K7 · se prepara al llegar')).toBeTruthy()
    expect(screen.getByText('Paga en caja cuando llegues: ahí se prepara.')).toBeTruthy()
    vi.advanceTimersByTime(500) // el guardia de doble toque
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ver' })) })
    expect(s.screen.value).toBe('tracking')
    expect(s.trackingToken.value).toBe('T'.repeat(32))
  })
  it('hz:a5bfc2b4:D1: el guardado en $0 no le pide pagar en «Mi cuenta»', async () => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(portalDeAna())
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv({ total: '0.00' }) })
    const s = tiendaConAna()
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', cliente: ANA.id }))
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('W4K7 · se prepara al llegar')).toBeTruthy()
    expect(screen.getByText('No tienes que pagar nada')).toBeTruthy()
    expect(screen.queryByText(/Paga en caja/)).toBeNull()
  })
  it('Plan 2 r2 #2 + r3 #1: Ana guardó y salió; entra Bea en el mismo navegador ⇒ ni el aviso del menú ni su «Mi cuenta» enseñan el folio de Ana', async () => {
    const BEA = { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: '+525511122233' }
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue({ ...portalDeAna(), customer: { ...BEA, loyaltyPoints: 0, totalVisits: 0 } })
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    const sesion = { token: jwt('c2'), customer: BEA, contactos: [{ ...TEL_ANA, valor: BEA.phone }], guardadaEn: Date.now() }
    guardarLaSesion(s.slug, sesion)
    fijarLaPagina(s.slug, 'pedidos', desdeUnica(sesion))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', cliente: ANA.id }))
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.queryByText('Tu pedido W4K7 · se prepara al llegar')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.queryByText('Tu pedido de hoy')).toBeNull()
    expect(screen.queryByText(/W4K7/)).toBeNull()
  })
  it('Plan 2 r3 #1: Ana guarda y cierra sesión (aviso de invitada) → entra Bea: el aviso se va; si vuelve Ana, regresa', async () => {
    const BEA = { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: '+525511122233' }
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
    localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', cliente: ANA.id }))
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByText('Tu pedido W4K7 · se prepara al llegar')).toBeTruthy() // sin sesión: el seguimiento de invitada
    const bea = { token: jwt('c2'), customer: BEA, contactos: [{ ...TEL_ANA, valor: BEA.phone }] }
    await act(async () => { guardarLaSesion(s.slug, { ...bea, guardadaEn: Date.now() }); entroEnLaTienda(s, bea, null) })
    await flush()
    expect(screen.queryByText('Tu pedido W4K7 · se prepara al llegar')).toBeNull()
    await act(async () => { salioEnLaTienda(s) })
    const ana = { token: jwt('c1'), customer: ANA, contactos: [TEL_ANA] }
    await act(async () => { guardarLaSesion(s.slug, { ...ana, guardadaEn: Date.now() }); entroEnLaTienda(s, ana, null) })
    await flush()
    expect(screen.getByText('Tu pedido W4K7 · se prepara al llegar')).toBeTruthy()
  })
  it('Plan 2 r3 #1: con sesión, una referencia sin ficha (de antes) o una sesión ilegible no enseñan el aviso (falla cerrado)', async () => {
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    for (const [token, ref] of [[jwt('c1'), {}], ['tok-ilegible', { cliente: ANA.id }]] as const) {
      const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
      const sesion = { token, customer: ANA, contactos: [TEL_ANA], guardadaEn: Date.now() }
      guardarLaSesion(s.slug, sesion)
      fijarLaPagina(s.slug, 'pedidos', desdeUnica(sesion))
      localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', ...ref }))
      render(withStore(s, <OrderApp />))
      await flush()
      expect(screen.queryByText('Tu pedido W4K7 · se prepara al llegar')).toBeNull()
      cleanup()
    }
  })
  it('Plan 2 r3 #2: la respuesta de Ana llegó con la sesión ya cerrada (la referencia quedó con su ficha) → vuelve Ana: aviso y «Mi cuenta»; entra Bea: nada', async () => {
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv() })
    const BEA = { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: '+525511122233' }
    for (const quien of ['ana', 'bea'] as const) {
      localStorage.clear()
      const s = makeStore(infoOf({ requiresAcceptance: false }), menuOf(product()))
      const ficha = quien === 'ana' ? ANA : BEA
      vi.mocked(bookingApi.getCustomerPortal).mockReset()
      vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue({ ...portalDeAna(), customer: { ...ficha, loyaltyPoints: 0, totalVisits: 0 } })
      // Entra quien sea con la tienda ya abierta; después llega la respuesta tardía de Ana (lo que deja `doSubmit`).
      render(withStore(s, <OrderApp />))
      await flush()
      const r = { token: jwt(ficha.id), customer: ficha, contactos: [{ ...TEL_ANA, valor: ficha.phone }] }
      await act(async () => { guardarLaSesion(s.slug, { ...r, guardadaEn: Date.now() }); entroEnLaTienda(s, r, null) })
      await act(async () => {
        localStorage.setItem(`avq_order_last:${s.slug}`, JSON.stringify({ trackingToken: 'T'.repeat(32), orderNumber: 'W4K7', cliente: ANA.id }))
        checkoutOf(s).referencia.value++
      })
      await flush()
      const aviso = screen.queryByText('Tu pedido W4K7 · se prepara al llegar')
      expect(!!aviso, quien).toBe(quien === 'ana')
      vi.advanceTimersByTime(500)
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
      await flush()
      expect(!!screen.queryByText('W4K7 · se prepara al llegar'), quien).toBe(quien === 'ana')
      cleanup()
    }
  })
  it('VENCIDO o CANCELADO: no hay aviso y se olvida', async () => {
    for (const status of ['VENCIDO', 'CANCELADO'] as const) {
      vi.mocked(getTracking).mockResolvedValue({ guardado: gv({ status }) })
      const s = await open()
      expect(screen.queryByText(/se prepara al llegar/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
      expect(localStorage.getItem(`avq_order_last:${s.slug}`)).toBeNull()
      cleanup()
    }
  })
})

describe('paquete en el folio: la tienda dice para qué se entra y dónde quedan las sesiones (hz:433063d4:D18)', () => {
  const PAQUETE = { kind: 'pack' as const, lineId: 'pk', creditPackId: 'cp1', name: '10 clases', unitPrice: 1500, quantity: 1 as const }
  const nadie = () => infoOf({ requiresAcceptance: false })

  it('al agregar un paquete sin sesión, la entrada dice que es para comprarlo y que ahí le llegan sus sesiones', async () => {
    const menu = { ...menuOf(product()), paquetes: [{ id: 'cp1', name: '10 clases', price: 1500, currency: 'MXN', items: [{
      id: 'i1', productId: 'pc', quantity: 10, product: { id: 'pc', name: 'Clase', type: 'CLASS', price: 200 } }] }] }
    const s = makeStore(nadie(), menu)
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Agregar 10 clases' })) })
    await flush()
    expect(s.screen.value).toBe('entrar')
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    expect(screen.getByText('Para comprar tu paquete: ahí te llegan tus sesiones. Sin contraseña: te mandamos un código.')).toBeTruthy()
    expect(screen.queryByText(/premios, puntos y saldo/)).toBeNull()
  })

  it('en inglés', async () => {
    const s = makeStore(nadie(), menuOf(product()), 'en')
    s.cart.value = [PAQUETE]
    s.go('entrar')
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.getByRole('heading', { name: 'Sign in to your account' })).toBeTruthy()
    expect(screen.getByText("To buy your pack: that's where you'll get your sessions. No password: we'll send you a code.")).toBeTruthy()
  })

  it('sin paquete en el pedido, o en «Mi cuenta», la entrada dice lo de siempre', async () => {
    for (const pantalla of ['entrar', 'cuenta'] as const) {
      const s = makeStore(nadie(), menuOf(product()))
      s.cart.value = pantalla === 'cuenta' ? [PAQUETE] : [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 1, note: null, modifiers: [] }]
      s.go(pantalla)
      render(withStore(s, <OrderApp />))
      await flush()
      expect(screen.getByText('Para usar tus premios, puntos y saldo en Flautas. Sin contraseña: te mandamos un código.'), pantalla).toBeTruthy()
      cleanup()
    }
  })

  it('del folio pagado a «Mi cuenta» con su sesión, y de ahí al menú ya cargado', async () => {
    vi.mocked(bookingApi.getCustomerPortal).mockReset()
    vi.mocked(bookingApi.getCustomerPortal).mockResolvedValue(portalDeAna())
    vi.mocked(bookingApi.getCreditPacks).mockResolvedValue([])
    vi.mocked(getTracking).mockResolvedValue({
      orderNumber: 'WNWT3', status: 'COMPLETED', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a', total: 1500, paid: true,
      items: [{ name: '10 clases', quantity: 1, note: null, modifiers: [], esPaquete: true, creditPackDelivered: true }],
      estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:42:00Z', rejectReason: null, createdAt: '2026-10-17T19:12:00Z', canCancel: false, requiresAcceptance: false,
    } as Tracking)
    const s = tiendaConAna()
    s.trackingToken.value = 'T'.repeat(32)
    s.go('tracking')
    render(withStore(s, <OrderApp />))
    await flush()
    vi.advanceTimersByTime(500) // el guardia de doble toque
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Mi cuenta' })) })
    await flush()
    expect(screen.getByText('Hola, Ana')).toBeTruthy()
    vi.advanceTimersByTime(500)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' })) })
    await flush()
    expect(s.screen.value).toBe('menu')
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
  })
})
