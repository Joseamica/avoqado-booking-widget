import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RescheduleFlow } from './RescheduleFlow'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicSlot, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({ getAvailability: vi.fn(), rescheduleReservation: vi.fn() }))

const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [{ id: 'p-yoga', name: 'Yoga', type: 'CLASS', duration: 60, layoutConfig: null } as any],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
const reserva = {
  confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2099-01-14T16:00:00Z', endsAt: '2099-01-14T17:00:00Z', duration: 60,
  partySize: 1, guestName: 'Ana', product: { id: 'p-yoga', name: 'Yoga' }, assignedStaff: null, table: null, specialRequests: null,
  depositAmount: null, depositStatus: null, classSessionId: 'cs-actual', reschedule: { kind: 'class', productId: 'p-yoga' },
} as unknown as PublicReservationDetail
const slot = (id: string, startsAt: string) => ({ startsAt, endsAt: startsAt, available: true, classSessionId: id, capacity: 10, remaining: 10 }) as unknown as PublicSlot

async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function abrirHorarios(onSuccess = vi.fn()) {
  render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} venueInfo={venue} t={createT('es')} onSuccess={onSuccess} onCancel={vi.fn()} />)
  const dia = screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && /^\d{1,2}$/.test((b.textContent ?? '').trim()))!
  fireEvent.click(dia)
  await flush()
  return screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.getAvailability).mockResolvedValue({ slots: [slot('cs-a', '2099-01-15T16:00:00Z'), slot('cs-b', '2099-01-15T19:00:00Z')] } as any)
})
afterEach(cleanup)

// hz:ea4f509b:D2: sin mapa de lugares, el primer toque elegía la hora pero no la mandaba (leía la hora de antes); el segundo toque
// mandaba la PRIMERA. Ahora el toque manda la hora tocada, y una sola vez.
describe('Cambiar de horario una clase sin mapa', () => {
  it('el primer toque manda ESA clase', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({} as any)
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined })
  })

  it('tocar otra hora mientras se manda la primera no manda una segunda', async () => {
    vi.mocked(api.rescheduleReservation).mockReturnValue(new Promise(() => {}))
    const [a, b] = await abrirHorarios()
    fireEvent.click(a)
    fireEvent.click(b)
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined })
  })

  // Codex r1 #4: el negocio prendió el mapa con la página abierta; el servidor pide lugar y esta página no tiene el mapa.
  it('si el servidor pide lugar y esta página no tiene mapa, dice que recargue (no «elige un lugar» sin dónde)', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 400, data: { code: 'SPOT_SELECTION_REQUIRED', message: 'Elige 1 lugar en la nueva clase.' } }),
    )
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('Esta clase ahora tiene lugares. Recarga la página para elegir el tuyo.')
  })

  // hz:ea4f509b:D2: cambiar de clase cancela esta reserva y crea otra; la misma liga ya abre la nueva, así que sólo se vuelve a leer.
  it('al cambiar, avisa que terminó (la gestión se vuelve a leer con la misma liga)', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({ confirmationCode: 'RES-B', cancelSecret: 'sec-nuevo' } as any)
    const onSuccess = vi.fn()
    const [a] = await abrirHorarios(onSuccess)
    fireEvent.click(a)
    await flush()
    expect(onSuccess).toHaveBeenCalledWith()
  })

  it('si ya se había cambiado (RESERVATION_CHANGED), vuelve a leer la gestión en vez de enseñar el error', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 409, data: { code: 'RESERVATION_CHANGED', message: 'Esta reserva ya se cambió a otra clase: abre la reserva nueva.' } }),
    )
    const onSuccess = vi.fn()
    const [a] = await abrirHorarios(onSuccess)
    fireEvent.click(a)
    await flush()
    expect(onSuccess).toHaveBeenCalledWith()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
