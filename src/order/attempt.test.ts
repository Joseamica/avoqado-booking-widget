import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abrirIntento, anotarPedido, autorizarIntento, beginAttempt, cambiarLlave, cerrarIntento, cerrarSinPedido, guardarCarrito, intentosSinResolver, llaveDelCarrito, llaveDelPedido, miIntento, newAttemptKey, pendingAttempt, reautorizarIntento,
  soltarCompraConTarjeta, soltarIntento, type IntentoDeLaTienda,
} from './attempt'
import { ambitoDeSalida, fijarPagina, identidadDe, soltarLaPagina, registrarSalida } from '../lib/sesionDeCliente'
import type { CreateOrderBody } from './types'

const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/
const TEL_ANA = { tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }

const body = (expectedTotal = '206.00'): CreateOrderBody => ({
  items: [{ productId: 'p-flauta', quantity: 2, modifiers: [{ modifierId: 'm-salsa', quantity: 1 }] }],
  paymentMode: 'PAY_AT_PICKUP',
  expectedTotal,
  customer: { name: 'Ana López', phone: '+525544422262' },
})

const tarjeta = (over: Partial<CreateOrderBody> = {}): CreateOrderBody => ({ ...body(), paymentMode: 'CARD_ONLINE', ...over })
const y = () => tarjeta({ items: [{ productId: 'p-taco', quantity: 1, modifiers: [] }] })

beforeEach(() => sessionStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('newAttemptKey', () => {
  it('32 bytes de crypto.getRandomValues en base64url: 43 caracteres válidos para Idempotency-Key', () => {
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues')
    const key = newAttemptKey()
    expect(key).toMatch(KEY_RE)
    expect(key).toHaveLength(43)
    expect(spy).toHaveBeenCalledTimes(1)
    expect((spy.mock.calls[0][0] as Uint8Array).length).toBe(32)
    expect(newAttemptKey()).not.toBe(key)
  })

  it('no usa crypto.randomUUID (no existe fuera de HTTPS ni en navegadores viejos)', () => {
    // Un `crypto` sin `randomUUID`: si el código lo llamara, lanzaría TypeError.
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    expect(newAttemptKey()).toMatch(KEY_RE)
  })
})

describe('la salida de una clase: beginAttempt / pendingAttempt / soltarIntento (en su pestaña)', () => {
  it('guarda {key, body} en `avq_order_attempt:<slug>` ANTES de devolverlo', () => {
    const a = beginAttempt('tienda-de-prueba', body())!
    expect(a.key).toMatch(KEY_RE)
    expect(a.body).toEqual(body())
    expect(a.startedAt).toEqual(expect.any(Number))
    expect(JSON.parse(sessionStorage.getItem('avq_order_attempt:tienda-de-prueba')!)).toEqual(a)
    expect(pendingAttempt('tienda-de-prueba')).toEqual(a)
  })

  it('sobrevive a recargar la página (módulo nuevo, misma sessionStorage)', async () => {
    const a = beginAttempt('tienda-de-prueba', body())!
    vi.resetModules()
    const fresh = await import('./attempt')
    expect(fresh.pendingAttempt('tienda-de-prueba')).toEqual(a)
  })

  it('con un intento sin desenlace, beginAttempt devuelve ESE (misma llave, mismo cuerpo), nunca uno nuevo', () => {
    const a = beginAttempt('tienda-de-prueba', body('206.00'))!
    const b = beginAttempt('tienda-de-prueba', body('300.00'))!
    expect(b).toEqual(a)
    expect(pendingAttempt('tienda-de-prueba')!.body.expectedTotal).toBe('206.00')
  })

  it('soltarIntento lo borra; el siguiente intento lleva otra llave; cada negocio tiene el suyo', () => {
    const a = beginAttempt('tienda-de-prueba', body())!
    const otro = beginAttempt('otro-negocio', body())!
    soltarIntento('tienda-de-prueba')
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
    expect(pendingAttempt('otro-negocio')).toEqual(otro)
    const b = beginAttempt('tienda-de-prueba', body('300.00'))!
    expect(b.key).not.toBe(a.key)
    expect(b.body.expectedTotal).toBe('300.00')
  })

  it('sin intento guardado o con uno dañado ⇒ null', () => {
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
    sessionStorage.setItem('avq_order_attempt:tienda-de-prueba', '{no es json')
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
    sessionStorage.setItem('avq_order_attempt:tienda-de-prueba', JSON.stringify({ key: 'corta', body: body(), startedAt: 1 }))
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
  })

  it('si sessionStorage lanza al leerlo, beginAttempt devuelve null (y entonces no se envía)', () => {
    vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError')
    })
    expect(beginAttempt('tienda-de-prueba', body())).toBeNull()
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
    expect(() => soltarIntento('tienda-de-prueba')).not.toThrow()
  })

  it('sin `crypto` no hay llave: beginAttempt devuelve null y no guarda nada', () => {
    vi.stubGlobal('crypto', undefined)
    expect(beginAttempt('tienda-de-prueba', body())).toBeNull()
    expect(sessionStorage.getItem('avq_order_attempt:tienda-de-prueba')).toBeNull()
  })

  it('ronda 5 (3): al entrar, el intento que esperaba una sesión sólo se reautoriza para SU clienta; si entra otra, se suelta', () => {
    const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s` // la ficha (`sub`) legible, como en los del SERVIDOR
    // [token con que salió, token con que entra, ¿se reautoriza?]; sin poder leer alguna de las dos fichas, como hoy.
    const casos: [string, string, boolean][] = [
      [jwt('c1'), jwt('c2'), false], [jwt('c1'), jwt('c1'), true], ['tok-A', jwt('c2'), true], [jwt('c1'), 'tok-B', true],
    ]
    for (const [salio, entra, sigue] of casos) {
      sessionStorage.clear()
      const a = beginAttempt('tienda-de-prueba', body(), salio)!
      autorizarIntento('tienda-de-prueba', { requiereEntrar: true }) // su token recibió 401
      reautorizarIntento('tienda-de-prueba', entra, true) // entró con su cuenta
      expect(pendingAttempt('tienda-de-prueba'), `${salio} → ${entra}`)
        .toEqual(sigue ? { ...a, token: entra, requiereEntrar: false, porSesion: true } : null)
    }
    // Ruling 77: con el código de WhatsApp (que prueba el teléfono del propio intento) se reautoriza aunque resuelva a otra ficha.
    sessionStorage.clear()
    const c = beginAttempt('tienda-de-prueba', body(), jwt('c1'))!
    autorizarIntento('tienda-de-prueba', { requiereEntrar: true })
    reautorizarIntento('tienda-de-prueba', jwt('c3'))
    expect(pendingAttempt('tienda-de-prueba')).toEqual({ ...c, token: jwt('c3'), requiereEntrar: false, porSesion: true })
    // Un intento que no espera entrar (respuesta perdida) no se toca al entrar.
    sessionStorage.clear()
    const b = beginAttempt('tienda-de-prueba', body(), jwt('c1'))!
    reautorizarIntento('tienda-de-prueba', jwt('c2'), true)
    expect(pendingAttempt('tienda-de-prueba')).toEqual(b)
  })

  it('si guardar lanza (cuota llena, modo privado), beginAttempt devuelve null', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('lleno', 'QuotaExceededError')
    })
    expect(beginAttempt('tienda-de-prueba', body())).toBeNull()
    expect(pendingAttempt('tienda-de-prueba')).toBeNull()
  })
})

const LINEA = { lineId: 'a', productId: 'p-flauta', name: 'Flautas', unitPrice: 103, quantity: 2, note: null, modifiers: [] }
/** «Pedir», con un carrito recién armado y esa sesión (o ninguna). El intento es de todo el navegador: vale lo mismo en otra pestaña. */
const pide = (cuerpo: CreateOrderBody, token: string | null = null, identidad = token): IntentoDeLaTienda => {
  guardarCarrito('flautas', []) // se vació, y armó otro
  guardarCarrito('flautas', [LINEA])
  fijarPagina('flautas', 'pedidos', token ? { token, identidad: identidad! } : null)
  return abrirIntento('flautas', cuerpo)!
}
/** El SERVIDOR contestó su borrador sin pagar, con su página abierta. */
const conPagina = (i: IntentoDeLaTienda, seguimiento = 'D') => cerrarIntento('flautas', i, { trackingToken: seguimiento.repeat(32) })
/** …o algo que ya no deja página que pagar (pagado, vencido, un rechazo). */
const sinPagina = (i: IntentoDeLaTienda) => cerrarIntento('flautas', i)

const AHORA = Date.now()
describe('la tienda normal: el intento es de todas las pestañas (hz:16b4e757:D4)', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear() })

  it('se guarda ANTES de mandar, con su llave, su pedido y de quién es, nunca su token; lo ven las demás pestañas', () => {
    const jwt = `h.${btoa(JSON.stringify({ sub: 'c1' }))}.s`
    const a = pide(body(), jwt, 'id-ana')
    expect(a.key).toMatch(KEY_RE)
    expect(localStorage.getItem('avq_order_attempt:flautas')).not.toContain(jwt)
    sessionStorage.clear() // otra pestaña
    expect(intentosSinResolver('flautas')).toEqual([{ key: a.key, body: body(), startedAt: a.startedAt, cliente: 'c1', identidad: 'id-ana', salio: null }])
    // Lo que se queda guardado más tiempo (el carrito y con qué llave se hizo cada pedido), sin sus datos.
    anotarPedido('flautas', a, 'T'.repeat(32))
    for (const donde of ['cart', 'hechos']) {
      expect(localStorage.getItem(`avq_order_${donde}:flautas`)).toContain(a.key)
      for (const dato of [body().customer.name, body().customer.phone!, jwt]) expect(localStorage.getItem(`avq_order_${donde}:flautas`)).not.toContain(dato)
    }
    expect(intentosSinResolver('otro-negocio')).toEqual([])
  })

  it('cerrarlo borra sólo ESE: el que ya empezó otra pestaña se queda', () => {
    const a = pide(body())
    const b = pide(body('300.00'))
    expect(b.key).not.toBe(a.key)
    sinPagina(a)
    expect(intentosSinResolver('flautas').map(i => i.key)).toEqual([b.key])
    sinPagina(b)
    expect(intentosSinResolver('flautas')).toEqual([])
  })

  it('la llave es la del carrito, para todas las pestañas: la misma aunque lo cambie; otra cuando se sabe cómo terminó, y una sola vez', () => {
    const mandar = () => abrirIntento('flautas', body())!
    const a = pide(body())
    cerrarIntento('flautas', a) // no llegó a salir
    guardarCarrito('flautas', [{ ...LINEA, quantity: 3 }])
    expect(mandar().key).toBe(a.key)
    cerrarSinPedido('flautas', a)
    const b = mandar()
    expect(b.key).not.toBe(a.key)
    cerrarSinPedido('flautas', a) // la respuesta tarde de la de antes no se la cambia
    cambiarLlave('flautas', a.key)
    expect(llaveDelCarrito('flautas')).toBe(b.key)
  })

  it('el pedido sin cuenta que mandó la versión anterior de la tienda: su llave es de quien lo recuperó, hasta que alguien cierra sesión', () => {
    anotarPedido('flautas', { key: 'w'.repeat(43), startedAt: 0 }, 'W'.repeat(32)) // cada pedido, la suya
    anotarPedido('flautas', { key: 'v'.repeat(43), startedAt: 0 }, 'V'.repeat(32))
    expect(llaveDelPedido('flautas', 'V'.repeat(32))).toBe('v'.repeat(43))
    registrarSalida('flautas')
    expect(llaveDelPedido('flautas', 'V'.repeat(32))).toBeUndefined()
  })

  it('r8: el sin cuenta que dejó la versión anterior y alguien cerró sesión después ⇒ ya no es de quien sigue; si salió antes, sí', () => {
    vi.useFakeTimers()
    const dejo = () => sessionStorage.setItem('avq_order_attempt:flautas', JSON.stringify({ key: 'v'.repeat(43), body: body(), startedAt: Date.now(), token: null }))
    registrarSalida('flautas')
    vi.advanceTimersByTime(1000)
    dejo()
    expect(miIntento('flautas')?.key).toBe('v'.repeat(43))
    vi.advanceTimersByTime(1000)
    registrarSalida('flautas')
    expect(miIntento('flautas')).toBeUndefined()
    vi.useRealTimers()
  })

  it('el de quien cerró sesión espera a que vuelva, a lo más 24 h; mientras, nadie más lo ve ni lo borra', () => {
    const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
    const a = pide(body(), jwt('c1'), 'id-ana')
    soltarLaPagina('flautas', 'pedidos', undefined, () => null)
    expect(miIntento('flautas')).toBeUndefined()
    const b = pide(body(), jwt('c2'), 'id-eva')
    expect([miIntento('flautas')?.key, intentosSinResolver('flautas').length]).toEqual([b.key, 2])
    vi.spyOn(Date, 'now').mockReturnValue(AHORA + 25 * 60 * 60_000)
    expect(intentosSinResolver('flautas')).toEqual([])
    expect(a.key).not.toBe(b.key)
  })

  it('uno «al llegar» se recuerda mientras valga, aunque pase de 24 h; también tras su «Cerrar sesión» (r5)', () => {
    const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
    const vale = new Date(AHORA + 46 * 60 * 60_000).toISOString()
    const a = pide({ ...body(), modalidad: 'AL_LLEGAR', valeHastaVisto: vale }, jwt('c1'), 'id-ana')
    vi.spyOn(Date, 'now').mockReturnValue(AHORA + 25 * 60 * 60_000)
    expect(miIntento('flautas')?.key).toBe(a.key)
    soltarLaPagina('flautas', 'pedidos', undefined, () => null)
    expect(intentosSinResolver('flautas').map(i => i.key)).toEqual([a.key])
    vi.spyOn(Date, 'now').mockReturnValue(AHORA + 47 * 60 * 60_000)
    expect(intentosSinResolver('flautas')).toEqual([])
  })

  it('no se cruza con el de una salida', () => {
    const una = ambitoDeSalida('flautas', 'OK-1')
    const deSalida = beginAttempt(una, body())!
    const a = pide(body())
    expect(pendingAttempt(una)).toEqual(deSalida)
    soltarIntento(una)
    expect(intentosSinResolver('flautas').map(i => i.key)).toEqual([a.key])
  })

  it('el que dejó la versión anterior de la tienda (en la pestaña, con su token) también se lee, sin el token; dañado o corto, no', () => {
    const jwt = `h.${btoa(JSON.stringify({ sub: 'c1' }))}.s`
    sessionStorage.setItem('avq_order_attempt:flautas', JSON.stringify({ key: 'K'.repeat(43), body: body(), startedAt: AHORA, token: jwt }))
    expect(intentosSinResolver('flautas')).toEqual([{ key: 'K'.repeat(43), body: body(), startedAt: AHORA, cliente: 'c1' }])
    for (const malo of ['{no es json', JSON.stringify({ key: 'corta', body: body() }), 'null']) {
      sessionStorage.setItem('avq_order_attempt:flautas', malo)
      expect(intentosSinResolver('flautas'), malo).toEqual([])
    }
  })

  it('si no se puede guardar (bloqueado, lleno) o no hay `crypto`, no hay intento: no se envía', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('lleno', 'QuotaExceededError') })
    expect(abrirIntento('flautas', body())).toBeNull()
    vi.restoreAllMocks()
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('bloqueado', 'SecurityError') })
    expect(abrirIntento('flautas', tarjeta())).toBeNull()
    expect(intentosSinResolver('flautas')).toEqual([])
    expect(() => conPagina({ key: 'K'.repeat(43), body: tarjeta(), startedAt: 1 })).not.toThrow()
    expect(() => soltarCompraConTarjeta('flautas', 'D'.repeat(32))).not.toThrow()
    vi.restoreAllMocks()
    sessionStorage.clear()
    vi.stubGlobal('crypto', undefined)
    expect(abrirIntento('sin-crypto', body())).toBeNull()
    expect(localStorage.getItem('avq_order_attempt:sin-crypto')).toBeNull()
  })

  it('«Cerrar sesión» (en la tienda o en reservas) le quita su pedido y sus datos y le deja la llave, para saber cómo terminó; un 401 no lo toca', () => {
    for (const superficie of ['pedidos', 'reservas'] as const) {
      for (const cuerpo of [tarjeta(), body()]) {
        localStorage.clear()
        const a = pide(cuerpo, `h.${btoa(JSON.stringify({ sub: 'c1' }))}.s`, 'c1|1|PHONE:+525544422262')
        soltarLaPagina('flautas', superficie, undefined, () => null)
        expect(intentosSinResolver('flautas'), `${superficie} ${cuerpo.paymentMode}`).toEqual([{ key: a.key, startedAt: a.startedAt, cliente: 'c1', salio: a.salio }])
      }
    }
    localStorage.clear()
    const a = pide(body(), 'tok-A')
    soltarLaPagina('flautas', 'pedidos', 'tok-A', () => null)
    expect(intentosSinResolver('flautas')).toEqual([a])
  })
})

describe('ronda 2 #1 (Ruling 54): la compra con tarjeta sin pagar se retoma, también desde otra pestaña', () => {
  beforeEach(() => localStorage.clear())

  it('la misma sesión con los mismos datos lleva la misma llave: el servidor devuelve su borrador', () => {
    const a = pide(tarjeta(), 'tok-A')
    conPagina(a)
    expect(intentosSinResolver('flautas')).toEqual([])
    expect(pide(tarjeta(), 'tok-A').key).toBe(a.key)
    // «Mi equipo» sin sesión: sin token en las dos, también.
    localStorage.clear()
    const c = pide(tarjeta())
    conPagina(c)
    expect(pide(tarjeta()).key).toBe(c.key)
  })

  it('ronda 3 (Ruling 54 enmendada): otra sesión con el mismo carrito (otra clienta en el mismo navegador), o sin sesión, es otra compra', () => {
    const a = pide(tarjeta(), 'tok-A')
    conPagina(a)
    expect(pide(tarjeta(), 'tok-B').key).not.toBe(a.key)
    expect(pide(tarjeta()).key).not.toBe(a.key)
  })

  it('ronda 4 (Minor C): la misma clienta con su sesión renovada por el SERVIDOR (otro token, la misma identidad) retoma la compra; otra clienta, no', () => {
    const ana = { customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [TEL_ANA] }
    const a = pide(tarjeta(), 'tok-A', identidadDe({ token: 'tok-A', ...ana }))
    conPagina(a)
    // Pasado un día, cualquier petición con sesión regresa otra (`x-customer-session`): la misma ficha, versión y contactos.
    expect(pide(tarjeta(), 'tok-A2', identidadDe({ token: 'tok-A2', ...ana })).key).toBe(a.key)
    // Otra clienta con el mismo cuerpo exacto (sólo la sesión las distingue): su propia compra.
    const bea = { customer: { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: null }, contactos: [{ ...TEL_ANA, valor: '+525599998888' }] }
    expect(pide(tarjeta(), 'tok-B', identidadDe({ token: 'tok-B', ...bea })).key).not.toBe(a.key)
  })

  it('ronda 3: la misma sesión con otro carrito o un dato corregido (correo, teléfono, nombre, nota o premio) es otra compra', () => {
    const corregidos: Partial<CreateOrderBody>[] = [
      { items: [{ productId: 'p-flauta', quantity: 3, modifiers: [] }] },
      { customer: { name: 'Ana López', phone: '+525544422262', email: 'ana@correo.mx' } },
      { customer: { name: 'Ana López', phone: '+525500000000' } },
      { customer: { name: 'Ana', phone: '+525544422262' } },
      { note: 'sin cebolla' },
      { beneficios: { premioId: 'r1' } },
    ]
    const a = pide(tarjeta(), 'tok-A')
    conPagina(a)
    for (const c of corregidos) expect(pide(tarjeta(c), 'tok-A').key, JSON.stringify(c)).not.toBe(a.key)
  })

  it('ronda 3: «Cerrar sesión» (en la tienda o en reservas) borra la compra compartida, con sus datos y su sesión', () => {
    for (const superficie of ['pedidos', 'reservas'] as const) {
      localStorage.clear()
      const a = pide(tarjeta(), 'tok-A')
      conPagina(a)
      expect(localStorage.getItem('avq_card_attempt:flautas')).toContain('Ana')
      soltarLaPagina('flautas', superficie, undefined, () => null)
      expect(localStorage.getItem('avq_card_attempt:flautas'), superficie).toBeNull()
      expect(pide(tarjeta(), 'tok-A').key).not.toBe(a.key)
    }
  })

  it('pagar en caja nunca se retoma: otro «Pedir» es otro pedido', () => {
    const caja = pide(body())
    sinPagina(caja)
    expect(pide(body()).key).not.toBe(caja.key)
  })

  it('resuelta (o sin página) ya no se retoma: la siguiente es nueva', () => {
    const a = pide(tarjeta())
    conPagina(a)
    const otraVez = pide(tarjeta())
    expect(otraVez.key).toBe(a.key)
    sinPagina(otraVez) // la respuesta ya no dejó página abierta (pagado, vencido o un rechazo)
    expect(pide(tarjeta()).key).not.toBe(a.key)
  })

  it('el seguimiento la vio resuelta: soltarCompraConTarjeta la suelta (sólo la de ESE seguimiento)', () => {
    const a = pide(tarjeta())
    conPagina(a)
    soltarCompraConTarjeta('flautas', 'E'.repeat(32)) // otro pedido: no la toca
    const otraVez = pide(tarjeta())
    expect(otraVez.key).toBe(a.key)
    conPagina(otraVez)
    soltarCompraConTarjeta('flautas', 'D'.repeat(32))
    expect(pide(tarjeta()).key).not.toBe(a.key)
  })

  it('como la anotaba la versión anterior de la tienda (`attempt.key`), también se retoma', () => {
    const vieja = [{ attempt: { key: 'V'.repeat(43), body: tarjeta(), startedAt: 1, token: 'tok-A' }, huella: JSON.stringify(['tok-A', tarjeta()]), hasta: Date.now() + 60_000 }]
    localStorage.setItem('avq_card_attempt:flautas', JSON.stringify(vieja))
    expect(pide(tarjeta(), 'tok-A').key).toBe('V'.repeat(43))
  })

  describe('35 minutos (lo que el SERVIDOR deja abierta la página de Stripe)', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })
    afterEach(() => { vi.useRealTimers() })
    const pasan = (min: number) => vi.setSystemTime(Date.now() + min * 60_000)

    it('desde su última página abierta; si en otro «Pedir» sigue abierta (el SERVIDOR la renueva), vuelven a contar', () => {
      const a = pide(tarjeta())
      conPagina(a)
      pasan(30)
      const otraVez = pide(tarjeta())
      expect(otraVez.key).toBe(a.key)
      conPagina(otraVez)
      pasan(34)
      expect(pide(tarjeta()).key).toBe(a.key)
      pasan(2)
      expect(pide(tarjeta()).key).not.toBe(a.key)
    })

    it('ronda 3 (Minor 2): vencida se borra al leerla (sus datos y su sesión no se quedan en el navegador)', () => {
      conPagina(pide(tarjeta(), 'tok-A'))
      pasan(36)
      soltarCompraConTarjeta('flautas', 'E'.repeat(32)) // cualquier lectura (aquí, la del seguimiento de otro pedido)
      expect(localStorage.getItem('avq_card_attempt:flautas')).toBeNull()
    })

    it('cada compra vence a su hora: X a los 35 min; Y, empezada después, todavía se retoma', () => {
      const x = pide(tarjeta(), 'tok-A')
      conPagina(x)
      pasan(20)
      const deY = pide(y(), 'tok-A')
      conPagina(deY, 'Y')
      pasan(16) // X lleva 36 min; Y, 16
      expect(pide(tarjeta(), 'tok-A').key).not.toBe(x.key)
      expect(pide(y(), 'tok-A').key).toBe(deY.key)
    })
  })

  describe('pasada por familias (Ruling 82): un registro por compra, acotado', () => {
    it('empezar otra compra Y no borra la de X, y soltar una no suelta la otra', () => {
      const x = pide(tarjeta(), 'tok-A')
      conPagina(x)
      const deY = pide(y(), 'tok-A')
      expect(deY.key).not.toBe(x.key)
      conPagina(deY, 'Y')
      expect(pide(tarjeta(), 'tok-A').key).toBe(x.key)
      const otraY = pide(y(), 'tok-A')
      expect(otraY.key).toBe(deY.key)
      sinPagina(otraY)
      expect(pide(y(), 'tok-A').key).not.toBe(deY.key)
      expect(pide(tarjeta(), 'tok-A').key).toBe(x.key)
      soltarCompraConTarjeta('flautas', 'D'.repeat(32)) // el seguimiento de X la vio resuelta
      expect(pide(tarjeta(), 'tok-A').key).not.toBe(x.key)
    })

    it('a lo más 5 compras: al pasar del tope sale la de actividad más antigua', () => {
      const de = (i: number) => tarjeta({ expectedTotal: `${i}.00` })
      const llaves: string[] = []
      for (let i = 1; i <= 5; i++) {
        const c = pide(de(i), 'tok-A')
        conPagina(c, String(i))
        llaves.push(c.key)
      }
      // La 1 sigue con su página abierta en otro «Pedir» (el SERVIDOR la renovó): cuenta como reciente.
      conPagina(pide(de(1), 'tok-A'), '1')
      conPagina(pide(de(6), 'tok-A'), '6') // la sexta: sale la 2, la de actividad más antigua
      expect(JSON.parse(localStorage.getItem('avq_card_attempt:flautas')!)).toHaveLength(5)
      for (const i of [1, 3, 4, 5]) expect(pide(de(i), 'tok-A').key, `compra ${i}`).toBe(llaves[i - 1])
      expect(pide(de(2), 'tok-A').key).not.toBe(llaves[1])
    })
  })
})

describe('hz:a5bfc2b4:D1: algo cubierto por su paquete, y quedó abierta la versión anterior de la tienda en otra pestaña', () => {
  const cubierto = (over: Partial<CreateOrderBody> = {}): CreateOrderBody =>
    ({ ...body('20.00'), items: [{ productId: 'p-taco', quantity: 1 }, { productId: 'p-shake', quantity: 1, conPaquete: 1 }], ...over })
  const key = 'v'.repeat(43)
  beforeEach(() => {
    localStorage.clear()
    // Así lo anota esa versión mientras no sabe cómo terminó (sin sesión: identidad `null`).
    localStorage.setItem('avq_card_attempt:flautas', JSON.stringify([{ huella: JSON.stringify([null, cubierto()]), hasta: Date.now() + 60_000, attempt: { key } }]))
  })

  it('el mismo carrito cubierto manda la misma llave: no gasta dos', () => {
    expect(abrirIntento('flautas', cubierto())!.key).toBe(key)
  })

  it('otro reparto de lo cubierto, o pagarlo aparte, es otro pedido', () => {
    for (const items of [[{ productId: 'p-shake', quantity: 2, conPaquete: 1 }], [{ productId: 'p-taco', quantity: 1 }, { productId: 'p-shake', quantity: 1, aparte: true as const }]])
      expect(abrirIntento('flautas', cubierto({ items }))!.key).not.toBe(key)
  })
})
