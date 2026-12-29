// hz:16b4e757:D4 (dirección tras codex-v3 r8): un solo carrito por negocio y navegador, con la llave de su pedido. Aquí cada pestaña tiene su
// sessionStorage y el localStorage es de todas; `storage` les avisa a las demás, como en el navegador, salvo a la que está dormida.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ createOrder: vi.fn(), resolveOrder: vi.fn(), getTracking: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn(), quote: vi.fn() }))
vi.mock('./api', async () => ({ ...(await vi.importActual<typeof import('./api')>('./api')), ...api }))

import { ApiError, TIMEOUT_MS } from './api'
import { addLine, type CartLine } from './cart'
import { llaveDelPedido, soltarCompraConTarjeta } from './attempt'
import { averiguarAlVolver, buildOrderBody, checkoutOf, comprobar, continuarAlPago, entroEnLaTienda, nav, otraPestanaParaPruebas, salioEnLaTienda, send } from './checkout'
import { createOrderStore, type OrderStore } from './store'
import { loadLastOrder } from './session'
import { borrarSesion, clienteDelToken, documentoNuevoParaPruebas, guardarSesion, llaveIntentoDePedido } from '../lib/sesionDeCliente'
import type { CreateOrderBody, StoreInfo } from './types'

const linea = (over = {}): CartLine => ({ lineId: 'l1', productId: 'p-flauta', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [], ...over })
const agua = linea({ lineId: 'l9', productId: 'p-agua', name: 'Agua', quantity: 1 })
const COTIZADO = { ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] }
const PAGINA = 'https://checkout.stripe.com/c/pay/'
const CAMBIO = 'Tu carrito cambió en otra pestaña. Revísalo.'
const VACIO = 'Tu carrito cambió en otra pestaña: ahora está vacío.'
const YA_MANDADO = 'Este pedido ya lo habías mandado. Lo que estabas pidiendo sigue en tu carrito.'
const YA_MANDADO_VACIO = 'Este pedido ya lo habías mandado. Si cambiaste algo después, no va en él.'
const NO_LLEGO = 'Tu pedido no llegó; confírmalo otra vez.'
const sesionDe = (sub: string) => ({
  token: `x.${btoa(JSON.stringify({ sub, v: 1 }))}.y`, customer: { id: sub, firstName: sub, lastName: null, email: null, phone: null },
  contactos: [{ tipo: 'EMAIL' as const, valor: `${sub}@x.mx`, metodo: 'EMAIL_CODE' as const, probadoEn: 1 }],
})

/** El SERVIDOR: una llave es de un solo pedido; la misma solicitud lo repite y otra choca. `sinPagina`: el banco no la dio y se cerró. */
interface Pedido { trackingToken: string; orderNumber: string; body: CreateOrderBody; huella: string; status: string; checkoutUrl?: string; sinPagina?: boolean }
let pedidos: Map<string, Pedido>
let cerradas: Set<string>
let falla: 'antes' | 'despues' | null
/** El negocio en pausa: el rechazo se guarda con la llave y la cuenta de quien pidió; a otra cuenta no la frena. */
let enPausa: boolean
let rechazos: Set<string>
const crear = (key: string, body: CreateOrderBody, token?: string) => {
  const huella = JSON.stringify([token ? clienteDelToken(token) : null, { ...body, note: null, customer: { ...body.customer, email: null } }])
  const ya = pedidos.get(key)
  if (cerradas.has(key) || (ya && ya.huella !== huella)) throw new ApiError('x', 409, 'IDEMPOTENCY_KEY_CONFLICT', undefined, false, true)
  const rechazo = `${token ? clienteDelToken(token) : null}:${key}`
  if (!ya && enPausa) rechazos.add(rechazo)
  if (!ya && rechazos.has(rechazo)) throw new ApiError('En pausa', 409, 'ORDERING_PAUSED', undefined, false, true)
  const card = body.paymentMode === 'CARD_ONLINE'
  const p = ya ?? {
    trackingToken: `${pedidos.size + 1}`.padStart(32, 'T'), orderNumber: card ? '' : `W${pedidos.size + 1}`, body, huella,
    status: card ? 'AWAITING_PAYMENT' : 'PENDING_ACCEPTANCE', ...(card ? { checkoutUrl: PAGINA + (pedidos.size + 1) } : {}),
  }
  pedidos.set(key, p)
  return { trackingToken: p.trackingToken, orderNumber: p.orderNumber, status: p.status, ...(card ? { checkoutUrl: p.checkoutUrl, total: '170.00' } : {}), ...(ya ? { replay: true } : {}) }
}
const resolver = async (_s: string, key: string) => {
  const p = pedidos.get(key)
  if (!p) cerradas.add(key)
  return p && !p.sinPagina ? { estado: 'EXISTE', trackingToken: p.trackingToken, orderNumber: p.orderNumber, status: p.status, ...(p.checkoutUrl ? { checkoutUrl: p.checkoutUrl } : {}) } : { estado: 'CERRADO' }
}
const folios = () => [...pedidos.values()].map(p => p.trackingToken)
const llaves = () => api.createOrder.mock.calls.map(c => c[2].idempotencyKey as string)

interface Pestana { s: OrderStore; guarda: Record<string, string>; dormida?: boolean }
let activa: Pestana | null
let abiertas: Pestana[]
const usar = (p: Pestana) => {
  if (activa) activa.guarda = { ...sessionStorage }
  sessionStorage.clear()
  for (const [k, v] of Object.entries(p.guarda)) sessionStorage.setItem(k, v)
  activa = p
  return p.s
}
const abrir = (slug: string, guarda: Record<string, string> = {}): Pestana => {
  const p = { guarda } as Pestana
  usar(p)
  documentoNuevoParaPruebas()
  otraPestanaParaPruebas()
  p.s = createOrderStore(slug, { locale: 'es' })
  p.s.quote.value = COTIZADO
  p.s.info.value = { venue: { slug, name: 'x' }, status: 'OPEN', reason: null, requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } } as unknown as StoreInfo
  checkoutOf(p.s)
  abiertas.push(p)
  return p
}
let n = 0
const conCarrito = (carrito: CartLine[] = [linea()]) => { const p = abrir(`solo${++n}`); pon(p, carrito); return p }
const recarga = (p: Pestana) => { usar(p); p.s.dispose(); abiertas = abiertas.filter(x => x !== p); return abrir(p.s.slug, { ...sessionStorage }) }
const duplicar = (p: Pestana) => { usar(p); return abrir(p.s.slug, { ...sessionStorage }) }
/** El navegador les avisa a las demás pestañas (aquí todas oyen el mismo `window`; la que escribió ya lo tiene). A una dormida no le llega. */
const avisa = (slug: string) => {
  if (!abiertas.some(p => p.dormida)) window.dispatchEvent(new StorageEvent('storage', { key: `avq_order_cart:${slug}` }))
}
const pon = (p: Pestana, carrito: CartLine[]) => { usar(p).cart.value = carrito; avisa(p.s.slug) }
const cuerpo = (s: OrderStore, over: Partial<Parameters<typeof buildOrderBody>[1]> = {}) => {
  s.quote.value = COTIZADO
  return buildOrderBody(s, { customer: { name: 'Ana' }, note: null, ...over })
}
const pedir = async (p: Pestana, over = {}) => {
  usar(p)
  if (p.s.screen.value !== 'details') p.s.go('details')
  const r = await send(p.s, cuerpo(p.s, over))
  avisa(p.s.slug)
  return r
}
const entra = (p: Pestana, sub: string) => {
  usar(p)
  guardarSesion(p.s.slug, { ...sesionDe(sub), guardadaEn: Date.now() })
  entroEnLaTienda(p.s, sesionDe(sub) as any)
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
/** Pasa el tiempo de un envío: lo que otra pestaña mandó ya no puede ir en camino. */
const yaPaso = (slug: string) => {
  const k = llaveIntentoDePedido(slug)
  const todos = JSON.parse(localStorage.getItem(k) ?? '[]')
  localStorage.setItem(k, JSON.stringify(todos.map((i: any) => ({ ...i, startedAt: i.startedAt - TIMEOUT_MS }))))
}
/** Pide, el pedido se hace (o no) y la respuesta nunca vuelve: la pestaña muere averiguando. */
const pierde = async (p: Pestana, over = {}, f: 'antes' | 'despues' = 'despues') => {
  falla = f
  api.resolveOrder.mockReturnValueOnce(new Promise(() => {}))
  void pedir(p, over)
  await flush()
  yaPaso(p.s.slug)
  otraPestanaParaPruebas()
}
const ve = (p: Pestana) => [p.s.screen.value, p.s.trackingToken.value]
const dice = (p: Pestana) => { const f = checkoutOf(p.s).feedback.value; return p.s.notice.value ?? (f?.kind === 'error' ? f.message : null) }
const lleva = (p: Pestana) => p.s.cart.value.map(l => [(l as any).productId, l.quantity])
/** Lo que se ve al terminar: cuántos pedidos hay, cuántas veces fue al banco, qué pedido ve, cuánto le quedó en el carrito y qué se le dijo. */
const visto = (p: Pestana) => [folios().length, irA.mock.calls.length, ve(p), p.s.cart.value.length, dice(p)]
const conWhatsapp = { customer: { name: 'Ana', phone: '+525512345678' } }
const conTarjeta = { paymentMode: 'CARD_ONLINE' as const, customer: { name: 'Ana', phone: '+525512345678' } }
let irA: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  for (const p of abiertas ?? []) p.s.dispose()
  activa = null
  abiertas = []
  pedidos = new Map()
  cerradas = new Set()
  falla = null
  enPausa = false
  rechazos = new Set()
  documentoNuevoParaPruebas()
  for (const f of Object.values(api)) f.mockReset()
  api.createOrder.mockImplementation(async (_s: string, body: CreateOrderBody, o: { idempotencyKey: string; token?: string }) => {
    const f = falla
    falla = null
    const r = f === 'antes' ? null : crear(o.idempotencyKey, body, o.token)
    if (f) throw new ApiError('Sin conexión', 0, undefined, undefined, true)
    return r
  })
  api.resolveOrder.mockImplementation(resolver)
  irA = vi.spyOn(nav, 'assign').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('es el mismo en todas las pestañas', () => {
  it('lo que agrega en una sale en la otra; cerrar la pestaña y volver a escanear el QR lo conserva', () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    expect(lleva(b)).toEqual([['p-flauta', 2]])
    pon(b, [...b.s.cart.value, agua])
    expect(lleva(a)).toEqual([['p-flauta', 2], ['p-agua', 1]])
    a.s.dispose()
    b.s.dispose()
    expect(lleva(abrir(a.s.slug))).toEqual([['p-flauta', 2], ['p-agua', 1]])
    expect(lleva(abrir('otro-negocio'))).toEqual([])
  })

  it('un renglón dañado se descarta y los demás siguen', () => {
    const a = conCarrito([linea(), agua]), k = `avq_order_cart:${a.s.slug}`, g = JSON.parse(localStorage.getItem(k)!)
    localStorage.setItem(k, JSON.stringify({ ...g, lineas: [{ ...g.lineas[0], quantity: 'dos' }, g.lineas[1]] }))
    avisa(a.s.slug)
    expect([lleva(a), lleva(abrir(a.s.slug))]).toEqual([[['p-agua', 1]], [['p-agua', 1]]])
  })

  it('dura 24 h desde el último cambio: al abrir después, empieza vacío', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const a = conCarrito()
    vi.setSystemTime(Date.now() + 23 * 3_600_000)
    expect(lleva(abrir(a.s.slug))).toHaveLength(1)
    vi.setSystemTime(Date.now() + 2 * 3_600_000)
    expect(lleva(abrir(a.s.slug))).toEqual([])
  })

  it('un carrito de hace más de 24 h: lo pide, no llega y recarga ⇒ «confírmalo otra vez», y ahí sigue (r9 #6)', async () => {
    const a = conCarrito()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 25 * 3_600_000)
    await pierde(a, {}, 'antes')
    const b = recarga(a)
    await comprobar(b.s)
    expect([dice(b), lleva(b)]).toEqual([NO_LLEGO, [['p-flauta', 2]]])
  })

  it.each([['cart'], ['details'], ['otp']] as const)('si estaba en «%s», regresa a su carrito y se le dice; en la carta sólo cambia la barra', pantalla => {
    const a = conCarrito(), b = abrir(a.s.slug)
    usar(b).go(pantalla)
    pon(a, [linea({ quantity: 3 })])
    expect([b.s.screen.value, dice(b), lleva(b)]).toEqual(['cart', CAMBIO, [['p-flauta', 3]]])
    checkoutOf(b.s).feedback.value = null
    b.s.go('menu')
    pon(a, [linea({ quantity: 4 })])
    expect([b.s.screen.value, dice(b), lleva(b)]).toEqual(['menu', null, [['p-flauta', 4]]])
  })

  it('la otra pestaña pidió ⇒ aquí el carrito se vacía, con su nota, y se le dice', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    usar(b).go('details')
    checkoutOf(b.s).draft.value = { ...checkoutOf(b.s).draft.value, note: 'sin crema' }
    await pedir(a)
    expect([ve(a), b.s.screen.value, dice(b), lleva(b), checkoutOf(b.s).draft.value.note]).toEqual([['tracking', folios()[0]], 'menu', VACIO, [], ''])
  })

  it('con el almacenamiento bloqueado, cada pestaña lleva el suyo y no truena', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqueado') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqueado') })
    const a = abrir(`solo${++n}`)
    a.s.cart.value = [linea()]
    a.s.cart.value = [linea({ quantity: 3 })]
    expect(lleva(a)).toEqual([['p-flauta', 3]])
  })
})

describe('una pestaña dormida no escribe ni manda lo viejo (Astra 5)', () => {
  it('toca «Pedir» con lo que veía antes ⇒ no se manda: ve su carrito de ahora y lo confirma', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    b.dormida = true
    pon(a, [linea({ quantity: 3 })])
    expect(lleva(b)).toEqual([['p-flauta', 2]])
    await pedir(b)
    expect([folios().length, api.createOrder.mock.calls.length, b.s.screen.value, dice(b), lleva(b)]).toEqual([0, 0, 'cart', CAMBIO, [['p-flauta', 3]]])
    await pedir(b)
    expect([folios().length, [...pedidos.values()][0].body.items[0].quantity]).toEqual([1, 3])
  })

  it('la otra ya pidió ⇒ su «Pedir» no hace otro', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    b.dormida = true
    await pedir(a)
    await pedir(b)
    expect([folios().length, api.createOrder.mock.calls.length, b.s.screen.value, dice(b), lleva(b)]).toEqual([1, 1, 'menu', VACIO, []])
  })

  it('agrega algo sin haberse enterado ⇒ no pisa lo de la otra: ve lo que hay y se le dice', () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    b.dormida = true
    pon(a, [linea({ quantity: 5 })])
    usar(b).go('cart')
    b.s.cart.value = addLine(b.s.cart.value, agua as any)
    expect([lleva(b), dice(b)]).toEqual([[['p-flauta', 5]], CAMBIO])
    expect(lleva(abrir(a.s.slug))).toEqual([['p-flauta', 5]])
  })

  it('al volver a la pestaña se pone al día, también si el navegador la regresó como estaba («atrás»)', () => {
    for (const evento of [() => document.dispatchEvent(new Event('visibilitychange')), () => window.dispatchEvent(new Event('pageshow'))]) {
      const a = conCarrito(), b = abrir(a.s.slug)
      usar(a).cart.value = [linea({ quantity: 7 })] // sin aviso: `b` no lo oyó
      expect(lleva(b)).toEqual([['p-flauta', 2]])
      evento()
      expect(lleva(b)).toEqual([['p-flauta', 7]])
    }
  })

  it('verifica su código mientras en la otra cambió el carrito ⇒ no sale lo de antes', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    usar(b).go('otp')
    const viejo = cuerpo(b.s)
    pon(a, [linea({ quantity: 3 })])
    usar(b)
    await send(b.s, viejo)
    expect([folios().length, b.s.screen.value, dice(b)]).toEqual([0, 'cart', CAMBIO])
  })

  it('cambia mientras se averigua el de antes ⇒ no sale nada: se le dice que aquél no llegó y ve su carrito como está', async () => {
    const a = conCarrito()
    await pierde(a, {}, 'antes')
    const b = abrir(a.s.slug)
    let llega!: () => void
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deB = pedir(b)
    await flush()
    pon(a, [linea({ quantity: 3 })])
    usar(b)
    llega()
    await deB
    expect([folios().length, b.s.screen.value, dice(b), lleva(b)]).toEqual([0, 'cart', NO_LLEGO, [['p-flauta', 3]]])
  })
})

describe('una compra, un pedido', () => {
  it('cambia el carrito mientras ése va en camino ⇒ no se le mueve la pantalla; al saberse que no llegó, a su carrito, que se cotiza otra vez', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    let llega!: () => void
    falla = 'antes'
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deA = pedir(a)
    await flush()
    pon(b, [linea(), agua])
    expect([a.s.screen.value, dice(a), lleva(a).length]).toEqual(['details', null, 2])
    usar(a)
    llega()
    await deA
    expect([folios().length, a.s.screen.value, dice(a), lleva(a).length]).toEqual([0, 'cart', NO_LLEGO, 2])
  })

  it.each([['en caja', {}], ['con tarjeta', conTarjeta]] as const)('se pierde la respuesta %s y recarga ⇒ uno, lo ve, y el carrito vacío en todas (Astra 1)', async (_n, over) => {
    const a = conCarrito(), otra = abrir(a.s.slug)
    await pierde(a, over)
    const b = recarga(a)
    await comprobar(b.s)
    avisa(b.s.slug)
    expect([folios().length, ve(b), lleva(b), lleva(otra), dice(b), irA.mock.calls.length]).toEqual([1, ['tracking', folios()[0]], [], [], null, 0])
  })

  it('las dos pestañas tocan «Pedir» a la vez ⇒ salen con la misma llave: uno (Astra 4)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    const deA = send(usar(a), cuerpo(a.s))
    localStorage.removeItem(`avq_order_attempt:${a.s.slug}`) // la otra todavía no lo veía
    otraPestanaParaPruebas()
    const deB = send(usar(b), cuerpo(b.s))
    await Promise.all([deA, deB])
    expect([folios().length, new Set(llaves()).size, ve(a), ve(b)]).toEqual([1, 1, ['tracking', folios()[0]], ['tracking', folios()[0]]])
  })

  it('las dos a la vez, cada una con su nota ⇒ uno; la que chocó ve ése, se le dice y no se da por hecho que es el suyo', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    const deA = send(usar(a), cuerpo(a.s, { customer: { name: 'Ana', phone: undefined }, note: 'A' }))
    localStorage.removeItem(`avq_order_attempt:${a.s.slug}`) // la otra todavía no lo veía
    otraPestanaParaPruebas()
    b.dormida = true
    const deB = send(usar(b), cuerpo(b.s, { customer: { name: 'Eva' } }))
    await deA
    await deB
    expect([folios().length, [...pedidos.values()][0].body.note, ve(a), ve(b)]).toEqual([1, 'A', ['tracking', folios()[0]], ['tracking', folios()[0]]])
    expect(irA).not.toHaveBeenCalled()
  })

  it.each([
    ['con otra nota', { note: 'sin crema' }, YA_MANDADO_VACIO],
    ['con otra forma de pago', conTarjeta, YA_MANDADO_VACIO],
    ['lo mismo', {}, null],
  ] as const)('en la otra toca «Pedir» %s y la primera lo averigua antes ⇒ ve ése, y si pedía otra cosa se le dice (r9 #1)', async (_n, over, aviso) => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a)
    let llega!: () => void
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deB = pedir(b, over)
    await flush()
    const c = recarga(a)
    await comprobar(c.s)
    avisa(c.s.slug)
    usar(b)
    llega()
    await deB
    expect([folios().length, ve(b), lleva(b), dice(b)]).toEqual([1, ['tracking', folios()[0]], [], aviso])
    expect(irA).not.toHaveBeenCalled()
  })

  it('llega la respuesta, pero en la otra agregó algo mientras ⇒ su carrito se queda entero y se le dice (r9 #5)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const deA = pedir(a)
    await flush()
    pon(b, [linea(), agua])
    usar(a)
    llega()
    await deA
    expect([folios().length, ve(a), lleva(a).length, dice(a)]).toEqual([1, ['tracking', folios()[0]], 2, YA_MANDADO])
  })

  it('no llegó y se cerró ⇒ llave nueva para todas; cambia nota y cantidad y sale justo eso (Astra 2 y 7)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    for (let i = 0; i < 3; i++) { falla = 'antes'; expect((await pedir(a)).kind).toBe('noLlego') }
    expect(dice(a)).toBe(NO_LLEGO)
    pon(b, [linea({ quantity: 5 })])
    await pedir(b, { note: 'sin crema' })
    const { body } = [...pedidos.values()][0]
    expect([folios().length, body.items[0].quantity, body.note, new Set(llaves()).size]).toEqual([1, 5, 'sin crema', 4])
    expect(() => crear(llaves()[0], body)).toThrow() // el envío que iba tarde
    for (const k of llaves()) expect(k).toMatch(/^[A-Za-z0-9_-]{32,64}$/)
  })

  it('murió averiguando y en otra pestaña toca «Pedir» lo mismo ⇒ ve ése y se vacía; otra cosa ⇒ ve ése, se le dice y su carrito se queda para el siguiente', async () => {
    for (const [over, queda] of [[{}, false], [{ note: 'sin crema' }, true], [{ customer: { name: 'Eva' } }, true]] as const) {
      pedidos.clear()
      const a = conCarrito(), b = abrir(a.s.slug)
      await pierde(a)
      await pedir(b, over)
      expect([folios().length, ve(b), lleva(b).length, dice(b)]).toEqual([1, ['tracking', folios()[0]], queda ? 1 : 0, queda ? YA_MANDADO : null])
      if (!queda) continue
      await pedir(b, over)
      expect([folios().length, ve(b), lleva(b)]).toEqual([2, ['tracking', folios()[1]], []])
    }
  })

  it('cambió el carrito mientras se averiguaba ⇒ se queda lo que cambió, con otra llave; no es otro pedido ni se pierde', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a)
    pon(b, [linea(), agua])
    const c = recarga(a)
    await comprobar(c.s)
    expect([ve(c), lleva(c).length, dice(c)]).toEqual([['tracking', folios()[0]], 2, YA_MANDADO])
    await pedir(c)
    expect([folios().length, new Set(llaves()).size]).toEqual([2, 2])
  })

  it('el que encuentra ya terminó (lo cancelaron, no se pagó) ⇒ lo ve una vez, su carrito se queda y el siguiente «Pedir» es otro', async () => {
    const a = conCarrito()
    await pierde(a)
    Object.assign([...pedidos.values()][0], { status: 'CANCELLED_BY_STAFF' })
    const b = recarga(a)
    await comprobar(b.s)
    expect([ve(b), lleva(b).length, dice(b)]).toEqual([['tracking', folios()[0]], 1, YA_MANDADO])
    const c = recarga(b)
    await comprobar(c.s)
    expect([c.s.screen.value, lleva(c).length]).toEqual(['menu', 1])
    await pedir(c)
    expect([folios().length, ve(c), lleva(c)]).toEqual([2, ['tracking', folios()[1]], []])
  })

  it('lo mismo armado otra vez a propósito es otra compra', async () => {
    const a = conCarrito()
    await pedir(a)
    pon(a, [linea()])
    await pedir(a)
    expect(folios()).toHaveLength(2)
  })

  it('la compra con tarjeta por pagar, armada otra vez igual ⇒ retoma ESA página; con otra nota, es otra', async () => {
    const a = conCarrito()
    await pedir(a, conTarjeta)
    pon(a, [linea({ lineId: 'otra' })])
    await pedir(a, conTarjeta)
    expect([folios().length, irA.mock.calls, lleva(a)]).toEqual([1, [[PAGINA + 1], [PAGINA + 1]], []])
    pon(a, [linea({ lineId: 'otra' })])
    await pedir(a, { ...conTarjeta, note: 'sin crema' })
    expect([folios().length, irA.mock.calls.length]).toEqual([2, 3])
  })
})

describe('el navegador reenvía solo «Pedir» (Chrome, si la conexión se corta antes de la respuesta): el SERVIDOR contesta `replay`', () => {
  /** La misma petición llega dos veces; la tienda sólo oye la segunda respuesta. `antes`: lo que pasa entre las dos. */
  const reenvia = (antes = () => {}) => api.createOrder.mockImplementationOnce(async (_s: string, body: CreateOrderBody, o: any) => {
    crear(o.idempotencyKey, body, o.token)
    antes()
    return crear(o.idempotencyKey, body, o.token)
  })

  it.each([['en caja, con su nota', { note: 'sin crema' }, 0], ['con tarjeta', { ...conTarjeta, note: 'sin crema' }, 1]])('%s ⇒ es el de este toque: lo ve, sin aviso y con el carrito vacío', async (_n, over, alBanco) => {
    const a = conCarrito()
    reenvia()
    await pedir(a, over)
    expect(visto(a)).toEqual([1, alBanco, ['tracking', folios()[0]], 0, null])
  })

  it('con tarjeta, y al volver del banco pide lo mismo ⇒ la misma página de pago, no otro cobro', async () => {
    const a = conCarrito()
    reenvia()
    await pedir(a, conTarjeta)
    pon(a, [linea({ lineId: 'otra' })])
    await pedir(a, conTarjeta)
    expect([folios().length, irA.mock.calls]).toEqual([1, [[PAGINA + 1], [PAGINA + 1]]])
  })

  it('ya tenía otro pedido ⇒ «Tu folio…» es el nuevo', async () => {
    const a = conCarrito()
    await pedir(a)
    pon(a, [linea()])
    reenvia()
    await pedir(a)
    expect([folios().length, loadLastOrder(a.s.slug)?.trackingToken]).toEqual([2, folios()[1]])
  })

  it('con esa llave ya había pedido otra pestaña ⇒ no se sabe si lleva su nota: se le dice, y su carrito se queda', async () => {
    const a = conCarrito()
    const carrito = localStorage.getItem(`avq_order_cart:${a.s.slug}`)!
    await pedir(a)
    localStorage.setItem(`avq_order_cart:${a.s.slug}`, carrito) // ésta tocó antes de que la otra cambiara la llave
    const b = abrir(a.s.slug)
    await pedir(b, { note: 'sin crema' })
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 1, YA_MANDADO])
  })

  it('…o la mandó a la vez que ésta ⇒ igual', async () => {
    const a = conCarrito()
    reenvia(() => yaPaso(a.s.slug)) // el intento guardado ya es el de la otra (otra hora)
    await pedir(a, { note: 'sin crema' })
    expect(visto(a)).toEqual([1, 0, ['tracking', folios()[0]], 1, YA_MANDADO])
  })
})

describe('una pestaña abierta desde ayer (r14 a r16): a las 24 h se olvida ese envío, y su llave también', () => {
  const manana = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 25 * 3_600_000) }

  it('el de ayer sí se hizo ⇒ hoy sale lo de hoy, con su nota, y lo ve; nada de lo de ayer queda guardado', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, { note: 'sin crema' })
    manana()
    await pedir(b, { note: 'con crema' })
    expect(visto(b)).toEqual([2, 0, ['tracking', folios()[1]], 0, null])
    expect([...pedidos.values()].map(p => p.body.note)).toEqual(['sin crema', 'con crema'])
    expect(JSON.stringify({ ...localStorage })).not.toContain('sin crema')
  })

  it('el de ayer nunca llegó, y hoy el navegador reenvía solo ⇒ es el de este toque', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, {}, 'antes')
    manana()
    api.createOrder.mockImplementationOnce(async (_s: string, body: CreateOrderBody, o: any) => (crear(o.idempotencyKey, body, o.token), crear(o.idempotencyKey, body, o.token)))
    await pedir(b)
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 0, null])
  })

  it('hoy también se pierde la respuesta ⇒ ve el de hoy, no el de ayer', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, { note: 'sin crema' })
    manana()
    falla = 'despues'
    await pedir(b, { note: 'con crema' })
    expect(visto(b)).toEqual([2, 0, ['tracking', folios()[1]], 0, null])
  })

  it('quien sólo regresa a esa pestaña no ve el pedido de ayer: puede ser otra persona', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a)
    manana()
    usar(b)
    await comprobar(b.s)
    expect([ve(b)[0] === 'tracking', dice(b), lleva(b).length]).toEqual([false, null, 1])
  })

  it.each([['sí se hizo', 'despues'], ['nunca llegó', 'antes']] as const)('ni si se suspendió «Comprobando…» sin internet, y al volver la red el de ayer %s (r17)', async (_n, f) => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, {}, f)
    usar(b)
    api.resolveOrder.mockRejectedValueOnce(new ApiError('x', 0, undefined, undefined, true))
    const sigue = comprobar(b.s)
    await flush()
    manana()
    window.dispatchEvent(new Event('online'))
    await sigue
    expect([ve(b)[0] === 'tracking', dice(b), lleva(b).length, checkoutOf(b.s).averigua.value]).toEqual([false, null, 1, null])
  })
})

describe('con tarjeta: al banco sólo la lleva su toque, y si es justo lo que confirmó', () => {
  it.each([
    ['paga en caja', {}],
    ['escribe otra nota', { ...conTarjeta, note: 'sin crema' }],
    ['corrige su correo', { ...conTarjeta, customer: { ...conTarjeta.customer, email: 'ana@x.mx' } }],
  ])('la respuesta se perdió y en la otra pestaña %s ⇒ ve cuál es, sin ir al banco, y su carrito se queda; si vuelve a «Pedir», sale lo suyo', async (_n, over) => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, conTarjeta)
    await pedir(b, over)
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 1, YA_MANDADO])
    await pedir(b, over)
    expect([folios().length, ve(b), lleva(b)]).toEqual([2, ['tracking', folios()[1]], []])
  })

  it('se perdió la respuesta y pide lo mismo en la otra ⇒ su toque sí la lleva al banco; si ya lo había pagado, no', async () => {
    for (const pagado of [false, true]) {
      pedidos.clear()
      irA.mockClear()
      const a = conCarrito(), b = abrir(a.s.slug)
      await pierde(a, conTarjeta)
      if (pagado) Object.assign([...pedidos.values()][0], { status: 'PENDING_ACCEPTANCE', checkoutUrl: '' })
      await pedir(b, conTarjeta)
      expect(visto(b)).toEqual([1, pagado ? 0 : 1, ['tracking', folios()[0]], 0, null])
    }
  })

  it('el que encuentra no se llegó a pagar ⇒ lo ve, su carrito se queda y el siguiente «Pedir» sí llega al banco', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    await pierde(a, conTarjeta)
    Object.assign([...pedidos.values()][0], { status: 'PAYMENT_NOT_COMPLETED', checkoutUrl: '' })
    await pedir(b, conTarjeta)
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 1, YA_MANDADO])
    await pedir(b, conTarjeta)
    expect(visto(b)).toEqual([2, 1, ['tracking', folios()[1]], 0, null])
  })

  it('después de esa pidió otra en caja, y la arma otra vez ⇒ va a su página, y «Tu folio» sigue siendo el que tiene que pagar en caja', async () => {
    const a = conCarrito()
    await pedir(a, conTarjeta)
    pon(a, [agua])
    await pedir(a)
    pon(a, [linea()])
    await pedir(a, conTarjeta)
    expect([folios().length, irA.mock.calls.length, loadLastOrder(a.s.slug)?.trackingToken]).toEqual([2, 2, folios()[1]])
  })

  it('el banco nunca dio la página y se cerró ⇒ «Pagar con tarjeta», en cualquiera, llega al banco', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    api.createOrder.mockImplementationOnce(async (_s: string, body: CreateOrderBody, o: any) => {
      crear(o.idempotencyKey, body, o.token)
      Object.assign(pedidos.get(o.idempotencyKey)!, { status: 'PAYMENT_NOT_COMPLETED', checkoutUrl: '', sinPagina: true })
      throw new ApiError('El banco no contesta', 502, 'CARD_PROVIDER_UNAVAILABLE')
    })
    expect((await pedir(a, conTarjeta)).kind).toBe('noLlego')
    await pedir(b, conTarjeta)
    expect([irA.mock.calls, lleva(b)]).toEqual([[[PAGINA + 2]], []])
  })

  it('la otra lo encontró queriendo pagar en caja y no abrió la página ⇒ la primera, al saberlo, sí la abre', async () => {
    const a = conCarrito()
    falla = 'despues'
    let tarda!: () => void
    api.resolveOrder.mockImplementationOnce((s: string, key: string) => { const r = resolver(s, key); return new Promise(ok => { tarda = () => ok(r) }) })
    const deA = pedir(a, conTarjeta)
    await flush()
    yaPaso(a.s.slug)
    const b = abrir(a.s.slug)
    await pedir(b)
    expect([ve(b), irA.mock.calls.length]).toEqual([['tracking', folios()[0]], 0])
    usar(a)
    tarda()
    await deA
    expect([folios().length, irA.mock.calls]).toEqual([1, [[PAGINA + 1]]])
  })

  it('una respuesta vieja llega cuando en otra pestaña ya canceló ese pago ⇒ no abre la página ni la vuelve a anotar: lo mismo, otra vez, es otra compra', async () => {
    const a = conCarrito()
    falla = 'despues'
    let vieja!: () => void
    api.resolveOrder.mockImplementationOnce((s: string, key: string) => { const r = resolver(s, key); return new Promise(ok => { vieja = () => ok(r) }) })
    const deA = pedir(a, conTarjeta)
    await flush()
    yaPaso(a.s.slug)
    const b = abrir(a.s.slug)
    otraPestanaParaPruebas()
    await comprobar(b.s) // la otra sí lo supo: la enseña por pagar
    const p = [...pedidos.values()][0]
    expect(ve(b)).toEqual(['tracking', p.trackingToken])
    Object.assign(p, { status: 'PAYMENT_NOT_COMPLETED', checkoutUrl: '' })
    soltarCompraConTarjeta(b.s.slug, p.trackingToken) // lo que hace su seguimiento al ver que no se pagó
    usar(a)
    vieja()
    await deA
    expect([irA.mock.calls.length, ve(a)]).toEqual([0, ['tracking', p.trackingToken]])
    pon(b, [linea({ lineId: 'otra' })])
    await pedir(b, conTarjeta)
    expect([folios().length, irA.mock.calls.length]).toEqual([2, 1])
  })
})

describe('el negocio en pausa', () => {
  it('rechazó la primera y, al volver, se pidió; en la otra ya entró a su cuenta ⇒ uno, y lo ve', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    enPausa = true
    expect((await pedir(a)).kind).toBe('storeUnavailable')
    enPausa = false
    await pierde(a)
    entra(b, 'ana')
    await flush()
    expect([folios().length, ve(b)]).toEqual([1, ['tracking', folios()[0]]])
  })

  it('el rechazo llega cuando la otra, ya con su cuenta, pidió ⇒ aquí ya no queda nada que volver a pedir', async () => {
    const a = conCarrito()
    let rechaza!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise((_ok, no) => {
      enPausa = true
      try { crear(o.idempotencyKey, body, o.token) } catch (e) { rechaza = () => no(e) }
      enPausa = false
    }))
    const deA = pedir(a)
    await flush()
    yaPaso(a.s.slug)
    const b = abrir(a.s.slug)
    entra(b, 'ana') // averigua el de la otra: no llegó
    await flush()
    expect(dice(b)).toBe(NO_LLEGO)
    await pedir(b)
    expect([folios().length, ve(b)]).toEqual([1, ['tracking', folios()[0]]])
    usar(a)
    rechaza()
    await deA
    expect([folios().length, lleva(a)]).toEqual([1, []])
  })
})

describe('la pestaña que lo mandó', () => {
  it('si se cerró sin pedido, recarga con su carrito y sin averiguar de más', async () => {
    const a = conCarrito()
    falla = 'antes'
    await pedir(a)
    const antes = api.resolveOrder.mock.calls.length
    const b = recarga(a)
    await comprobar(b.s)
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value, lleva(b).length, dice(b)]).toEqual([antes, 'menu', 1, null])
  })

  it('otra lo averiguó, y ya pidió otra cosa ⇒ al recargar ve el SUYO; el carrito de ahora no se toca (Astra 6)', async () => {
    const a = conCarrito()
    await pierde(a, conTarjeta)
    const b = abrir(a.s.slug)
    await comprobar(b.s)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
    pon(b, [agua])
    await pedir(b)
    pon(b, [linea({ quantity: 4 })])
    const c = recarga(a)
    await comprobar(c.s)
    expect([folios().length, ve(c), lleva(c), dice(c)]).toEqual([2, ['tracking', folios()[0]], [['p-flauta', 4]], YA_MANDADO])
    const d = recarga(c)
    await comprobar(d.s)
    expect(d.s.screen.value).toBe('menu')
  })

  it('otra ya lo averiguó y se vació el carrito ⇒ al recargar ve el suyo, sin avisos: no estaba pidiendo otra cosa', async () => {
    const a = conCarrito()
    await pierde(a)
    const b = abrir(a.s.slug)
    await comprobar(b.s)
    const c = recarga(a)
    await comprobar(c.s)
    expect([ve(c), lleva(c), dice(c)]).toEqual([['tracking', folios()[0]], [], null])
  })

  it('otra averiguó que no llegó, y allá ya lo pidió ⇒ al recargar no se le dice «no llegó»', async () => {
    const a = conCarrito()
    await pierde(a, {}, 'antes')
    const b = abrir(a.s.slug)
    await pedir(b) // averigua el de la otra: no llegó
    expect(dice(b)).toBe(NO_LLEGO)
    await pedir(b)
    const c = recarga(a)
    await comprobar(c.s)
    expect([folios().length, c.s.screen.value, dice(c), lleva(c)]).toEqual([1, 'menu', null, []])
  })
})

describe('cada quien lo suyo (Astra 9)', () => {
  it('Ana pide, se pierde y sale; Eva sigue con ese carrito ⇒ el de Eva sale con OTRA llave y en el acto; Ana, al volver, ve el suyo y no el de Eva', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    usar(a)
    salioEnLaTienda(a.s)
    const b = recarga(a)
    await comprobar(b.s)
    expect(b.s.screen.value).toBe('menu')
    entra(b, 'eva')
    await pedir(b, { customer: { name: 'Eva' } })
    expect([folios().length, ve(b), new Set(llaves()).size]).toEqual([2, ['tracking', folios()[1]], 2])
    salioEnLaTienda(b.s)
    pon(b, [linea({ quantity: 9 })]) // lo que arma quien sigue
    const c = recarga(b)
    entra(c, 'ana')
    await flush()
    expect([ve(c), lleva(c), dice(c)]).toEqual([['tracking', folios()[0]], [['p-flauta', 9]], YA_MANDADO])
  })

  it('a Ana se le venció la sesión (nadie tocó «Cerrar sesión») y entra Eva en otra pestaña ⇒ igual: otra llave', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    const b = abrir(a.s.slug)
    entra(b, 'eva')
    await pedir(b, { customer: { name: 'Eva' } })
    expect([folios().length, ve(b), new Set(llaves()).size]).toEqual([2, ['tracking', folios()[1]], 2])
  })

  it('se le venció la sesión a media compra y vuelve a pedir sin ella ⇒ sigue siendo de Ana: Eva, al entrar, no lo ve; Ana, sí (Codex v3 r3)', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    falla = 'antes'
    await pedir(a)
    borrarSesion(a.s.slug)
    const b = recarga(a)
    await pierde(b)
    const c = recarga(b)
    entra(c, 'eva')
    await flush()
    expect(c.s.screen.value).not.toBe('tracking')
    await pedir(c, { customer: { name: 'Eva' } })
    expect([folios().length, ve(c)]).toEqual([2, ['tracking', folios()[1]]])
    borrarSesion(c.s.slug)
    const d = recarga(c)
    entra(d, 'ana')
    await flush()
    expect(ve(d)).toEqual(['tracking', folios()[0]])
  })

  it('Ana lo vio en otra pestaña y ahí salió; vuelve a entrar en la que lo mandó y pide otra cosa ⇒ sale, sin enseñarle antes el de antes', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    let llega!: () => void
    falla = 'despues'
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deA = pedir(a)
    await flush()
    yaPaso(a.s.slug)
    const b = abrir(a.s.slug)
    await comprobar(b.s)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
    salioEnLaTienda(b.s)
    usar(a)
    llega()
    await deA
    entra(a, 'ana')
    await flush()
    expect(a.s.screen.value).toBe('cart')
    pon(a, [agua])
    await pedir(a)
    expect([folios().length, ve(a)]).toEqual([2, ['tracking', folios()[1]]])
  })

  it('Ana salió y Eva pide sin cuenta, se pierde y entra a la suya ⇒ es de Eva: lo ve', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    falla = 'antes'
    await pedir(a)
    salioEnLaTienda(a.s)
    const b = recarga(a)
    await pierde(b, { customer: { name: 'Eva' } })
    const c = recarga(b)
    entra(c, 'eva')
    await flush()
    expect(ve(c)).toEqual(['tracking', folios()[0]])
  })

  it('otra pestaña averiguó el de Ana y ahí tocó «Cerrar sesión» ⇒ la que lo mandó recarga y ya no se lo enseña a quien sigue', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a, conTarjeta)
    const b = abrir(a.s.slug)
    await comprobar(b.s)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
    salioEnLaTienda(b.s)
    borrarSesion(a.s.slug)
    const c = recarga(a)
    expect(checkoutOf(c.s).pending.value).toBe(false)
    await comprobar(c.s)
    expect([c.s.screen.value, c.s.trackingToken.value]).toEqual(['menu', null])
  })

  it('el de Ana no frena ni demora el de Eva; y aunque Eva pida entre medio con el almacenamiento lleno, Ana lo ve al volver', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    usar(a)
    salioEnLaTienda(a.s)
    const guardar = Storage.prototype.setItem
    const lleno = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith('avq_order_last')) throw new DOMException('lleno', 'QuotaExceededError')
      guardar.call(this, k, v)
    })
    const antes = api.resolveOrder.mock.calls.length
    const b = recarga(a)
    await comprobar(b.s)
    entra(b, 'eva')
    await pedir(b, { customer: { name: 'Eva' } })
    expect(api.resolveOrder.mock.calls.length).toBe(antes)
    expect(api.createOrder.mock.calls.map(c => [c[1].customer.name, clienteDelToken(c[2].token)])).toEqual([['Ana', 'ana'], ['Eva', 'eva']])
    lleno.mockRestore()
    salioEnLaTienda(b.s)
    const c = recarga(b)
    entra(c, 'ana')
    await flush()
    expect([ve(c), checkoutOf(c.s).busy.value]).toEqual([['tracking', folios()[0]], false])
  })

  // Tras «Cerrar sesión» ya no se guarda qué llevaba: no se da por hecho que es lo mismo que hay en el carrito.
  it('Ana sale y vuelve a entrar ⇒ ve el suyo, en curso o cancelado, y se le dice; el carrito se queda y el siguiente «Pedir» es otro', async () => {
    for (const cancelado of [false, true]) {
      pedidos.clear()
      const a = conCarrito()
      entra(a, 'ana')
      await pierde(a)
      if (cancelado) Object.assign([...pedidos.values()][0], { status: 'CANCELLED_BY_STAFF' })
      usar(a)
      salioEnLaTienda(a.s)
      const b = recarga(a)
      entra(b, 'ana')
      await flush()
      expect([ve(b), lleva(b).length, dice(b)]).toEqual([['tracking', folios()[0]], 1, YA_MANDADO])
      await pedir(b)
      expect([folios().length, ve(b)]).toEqual([2, ['tracking', folios()[1]]])
    }
  })

  it('entra a su cuenta con el código de su pedido ⇒ no se averigua dos veces: lo hace su «Pedir», con lo que confirmó', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    borrarSesion(a.s.slug)
    const b = abrir(a.s.slug)
    b.s.go('otp')
    const antes = api.resolveOrder.mock.calls.length
    guardarSesion(b.s.slug, { ...sesionDe('ana'), guardadaEn: Date.now() })
    entroEnLaTienda(b.s, sesionDe('ana') as any, null)
    await flush()
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value]).toEqual([antes, 'otp'])
    await send(b.s, cuerpo(b.s))
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 0, null])
  })

  it('tras «Cerrar sesión», el mismo carrito sale con otra llave aunque el navegador ya no se acuerde del de Ana', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    usar(a)
    salioEnLaTienda(a.s)
    localStorage.removeItem(`avq_order_attempt:${a.s.slug}`)
    const b = recarga(a)
    await pedir(b, { customer: { name: 'Eva' } })
    expect([folios().length, ve(b)]).toEqual([2, ['tracking', folios()[1]]])
  })
})

describe('«Continuar al pago»', () => {
  const porPagar = async (a = conCarrito()) => {
    await pierde(a, conTarjeta)
    const b = recarga(a)
    await comprobar(b.s)
    expect(visto(b)).toEqual([1, 0, ['tracking', folios()[0]], 0, null])
    api.getTracking.mockResolvedValue({ status: 'AWAITING_PAYMENT' })
    return [b, folios()[0]] as const
  }

  it('abre la página de ese pedido, también si después ya pidió otro', async () => {
    const [b, token] = await porPagar()
    expect(await continuarAlPago(b.s, token)).toBe(true)
    pon(b, [agua])
    await pedir(b)
    b.s.trackingToken.value = token // su liga
    expect(await continuarAlPago(b.s, token)).toBe(true)
    expect([irA.mock.calls, loadLastOrder(b.s.slug)?.trackingToken]).toEqual([[[PAGINA + 1], [PAGINA + 1]], folios()[1]])
  })

  it.each([
    ['ya se pagó, o se canceló en otra pestaña', { status: 'PENDING_ACCEPTANCE' }, {}],
    ['su página venció', { status: 'AWAITING_PAYMENT' }, { checkoutUrl: '' }],
    ['se pagó entre una pregunta y la otra', { status: 'AWAITING_PAYMENT' }, { status: 'PENDING_ACCEPTANCE' }],
    ['lo que llega no es una página segura', { status: 'AWAITING_PAYMENT' }, { checkoutUrl: 'javascript:alert(1)' }],
  ])('%s ⇒ no abre el banco', async (_n, seguimiento, cambia) => {
    const [b, token] = await porPagar()
    api.getTracking.mockResolvedValue(seguimiento)
    Object.assign([...pedidos.values()][0], cambia)
    expect(await continuarAlPago(b.s, token)).toBe(false)
    expect(irA).not.toHaveBeenCalled()
  })

  it('tras «Cerrar sesión», quien sigue no puede abrir la página de pago de ella; ella, al volver, sí', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    const [b, token] = await porPagar(a)
    salioEnLaTienda(b.s)
    expect(await continuarAlPago(b.s, token)).toBe(false)
    entra(b, 'eva')
    expect(await continuarAlPago(b.s, token)).toBe(false)
    expect(irA).not.toHaveBeenCalled()
    salioEnLaTienda(b.s)
    entra(b, 'ana')
    b.s.go('tracking')
    expect(await continuarAlPago(b.s, token)).toBe(true)
  })

  it('lo pidió sin cuenta, entró a la suya y salió ⇒ la que entra después no puede abrir su página de pago', async () => {
    const [b, token] = await porPagar()
    expect(llaveDelPedido(b.s.slug, token)).toBeTruthy()
    entra(b, 'ana')
    expect(llaveDelPedido(b.s.slug, token)).toBeTruthy()
    salioEnLaTienda(b.s)
    expect(llaveDelPedido(b.s.slug, token)).toBeUndefined()
    entra(b, 'eva')
    expect(llaveDelPedido(b.s.slug, token)).toBeUndefined()
  })

  it('la página de pago llega tarde, ya salió de su cuenta y sigue en esa pantalla ⇒ no se abre', async () => {
    const [b, token] = await porPagar()
    let llega!: (r: unknown) => void
    api.resolveOrder.mockReturnValueOnce(new Promise(ok => { llega = ok }))
    const sigue = continuarAlPago(b.s, token)
    await flush()
    salioEnLaTienda(b.s)
    llega({ estado: 'EXISTE', trackingToken: token, orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: PAGINA + 1 })
    expect(await sigue).toBe(false)
    expect(irA).not.toHaveBeenCalled()
  })
})

describe('al publicar: lo que traía la versión anterior de la tienda (Astra 12)', () => {
  const viejo = (slug: string, carrito: CartLine[], intento?: object) =>
    ({ [`avq_order_cart:${slug}`]: JSON.stringify(carrito), ...(intento ? { [`avq_order_attempt:${slug}`]: JSON.stringify(intento) } : {}) })

  it('dos pestañas con el suyo ⇒ el primero que recarga pasa a ser el de todas; el otro no regresa después', () => {
    const slug = `solo${++n}`
    const a = abrir(slug, viejo(slug, [linea()])), b = abrir(slug, viejo(slug, [agua]))
    expect([lleva(a), lleva(b)]).toEqual([[['p-flauta', 2]], [['p-flauta', 2]]])
    pon(a, [])
    expect(lleva(recarga(b))).toEqual([])
  })

  it.each([['llegó', true], ['no llegó', false]] as const)('con un pedido sin respuesta que sí %s ⇒ se averigua: uno', async (_n, llego) => {
    const slug = `solo${++n}`, key = 'v'.repeat(43)
    const molde = abrir(slug, viejo(slug, [linea()])), body = cuerpo(molde.s)
    localStorage.clear()
    if (llego) crear(key, body)
    const a = abrir(slug, viejo(slug, [linea()], { key, body, startedAt: Date.now(), token: null })), b = abrir(slug, viejo(slug, [linea()]))
    await comprobar(usar(a))
    avisa(slug)
    if (llego) return expect([folios().length, ve(a), lleva(a), lleva(b)]).toEqual([1, ['tracking', folios()[0]], [], []])
    expect([ve(a)[0], dice(a), lleva(a).length]).toEqual(['cart', NO_LLEGO, 1])
    await pedir(a)
    expect([folios().length, llaves()[0] === key, lleva(b)]).toEqual([1, false, []])
  })
})

describe('la otra pestaña, a la vista, también lo averigua (r9 #2)', () => {
  const regresa = (tipo: 'visibilitychange' | 'pageshow' | 'storage' = 'visibilitychange') => (tipo === 'visibilitychange' ? document : window).dispatchEvent(new Event(tipo))
  let dejar: (() => void)[] = []
  const conOido = (p: Pestana) => { dejar.push(averiguarAlVolver(usar(p))); return p }
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { for (const f of dejar) f(); dejar = [] })

  it.each([['visibilitychange'], ['pageshow'], ['storage']] as const)('cerró la que lo mandó y regresa a ésta (%s) ⇒ ve su pedido, sin tocar nada', async tipo => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    await pierde(a)
    a.s.dispose()
    usar(b)
    regresa(tipo)
    await vi.advanceTimersByTimeAsync(20_000)
    expect([folios().length, ve(b), lleva(b)]).toEqual([1, ['tracking', folios()[0]], []])
  })

  it('el envío de la otra todavía puede ir en camino ⇒ no se pregunta (lo cerraría): llega bien y aquí sólo se vacía el carrito', async () => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const deA = pedir(a)
    await flush()
    usar(b)
    regresa()
    await vi.advanceTimersByTimeAsync(14_000)
    expect(api.resolveOrder).not.toHaveBeenCalled()
    usar(a)
    llega()
    await deA
    avisa(a.s.slug)
    usar(b)
    await vi.advanceTimersByTimeAsync(20_000)
    expect([api.resolveOrder.mock.calls.length, folios().length, b.s.screen.value, lleva(b)]).toEqual([0, 1, 'menu', []])
  })

  it('escondida no pregunta; en el código tampoco: lo averigua su «Pedir»', async () => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    await pierde(a)
    a.s.dispose()
    usar(b)
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    regresa()
    await vi.advanceTimersByTimeAsync(20_000)
    visible.mockRestore()
    b.s.go('otp')
    regresa()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value]).toEqual([1, 'otp']) // la única fue de la que murió
  })

  it('la que ya lo está averiguando no empieza otra vez: dice lo de su toque', async () => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    let llega!: () => void
    falla = 'antes'
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deB = pedir(b)
    await flush()
    await vi.advanceTimersByTimeAsync(20_000)
    regresa()
    pon(a, [])
    usar(b)
    llega()
    await deB
    await flush()
    expect([api.resolveOrder.mock.calls.length, dice(b)]).toEqual([1, VACIO])
  })

  /** A y B averiguan el primero; A lo sabe antes (no llegó). Devuelve cómo le llega a B, tarde, la misma respuesta. */
  const lasDosAveriguan = async () => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    falla = 'antes'
    const llegan: (() => void)[] = []
    const lenta = (s: string, k: string) => new Promise(ok => { llegan.push(() => ok(resolver(s, k))) })
    api.resolveOrder.mockImplementationOnce(lenta).mockImplementationOnce(lenta)
    const deA = pedir(a)
    await flush()
    otraPestanaParaPruebas()
    usar(b)
    regresa('storage')
    await vi.advanceTimersByTimeAsync(16_000)
    expect(llegan.length).toBe(2)
    usar(a)
    llegan[0]()
    await deA
    expect(dice(a)).toBe(NO_LLEGO)
    otraPestanaParaPruebas()
    return { a, b, llegaB: async () => { usar(b); llegan[1](); await vi.advanceTimersByTimeAsync(100) } }
  }

  it('A ya supo que no llegó y va otra vez; a B le llega tarde lo del primero ⇒ no cierra el que va en camino (r10 #2)', async () => {
    const { a, b, llegaB } = await lasDosAveriguan()
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const otra = pedir(a)
    await flush()
    await llegaB()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(2)
    usar(a)
    llega()
    await otra
    avisa(a.s.slug)
    expect([folios().length, ve(a)]).toEqual([1, ['tracking', folios()[0]]])
    usar(b)
    await vi.advanceTimersByTimeAsync(20_000)
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value, dice(b)]).toEqual([2, 'menu', null])
  })

  it('…y si el segundo ya llegó, B no le dice que vuelva a pedirlo (r10 #3)', async () => {
    const { a, b, llegaB } = await lasDosAveriguan()
    await pedir(a)
    await llegaB()
    expect([folios().length, b.s.screen.value, lleva(b), dice(b), checkoutOf(b.s).busy.value]).toEqual([1, 'menu', [], null, false])
  })

  it('las dos tocaron «Pedir»; en A no llegó y ya va otra vez ⇒ B no dice «no llegó»: espera, y ve el que sí entró (r13 #3)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    const llegan: (() => void)[] = []
    const lenta = (s: string, k: string) => new Promise(ok => { llegan.push(() => ok(resolver(s, k))) })
    api.resolveOrder.mockImplementationOnce(lenta).mockImplementationOnce(lenta)
    falla = 'antes'
    const deA = pedir(a)
    await flush()
    yaPaso(a.s.slug)
    otraPestanaParaPruebas()
    const deB = pedir(b)
    await flush()
    expect(llegan.length).toBe(2)
    usar(a)
    llegan[0]()
    await deA
    otraPestanaParaPruebas()
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const otra = pedir(a)
    await flush()
    usar(b)
    llegan[1]()
    await vi.advanceTimersByTimeAsync(1_000)
    expect([dice(b), checkoutOf(b.s).busy.value, api.resolveOrder.mock.calls.length]).toEqual([null, true, 2])
    usar(a)
    llega()
    await otra
    usar(b)
    await vi.advanceTimersByTimeAsync(20_000)
    await deB
    expect([folios().length, ve(b)]).toEqual([1, ['tracking', folios()[0]]])
  })

  it('B tocó «Pedir» mientras se averiguaba; en A ya lo pidió y arma otro igual ⇒ el toque de B no lo manda (r11 #1)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    const llegan: (() => void)[] = []
    const lenta = (s: string, k: string) => new Promise(ok => { llegan.push(() => ok(resolver(s, k))) })
    api.resolveOrder.mockImplementationOnce(lenta).mockImplementationOnce(lenta)
    falla = 'antes'
    const deA = pedir(a)
    await flush()
    otraPestanaParaPruebas()
    yaPaso(a.s.slug)
    const deB = pedir(b)
    await flush()
    usar(a)
    llegan[0]()
    await deA
    otraPestanaParaPruebas()
    await pedir(a)
    pon(a, [linea({ lineId: 'otro' })]) // «Pedir algo más»: lo mismo, todavía sin pedirlo
    usar(b)
    llegan[1]()
    await deB
    expect([folios().length, lleva(b), b.s.screen.value, dice(b)]).toEqual([1, [['p-flauta', 2]], 'cart', CAMBIO])
  })

  it('…y si en A confirmó otra cosa que va en camino, el toque de B no la cierra (r11 #3)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    const llegan: (() => void)[] = []
    const lenta = (s: string, k: string) => new Promise(ok => { llegan.push(() => ok(resolver(s, k))) })
    api.resolveOrder.mockImplementationOnce(lenta).mockImplementationOnce(lenta)
    falla = 'antes'
    const deA = pedir(a)
    await flush()
    otraPestanaParaPruebas()
    yaPaso(a.s.slug)
    const deB = pedir(b)
    await flush()
    usar(a)
    llegan[0]()
    await deA
    otraPestanaParaPruebas()
    pon(a, [linea(), agua])
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const otra = pedir(a)
    await flush()
    usar(b)
    llegan[1]()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(api.resolveOrder).toHaveBeenCalledTimes(2)
    usar(a)
    llega()
    await otra
    usar(b)
    await vi.advanceTimersByTimeAsync(1_000)
    await deB
    expect([folios().length, ve(a), ve(b)]).toEqual([1, ['tracking', folios()[0]], ['tracking', folios()[0]]])
  })

  it('en B supo que no llegó, lo pidió y ya arma otro ⇒ a la que lo mandó no se le dice que lo confirme otra vez (r11 #5)', async () => {
    const a = conCarrito()
    let llega!: () => void
    falla = 'antes'
    api.resolveOrder.mockImplementationOnce((s: string, k: string) => new Promise(ok => { llega = () => ok(resolver(s, k)) }))
    const deA = pedir(a)
    await flush()
    otraPestanaParaPruebas()
    const b = abrir(a.s.slug)
    yaPaso(a.s.slug)
    await pedir(b)
    await pedir(b)
    pon(b, [agua])
    usar(a)
    llega()
    await deA
    expect([folios().length, a.s.screen.value, lleva(a), dice(a)]).toEqual([1, 'cart', [['p-agua', 1]], CAMBIO])
  })

  it('toca «Pedir» con el de la otra pestaña en camino ⇒ no lo cierra: espera, y ve ése (r12 #3)', async () => {
    const a = conCarrito(), b = abrir(a.s.slug)
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const deA = pedir(a)
    await flush()
    otraPestanaParaPruebas()
    const deB = pedir(b)
    await vi.advanceTimersByTimeAsync(3_000)
    expect([api.resolveOrder.mock.calls.length, !!checkoutOf(b.s).averigua.value]).toEqual([0, true]) // «Comprobando tu pedido…»
    usar(a)
    llega()
    await deA
    usar(b)
    await vi.advanceTimersByTimeAsync(600)
    await deB
    expect([folios().length, ve(a), ve(b)]).toEqual([1, ['tracking', folios()[0]], ['tracking', folios()[0]]])
  })

  it('…y si la otra murió, a los 15 s lo averigua ella misma', async () => {
    const a = conCarrito()
    falla = 'antes'
    api.resolveOrder.mockReturnValueOnce(new Promise(() => {}))
    void pedir(a)
    await flush()
    const b = abrir(a.s.slug)
    const deB = pedir(b)
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 600)
    await deB
    expect([folios().length, dice(b), lleva(b)]).toEqual([0, NO_LLEGO, [['p-flauta', 2]]])
  })

  it('lo que sigue solo tras el código es para el carrito que confirmó: en la otra ya lo pidió y arma otro igual ⇒ no sale (r12 #1)', async () => {
    const a = conCarrito()
    a.dormida = true
    expect(await pedir(a, conWhatsapp)).toEqual({ kind: 'needsOtp' })
    const b = abrir(a.s.slug)
    await pedir(b)
    pon(b, [linea({ lineId: 'otro' })])
    entra(a, 'ana')
    await send(a.s, checkoutOf(a.s).lastBody.value, true)
    expect([folios().length, lleva(a), a.s.screen.value, dice(a)]).toEqual([1, [['p-flauta', 2]], 'cart', CAMBIO])
  })

  it('…ni si en la otra ya lo pidió, le cambió la cantidad y la regresó: el carrito es igual, pero ése ya se pidió (r13 #1)', async () => {
    const a = conCarrito()
    a.dormida = true
    await pedir(a, conWhatsapp)
    const b = abrir(a.s.slug)
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const deB = pedir(b)
    await flush()
    const c = abrir(a.s.slug)
    pon(c, [linea({ quantity: 3 })])
    usar(b)
    llega()
    await deB
    pon(c, [linea()])
    entra(a, 'ana')
    await send(a.s, checkoutOf(a.s).lastBody.value, true)
    expect([folios().length, lleva(a), a.s.screen.value, dice(a)]).toEqual([1, [['p-flauta', 2]], 'cart', CAMBIO])
  })

  it('cambió el precio, pero vació el carrito y lo armó igual en la otra ⇒ no hay «Confirmar» con lo de antes (r12 #4)', async () => {
    const a = conCarrito()
    let rechaza!: () => void
    api.createOrder.mockImplementationOnce(() => new Promise((_ok, no) => {
      rechaza = () => no(new ApiError('x', 409, 'PRICE_CHANGED', { quote: { ...COTIZADO, total: 180 } }, false, true))
    }))
    const deA = pedir(a, { note: 'Sin crema' })
    await flush()
    const b = abrir(a.s.slug)
    pon(b, [])
    pon(b, [linea({ lineId: 'otro' })])
    usar(a)
    rechaza()
    await deA
    expect([checkoutOf(a.s).feedback.value?.kind, a.s.screen.value, folios().length]).toEqual(['error', 'cart', 0])
  })

  it('pidió con tarjeta desde el QR, se perdió la respuesta y confirma lo mismo desde la liga ⇒ es ése: se vacía el carrito y la lleva a pagarlo (r13 #4)', async () => {
    const a = conCarrito()
    ;(a.s as any).channel = 'QR'
    await pierde(a, conTarjeta)
    const b = abrir(a.s.slug)
    await pedir(b, conTarjeta)
    expect(visto(b)).toEqual([1, 1, ['tracking', folios()[0]], 0, null])
  })

  it('abrió viendo uno, y al salir hay otro que todavía va en camino ⇒ también lo averigua, a su tiempo (r12 #5)', async () => {
    const a = conCarrito()
    await pierde(a, {}, 'antes')
    const b = conOido(abrir(a.s.slug))
    b.s.trackingToken.value = 'V'.repeat(32)
    b.s.go('tracking')
    checkoutOf(b.s).pending.value = true
    usar(a)
    await comprobar(a.s)
    falla = 'despues'
    api.resolveOrder.mockReturnValueOnce(new Promise(() => {}))
    void pedir(a)
    await flush()
    a.s.dispose()
    otraPestanaParaPruebas()
    usar(b).go('menu')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(b.s.screen.value).toBe('menu')
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
  })

  it('con la ficha de un producto abierta no se le interrumpe; al cerrarla se averigua (r11 #6)', async () => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    b.s.productId.value = 'p-agua'
    await pierde(a)
    a.s.dispose()
    usar(b)
    regresa()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(b.s.screen.value).toBe('menu')
    b.s.productId.value = null
    await vi.advanceTimersByTimeAsync(100)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
  })

  it('abre otra pestaña mientras la primera todavía manda ⇒ no lo cierra (r10 #2)', async () => {
    const a = conCarrito()
    let llega!: () => void
    api.createOrder.mockImplementationOnce((_s: string, body: CreateOrderBody, o: any) => new Promise(ok => { llega = () => ok(crear(o.idempotencyKey, body)) }))
    const deA = pedir(a)
    await flush()
    const b = conOido(abrir(a.s.slug))
    expect(checkoutOf(b.s).pending.value).toBe(false) // puede ver la carta
    await comprobar(b.s)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(api.resolveOrder).not.toHaveBeenCalled()
    usar(a)
    llega()
    await deA
    expect([folios().length, ve(a)]).toEqual([1, ['tracking', folios()[0]]])
  })

  it('el reloj del aparato se atrasó ⇒ se averigua en el acto, no horas después', async () => {
    const a = conCarrito()
    await pierde(a)
    a.s.dispose()
    vi.setSystemTime(Date.now() - 3 * 60 * 60_000)
    const b = conOido(abrir(a.s.slug))
    await vi.advanceTimersByTimeAsync(100)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
  })

  it.each([['otp'], ['entrar'], ['whatsapp'], ['cuenta'], ['tracking']] as const)('en «%s» no se le interrumpe; al salir de ahí se averigua (r10 #4, #5 y #6)', async pantalla => {
    const a = conCarrito(), b = conOido(abrir(a.s.slug))
    b.s.go(pantalla)
    await pierde(a)
    a.s.dispose()
    usar(b)
    regresa()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value]).toEqual([1, pantalla]) // la única fue de la que murió
    b.s.go('details') // «Cambiar número», la flecha, «Pedir algo más»…
    await vi.advanceTimersByTimeAsync(100)
    expect(ve(b)).toEqual(['tracking', folios()[0]])
  })

  it('el de Ana no se averigua en la pestaña donde sigue Eva', async () => {
    const a = conCarrito()
    entra(a, 'ana')
    await pierde(a)
    salioEnLaTienda(a.s)
    const b = conOido(abrir(a.s.slug))
    regresa()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([api.resolveOrder.mock.calls.length, b.s.screen.value]).toEqual([1, 'menu'])
  })
})
