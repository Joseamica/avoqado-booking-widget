// hz:dfe25992:D21 — reservar MESA. Si la ficha del negocio trae `tableBooking` (lo decide el SERVIDOR), la página pregunta primero cuántas
// personas son, enseña sólo las horas donde cabe ese grupo y dice «mesa» de principio a fin. Las citas y las clases no cambian.
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/booking'
import { createT } from '../i18n'
import * as state from '../state/booking'
import type { PublicReservationDetail, PublicSlot, PublicVenueInfo, WidgetProps } from '../types'
import { BookingFlow } from './BookingFlow'
import { ManageBooking } from './ManageBooking'

vi.mock('../api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(), getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(),
  getAvailability: vi.fn(), getClassSessionsRange: vi.fn(), createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(),
  holdReleaseUrl: vi.fn(), getMisReservasDeClase: vi.fn(), createPackCheckout: vi.fn(), esAndroid: () => false,
  nuevoNumeroDeApartado: vi.fn(() => 'c'.padEnd(25, '0')), cotizarCita: vi.fn(() => Promise.reject(new Error('sin cotizar'))),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(), cancelReservation: vi.fn(),
}))

const restaurante: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'RESTAURANT', logo: null, address: null, phone: '55 0000 0000', timezone: 'America/Mexico_City',
  canCharge: false, products: [], chat: { mode: 'DISABLED', canMessage: false },
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true }, scheduling: { maxAdvanceDays: 60 },
  tableBooking: { maxPartySize: 6 },
} as PublicVenueInfo
const alas = (hora: string): PublicSlot => ({ startsAt: `2026-10-08T${hora}:00Z`, endsAt: `2026-10-08T${hora}:59Z`, available: true })
const HECHA = { confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', status: 'CONFIRMED' }

async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
let hora = Date.parse('2026-10-06T18:00:00Z')

async function montar(info: Partial<PublicVenueInfo> = {}, extra: Partial<WidgetProps> = {}) {
  vi.mocked(api.getVenueInfo).mockResolvedValue({ ...restaurante, ...info })
  const p: WidgetProps = {
    venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'unified', hostElement: document.createElement('div'), ...extra,
  }
  render(<BookingFlow props={p} />); await flush()
}
const selector = (nombre = '¿Para cuántas personas?') => screen.queryByLabelText(nombre) as HTMLSelectElement | null
const elige = async (n: number) => { fireEvent.change(selector()!, { target: { value: String(n) } }); await flush() }
const toca = async (nombre: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name: nombre })); await flush() }
const DIA = '8 de octubre de 2026'
const pedidas = () => vi.mocked(api.getAvailability).mock.calls.map(([, p]) => [p.date, p.partySize])
/** Lo que se lee, sin las hojas de estilo que van entre los componentes. */
const enLaPantalla = () => {
  const copia = document.body.cloneNode(true) as HTMLElement
  copia.querySelectorAll('style').forEach(e => e.remove())
  return copia.textContent ?? ''
}

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(hora += 60_000); vi.resetAllMocks()
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/sitio')
  state.resetBooking(restaurante); state.venueInfo.value = null; state.flowType.value = 'unified'; state.showPortal.value = false
  state.creditPacks.value = []; state.creditPacksLoaded.value = false; state.toastMessage.value = null; state.manageSecret.value = null
  state.isLoading.value = false
  vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [alas('16:00')] })
  vi.mocked(api.createReservation).mockResolvedValue(HECHA as any)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('cuántas personas, antes de las horas', () => {
  it('abre en el calendario con «Reserva una mesa»: 2 de fábrica, de 1 al máximo y «Más de 6 personas»', async () => {
    await montar()
    expect(screen.getByRole('heading', { name: 'Reserva una mesa' })).toBeTruthy()
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(selector()!.value).toBe('2')
    expect([...selector()!.options].map(o => o.text)).toEqual(
      ['1 persona', '2 personas', '3 personas', '4 personas', '5 personas', '6 personas', 'Más de 6 personas'])
  })

  it.each([[null, 20, '2'], [1, 1, '1'], [40, 40, '2']])('con máximo %s llega a %d y empieza en %s', async (maxPartySize, hasta, deFabrica) => {
    await montar({ tableBooking: { maxPartySize } })
    expect(selector()!.options.length).toBe(hasta + 1)
    expect(selector()!.value).toBe(deFabrica)
  })

  it('las horas se piden con sus personas; al cambiarlas ahí mismo se piden otra vez, sin dejar a la vista las del grupo anterior', async () => {
    await montar(); await elige(4); await toca(DIA)
    expect(pedidas()).toEqual([['2026-10-08', 4]])
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
    let llega!: (r: { date: string; slots: PublicSlot[] }) => void
    vi.mocked(api.getAvailability).mockReturnValueOnce(new Promise(r => { llega = r }))
    await elige(6)
    expect(pedidas()).toEqual([['2026-10-08', 4], ['2026-10-08', 6]])
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    llega({ date: '2026-10-08', slots: [alas('18:00')] }); await flush()
    expect(screen.getByRole('button', { name: '12:00' })).toBeTruthy()
    expect(selector()!.value).toBe('6')
  })

  it('si la respuesta del grupo anterior llega tarde, no pisa las horas del nuevo', async () => {
    let tarde!: (r: { date: string; slots: PublicSlot[] }) => void
    vi.mocked(api.getAvailability).mockReturnValueOnce(new Promise(r => { tarde = r }))
    await montar(); await toca(DIA); await elige(6)
    tarde({ date: '2026-10-08', slots: [alas('18:00')] }); await flush()
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '12:00' })).toBeNull()
  })

  it.each([[6, 'No hay mesa para 6 personas ese día. Prueba otro día o menos personas.'], [1, 'No hay mesa para 1 persona ese día. Prueba otro día.']])(
    'sin horas para %d, lo dice con su grupo', async (n, texto) => {
      vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [] })
      await montar(); await elige(n); await toca(DIA)
      expect(screen.getByText(texto)).toBeTruthy()
      expect(enLaPantalla()).not.toContain('No hay disponibilidad hasta')
    })

  it('sin red no dice que no hay mesa: dice que falló y deja intentar de nuevo', async () => {
    vi.mocked(api.getAvailability).mockRejectedValueOnce(new Error('Failed to fetch'))
    await montar(); await toca(DIA)
    expect(enLaPantalla()).not.toContain('No hay mesa')
    expect(screen.getByRole('alert').textContent).toContain('Algo salió mal')
    await toca('Intentar de Nuevo')
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('más del máximo: no pide horas; dice a dónde llamar, con el teléfono como liga, y al regresar a 6 siguen su día y sus horas', async () => {
    await montar(); await toca(DIA)
    await elige(7)
    expect(pedidas()).toEqual([['2026-10-08', 2]])
    expect(screen.getByText('Para grupos de más de 6, llama al restaurante')).toBeTruthy()
    expect(screen.getByRole('link', { name: '55 0000 0000' }).getAttribute('href')).toBe('tel:5500000000')
    expect(screen.queryByRole('button', { name: DIA })).toBeNull()
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    await elige(6)
    expect(pedidas()).toEqual([['2026-10-08', 2], ['2026-10-08', 6]])
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
  })

  it('más del máximo sin teléfono: sin liga; con el chat del negocio prendido, «Escríbenos»', async () => {
    await montar({ phone: null, chat: { mode: 'WHATSAPP', canMessage: true } as any }); await elige(7)
    expect(screen.getByText('Para grupos de más de 6, llama al restaurante')).toBeTruthy()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    const abierto = vi.fn(); window.addEventListener('avoqado:open-chat', abierto)
    await toca('Escríbenos')
    window.removeEventListener('avoqado:open-chat', abierto)
    expect(abierto).toHaveBeenCalledTimes(1)
  })

  it('un restaurante con «elige a tu profesionista» prendido y sin servicios no cae en esa lista vacía', async () => {
    await montar({ staffSelection: { enabled: true, staffByProductId: {} }, appointmentWindowSemantics: 'base' })
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(enLaPantalla()).not.toContain('profesionista')
  })
})

describe('reservar la mesa', () => {
  async function hastaTusDatos(info: Partial<PublicVenueInfo> = {}, n = 4) {
    await montar(info); await elige(n); await toca(DIA); await toca('10:00')
  }
  async function llena() {
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5500001234' } })
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); await flush()
  }

  it('«Tus datos» ya no pregunta cuántas son, el resumen lo dice y la reserva sale con sus personas', async () => {
    await hastaTusDatos()
    expect(screen.queryByLabelText(/Número de personas/)).toBeNull()
    expect(screen.getByText('Mesa para 4 personas')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    expect(enLaPantalla()).not.toMatch(/\$|para confirmar/) // no se cobra nada, y el SERVIDOR no aparta la mesa mientras escribe
    await llena(); await toca('Reservar mesa')
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    const pedido = vi.mocked(api.createReservation).mock.calls[0][1]
    expect(pedido).toMatchObject({ partySize: 4, startsAt: '2026-10-08T16:00:00Z', guestName: 'Ana' })
    expect(pedido.productId).toBeUndefined()
    expect(screen.getByText('Mesa para 4 personas')).toBeTruthy()
    expect(screen.getByText('Tu mesa está reservada.')).toBeTruthy()
    expect(screen.queryByText('Pago')).toBeNull()
  })

  it('para una sola persona, en singular', async () => {
    await hastaTusDatos({}, 1); await llena()
    expect(screen.getByText('Mesa para 1 persona')).toBeTruthy()
    await toca('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[0][1].partySize).toBe(1)
  })

  it.each([
    ['es', /\bcitas?\b|servicios?\b/i, ['¿Para cuántas personas?', DIA, /Teléfono/, /Nombre/, 'Reservar mesa']],
    ['en', /appointments?\b|services?\b/i, ['How many people?', 'October 8th, 2026', /Phone/, /Name/, 'Book table']],
  ] as const)('en %s ninguna pantalla dice «cita» ni «servicio»', async (locale, prohibido, [cuantas, dia, telefono, nombre, boton]) => {
    const limpia = () => expect(enLaPantalla()).not.toMatch(prohibido)
    vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503, data: { code: 'APPOINTMENT_BUSY_RETRY' } }))
      .mockResolvedValueOnce({ ...HECHA, status: 'PENDING', owesAtVenue: true, depositAmount: 200 } as any)
    await montar({}, { locale }); limpia()
    expect(selector(cuantas)).toBeTruthy()
    await toca(dia); limpia()
    await toca('10:00'); limpia()
    fireEvent.input(screen.getByLabelText(telefono), { target: { value: '5500001234' } })
    fireEvent.input(screen.getByLabelText(nombre), { target: { value: 'Ana' } }); await flush()
    await toca(boton); limpia()
    expect(screen.getByRole('alert').textContent).toContain(boton) // «Vuelve a tocar «Reservar mesa»»
    await toca(boton); limpia()
    expect(enLaPantalla()).toContain('$200')
  })

  it('espera la aprobación del negocio: lo dice sin decir «cita»', async () => {
    vi.mocked(api.createReservation).mockResolvedValue({ ...HECHA, status: 'PENDING' } as any)
    await hastaTusDatos(); await llena(); await toca('Reservar mesa')
    expect(screen.getByText('Solicitud recibida')).toBeTruthy()
    expect(screen.getByText('Tu reserva está pendiente de confirmación por el negocio. Te avisaremos cuando la aprueben.')).toBeTruthy()
  })

  it('la hora se llenó mientras escribía: lo dice, regresa a las horas y las vuelve a pedir para su grupo; lo escrito se queda', async () => {
    vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 409, data: { code: 'SIN_MESA', message: 'x' } }))
    await hastaTusDatos(); await llena()
    vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [alas('18:00')] })
    await toca('Reservar mesa')
    expect(state.toastMessage.value).toEqual({ text: 'Este horario ya no está disponible. Por favor elige otro horario.', type: 'error' })
    expect(pedidas()).toEqual([['2026-10-08', 4], ['2026-10-08', 4]])
    expect(selector()!.value).toBe('4')
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    await toca('12:00')
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    await toca('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[1][1]).toMatchObject({ partySize: 4, startsAt: '2026-10-08T18:00:00Z' })
  })

  it('regresa de «Tus datos», cambia de 4 a 6 y vuelve: la reserva sale con 6', async () => {
    await hastaTusDatos(); await llena(); await toca(/Atrás/); await elige(6); await toca('10:00')
    expect(screen.getByText('Mesa para 6 personas')).toBeTruthy()
    await toca('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[0][1].partySize).toBe(6)
  })

  it('el restaurante cambió su horario mientras ella estaba en otra pestaña: se lo dice sin hablar de «servicios»', async () => {
    await montar(); await elige(4); await toca(DIA)
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...restaurante, operatingHours: {} as any })
    const ver = vi.spyOn(document, 'visibilityState', 'get')
    ver.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(Date.now() + 6 * 60_000)
    ver.mockReturnValue('visible'); await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush()
    expect(state.toastMessage.value?.text).toBe('El horario del restaurante cambió. Vuelve a elegir tu día.')
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(selector()!.value).toBe('4')
  })
})

describe('«Tu Reservación» de una mesa', () => {
  const reserva = {
    confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', duration: 60, partySize: 4,
    guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null, depositAmount: null, depositStatus: null,
    cancellation: { allowed: true }, reschedule: { kind: 'appointment' },
  } as unknown as PublicReservationDetail
  const abre = async (info: PublicVenueInfo, r = reserva) => {
    vi.mocked(api.getReservation).mockResolvedValue(r)
    render(<ManageBooking venueSlug="studio-a" cancelSecret="local-a" timezone={info.timezone} venueInfo={info} t={createT('es')} onBack={vi.fn()} />)
    await flush()
  }

  it('dice «Mesa para 4 personas», también al cambiar el horario', async () => {
    await abre(restaurante)
    expect(screen.getByText('Mesa para 4 personas')).toBeTruthy()
    await toca(/Cambiar horario|Reprogramar/)
    expect(enLaPantalla()).toContain('Mesa para 4 personas · ')
  })

  it('una cita sin servicio de otro negocio, o un evento del restaurante, se quedan como hoy', async () => {
    await abre({ ...restaurante, type: 'SALON', tableBooking: undefined })
    expect(enLaPantalla()).not.toContain('Mesa')
    cleanup()
    await abre(restaurante, { ...reserva, product: { id: 'e1', name: 'Cata de vinos' } } as PublicReservationDetail)
    expect(enLaPantalla()).toContain('Cata de vinos')
    expect(enLaPantalla()).not.toContain('Mesa para')
  })
})
