import { act } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Reservas sin red: toda llamada se queda pendiente (la tienda no debe tocar nada de esto).
const { pendingModule } = vi.hoisted(() => ({
  pendingModule: async (load: () => Promise<any>) =>
    Object.fromEntries(Object.entries(await load()).map(([k, v]) => [k, typeof v === 'function' && !/^[A-Z]/.test(k) ? vi.fn(() => new Promise(() => {})) : v])),
}))
vi.mock('../api/booking', () => pendingModule(() => vi.importActual('../api/booking')))
vi.mock('../api/venueChat', () => pendingModule(() => vi.importActual('../api/venueChat')))
vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api')
  return { ...actual, resolveOrder: vi.fn(async () => ({ estado: 'CERRADO' })), getInfo: vi.fn(), getMenu: vi.fn(), getTracking: vi.fn(), createOrder: vi.fn(), abandonPayment: vi.fn(() => new Promise(() => {})) }
})
import '../widget'
import * as booking from '../state/booking'
import { ApiError, abandonPayment, createOrder, getInfo, getMenu, getTracking } from './api'
import { buildOrderBody, checkoutOf, send } from './checkout'
import { loadSession, saveSession } from './session'
import { documentoNuevoParaPruebas, fijarPagina, guardarSesion } from '../lib/sesionDeCliente'
import type { OrderStore } from './store'
import type { CreatedOrder, Tracking } from './types'
import { infoOf, menuOf, product } from './components/testKit'

const tr = (over: Partial<Tracking> = {}): Tracking => ({
  orderNumber: '42', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a',
  items: [], total: 170, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null,
  createdAt: '2026-10-17T19:00:00Z', canCancel: false, venueTimezone: 'America/Mexico_City', ...over,
})
const line = { lineId: 'l', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, modifiers: [], note: null }
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
async function mount(attrs: Record<string, string>, tag = 'avoqado-order') {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  await act(async () => { document.body.appendChild(el) })
  await flush()
  return el
}
const storeOf = (el: Element) => (el as any).store as OrderStore
const text = (el: Element) => el.shadowRoot!.textContent ?? ''

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear()
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  vi.mocked(getInfo).mockImplementation(async slug => infoOf({ venue: { slug, name: slug, timezone: 'America/Mexico_City', currency: 'MXN' } }))
  vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
  vi.mocked(getTracking).mockResolvedValue(tr())
})
afterEach(async () => {
  await act(async () => { document.body.innerHTML = '' })
  vi.useRealTimers()
})

describe('<avoqado-order>', () => {
  it('junto a <avoqado-booking>: la sesión de reservas, la marca y los avisos no se cruzan', async () => {
    localStorage.setItem('avq_customer_token:a', 'tok-a')
    vi.mocked(getInfo).mockResolvedValue(infoOf({ brand: { logo: null, logoFull: null, primaryColor: '#112233', secondaryColor: null } }))
    const bk = await mount({ venue: 'a', 'accent-color': '#aa0000' }, 'avoqado-booking')
    const order = await mount({ venue: 'b' })
    expect(getInfo).toHaveBeenCalledWith('b')
    expect(text(order)).toContain('Flautas de pollo')
    // La sesión de reservas sigue en «a» (readCommonAttrs la habría movido a «b»).
    expect(booking.activeVenueSlug.value).toBe('a')
    expect(booking.customerToken.value).toBe('tok-a')
    // Marca: cada quien la suya.
    expect(booking.branding.value).toEqual(booking.DEFAULT_BRANDING)
    const orderRoot = order.shadowRoot!.querySelector('[data-avq-theme] > div') as HTMLElement
    expect(orderRoot.style.getPropertyValue('--avq-accent')).toBe('#112233')
    const bookingRoot = bk.shadowRoot!.querySelector('.avq-root') as HTMLElement
    expect(bookingRoot.style.getPropertyValue('--avq-accent')).toBe('#aa0000')
    // Avisos: el de la tienda no sale en reservas ni toca su toast, y al revés.
    await act(async () => { storeOf(order).notice.value = 'Aviso de la tienda' })
    expect(text(order)).toContain('Aviso de la tienda')
    expect(text(bk)).not.toContain('Aviso de la tienda')
    expect(booking.toastMessage.value).toBeNull()
    await act(async () => { booking.toastMessage.value = { text: 'Aviso de reservas', type: 'success' } })
    expect(text(bk)).toContain('Aviso de reservas')
    expect(text(order)).not.toContain('Aviso de reservas')
    await act(async () => { booking.toastMessage.value = null })
  })

  it('dos tiendas (a y b) no comparten carrito', async () => {
    const a = await mount({ venue: 'a' })
    const b = await mount({ venue: 'b' })
    expect(storeOf(a)).not.toBe(storeOf(b))
    await act(async () => { storeOf(a).cart.value = [line] })
    expect(storeOf(b).cart.value).toEqual([])
    expect(text(a)).toContain('2Ver pedido$170') // círculo con las 2 piezas, «Ver pedido» y el total
    expect(text(b)).not.toContain('Ver pedido')
  })

  it('W4: el atributo channel="qr" llega a la tienda y se queda al navegar; sin él, LINK', async () => {
    const qr = await mount({ venue: 'a', channel: 'qr' })
    const link = await mount({ venue: 'b' })
    expect(storeOf(qr).channel).toBe('QR')
    expect(storeOf(link).channel).toBe('LINK')
    await act(async () => { storeOf(qr).go('cart'); storeOf(qr).go('details') })
    expect(storeOf(qr).channel).toBe('QR')
  })

  it('tracking="<token>" abre el seguimiento sin pedir /menu', async () => {
    const el = await mount({ venue: 'a', tracking: 'T'.repeat(32) })
    expect(getMenu).not.toHaveBeenCalled()
    expect(getTracking).toHaveBeenCalledWith('a', 'T'.repeat(32))
    expect(text(el)).toContain('Tu folio42')
  })

  it('fase 2: el atributo pago (de regreso de Stripe) llega a la tienda: «cancelado» cancela el pago, «1» confirma; sin él, nada', async () => {
    // Un pedido distinto en cada tienda: el abandono pendiente se guarda por pedido (fix ronda 1).
    const [A, B, C] = ['A', 'B', 'C'].map(x => x.repeat(32))
    vi.mocked(getTracking).mockReturnValue(new Promise(() => {}))
    const a = await mount({ venue: 'a', tracking: A, pago: 'cancelado' })
    const b = await mount({ venue: 'b', tracking: B, pago: '1' })
    const c = await mount({ venue: 'c', tracking: C })
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    expect(abandonPayment).toHaveBeenCalledWith('a', A)
    expect(text(a)).toContain('Cancelando el pago…')
    expect(text(b)).toContain('Confirmando tu pago…')
    expect(text(c)).toContain('Cargando tu pedido…')
  })

  it('tracking: pide /info UNA vez (la marca), sin /menu ni sondeo; y si /info falla el seguimiento se pinta', async () => {
    vi.useFakeTimers()
    vi.mocked(getInfo).mockResolvedValue(infoOf({ status: 'CLOSED', brand: { logo: null, logoFull: null, primaryColor: '#112233', secondaryColor: null } }))
    const el = await mount({ venue: 'a', tracking: 'T'.repeat(32) })
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000) })
    expect(getInfo).toHaveBeenCalledTimes(1)
    expect(getMenu).not.toHaveBeenCalled()
    expect(text(el)).toContain('Tu folio42')
    await act(async () => { el.remove() })
    vi.mocked(getInfo).mockRejectedValue(new ApiError('x', 403))
    const el2 = await mount({ venue: 'b', tracking: 'T'.repeat(32) })
    expect(text(el2)).toContain('Tu folio42')
  })

  it('crear un pedido emite avoqado:pedido-creado UNA vez (también con doble toque), desde el elemento', async () => {
    const order: CreatedOrder = {
      orderId: 'o', onlineOrderId: 'oo', trackingToken: 'K'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '2026-10-17T19:05:00Z', replay: false,
    }
    vi.mocked(createOrder).mockResolvedValue(order)
    const el = await mount({ venue: 'flautas' })
    const s = storeOf(el)
    saveSession('flautas', { token: 'tok', phone: '+525512345678', name: 'Ana', savedAt: Date.now() })
    fijarPagina(s.slug, 'pedidos', loadSession('flautas')) // alcance A: la página abierta ya tenía esta sesión
    await act(async () => { s.cart.value = [line] })
    s.quote.value = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
    const body = buildOrderBody(s, { customer: { name: 'Ana', phone: '+525512345678' }, note: null })
    const seen: CustomEvent[] = []
    const onCreated = (e: Event) => seen.push(e as CustomEvent)
    document.addEventListener('avoqado:pedido-creado', onCreated)
    try {
      await act(async () => { await Promise.all([send(s, body), send(s, body)]) })
    } finally {
      document.removeEventListener('avoqado:pedido-creado', onCreated)
    }
    expect(createOrder).toHaveBeenCalledTimes(1)
    expect(seen).toHaveLength(1)
    expect(seen[0].detail).toEqual({
      orderNumber: '7', trackingToken: 'K'.repeat(32), trackingUrl: `https://pedidos.avoqado.io/flautas/pedido/${'K'.repeat(32)}`,
    })
    expect(seen[0].bubbles).toBe(true)
    expect(seen[0].composed).toBe(true)
    expect(seen[0].target).toBe(el)
  })

  it('W1: avisa a la página el nombre real del restaurante cuando llega /info (avoqado:tienda-cargada), una vez', async () => {
    vi.mocked(getInfo).mockResolvedValue(infoOf({ venue: { slug: 'flautas', name: 'Flautas Coyoacán', timezone: 'America/Mexico_City', currency: 'MXN' } }))
    const seen: CustomEvent[] = []
    const onLoaded = (e: Event) => seen.push(e as CustomEvent)
    document.addEventListener('avoqado:tienda-cargada', onLoaded)
    let el: Element
    try {
      el = await mount({ venue: 'flautas' })
      // Un cambio que no toca el nombre no repite el aviso.
      await act(async () => { storeOf(el).notice.value = 'x' })
    } finally {
      document.removeEventListener('avoqado:tienda-cargada', onLoaded)
    }
    expect(seen).toHaveLength(1)
    expect(seen[0].detail).toEqual({ slug: 'flautas', name: 'Flautas Coyoacán' })
    expect(seen[0].target).toBe(el!)
    expect(seen[0].composed).toBe(true)
  })

  it('codex-r6 #1: cambiar el idioma vuelve a crear la tienda pero NO adopta la sesión B que guardó otra pestaña', async () => {
    const PHONE = '+525512345678'
    const unica = (token: string, id: string, probadoEn: number) => ({
      token, customer: { id, firstName: 'Ana', lastName: null, email: null, phone: PHONE },
      contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn }], guardadaEn: Date.now(),
    })
    guardarSesion('flautas', unica('tok-A', 'c-A', 1))
    const el = await mount({ venue: 'flautas' }) // abrir la página: toma A
    guardarSesion('flautas', unica('tok-B', 'c-B', 2)) // otra pestaña entró con otra ficha
    await act(async () => { el.setAttribute('locale', 'en') })
    await flush()
    const s = storeOf(el)
    expect(s.locale).toBe('en')
    vi.mocked(createOrder).mockResolvedValue({
      orderId: 'o', onlineOrderId: 'oo', trackingToken: 'K'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '2026-10-17T19:05:00Z', replay: false,
    })
    await act(async () => { s.cart.value = [line] })
    s.quote.value = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
    await act(async () => { await send(s, buildOrderBody(s, { customer: { name: 'Ana', phone: PHONE }, note: null })) })
    expect(vi.mocked(createOrder).mock.calls.map(c => c[2].token)).not.toContain('tok-B')
    expect(s.screen.value).toBe('otp')
  })

  it('codex-r7 H1: abrir directo en el seguimiento ya abre la página: «Pedir algo más» no adopta la sesión B de otra pestaña', async () => {
    const PHONE = '+525512345678'
    const unica = (token: string, id: string, probadoEn: number) => ({
      token, customer: { id, firstName: 'Ana', lastName: null, email: null, phone: PHONE },
      contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn }], guardadaEn: Date.now(),
    })
    guardarSesion('flautas', unica('tok-A', 'c-A', 1))
    const el = await mount({ venue: 'flautas', tracking: 'T'.repeat(32) })
    guardarSesion('flautas', unica('tok-B', 'c-B', 2)) // otra pestaña entró con otra ficha
    const s = storeOf(el)
    await act(async () => { s.trackingToken.value = null; s.go('menu') }) // «Pedir algo más»
    await flush()
    vi.mocked(createOrder).mockResolvedValue({
      orderId: 'o', onlineOrderId: 'oo', trackingToken: 'K'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '2026-10-17T19:05:00Z', replay: false,
    })
    await act(async () => { s.cart.value = [line] })
    s.quote.value = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
    await act(async () => { await send(s, buildOrderBody(s, { customer: { name: 'Ana', phone: PHONE }, note: null })) })
    expect(vi.mocked(createOrder).mock.calls.map(c => c[2].token)).not.toContain('tok-B')
  })

  it('codex-r7 H2: con los dos tokens de hoy y sin sesión única, reservas usa el suyo y la tienda el suyo (en los dos órdenes)', async () => {
    const PHONE = '+525512345678'
    for (const primero of ['avoqado-order', 'avoqado-booking']) {
      document.body.innerHTML = ''
      localStorage.clear()
      documentoNuevoParaPruebas()
      vi.mocked(createOrder).mockReset()
      localStorage.setItem('avq_customer_token:a', 'BOOK_OLD')
      saveSession('a', { token: 'ORDER_OLD', phone: PHONE, name: 'Ana', savedAt: Date.now() })
      const order = primero === 'avoqado-order' ? await mount({ venue: 'a' }) : null
      await mount({ venue: 'a' }, 'avoqado-booking')
      const el = order ?? await mount({ venue: 'a' })
      expect(booking.tokenParaMandar('a')).toBe('BOOK_OLD')
      const s = storeOf(el)
      vi.mocked(createOrder).mockResolvedValue({
        orderId: 'o', onlineOrderId: 'oo', trackingToken: 'K'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
        total: '170.00', acceptDeadlineAt: '2026-10-17T19:05:00Z', replay: false,
      })
      await act(async () => { s.cart.value = [line] })
      s.quote.value = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
      await act(async () => { await send(s, buildOrderBody(s, { customer: { name: 'Ana', phone: PHONE }, note: null })) })
      expect(vi.mocked(createOrder).mock.calls.map(c => c[2].token)).toEqual(['ORDER_OLD'])
    }
  })

  it('al quitarlo de la página deja de sondear /info (dispose)', async () => {
    vi.useFakeTimers()
    vi.mocked(getInfo).mockImplementation(async slug => infoOf({ venue: { slug, name: slug, timezone: null, currency: 'MXN' }, status: 'CLOSED' }))
    const gone = await mount({ venue: 'c' })
    await mount({ venue: 'd' })
    await act(async () => { gone.remove() })
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000) })
    const calls = (slug: string) => vi.mocked(getInfo).mock.calls.filter(c => c[0] === slug).length
    expect(calls('d')).toBe(2)
    expect(calls('c')).toBe(1)
  })
})
