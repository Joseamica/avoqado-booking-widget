// hz:dfe25992:D21 — reservar MESA. Si la ficha del negocio trae `tableBooking` (lo decide el SERVIDOR), la página pregunta primero cuántas
// personas son, enseña sólo las horas donde cabe ese grupo y dice «mesa» de principio a fin. Las citas y las clases no cambian.
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest'
import * as api from '../api/booking'
import { createT } from '../i18n'
import en from '../i18n/en.json'
import es from '../i18n/es.json'
import { guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import * as state from '../state/booking'
import type { Product, PublicReservationDetail, PublicSlot, PublicVenueInfo, WidgetProps } from '../types'
import App from '../App'
import { BookingFlow } from './BookingFlow'
import { CustomerPortal } from './CustomerPortal'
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
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true }, scheduling: { maxAdvanceDays: 60, minNoticeMin: 0, autoConfirm: true },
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
/** El mismo restaurante, dos veces en la misma página del sitio: comparten el día, la hora y el paso. */
const otroFormulario = async () => {
  const p: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'unified', hostElement: document.createElement('div') }
  const { container } = render(<BookingFlow props={p} />, { container: document.body.appendChild(document.createElement('div')) })
  await flush()
  return within(container as HTMLElement)
}
const selector = (nombre = '¿Para cuántas personas?') => screen.queryByLabelText(nombre) as HTMLSelectElement | null
const elige = async (n: number) => { fireEvent.change(selector()!, { target: { value: String(n) } }); await flush() }
const toca = async (nombre: string | RegExp) => {
  const boton = screen.getByRole('button', { name: nombre }) as HTMLButtonElement
  expect(boton.disabled, `«${nombre}» está apagado`).toBe(false) // `fireEvent` lo tocaría igual
  fireEvent.click(boton); await flush()
}
const DIA = '8 de octubre de 2026'
/** Recién confirmada, la página ignora los toques de 400 ms: el segundo de un doble toque (`dropEarly`). */
const pasaElDobleToque = () => act(async () => { await vi.advanceTimersByTimeAsync(420) })
/** Se va a otra pestaña más de 5 minutos y, al regresar, la ficha del negocio ya trae `cambio`. */
const regresaCon = async (cambio: Partial<PublicVenueInfo>) => {
  vi.mocked(api.getVenueInfo).mockResolvedValue({ ...restaurante, ...cambio })
  const ver = vi.spyOn(document, 'visibilityState', 'get')
  ver.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
  vi.setSystemTime(Date.now() + 6 * 60_000)
  ver.mockReturnValue('visible'); await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush()
}
const reserva = {
  confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', duration: 60, partySize: 4,
  guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null, depositAmount: null, depositStatus: null,
  cancellation: { allowed: true }, reschedule: { allowed: true, kind: 'appointment' },
} as unknown as PublicReservationDetail
const NO_RECIBE = 'Este negocio no recibe reservas en línea por ahora.'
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

  // hz:nube0000:na2e9b25 junto con hz:dfe25992:D21: el restaurante cerró el jueves 8 con «Cambio único».
  it('el día que el negocio cerró va apagado; el siguiente pide sus horas para ese grupo', async () => {
    const abierto = { enabled: true, ranges: [{ open: '09:00', close: '22:00' }] }
    const semana = Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(d => [d, abierto]))
    await montar({ operatingHours: { ...semana, fechas: [{ date: '2026-10-08', enabled: false, ranges: [] }] } }); await elige(4)
    expect((screen.getByRole('button', { name: DIA }) as HTMLButtonElement).disabled).toBe(true)
    await toca('9 de octubre de 2026')
    expect(pedidas()).toEqual([['2026-10-09', 4]])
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
    expect(screen.getByRole('alert').textContent).toContain('No pudimos cargar los horarios')
    await toca('Intentar de Nuevo')
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('más del máximo: no pide horas; dice a dónde llamar, con el teléfono como liga, y al regresar a 6 siguen su día y sus horas', async () => {
    await montar(); await toca(DIA)
    await elige(7)
    expect(pedidas()).toEqual([['2026-10-08', 2]])
    expect(screen.getByText('Para grupos de más de 6, llama a Studio A')).toBeTruthy()
    expect(screen.getByRole('link', { name: '55 0000 0000' }).getAttribute('href')).toBe('tel:5500000000')
    expect(screen.queryByRole('button', { name: DIA })).toBeNull()
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    await elige(6)
    expect(pedidas()).toEqual([['2026-10-08', 2], ['2026-10-08', 6]])
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
  })

  it('más del máximo sin teléfono: sin liga; con el chat del negocio prendido, «Escríbenos»', async () => {
    await montar({ phone: null, chat: { mode: 'WHATSAPP', canMessage: true } as any }); await elige(7)
    expect(screen.getByText('Para grupos de más de 6, llama a Studio A')).toBeTruthy()
    expect(document.querySelector('a[href^="tel:"]')).toBeNull()
    const abierto = vi.fn(); window.addEventListener('avoqado:open-chat', abierto)
    await toca('Escríbenos')
    window.removeEventListener('avoqado:open-chat', abierto)
    expect(abierto).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['es', '¿Para cuántas personas?', 'Para grupos de más de 6, llama a Studio A', 'Para cambiar una reserva de más de 6 personas, llama a Studio A'],
    ['en', 'How many people?', 'For groups of more than 6, call Studio A', 'To change a reservation for more than 6 people, call Studio A'],
  ] as const)('en %s dice el nombre del negocio, nunca «restaurante»: también reciben mesas un bar, un café o un antro', async (locale, cuantas, llama, cambiar) => {
    await montar({ type: 'BAR' }, { locale })
    fireEvent.change(selector(cuantas)!, { target: { value: '7' } }); await flush()
    expect(screen.getByText(llama)).toBeTruthy()
    expect(createT(locale)('mesa.paraCambiar', { n: 6, negocio: 'Studio A' })).toBe(cambiar)
    expect(JSON.stringify({ es, en }[locale].mesa)).not.toMatch(/restaurant/i)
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
    expect(screen.getByText('10:00')).toBeTruthy() // a qué hora llega; nunca «10:00–11:00»: su mesa no es suya sólo una hora
    expect(enLaPantalla()).not.toContain('11:00')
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

  it('espera la aprobación y además debe un anticipo al llegar: no dice que su mesa ya está reservada', async () => {
    vi.mocked(api.createReservation).mockResolvedValue({ ...HECHA, status: 'PENDING', owesAtVenue: true, depositAmount: 200 } as any)
    await hastaTusDatos(); await llena(); await toca('Reservar mesa')
    expect(screen.getByText('Solicitud recibida')).toBeTruthy()
    expect(screen.queryByText('Tu mesa está reservada.')).toBeNull()
    expect(enLaPantalla()).toContain('$200')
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
    await regresaCon({ operatingHours: { thursday: { enabled: true, ranges: [{ open: '09:00', close: '18:00' }] } } })
    expect(state.toastMessage.value?.text).toBe('El horario cambió. Vuelve a elegir tu día.')
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(selector()!.value).toBe('4')
  })

  // El DUEÑO quitó su mesa de 6, o todas, con la página abierta: sin esto seguía pidiendo horas para un grupo que ya no cabe ningún día.
  it.each([
    ['su mesa más grande ya es de 4', { maxPartySize: 4 }, 'Más de 4 personas'],
    ['ya no recibe mesas en línea', null, NO_RECIBE],
  ])('al regresar de otra pestaña, %s: se entera', async (_, tableBooking, lee) => {
    await montar(); await elige(6); await toca(DIA)
    await regresaCon({ tableBooking })
    expect(enLaPantalla()).toContain(lee)
    expect(pedidas()).toHaveLength(1)
  })

  it.each([['quitó la de 6', 4], ['puso una de 8', 8]])('el DUEÑO %s mientras la CLIENTA llena sus datos para 4: no la saca de ahí ni le borra lo escrito', async (_, maxPartySize) => {
    await hastaTusDatos(); await llena()
    await regresaCon({ tableBooking: { maxPartySize } })
    expect(state.toastMessage.value).toBeNull()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    await toca('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ partySize: 4, startsAt: '2026-10-08T16:00:00Z' })
  })

  it('… y si eran 6 y ya no caben: se lo dice al reservar, sin cambiarle el número, y a quién llamar', async () => {
    await hastaTusDatos({}, 6); await llena()
    await regresaCon({ tableBooking: { maxPartySize: 4 } })
    expect(screen.getByText('Mesa para 6 personas')).toBeTruthy()
    vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 409, data: { code: 'SIN_MESA', message: 'Ya no está' } }))
    await toca('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ partySize: 6 })
    expect(selector()!.selectedOptions[0].text).toBe('Más de 4 personas')
    expect(enLaPantalla()).toContain('Para grupos de más de 4')
  })

  it('dos formularios del mismo restaurante: los dos dicen 6 y manda 6 aunque el otro se haya enterado antes de que ya no caben', async () => {
    await montar()
    const otro = await otroFormulario()
    const segundo = async (nombre: string) => { fireEvent.click(otro.getByRole('button', { name: nombre })); await flush() }
    fireEvent.change(otro.getByRole('combobox'), { target: { value: '6' } }); await flush(); await segundo(DIA); await segundo('10:00')
    const [nombre, telefono] = ['text', 'tel'].map(tipo => otro.getAllByRole('textbox').find(e => (e as HTMLInputElement).type === tipo)!)
    fireEvent.input(nombre, { target: { value: 'Ana' } }); fireEvent.input(telefono, { target: { value: '5512345678' } })
    await regresaCon({ tableBooking: { maxPartySize: 4 } })
    expect(screen.getAllByText(/^Mesa para/).map(e => e.textContent)).toEqual(['Mesa para 6 personas', 'Mesa para 6 personas'])
    await segundo('Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ partySize: 6 })
  })

  it.each([['1 persona', 1, 6], ['2 personas', 6, 1]])('no había tocado cuántas son: el «%s» que ya leyó no cambia solo porque cambió la mesa mayor', async (lee, antes, ahora) => {
    await montar({ tableBooking: { maxPartySize: antes } }); await toca(DIA); await toca('10:00')
    await regresaCon({ tableBooking: { maxPartySize: ahora } })
    expect(screen.getByText(`Mesa para ${lee}`)).toBeTruthy()
  })

  it('el DUEÑO vuelve a poner su mesa de 6 mientras ella lee que no caben: salen las horas de su día para 6', async () => {
    await montar(); await elige(6); await toca(DIA); await regresaCon({ tableBooking: { maxPartySize: 4 } })
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    await regresaCon({ tableBooking: { maxPartySize: 6 } })
    expect(selector()!.value).toBe('6')
    expect(pedidas()).toEqual([['2026-10-08', 6], ['2026-10-08', 6]])
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
  })

  it('una tienda sin servicios corrige su giro a restaurante y todavía no recibe mesas: se entera', async () => {
    await montar({ tableBooking: undefined }); await regresaCon({ tableBooking: null })
    expect(enLaPantalla()).toContain(NO_RECIBE)
  })

  it('el DUEÑO corrige el giro a restaurante mientras la CLIENTA llena sus datos para una cata: sigue ahí, con su hora apartada y lo escrito', async () => {
    const cata = { id: 'cata', name: 'Cata', price: 100, duration: 60, type: 'APPOINTMENTS_SERVICE' } as unknown as Product
    const conCata = { products: [cata, { ...cata, id: 'maridaje', name: 'Maridaje' }], tableBooking: undefined }
    await montar({ ...conCata, type: 'SALON' } as Partial<PublicVenueInfo>, { flowType: 'appointments' })
    await act(async () => {
      state.selectedProducts.value = [cata]; state.selectedProduct.value = cata; state.selectedDate.value = '2026-10-08'
      state.selectedSlot.value = alas('16:00'); state.slotHoldToken.value = 'apartado'; state.slotHoldExpiresAt.value = Date.now() + 9 * 60_000
      state.step.value = state.getStepConfig(true, false).formStep
    }); await flush()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
    await regresaCon({ ...conCata, tableBooking: null })
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(state.toastMessage.value).toBeNull()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    expect(state.selectedSlot.value?.startsAt).toBe('2026-10-08T16:00:00Z')
  })

  it.each([['otro', '55 1111 1111', '55 2222 2222'], ['uno', undefined, '55 2222 2222']])('ya no cabe su grupo y el DUEÑO puso %s teléfono: lee el de ahora', async (_, antes, ahora) => {
    await montar({ phone: antes as any }); await elige(6)
    await regresaCon({ tableBooking: { maxPartySize: 4 }, phone: ahora })
    expect(enLaPantalla()).toContain('Para grupos de más de 4')
    expect(screen.getByRole('link', { name: ahora }).getAttribute('href')).toBe('tel:5522222222')
  })

  it('… y «Escríbenos» abre el WhatsApp de ese mismo teléfono', async () => {
    const abre = vi.fn(); vi.stubGlobal('open', abre)
    const chat = { mode: 'WA_ME_FALLBACK', canMessage: true } as PublicVenueInfo['chat']
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...restaurante, chat, phone: '55 1111 1111' })
    render(<App venue="studio-a" locale="es" theme="light" mode="inline" flowType="unified" hostElement={document.createElement('div')} />); await flush()
    await elige(6)
    await regresaCon({ chat, tableBooking: { maxPartySize: 4 }, phone: '55 2222 2222' })
    await toca('Escríbenos')
    expect(abre.mock.calls[0][0]).toContain('wa.me/525522222222')
  })

  it('«Más de 6 personas» no se vuelve «7 personas» cuando el DUEÑO pone una mesa de 8', async () => {
    await montar(); await elige(7)
    await regresaCon({ tableBooking: { maxPartySize: 8 } })
    expect(selector()!.selectedOptions[0].text).toBe('Más de 8 personas')
    expect(pedidas()).toHaveLength(0)
  })

  it.each([['quitó su mesa de 6', 4, true], ['puso una de 8', 8, false]])('en «Cambiar horario» de su mesa para 6, el DUEÑO %s: la página ya usa la mesa mayor de ahora', async (_, maxPartySize, llama) => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...reserva, partySize: 6 })
    await montar({ tableBooking: { maxPartySize: llama ? 6 : 5 } }); await elige(4); await toca(DIA); await toca('10:00'); await llena(); await toca('Reservar mesa')
    await pasaElDobleToque(); await toca(/Cambiar horario|Reprogramar/)
    await regresaCon({ tableBooking: { maxPartySize } })
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    await toca(/Cambiar horario|Reprogramar/)
    expect(enLaPantalla().includes('Para cambiar')).toBe(llama)
  })

  it('reservó para 6 y sigue en «Gracias por tu reserva» cuando el DUEÑO quita su mesa de 6: «Cambiar horario» ya le dice que llame', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...reserva, partySize: 6 })
    await hastaTusDatos({}, 6); await llena(); await toca('Reservar mesa')
    await regresaCon({ tableBooking: { maxPartySize: 4 } })
    expect(screen.getByText('Mesa para 6 personas')).toBeTruthy()
    await pasaElDobleToque(); await toca('Reprogramar'); await toca(/Cambiar horario|Reprogramar/)
    expect(enLaPantalla()).toContain('Para cambiar')
  })

  it('en «Tu Reservación» para 6 de un restaurante que no recibía mesas en línea y empieza a recibir hasta 4: también', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...reserva, partySize: 6 })
    window.history.replaceState({}, '', '/sitio?manage=local-a'); await montar({ tableBooking: null })
    await regresaCon({ tableBooking: { maxPartySize: 4 } })
    await toca(/Cambiar horario|Reprogramar/)
    expect(enLaPantalla()).toContain('Para cambiar')
  })

  it.each([
    [6, '6 personas', 'No hay mesa para 6 personas ese día'], [7, 'Más de 6 personas', 'Para grupos de más de 6'],
  ])('dos formularios del mismo restaurante: en uno dice %s y el otro no le ofrece las horas de otro grupo', async (cuantas, dice, lee) => {
    vi.mocked(api.getAvailability).mockImplementation(async (_, p) => ({ date: '2026-10-08', slots: p.partySize === 2 ? [alas('16:00')] : [] }))
    await montar(); const otro = await otroFormulario()
    fireEvent.change(otro.getByRole('combobox'), { target: { value: String(cuantas) } }); await flush()
    if (cuantas === 6) { fireEvent.click(otro.getByRole('button', { name: DIA })); await flush() }
    for (const c of screen.getAllByRole('combobox') as HTMLSelectElement[]) expect(c.selectedOptions[0].text).toBe(dice)
    expect(screen.queryByRole('button', { name: '10:00' })).toBeNull()
    expect(enLaPantalla().split(lee)).toHaveLength(3)
  })

  it('… y si vuelve a 4 en el primero, los dos ofrecen las horas de 4 y se reserva para 4', async () => {
    await montar(); const otro = await otroFormulario()
    fireEvent.change(otro.getByRole('combobox'), { target: { value: '7' } }); await flush()
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: '4' } }); await flush()
    fireEvent.click(otro.getByRole('button', { name: DIA })); await flush()
    fireEvent.click(otro.getByRole('button', { name: '10:00' })); await flush()
    expect(screen.getAllByText('Mesa para 4 personas')).toHaveLength(2)
  })

  it('dos formularios, y el segundo acaba de cargar cuando ella ya eligió 6 y su hora: nadie se los cambia', async () => {
    const llegan: Array<(v: PublicVenueInfo) => void> = []
    vi.mocked(api.getVenueInfo).mockImplementation(() => new Promise(r => void llegan.push(r)))
    const primero = await otroFormulario(); await otroFormulario()
    await act(async () => llegan[0]({ ...restaurante })); await flush()
    fireEvent.change(primero.getByRole('combobox'), { target: { value: '6' } }); await flush()
    fireEvent.click(primero.getByRole('button', { name: DIA })); await flush()
    fireEvent.click(primero.getByRole('button', { name: '10:00' })); await flush()
    await act(async () => llegan[1]({ ...restaurante })); await flush()
    expect(screen.getAllByText(/^Mesa para/).map(e => e.textContent)).toEqual(['Mesa para 6 personas', 'Mesa para 6 personas'])
  })

  it('el sitio quita el formulario y lo vuelve a poner: empieza otra reserva', async () => {
    await montar(); await elige(6); await toca(DIA); cleanup(); await montar()
    expect(selector()!.value).toBe('2')
    expect(state.selectedDate.value).toBeNull()
  })

  it('dos formularios del mismo restaurante en una página: los dos confirman las personas de la reserva que se hizo', async () => {
    await montar(); await elige(4); await toca(DIA)
    render(<BookingFlow props={{ venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'unified', hostElement: document.createElement('div') }} />); await flush()
    await act(async () => { state.bookingResult.value = { ...HECHA, partySize: 4 } as any; state.step.value = state.getStepConfig(false, false).confirmStep }); await flush()
    expect(screen.queryAllByText('Mesa para 2 personas')).toHaveLength(0)
    expect(screen.getAllByText('Mesa para 4 personas')).toHaveLength(2)
  })
})

describe('«Tu Reservación» de una mesa', () => {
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

  it('dice a qué hora llega, no hasta qué hora: la salida que trae el SERVIDOR es la de la agenda', async () => {
    await abre(restaurante)
    expect(screen.getByText(/^10:00/)).toBeTruthy()
    expect(enLaPantalla()).not.toContain('11:00')
  })

  it('en «Mi cuenta», igual: «Mesa para 4 personas» y su hora de llegada; en una estética, de qué hora a qué hora', async () => {
    const suCuenta = { customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '+525500000000', loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] },
      reservations: { upcoming: [{ ...reserva, cancelSecret: 'local-a' }], past: [] } }
    vi.mocked(api.getCustomerPortal).mockResolvedValue(suCuenta as any)
    const cuenta = async (mesas: boolean) => {
      state.bindCustomerSessionToVenue('studio-a')
      guardarSesion('studio-a', { token: 'tok-A', customer: suCuenta.customer as any, contactos: [{ tipo: 'PHONE', valor: '+525500000000', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now() })
      state.entroAqui('studio-a', leerSesion('studio-a')!)
      render(<CustomerPortal venueSlug="studio-a" timezone={restaurante.timezone} mesas={mesas} t={createT('es')} onBack={vi.fn()} onManageBooking={vi.fn()} />)
      await flush()
    }
    await cuenta(true)
    expect(screen.getByText('Mesa para 4 personas')).toBeTruthy()
    expect(enLaPantalla()).toContain('10:00')
    expect(enLaPantalla()).not.toContain('11:00')
    cleanup(); await cuenta(false)
    expect(enLaPantalla()).not.toContain('Mesa para')
    expect(enLaPantalla()).toContain('11:00')
    // hz:3b3000c9:D5: si la reserva sí trae servicios, los nombra todos en vez de la mesa
    cleanup()
    const conServicios = { ...reserva, cancelSecret: 'local-a', product: { id: 'p1', name: 'Cena' }, services: [{ id: 'p1', name: 'Cena' }, { id: 'p2', name: 'Cata' }] }
    vi.mocked(api.getCustomerPortal).mockResolvedValue({ ...suCuenta, reservations: { upcoming: [conServicios], past: [] } } as any)
    await cuenta(true)
    expect(screen.getByText('Cena, Cata')).toBeTruthy()
    expect(enLaPantalla()).not.toContain('Mesa para')
  })

  it('una cita sin servicio de otro negocio, o un evento del restaurante, se quedan como hoy', async () => {
    await abre({ ...restaurante, type: 'SALON', tableBooking: undefined })
    expect(enLaPantalla()).not.toContain('Mesa')
    expect(enLaPantalla()).toContain('11:00')
    cleanup()
    await abre(restaurante, { ...reserva, product: { id: 'e1', name: 'Cata de vinos' } } as PublicReservationDetail)
    expect(enLaPantalla()).toContain('Cata de vinos')
    expect(enLaPantalla()).not.toContain('Mesa para')
  })

  // El POS obliga a RECEPCIÓN a elegir un servicio: donde se reservan mesas en línea, ésa también es de mesa (auditoría del código r2 #3).
  const delPos = { ...reserva, product: { id: 'p1', name: 'Reservación', price: 0 } } as unknown as PublicReservationDetail
  const cita = [{ ...restaurante, type: 'SALON', tableBooking: undefined }, { ...reserva, product: { id: 's1', name: 'Corte', price: 100 } }] as const
  const choque = (data: object) => Object.assign(new Error('x'), { status: 409, data })
  const DE_MESA = choque({ code: 'SIN_MESA', message: 'Este horario ya no está disponible. Por favor elige otro horario.' })
  const DE_CITA = choque({ message: 'El profesionista no está disponible en ese horario' })
  const YA_NO = 'Este horario ya no está disponible. Elige otro.'

  describe.each([
    ['de una mesa', restaurante, reserva, DE_MESA, YA_NO],
    ['de una mesa apuntada en el POS', restaurante, delPos, choque({ message: 'Mesa tiene conflicto con reservacion RES-X' }), YA_NO],
    ['de una cita', ...cita, DE_CITA, 'El profesionista no está disponible en ese horario'],
    ['de una mesa que RECEPCIÓN ya le había puesto (no enseña el folio de otra persona)', restaurante, reserva,
      choque({ message: 'Mesa tiene conflicto con reservacion RES-X' }), YA_NO],
    ['sin que el SERVIDOR diga por qué', cita[0], cita[1], choque({}), YA_NO],
  ] as const)('si le ganan la hora al cambiar el horario %s', (_, info, r, error, aviso) => {
    beforeEach(() => {
      vi.mocked(api.cancelHold).mockResolvedValue(undefined)
      vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'h1', expiresAt: '2099-01-01T00:00:00Z', ttlSeconds: 600 })
      vi.mocked(api.getRescheduleAvailability).mockResolvedValueOnce({ date: '2026-10-08', slots: [alas('18:00')] })
        .mockResolvedValue({ date: '2026-10-08', slots: [alas('20:00')] })
    })
    /** Se lo dice y ve las horas de ahora de ese mismo día, no la lista de antes. */
    const conLasHorasDeAhora = () => {
      expect(screen.getByRole('alert').textContent).toBe(aviso)
      expect(vi.mocked(api.getRescheduleAvailability).mock.calls.map(c => c[2])).toEqual([{ date: '2026-10-08' }, { date: '2026-10-08' }])
      expect(screen.queryByRole('button', { name: /12:00/ })).toBeNull()
      expect(screen.getByRole('button', { name: /14:00/ })).toBeTruthy()
    }

    it('al apartarla', async () => {
      vi.mocked(api.createRescheduleHold).mockRejectedValueOnce(error)
      await abre(info, r as PublicReservationDetail); await toca('Cambiar horario'); await toca('8'); await toca(/12:00/)
      conLasHorasDeAhora()
      expect(api.rescheduleAppointment).not.toHaveBeenCalled()
    })

    it('al confirmar: suelta la que apartó y deja elegir otra', async () => {
      vi.mocked(api.rescheduleAppointment).mockRejectedValueOnce(error).mockResolvedValueOnce({} as any)
      await abre(info, r as PublicReservationDetail); await toca('Cambiar horario'); await toca('8'); await toca(/12:00/)
      await toca('Confirmar cambio')
      conLasHorasDeAhora()
      expect(api.cancelHold).toHaveBeenCalledWith('studio-a', 'h1')
      await toca(/14:00/); await toca('Confirmar cambio')
      expect(vi.mocked(api.rescheduleAppointment).mock.calls[1][2].startsAt).toBe('2026-10-08T20:00:00Z')
    })
  })

  it('si el SERVIDOR lo rechaza por otra cosa, dice cuál; y si vuelve a tocar el mismo día, ve las horas de ahora', async () => {
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'h1', expiresAt: '2099-01-01T00:00:00Z', ttlSeconds: 600 })
    vi.mocked(api.getRescheduleAvailability).mockResolvedValueOnce({ date: '2026-10-08', slots: [alas('18:00')] })
      .mockResolvedValue({ date: '2026-10-08', slots: [alas('20:00')] })
    const TARDE = 'No puedes cambiar el horario con menos de 2 horas de anticipación.'
    vi.mocked(api.rescheduleAppointment).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 400, data: { message: TARDE } }))
    await abre(restaurante); await toca('Cambiar horario'); await toca('8'); await toca(/12:00/); await toca('Confirmar cambio')
    expect(screen.getByRole('alert').textContent).toBe(TARDE)
    await toca('8')
    expect(screen.getByRole('button', { name: /14:00/ })).toBeTruthy()
  })

  describe.each([['de una mesa', restaurante, reserva], ['de una cita', ...cita]] as const)('si se cae la red al cambiar el horario %s', (_, info, r) => {
    const hastaLaHora = async () => { await abre(info, r as PublicReservationDetail); await toca('Cambiar horario'); await toca('8'); await toca(/12:00/) }
    beforeEach(() => {
      vi.mocked(api.cancelHold).mockResolvedValue(undefined)
      vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'h1', expiresAt: '2099-01-01T00:00:00Z', ttlSeconds: 600 })
      vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ date: '2026-10-08', slots: [alas('18:00')] })
    })

    it('al apartar la hora: dice que falló, no que la hora se fue, y la puede tocar otra vez', async () => {
      vi.mocked(api.createRescheduleHold).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      // jsdom no la trae. En el celular el aviso sale arriba de las horas, fuera de lo que se ve: la página la lleva a él.
      const vistos: Element[] = []
      Element.prototype.scrollIntoView = function (this: Element) { vistos.push(this) }
      onTestFinished(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView })
      await hastaLaHora()
      expect(screen.getByRole('alert').textContent).toBe('Algo salió mal. Por favor intenta de nuevo.')
      expect(vistos).toContain(screen.getByRole('alert'))
      await toca(/12:00/)
      expect(screen.getByRole('button', { name: 'Confirmar cambio' })).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
    })

    // Como en la clase (hz:ea4f509b:D2): el cambio pudo quedar. No se dice que la hora se fue: se relee su reserva y se dice.
    it.each([
      ['se pierde la respuesta', new TypeError('Failed to fetch')],
      ['el SERVIDOR falla', Object.assign(new Error('x'), { status: 503, data: { message: 'Algo salió mal' } })],
    ])('al confirmar %s: enseña cómo quedó de verdad; un solo envío y el apartado no se toca', async (_, error) => {
      vi.mocked(api.rescheduleAppointment).mockRejectedValueOnce(error)
      await hastaLaHora()
      vi.mocked(api.getReservation).mockResolvedValue({ ...r, startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z' } as PublicReservationDetail)
      await toca('Confirmar cambio')
      expect(screen.getByRole('status').textContent).toBe('Listo: tu reserva quedó para el jue 8 de oct a las 12:00 p.m.')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.getByText(info.tableBooking ? '12:00 p.m.' : '12:00 p.m. - 01:00 p.m.')).toBeTruthy()
      expect(api.rescheduleAppointment).toHaveBeenCalledTimes(1)
      expect(api.cancelHold).not.toHaveBeenCalled() // hz:dfe25992:D31: es del SERVIDOR hasta que diga que no; vence solo
      await toca('Cambiar horario'); await toca('8') // nada se quedó trabado
      expect(screen.getByRole('button', { name: /12:00/ })).toBeTruthy()
    })

    it('… y si al leerla sigue con la hora de antes, no dice que quedó: que la revise', async () => {
      vi.mocked(api.rescheduleAppointment).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await hastaLaHora(); await toca('Confirmar cambio')
      expect(screen.getByRole('alert').textContent).toBe('No supimos si el cambio quedó; puede tardar unos segundos en verse. Revisa tu reserva antes de repetirlo.')
      expect(screen.queryByText(/^Listo/)).toBeNull()
    })
  })

  it.each([['en línea', reserva], ['en el POS, con un servicio', delPos]])('un grupo más grande que su mesa mayor, apuntado %s, no se cambia solo: a dónde llamar, sin calendario', async (_, r) => {
    await abre(restaurante, { ...r, partySize: 7 }); await toca('Cambiar horario')
    expect(screen.getByText('Para cambiar una reserva de más de 6 personas, llama a Studio A')).toBeTruthy()
    expect(screen.getByRole('link', { name: '55 0000 0000' }).getAttribute('href')).toBe('tel:5500000000')
    expect(screen.queryByRole('button', { name: '8' })).toBeNull()
    await toca('Atrás')
    expect(screen.getByRole('button', { name: 'Cambiar horario' })).toBeTruthy()
  })

  it.each([
    ['cabe justo', restaurante, { partySize: 6 }],
    ['el restaurante no tiene máximo por mesa', { ...restaurante, tableBooking: { maxPartySize: null } }, { partySize: 12 }],
    ['el restaurante vende un evento (ahí no se reservan mesas en línea)', { ...restaurante, tableBooking: null }, { partySize: 12, product: { id: 'e1', name: 'Cata de vinos' } }],
    ['el negocio no recibe mesas en línea', { ...restaurante, tableBooking: undefined }, { partySize: 12 }],
  ])('%s: el calendario de siempre', async (_, info, r) => {
    await abre(info as PublicVenueInfo, { ...reserva, ...r } as PublicReservationDetail); await toca('Cambiar horario')
    expect(screen.getByRole('button', { name: '8' })).toBeTruthy()
    expect(enLaPantalla()).not.toContain('Para cambiar una reserva')
  })
})

describe('pegado en un recuadro del sitio del restaurante', () => {
  const abrir = vi.fn()
  beforeEach(() => { vi.stubGlobal('self', {}); vi.stubGlobal('open', abrir); abrir.mockReturnValue({}) })

  it('se ven el selector y el calendario; tocar un día abre su página en otra pestaña con ese día y ese grupo', async () => {
    await montar(); await elige(4); await toca(DIA)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/appointments?dia=2026-10-08&personas=4', '_blank')
    expect(selector()!.value).toBe('4')
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(api.getAvailability).not.toHaveBeenCalled()
  })

  it.each(['appointments', 'unified'] as const)('%s: si no recibe reservas en línea, lo lee ahí mismo', async flowType => {
    await montar({ tableBooking: null }, { flowType })
    expect(screen.getByText(NO_RECIBE)).toBeTruthy()
    expect(abrir).not.toHaveBeenCalled()
  })

  it('en inglés, su página abre en inglés', async () => {
    await montar({}, { locale: 'en' }); await toca('October 8th, 2026')
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/appointments?dia=2026-10-08&personas=2&locale=en', '_blank')
  })

  it('si el sitio no deja abrir nada, sigue adentro', async () => {
    abrir.mockReturnValue(null)
    vi.stubGlobal('top', { get location(): Location { throw new DOMException('', 'SecurityError') } })
    await montar(); await toca(DIA)
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
  })
})

describe('la liga con día y personas, a donde manda el recuadro', () => {
  const enSuPagina = (liga: string, info: Partial<PublicVenueInfo> = {}) => {
    window.history.replaceState({}, '', `/studio-a/appointments${liga}`)
    return montar(info, { showIdentity: true, flowType: 'appointments' })
  }

  it('abre las horas de ese día para ese grupo, con una sola consulta y el calendario en su mes, y limpia la barra', async () => {
    await enSuPagina('?dia=2026-11-12&personas=4&locale=es')
    expect(pedidas()).toEqual([['2026-11-12', 4]])
    expect(selector()!.value).toBe('4')
    expect(screen.getByRole('button', { name: '10:00' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '12 de noviembre de 2026' }).getAttribute('aria-pressed')).toBe('true')
    expect(window.location.pathname + window.location.search).toBe('/studio-a/appointments?locale=es')
  })

  it.each([
    '?dia=ayer&personas=-3', '?dia=2026-10-08&personas=-3', '?dia=2026-10-08&personas=101', '?dia=2026-10-08&personas=2.5', '?dia=2026-10-08&personas=',
    '?dia=2026-10-08', '?personas=4', '?dia=2026-02-30&personas=4', '?dia=2026-10-05&personas=4', '?dia=2027-06-01&personas=4', '?dia=&personas=',
  ])('mal escrita (%s): abre normal y limpia la barra', async liga => {
    await enSuPagina(liga)
    expect(api.getAvailability).not.toHaveBeenCalled()
    expect(selector()!.value).toBe('2')
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(window.location.search).toBe('')
  })

  it('eligió 7 en el recuadro y el DUEÑO quitó esa mesa antes de que tocara el día: conserva su grupo y dice a quién llamar; con 4, las horas de ese día', async () => {
    await enSuPagina('?dia=2026-11-12&personas=7')
    expect(selector()!.selectedOptions[0].text).toBe('Más de 6 personas')
    expect(enLaPantalla()).toContain('Para grupos de más de 6')
    expect(pedidas()).toEqual([])
    await elige(4)
    expect(pedidas()).toEqual([['2026-11-12', 4]])
  })

  it('en el sitio de otro, esos parámetros son suyos', async () => {
    window.history.replaceState({}, '', '/menu?dia=2026-10-08&personas=4'); await montar()
    expect(selector()!.value).toBe('2')
    expect(api.getAvailability).not.toHaveBeenCalled()
    expect(window.location.search).toBe('?dia=2026-10-08&personas=4')
  })
})

// El SERVIDOR lo dice con `tableBooking: null`: su giro recibe mesas, pero en línea no las ofrece (sin mesas dadas de alta ni «Máximo por
// horario»). `/appointments` enseñaba un calendario sin una sola hora, y «Ir a la siguiente disponible» daba vueltas para siempre.
describe('el negocio no recibe reservas en línea', () => {
  const cata: Product = { id: 'cata', name: 'Cata', price: 500, duration: 60, eventCapacity: null, type: 'APPOINTMENTS_SERVICE' }

  it.each(['appointments', 'unified'] as const)('%s: lo dice y da el teléfono; sin calendario, resumen ni nada que elegir', async flowType => {
    await montar({ tableBooking: null }, { flowType, showIdentity: true })
    expect(screen.getByText(NO_RECIBE)).toBeTruthy()
    expect(screen.getByRole('link', { name: '55 0000 0000' }).getAttribute('href')).toBe('tel:5500000000')
    expect(screen.queryByRole('button', { name: DIA })).toBeNull()
    expect(enLaPantalla()).not.toMatch(/Resumen|¿|servicio/i)
  })

  it('en inglés', async () => {
    await montar({ tableBooking: null }, { flowType: 'appointments', locale: 'en' })
    expect(screen.getByText("This business isn't taking online bookings right now.")).toBeTruthy()
  })

  it('con «elige a tu profesionista» prendido, tampoco cae en esa lista vacía', async () => {
    await montar({ tableBooking: null, staffSelection: { enabled: true, staffByProductId: {} } }, { flowType: 'appointments' })
    expect(screen.getByText(NO_RECIBE)).toBeTruthy()
    expect(enLaPantalla()).not.toContain('profesionista')
  })

  it.each([
    ['tiene un servicio', { tableBooking: null, products: [cata] }],
    ['el SERVIDOR es anterior y no manda el dato', { tableBooking: undefined }],
  ])('/appointments si %s: el calendario, como siempre', async (_, info) => {
    await montar(info, { flowType: 'appointments' })
    expect(screen.getByRole('button', { name: DIA })).toBeTruthy()
    expect(enLaPantalla()).toContain('Resumen de la cita')
    expect(enLaPantalla()).not.toContain(NO_RECIBE)
  })

  it('la portada con un SERVIDOR anterior, que no manda el dato: dice lo mismo de siempre', async () => {
    await montar({ tableBooking: undefined })
    expect(enLaPantalla()).toContain('No hay servicios disponibles')
    expect(enLaPantalla()).not.toContain(NO_RECIBE)
  })

  it('/appointments de uno que sólo da clases: no dice que no recibe reservas', async () => {
    await montar({ tableBooking: null, products: [{ ...cata, type: 'CLASS' }] }, { flowType: 'appointments' })
    expect(enLaPantalla()).not.toContain(NO_RECIBE)
  })

  it.each(['appointments', 'unified'] as const)('%s con internet lento: no lo dice hasta que llega la ficha', async flowType => {
    let llega!: (info: PublicVenueInfo) => void
    vi.mocked(api.getVenueInfo).mockReturnValueOnce(new Promise(r => { llega = r }))
    await montar({}, { flowType })
    expect(enLaPantalla()).not.toContain(NO_RECIBE)
    llega({ ...restaurante, tableBooking: null }); await flush()
    expect(enLaPantalla()).toContain(NO_RECIBE)
  })
})
