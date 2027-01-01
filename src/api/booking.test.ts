import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  confirmarCambioDeNumero, createPackCheckout, getCreditPacks, getCustomerPortal, getMisReservasDeClase, getVenueInfo, guardarTarjeta, listarMisPedidos, listarMisTarjetas,
  payRequestedDeposit, pedirCambioDeNumero,
} from './booking'
import { bindCustomerSessionToVenue, customerToken, tokenParaMandar } from '../state/booking'
import { abrirPagina, borrarSesion, documentoNuevoParaPruebas, guardarSesion, leerSesion, paginaDe } from '../lib/sesionDeCliente'
import { loadSession } from '../order/session'
import { rescheduleReservation } from './booking'

const PHONE = '+525512345678'
const unica = { token: 'tok-A', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: PHONE },
  contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn: 1 }], guardadaEn: Date.now() }
const nunca = () => new Promise<never>(() => {})

beforeEach(() => { localStorage.clear() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('transporte autenticado de reservas y portal (codex-r7 H3)', () => {
  it('un 401 suelta la sesión ANTES de leer el cuerpo (aunque el cuerpo nunca llegue)', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, headers: new Headers(), json: nunca }) as any))
    void createPackCheckout('m', 'pack1', { phone: PHONE, successUrl: 'x', cancelUrl: 'y' }, 'tok-A').catch(() => {})
    for (let i = 0; i < 5; i++) await Promise.resolve()
    expect(leerSesion('m')).toBeNull()
    expect(customerToken.value).toBeNull()
    expect(tokenParaMandar('m')).toBeNull()
  })

  it('lo autenticado no espera más de 20 s: la petición se corta y falla como sin red', async () => {
    vi.useFakeTimers()
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, rej) => {
      init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })))
    const p = createPackCheckout('m', 'pack1', { phone: PHONE, successUrl: 'x', cancelUrl: 'y' }, 'tok-A')
    const fin = vi.fn()
    p.then(fin, fin)
    await vi.advanceTimersByTimeAsync(19_000)
    expect(fin).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(fin).toHaveBeenCalled()
  })

  it('D656 codex-r2: la compra de INVITADA (sin token) tampoco espera más de 20 s, aunque el cuerpo nunca llegue', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => ({
      ok: true, status: 200, headers: new Headers(),
      json: () => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    }) as any))
    const fin = vi.fn()
    createPackCheckout('m', 'pack1', { phone: PHONE, successUrl: 'x', cancelUrl: 'y' }).then(fin, fin)
    await vi.advanceTimersByTimeAsync(19_000)
    expect(fin).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(fin).toHaveBeenCalled()
  })
})

// hz:ea4f509b:D2: si el SERVIDOR no contesta, la gestión relee la reserva y lo dice; nunca gira para siempre. La cita y la mesa, sin tope: `respuestaDudosa.test.ts`.
describe('cambiar el horario de una clase no espera más de 15 s', () => {
  it('la petición se corta y falla como sin red', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, rej) => {
      init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })))
    const fin = vi.fn()
    rescheduleReservation('m', 'sec', { classSessionId: 'cs-a' }).then(fin, fin)
    await vi.advanceTimersByTimeAsync(14_000)
    expect(fin).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(fin).toHaveBeenCalled()
  })
})

describe('W4: «Mi cuenta» de la tienda manda con la sesión de la TIENDA (superficie pedidos)', () => {
  beforeEach(() => documentoNuevoParaPruebas())
  const ok = (body: unknown) => vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => body }) as any)

  it('manda el token de la tienda; un 401 suelta la de la tienda y no toca la de reservas (A refinada)', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    abrirPagina('m', 'pedidos', () => loadSession('m'))
    const fetchMock = vi.fn(async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({ message: 'x' }) }) as any)
    vi.stubGlobal('fetch', fetchMock)
    await expect(getCustomerPortal('m', 'tok-A', 'pedidos')).rejects.toMatchObject({ status: 401 })
    expect((fetchMock.mock.calls[0] as any)[1].headers.Authorization).toBe('Bearer tok-A')
    expect(paginaDe('m', 'pedidos')).toBeNull()
    expect(paginaDe('m', 'reservas')?.token).toBe('tok-A')
  })

  it('si la sesión de la tienda ya no está guardada, no sale nada: 401 sin tocar la red y la tienda queda sin sesión', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    abrirPagina('m', 'pedidos', () => loadSession('m'))
    borrarSesion('m')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(getCustomerPortal('m', 'tok-A', 'pedidos')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(paginaDe('m', 'pedidos')).toBeNull()
  })

  it('las páginas y «Guardar en mi cuenta» van a sus rutas con el cursor y el código', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    const fetchMock = ok({ items: [], total: 0, nextCursor: null })
    vi.stubGlobal('fetch', fetchMock)
    await listarMisPedidos('m', 'tok-A', '2026-11-02T18:00:00.000Z_c1')
    await listarMisTarjetas('m', 'tok-A', 'cur-t')
    await guardarTarjeta('m', 'tok-A', 'K7Q2-9DXM-4R8H-HB7T-Q')
    const [pedidos, tarjetas, claim] = fetchMock.mock.calls as any[]
    expect(pedidos[0]).toMatch(/\/venues\/m\/customer\/orders\?cursor=2026-11-02T18%3A00%3A00.000Z_c1$/)
    expect(tarjetas[0]).toMatch(/\/venues\/m\/customer\/gift-cards\?cursor=cur-t$/)
    expect(claim[0]).toMatch(/\/venues\/m\/customer\/gift-cards\/claim$/)
    expect(claim[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ code: 'K7Q2-9DXM-4R8H-HB7T-Q' }) })
    expect(claim[1].headers.Authorization).toBe('Bearer tok-A')
  })
})

describe('W6: cambiar de número (S8)', () => {
  beforeEach(() => documentoNuevoParaPruebas())

  it('pedir y confirmar van a sus rutas con el número, el código y el token de la superficie', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    abrirPagina('m', 'pedidos', () => loadSession('m'))
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ ok: true }) }) as any)
    vi.stubGlobal('fetch', fetchMock)
    await pedirCambioDeNumero('m', 'tok-A', '+525598765432', 'pedidos')
    await confirmarCambioDeNumero('m', 'tok-A', '+525598765432', '123456', 'pedidos')
    const [pedir, confirmar] = fetchMock.mock.calls as any[]
    expect(pedir[0]).toMatch(/\/venues\/m\/customer\/phone\/request$/)
    expect(pedir[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ phone: '+525598765432' }) })
    expect(pedir[1].headers.Authorization).toBe('Bearer tok-A')
    expect(confirmar[0]).toMatch(/\/venues\/m\/customer\/phone\/verify$/)
    expect(confirmar[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ phone: '+525598765432', code: '123456' }) })
  })

  it('401 CUSTOMER_REAUTH_REQUIRED no suelta la sesión (sirve para lo demás); otro 401 sí', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    const r401 = (code: string) => vi.fn(async () => ({ ok: false, status: 401, headers: new Headers(), json: async () => ({ message: 'x', code }) }) as any)
    vi.stubGlobal('fetch', r401('CUSTOMER_REAUTH_REQUIRED'))
    await expect(pedirCambioDeNumero('m', 'tok-A', '+525598765432')).rejects.toMatchObject({ status: 401, data: { code: 'CUSTOMER_REAUTH_REQUIRED' } })
    expect(leerSesion('m')?.token).toBe('tok-A')
    expect(tokenParaMandar('m')).toBe('tok-A')
    vi.stubGlobal('fetch', r401('CUSTOMER_TOKEN_INVALID'))
    await expect(confirmarCambioDeNumero('m', 'tok-A', '+525598765432', '123456')).rejects.toMatchObject({ status: 401 })
    expect(leerSesion('m')).toBeNull()
    expect(tokenParaMandar('m')).toBeNull()
  })

  it('un 401 cuyo cuerpo no llega también suelta la sesión (al cortarse a los 20 s)', async () => {
    vi.useFakeTimers()
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => ({
      ok: false, status: 401, headers: new Headers(),
      json: () => new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))),
    }) as any))
    const p = pedirCambioDeNumero('m', 'tok-A', '+525598765432').catch(e => e)
    await vi.advanceTimersByTimeAsync(20_500)
    expect(await p).toMatchObject({ status: 401 })
    expect(leerSesion('m')).toBeNull()
  })
})

describe('Task 10: las reservas de clase de la clienta en la ventana del horario', () => {
  beforeEach(() => documentoNuevoParaPruebas())

  it('va a su ruta con las mismas fechas del horario, el cursor y el token del estudio', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    const cuerpo = { reservations: [], total: 0, nextCursor: null, unlimitedUsedSessionIds: [] }
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => cuerpo }) as any)
    vi.stubGlobal('fetch', fetchMock)
    await expect(getMisReservasDeClase('m', { dateFrom: '2026-11-26', dateTo: '2026-12-26' }, 'tok-A')).resolves.toEqual(cuerpo)
    await getMisReservasDeClase('m', { dateFrom: '2026-11-26', dateTo: '2026-12-26', cursor: '2026-12-01T17:00:00.000Z_r1' }, 'tok-A')
    const [primera, segunda] = fetchMock.mock.calls as any[]
    expect(primera[0]).toMatch(/\/venues\/m\/customer\/class-reservations\?dateFrom=2026-11-26&dateTo=2026-12-26$/)
    expect(segunda[0]).toMatch(/\?dateFrom=2026-11-26&dateTo=2026-12-26&cursor=2026-12-01T17%3A00%3A00.000Z_r1$/)
    expect(primera[1].headers.Authorization).toBe('Bearer tok-A')
  })

  it('un SERVIDOR viejo sin la ruta responde 404: la lectura falla con su status y la sesión sigue', async () => {
    guardarSesion('m', { ...unica, guardadaEn: Date.now() })
    bindCustomerSessionToVenue('m')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, headers: new Headers(), json: async () => ({ message: 'No encontrado' }) }) as any))
    await expect(getMisReservasDeClase('m', { dateFrom: '2026-11-26', dateTo: '2026-12-26' }, 'tok-A')).rejects.toMatchObject({ status: 404 })
    expect(paginaDe('m', 'reservas')?.token).toBe('tok-A')
  })
})

describe('hz:3a184f5b:D3: los precios de los paquetes llegan como número', () => {
  // El SERVIDOR serializa el Decimal como texto: «1000» < «200» comparando letra por letra.
  it('convierte el precio del paquete y el de sus productos', async () => {
    const pack = (id: string, price: string) => ({
      id, name: id, price, currency: 'MXN',
      items: [{ id: `i${id}`, productId: 'p', product: { id: 'p', name: 'Clase', type: 'CLASS', price: '150.50' }, quantity: 1 }],
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => [pack('a', '1000'), pack('b', '200')] }) as any))
    const packs = await getCreditPacks('v')
    expect(packs.map(p => p.price)).toEqual([1000, 200])
    expect(packs[0].items[0].product.price).toBe(150.5)
    expect(packs.reduce((min, p) => (p.price < min.price ? p : min), packs[0]).id).toBe('b')
  })
})

describe('hz:0e9fdf20:D1: pagar el anticipo que pidió el negocio', () => {
  it('la lectura del negocio no espera más de 20 s: sin ella no se abre la cita', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, rej) => { init.signal?.addEventListener('abort', () => rej(new Error('aborted'))) })))
    const fin = vi.fn()
    getVenueInfo('m').then(fin, fin)
    await vi.advanceTimersByTimeAsync(19_000); expect(fin).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500); expect(fin).toHaveBeenCalled()
  })
  it('va a la ruta de su cita con las dos direcciones de regreso; el 409 conserva su código', async () => {
    const fetchMock = vi.fn(async (_u: string, _i: RequestInit) => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ checkoutUrl: 'https://pago' }) }) as any)
    vi.stubGlobal('fetch', fetchMock)
    const regreso = { successUrl: 'https://x/si', cancelUrl: 'https://x/no' }
    const { signal } = new AbortController()
    expect(await payRequestedDeposit('m', 'secreto', regreso, signal)).toEqual({ checkoutUrl: 'https://pago' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/venues\/m\/reservations\/secreto\/deposit\/checkout$/)
    expect(init.method).toBe('POST'); expect(JSON.parse(init.body as string)).toEqual(regreso); expect(init.signal).toBe(signal)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 409, headers: new Headers(), json: async () => ({ message: 'No', code: 'DEPOSIT_NOT_PAYABLE' }) }) as any))
    await expect(payRequestedDeposit('m', 'secreto', regreso)).rejects.toMatchObject({ message: 'No', status: 409, data: { code: 'DEPOSIT_NOT_PAYABLE' } })
  })
})
