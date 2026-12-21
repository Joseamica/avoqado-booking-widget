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
