// hz:16b4e757:D4: en la tienda normal, lo que la clienta ve es lo que se manda, y mientras no se sabe cómo terminó su pedido no hay nada que tocar.
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return {
    ...actual, createOrder: vi.fn(), resolveOrder: vi.fn(), cancelOrder: vi.fn(), getTracking: vi.fn(),
    requestOrderingOtp: vi.fn(), verifyOrderingOtp: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn(), quote: vi.fn(),
  }
})
import { ApiError, cancelOrder, createOrder, getInfo, getMenu, getTracking, quote, requestOrderingOtp, resolveOrder, verifyOrderingOtp } from '../api'
import { abrirIntento, anotarPedido, cerrarIntento, llaveDelCarrito } from '../attempt'
import { checkoutOf, comprobar, otraPestanaParaPruebas, comprobarAhora, send } from '../checkout'
import { saveLastOrder } from '../session'
import { documentoNuevoParaPruebas, registrarSalida, salidaDe } from '../../lib/sesionDeCliente'
import { DetailsScreen } from './DetailsScreen'
import { OrderApp } from './OrderApp'
import { OtpScreen } from './OtpScreen'
import { infoOf, makeStore, menuOf, product, withStore } from './testKit'
import type { CreateOrderBody, Tracking } from '../types'

const VIEJO = 'V'.repeat(32)
const TEL = '+525544422262'
const linea = { lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [] }
const COTIZADO = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
const cuerpo = (over: Partial<CreateOrderBody> = {}): CreateOrderBody => ({
  items: [{ productId: 'p1', quantity: 2, modifiers: [] }], customer: { name: 'Ana López' }, paymentMode: 'PAY_AT_PICKUP', expectedTotal: '170.00', ...over,
})
const sinRed = () => new ApiError('Sin conexión', 0, undefined, undefined, true)
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
const pasan = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const titulo = () => screen.getAllByRole('heading').map(x => x.textContent)

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  documentoNuevoParaPruebas()
  otraPestanaParaPruebas()
  for (const f of [createOrder, resolveOrder, cancelOrder, getTracking, requestOrderingOtp, verifyOrderingOtp, getInfo, getMenu, quote]) vi.mocked(f).mockReset()
  vi.mocked(getInfo).mockResolvedValue(infoOf({ requiresAcceptance: false }))
  vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
  vi.mocked(quote).mockResolvedValue(COTIZADO as any)
  Element.prototype.scrollIntoView = vi.fn()
  vi.useFakeTimers()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

/** La tienda de un negocio donde nadie confirma, con su carrito. */
function tienda(over: Parameters<typeof infoOf>[0] = {}) {
  const s = makeStore(infoOf({ requiresAcceptance: false, ...over }), menuOf(product()))
  s.cart.value = [linea]
  s.quote.value = COTIZADO as any
  return s
}

describe('mientras su pedido va y mientras se averigua', () => {
  it('«Enviando…» → se cae la red → «Comprobando…» → no llegó: regresa a sus datos, tal como estaban, con el aviso y «Pedir»', async () => {
    const s = tienda()
    s.go('details')
    render(withStore(s, <OrderApp />))
    fireEvent.input(screen.getByLabelText('Nombre'), { target: { value: 'Ana López' } })
    let falla!: (e: Error) => void
    vi.mocked(createOrder).mockReturnValueOnce(new Promise((_, no) => { falla = no }))
    let contesta!: (r: unknown) => void
    vi.mocked(resolveOrder).mockRejectedValueOnce(sinRed()).mockReturnValueOnce(new Promise(ok => { contesta = ok }) as any)
    await pasan(500)
    fireEvent.click(screen.getByRole('button', { name: /^Pedir/ }))
    await flush()
    expect(titulo()).toEqual(['Enviando tu pedido…'])
    expect(screen.queryAllByRole('button')).toEqual([])
    await act(async () => { falla(sinRed()) })
    await flush()
    expect(titulo()).toEqual(['Comprobando tu pedido…'])
    expect(screen.getByText('Sin conexión. En cuanto vuelva, te decimos si tu pedido llegó.')).toBeTruthy()
    expect(screen.queryAllByRole('button')).toEqual([])
    await pasan(5000) // vuelve la red: sigue preguntando
    expect(resolveOrder).toHaveBeenCalledTimes(2)
    await act(async () => { contesta({ estado: 'CERRADO' }) })
    await flush()
    expect((screen.getByLabelText('Nombre') as HTMLInputElement).value).toBe('Ana López')
    expect(screen.getByText('Tu pedido no llegó; confírmalo otra vez.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
    expect((screen.getByRole('button', { name: /^Pedir/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(createOrder).toHaveBeenCalledTimes(1)
  })

  it('al volver a abrir la página con uno sin respuesta: lo primero que ve es «Comprobando…», y luego su pedido', async () => {
    const s = tienda()
    abrirIntento(s.slug, cuerpo())
    documentoNuevoParaPruebas()
    otraPestanaParaPruebas()
    let contesta!: (r: unknown) => void
    vi.mocked(resolveOrder).mockReturnValueOnce(new Promise(ok => { contesta = ok }) as any)
    vi.mocked(getTracking).mockResolvedValue(pedido({ orderNumber: 'W4K7' }))
    render(withStore(s, <OrderApp />))
    expect(titulo()).toEqual(['Comprobando tu pedido…'])
    expect(screen.getByText('No vuelvas a pedir: en un momento te decimos si llegó.')).toBeTruthy()
    await act(async () => { contesta({ estado: 'EXISTE', trackingToken: VIEJO, orderNumber: 'W4K7' }) })
    await flush()
    expect(s.screen.value).toBe('tracking')
    expect(screen.queryByText('Comprobando tu pedido…')).toBeNull()
    expect(createOrder).not.toHaveBeenCalled()
  })
})

describe('con la tienda abierta en otra pestaña', () => {
  it('la que mandó su pedido se cerró sin saber: al volver a ésta lo averigua y se lo enseña (r9 #2)', async () => {
    const s = tienda()
    render(withStore(s, <OrderApp />))
    await flush()
    abrirIntento(s.slug, cuerpo())
    vi.mocked(resolveOrder).mockResolvedValue({ estado: 'EXISTE', trackingToken: VIEJO, orderNumber: 'W1', status: 'PENDING_ACCEPTANCE' } as any)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await pasan(16_000)
    expect([s.screen.value, s.trackingToken.value]).toEqual(['tracking', VIEJO])
  })

  it('estaba en «Entrar» y el carrito cambió: la flecha la regresa a su carrito, no a «Tus datos» sin poder pedir (r9 #4)', async () => {
    const s = tienda()
    render(withStore(s, <OrderApp />))
    await flush()
    await act(async () => { s.go('details') })
    await act(async () => { s.go('entrar') })
    await act(async () => { s.cart.value = [{ ...linea, quantity: 3 }]; s.quote.value = null })
    await pasan(500)
    await act(async () => { fireEvent.click(document.querySelector('.avq-o-entrar .avq-o-back')!) })
    expect(s.screen.value).toBe('cart')
  })
})

describe('si tarda en saberse', () => {
  it('a los 30 s lo dice, da «Comprobar ahora» y el teléfono del negocio; sigue preguntando solo y nunca ofrece pedir otra vez', async () => {
    const s = tienda({ contact: { address: null, phone: '55 1234 5678' } })
    render(withStore(s, <OrderApp />))
    vi.mocked(createOrder).mockRejectedValueOnce(new ApiError('x', 502))
    vi.mocked(resolveOrder).mockRejectedValue(new ApiError('Not found', 404))
    void act(() => { void send(s, cuerpo()) })
    await pasan(25_000) // 0, 1.5, 4.5, 10.5 y 22.5 s
    expect(titulo()).toEqual(['Comprobando tu pedido…'])
    expect(screen.queryAllByRole('button')).toEqual([])
    await pasan(5_500) // aunque la siguiente pregunta sale hasta los 46.5 s
    expect(titulo()).toEqual(['Todavía no sabemos si llegó tu pedido'])
    expect(screen.getByRole('link', { name: '55 1234 5678' }).getAttribute('href')).toBe('tel:5512345678')
    expect(screen.getAllByRole('button').map(b => b.textContent)).toEqual(['Comprobar ahora'])
    const antes = vi.mocked(resolveOrder).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Comprobar ahora' }))
    await flush()
    expect(resolveOrder).toHaveBeenCalledTimes(antes + 1)
    await pasan(30_000)
    expect(vi.mocked(resolveOrder).mock.calls.length).toBeGreaterThan(antes + 1)
    vi.mocked(getTracking).mockResolvedValue(pedido())
    vi.mocked(resolveOrder).mockResolvedValue({ estado: 'EXISTE', trackingToken: VIEJO, orderNumber: 'W4K7' })
    await pasan(30_000)
    expect([s.screen.value, vi.mocked(createOrder).mock.calls.length]).toEqual(['tracking', 1])
  })
})

it('si el SERVIDOR pide esperar (429), «Comprobar ahora» se apaga: ni ese botón ni volver a la pestaña adelantan la pregunta', async () => {
  const s = tienda()
  render(withStore(s, <OrderApp />))
  vi.mocked(createOrder).mockRejectedValueOnce(new ApiError('x', 502))
  vi.mocked(resolveOrder).mockRejectedValue(new ApiError('x', 429, 'RATE_LIMIT_EXCEEDED'))
  void act(() => { void send(s, cuerpo()) })
  await pasan(31_000) // preguntó a los 0 y a los 30 s
  const boton = screen.getByRole('button', { name: 'Comprobar ahora' }) as HTMLButtonElement
  expect(boton.disabled).toBe(true)
  comprobarAhora(s)
  document.dispatchEvent(new Event('visibilitychange'))
  await pasan(28_000)
  expect(resolveOrder).toHaveBeenCalledTimes(2)
  vi.mocked(resolveOrder).mockRejectedValue(new ApiError('x', 502))
  await pasan(1_500)
  expect([vi.mocked(resolveOrder).mock.calls.length, boton.disabled]).toEqual([3, false])
})

it('el pedido sin saberse de quien usó antes este navegador ni se nota ni la frena: el suyo sale en el acto', async () => {
  const s = tienda()
  abrirIntento(s.slug, cuerpo())
  registrarSalida(s.slug) // quien lo pidió tocó «Cerrar sesión»
  vi.mocked(resolveOrder).mockReturnValue(new Promise(() => {}) as any)
  vi.mocked(createOrder).mockResolvedValue({ trackingToken: VIEJO, orderNumber: 'W9' } as any)
  vi.mocked(getTracking).mockResolvedValue(pedido())
  render(withStore(s, <OrderApp />))
  await flush()
  expect(titulo()).not.toContain('Comprobando tu pedido…')
  await act(async () => { await send(s, cuerpo({ customer: { name: 'Eva' } })) })
  expect([s.screen.value, vi.mocked(createOrder).mock.calls[0][1].customer.name, vi.mocked(resolveOrder).mock.calls.length]).toEqual(['tracking', 'Eva', 0])
})

describe('«Ver» sólo enseña: su seguimiento nunca toca el carrito (dirección tras codex-v3 r8)', () => {
  it.each([['en curso', 'PENDING_ACCEPTANCE'], ['por pagar', 'AWAITING_PAYMENT'], ['cancelado', 'CANCELLED_BY_STAFF']] as const)('%s ⇒ sigue como estaba, con su llave', async (_n, status) => {
    const s = tienda()
    const llave = llaveDelCarrito(s.slug)
    anotarPedido(s.slug, { key: llave!, startedAt: 0 }, VIEJO)
    vi.mocked(getTracking).mockResolvedValue(pedido({ status: status as Tracking['status'] }))
    s.trackingToken.value = VIEJO
    s.go('tracking')
    render(withStore(s, <OrderApp />))
    await flush()
    expect([s.cart.value, llaveDelCarrito(s.slug)]).toEqual([[linea], llave])
  })
})

describe('lo supo al entrar a su cuenta, a medio pedir', () => {
  it.each([
    ['sin haber escrito nada ⇒ ese carrito ya es ese pedido: se vacía', () => {}, 0],
    ['y ya había escrito una nota ⇒ se queda, y se le dice (r8)', (s: any) => { const c = checkoutOf(s); c.draft.value = { ...c.draft.value, note: 'sin crema' } }, 1],
    ['y ya había elegido un cupón ⇒ se queda, y se le dice (r8)', (s: any) => { checkoutOf(s).eleccion.value = { cupon: 'DIEZ' } }, 1],
  ] as const)('%s', async (_n, antes, quedan) => {
    const s = tienda()
    render(withStore(s, <OrderApp />))
    await flush()
    antes(s)
    abrirIntento(s.slug, cuerpo()) // lo mandó la otra pestaña
    vi.mocked(resolveOrder).mockResolvedValue({ estado: 'EXISTE', trackingToken: VIEJO, orderNumber: 'W4K7' })
    vi.mocked(getTracking).mockResolvedValue(pedido())
    await act(async () => { await comprobar(s, false) })
    await flush()
    expect([s.screen.value, s.cart.value.length]).toEqual(['tracking', quedan])
    expect(document.body.textContent!.includes('Lo que estabas pidiendo sigue en tu carrito.')).toBe(!!quedan)
  })
})

describe('el aviso del menú', () => {
  const GUARDADO = { guardado: { status: 'GUARDADO', folio: 'P-12', valeHasta: '2026-12-22T21:00:00Z', items: [], total: 170 } } as any
  const conGuardado = async (alSalir: (slug: string) => void) => {
    const s = tienda()
    vi.mocked(getTracking).mockResolvedValue(GUARDADO)
    saveLastOrder(s.slug, { trackingToken: VIEJO, orderNumber: 'P-12', cliente: 'ana', salio: salidaDe(s.slug) })
    alSalir(s.slug)
    render(withStore(s, <OrderApp />))
    await flush()
    return !!screen.queryByRole('button', { name: 'Ver' })
  }
  it('el folio guardado de quien tocó «Cerrar sesión» ya no se le enseña a quien sigue', async () => {
    expect(await conGuardado(slug => registrarSalida(slug))).toBe(false)
  })
  it('si sólo se venció su sesión, sigue ahí', async () => {
    expect(await conGuardado(() => {})).toBe(true)
  })

  it('pagó con tarjeta y volvió directo al menú: al verlo pagado, otra compra igual ya es otra (otra llave)', async () => {
    const s = tienda()
    const card = cuerpo({ paymentMode: 'CARD_ONLINE' })
    const pagado = abrirIntento(s.slug, card)!
    cerrarIntento(s.slug, pagado, { trackingToken: VIEJO })
    saveLastOrder(s.slug, { trackingToken: VIEJO, orderNumber: '' })
    vi.mocked(getTracking).mockResolvedValue(pedido({ status: 'ACCEPTED', paid: true, paymentMode: 'CARD_ONLINE' }))
    render(withStore(s, <OrderApp />))
    await flush()
    s.cart.value = [] // lo que hizo «Pedir»; y lo arma otra vez
    s.cart.value = [linea]
    expect(abrirIntento(s.slug, card)!.key).not.toBe(pagado.key)
  })

  it('pagó el que se prepara al llegar y el banco todavía lo confirma: desde el menú, la misma compra es la misma llave (r10 #1)', async () => {
    const s = tienda()
    const card = cuerpo({ paymentMode: 'CARD_ONLINE' })
    const pagado = abrirIntento(s.slug, card)!
    cerrarIntento(s.slug, pagado, { trackingToken: VIEJO })
    saveLastOrder(s.slug, { trackingToken: VIEJO, orderNumber: '' })
    vi.mocked(getTracking).mockResolvedValue(pedido({ status: 'ACCEPTED', paid: false, paymentMode: 'CARD_ONLINE', alLlegar: { pagado: false } } as any))
    render(withStore(s, <OrderApp />))
    await flush()
    s.cart.value = []
    s.cart.value = [linea]
    expect(abrirIntento(s.slug, card)!.key).toBe(pagado.key)
  })

  it('entró por el QR y volvió del banco por su liga: la misma compra es la misma llave, también si la anotó la versión publicada (r11 #2)', () => {
    const s = tienda()
    const card = cuerpo({ paymentMode: 'CARD_ONLINE', channel: 'QR' })
    const pagado = abrirIntento(s.slug, card)!
    cerrarIntento(s.slug, pagado, { trackingToken: VIEJO })
    expect(abrirIntento(s.slug, { ...card, channel: 'LINK' })!.key).toBe(pagado.key)
    // «Confirmar» el precio nuevo arma los mismos campos en otro orden (r12 #2).
    expect(abrirIntento(s.slug, Object.fromEntries(Object.entries(card).reverse()) as any)!.key).toBe(pagado.key)
    const k = `avq_card_attempt:${s.slug}`
    localStorage.setItem(k, JSON.stringify([{ key: 'v'.repeat(43), huella: JSON.stringify([null, card]), hasta: Date.now() + 60_000 }]))
    expect(abrirIntento(s.slug, { ...card, channel: 'LINK' })!.key).toBe('v'.repeat(43))
    expect(abrirIntento(s.slug, { ...card, channel: 'LINK', expectedTotal: '999.00' })!.key).not.toBe('v'.repeat(43)) // otro total: otra compra
  })

  it('abrió otro pedido con uno sin saberse: en «Mi cuenta» entra a su cuenta, no se queda en «Comprobando…» (r11 #4)', async () => {
    const s = tienda()
    const suyo = abrirIntento(s.slug, cuerpo())!
    vi.mocked(getTracking).mockResolvedValue(pedido())
    s.trackingToken.value = VIEJO
    s.go('tracking')
    render(withStore(s, <OrderApp />))
    await flush()
    expect(checkoutOf(s).pending.value).toBe(true)
    await act(async () => s.go('cuenta'))
    expect([screen.queryByText('Comprobando tu pedido…'), vi.mocked(resolveOrder).mock.calls.length]).toEqual([null, 0])
    vi.mocked(resolveOrder).mockResolvedValue({ estado: 'CERRADO' } as any)
    await act(async () => s.go('menu'))
    await pasan(50)
    expect(vi.mocked(resolveOrder).mock.calls.map(c => c[1])).toEqual([suyo.key])
    expect([screen.queryByText('Comprobando tu pedido…'), checkoutOf(s).pending.value]).toEqual([null, false])
  })

  it('otra pestaña hizo un pedido: el aviso sale aquí sin recargar', async () => {
    const s = tienda()
    render(withStore(s, <OrderApp />))
    await flush()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    vi.mocked(getTracking).mockResolvedValue(pedido())
    saveLastOrder(s.slug, { trackingToken: VIEJO, orderNumber: 'W4K7' })
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: `avq_order_last:${s.slug}` })) })
    await flush()
    expect(screen.getByRole('button', { name: 'Ver' })).toBeTruthy()
  })
})

it('«Pedir algo más» avisa a la página que ya está en el menú (su dirección deja de ser la de ese pedido)', async () => {
  const s = tienda()
  s.host = document.createElement('div')
  const barra = vi.fn()
  s.host.addEventListener('avoqado:menu-abierto', barra)
  s.trackingToken.value = VIEJO
  s.go('tracking')
  vi.mocked(getTracking).mockResolvedValue(pedido())
  render(withStore(s, <OrderApp />))
  await flush()
  await pasan(500)
  fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
  expect([s.screen.value, barra.mock.calls.length]).toEqual(['menu', 1])
})

const pedido = (over: Partial<Tracking> = {}) => ({
  orderNumber: 'W4K7', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a',
  items: [], total: 170, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-12-22T19:42:00Z', rejectReason: null,
  createdAt: '2026-12-22T19:12:00Z', canCancel: true, venueTimezone: 'America/Mexico_City', requiresAcceptance: false, ...over,
} as Tracking)

describe('cancelar y salir antes de la respuesta', () => {
  const abre = async () => {
    const s = tienda()
    saveLastOrder(s.slug, { trackingToken: VIEJO, orderNumber: 'W4K7' })
    vi.mocked(getTracking).mockResolvedValue(pedido())
    render(withStore(s, <OrderApp />))
    await flush()
    await pasan(500)
    expect(screen.getByRole('button', { name: 'Ver' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    await flush()
    await pasan(500)
    let contesta!: (r: unknown) => void
    vi.mocked(cancelOrder).mockReturnValueOnce(new Promise(ok => { contesta = ok }) as any)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar mi pedido' }))
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
    await flush()
    expect(s.screen.value).toBe('menu')
    return { s, contesta }
  }

  it('se confirma la cancelación y la siguiente consulta falla: el menú ya no le pide pagarlo', async () => {
    const { contesta } = await abre()
    expect(screen.getByRole('button', { name: 'Ver' })).toBeTruthy() // todavía no se sabe
    vi.mocked(getTracking).mockRejectedValue(sinRed())
    await act(async () => { contesta({ status: 'CANCELLED_BY_CUSTOMER' }) })
    await flush()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
    await pasan(120_000)
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
  })

  it('una consulta que salió antes de cancelar llega después con «por pagar»: tampoco', async () => {
    let vieja!: (r: Tracking) => void
    const { contesta } = await (async () => {
      const r = await abre()
      vi.mocked(getTracking).mockReturnValue(new Promise(ok => { vieja = ok }))
      return r
    })()
    await pasan(30_000)
    await act(async () => { contesta({ status: 'CANCELLED_BY_CUSTOMER' }) })
    await flush()
    await act(async () => { vieja(pedido()) })
    await flush()
    expect(screen.queryByRole('button', { name: 'Ver' })).toBeNull()
  })
})

describe('con «El precio cambió» a la vista, cambiar algo quita la pregunta', () => {
  const pregunta = () => ({ kind: 'priceChanged' as const, total: 200, body: cuerpo() })
  const casos: [string, () => void][] = [
    ['el nombre', () => fireEvent.input(screen.getByLabelText('Nombre'), { target: { value: 'Eva' } })],
    ['la nota', () => fireEvent.input(document.querySelector('textarea')!, { target: { value: 'Sin azúcar' } })],
    ['el medio de pago', () => fireEvent.click(screen.getByLabelText('Pagar en caja'))],
  ]
  for (const [que, edita] of casos)
    it(que, () => {
      const s = tienda({ paymentModes: { payAtPickup: true, cardOnline: true } })
      s.go('details')
      render(withStore(s, <DetailsScreen />))
      act(() => {
        checkoutOf(s).draft.value = { ...checkoutOf(s).draft.value, payment: 'CARD_ONLINE' }
        checkoutOf(s).feedback.value = { ...pregunta(), body: cuerpo({ paymentMode: 'CARD_ONLINE' }) }
      })
      expect(screen.getByRole('button', { name: 'Confirmar' })).toBeTruthy()
      edita()
      expect(checkoutOf(s).feedback.value).toBeNull()
      expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull()
    })
})

it('donde nadie confirma, «al llegar» también tiene dónde escribir la nota, y se manda', async () => {
  const s = tienda({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: '2026-12-22T15:00:00.000Z', valeHasta: '2026-12-22T20:00:00.000Z' } } as any)
  s.go('details')
  render(withStore(s, <DetailsScreen />))
  expect(document.querySelectorAll('textarea')).toHaveLength(1)
  fireEvent.input(document.querySelector('textarea')!, { target: { value: 'Sin azúcar' } })
  expect(checkoutOf(s).draft.value.note).toBe('Sin azúcar')
})

describe('código de WhatsApp abandonado', () => {
  it('si salió de esa pantalla mientras se verificaba, no se manda nada: lo manda su «Pedir», con lo que ve', async () => {
    const s = tienda({ requiresAcceptance: true })
    checkoutOf(s).lastBody.value = cuerpo({ customer: { name: 'Ana', phone: TEL } })
    checkoutOf(s).otpSentAt.set(TEL, Date.now())
    let termina!: (r: unknown) => void
    vi.mocked(verifyOrderingOtp).mockReturnValue(new Promise(ok => { termina = ok }) as any)
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(verifyOrderingOtp).toHaveBeenCalledTimes(1)
    act(() => s.go('details'))
    await act(async () => {
      termina({
        token: `x.${btoa(JSON.stringify({ sub: 'c1', v: 1 }))}.y`, customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: TEL },
        contactos: [{ tipo: 'PHONE', valor: TEL, metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
      })
    })
    await flush()
    expect(createOrder).not.toHaveBeenCalled()
    expect(s.screen.value).toBe('details')
    // Ya sin otro código: sale lo que está pidiendo ahora.
    vi.mocked(createOrder).mockResolvedValue({ trackingToken: VIEJO, orderNumber: 'W4K7', status: 'PENDING_ACCEPTANCE' } as any)
    await act(async () => { await send(s, cuerpo({ note: 'Otra cosa', customer: { name: 'Ana', phone: TEL } })) })
    expect(vi.mocked(createOrder).mock.calls.map(c => (c[1] as CreateOrderBody).note)).toEqual(['Otra cosa'])
  })
})
