import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerPortal } from './CustomerPortal'
import * as api from '../api/booking'
import * as state from '../state/booking'
import { createT } from '../i18n'
import { borrarSesion, fijarPagina, guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import { desdeUnica } from '../order/session'
import { cuentasNuevasParaPruebas } from '../state/miCuenta'

vi.mock('../api/booking', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/booking')>()), getCustomerPortal: vi.fn(), getCreditPacks: vi.fn(),
}))

const CLIENTE = { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '+525544422262' }
const TEL = { tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }
const PORTAL = (over: Record<string, unknown> = {}) => ({
  customer: { ...CLIENTE, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] }, reservations: { upcoming: [], past: [] },
  pedidos: {
    items: [{ folio: 'W2H6N', estado: 'COMPLETED', pagado: true, total: 65, trackingToken: 'tt-1', creadoEl: '2026-11-02T18:00:00.000Z' }],
    total: 1, nextCursor: null,
  },
  ...over,
}) as any
const sesionDe = (token: string) => ({ token, customer: CLIENTE, contactos: [TEL], guardadaEn: Date.now() })
function anaAdentro() {
  guardarSesion('studio-a', sesionDe('tok-A'))
  state.entroAqui('studio-a', leerSesion('studio-a')!)
}
function anaEnLaTienda() {
  const s = sesionDe('tok-T')
  guardarSesion('studio-a', s)
  fijarPagina('studio-a', 'pedidos', desdeUnica(s))
}
const renderPortal = (locale: 'es' | 'en' = 'es', extra: Record<string, unknown> = {}) =>
  render(<CustomerPortal venueSlug="studio-a" timezone="America/Mexico_City" t={createT(locale)} onBack={() => {}} onManageBooking={() => {}} {...extra} />)
const flushAll = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })

describe('hz:a5bfc2b4:D1: lo apuntado para su salida de clase', () => {
  const APUNTADO = (over: Record<string, unknown> = {}) => ({
    trackingToken: 'sal-1', folio: 'W8G2D', total: 100, salida: { hora: '2026-11-11T15:00:00.000Z', clase: 'Lagree' }, ...over,
  })
  const RESERVA = (codigo: string, endsAt: string) => ({
    confirmationCode: codigo, cancelSecret: `sec-${codigo}`, status: 'CONFIRMED', startsAt: new Date(Date.parse(endsAt) - 3_600_000).toISOString(),
    endsAt, duration: 60, partySize: 1, guestName: null, product: { id: 'p1', name: 'Lagree', price: 325 },
  })
  const conSalida = (data: unknown, status = 200) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ success: status === 200, data }), { status }))
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T13:00:00.000Z')) // 7:00 en CDMX
    localStorage.clear()
    state.bindCustomerSessionToVenue('studio-a')
    cuentasNuevasParaPruebas()
    vi.mocked(api.getCreditPacks).mockResolvedValue([])
  })
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a'); vi.useRealTimers(); vi.unstubAllGlobals() })

  it('en otro celular: sale en «Mis pedidos», arriba, con su hora, y abre su seguimiento', async () => {
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({
      apuntados: [APUNTADO(), APUNTADO({ trackingToken: 'sal-2', folio: 'W9K4T', total: 85.5, salida: { hora: '2026-11-12T15:00:00.000Z', clase: 'Lagree' } })],
    }))
    const onVerPedido = vi.fn()
    renderPortal('es', { onVerPedido })
    expect(await screen.findByText('W8G2D · $100.00')).toBeTruthy()
    expect(screen.getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(screen.getByText('W9K4T · $85.50')).toBeTruthy()
    expect(screen.getByText('Apuntado para tu salida del 12 nov a las 09:00')).toBeTruthy() // otro día: con su fecha
    const folios = screen.getAllByRole('button', { name: /^W.*\$/ }).map(b => b.textContent!.slice(0, 5))
    expect(folios).toEqual(['W8G2D', 'W9K4T', 'W2H6N'])
    fireEvent.click(screen.getByRole('button', { name: /W8G2D/ }))
    expect(onVerPedido).toHaveBeenCalledWith('sal-1')
  })

  it('en $0: «Dile tu folio a la barra al llegar»; con algo que pagar, como siempre', async () => {
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ apuntados: [APUNTADO({ total: 0 }), APUNTADO({ trackingToken: 'sal-2', folio: 'W9K4T' })] }))
    renderPortal()
    const cubierto = await screen.findByRole('button', { name: /W8G2D · \$0\.00/ })
    expect(cubierto.textContent).toContain('Dile tu folio a la barra al llegar')
    expect(screen.getByRole('button', { name: /W9K4T/ }).textContent).toBe('W9K4T · $100.00Apuntado para tu salida de las 09:00')
  })

  it('sin ningún otro pedido también sale (en inglés)', async () => {
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ apuntados: [APUNTADO()], pedidos: { items: [], total: 0, nextCursor: null } }))
    renderPortal('en')
    expect(await screen.findByText('My orders')).toBeTruthy()
    expect(screen.getByText('Set for when your class ends, 9:00 AM')).toBeTruthy()
  })

  it.each([
    ['tal cual en este aparato', 'c1'],
    ['pero este aparato lo guardó con otra ficha', 'c2'],
  ])('tienda: el que también está guardado %s sale una sola vez, con lo que dice el SERVIDOR', async (_caso, cliente) => {
    anaEnLaTienda()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ apuntados: [APUNTADO()] }))
    renderPortal('es', {
      superficie: 'pedidos',
      pedidoDeHoy: { folio: 'W8G2D', estado: 'GUARDADO', pagado: false, linea: 'Paga en caja cuando llegues: ahí se prepara.', trackingToken: 'sal-1', cliente },
    })
    // Para su salida no se prepara al llegar: el renglón del aparato mentiría y le quitaría la hora y el total.
    expect(await screen.findByText('W8G2D · $100.00')).toBeTruthy()
    expect(screen.getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(screen.getAllByText(/W8G2D/)).toHaveLength(1)
    expect(screen.queryByText(/ahí se prepara|se prepara al llegar/)).toBeNull()
  })

  it('tienda: lo guardado en este aparato que NO viene en `apuntados` (pagar al llegar, o un SERVIDOR viejo) sigue en «Tu pedido de hoy»', async () => {
    anaEnLaTienda()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ apuntados: [APUNTADO()] }))
    renderPortal('es', {
      superficie: 'pedidos',
      pedidoDeHoy: { folio: 'W1C3N', estado: 'GUARDADO', pagado: false, linea: 'Paga en caja cuando llegues: ahí se prepara.', trackingToken: 'otro', cliente: 'c1' },
    })
    expect(await screen.findByText('Tu pedido de hoy')).toBeTruthy()
    expect(screen.getByText('W1C3N · se prepara al llegar')).toBeTruthy()
    expect(screen.getByText('W8G2D · $100.00')).toBeTruthy()
  })

  it('un SERVIDOR que no manda `apuntados` ni conoce la ruta: la pantalla sale como antes', async () => {
    const fetchMock = conSalida(undefined, 404)
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ reservations: { upcoming: [RESERVA('R-1', '2026-11-11T15:00:00.000Z')], past: [] } }))
    renderPortal()
    await screen.findByText('Hola, Ana')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await flushAll()
    expect(screen.queryByText(/salida/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Gestionar' })).toBeTruthy()
    expect(state.customerToken.value).toBe('tok-A')
  })

  it('«Próximas reservaciones»: sólo pregunta por las que terminan dentro de 48 h, y cada una lleva su liga', async () => {
    const fetchMock = conSalida({ permitido: true, clase: 'Lagree', salida: '2026-11-11T15:00:00.000Z', cierre: '2026-11-11T15:30:00.000Z', libres: 4 })
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({
      reservations: { upcoming: [RESERVA('R-1', '2026-11-11T15:00:00.000Z'), RESERVA('R-2', '2026-11-13T13:00:00.000Z'), RESERVA('R-3', '2026-11-13T13:00:01.000Z')], past: [] },
    }))
    renderPortal()
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Pedir' })).toHaveLength(2))
    expect(screen.getAllByRole('link', { name: 'Pedir' }).map(a => a.getAttribute('href'))).toEqual([
      'https://pedidos.avoqado.io/studio-a?salida=R-1', 'https://pedidos.avoqado.io/studio-a?salida=R-2',
    ])
    expect(fetchMock.mock.calls.map(c => c[0].split('/').pop())).toEqual(['R-1', 'R-2'])
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer tok-A' })
  })

  it('tienda: pregunta con la sesión de la TIENDA y «Ver mi pedido» abre su seguimiento ahí mismo', async () => {
    const fetchMock = conSalida({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'sal-1', folio: 'W8G2D' })
    anaEnLaTienda()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ reservations: { upcoming: [RESERVA('R-1', '2026-11-11T15:00:00.000Z')], past: [] } }))
    const onVerPedido = vi.fn()
    renderPortal('es', { superficie: 'pedidos', onVerPedido })
    fireEvent.click(await screen.findByRole('link', { name: 'Ver mi pedido' }))
    expect(onVerPedido).toHaveBeenCalledWith('sal-1')
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer tok-T' })
  })

  // La barra ya lo cobró y se prepara solo, unos minutos antes de que termine su clase. `sale` sólo viene mientras espera.
  describe('ya lo pagó y espera la hora de su salida', () => {
    const SALIDA = { hora: '2026-11-11T15:00:00.000Z', clase: 'Lagree', sale: '2026-11-11T14:45:00.000Z' }
    const PEDIDO = (over: Record<string, unknown> = {}) => ({
      folio: 'W8G2D', estado: 'ACCEPTED', pagado: true, total: 100, trackingToken: 'sal-1', creadoEl: '2026-11-11T12:50:00.000Z', salida: SALIDA, ...over,
    })
    /** Lo que se lee en «Tu pedido de hoy» y en su renglón de «Mis pedidos». */
    const ve = async (pedido: unknown, locale: 'es' | 'en' = 'es', extra: Record<string, unknown> = {}) => {
      if (extra.superficie === 'pedidos') anaEnLaTienda()
      else anaAdentro()
      vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ pedidos: { items: [pedido], total: 1, nextCursor: null } }))
      renderPortal(locale, extra)
      const renglon = await screen.findByRole('button', { name: /^W8G2D/ })
      const deHoy = screen.queryByText(locale === 'es' ? 'Tu pedido de hoy' : "Today's order")?.parentElement
      return {
        deHoy: deHoy ? [...deHoy.children].slice(1).map(n => n.textContent) : null,
        renglon: [...renglon.querySelectorAll('b, small, span span')].map(n => n.textContent),
      }
    }

    // Entre que la barra lo cobra y se acepta, llega con su estado de antes.
    it.each([
      ['la página de reservas', 'ACCEPTED', {}],
      ['la página de reservas', 'PENDING_ACCEPTANCE', {}],
      ['la tienda', 'ACCEPTED', { superficie: 'pedidos' }],
      ['la tienda', 'PENDING_ACCEPTANCE', { superficie: 'pedidos' }],
    ])('en %s (%s): ya está pagado y para cuándo lo tiene, sin «Preparando»', async (_donde, estado, extra) => {
      expect(await ve(PEDIDO({ estado }), 'es', extra)).toEqual({
        deHoy: ['W8G2D · pagado', 'Lo tienes listo a las 09:00'],
        renglon: ['W8G2D · $100.00', '11 nov', 'Lo tienes listo a las 09:00', 'PAGADO'],
      })
      expect(screen.queryByText(/08:45/)).toBeNull() // cuándo empieza la barra no se le dice
    })

    it.each([
      ['es', 'CLASE_CANCELADA', 'Tu clase se canceló. Si prefieres tu dinero, pídelo en la barra.'],
      ['es', 'BARRA_CERRADA', 'Tu clase termina con la barra ya cerrada. Pide en la barra que lo preparen antes o que te regresen tu dinero.'],
      ['es', 'UNO_NUEVO', 'Enseña esta pantalla al recoger.'],
      ['en', undefined, "It'll be ready at 9:00 AM"],
      ['en', 'CLASE_CANCELADA', "Your class was cancelled. If you'd rather have your money back, ask at the bar."],
      ['en', 'BARRA_CERRADA', 'Your class ends after the bar closes. Ask at the bar to have it made earlier or to get your money back.'],
      ['en', 'UNO_NUEVO', 'Show this screen when you pick it up.'],
    ] as const)('en «%s», con el motivo %s: la misma línea en los dos lugares', async (locale, motivo, linea) => {
      const { deHoy, renglon } = await ve(PEDIDO({ salida: { ...SALIDA, motivo } }), locale)
      expect(deHoy).toEqual([locale === 'es' ? 'W8G2D · pagado' : 'W8G2D · paid', linea])
      expect(renglon.slice(2)).toEqual([linea, locale === 'es' ? 'PAGADO' : 'PAID'])
    })

    // En la caja le pusieron a la cuenta el nombre de otra ficha: el SERVIDOR calla su clase y sólo dice que espera.
    it.each([
      ['la página de reservas', 'ACCEPTED', undefined, {}],
      ['la tienda', 'PENDING_ACCEPTANCE', undefined, { superficie: 'pedidos' }],
      ['la tienda', 'ACCEPTED', { ...SALIDA, sale: undefined }, { superficie: 'pedidos' }],
    ])('en %s (%s), con `enEspera` y sin `sale` (su salida: %j): todavía no se prepara, sin «Preparando»', async (_donde, estado, salida, extra) => {
      expect(await ve(PEDIDO({ estado, salida, enEspera: true }), 'es', extra)).toEqual({
        deHoy: ['W8G2D · pagado', 'Todavía no se prepara'],
        renglon: ['W8G2D · $100.00', '11 nov', 'Todavía no se prepara', 'PAGADO'],
      })
    })

    it('con `enEspera` y sin `sale`, en inglés', async () => {
      const { deHoy, renglon } = await ve(PEDIDO({ salida: undefined, enEspera: true }), 'en')
      expect(deHoy).toEqual(['W8G2D · paid', 'Not being prepared yet'])
      expect(renglon.slice(2)).toEqual(['Not being prepared yet', 'PAID'])
    })

    it('con `sale`, `enEspera` no cambia una letra', async () => {
      expect(await ve(PEDIDO({ enEspera: true }))).toEqual({
        deHoy: ['W8G2D · pagado', 'Lo tienes listo a las 09:00'],
        renglon: ['W8G2D · $100.00', '11 nov', 'Lo tienes listo a las 09:00', 'PAGADO'],
      })
    })

    it('en la zona del negocio: a las 23:00 de Tijuana, su clase de las 00:30 es mañana (en CDMX ya es el día 12)', async () => {
      vi.setSystemTime(new Date('2026-11-12T07:00:00.000Z'))
      const { deHoy, renglon } = await ve(
        PEDIDO({ creadoEl: '2026-11-12T06:50:00.000Z', salida: { ...SALIDA, hora: '2026-11-12T08:30:00.000Z' } }), 'es', { timezone: 'America/Tijuana' })
      expect(deHoy![1]).toBe('Lo tienes listo mañana a las 00:30')
      expect(renglon).toEqual(['W8G2D · $100.00', '11 nov', 'Lo tienes listo mañana a las 00:30', 'PAGADO'])
    })

    it('sin `sale` ni `enEspera` (ya se soltó, o un SERVIDOR que no los manda), lo de siempre', async () => {
      const deSiempre = {
        deHoy: ['W8G2D · preparando', 'Pagado: enseña tu folio al recoger.'], renglon: ['W8G2D · $100.00', '11 nov', 'Preparando', 'PAGADO'],
      }
      expect(await ve(PEDIDO({ salida: undefined }))).toEqual(deSiempre)
      cleanup()
      cuentasNuevasParaPruebas()
      expect(await ve(PEDIDO({ salida: { ...SALIDA, sale: undefined, motivo: 'BARRA_CERRADA' } }))).toEqual(deSiempre)
    })

    // Su cuenta nació ayer (en UTC ya era hoy) y su clase termina hoy a las 19:00 (en UTC ya es mañana): manda el día del negocio.
    const HOY_19 = '2026-11-12T01:00:00.000Z'
    it.each([
      ['espera', ['W8G2D · pagado', 'Lo tienes listo a las 19:00'], { ...SALIDA, hora: HOY_19 }],
      ['ya se soltó', ['W8G2D · preparando', 'Pagado: enseña tu folio al recoger.'], { hora: HOY_19, clase: 'Lagree' }],
      ['pero su clase es mañana', null, { ...SALIDA, hora: '2026-11-12T15:00:00.000Z' }],
      ['y no es de una salida', null, undefined],
    ])('lo pagó la víspera, %s: en «Tu pedido de hoy», %j', async (_caso, dice, salida) => {
      expect((await ve(PEDIDO({ creadoEl: '2026-11-11T02:00:00.000Z', salida }))).deHoy).toEqual(dice)
    })

    // El SERVIDOR cierra `COMPLETED` con `refundedAt` el que la barra devolvió antes de prepararlo: nunca le dieron nada.
    it.each([
      ['2026-11-11T13:00:08.000Z', ['Devuelto']],
      [null, ['Entregado', 'PAGADO']],
      [undefined, ['Entregado', 'PAGADO']],
    ])('ya cerrado, con `refundedAt: %s`: %j', async (refundedAt, dice) => {
      expect(await ve(PEDIDO({ estado: 'COMPLETED', salida: undefined, refundedAt }))).toEqual({
        deHoy: null, renglon: ['W8G2D · $100.00', '11 nov', ...dice],
      })
    })
  })

  it('«Cerrar sesión» se lleva lo de sus reservas', async () => {
    conSalida({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'sal-1', folio: 'W8G2D' })
    anaAdentro()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({ apuntados: [APUNTADO()], reservations: { upcoming: [RESERVA('R-1', '2026-11-11T15:00:00.000Z')], past: [] } }))
    renderPortal()
    expect(await screen.findByText('Ya pediste para esta salida.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    await flushAll()
    expect(screen.queryByText('Ya pediste para esta salida.')).toBeNull()
    expect(screen.queryByText(/W8G2D/)).toBeNull()
  })
})

describe('hz:3b3000c9:D5: cada cita dice todos los servicios que reservó', () => {
  const CITA = (codigo: string, status: string, over: Record<string, unknown> = {}) => ({
    confirmationCode: codigo, cancelSecret: `sec-${codigo}`, status, startsAt: '2099-01-14T16:00:00Z', endsAt: '2099-01-14T17:15:00Z',
    duration: 75, partySize: 1, guestName: 'Ana', product: { id: 'p1', name: 'Corte', price: 300 }, ...over,
  })
  const DOS = [{ id: 'p1', name: 'Corte' }, { id: 'p2', name: 'Barba' }]
  beforeEach(() => {
    localStorage.clear()
    state.bindCustomerSessionToVenue('studio-a')
    cuentasNuevasParaPruebas()
    vi.mocked(api.getCreditPacks).mockResolvedValue([])
    anaAdentro()
  })
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a') })

  it('🔴 la próxima y la pasada nombran los dos, en su orden', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({
      reservations: { upcoming: [CITA('RES-1', 'CONFIRMED', { services: DOS })], past: [CITA('RES-2', 'COMPLETED', { services: [...DOS].reverse() })] },
    }))
    renderPortal()
    expect(await screen.findByText('Corte, Barba')).toBeTruthy()
    expect(screen.getByText('Barba, Corte')).toBeTruthy()
  })

  it('un SERVIDOR anterior no manda la lista: el nombre de siempre; y una mesa, sin servicio, el de quien reservó', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(PORTAL({
      reservations: { upcoming: [CITA('RES-1', 'CONFIRMED')], past: [CITA('RES-2', 'COMPLETED', { product: null, services: [] })] },
    }))
    renderPortal()
    expect(await screen.findByText('Corte')).toBeTruthy()
    expect(screen.getByText('Ana', { selector: 'details p' })).toBeTruthy()
  })
})
