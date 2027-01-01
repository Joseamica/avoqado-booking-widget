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
  getAvailability: vi.fn(), rescheduleReservation: vi.fn(),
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
})

// hz:dfe25992:D37: salían apagados y la razón iba en el `title`: en un teléfono no se ve.
describe('lo que ya no puede hacer en línea se lee en la página, no en el title de un botón gris', () => {
  type Motivo = NonNullable<PublicReservationDetail['cancellation']>['reason']
  const abre = async (cancela: boolean, reason: Motivo, cambia: boolean, o: { locale?: 'es' | 'en'; phone?: string; status?: string; motivoCambio?: string } = {}) => {
    const locale = o.locale ?? 'es', r = detail('PAID', o.status)
    r.cancellation = { ...r.cancellation!, allowed: cancela, reason }
    r.reschedule = { allowed: cambia, kind: 'appointment', minHoursBeforeStart: 2, productId: 'p', ...(o.motivoCambio && { reason: o.motivoCambio }) }
    vi.mocked(api.getReservation).mockResolvedValue(r)
    const { container } = render(<ManageBooking {...props} venueInfo={{ ...venue, phone: o.phone ?? null }} locale={locale} t={createT(locale)} />); await flush()
    return container
  }
  const botones = () => (screen.getAllByRole('button') as HTMLButtonElement[])
    .filter(b => /Cambiar horario|Cancelar|Change time|Cancel/.test(b.textContent!)).map(b => b.textContent + (b.disabled ? ' (gris)' : ''))
  const YA_NO = 'Ya no se puede cambiar ni cancelar en línea. Si lo necesitas, contacta al negocio.'

  it.each([
    ['a tiempo', true, null, true, {}, ['Cambiar horario', 'Cancelar Reservación'], null],
    ['pasó el plazo', false, 'TOO_LATE', false, {}, [], YA_NO],
    ['ya empezó', false, 'ALREADY_STARTED', false, { motivoCambio: 'ALREADY_STARTED' }, [], YA_NO],
    ['ya llegó', false, 'NOT_CANCELLABLE_STATUS', false, { status: 'CHECKED_IN' }, [], YA_NO],
    ['falta el anticipo y ya pasó el plazo: pagar no lo arregla', false, 'TOO_LATE', false, { motivoCambio: 'DEPOSIT_PENDING' }, [], YA_NO],
    ['falta el anticipo y cancelar está apagado', false, 'NOT_ALLOWED', false, { motivoCambio: 'DEPOSIT_PENDING' }, [], 'Para cambiar o cancelar, contacta al negocio.'],
    ['cancelar apagado', false, 'NOT_ALLOWED', true, {}, ['Cambiar horario'], 'Para cancelar, contacta al negocio.'],
    ['cancelar apagado y ya no la puede cambiar', false, 'NOT_ALLOWED', false, {}, [], 'Para cambiar o cancelar, contacta al negocio.'],
    ['cambiar apagado', true, null, false, {}, ['Cancelar Reservación'], 'Para cambiarla, llama al negocio'],
    ['pasó el plazo, en inglés', false, 'TOO_LATE', false, { locale: 'en' }, [], 'You can no longer change or cancel online. If you need to, contact the business.'],
    ['cancelar apagado, en inglés', false, 'NOT_ALLOWED', true, { locale: 'en' }, ['Change time'], 'To cancel, contact the business.'],
    ['los dos apagados, en inglés', false, 'NOT_ALLOWED', false, { locale: 'en' }, [], 'To change or cancel, contact the business.'],
    // Recién movida o un SERVIDOR sin razón: no se sabe por qué, así que no se inventa.
    ['sin razón', false, null, false, {}, ['Cambiar horario (gris)', 'Cancelar Reservación (gris)'], null],
  ] as const)('%s', async (_caso, cancela, reason, cambia, o, quedan, frase) => {
    const c = await abre(cancela, reason, cambia, o)
    expect(botones()).toEqual(quedan)
    if (frase) expect(screen.getAllByText(frase)).toHaveLength(1)
    expect(c.textContent!.match(/contacta al negocio|llama al negocio|contact the business|call the business/g)?.length ?? 0).toBe(frase ? 1 : 0)
    expect(c.querySelector('button[title]')).toBeNull()
  })

  it('la movieron mientras cancelaba y ya no se puede: el aviso no le pide reintentar', async () => {
    await abre(true, null, true)
    const ahora = detail('PAID'); ahora.cancellation = { ...ahora.cancellation!, allowed: false, reason: 'TOO_LATE' }; ahora.reschedule = { allowed: false, minHoursBeforeStart: 2, productId: 'p' }
    vi.mocked(api.getReservation).mockResolvedValue(ahora)
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('x'), { status: 409, data: { code: 'RESERVATION_CHANGED' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: createT('es')('manage.cancelConfirm') })); await flush()
    expect(screen.getByText(YA_NO)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('Tu reserva cambió. Revisa cómo quedó.')
  })

  it('con teléfono se puede llamar desde ahí; sin nada que explicar, no sale', async () => {
    await abre(false, 'TOO_LATE', false, { phone: '+52 55 1234 5678' })
    expect(screen.getByRole('link', { name: '+52 55 1234 5678' }).getAttribute('href')).toBe('tel:+525512345678')
    cleanup(); await abre(true, null, true, { phone: '+52 55 1234 5678' })
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('estado de la reserva (hz:0ce0cab8:D2)', () => {
  it.each([['CHECKED_IN', 'Llegó'], ['NO_SHOW', 'No se presentó']])('%s se lee «%s», como en el panel y el POS', async (status, texto) => {
    vi.mocked(api.getReservation).mockResolvedValue(detail(null, status))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText(texto)).toBeTruthy()
  })
})

describe('financial source of truth and one bounded read round', () => {
  it.each([
    ['PAID', 'CANCELLED', 'Pago recibido'], ['PENDING', 'CONFIRMED', 'Aún no se confirma'],
    ['PENDING', 'PENDING', 'Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
    ['REFUNDED', 'CONFIRMED', 'Depósito reembolsado'], ['FORFEITED', 'CONFIRMED', 'El negocio se quedó con tu depósito.'],
    ['EXPIRED', 'CONFIRMED', 'El plazo del depósito expiró'], ['DISPUTED', 'CONFIRMED', 'Reclamaste este pago a tu banco.'],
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
    ['EXPIRED', 'CANCELLED', 'El plazo del depósito expiró'], ['FORFEITED', 'CANCELLED', 'El negocio se quedó con tu depósito.'],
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
    expect(screen.getByText('Te devolvimos 2 créditos a tu cuenta.')).toBeTruthy()
    expect(screen.queryByText(/queda igual/)).toBeNull()
  })

  it.each([
    ['es', 'Te devolvimos 1 crédito a tu cuenta.'],
    ['en', 'We refunded 1 credit to your account.'],
  ] as const)('hz:2790c379:D6: con uno solo lo dice en singular (%s)', async (locale, texto) => {
    await yaCancelada({ creditsUsed: 1, creditsRefundable: 1 }, locale)
    expect(screen.getByText(texto)).toBeTruthy()
  })
})

// hz:0e9fdf20:D4: lo que pagó al reservar en línea también lo puede perder; se lo dice la misma frase que leyó antes de pagar, ya sin
// cifra: el negocio pudo devolverle una parte desde su propio Stripe y ya no tiene los $300.
describe('D4 · qué puede perder de lo que ya pagó en línea', () => {
  const pagado = (cambios: Partial<PublicReservationDetail> = {}) => ({ ...detail('PAID'), depositAmount: 300, depositForfeitHours: 2, ...cambios })
  const abrir = async (reserva: PublicReservationDetail) => {
    vi.mocked(api.getReservation).mockResolvedValue(reserva)
    render(<ManageBooking {...props} />); await flush()
  }

  it.each([
    ['una cita', { status: 'CONFIRMED' }],
    ['una cita por confirmar', { status: 'PENDING' }],
    ['una clase', { status: 'CONFIRMED', className: 'Lagree', reschedule: { allowed: true, kind: 'class' as const, minHoursBeforeStart: 2, productId: 'p' } }],
  ])('%s ya pagada: la frase sin cifra, también con el cuadro de cancelar abierto', async (_caso, cambios) => {
    vi.mocked(api.getReservation).mockResolvedValue(pagado(cambios))
    for (const [locale, frase] of [
      ['es', 'Si cancelas con menos de 2 h o no asistes, el negocio puede quedarse con tu pago.'],
      ['en', 'If you cancel less than 2 h before or don’t show up, the business may keep your payment.'],
    ] as const) {
      const t = createT(locale)
      render(<ManageBooking {...props} locale={locale} t={t} />); await flush()
      const sinCifra = () => { expect(screen.getByText(frase)).toBeTruthy(); expect(document.body.textContent).not.toContain('$') }
      sinCifra()
      fireEvent.click(screen.getByRole('button', { name: t('manage.cancelButton') })); await flush()
      expect(screen.getByRole('button', { name: t('manage.cancelConfirm') })).toBeTruthy()
      sinCifra()
      cleanup()
    }
  })

  it.each([
    ['cancelada', { status: 'CANCELLED' }],
    ['no asistió', { status: 'NO_SHOW' }],
    ['ya llegó', { status: 'CHECKED_IN' }],
    ['terminada', { status: 'COMPLETED' }],
    ['en devolución', { refundStatus: 'PENDING' }],
    ['devolución rechazada', { refundStatus: 'FAILED' }],
    ['retenido', { depositStatus: 'FORFEITED' }],
    ['sin pagar todavía', { depositStatus: 'PENDING', status: 'PENDING' }],
    ['un SERVIDOR sin D4 no manda `depositForfeitHours`', { depositForfeitHours: undefined }],
  ])('sin la frase: %s', async (_caso, cambios) => {
    await abrir(pagado(cambios))
    expect(screen.getByText('OWN-A')).toBeTruthy()
    expect(document.body.textContent).not.toContain('puede quedarse')
  })

  it('mientras cancela y no sabemos cómo quedó: sin la frase', async () => {
    vi.mocked(api.cancelReservation).mockReturnValue(new Promise(() => {}))
    await abrir(pagado())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(document.body.textContent).not.toContain('puede quedarse')
  })
})

// hz:0e9fdf20:D4: pagó, ya no va a ir y el negocio no ha dicho qué hace con el dinero: «Pago recibido» no le contestaba nada.
// Ni sin decidir ni ya decidido dice cuánto: el negocio pudo devolver una parte desde su propio Stripe y la cifra sería falsa.
describe('D4 · el negocio todavía no decide qué pasa con su dinero', () => {
  // Con el anticipo que pidió el personal: `ManageBooking.anticipo.test.tsx`, «sin decidir».
  it.each(['CANCELLED', 'NO_SHOW'])('%s: lo dice, sin «Pago recibido»', async status => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', status), depositAmount: 300, depositPendingDecision: true, depositForfeitHours: 2 })
    for (const [locale, texto] of [
      ['es', 'El negocio todavía no decide qué pasa con tu depósito.'], ['en', 'The business hasn’t decided yet what happens with your deposit.'],
    ] as const) {
      render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
      expect(screen.getByRole('status').textContent).toBe(texto)
      expect(document.body.textContent).not.toMatch(/Pago recibido|Payment received|puede quedarse|may keep|\$/)
      cleanup()
    }
  })
  it.each([['ya decidido', false], ['un SERVIDOR sin D4', undefined]])('%s: como hoy', async (_caso, depositPendingDecision) => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', 'CANCELLED'), depositPendingDecision })
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toBe('Pago recibido')
  })
  it.each([['es', 'El negocio se quedó con tu depósito.'], ['en', 'The business kept your deposit.']] as const)('ya decidió quedárselo (%s)', async (locale, texto) => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('FORFEITED', 'CANCELLED'), depositAmount: 300, depositPendingDecision: false })
    render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
    expect(screen.getByRole('status').textContent).toBe(texto)
    expect(document.body.textContent).not.toContain('$')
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
  // hz:0e9fdf20:D4: a una clase se llega, no se «paga en la cita».
  it('una clase a la que ya le devolvieron el pago: «Depósito reembolsado» y «Pagas $300 al llegar a tu clase»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('REFUNDED', 'CONFIRMED'), className: 'Lagree', aPagarEnLaCita: 300 })
    for (const [locale, textos] of [['es', 'Depósito reembolsadoPagas $300 al llegar a tu clase'], ['en', 'Deposit refundedYou pay MX$300 when you arrive for your class']] as const) {
      render(<ManageBooking {...props} locale={locale} t={createT(locale)} />); await flush()
      expect(screen.getByRole('status').textContent).toBe(textos)
      cleanup()
    }
  })
  it('una clase pagada completa: nada por pagar', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail('PAID', 'CONFIRMED'), className: 'Lagree', aPagarEnLaCita: null })
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByRole('status').textContent).toBe('Pago recibido')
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
  // hz:cf6cbc51:D1 (founder, 7-dic: «como Stripe»): sin respuesta al cancelar, la página REPITE la misma cancelación (el SERVIDOR
  // contesta «Cancelada» aunque ya lo estuviera) en vez de leer la ficha para adivinar. Así la respuesta siempre es del SERVIDOR.
  const conCambio = () => ({ ...detail('PAID', 'CONFIRMED'), aPagarEnLaCita: 250, reschedule: { allowed: true, kind: 'appointment' as const, minHoursBeforeStart: 2, productId: 'p1' } })
  const cancelada = { confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-12-07T07:00:00Z' }
  async function confirmarCancelacion() {
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
  }
  it('se pierde la respuesta → repite sola la misma cancelación → «Cancelada», sin «Pagas $250 en la cita»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(cancelada)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(screen.queryAllByRole('alert')).toEqual([])
    expect(document.body.textContent).not.toContain('en la cita')
  })
  it('mientras repite: «No recibimos respuesta. Reintentando la cancelación…», sin «Confirmada», saldo ni botones', async () => {
    const enCamino = deferred<typeof cancelada>()
    vi.mocked(api.getReservation).mockResolvedValue(conCambio())
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(enCamino.promise)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    expect(document.body.textContent).toContain('No recibimos respuesta. Reintentando la cancelación…')
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    for (const nombre of ['Cambiar horario', 'Cancelar Reservación', 'Consultar de nuevo']) expect(screen.queryByRole('button', { name: nombre })).toBeNull()
  })
  // r17 #1: desde el PRIMER intento la cancelación pudo haber entrado: mientras espera, ni «Confirmada» ni saldo.
  it('r17 #1: primer intento en camino → sin «Confirmada» ni «Pagas … en la cita»', async () => {
    const enCamino = deferred<typeof cancelada>()
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockReturnValueOnce(enCamino.promise)
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Confirmada')).toBeTruthy()
    await confirmarCancelacion()
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    enCamino.resolve(cancelada); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
  // r16 #1: «Reintentar» no vuelve a enseñar la ficha de antes mientras espera: la primera pudo haber cancelado ya.
  it('r16 #1: «Reintentar» mientras espera → «Reintentando…», sin «Confirmada», saldo ni «Cambiar horario»', async () => {
    const enCamino = deferred<typeof cancelada>()
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(enCamino.promise)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush(); await advance(3_000); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(4)
    expect(document.body.textContent).toContain('No recibimos respuesta. Reintentando la cancelación…')
    expect(document.body.textContent).not.toContain('No pudimos confirmar')
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    for (const nombre of ['Cambiar horario', 'Cancelar Reservación', 'Consultar de nuevo']) expect(screen.queryByRole('button', { name: nombre })).toBeNull()
    expect((screen.getByRole('button', { name: 'Reintentar' }) as HTMLButtonElement).disabled).toBe(true)
    enCamino.resolve(cancelada); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
  // r16 #2: tras una respuesta perdida, un 429 (límite de peticiones) o un «fuera de plazo» de la repetición no prueba que la primera
  // no entró: se sigue repitiendo, y si la primera ya entró el SERVIDOR contesta «Cancelada».
  it.each([
    ['429', Object.assign(new Error('Demasiadas solicitudes'), { status: 429 })],
    ['fuera de plazo (la primera seguía entrando)', Object.assign(new Error('No se puede cancelar con menos de 2 horas de anticipación. Contacta al negocio directamente.'), { status: 400 })],
  ])('r16 #2: sin respuesta y la repetición contesta %s → sigue repitiendo; la siguiente «Cancelada»', async (_caso, rechazo) => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(rechazo).mockResolvedValue(cancelada)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush(); await advance(3_000); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(3)
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(screen.queryAllByRole('alert')).toEqual([])
  })
  // r16 #3: lo que contestó la cancelación manda sobre la ficha de antes aunque la consulta siguiente falle: nunca «Te devolvimos 1
  // crédito» si el SERVIDOR dice que devolvió 0.
  it('r16 #3: la vista previa decía 1 crédito, la cancelación devolvió 0 y la consulta falla → sin «Te devolvimos»', async () => {
    const conPaquete = { ...conCambio(), cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 1, creditsRefundable: 1, refundPercent: 100, policyLabel: '' } }
    vi.mocked(api.getReservation).mockResolvedValueOnce(conPaquete).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ ...cancelada, depositStatus: 'REFUNDED', creditsRefunded: 0 } as never)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Te devolvimos')
    expect(document.body.textContent).not.toContain('Pago recibido')
  })
  it('r16 #3: la cancelación sí devolvió 2 créditos y la consulta falla → «Te devolvimos 2 créditos»', async () => {
    const conPaquete = { ...conCambio(), cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 2, creditsRefundable: 2, refundPercent: 100, policyLabel: '' } }
    vi.mocked(api.getReservation).mockResolvedValueOnce(conPaquete).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockResolvedValue({ ...cancelada, depositStatus: 'PAID', creditsRefunded: 2 } as never)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    expect(screen.getByText('Te devolvimos 2 créditos a tu cuenta.')).toBeTruthy()
  })
  // hz:ea4f509b:D2 (dirección A): cancelada con la devolución pedida: «en proceso» aunque la consulta siguiente falle; nunca «Pago recibido».
  it('🔴 la cancelación deja la devolución en proceso y la consulta falla → «Devolución del depósito en proceso», sin «Pago recibido»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockResolvedValue({ ...cancelada, depositStatus: 'PAID', refundStatus: 'PENDING', creditsRefunded: 0 } as never)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Devolución del depósito en proceso')
    expect(document.body.textContent).not.toContain('Pago recibido')
  })
  it('la red sigue caída → tras 3 intentos «No pudimos confirmar tu cancelación…», sin estado ni saldo; «Reintentar» la termina', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush(); await advance(3_000); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(3)
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
      'No pudimos confirmar tu cancelación. Revisa tu conexión y toca «Reintentar»: no se cancela dos veces.'])
    expect(screen.queryByText('Confirmada')).toBeNull()
    expect(document.body.textContent).not.toContain('en la cita')
    for (const nombre of ['Cambiar horario', 'Cancelar Reservación', 'Consultar de nuevo']) expect(screen.queryByRole('button', { name: nombre })).toBeNull()
    await advance(60_000)
    expect(api.cancelReservation).toHaveBeenCalledTimes(3)
    vi.mocked(api.cancelReservation).mockResolvedValue(cancelada)
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' })); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(4)
    expect(screen.getByText('Cancelada')).toBeTruthy()
    expect(screen.queryAllByRole('alert')).toEqual([])
  })
  it('lo mismo en inglés', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(conCambio())
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    render(<ManageBooking {...props} t={createT('en')} locale="en" />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Reservation' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Cancellation' })); await flush()
    expect(document.body.textContent).toContain('We got no answer. Retrying the cancellation…')
    await advance(1_500); await flush(); await advance(3_000); await flush()
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual([
      'We could not confirm your cancellation. Check your connection and tap "Retry": it won\'t be cancelled twice.'])
    expect(screen.queryByText('Confirmed')).toBeNull()
  })
  // Un 5xx (p. ej. un 502 de un intermediario) no es un rechazo: la cancelación pudo guardarse. Se repite como sin respuesta.
  it('la cancelación contesta 502 → la repite y queda «Cancelada», sin «HTTP 502»', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(conCambio()).mockResolvedValue({ ...detail('REFUNDED', 'CANCELLED'), aPagarEnLaCita: null })
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(Object.assign(new Error('HTTP 502'), { status: 502 })).mockResolvedValue(cancelada)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(2)
    expect(document.body.textContent).not.toContain('HTTP 502')
    expect(screen.getByText('Cancelada')).toBeTruthy()
  })
  // Un rechazo de verdad (4xx) ya no puede venir de una cancelación anterior que sí entró: el SERVIDOR contesta «Cancelada» si lo
  // estaba. Se enseña su motivo y no se repite.
  it('sin respuesta y el SERVIDOR la sigue rechazando hasta el último intento (fuera de plazo) → su motivo, sin repetir más', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(conCambio())
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValue(Object.assign(new Error('No se puede cancelar con menos de 2 horas. Contacta al negocio.'), { status: 400 }))
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_500); await flush(); await advance(3_000); await flush(); await advance(60_000)
    expect(api.cancelReservation).toHaveBeenCalledTimes(3)
    expect(screen.getAllByRole('alert').map(a => a.textContent)).toEqual(['No se puede cancelar con menos de 2 horas. Contacta al negocio.'])
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })
  // r11 #2: mientras la cancelación espera respuesta no se sale del diálogo: así no se abre «Cambiar horario» a media cancelación.
  it('r11 #2: con la cancelación en camino, «Atrás» del diálogo está apagado', async () => {
    const enCamino = deferred<typeof cancelada>()
    vi.mocked(api.cancelReservation).mockReturnValue(enCamino.promise)
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(true)
  })
  // r12 #1: una respuesta que se queda a medias para siempre cuenta como «sin respuesta» a los 10 s y se repite; nunca gira para siempre.
  it('r12 #1: la cancelación no termina nunca → a los 10 s la repite; al tercer intento «No pudimos confirmar…»', async () => {
    vi.mocked(api.cancelReservation).mockReturnValue(new Promise(() => {}))
    render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(9_999)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
    await advance(1); await flush(); await advance(1_500); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(2)
    await advance(10_000); await flush(); await advance(3_000); await flush(); await advance(10_000); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('alert').textContent).toContain('No pudimos confirmar tu cancelación')
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })
  // r13 #1: la clienta sale de la ficha mientras cancela: el reloj se limpia, no corta la petición y no se manda otra cancelación.
  it('r13 #1: sale de la ficha mientras cancela → el reloj ya no corta la petición ni se repite', async () => {
    let senal: AbortSignal | undefined
    vi.mocked(api.cancelReservation).mockImplementation((_slug, _secret, _reason, _codigo, signal) => { senal = signal; return new Promise(() => {}) })
    const { unmount } = render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    await advance(1_000)
    unmount()
    await advance(40_000)
    expect(senal?.aborted).toBe(false)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
  })
  it('sale de la ficha durante la pausa entre intentos → no manda otra cancelación', async () => {
    vi.mocked(api.cancelReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    const { unmount } = render(<ManageBooking {...props} />); await flush()
    await confirmarCancelacion()
    unmount()
    await advance(40_000)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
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

// hz:ea4f509b:D2: la liga de una reserva cambiada de clase abre la vigente (el servidor la devuelve con changedFrom) y lo dice.
// hz:ea4f509b:D2 (r13): cambiar de clase sin respuesta (o plazo vencido, 5xx, 429). UN envío; la página sale de «Aplicando cambio…»,
// relee la reserva sin enseñar la de antes mientras llega (esta liga abre la vigente: la nueva si el cambio sí quedó) y dice que no se
// supo. No deduce nada ni lo reenvía sola.
describe('cambiar de clase sin respuesta', () => {
  it('🔴 sin respuesta → un envío, sale del cambio, relee sin lo de antes y dice «No supimos si el cambio quedó; puede tardar unos segundos en verse. Revisa tu reserva antes de repetirlo.»', async () => {
    const clase = { ...detail(null, 'CONFIRMED'), product: { id: 'p-yoga', name: 'Yoga', price: null }, classSessionId: 'cs-actual',
      reschedule: { allowed: true, kind: 'class', minHoursBeforeStart: 2, productId: 'p-yoga' } } as unknown as PublicReservationDetail
    vi.mocked(api.getReservation).mockResolvedValue(clase)
    vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [
      { startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z', available: true, classSessionId: 'cs-otra', capacity: 10, remaining: 5 },
    ] } as any)
    vi.mocked(api.rescheduleReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.setSystemTime(new Date('2026-10-06T18:00:00Z'))
    const conYoga = { ...venue, products: [{ id: 'p-yoga', name: 'Yoga', type: 'CLASS', duration: 60, layoutConfig: null } as any] }
    render(<ManageBooking {...props} venueInfo={conYoga} />); await flush()

    let releer!: (r: PublicReservationDetail) => void
    vi.mocked(api.getReservation).mockImplementation(() => new Promise(res => { releer = res }))
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /12:00/ })); await flush()
    for (let i = 0; i < 20; i++) { await advance(100); await flush() }

    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Aplicando cambio…')).toBeNull()
    // Mientras llega la lectura nueva, nada de la reserva de antes.
    expect(screen.queryByText('OWN-A')).toBeNull()

    await act(async () => releer(clase)); await flush()
    expect(screen.getByText('No supimos si el cambio quedó; puede tardar unos segundos en verse. Revisa tu reserva antes de repetirlo.')).toBeTruthy()
    expect(screen.getByText('OWN-A')).toBeTruthy()
  })
})

// hz:dfe25992:D31: el SERVIDOR ya contestó que sí, con la hora nueva, y la página tiraba esa respuesta: la ficha seguía con la hora de
// antes hasta volver a consultar (3 s con internet lento; para siempre si esa consulta fallaba) y nunca decía que el cambio quedó.
describe('tras confirmar el cambio: la hora nueva y «Listo» sin esperar la consulta', () => {
  const scroll = vi.fn()
  beforeEach(() => { vi.setSystemTime(new Date('2026-10-06T18:00:00Z')); Element.prototype.scrollIntoView = scroll })
  afterEach(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView })

  const cita = { ...detail(null), product: { id: 'p-corte', name: 'Corte', price: 250 },
    reschedule: { allowed: true, kind: 'appointment', minHoursBeforeStart: 2, productId: 'p-corte' } } as PublicReservationDetail
  const clase = { ...detail(null), product: { id: 'p-yoga', name: 'Yoga', price: null }, classSessionId: 'cs-actual',
    reschedule: { allowed: true, kind: 'class', minHoursBeforeStart: 2, productId: 'p-yoga' } } as unknown as PublicReservationDetail
  const viernes = { startsAt: '2026-10-09T22:00:00Z', endsAt: '2026-10-09T23:00:00Z' }
  // El texto completo: en Chrome la hora ya termina en punto, y con otro al final se leía «p.m..».
  const LISTO = 'Listo: tu reserva quedó para el vie 9 de oct a las 04:00 p.m.'
  const sinLlegar = () => new Promise<PublicReservationDetail>(() => {})

  /** Abre la liga, elige el día 9 a `hora` y confirma. `consulta`: lo que pasa con la lectura de después; `contesta`: cómo la dejó el SERVIDOR. */
  async function cambiar(reserva: PublicReservationDetail, consulta: () => Promise<PublicReservationDetail>,
    { locale = 'es' as 'es' | 'en', hora = viernes, contesta = {}, timezone = venue.timezone, confirma = undefined as undefined | (() => ReturnType<typeof api.rescheduleAppointment>) } = {}) {
    const [cambiarHorario, confirmar] = locale === 'es' ? ['Cambiar horario', 'Confirmar cambio'] : ['Change time', 'Confirm change']
    vi.mocked(api.getReservation).mockResolvedValueOnce(reserva).mockImplementation(consulta)
    vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-09', slots: [{ ...hora, available: true, classSessionId: 'cs-otra', capacity: 10, remaining: 5 }] } as any)
    vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ date: '2026-10-09', slots: [{ ...hora, available: true }] })
    vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'own-hold', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
    vi.mocked(api.rescheduleAppointment).mockImplementation(confirma ?? (async () => ({ ...hora, confirmationCode: 'OWN-A', status: 'CONFIRMED', ...contesta })))
    vi.mocked(api.rescheduleReservation).mockResolvedValue({ ...hora, confirmationCode: 'NEW-C', status: 'CONFIRMED', partySize: 1, spotIds: [], ...contesta })
    const view = render(<ManageBooking {...props} locale={locale} t={createT(locale)} timezone={timezone} venueInfo={{ ...venue, timezone }} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: cambiarHorario })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '9' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /^\d\d:\d\d$/ })); await flush()
    if (reserva.reschedule!.kind === 'appointment') { fireEvent.click(screen.getByRole('button', { name: confirmar })); await flush() }
    return view
  }
  /** La ficha dice el horario nuevo y ya no el de antes (jueves 8, 10 a.m.). */
  function ensenaElNuevo(folio: string) {
    expect(screen.getByText('Viernes, 9 de octubre de 2026')).toBeTruthy()
    expect(screen.getByText('04:00 p.m. - 05:00 p.m.')).toBeTruthy()
    expect(screen.getByText(folio)).toBeTruthy()
    expect(screen.getByText('Confirmada')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/8 de oct|10:00/)
  }

  it('cita, con la consulta sin llegar: la hora nueva y el aviso, nunca la hora de antes', async () => {
    await cambiar(cita, sinLlegar)
    ensenaElNuevo('OWN-A')
    expect(screen.getByRole('status').textContent).toBe(LISTO)
    expect(api.getReservation).toHaveBeenCalledTimes(2)
  })

  it('la consulta falla: la hora nueva y el aviso siguen', async () => {
    await cambiar(cita, () => Promise.reject(new TypeError('Failed to fetch')))
    expect(screen.getByRole('alert').textContent).toBe('No pudimos consultar la reserva')
    ensenaElNuevo('OWN-A')
    expect(screen.getByRole('status').textContent).toBe(LISTO)
  })

  it('dice la hora que contestó el SERVIDOR, no la que tocó', async () => {
    await cambiar(cita, sinLlegar, { contesta: { startsAt: '2026-10-09T23:30:00Z', endsAt: '2026-10-10T00:30:00Z' } })
    expect(screen.getByText('05:30 p.m. - 06:30 p.m.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Listo: tu reserva quedó para el vie 9 de oct a las 05:30 p.m.')
  })

  const avisos = () => screen.queryAllByRole('status').map(s => s.textContent)
  const SE_CAMBIO = 'Tu reserva se cambió a la clase del vie 9 de oct a las 04:00 p.m.'
  // La ficha de una clase cambiada trae `changedFrom` y su propio aviso («se cambió a la clase del…»): nunca los dos.
  it.each([['primer cambio', clase], ['segundo cambio (la ficha ya decía «se cambió…»)', { ...clase, changedFrom: { confirmationCode: 'OLD-A' } }]])(
    'clase, %s: «Listo» al momento, y sigue siendo el único aviso al llegar la consulta', async (_, reserva) => {
      const consulta = deferred<PublicReservationDetail>()
      await cambiar({ ...reserva, status: 'PENDING' }, () => consulta.promise)
      ensenaElNuevo('NEW-C')
      expect(avisos()).toEqual([LISTO])
      consulta.resolve({ ...clase, ...viernes, confirmationCode: 'NEW-C', changedFrom: { confirmationCode: 'OWN-A' } }); await flush()
      ensenaElNuevo('NEW-C')
      expect(avisos()).toEqual([LISTO])
      fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
      expect(avisos()).toEqual([SE_CAMBIO])
    })

  // Auditoría r1 #1 y #2: el plazo, la devolución y la clase que se excluye eran los de la hora de antes.
  it.each([['cita', cita], ['clase', clase]])('%s: no deja cancelar ni cambiar con las condiciones de la hora de antes; al llegar la consulta, con las de ahora', async (_, reserva) => {
    const consulta = deferred<PublicReservationDetail>()
    const botones = () => ['Cambiar horario', 'Cancelar Reservación'].map(name => screen.getByRole('button', { name }) as HTMLButtonElement)
    await cambiar({ ...reserva, cancellation: { ...reserva.cancellation!, creditsUsed: 1, creditsRefundable: 1 } }, () => consulta.promise)
    expect(botones().map(b => [b.disabled, b.title])).toEqual([[true, ''], [true, '']])
    consulta.resolve({ ...reserva, ...viernes, cancellation: { ...reserva.cancellation!, creditsUsed: 1, creditsRefundable: 0 } }); await flush()
    expect(botones().map(b => b.disabled)).toEqual([false, false])
    fireEvent.click(botones()[1])
    expect(document.body.textContent).not.toContain('te devolvemos 1 de 1')
  })

  // Auditoría r1 #4: «Listo» es de la hora que eligió ella, no de la que puso RECEPCIÓN después.
  it.each<[string, PublicReservationDetail, string[]]>([
    ['cita', cita, []],
    ['clase', { ...clase, changedFrom: { confirmationCode: 'OWN-A' } }, ['Tu reserva se cambió a la clase del vie 9 de oct a las 05:00 p.m.']],
  ])('%s: si el negocio la mueve después, al consultar de nuevo ya no dice «Listo»', async (_, reserva, quedan) => {
    await cambiar(reserva, () => Promise.resolve({ ...reserva, ...viernes }))
    expect(avisos()).toEqual([LISTO])
    vi.mocked(api.getReservation).mockResolvedValue({ ...reserva, startsAt: '2026-10-09T23:00:00Z', endsAt: '2026-10-10T00:00:00Z' })
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getByText('05:00 p.m. - 06:00 p.m.')).toBeTruthy()
    expect(avisos()).toEqual(quedan)
  })

  it('la lleva al aviso, una sola vez: el cuadro se cierra con ella hasta abajo', async () => {
    const consulta = deferred<PublicReservationDetail>()
    await cambiar(cita, () => consulta.promise)
    expect(scroll.mock.contexts).toEqual([screen.getByRole('status')])
    expect(scroll.mock.calls).toEqual([[{ block: 'center', behavior: 'instant' }]])
    // Con el foco también lo lee un lector de pantalla.
    expect(document.activeElement).toBe(screen.getByRole('status'))
    consulta.resolve({ ...cita, ...viernes }); await flush()
    expect(screen.getByRole('status').textContent).toBe(LISTO)
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  const vencido = { ...cita, cancellation: { ...cita.cancellation!, creditsUsed: 1, creditsLostToExpiry: 1 } }
  const boton = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  it.each<[string, PublicReservationDetail, (view: { rerender: (ui: any) => void }) => void]>([
    ['abre «Cambiar horario» otra vez', cita, () => boton('Cambiar horario')],
    ['lo abre desde el cuadro de cancelar', vencido, () => { boton('Cancelar Reservación'); boton('Cambiar horario') }],
    ['cancela', cita, () => { boton('Cancelar Reservación'); boton('Confirmar Cancelación') }],
    ['la página abre otra reserva', cita, view => view.rerender(<ManageBooking {...props} cancelSecret="local-b" />)],
  ])('el aviso se va si %s', async (_caso, reserva, hace) => {
    vi.mocked(api.cancelReservation).mockReturnValue(new Promise(() => {}))
    const view = await cambiar(reserva, () => Promise.resolve({ ...reserva, ...viernes }))
    expect(screen.getByText(LISTO)).toBeTruthy()
    hace(view); await flush()
    expect(screen.queryByText(LISTO)).toBeNull()
  })

  const NO_SUPIMOS = 'No supimos si el cambio quedó; puede tardar unos segundos en verse. Revisa tu reserva antes de repetirlo.'
  // Como la clase (hz:ea4f509b:D2): la cita decía «Ese horario ya no está disponible» con la hora de antes, y el cambio sí había quedado.
  // La consulta puede adelantarse al SERVIDOR (Codex r2 #1): enseña la de antes con el aviso, sin soltarle la hora que está confirmando.
  it.each([
    ['se pierde la respuesta', new TypeError('Failed to fetch')],
    ['el SERVIDOR falla', Object.assign(new Error('x'), { status: 503, data: { message: 'Error interno' } })],
  ])('cita: si %s al confirmar, no dice que la hora se fue ni «Listo»: enseña la reserva como está y, al consultar de nuevo, que sí quedó', async (_, error) => {
    let quedo = cita
    await cambiar(cita, async () => quedo, { confirma: () => Promise.reject(error) })
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('alert').textContent).toBe(NO_SUPIMOS)
    expect(screen.getByText('10:00 a.m. - 11:00 a.m.')).toBeTruthy()
    expect(avisos()).toEqual([])
    expect(api.rescheduleAppointment).toHaveBeenCalledTimes(1)
    expect(api.cancelHold).not.toHaveBeenCalled()
    quedo = { ...cita, ...viernes }
    boton('Consultar de nuevo'); await flush()
    ensenaElNuevo('OWN-A')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(avisos()).toEqual([LISTO])
  })

  it('cita: se pierde la respuesta pero el cambio sí quedó: la que relee ya trae la hora que pidió, y se lo dice', async () => {
    await cambiar(cita, async () => ({ ...cita, ...viernes }), { confirma: () => Promise.reject(new TypeError('Failed to fetch')) })
    ensenaElNuevo('OWN-A')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(avisos()).toEqual([LISTO])
  })

  // Visto en una tableta acostada: con la pantalla bajita, la ficha se releía sin que la página volviera arriba y el aviso quedaba sin verse.
  it.each<[string, () => Promise<PublicReservationDetail>]>([
    ['al llegar la consulta', async () => cita],
    ['aunque la consulta también falle', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('cita: si se pierde la respuesta, la lleva a ese aviso %s', async (_, consulta) => {
    await cambiar(cita, consulta, { confirma: () => Promise.reject(new TypeError('Failed to fetch')) })
    const aviso = screen.getByText(NO_SUPIMOS)
    expect(scroll.mock.contexts).toEqual([aviso])
    expect(document.activeElement).toBe(aviso)
  })

  const sueltos = () => vi.mocked(api.cancelHold).mock.calls.map(c => c[1])
  // Codex r2 #2 y #3: desde que se manda la confirmación, la hora apartada es del SERVIDOR.
  it('cita: si el apartado vence mientras se confirma, ni dice que se agotó el tiempo ni suelta la hora: espera la respuesta', async () => {
    const respuesta = deferred<Awaited<ReturnType<typeof api.rescheduleAppointment>>>()
    await cambiar(cita, sinLlegar, { confirma: () => respuesta.promise })
    await advance(11 * 60_000)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Aplicando cambio…')).toBeTruthy()
    respuesta.resolve({ ...viernes, confirmationCode: 'OWN-A', status: 'CONFIRMED' }); await flush()
    ensenaElNuevo('OWN-A')
    expect(avisos()).toEqual([LISTO])
    expect(api.cancelHold).not.toHaveBeenCalled()
  })

  it.each<[string, () => unknown]>([
    ['al vencer', async () => {
      await advance(9 * 60_000)
      expect(sueltos()).not.toContain('otro-hold')
      await advance(2 * 60_000)
      expect(screen.getByRole('alert').textContent).toBe('Se agotó el tiempo para confirmar. Elige el horario de nuevo.')
    }],
    ['si elige otro horario', () => boton('Elegir otro horario')],
    ['si cierra el cambio', () => boton('Atrás')],
  ])('cita: si el SERVIDOR dice que no, lo dice y suelta la hora; la siguiente que aparta es suya y se suelta %s', async (_, sale) => {
    const no = 'Tu reserva temporal ya no es válida. Selecciona el horario de nuevo.'
    await cambiar(cita, sinLlegar, { confirma: () => Promise.reject(Object.assign(new Error('x'), { status: 409, data: { message: no } })) })
    expect(screen.getByRole('alert').textContent).toBe(no)
    expect(sueltos()).toContain('own-hold')
    vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'otro-hold', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
    fireEvent.click(screen.getByRole('button', { name: /16:00/ })); await flush() // hz:dfe25992:D21: tras el «no», ya están las horas de ese día, leídas otra vez
    expect(screen.getByText(/^Horario reservado por/)).toBeTruthy()
    expect(sueltos()).not.toContain('otro-hold')
    await sale(); await flush()
    expect(sueltos()).toContain('otro-hold')
  })

  // Codex r1 #2 con los ids que manda el SERVIDOR: la clase que se quita de la lista es en la que quedó, no la de antes.
  it('clase: el segundo cambio ya no ofrece la clase en la que quedó y vuelve a ofrecer la de antes', async () => {
    await cambiar(clase, async () => ({ ...clase, ...viernes, confirmationCode: 'NEW-C', classSessionId: 'cs-otra' }) as PublicReservationDetail)
    const turno = { available: true, capacity: 10, remaining: 5 }
    vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-09', slots: [
      { ...turno, startsAt: '2026-10-09T18:00:00Z', endsAt: '2026-10-09T19:00:00Z', classSessionId: 'cs-actual' }, { ...turno, ...viernes, classSessionId: 'cs-otra' },
    ] } as any)
    boton('Cambiar horario'); await flush()
    fireEvent.click(screen.getByRole('button', { name: '9' })); await flush()
    expect(screen.getAllByRole('button', { name: /^\d\d:\d\d$/ }).map(b => b.textContent)).toEqual(['12:00'])
  })

  // Codex r5 #2: también si la hora coincide, con «No se presentó» o ya atendida «Listo» se contradice con la ficha.
  it.each([['Cancelada', 'CANCELLED'], ['No se presentó', 'NO_SHOW'], ['Llegó', 'CHECKED_IN'], ['Completada', 'COMPLETED']])('la consulta la trae como «%s»: ya no dice «Listo»', async (letrero, status) => {
    await cambiar(cita, () => Promise.resolve({ ...cita, ...viernes, status }))
    expect(screen.getByText(letrero)).toBeTruthy()
    expect(screen.queryByText(/Listo/)).toBeNull()
  })

  // Codex r6: la confirmación repetida de una clase contesta cómo está hoy, y pudo haber llegado ya. Ni un instante de «Listo».
  it.each([['Llegó', 'CHECKED_IN'], ['Completada', 'COMPLETED']])('clase: el SERVIDOR contesta que está «%s» → sin «Listo», aunque la consulta no llegue', async (letrero, status) => {
    await cambiar(clase, sinLlegar, { contesta: { status } })
    expect(screen.getByText(letrero)).toBeTruthy()
    expect(screen.queryByText(/Listo/)).toBeNull()
  })

  it('en inglés', async () => {
    await cambiar(cita, sinLlegar, { locale: 'en' })
    expect(screen.getByRole('status').textContent).toBe('Done: your reservation is now on Fri, Oct 9 at 04:00 PM.')
  })

  it('con el teléfono en otra zona, el día y la hora son los del negocio', async () => {
    // 11:30 p.m. del viernes en Tijuana; en el teléfono (CDMX) ya son las 12:30 a.m. del sábado.
    await cambiar(cita, sinLlegar, { timezone: 'America/Tijuana', hora: { startsAt: '2026-10-10T06:30:00Z', endsAt: '2026-10-10T07:30:00Z' } })
    expect(screen.getByRole('status').textContent).toBe('Listo: tu reserva quedó para el vie 9 de oct a las 11:30 p.m.')
  })
})

describe('liga de una reserva cambiada de clase', () => {
  it('enseña la reserva vigente con el aviso de a qué clase pasó, y se puede gestionar', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({
      ...detail(null, 'CONFIRMED'),
      startsAt: '2026-10-08T22:00:00Z',
      changedFrom: { confirmationCode: 'OLD-A' },
    } as PublicReservationDetail)
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Tu reserva se cambió a la clase del jue 8 de oct a las 04:00 p.m.')).toBeTruthy()
    expect(screen.queryByText(/Te devolvimos/)).toBeNull()
  })

  // hz:ea4f509b:D2 (dirección del founder, 7-dic): cancelar manda el código de la reserva que la clienta VE.
  it('cancelar manda el código de la reserva que se enseña', async () => {
    vi.mocked(api.cancelReservation).mockResolvedValue({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-06T12:00:00Z' })
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(api.cancelReservation).toHaveBeenCalledWith('studio-a', 'local-a', undefined, 'OWN-A', expect.any(AbortSignal))
  })

  // hz:6ecaa6e1:D2 (Codex r5 #1): el diálogo prometía devolver la clase; si al confirmar ya no (empezó la clase, pasó el plazo), el
  // SERVIDOR no cancela: la página lo dice y relee para enseñar lo de hoy.
  it('manda lo que prometió devolver y, si ya cambió, no cancela: avisa y relee', async () => {
    const conClase = { ...detail(null, 'CONFIRMED'), cancellation: { allowed: true, minHoursBeforeStart: null, creditsUsed: 1, creditsRefundable: 1, refundPercent: 100, policyLabel: '' } } as PublicReservationDetail
    vi.mocked(api.getReservation)
      .mockResolvedValueOnce(conClase)
      .mockResolvedValue({ ...conClase, cancellation: { ...conClase.cancellation!, creditsRefundable: 0, refundPercent: 0 } } as PublicReservationDetail)
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('Ya no se devuelven clases'), {
      status: 409,
      data: { code: 'REFUND_CHANGED', message: 'Ya no se devuelven clases si cancelas ahora.', details: { creditsRefundable: 0 } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    expect(screen.getByText('Si cancelas ahora, te devolvemos 1 de 1 créditos.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(api.cancelReservation).toHaveBeenCalledWith('studio-a', 'local-a', undefined, 'OWN-A', expect.any(AbortSignal), 1)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Cambió lo que te devolvemos si cancelas ahora (ya empezó la clase o pasó el plazo). Revisa y vuelve a intentarlo.')).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    expect(screen.queryByText('Si cancelas ahora, te devolvemos 1 de 1 créditos.')).toBeNull()
  })

  it('si la reserva cambió mientras tanto, no cancela: dice a qué cambió y enseña la vigente', async () => {
    vi.mocked(api.getReservation)
      .mockResolvedValueOnce(detail(null, 'CONFIRMED'))
      .mockResolvedValue({ ...detail(null, 'CONFIRMED'), confirmationCode: 'NEW-C', startsAt: '2026-10-10T16:00:00Z', changedFrom: { confirmationCode: 'OWN-A' } } as PublicReservationDetail)
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('La reserva cambió'), {
      status: 409,
      data: { code: 'RESERVATION_CHANGED', message: 'La reserva cambió', details: { confirmationCode: 'NEW-C', status: 'CONFIRMED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('Tu reserva cambió: ahora es Yoga (sáb 10 de oct, 10:00 a.m.). Revisa cómo quedó.')).toBeTruthy()
    expect(screen.getByText('NEW-C')).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(api.cancelReservation).toHaveBeenCalledTimes(1)
  })

  // hz:dfe25992:D31 (Codex r2 #4): el aviso es de lo que se leyó entonces; con otra hora en la ficha se contradecían.
  it('si el negocio la vuelve a mover, al consultar de nuevo sólo se lee la hora de ahora', async () => {
    const nueva = (startsAt: string) => ({ ...detail(null, 'CONFIRMED'), confirmationCode: 'NEW-C', startsAt, changedFrom: { confirmationCode: 'OWN-A' } }) as PublicReservationDetail
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail(null, 'CONFIRMED')).mockResolvedValueOnce(nueva('2026-10-10T16:00:00Z')).mockResolvedValue(nueva('2026-10-10T15:00:00Z'))
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('La reserva cambió'), {
      status: 409,
      data: { code: 'RESERVATION_CHANGED', message: 'La reserva cambió', details: { confirmationCode: 'NEW-C', status: 'CONFIRMED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toContain('10:00 a.m.')
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getByText('Tu reserva se cambió a la clase del sáb 10 de oct a las 09:00 a.m.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('10:00')
  })

  // Codex r3 #2: el aviso traía la hora del rechazo y la ficha la de la lectura siguiente.
  it('si el negocio la mueve otra vez justo antes de releer, el aviso dice la hora que enseña la ficha', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail(null, 'CONFIRMED'))
      .mockResolvedValue({ ...detail(null, 'CONFIRMED'), confirmationCode: 'NEW-D', startsAt: '2026-10-10T17:00:00Z' })
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('La reserva cambió'), {
      status: 409,
      data: { code: 'RESERVATION_CHANGED', message: 'La reserva cambió', details: { confirmationCode: 'NEW-C', status: 'CONFIRMED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByRole('alert').textContent).toBe('Tu reserva cambió: ahora es Yoga (sáb 10 de oct, 11:00 a.m.). Revisa cómo quedó.')
    expect(screen.getByText('NEW-D')).toBeTruthy()
  })

  // Con hz:cf6cbc51:D1: un 409 RESERVATION_CHANGED es final aunque antes hubo una respuesta perdida. No se repite: aviso con la vigente.
  it('respuesta perdida y luego «la reserva cambió» → no repite, dice a qué cambió y enseña la vigente', async () => {
    vi.mocked(api.getReservation)
      .mockResolvedValueOnce(detail(null, 'CONFIRMED'))
      .mockResolvedValue({ ...detail(null, 'CONFIRMED'), confirmationCode: 'NEW-C', startsAt: '2026-10-10T16:00:00Z', changedFrom: { confirmationCode: 'OWN-A' } } as PublicReservationDetail)
    vi.mocked(api.cancelReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValue(Object.assign(new Error('La reserva cambió'), {
      status: 409,
      data: { code: 'RESERVATION_CHANGED', message: 'La reserva cambió', details: { confirmationCode: 'NEW-C', status: 'CONFIRMED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    await advance(1_500); await flush()
    await advance(3_000); await flush()
    expect(api.cancelReservation).toHaveBeenCalledTimes(2)
    expect(vi.mocked(api.cancelReservation).mock.calls.map(c => c[3])).toEqual(['OWN-A', 'OWN-A'])
    expect(screen.getByText('Tu reserva cambió: ahora es Yoga (sáb 10 de oct, 10:00 a.m.). Revisa cómo quedó.')).toBeTruthy()
    expect(screen.getByText('NEW-C')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Reintentando')
    expect(document.body.textContent).not.toContain('No pudimos confirmar')
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
  })

  it('si mientras tanto ya la cancelaron, lo dice así', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail(null, 'CONFIRMED')).mockResolvedValue({ ...detail(null, 'CANCELLED'), confirmationCode: 'NEW-C' })
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('x'), {
      status: 409, data: { code: 'RESERVATION_CHANGED', details: { confirmationCode: 'NEW-C', status: 'CANCELLED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('Tu reserva cambió: ya está cancelada.')).toBeTruthy()
  })

  // Codex r6 #4: tras «Tu reserva cambió», si releer falla, la página no se queda con la reserva de antes y sus botones.
  it('🔴 «la reserva cambió» y releer falla → no enseña la de antes ni sus botones; dice que cambió y deja revisar', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail('PAID', 'CONFIRMED')).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('x'), {
      status: 409, data: { code: 'RESERVATION_CHANGED', details: { confirmationCode: 'NEW-C', status: 'CANCELLED', startsAt: '2026-10-10T16:00:00Z', className: 'Yoga' } },
    }))
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(screen.getByText('Tu reserva cambió: ya está cancelada.')).toBeTruthy()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancelar Reservación' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cambiar horario' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Consultar de nuevo' })).toBeTruthy()
  })

  // Codex r6 #1 (la misma familia en el WIDGET): con el cuadro de cancelar abierto, «Revisar otra vez» relee y la liga ya abre la clase
  // nueva. Se manda el folio que la clienta tenía al ABRIR el cuadro: el SERVIDOR contesta 409 y nunca cancela la nueva.
  it('🔴 manda el folio que tenía al abrir el cuadro aunque la ficha se relea mientras', async () => {
    vi.mocked(api.getReservation).mockResolvedValueOnce(detail(null, 'CONFIRMED'))
      .mockResolvedValue({ ...detail(null, 'CONFIRMED'), confirmationCode: 'NEW-C' })
    vi.mocked(api.cancelReservation).mockResolvedValue({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-06T12:00:00Z' })
    render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' }))
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getByText('NEW-C')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush()
    expect(vi.mocked(api.cancelReservation).mock.calls[0][3]).toBe('OWN-A')
  })

  it('la liga de la reserva misma no lleva el aviso', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detail(null, 'CONFIRMED') as PublicReservationDetail)
    render(<ManageBooking {...props} />); await flush()
    expect(screen.queryByText(/Tu reserva se cambió/)).toBeNull()
  })
})


// hz:cc60a312:D1 (founder, «2»): con el paquete vencido, cancelar le hace perder la clase; la liga se lo dice antes y le ofrece cambiarla.
describe('D1 · cancelar con el paquete ya vencido', () => {
  async function abrir(
    cancellation: Partial<NonNullable<PublicReservationDetail['cancellation']>>,
    reschedule: PublicReservationDetail['reschedule'] | undefined,
  ) {
    const reservation = detail(null)
    reservation.cancellation = { ...reservation.cancellation!, ...cancellation }
    reservation.reschedule = reschedule
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    const view = render(<ManageBooking {...props} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    return view
  }
  const PUEDE_CAMBIAR = { allowed: true, kind: 'class' as const, minHoursBeforeStart: null, productId: 'p1' }

  it('todo se pierde por vencimiento y puede cambiar → el aviso y «Cambiar horario» dentro del diálogo, que abre el cambio', async () => {
    await abrir({ creditsUsed: 1, creditsRefundable: 0, refundPercent: 100, creditsLostToExpiry: 1 }, PUEDE_CAMBIAR)
    expect(screen.getByText('Tu paquete ya venció: si cancelas, pierdes el crédito de esta reserva. Cámbiala a otra fecha.')).toBeTruthy()
    expect(screen.queryByText(/pierdes los/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
    expect(screen.queryByRole('button', { name: 'Sí, cancelar' })).toBeNull()
  })

  it('el estudio no deja cambiar → «Para cambiarla, escríbele al estudio.», sin botón de cambiar', async () => {
    await abrir({ creditsUsed: 1, creditsRefundable: 0, refundPercent: 100, creditsLostToExpiry: 1 }, { ...PUEDE_CAMBIAR, allowed: false })
    expect(screen.getByText('Tu paquete ya venció: si cancelas, pierdes el crédito de esta reserva. Para cambiarla, escríbele al estudio.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cambiar horario' })).toBeNull()
  })

  it('el estudio no deja cambiar y tiene teléfono → lo dice con el teléfono', async () => {
    const reservation = detail(null)
    reservation.cancellation = { ...reservation.cancellation!, creditsUsed: 1, creditsRefundable: 0, refundPercent: 100, creditsLostToExpiry: 1 }
    reservation.reschedule = { ...PUEDE_CAMBIAR, allowed: false }
    vi.mocked(api.getReservation).mockResolvedValue(reservation)
    render(<ManageBooking {...props} venueInfo={{ ...venue, phone: '55 1234 5678' }} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    expect(
      screen.getByText('Tu paquete ya venció: si cancelas, pierdes el crédito de esta reserva. Para cambiarla, escríbele al estudio al 55 1234 5678.'),
    ).toBeTruthy()
  })

  it('parcial: conserva lo que sí regresa y dice cuántas no regresan', async () => {
    await abrir({ creditsUsed: 2, creditsRefundable: 1, refundPercent: 100, creditsLostToExpiry: 1 }, PUEDE_CAMBIAR)
    expect(
      screen.getByText('Si cancelas ahora, te devolvemos 1 de 2 créditos. No regresa 1 crédito porque su paquete ya venció.'),
    ).toBeTruthy()
  })

  it('cita con 2 créditos que se pierden → dice los 2 créditos, no «la clase»', async () => {
    await abrir({ creditsUsed: 2, creditsRefundable: 0, refundPercent: 100, creditsLostToExpiry: 2 }, PUEDE_CAMBIAR)
    expect(screen.getByText('Tu paquete ya venció: si cancelas, pierdes los 2 créditos de esta reserva. Cámbiala a otra fecha.')).toBeTruthy()
  })

  it('Codex r2 #6: 3 créditos, la política tardía devolvería 1 pero el paquete venció → «pierdes los 3 créditos»', async () => {
    await abrir({ creditsUsed: 3, creditsRefundable: 0, refundPercent: 50, creditsLostToExpiry: 1 }, PUEDE_CAMBIAR)
    expect(screen.getByText('Tu paquete ya venció: si cancelas, pierdes los 3 créditos de esta reserva. Cámbiala a otra fecha.')).toBeTruthy()
  })

  it('regresión: política 0 % (o un SERVIDOR que no manda el campo) → el aviso de hoy, sin culpar al vencimiento', async () => {
    await abrir({ creditsUsed: 1, creditsRefundable: 0, refundPercent: 0 }, PUEDE_CAMBIAR)
    expect(screen.getByText('Si cancelas ahora pierdes los 1 créditos de esta reserva.')).toBeTruthy()
    expect(screen.queryByText(/venció/)).toBeNull()
  })
})
