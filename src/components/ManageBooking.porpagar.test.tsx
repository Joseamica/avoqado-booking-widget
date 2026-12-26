// hz:0f02ba7c:D7: reservó pagando en línea y regresó sin pagar: «Tu Reservación» la lleva a la MISMA página de pago.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManageBooking } from './ManageBooking'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({ getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(), payRequestedDeposit: vi.fn() }))

const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
/** Reservada en línea con $450 por pagar, como la contesta el SERVIDOR mientras no se paga. */
function reserva(cambios: Partial<PublicReservationDetail> = {}): PublicReservationDetail {
  return {
    confirmationCode: 'OWN-A', status: 'PENDING', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
    depositAmount: '450' as unknown as number, // el SERVIDOR lo manda como texto
    depositStatus: 'PENDING', depositRequestedByStaff: false, depositPayable: { ok: false, motivo: 'NOT_REQUESTED' },
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
    ...cambios,
  }
}
const props = {
  venueSlug: 'studio-a', cancelSecret: 'local-a', timezone: venue.timezone, venueInfo: venue, t: createT('es'), onBack: vi.fn(),
  depositReturn: true, paymentUnfinished: true, paymentCancelled: true, ligaDePago: '#pago',
}
const pagar = () => screen.getByRole('button', { name: 'Pagar $450 con tarjeta' }) as HTMLButtonElement
const sinBoton = () => expect(screen.queryByRole('button', { name: /^Pagar|Abriendo el pago/ })).toBeNull()
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
async function abrir(r: PublicReservationDetail = reserva(), extra: object = {}) {
  vi.mocked(api.getReservation).mockResolvedValue(r)
  const vista = render(<ManageBooking {...props} {...extra} />); await flush()
  return vista
}

beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); sessionStorage.clear(); window.history.replaceState({}, '', '/studio-a') })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('hz:0f02ba7c:D7 · pagar la reserva que se quedó sin pagar', () => {
  it.each([['es', 'Pagar $450 con tarjeta'], ['en', 'Pay MX$450 now']] as const)(
    '🔴 (%s) la lleva a la liga de su reserva: relee cómo va y no le pide otra al SERVIDOR', async (locale, nombre) => {
      await abrir(reserva(), { locale, t: createT(locale) })
      const lecturas = vi.mocked(api.getReservation).mock.calls.length
      fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
      expect(api.getReservation).toHaveBeenCalledTimes(lecturas + 1)
      expect(window.location.hash).toBe('#pago')
      expect(api.payRequestedDeposit).not.toHaveBeenCalled()
      expect(sessionStorage.length).toBe(0) // lo guardado al reservar no se toca: de ahí se reconoce la vuelta
    })

  it('dos toques con la respuesta retenida: una sola lectura, y todo apagado con «Abriendo el pago…»', async () => {
    await abrir()
    const lecturas = vi.mocked(api.getReservation).mock.calls.length
    const respuesta = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockReturnValue(respuesta.promise)
    const boton = pagar()
    fireEvent.click(boton); fireEvent.click(boton); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(lecturas + 1)
    for (const b of ['Abriendo el pago…', 'Cancelar Reservación', 'Consultar de nuevo', 'Hacer una Nueva Reservación'])
      expect((screen.getByRole('button', { name: b }) as HTMLButtonElement).disabled, b).toBe(true)
    respuesta.resolve(reserva()); await flush()
    expect(window.location.hash).toBe('#pago')
  })

  it.each([
    ['ya la pagó', { status: 'CONFIRMED', depositStatus: 'PAID' }, 'Pago recibido'],
    ['se venció', { status: 'CANCELLED', depositStatus: 'EXPIRED' }, 'El plazo del depósito expiró'],
    ['la cancelaron', { status: 'CANCELLED', depositStatus: null }, 'Cancelada'],
  ] as const)('%s mientras tenía la página abierta: no la manda a pagar y le enseña cómo quedó', async (_, cambios, texto) => {
    const vista = await abrir()
    vi.mocked(api.getReservation).mockResolvedValue(reserva(cambios as Partial<PublicReservationDetail>))
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe('')
    expect(vista.container.textContent).toContain(texto)
    sinBoton()
  })

  it('sin señal: lo dice, no se va, y puede volver a tocar', async () => {
    await abrir()
    vi.mocked(api.getReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe('No pudimos abrir el pago. Intenta de nuevo en un momento')
    expect(window.location.hash).toBe('')
    vi.mocked(api.getReservation).mockResolvedValue(reserva())
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe('#pago')
  })

  // Las dos esquinas por las que se quitó «Pagar ahora» el 22-nov (docs/audit/2026-11-22-d681-reserva-sin-pagar, r2 #1 y #2).
  it('salió de su reserva mientras releía: la respuesta tardía ya no la manda a pagar', async () => {
    const vista = await abrir()
    const respuesta = deferred<PublicReservationDetail>()
    vi.mocked(api.getReservation).mockReturnValue(respuesta.promise)
    fireEvent.click(pagar()); await flush()
    vista.unmount()
    respuesta.resolve(reserva()); await flush()
    expect(window.location.hash).toBe('')
  })
  it('vuelve otra vez con «atrás» y el navegador revive la página como la dejó: el botón sirve', async () => {
    await abrir()
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('button', { name: 'Abriendo el pago…' })).toBeTruthy()
    await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) }); await flush()
    expect(pagar().disabled).toBe(false)
  })

  it.each([
    ['la página no tiene su liga (la abrió del correo o la reservó con la página anterior)', {}, { ligaDePago: undefined }],
    ['volvió de pagar y el banco todavía no avisa', {}, { paymentUnfinished: false, paymentCancelled: false }],
    ['cancelada', { status: 'CANCELLED', depositStatus: null }, {}],
    ['vencida', { status: 'CANCELLED', depositStatus: 'EXPIRED' }, {}],
    ['pagada', { status: 'CONFIRMED', depositStatus: 'PAID' }, {}],
    ['el negocio la confirmó por su cuenta', { status: 'CONFIRMED' }, {}],
  ])('sin botón: %s', async (_, cambios, extra) => {
    await abrir(reserva(cambios as Partial<PublicReservationDetail>), extra)
    await advance(40_000)
    sinBoton()
  })

  it('con el cuadro de cancelar abierto no hay botón; al cerrarlo, regresa', async () => {
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    sinBoton()
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' })); await flush()
    expect(pagar()).toBeTruthy()
  })

  it('el anticipo que pidió el personal sigue con el suyo, aunque haya una liga guardada', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#del-servidor' })
    await abrir(reserva({ depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null } }))
    fireEvent.click(screen.getByRole('button', { name: 'Pagar anticipo · $450' })); await flush()
    expect(window.location.hash).toBe('#del-servidor')
  })
})
