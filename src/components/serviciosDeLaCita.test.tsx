import { h } from 'preact'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManageBooking } from './ManageBooking'
import { RescheduleFlow } from './RescheduleFlow'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({
  getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(),
  getAvailability: vi.fn(), rescheduleReservation: vi.fn(),
}))

const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
const consulta = { id: 'p-1', name: 'Consulta', price: 500, duration: 30 }
const facial = { id: 'p-2', name: 'Facial', price: 700, duration: 45 }
function reserva(extra: Partial<PublicReservationDetail>, kind: 'appointment' | 'class' = 'appointment') {
  return {
    confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2099-01-14T16:00:00Z', endsAt: '2099-01-14T17:15:00Z', duration: 75,
    partySize: 1, guestName: 'Ana', product: consulta, assignedStaff: null, table: null, specialRequests: null,
    depositAmount: null, depositStatus: null, reschedule: { allowed: true, kind, productId: 'p-1' }, ...extra,
  } as unknown as PublicReservationDetail
}
async function abrirTuReservacion(r: PublicReservationDetail) {
  vi.mocked(api.getReservation).mockResolvedValue(r)
  const { container } = render(<ManageBooking venueSlug="studio-a" cancelSecret="sec" timezone={venue.timezone} venueInfo={venue} t={createT('es')} onBack={vi.fn()} />)
  await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
  return container
}
function abrirCambiarHorario(r: PublicReservationDetail) {
  return render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={r} venueInfo={venue} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />).container
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ slots: [] } as any)
  vi.mocked(api.getAvailability).mockResolvedValue({ slots: [] } as any)
})
afterEach(cleanup)

// hz:3b3000c9:D2: la cita de dos servicios sólo nombraba el primero, aunque la hora sí contaba los dos.
describe('los servicios de la cita', () => {
  it('«Tu Reservación» los nombra todos, en su orden', async () => {
    await abrirTuReservacion(reserva({ services: [consulta, facial] }))
    const nombres = [screen.getByText('Consulta'), screen.getByText('Facial')]
    expect(nombres[0].compareDocumentPosition(nombres[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('el mismo servicio dos veces sale dos veces', async () => {
    await abrirTuReservacion(reserva({ services: [consulta, consulta] }))
    expect(screen.getAllByText('Consulta')).toHaveLength(2)
  })

  it('«Cambiar horario» dice todos los que se mueven', () => {
    expect(abrirCambiarHorario(reserva({ services: [consulta, facial] })).textContent).toContain('Consulta, Facial · ')
  })

  it.each([
    ['un SERVIDOR anterior no manda la lista', undefined],
    ['la lista llega vacía', []],
    ['un solo servicio', [consulta]],
  ])('%s: queda el nombre de siempre', async (_caso, services) => {
    const r = reserva({ services })
    await abrirTuReservacion(r)
    expect(screen.getAllByText('Consulta')).toHaveLength(1)
    cleanup()
    expect(abrirCambiarHorario(r).textContent).toContain('Consulta · ')
  })

  it('una clase se lee igual que antes', async () => {
    const yoga = { id: 'p-y', name: 'Yoga', price: 200, duration: 60 }
    const r = reserva({ product: yoga, services: [yoga] }, 'class')
    await abrirTuReservacion(r)
    expect(screen.getAllByText('Yoga')).toHaveLength(1)
    cleanup()
    expect(abrirCambiarHorario(r).textContent).toContain('Yoga · ')
  })

  it('una mesa, sin servicio, no pinta un renglón vacío', async () => {
    const c = await abrirTuReservacion(reserva({ product: null, services: [] }))
    expect(c.querySelector('circle')).toBeNull()
  })
})
