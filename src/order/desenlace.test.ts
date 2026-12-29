// hz:16b4e757:D4: si no llega la respuesta de un pedido, la tienda pregunta cómo terminó. Nunca lo vuelve a mandar ni deja pedir otro sin saberlo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ createOrder: vi.fn(), resolveOrder: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn(), quote: vi.fn() }))
vi.mock('./api', async () => ({ ...(await vi.importActual<typeof import('./api')>('./api')), ...api }))

import { ApiError, TIMEOUT_MS } from './api'
import { intentosSinResolver } from './attempt'
import { averiguarAlVolver, buildOrderBody, checkoutOf, comprobar, entroEnLaTienda, nav, otraPestanaParaPruebas, send } from './checkout'
import { createOrderStore, type OrderStore } from './store'
import { loadLastOrder } from './session'
import { borrarSesion, documentoNuevoParaPruebas, guardarSesion, llaveIntentoDePedido, registrarSalida, soltarLaPagina } from '../lib/sesionDeCliente'
import type { CartLine } from './cart'
import type { StoreInfo } from './types'

/** El que no se sabe cómo terminó (aquí hay a lo más uno). */
const pendingAttempt = (slug: string) => intentosSinResolver(slug)[0] ?? null

const linea = (over = {}): CartLine => ({ lineId: 'l1', productId: 'p-flauta', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [], ...over })
const COTIZADO = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
const infoDe = (over = {}) => ({
  venue: { slug: 'x', name: 'Flautas' }, status: 'OPEN', reason: null, requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true }, ...over,
}) as unknown as StoreInfo
const sinRed = () => new ApiError('Sin conexión', 0, undefined, undefined, true)
const SEGUIMIENTO = 'T'.repeat(32)
const PAGINA = 'https://checkout.stripe.com/c/pay/cs_1'
const existe = (over = {}) => ({ estado: 'EXISTE', trackingToken: SEGUIMIENTO, orderNumber: 'W42', ...over })
const CERRADO = { estado: 'CERRADO' }
const token = (sub: string) => `x.${btoa(JSON.stringify({ sub, v: 1 }))}.y`
const sesionDe = (sub: string) => ({
  token: token(sub), customer: { id: sub, firstName: sub, lastName: null, email: null, phone: null },
  contactos: [{ tipo: 'EMAIL' as const, valor: `${sub}@x.mx`, metodo: 'EMAIL_CODE' as const, probadoEn: 1 }],
})
const entrar = (slug: string, sub: string) => guardarSesion(slug, { ...sesionDe(sub), guardadaEn: Date.now() })
/** Después de un pedido regresa a su carrito, que vuelve a cotizar. */
const cotizada = (s: OrderStore) => { s.go('cart'); s.quote.value = COTIZADO; return s }

let n = 0
const nuevoSlug = () => `des${++n}`
/** Una pestaña en ese negocio: otra pestaña = otro documento y otro sessionStorage, con el mismo localStorage. */
function pestana(slug = nuevoSlug(), carrito: CartLine[] = [linea()]): OrderStore {
  sessionStorage.clear()
  return recargar(slug, carrito)
}
/** La misma pestaña, recargada. */
function recargar(slug: string, carrito?: CartLine[]): OrderStore {
  documentoNuevoParaPruebas()
  otraPestanaParaPruebas()
  const s = createOrderStore(slug, { locale: 'es' })
  if (carrito) s.cart.value = carrito
  s.quote.value = COTIZADO
  s.info.value = infoDe()
  return s
}
const cuerpo = (s: OrderStore, over: Partial<Parameters<typeof buildOrderBody>[1]> = {}) => buildOrderBody(s, { customer: { name: 'Ana' }, note: null, ...over })
const aviso = (s: OrderStore) => { const f = checkoutOf(s).feedback.value; return f?.kind === 'error' ? f.message : f }
const llaves = () => api.createOrder.mock.calls.map(c => c[2].idempotencyKey)
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
let irA: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  documentoNuevoParaPruebas()
  for (const f of Object.values(api)) f.mockReset()
  irA = vi.spyOn(nav, 'assign').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('la respuesta se perdió', () => {
  it('sí llegó ⇒ ve su pedido, sin mandarlo otra vez; el carrito se vacía y queda como su último pedido', async () => {
    const s = pestana()
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockResolvedValue(existe())
    await send(s, cuerpo(s))
    expect(api.createOrder).toHaveBeenCalledTimes(1)
    expect(api.resolveOrder).toHaveBeenCalledWith(s.slug, llaves()[0])
    expect([s.screen.value, s.trackingToken.value, s.cart.value]).toEqual(['tracking', SEGUIMIENTO, []])
    expect(loadLastOrder(s.slug)).toMatchObject({ trackingToken: SEGUIMIENTO, orderNumber: 'W42', name: 'Ana' })
    expect(pendingAttempt(s.slug)).toBeNull()
  })

  it.each([['sin red', sinRed()], ['5xx', new ApiError('x', 502)], ['408', new ApiError('x', 408)]])(
    'no llegó (%s) ⇒ su carrito y sus datos siguen ahí con «Tu pedido no llegó»; nada se manda solo; «Pedir» manda lo que ve con OTRA llave',
    async (_n, falla) => {
      const s = pestana()
      s.go('details')
      api.createOrder.mockRejectedValueOnce(falla)
      api.resolveOrder.mockResolvedValue(CERRADO)
      await send(s, cuerpo(s))
      expect(aviso(s)).toBe('Tu pedido no llegó; confírmalo otra vez.')
      expect([s.screen.value, s.cart.value.length, checkoutOf(s).busy.value, pendingAttempt(s.slug)]).toEqual(['details', 1, false, null])
      expect(api.createOrder).toHaveBeenCalledTimes(1)

      api.createOrder.mockResolvedValue({ trackingToken: SEGUIMIENTO, orderNumber: 'W43' })
      await send(s, cuerpo(s, { note: 'sin crema' }))
      expect(api.createOrder.mock.calls[1][1].note).toBe('sin crema')
      expect(new Set(llaves()).size).toBe(2)
      expect(s.screen.value).toBe('tracking')
    },
  )

  it('sin red tampoco se puede preguntar: lo dice, sigue esperando y en cuanto vuelve la red lo sabe', async () => {
    vi.useFakeTimers()
    const s = pestana()
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockRejectedValue(sinRed())
    const fin = send(s, cuerpo(s))
    await vi.advanceTimersByTimeAsync(0)
    const c = checkoutOf(s)
    expect([c.busy.value, c.averigua.value?.sinRed]).toEqual([true, true])
    expect(pendingAttempt(s.slug)).not.toBeNull()

    // Espera creciente: 1.5, 3, 6, 12, 24 y de ahí 30 s.
    await vi.advanceTimersByTimeAsync(1_500 + 3_000 + 6_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(11_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(4)

    api.resolveOrder.mockResolvedValue(existe())
    window.dispatchEvent(new Event('online'))
    await fin
    expect(api.resolveOrder).toHaveBeenCalledTimes(5)
    expect([s.screen.value, c.busy.value, c.averigua.value]).toEqual(['tracking', false, null])
    expect(api.createOrder).toHaveBeenCalledTimes(1)
  })

  it('429 al preguntar ⇒ espera 30 s aunque la red «vuelva»; una respuesta que no se entiende no decide nada', async () => {
    vi.useFakeTimers()
    const s = pestana()
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockRejectedValueOnce(new ApiError('x', 429, 'RATE_LIMIT_EXCEEDED')).mockResolvedValueOnce({ hola: 1 }).mockResolvedValue(CERRADO)
    const fin = send(s, cuerpo(s))
    await vi.advanceTimersByTimeAsync(0)
    expect(checkoutOf(s).averigua.value).toEqual({ sinRed: false, tarda: false, puedeYa: false })
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(29_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(2)
    expect(pendingAttempt(s.slug)).not.toBeNull()
    await vi.advanceTimersByTimeAsync(30_000)
    await fin
    expect(aviso(s)).toBe('Tu pedido no llegó; confírmalo otra vez.')
  })

  it('un rechazo sin guardar (`CART_INVALID` sin `final`) no basta: primero se cierra la llave y luego se dice el rechazo', async () => {
    const s = pestana()
    api.createOrder.mockRejectedValue(new ApiError('x', 400, 'CART_INVALID', { issues: [] }))
    api.resolveOrder.mockResolvedValue(CERRADO)
    expect((await send(s, cuerpo(s))).kind).toBe('cartInvalid')
    expect(api.resolveOrder).toHaveBeenCalledTimes(1)
    expect(pendingAttempt(s.slug)).toBeNull()
  })

  it('…y si resulta que otro envío de esa llave sí lo creó, ve su pedido', async () => {
    const s = pestana()
    api.createOrder.mockRejectedValue(new ApiError('x', 400, 'CART_INVALID', { issues: [] }))
    api.resolveOrder.mockResolvedValue(existe())
    expect((await send(s, cuerpo(s))).kind).toBe('created')
  })

  it('un rechazo guardado (`final`) no pregunta nada', async () => {
    const s = pestana()
    api.createOrder.mockRejectedValue(new ApiError('x', 409, 'PRICE_CHANGED', { quote: { ...COTIZADO, total: 180 } }, false, true))
    expect((await send(s, cuerpo(s))).kind).toBe('priceChanged')
    expect(api.resolveOrder).not.toHaveBeenCalled()
  })
})

/** Pasa el tiempo de un envío: lo que otra pestaña mandó ya no puede ir en camino. */
const yaPaso = (slug: string) => {
  const k = llaveIntentoDePedido(slug)
  const todos = JSON.parse(localStorage.getItem(k) ?? '[]')
  localStorage.setItem(k, JSON.stringify(todos.map((i: any) => ({ ...i, startedAt: i.startedAt - TIMEOUT_MS }))))
}

describe('al abrir otra vez la tienda', () => {
  const perdido = async (slug = nuevoSlug(), carrito?: CartLine[], extra = {}) => {
    const s = pestana(slug, carrito)
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockReturnValue(new Promise(() => {})) // la página se cerró sin saberlo
    void send(s, cuerpo(s, extra))
    await flush()
    expect(pendingAttempt(slug)).not.toBeNull()
    api.resolveOrder.mockReset()
    return slug
  }

  it('recargó ⇒ arranca «comprobando» y sí llegó: ve su pedido', async () => {
    const slug = await perdido()
    api.resolveOrder.mockResolvedValue(existe())
    const s = recargar(slug)
    expect(checkoutOf(s).pending.value).toBe(true)
    await comprobar(s)
    expect([s.screen.value, s.cart.value, checkoutOf(s).pending.value]).toEqual(['tracking', [], false])
    expect(api.createOrder).toHaveBeenCalledTimes(1)
  })

  it('recargó y no llegó ⇒ a su carrito, con el aviso', async () => {
    const slug = await perdido()
    api.resolveOrder.mockResolvedValue(CERRADO)
    const s = recargar(slug)
    await comprobar(s)
    expect([s.screen.value, aviso(s)]).toEqual(['cart', 'Tu pedido no llegó; confírmalo otra vez.'])
  })

  it('el celular cerró la pestaña y la abre de nuevo (sin su carrito) ⇒ también lo sabe', async () => {
    const slug = await perdido()
    yaPaso(slug)
    api.resolveOrder.mockResolvedValue(CERRADO)
    const s = pestana(slug, [])
    await comprobar(s)
    expect([s.screen.value, aviso(s)]).toEqual(['menu', 'Tu pedido anterior no llegó al negocio. Si todavía lo quieres, vuelve a pedirlo.'])
  })

  it('estaba viendo otro pedido ⇒ no la saca de ahí ni la lleva a pagar; al salir de ahí, lo averigua y se lo enseña (r10 #4)', async () => {
    const slug = await perdido()
    yaPaso(slug)
    api.resolveOrder.mockResolvedValue(existe({ orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA }))
    otraPestanaParaPruebas()
    const s = createOrderStore(slug, { locale: 'es', trackingToken: 'O'.repeat(32) })
    s.host = document.createElement('div')
    const barra = vi.fn()
    s.host.addEventListener('avoqado:pedido-creado', barra)
    vi.useFakeTimers()
    const dejar = averiguarAlVolver(s)
    await comprobar(s)
    await vi.advanceTimersByTimeAsync(20_000)
    expect([barra.mock.calls.length, api.resolveOrder.mock.calls.length]).toEqual([0, 0]) // la liga de la barra sigue siendo la del que está viendo
    expect([s.screen.value, s.trackingToken.value]).toEqual(['tracking', 'O'.repeat(32)])
    s.go('menu') // «Pedir algo más»
    await vi.advanceTimersByTimeAsync(10)
    dejar()
    vi.useRealTimers()
    expect([s.screen.value, s.trackingToken.value, irA.mock.calls.length]).toEqual(['tracking', SEGUIMIENTO, 0])
    expect(loadLastOrder(slug)?.trackingToken).toBe(SEGUIMIENTO)
  })

  it('un intento que dejó la versión anterior de la tienda (en sessionStorage, con su token) también se resuelve', async () => {
    const slug = nuevoSlug()
    pestana(slug)
    sessionStorage.setItem(`avq_order_attempt:${slug}`, JSON.stringify({ key: 'k'.repeat(43), body: { items: [], customer: { name: 'Ana' } }, startedAt: Date.now(), token: null }))
    api.resolveOrder.mockResolvedValue(CERRADO)
    const s = recargar(slug)
    await comprobar(s)
    expect(api.resolveOrder).toHaveBeenCalledWith(slug, 'k'.repeat(43))
    expect(sessionStorage.getItem(`avq_order_attempt:${slug}`)).toBeNull()
  })

  it('otra pestaña lo supo justo antes de que ésta, con otro carrito, preguntara ⇒ no se queda «comprobando»', async () => {
    const slug = await perdido()
    const s = recargar(slug)
    const c = checkoutOf(s)
    expect(c.pending.value).toBe(true)
    localStorage.removeItem(`avq_order_attempt:${slug}`)
    s.cart.value = []
    await comprobar(s)
    expect([c.pending.value, c.busy.value, c.referencia.value]).toEqual([false, false, 1])
    expect(api.resolveOrder).not.toHaveBeenCalled()
  })

  it('sin nada pendiente no pregunta nada', async () => {
    const s = pestana()
    await comprobar(s)
    expect(api.resolveOrder).not.toHaveBeenCalled()
    expect([s.screen.value, aviso(s)]).toEqual(['menu', null])
  })
})

describe('dos pestañas: nunca dos pedidos de la misma compra', () => {
  /** El SERVIDOR: cuenta los pedidos de verdad, por llave. */
  function servidor() {
    const pedidos = new Map<string, string>()
    const cerradas = new Set<string>()
    const crear = (key: string) => {
      if (cerradas.has(key)) throw new ApiError('x', 409, 'IDEMPOTENCY_KEY_CONFLICT', undefined, false, true)
      if (!pedidos.has(key)) pedidos.set(key, `${pedidos.size}`.padStart(32, 'T'))
      return { trackingToken: pedidos.get(key)!, orderNumber: `W${pedidos.size}` }
    }
    api.resolveOrder.mockImplementation(async (_s: string, key: string) => {
      if (pedidos.has(key)) return existe({ trackingToken: pedidos.get(key)! })
      cerradas.add(key)
      return CERRADO
    })
    return { pedidos, crear }
  }

  it('la primera perdió su respuesta y la segunda toca «Pedir» (hasta con otra nota) ⇒ le enseña el que sí llegó: UN pedido', async () => {
    const { pedidos, crear } = servidor()
    const slug = nuevoSlug()
    const a = pestana(slug)
    api.createOrder.mockImplementationOnce(async (_s: string, _b: unknown, o: any) => { crear(o.idempotencyKey); throw sinRed() })
    const resolver = api.resolveOrder.getMockImplementation()!
    api.resolveOrder.mockReturnValueOnce(new Promise(() => {})) // la primera se queda «comprobando»
    void send(a, cuerpo(a))
    await flush()
    yaPaso(slug)
    const b = pestana(slug)
    api.resolveOrder.mockImplementation(resolver)
    await send(b, cuerpo(b, { note: 'sin crema' }))
    expect(pedidos.size).toBe(1)
    expect(api.createOrder).toHaveBeenCalledTimes(1)
    expect([b.screen.value, b.trackingToken.value]).toEqual(['tracking', [...pedidos.values()][0]])
    // Ese salió sin la nota que escribió aquí: se le dice, y lo de aquí se queda.
    expect([b.cart.value.length, b.notice.value]).toEqual([1, 'Este pedido ya lo habías mandado. Lo que estabas pidiendo sigue en tu carrito.'])
  })

  it('otro carrito en la segunda ⇒ se le enseña el anterior, se le dice, y lo que armaba sigue en su carrito', async () => {
    const { crear } = servidor()
    const slug = nuevoSlug()
    const a = pestana(slug)
    api.createOrder.mockImplementationOnce(async (_s: string, _b: unknown, o: any) => { crear(o.idempotencyKey); throw sinRed() })
    const resolver = api.resolveOrder.getMockImplementation()!
    api.resolveOrder.mockReturnValueOnce(new Promise(() => {}))
    void send(a, cuerpo(a))
    await flush()
    yaPaso(slug)
    const b = pestana(slug, [linea({ productId: 'p-agua', quantity: 1 })])
    api.resolveOrder.mockImplementation(resolver)
    await send(b, cuerpo(b))
    expect([b.screen.value, b.cart.value.length]).toEqual(['tracking', 1])
    expect(b.notice.value).toBe('Este pedido ya lo habías mandado. Lo que estabas pidiendo sigue en tu carrito.')
  })

  it('el de la primera no llegó ⇒ la segunda lo sabe y, al confirmarlo, manda el suyo; el tardío de la primera choca y no crea', async () => {
    const { pedidos, crear } = servidor()
    const slug = nuevoSlug()
    const a = pestana(slug)
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, _b: unknown, o: any) => new Promise((ok, no) => {
      llega = () => { try { ok(crear(o.idempotencyKey)) } catch (e) { no(e) } }
    }))
    const deA = send(a, cuerpo(a))
    yaPaso(slug)
    const b = pestana(slug)
    api.createOrder.mockImplementation(async (_s: string, _b: unknown, o: any) => crear(o.idempotencyKey))
    await send(b, cuerpo(b))
    expect([pedidos.size, aviso(b)]).toEqual([0, 'Tu pedido no llegó; confírmalo otra vez.'])
    await send(b, cuerpo(cotizada(b)))
    expect([pedidos.size, b.screen.value]).toEqual([1, 'tracking'])
    llega()
    await deA
    expect(pedidos.size).toBe(1)
    // Su carrito ya se pidió en la otra: no se le dice que lo vuelva a pedir.
    expect([aviso(a), a.cart.value, a.screen.value]).toEqual(['Tu carrito cambió en otra pestaña: ahora está vacío.', [], 'menu'])
  })

  it('la respuesta de la primera llega cuando la segunda ya resolvió ése y pidió otro ⇒ el último pedido sigue siendo el de la segunda', async () => {
    const slug = nuevoSlug()
    const a = pestana(slug)
    let llega!: (v: unknown) => void
    api.createOrder.mockReturnValueOnce(new Promise(ok => (llega = ok)))
    const deA = send(a, cuerpo(a))
    yaPaso(slug)
    const b = pestana(slug, [linea({ lineId: 'l9', productId: 'p-agua' })])
    api.resolveOrder.mockResolvedValue(existe())
    await send(b, cuerpo(b)) // ve el de la primera
    api.createOrder.mockResolvedValueOnce({ trackingToken: 'B'.repeat(32), orderNumber: 'W43' })
    await send(b, cuerpo(cotizada(b)))
    expect(loadLastOrder(slug)?.orderNumber).toBe('W43')
    llega({ trackingToken: SEGUIMIENTO, orderNumber: 'W42' })
    await deA
    expect([a.trackingToken.value, loadLastOrder(slug)?.orderNumber]).toEqual([SEGUIMIENTO, 'W43'])
  })

  it('la otra pestaña quedó con la versión anterior de la tienda: su «al llegar» sin respuesta y éste, igual, llevan la MISMA llave', async () => {
    const s = pestana()
    s.info.value = infoDe({ status: 'OFFLINE', alLlegar: { permitido: true, abrimos: null, valeHasta: '2026-12-22T21:00:00Z' } })
    const body = { ...cuerpo(s), modalidad: 'AL_LLEGAR' as const }
    const key = 'k'.repeat(43)
    localStorage.setItem(`avq_card_attempt:${s.slug}`, JSON.stringify([
      { attempt: { key, body, startedAt: 1, token: null }, huella: JSON.stringify([null, body]), hasta: Date.now() + 60_000 },
    ]))
    api.createOrder.mockResolvedValue({ trackingToken: SEGUIMIENTO, orderNumber: 'W1', guardado: true, replay: true })
    await send(s, body)
    expect(llaves()).toEqual([key])
  })

  it('una respuesta sólo toca SU intento: la de la primera, al llegar tarde, no borra el de la segunda', async () => {
    const slug = nuevoSlug()
    const a = pestana(slug)
    let llega!: (v: unknown) => void
    api.createOrder.mockReturnValueOnce(new Promise(ok => (llega = ok)))
    const deA = send(a, cuerpo(a))
    yaPaso(slug)
    const b = pestana(slug)
    api.resolveOrder.mockResolvedValueOnce(CERRADO).mockReturnValue(new Promise(() => {}))
    api.createOrder.mockRejectedValue(sinRed())
    await send(b, cuerpo(b)) // el de la primera no llegó
    void send(b, cuerpo(b))
    await flush()
    const deB = pendingAttempt(slug)!.key
    llega({ trackingToken: SEGUIMIENTO, orderNumber: 'W1' })
    await deA
    expect(pendingAttempt(slug)?.key).toBe(deB)
  })
})

describe('de quién es', () => {
  const deAna = async (slug: string, extra = {}) => {
    entrar(slug, 'ana')
    const s = recargar(slug, [linea()])
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockReturnValue(new Promise(() => {}))
    void send(s, cuerpo(s, extra))
    await flush()
    api.resolveOrder.mockReset()
    return s
  }

  it('«Cerrar sesión» no lo olvida: se queda la llave sin sus datos; a quien sigue no se le enseña, y espera a que ella vuelva', async () => {
    const slug = nuevoSlug()
    await deAna(slug)
    soltarLaPagina(slug, 'reservas', undefined, () => null)
    borrarSesion(slug)
    expect(pendingAttempt(slug)).toMatchObject({ cliente: 'ana' })
    expect(localStorage.getItem(`avq_order_attempt:${slug}`)).not.toMatch(/Ana|p-flauta/)

    const eva = pestana(slug)
    await comprobar(eva)
    expect([eva.screen.value, eva.cart.value.length, aviso(eva), checkoutOf(eva).pending.value]).toEqual(['menu', 1, null, false])
    expect(api.resolveOrder).not.toHaveBeenCalled()
    expect(pendingAttempt(slug)).toMatchObject({ cliente: 'ana' })
  })

  it('…y si quien sigue toca «Pedir», el suyo sale con ese toque', async () => {
    const slug = nuevoSlug()
    await deAna(slug)
    soltarLaPagina(slug, 'reservas', undefined, () => null)
    borrarSesion(slug)
    api.resolveOrder.mockResolvedValue(existe())
    const eva = pestana(slug)
    api.createOrder.mockResolvedValue({ trackingToken: 'E'.repeat(32), orderNumber: 'W50' })
    await send(eva, cuerpo(eva, { customer: { name: 'Eva' } }))
    expect([eva.screen.value, eva.trackingToken.value, eva.cart.value]).toEqual(['tracking', 'E'.repeat(32), []])
  })

  it('entró otra con su cuenta ⇒ ni se le enseña ni la lleva a pagar lo de Ana', async () => {
    const slug = nuevoSlug()
    await deAna(slug, { paymentMode: 'CARD_ONLINE' })
    entrar(slug, 'eva')
    api.resolveOrder.mockResolvedValue(existe({ orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA }))
    const eva = recargar(slug)
    await comprobar(eva)
    expect([eva.screen.value, loadLastOrder(slug)]).toEqual(['menu', null])
    expect(irA).not.toHaveBeenCalled()
  })

  it('entró OTRA en otra pestaña mientras este «Pedir» de Ana esperaba saber del anterior ⇒ lo que Ana confirmó no sale con la sesión de Eva', async () => {
    const slug = nuevoSlug()
    await deAna(slug)
    let contesta!: (r: unknown) => void
    api.resolveOrder.mockReturnValue(new Promise(ok => { contesta = ok }))
    const s = recargar(slug, [linea()])
    const p = send(s, cuerpo(s))
    entrar(slug, 'eva')
    entroEnLaTienda(s, sesionDe('eva') as any)
    contesta(CERRADO)
    expect([(await p).kind, api.createOrder.mock.calls.length]).toEqual(['ajena', 1])
  })

  it('salió y vuelve a entrar ELLA ⇒ sigue siendo suyo: ve su pedido', async () => {
    const slug = nuevoSlug()
    await deAna(slug)
    soltarLaPagina(slug, 'reservas', undefined, () => null)
    borrarSesion(slug)
    entrar(slug, 'ana')
    api.resolveOrder.mockResolvedValue(existe())
    const s = recargar(slug)
    await comprobar(s)
    expect([s.screen.value, s.trackingToken.value]).toEqual(['tracking', SEGUIMIENTO])
  })

  it('cerró sesión en OTRA pestaña mientras se averiguaba aquí ⇒ esta pestaña ya no le enseña ni le abre nada', async () => {
    const slug = nuevoSlug()
    entrar(slug, 'ana')
    const s = recargar(slug, [linea()])
    api.createOrder.mockRejectedValue(sinRed())
    let contesta!: (r: unknown) => void
    api.resolveOrder.mockReturnValue(new Promise(ok => { contesta = ok }))
    const p = send(s, cuerpo(s, { paymentMode: 'CARD_ONLINE' }))
    await flush()
    registrarSalida(slug)
    borrarSesion(slug)
    contesta(existe({ orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA }))
    expect((await p).kind).toBe('ajena')
    expect([s.screen.value, loadLastOrder(slug), aviso(s)]).toEqual(['menu', null, null])
    expect(irA).not.toHaveBeenCalled()
  })

  describe('ELLA vuelve a entrar con la tienda abierta', () => {
    const vuelve = async (carrito?: CartLine[]) => {
      const slug = nuevoSlug()
      await deAna(slug)
      yaPaso(slug)
      soltarLaPagina(slug, 'reservas', undefined, () => null)
      borrarSesion(slug)
      let contesta!: (r: unknown) => void, falla!: (e: Error) => void
      api.resolveOrder.mockReturnValue(new Promise((ok, no) => { contesta = ok; falla = no }))
      const s = pestana(slug, carrito)
      await comprobar(s)
      expect([checkoutOf(s).busy.value, api.resolveOrder.mock.calls.length]).toEqual([false, 0]) // es de alguien que salió: ni se nota
      entrar(slug, 'ana')
      entroEnLaTienda(s, sesionDe('ana') as any)
      return { slug, s, contesta: async (r: unknown) => { contesta(r); await flush() }, falla: async (e: Error) => { falla(e); await flush() } }
    }

    it('se tapa la pantalla (no puede pedir otro) y al saberse ve su pedido', async () => {
      const { s, contesta } = await vuelve()
      expect(checkoutOf(s).busy.value).toBe(true)
      await contesta(existe())
      expect([s.screen.value, s.trackingToken.value, checkoutOf(s).busy.value]).toEqual(['tracking', SEGUIMIENTO, false])
      expect(api.createOrder).toHaveBeenCalledTimes(1)
    })

    it('…y si tocó «Pedir» en ese instante (aunque sea con otro carrito), no se manda: ve el que sí llegó', async () => {
      const { s, contesta } = await vuelve([linea({ lineId: 'l2', productId: 'p-agua' })])
      const p = send(s, cuerpo(s))
      await contesta(existe())
      await p
      expect(api.createOrder).toHaveBeenCalledTimes(1)
      expect([s.screen.value, s.trackingToken.value, s.cart.value.length]).toEqual(['tracking', SEGUIMIENTO, 1])
    })

    it('…y si ése no había llegado, se le dice y no sale nada sin que lo confirme', async () => {
      const { s, contesta } = await vuelve([linea({ lineId: 'l2', productId: 'p-agua' })])
      api.createOrder.mockResolvedValue({ trackingToken: 'N'.repeat(32), orderNumber: 'W9' })
      const p = send(s, cuerpo(s))
      await contesta(CERRADO)
      await p
      expect([api.createOrder.mock.calls.length, aviso(s), s.cart.value.length]).toEqual([1, 'Tu pedido no llegó; confírmalo otra vez.', 1])
      await send(s, cuerpo(s))
      expect([api.createOrder.mock.calls.length, s.trackingToken.value, s.cart.value]).toEqual([2, 'N'.repeat(32), []])
    })

    it('…pero si mientras tanto entró OTRA, no sale con la sesión de ella', async () => {
      const { slug, s, contesta } = await vuelve([linea({ lineId: 'l2', productId: 'p-agua' })])
      const p = send(s, cuerpo(s))
      entrar(slug, 'eva')
      entroEnLaTienda(s, sesionDe('eva') as any)
      await contesta(CERRADO)
      expect([(await p).kind, api.createOrder.mock.calls.length]).toEqual(['ajena', 1])
    })

    it('…y si sale otra vez antes de saberse, la pantalla se destapa y nada se le enseña a quien sigue', async () => {
      const { slug, s, falla } = await vuelve()
      await falla(sinRed())
      const c = checkoutOf(s)
      expect([c.busy.value, c.averigua.value?.sinRed]).toEqual([true, true])
      soltarLaPagina(slug, 'pedidos', undefined, () => null)
      borrarSesion(slug)
      await flush()
      expect([c.busy.value, c.averigua.value, c.feedback.value, s.trackingToken.value, loadLastOrder(slug)]).toEqual([false, null, null, null, null])
      expect(api.resolveOrder).toHaveBeenCalledTimes(1)
      expect(pendingAttempt(slug)).toMatchObject({ cliente: 'ana' })
    })
  })

  it('sólo se venció su sesión (nadie la cerró) ⇒ sigue siendo suyo', async () => {
    const slug = nuevoSlug()
    await deAna(slug)
    borrarSesion(slug)
    api.resolveOrder.mockResolvedValue(existe())
    const s = recargar(slug)
    await comprobar(s)
    expect(s.screen.value).toBe('tracking')
  })
})

describe('con tarjeta', () => {
  const conTarjeta = (slug = nuevoSlug()) => {
    entrar(slug, 'ana')
    return recargar(slug, [linea()])
  }
  const pagar = (s: OrderStore, over = {}) => cuerpo(s, { paymentMode: 'CARD_ONLINE', ...over })

  it('se perdió la respuesta con su página ⇒ la recupera y la abre: un solo borrador', async () => {
    const s = conTarjeta()
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockResolvedValue(existe({ orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA }))
    await send(s, pagar(s))
    expect(irA).toHaveBeenCalledWith(PAGINA)
    expect(api.createOrder).toHaveBeenCalledTimes(1)
  })

  it('el borrador ya no se paga ahí (venció o ya se resolvió) ⇒ su seguimiento, sin abrir nada', async () => {
    const s = conTarjeta()
    api.createOrder.mockRejectedValue(sinRed())
    api.resolveOrder.mockResolvedValue(existe({ orderNumber: '', status: 'PAYMENT_NOT_COMPLETED', checkoutUrl: PAGINA }))
    await send(s, pagar(s))
    expect(s.screen.value).toBe('tracking')
    expect(irA).not.toHaveBeenCalled()
  })

  it('el banco no da la página ⇒ no se da por cerrado: sigue «comprobando» hasta que el SERVIDOR lo diga, y pagar en caja espera a eso', async () => {
    vi.useFakeTimers()
    const s = conTarjeta()
    const sinPagina = new ApiError('x', 502, 'CARD_PROVIDER_UNAVAILABLE')
    api.createOrder.mockRejectedValueOnce(sinPagina)
    api.resolveOrder.mockRejectedValue(sinPagina)
    const fin = send(s, pagar(s))
    await vi.advanceTimersByTimeAsync(5_000)
    expect([!!checkoutOf(s).averigua.value, pendingAttempt(s.slug)?.key]).toEqual([true, llaves()[0]])
    // Lo cerró él (30 s sin página: nadie la vio): ahora sí puede pagar en caja, con otra llave.
    api.resolveOrder.mockResolvedValue(CERRADO)
    await vi.advanceTimersByTimeAsync(30_000)
    await fin
    expect(aviso(s)).toBe('Tu pedido no llegó; confírmalo otra vez.')
    api.createOrder.mockResolvedValueOnce({ trackingToken: SEGUIMIENTO, orderNumber: 'W9' })
    await send(s, cuerpo(s))
    expect([new Set(llaves()).size, s.screen.value]).toEqual([2, 'tracking'])
  })

  it('en otra pestaña con ese carrito quiere pagar en caja mientras la página se consigue ⇒ ve el que está por pagar (ahí lo cancela si quiere); no hay otro pedido', async () => {
    vi.useFakeTimers()
    const slug = nuevoSlug()
    const a = conTarjeta(slug)
    api.createOrder.mockReturnValueOnce(new Promise(() => {}))
    void send(a, pagar(a))
    await vi.advanceTimersByTimeAsync(0)
    const b = recargar(slug, [linea()])
    api.resolveOrder.mockRejectedValueOnce(new ApiError('x', 502, 'CARD_PROVIDER_UNAVAILABLE'))
      .mockResolvedValue(existe({ orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA }))
    const fin = send(b, cuerpo(b))
    await vi.advanceTimersByTimeAsync(5_000)
    await fin
    expect([b.screen.value, b.trackingToken.value, irA.mock.calls.length]).toEqual(['tracking', SEGUIMIENTO, 0])
    expect(api.createOrder).toHaveBeenCalledTimes(1)
  })
})
