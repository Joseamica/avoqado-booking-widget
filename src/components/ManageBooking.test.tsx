import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManageBooking } from './ManageBooking'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({
  getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(),
}))
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
function detail(depositStatus: string | null = 'PAID', status = 'CONFIRMED'): PublicReservationDetail {
  return { confirmationCode: 'OWN-A', status, startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null,
    specialRequests: null, depositAmount: 500, depositStatus,
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
  }
}
const props = { venueSlug: venue.slug, cancelSecret: 'local-a', timezone: venue.timezone, venueInfo: venue, t: createT('es'), onBack: vi.fn() }
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }

beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); vi.mocked(api.getReservation).mockResolvedValue(detail()); vi.mocked(api.cancelHold).mockResolvedValue(undefined) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('reservation language matches the widget', () => {
  it.each([
    ['es', 'Jueves, 8 de octubre de 2026', '10:00 a.m. - 11:00 a.m.'],
    ['en', 'Thursday, October 8, 2026', '10:00 AM - 11:00 AM'],
  ] as const)('formats the date and venue time in %s', async (locale, date, time) => {
    render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
    expect(screen.getByText(date)).toBeTruthy()
    expect(screen.getByText(time)).toBeTruthy()
  })

  it.each([
    ['es', 'Cancelar Reservación', 'Solo puedes cancelar hasta 2h antes del inicio.'],
    ['en', 'Cancel Reservation', 'You can only cancel until 2h before the start.'],
  ] as const)('explains a disabled cancellation in %s', async (locale, button, explanation) => {
    const reservation = detail()
    reservation.cancellation!.allowed = false
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
    expect(screen.getByRole('button', { name: button }).getAttribute('title')).toBe(explanation)
    expect(api.cancelReservation).not.toHaveBeenCalled()
  })
})

describe('financial source of truth and one bounded read round', () => {
  it.each([
    ['PAID', 'CANCELLED', 'Pago recibido'], ['PENDING', 'CONFIRMED', 'Aún no se confirma'],
    ['PENDING', 'PENDING', 'Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
    ['REFUNDED', 'CONFIRMED', 'Depósito reembolsado'], ['FORFEITED', 'CONFIRMED', 'Depósito retenido'],
    ['EXPIRED', 'CONFIRMED', 'El plazo del depósito expiró'], ['DISPUTED', 'CONFIRMED', 'Depósito en disputa'],
    ['CARD_HOLD', 'CONFIRMED', 'Retención de tarjeta'],
    ['NEW_STATUS', 'CONFIRMED', 'Aún no pudimos confirmar el estado del depósito'],
    ['constructor', 'CONFIRMED', 'Aún no pudimos confirmar el estado del depósito'],
  ])('%s financial status with %s administrative status', async (financial, administrative, notice) => {
    vi.mocked(api.getReservation).mockResolvedValue(detail(financial, administrative!))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toContain(notice)
    expect(screen.queryByText(/sin cargo|no se hizo cargo|no charge/i)).toBeNull()
    if (financial !== 'PAID') expect(screen.queryByText('Pago recibido')).toBeNull()
    if (financial !== 'PENDING') { await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(1) }
  })
  // hz:cf6cbc51:D3: una reserva sin depósito (pagada con paquete, o «pagas en el estudio») no lleva aviso de depósito.
  it.each([
    ['pagada con su paquete', null],
    ['pagas en el estudio (monto apuntado, sin depósito en línea)', 500],
  ])('D3: sin depósito (%s) no enseña «Aún no pudimos confirmar el estado del depósito»', async (_caso, monto) => {
    const reservation = detail(null)
    reservation.depositAmount = monto
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    const { container } = render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(container.textContent).not.toMatch(/depósito|Pago recibido|Volviste del pago/)
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(1)
  })
  it('D3: volvió de Stripe y la reserva aún no trae estado de depósito: sigue diciendo que no pudimos consultar el resultado', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail(null))
    render(<ManageBooking {...props} depositReturn />); await flush()
    expect(screen.getByRole('status').textContent).toBe('Volviste del pago; aún no pudimos consultar su resultado')
  })
  // D681 (sólo texto): nadie lee «Estamos confirmando» si no volvió por la liga de pago hecho, y el lugar lo suelta el aviso de Stripe.
  it('D681: con la reserva y el depósito pendientes dice que espera el pago, sin hora y sin «confirmando»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail('PENDING', 'PENDING'))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toBe('Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago')
    expect(screen.queryByText(/Estamos confirmando/)).toBeNull()
  })
  it('D681: volvió por «atrás» de Stripe: dice que no se completó y sigue consultando como en main (12 lecturas)', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail('PENDING', 'PENDING'))
    render(<ManageBooking {...props} paymentCancelled paymentUnfinished depositReturn />); await flush()
    expect(screen.getByRole('status').textContent).toBe('No se completó el pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago')
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(12)
  })
  it('🔴 Codex texto r3 #4: volvió sin pagar y paga en la liga que seguía abierta: la ficha cambia sola a «Pago recibido»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PENDING', 'PENDING')).mockResolvedValue(detail('PAID', 'CONFIRMED'))
    render(<ManageBooking {...props} paymentCancelled paymentUnfinished depositReturn />); await flush()
    expect(screen.getByRole('status').textContent).toContain('No se completó el pago')
    await advance(2500)
    expect(screen.getByRole('status').textContent).toContain('Pago recibido')
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(2)
  })
  it.each([
    ['REFUNDED', 'CANCELLED', 'Depósito reembolsado'], ['PAID', 'CONFIRMED', 'Pago recibido'], ['PAID', 'CANCELLED', 'Pago recibido'],
    ['EXPIRED', 'CANCELLED', 'El plazo del depósito expiró'], ['FORFEITED', 'CANCELLED', 'Depósito retenido'],
    ['PENDING', 'CANCELLED', 'Aún no se confirma'],
  ])('D681 (Codex #6): volvió por «atrás» pero el depósito está %s y la reserva %s: manda el depósito, nunca «No se completó»', async (financial, administrative, notice) => {
    vi.mocked(api.getReservation).mockResolvedValue(detail(financial, administrative))
    render(<ManageBooking {...props} paymentCancelled paymentUnfinished depositReturn />); await flush()
    expect(screen.getByRole('status').textContent).toContain(notice)
    expect(screen.queryByText(/No se completó el pago|Esperando tu pago/)).toBeNull()
  })
  it('reads PENDING then PAID sequentially and stops', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PENDING')).mockResolvedValue(detail('PAID', 'PENDING'))
    render(<ManageBooking {...props} />); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(1)
    await advance(2499); expect(api.getReservation).toHaveBeenCalledTimes(1)
    await advance(1); expect(screen.getByRole('status').textContent).toContain('Pago recibido')
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Pendiente')).toBeTruthy()
  })
  it('caps a PENDING round at 12 and starts one new round on a real retry click', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail('PENDING'))
    render(<ManageBooking {...props} />); await flush(); await advance(27500)
    expect(api.getReservation).toHaveBeenCalledTimes(12)
    expect(screen.getByRole('status').textContent).toContain('Aún no se confirma')
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(12)
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(13)
    await advance(2500); expect(api.getReservation).toHaveBeenCalledTimes(14)
  })
  it.each([new TypeError('network'), Object.assign(new Error('rate'), { status: 429 }), Object.assign(new Error('upstream'), { status: 503 })])('first failure remains retryable: %s', async error => {
    vi.mocked(api.getReservation).mockRejectedValueOnce(error).mockResolvedValue(detail())
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('No pudimos consultar la reserva')).toBeTruthy()
    expect(screen.queryByText('Reservación no encontrada')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(api.getReservation).toHaveBeenCalledTimes(2)
  })
  it('404 is definitive and separately labelled', async () => {
    vi.mocked(api.getReservation).mockRejectedValue(Object.assign(new Error('missing'), { status: 404 }))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Reservación no encontrada')).toBeTruthy()
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(1)
  })
  it('keeps the obtained reservation after a later network failure', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PENDING')).mockRejectedValueOnce(new TypeError('network'))
    render(<ManageBooking {...props} />); await flush(); await advance(2500)
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(screen.getByText('No pudimos consultar la reserva')).toBeTruthy()
    expect(screen.queryByText('Reservación no encontrada')).toBeNull()
  })
  it('aborts at 10 seconds and supports manual retry after the timeout', async () => {
    const late = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockReturnValueOnce(late.promise).mockResolvedValue(detail())
    render(<ManageBooking {...props} />); await flush()
    const signal = vi.mocked(api.getReservation).mock.calls[0][2]
    await advance(9999); expect(screen.queryByText('No pudimos consultar la reserva')).toBeNull()
    await advance(1); expect(signal?.aborted).toBe(true)
    expect(screen.getByText('No pudimos consultar la reserva')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    late.resolve({ ...detail(), confirmationCode: 'STALE' }); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(screen.queryByText('STALE')).toBeNull()
  })
  it('unmount aborts the active read and clears future reads even when the response ignores abort', async () => {
    const late = deferred<PublicReservationDetail>(); vi.mocked(api.getReservation).mockReturnValue(late.promise)
    const view = render(<ManageBooking {...props} />); await flush()
    const signal = vi.mocked(api.getReservation).mock.calls[0][2]
    view.unmount(); expect(signal?.aborted).toBe(true)
    late.resolve(detail('PENDING')); await flush(); await advance(40000)
    expect(api.getReservation).toHaveBeenCalledTimes(1); expect(view.container.textContent).toBe('')
  })
  it('venue/secret change discards an old response and aborts its request', async () => {
    const late = deferred<PublicReservationDetail>(); vi.mocked(api.getReservation).mockReturnValueOnce(late.promise).mockResolvedValue({ ...detail(), confirmationCode: 'OWN-B' })
    const view = render(<ManageBooking {...props} />); await flush()
    const signal = vi.mocked(api.getReservation).mock.calls[0][2]
    view.rerender(<ManageBooking {...props} venueSlug="studio-b" cancelSecret="local-b" />); await flush()
    expect(signal?.aborted).toBe(true); expect(screen.getByText('OWN-B')).toBeTruthy()
    late.resolve(detail('PENDING')); await flush(); await advance(40000)
    expect(screen.queryByText('OWN-A')).toBeNull(); expect(api.getReservation).toHaveBeenCalledTimes(2)
  })
  it('cancel preserves backend failure message and never retries the write', async () => {
    // Como lo lanza request(): un rechazo del SERVIDOR trae su `status`.
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('No se puede cancelar con menos de 2 horas. Contacta al negocio.'), { status: 400 }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('No se puede cancelar con menos de 2 horas. Contacta al negocio.')).toBeTruthy()
    expect(screen.getByText('OWN-A')).toBeTruthy(); await advance(40000)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
  })
  it('a post-cancel read cannot overwrite a different secret', async () => {
    const late = deferred<PublicReservationDetail>()
    vi.mocked(api.cancelReservation).mockResolvedValue({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-06T12:00:00Z' })
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail()).mockReturnValueOnce(late.promise).mockResolvedValue({ ...detail(), confirmationCode: 'OWN-B' })
    const view = render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    view.rerender(<ManageBooking {...props} cancelSecret="local-b" />); await flush()
    late.resolve(detail('PAID', 'CANCELLED')); await flush()
    expect(screen.getByText('OWN-B')).toBeTruthy(); expect(screen.queryByText('OWN-A')).toBeNull(); expect(api.cancelReservation).toHaveBeenCalledTimes(1)
  })
  it.each([false, true])('real reschedule refresh guards; late write=%s', async lateWrite => {
    vi.mocked(api.getReservation).mockResolvedValueOnce({ ...detail(), product: { id: 'service-a', name: 'Consulta', price: 500 },
      reschedule: { allowed: true, kind: 'appointment', minHoursBeforeStart: 2, productId: 'service-a' } })
      .mockResolvedValue({ ...detail(), confirmationCode: 'MOVED-A' })
    vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ date: '2026-10-08',
      slots: [{ startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z', available: true }] })
    vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'own-hold', expiresAt: '2026-10-08T20:00:00Z', ttlSeconds: 600 })
    const moved = { confirmationCode: 'MOVED-A', status: 'CONFIRMED', startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z' }
    const late = deferred<typeof moved>()
    vi.mocked(api.rescheduleAppointment).mockImplementation(() => lateWrite ? late.promise : Promise.resolve(moved))
    vi.setSystemTime(new Date('2026-10-06T18:00:00Z'))
    const view = render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /12:00/ })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio' })); await flush()
    if (lateWrite) {
      vi.mocked(api.getReservation).mockResolvedValue({ ...detail(), confirmationCode: 'OWN-B' })
      view.rerender(<ManageBooking {...props} venueSlug="studio-b" cancelSecret="local-b" />); await flush()
      late.resolve(moved); await flush()
      expect(screen.getByText('OWN-B')).toBeTruthy(); expect(screen.queryByText('MOVED-A')).toBeNull()
    } else expect(screen.getByText('MOVED-A')).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    await advance(40000); expect(api.rescheduleAppointment).toHaveBeenCalledTimes(1)
  })
  it('getReservation forwards the optional signal through the existing fetch wrapper', async () => {
    const actual = await vi.importActual<typeof api>('../api/booking')
    const fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => detail() }); vi.stubGlobal('fetch', fetch)
    const controller = new AbortController(); await actual.getReservation(venue.slug, 'local-a', controller.signal)
    expect(fetch.mock.calls[0][1].signal).toBe(controller.signal)
  })
})

describe('D679 · cancelar una reserva pagada con un Ilimitado', () => {
  async function abrirCancelar(cancellation: Partial<NonNullable<PublicReservationDetail['cancellation']>>) {
    const reservation = detail(null)
    reservation.cancellation = { ...reservation.cancellation!, ...cancellation }
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    const view = render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    return view
  }

  it('con cancellation.unlimited dice «Cancelar no te cuesta nada: tu Ilimitado queda igual.», sin números', async () => {
    const { container } = await abrirCancelar({ creditsUsed: 1, creditsRefundable: 1, refundPercent: 0, unlimited: true })
    expect(screen.getByText('Cancelar no te cuesta nada: tu Ilimitado queda igual.')).toBeTruthy()
    expect(container.textContent).not.toMatch(/te devolvemos|pierdes|9999/)
  })

  it('con pago mixto (sin la marca) sigue el aviso de hoy con los números por canje', async () => {
    await abrirCancelar({ creditsUsed: 3, creditsRefundable: 2, refundPercent: 50 })
    expect(screen.getByText('Si cancelas ahora, te devolvemos 2 de 3 créditos.')).toBeTruthy()
    expect(screen.queryByText(/no te cuesta nada/)).toBeNull()
  })

  async function yaCancelada(cancellation: Partial<NonNullable<PublicReservationDetail['cancellation']>>, locale: 'es' | 'en' = 'es') {
    const reservation = detail(null, 'CANCELLED')
    reservation.cancellation = { ...reservation.cancellation!, allowed: false, ...cancellation }
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    const view = render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
    return view
  }

  it.each([
    ['es', 'Tu Ilimitado queda igual.', /devolvimos|crédito|9999/],
    ['en', 'Your unlimited pass stays the same.', /refunded|credit|9999/],
  ] as const)('D687: ya cancelada con un Ilimitado dice que queda igual, sin «créditos devueltos» (%s)', async (locale, texto, prohibido) => {
    const { container } = await yaCancelada({ creditsUsed: 1, creditsRefundable: 1, unlimited: true }, locale)
    expect(screen.getByText(texto)).toBeTruthy()
    expect(container.textContent).not.toMatch(prohibido)
  })

  it('D687: ya cancelada con un paquete normal sigue diciendo cuántos créditos se devolvieron', async () => {
    await yaCancelada({ creditsUsed: 2, creditsRefundable: 2 })
    expect(screen.getByText('Te devolvimos 2 crédito(s) a tu cuenta.')).toBeTruthy()
    expect(screen.queryByText(/queda igual/)).toBeNull()
  })
})

// hz:cf6cbc51:D1 r3 #6: al volver de Stripe, «Tu Reservación» dice también lo que falta pagar en la cita.
describe('D1 · lo que falta pagar en la cita', () => {
  it('con anticipo pagado y saldo de $250 → «Pago recibido» y «Pagas $250 en la cita»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 })
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toContain('Pago recibido')
    expect(screen.getByRole('status').textContent).toContain('Pagas $250 en la cita')
  })
  // r5 #5: la cancelación ya dijo «CANCELLED»; si la consulta siguiente falla, la ficha no puede seguir en «Confirmada» con saldo.
  it('r5 #5: cancela y falla la consulta siguiente → «Cancelada», sin «Pagas $250 en la cita»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 }).mockRejectedValue(new Error('sin red'))
    vi.mocked(api.cancelReservation).mockResolvedValue({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-06T12:00:00Z' })
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
  })
  // r6 #8: el SERVIDOR canceló pero se perdió su respuesta: la ficha vuelve a consultar y manda lo que diga el SERVIDOR.
  it('r6 #8: se pierde la respuesta de la cancelación → vuelve a consultar: «Cancelada», sin «Pagas $250 en la cita»', async () => {
    vi.mocked(api.getReservation)
      .mockResolvedValueOnce({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 })
      .mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(document.body.textContent).not.toContain('en la cita')
  })
  // r7 #5 + r9 #1: la cancelación no llegó. El aviso dice lo que pasa en cada momento: mientras consulta, que está revisando;
  // al llegar la consulta, cómo quedó (nunca «estamos revisando» con la ficha ya al día).
  it('r9 #1: sin respuesta al cancelar, mientras consulta → «Estamos revisando cómo quedó tu reservación…»', async () => {
    const lectura = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockResolvedValueOnce({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 })
      .mockReturnValueOnce(lectura.promise)
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toBe('No recibimos respuesta al cancelar. Estamos revisando cómo quedó tu reservación…')
    lectura.resolve({ ...detail('PAID', 'CANCELLED'), aPagarEnLaCita: null }); await flush()
    expect(screen.getByRole('alert').textContent).toBe('No recibimos respuesta, pero tu reservación sí quedó cancelada.')
  })
  // r13 #2 (founder, 7-dic: «Nunca afirmar»): la consulta puede adelantarse a la cancelación que sigue en camino; la ficha dice cómo
  // aparece AHORA y que reintentar es seguro, nunca «no se canceló».
  it('r13 #2: sin respuesta al cancelar y la consulta dice «Confirmada» → «Por ahora… aparece Confirmada», nunca «no se canceló»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 })
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toBe(
      'No recibimos respuesta. Por ahora tu reservación aparece Confirmada. Si quieres cancelarla, vuelve a intentarlo: no se cancela dos veces.')
    expect(document.body.textContent).not.toContain('no se canceló')
    expect(screen.getByText('Confirmada')).toBeTruthy()
  })
  // El depósito sigue «pendiente» y la ficha se vuelve a consultar varias veces: el resultado de la cancelación ya se sabe con la
  // primera lectura, así que el aviso no se queda en «revisando» mientras siguen las demás.
  it('r9 #1: con el depósito pendiente (sigue consultando), la primera lectura ya dice cómo quedó', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PENDING', 'CONFIRMED'))
      .mockResolvedValue(detail('PENDING', 'CANCELLED'))
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('No recibimos respuesta, pero tu reservación sí quedó cancelada.')).toBeTruthy()
  })
  // r14 #1: sin respuesta al cancelar y la consulta también falla: no se sabe cómo quedó. La ficha no enseña el «Confirmada» ni el
  // «Pagas $250 en la cita» de antes (podrían ya no valer), no deja actuar y pide consultar de nuevo.
  it('r9 #1 + r14 #1: sin respuesta al cancelar y la consulta también falla → «no pudimos consultar», sin «Confirmada» ni saldo', async () => {
    const conCambio = { ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250, reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'p1' } }
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ ...detail('PAID', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
      'No recibimos respuesta y no pudimos consultar cómo quedó tu reservación: puede que sí se haya cancelado. Revisa tu conexión y toca «Consultar de nuevo».'])
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    expect((screen.getByRole('button', { name: 'Cambiar horario' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancelar Reservación' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['No recibimos respuesta, pero tu reservación sí quedó cancelada.'])
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
  it('r14 #1: lo mismo en inglés', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 }).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} t={createT('en')} locale="en" />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Reservation' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Cancellation' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
      'We got no answer and could not check how your reservation ended up: it may have been cancelled. Check your connection and tap "Check again".'])
    expect(screen.queryByText('Confirmed')).toBeNull()
  })
  // r10 #1: mientras revisa cómo quedó, no se puede actuar sobre una ficha que no sabemos si sigue viva (abrir «Cambiar horario»
  // detenía la consulta y el «revisando» se quedaba para siempre).
  it('r10 #1: mientras revisa, «Cambiar horario» y «Cancelar Reservación» están apagados; al saber que sigue confirmada, vuelven', async () => {
    const conCambio = { ...detail('PAID', 'CONFIRMED'), reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'p1' } }
    const lectura = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio).mockReturnValueOnce(lectura.promise)
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect((screen.getByRole('button', { name: 'Cambiar horario' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancelar Reservación' }) as HTMLButtonElement).disabled).toBe(true)
    lectura.resolve(conCambio); await flush()
    expect((screen.getByRole('button', { name: 'Cambiar horario' }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Cancelar Reservación' }) as HTMLButtonElement).disabled).toBe(false)
  })
  // r10 #2: el segundo intento sí trae respuesta (un rechazo): sólo queda su motivo, no el aviso del primero.
  it('r10 #2: sin respuesta, sigue confirmada, vuelve a cancelar y el SERVIDOR la rechaza → sólo el motivo del rechazo', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail('PAID', 'CONFIRMED'))
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('No se puede cancelar con menos de 2 horas. Contacta al negocio.'), { status: 400 }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['No se puede cancelar con menos de 2 horas. Contacta al negocio.'])
  })
  // r10 #3: «Vuelve a intentarlo» sólo si de verdad puede: con la cita completada o el plazo cerrado, sólo dice que no se canceló.
  it.each([
    ['la cita ya está completada', detail('PAID', 'COMPLETED')],
    ['cerró el plazo para cancelar', { ...detail('PAID', 'CONFIRMED'), cancellation: { ...detail().cancellation!, allowed: false } }],
  ])('r10 #3 + r13 #2: sin respuesta y %s → cómo aparece ahora, sin «vuelve a intentarlo»', async (_caso, despues) => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PAID', 'CONFIRMED')).mockResolvedValue(despues)
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toBe(
      `No recibimos respuesta. Por ahora tu reservación aparece ${despues.status === 'COMPLETED' ? 'Completada' : 'Confirmada'}.`)
  })
  // r11 #1: ya se supo que no se canceló y la clienta elige otra cosa (cambiar horario): el «Vuelve a intentarlo» ya no aplica.
  it('r11 #1: sabe que no se canceló y abre «Cambiar horario» → ya no dice «Vuelve a intentarlo»', async () => {
    const conCambio = { ...detail('PAID', 'CONFIRMED'), product: { id: 'service-a', name: 'Consulta', price: 500 },
      reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'service-a' } }
    vi.mocked(api.getReservation).mockResolvedValue(conCambio)
    vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ date: '2026-10-08', slots: [] })
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toContain('vuelve a intentarlo')
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
    expect(document.body.textContent).not.toContain('No recibimos respuesta')
  })
  // r11 #2: mientras la cancelación espera respuesta no se sale del diálogo: así no se abre «Cambiar horario» a media cancelación.
  it('r11 #2: con la cancelación en camino, «Atrás» del diálogo está apagado', async () => {
    const enCamino = deferred<{ confirmationCode: string; status: string; cancelledAt: string }>()
    vi.mocked(api.cancelReservation).mockReturnValue(enCamino.promise)
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(true)
  })
  // r12 #1: la respuesta de la cancelación se queda a medias para siempre: a los 15 s cuenta como «sin respuesta» y se revisa.
  it('r12 #1: la cancelación no termina nunca → a los 15 s «Estamos revisando…» y consulta; «Atrás» no se queda apagado', async () => {
    vi.mocked(api.cancelReservation).mockReturnValue(new Promise(() => {}))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    await advance(14_000)
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(true)
    await advance(1_000); await flush()
    expect(screen.queryByRole('button', { name: 'Atrás' })).toBeNull()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('alert').textContent).toContain('No recibimos respuesta')
  })
  // r13 #1: la clienta sale de la ficha mientras la cancelación espera: el reloj de 15 s se limpia y ya no corta la petición (que
  // sigue su camino en el SERVIDOR; su respuesta ya no cambia nada en pantalla).
  it('r13 #1: sale de la ficha mientras cancela → el reloj de 15 s ya no corta la petición', async () => {
    let senal: AbortSignal | undefined
    vi.mocked(api.cancelReservation).mockImplementation((_slug, _secret, _reason, signal) => { senal = signal; return new Promise(() => {}) })
    const { unmount } = render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    await advance(1_000)
    unmount()
    await advance(15_000)
    expect(senal?.aborted).toBe(false)
  })
  // r13 #2 (founder, 7-dic): reintenta y el SERVIDOR la rechaza porque la cancelación anterior sí entró: la ficha se vuelve a
  // consultar y dice que ya estaba cancelada, en vez de «ya no se puede cancelar en línea».
  it('r13 #2: reintenta, el SERVIDOR la rechaza y ya estaba cancelada → «Tu reservación ya estaba cancelada.» y la ficha «Cancelada»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PAID', 'CONFIRMED')).mockResolvedValueOnce(detail('PAID', 'CONFIRMED'))
      .mockResolvedValue(detail('PAID', 'CANCELLED'))
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('Esta reservación ya no se puede cancelar en línea. Contacta al negocio directamente.'), { status: 400 }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['Tu reservación ya estaba cancelada.'])
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(api.cancelReservation).toHaveBeenCalledTimes(2)
  })
  // r14 #2: el rechazo del reintento puede venir de que la cancelación anterior sí entró. Mientras se relee la ficha no se enseña el
  // motivo ni el «Confirmada» de antes, y no se puede abrir «Cambiar horario» (cortaba la relectura).
  it('r14 #2: reintenta y el SERVIDOR la rechaza → «revisando», sin motivo ni «Confirmada» y sin «Cambiar horario» hasta releer', async () => {
    const conCambio = { ...detail('PAID', 'CONFIRMED'), reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'p1' } }
    const relectura = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio).mockResolvedValueOnce(conCambio).mockReturnValueOnce(relectura.promise)
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(Object.assign(new Error('Esta reservación ya no se puede cancelar en línea. Contacta al negocio directamente.'), { status: 400 }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['Estamos revisando cómo quedó tu reservación…'])
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect((screen.getByRole('button', { name: 'Cambiar horario' }) as HTMLButtonElement).disabled).toBe(true)
    relectura.resolve(conCambio); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['Esta reservación ya no se puede cancelar en línea. Contacta al negocio directamente.'])
    expect(screen.getByText('Confirmada')).toBeTruthy()
  })
  // r15 #1: tras «Por ahora… aparece Confirmada», «Consultar de nuevo» no borra la duda: si esa consulta falla, sigue sin enseñar
  // el estado y el saldo de antes, y sin dejar actuar.
  it('r15 #1: tras «Por ahora…», «Consultar de nuevo» y esa consulta falla → «no pudimos consultar», sin «Confirmada» ni saldo', async () => {
    const conCambio = { ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250, reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'p1' } }
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio).mockResolvedValueOnce(conCambio).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toContain('Por ahora tu reservación aparece Confirmada')
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
      'No recibimos respuesta y no pudimos consultar cómo quedó tu reservación: puede que sí se haya cancelado. Revisa tu conexión y toca «Consultar de nuevo».'])
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    expect((screen.getByRole('button', { name: 'Cambiar horario' }) as HTMLButtonElement).disabled).toBe(true)
  })
  // r15 #2: un 5xx (p. ej. 502 de un intermediario) no es un rechazo del SERVIDOR: la cancelación pudo guardarse. Cuenta como «sin
  // respuesta» y se revisa cómo quedó.
  it('r15 #2: la cancelación contesta 502 → se trata como sin respuesta y se revisa cómo quedó', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250 })
      .mockResolvedValue({ ...detail('PAID', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('HTTP 502'), { status: 502 }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['No recibimos respuesta, pero tu reservación sí quedó cancelada.'])
    expect(document.body.textContent).not.toContain('HTTP 502')
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
  // D1 + D3 juntos: sin depósito en línea no hay aviso de su estado, pero el saldo de la cita se sigue enseñando.
  it('sin depósito (paga todo en el local) y $500 en la cita → «Pagas $500 en la cita», sin aviso del depósito', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail(null, 'CONFIRMED'), depositAmount: null, aPagarEnLaCita: 500 })
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toBe('Pagas $500 en la cita')
    expect(document.body.textContent).not.toContain('Aún no pudimos confirmar')
  })
  it('sin saldo (o servidor viejo que no lo manda) → no aparece', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 0 })
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).not.toContain('en la cita')
  })
})
