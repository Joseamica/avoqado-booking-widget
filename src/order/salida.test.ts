import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE, ApiError, getMenu, quote } from './api'
import { cuandoSales, getSalida, ligaDeSalida, lineaDeEspera, modoDeSalida } from './salida'
import { beginAttempt, pendingAttempt, settleAttempt } from './attempt'
import { abrirPagina, ambitoDeSalida, guardarSesion, leerSesion, paginaDe, soltarLaPagina } from '../lib/sesionDeCliente'
import { horaDeLaClase } from '../components/ClassDetailView'
import { createT } from '../i18n'
import { createOrderT } from './i18n'
import { loadSession } from './session'
import type { CreateOrderBody } from './types'

const fetchMock = vi.fn()
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals() })

describe('la salida de una reserva (hz:a5bfc2b4:D1)', () => {
  it('pregunta por el código de la reserva con la sesión de la clienta y devuelve lo que dice el SERVIDOR', async () => {
    const data = { permitido: true, clase: 'Lagree', salida: '2026-10-08T15:00:00.000Z', cierre: '2026-10-08T15:30:00.000Z', libres: 4 }
    fetchMock.mockResolvedValue(json(200, { success: true, data }))
    expect(await getSalida('studio-a', 'OK 1/2', 'tok-ana')).toEqual(data)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${API_BASE}/venues/studio-a/ordering/salida/OK%201%2F2`)
    expect(init.method).toBe('GET')
    expect(init.headers).toEqual({ Authorization: 'Bearer tok-ana' })
  })

  it('un 401 se dice como error, pero no le cierra la sesión a nadie: sólo era para ofrecer', async () => {
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [], guardadaEn: Date.now(),
    })
    abrirPagina('studio-a', 'pedidos', () => loadSession('studio-a'))
    fetchMock.mockResolvedValue(json(401, { success: false, code: 'CUSTOMER_AUTH_REQUIRED', error: 'Entra a tu cuenta' }))
    await expect(getSalida('studio-a', 'OK-1', 'tok-ana')).rejects.toBeInstanceOf(ApiError)
    expect(leerSesion('studio-a')?.token).toBe('tok-ana')
    expect(paginaDe('studio-a', 'pedidos')?.token).toBe('tok-ana')
  })

  it('la liga abre la tienda del negocio con el código de la reserva', () => {
    expect(ligaDeSalida('studio-a', 'OK-1')).toBe('https://pedidos.avoqado.io/studio-a?salida=OK-1')
    expect(ligaDeSalida('studio a', 'OK 1&x')).toBe('https://pedidos.avoqado.io/studio%20a?salida=OK%201%26x')
  })
})

describe('la tienda para una salida', () => {
  it('modoDeSalida: el código, sólo en la página de la tienda (pegada en otro sitio, `?salida=` puede ser de otra cosa)', () => {
    const modo = (u: string) => modoDeSalida(new URL(u))
    expect(modo(ligaDeSalida('studio-a', 'OK-1'))).toBe('OK-1')
    expect(modo('https://pedidos.avoqado.io/studio-a')).toBeNull()
    expect(modo('https://pedidos.avoqado.io/studio-a?salida=')).toBeNull()
    expect(modo('http://localhost:5176/studio-a?app=order&salida=OK-1')).toBe('OK-1')
    expect(modo('http://localhost:5176/studio-a?salida=OK-1')).toBeNull()
    expect(modo('https://viajes.example/ofertas?salida=2026-12-24')).toBeNull()
  })

  it('cuandoSales: hoy, la hora; otro día, con su día. La misma hora que escribe «¿Algo para cuando salgas?»', () => {
    const ahora = new Date('2026-11-11T13:00:00.000Z') // miércoles, 7:00 en CDMX
    const tz = 'America/Mexico_City'
    const hora = horaDeLaClase('2026-11-11T15:00:00.000Z', tz, 'es')
    expect(cuandoSales('2026-11-11T15:00:00.000Z', tz, 'es', ahora)).toBe(`de las ${hora}`)
    expect(cuandoSales('2026-11-12T15:00:00.000Z', tz, 'es', ahora)).toBe(`de mañana a las ${hora}`)
    expect(cuandoSales('2026-11-13T15:00:00.000Z', tz, 'es', ahora)).toBe(`del viernes a las ${hora}`)
    expect(cuandoSales('2026-11-11T15:00:00.000Z', tz, 'en', ahora)).toBe(`at ${horaDeLaClase('2026-11-11T15:00:00.000Z', tz, 'en')}`)
    expect(cuandoSales('2026-11-12T15:00:00.000Z', tz, 'en', ahora)).toBe('tomorrow at 9:00 AM')
    // En la zona del negocio: a las 23:30 de Tijuana ya es mañana en CDMX.
    expect(cuandoSales('2026-11-12T07:30:00.000Z', 'America/Tijuana', 'es', ahora)).toBe('de las 23:30')
  })

  // La usan la tienda y «Mi cuenta», cada una con sus textos.
  describe.each([['la tienda', createOrderT], ['«Mi cuenta»', createT]] as const)('lineaDeEspera, con los textos de %s', (_quien, textos) => {
    const NUEVE = '2026-11-11T15:00:00.000Z'
    const dice = (salida: Record<string, string>, locale: 'es' | 'en' = 'es', tz = 'America/Mexico_City', ahora = '2026-11-11T13:00:00.000Z') =>
      lineaDeEspera(textos(locale), { hora: NUEVE, ...salida } as Parameters<typeof lineaDeEspera>[1], tz, locale, new Date(ahora))

    it('para cuándo lo tiene: hoy, la hora; otro día, con su día', () => {
      expect(dice({})).toBe('Lo tienes listo a las 09:00')
      expect(dice({ hora: '2026-11-12T15:00:00.000Z' })).toBe('Lo tienes listo mañana a las 09:00')
      expect(dice({ hora: '2026-11-13T15:00:00.000Z' })).toBe('Lo tienes listo el viernes a las 09:00')
      expect(dice({}, 'en')).toBe("It'll be ready at 9:00 AM")
      expect(dice({ hora: '2026-11-12T15:00:00.000Z' }, 'en')).toBe("It'll be ready tomorrow at 9:00 AM")
    })

    it('«mañana» es la del negocio: a las 23:00 de Tijuana ya es otro día en CDMX', () => {
      const hora = '2026-11-12T08:30:00.000Z'
      expect(dice({ hora }, 'es', 'America/Tijuana', '2026-11-12T07:00:00.000Z')).toBe('Lo tienes listo mañana a las 00:30')
      expect(dice({ hora }, 'es', 'America/Tijuana', '2026-11-12T08:00:00.000Z')).toBe('Lo tienes listo a las 00:30')
      expect(dice({ hora }, 'es', 'America/Mexico_City', '2026-11-12T07:00:00.000Z')).toBe('Lo tienes listo a las 02:30')
    })

    it('con motivo, qué hacer y sin la hora; uno que esta versión no conoce, tampoco la promete', () => {
      expect(dice({ motivo: 'CLASE_CANCELADA' })).toBe('Tu clase se canceló. Si prefieres tu dinero, pídelo en la barra.')
      expect(dice({ motivo: 'BARRA_CERRADA' })).toBe('Tu clase termina con la barra ya cerrada. Pide en la barra que lo preparen antes o que te regresen tu dinero.')
      expect(dice({ motivo: 'UNO_NUEVO' })).toBe('Enseña esta pantalla al recoger.')
      expect(dice({ motivo: 'CLASE_CANCELADA' }, 'en')).toBe("Your class was cancelled. If you'd rather have your money back, ask at the bar.")
      expect(dice({ motivo: 'BARRA_CERRADA' }, 'en')).toBe('Your class ends after the bar closes. Ask at the bar to have it made earlier or to get your money back.')
      expect(dice({ motivo: 'UNO_NUEVO' }, 'en')).toBe('Show this screen when you pick it up.')
    })
  })

  it('la carta y la cotización de una salida van con su código y su sesión; las de siempre, como siempre', async () => {
    fetchMock.mockImplementation(async () => json(200, { success: true, data: { categories: [] } }))
    await getMenu('studio-a', { codigo: 'OK 1&2', token: 'tok-ana' })
    await getMenu('studio-a')
    await quote('studio-a', [{ productId: 'p1', quantity: 1 }], { token: 'tok-ana', salida: 'OK-1' })
    await quote('studio-a', [{ productId: 'p1', quantity: 1 }], { token: 'tok-ana' })
    const [carta, deSiempre, cotiza, cotizaDeSiempre] = fetchMock.mock.calls
    expect(carta[0]).toBe(`${API_BASE}/venues/studio-a/ordering/menu?salida=OK%201%262`)
    expect(carta[1].headers).toEqual({ Authorization: 'Bearer tok-ana' })
    expect(deSiempre[0]).toBe(`${API_BASE}/venues/studio-a/ordering/menu`)
    expect(deSiempre[1].headers).toEqual({})
    expect(JSON.parse(cotiza[1].body)).toEqual({ items: [{ productId: 'p1', quantity: 1 }], usarPaquetes: true, salidaCodigo: 'OK-1' })
    expect(JSON.parse(cotizaDeSiempre[1].body)).toEqual({ items: [{ productId: 'p1', quantity: 1 }], usarPaquetes: true })
  })
})

describe('el intento de una salida, aparte del de la tienda y del de otra salida', () => {
  const cuerpo = (over: Partial<CreateOrderBody> = {}): CreateOrderBody => ({
    items: [{ productId: 'p1', quantity: 1, modifiers: [] }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '100.00',
    customer: { name: 'Ana', phone: '+525544422262' }, modalidad: 'AL_LLEGAR', salidaCodigo: 'OK-1', salidaVista: '2026-11-11T15:00:00.000Z', ...over,
  })
  const UNA = ambitoDeSalida('studio-a', 'OK-1')
  const OTRA = ambitoDeSalida('studio-a', 'OK-2')

  it('cada uno recupera sólo el suyo, y soltar uno no toca los demás', () => {
    const { modalidad, salidaCodigo, salidaVista, ...normal } = cuerpo()
    const tienda = beginAttempt('studio-a', normal, 'tok')!
    expect(pendingAttempt(UNA)).toBeNull()
    const una = beginAttempt(UNA, cuerpo(), 'tok')!
    const otra = beginAttempt(OTRA, cuerpo({ salidaCodigo: 'OK-2' }), 'tok')!
    expect(new Set([tienda.key, una.key, otra.key]).size).toBe(3)
    settleAttempt(UNA)
    expect(pendingAttempt(UNA)).toBeNull()
    expect(pendingAttempt(OTRA)?.key).toBe(otra.key)
    expect(pendingAttempt('studio-a')?.key).toBe(tienda.key)
  })

  it('no se comparte entre pestañas (el SERVIDOR ya admite uno por reserva); «al llegar» sin salida, sí', () => {
    const { salidaCodigo, salidaVista, ...sinSalida } = cuerpo()
    const una = beginAttempt(UNA, cuerpo(), 'tok', 'id-ana')!
    const tienda = beginAttempt('studio-a', sinSalida, 'tok', 'id-ana')!
    expect(beginAttempt(UNA, cuerpo(), 'tok', 'id-ana')!.key).toBe(una.key) // en su pestaña, el mismo
    sessionStorage.clear() // otra pestaña del mismo navegador
    expect(beginAttempt(UNA, cuerpo(), 'tok', 'id-ana')!.key).not.toBe(una.key)
    expect(beginAttempt('studio-a', sinSalida, 'tok-renovado', 'id-ana')!.key).toBe(tienda.key)
  })

  it('«Cerrar sesión» se lleva los de todas las salidas de ese negocio (sus datos y su sesión), no los de otro', () => {
    guardarSesion('studio-a', {
      token: 'tok', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [], guardadaEn: Date.now(),
    })
    abrirPagina('studio-a', 'pedidos', () => loadSession('studio-a'))
    beginAttempt(UNA, cuerpo(), 'tok')
    beginAttempt(OTRA, cuerpo({ salidaCodigo: 'OK-2' }), 'tok')
    beginAttempt(ambitoDeSalida('studio-ab', 'OK-1'), cuerpo(), 'tok')
    soltarLaPagina('studio-a', 'pedidos', undefined, () => loadSession('studio-a'))
    expect(pendingAttempt(UNA)).toBeNull()
    expect(pendingAttempt(OTRA)).toBeNull()
    expect(pendingAttempt(ambitoDeSalida('studio-ab', 'OK-1'))).not.toBeNull()
    expect(localStorage.getItem('avq_card_attempt:studio-a')).toBeNull()
  })
})
