// hz:0e9fdf20:D1: el anticipo que pidió el personal se paga desde «Tu reservación» (la liga que llega por WhatsApp).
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
/** Cita que agendó el personal, Confirmada, con su anticipo de $300 por pagar. */
function cita(cambios: Partial<PublicReservationDetail> = {}): PublicReservationDetail {
  return {
    confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
    depositAmount: '300' as unknown as number, // el SERVIDOR lo manda como texto
    depositStatus: 'PENDING', depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null },
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
    ...cambios,
  }
}
const props = { venueSlug: 'studio-a', cancelSecret: 'local-a', timezone: venue.timezone, venueInfo: venue, t: createT('es'), onBack: vi.fn() }
const GUARDADA = 'avq:pendingReservation:studio-a'
const NO_SE_PUDO = 'No pudimos abrir el pago. Intenta de nuevo en un momento'
const pagar = () => screen.getByRole('button', { name: 'Pagar anticipo · $300' }) as HTMLButtonElement
const sinBoton = () => expect(screen.queryByRole('button', { name: /anticipo|Abriendo el pago/ })).toBeNull()
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
async function abrir(reserva: PublicReservationDetail = cita(), extra: object = {}) {
  vi.mocked(api.getReservation).mockResolvedValue(reserva)
  const vista = render(<ManageBooking {...props} {...extra} />); await flush()
  return vista
}

beforeEach(() => {
  vi.useFakeTimers(); vi.resetAllMocks(); sessionStorage.clear()
  window.history.replaceState({}, '', '/studio-a?manage=local-a')
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('pagar el anticipo', () => {
  it.each([
    ['es', 'Pagar anticipo · $300'], ['en', 'Pay deposit · MX$300'],
  ] as const)('se puede pagar (%s): una petición con las dos direcciones de regreso, guarda la cita y va a pagar', async (locale, nombre) => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir(cita(), { locale, t: createT(locale) })
    fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(1)
    const [slug, secreto, body] = vi.mocked(api.payRequestedDeposit).mock.calls[0]
    expect([slug, secreto]).toEqual(['studio-a', 'local-a'])
    const ida = new URL(body.successUrl).searchParams, atras = new URL(body.cancelUrl).searchParams
    expect([ida.get('avq_payment'), atras.get('avq_payment')]).toEqual(['success', 'cancelled'])
    expect([ida.get('manage'), atras.get('manage')]).toEqual(['local-a', 'local-a'])
    const ref = ida.get('avq_ref')
    expect(ref).toMatch(/^[a-z0-9]{4,}$/); expect(atras.get('avq_ref')).toBe(ref)
    expect(JSON.parse(sessionStorage.getItem(GUARDADA)!)).toEqual({ venue: 'studio-a', cancelSecret: 'local-a', confirmationCode: 'OWN-A', ref })
    expect(window.location.hash).toBe('#pago')
  })

  it('abierta desde «Mi cuenta» (sin ?manage= en la dirección): el secreto no viaja en las direcciones de regreso', async () => {
    window.history.replaceState({}, '', '/studio-a')
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    const body = vi.mocked(api.payRequestedDeposit).mock.calls[0][2]
    expect(body.successUrl + body.cancelUrl).not.toContain('local-a')
  })

  it('con el almacenamiento del navegador bloqueado también va a pagar', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked') })
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe('#pago')
  })

  it('dos toques seguidos con la respuesta retenida: una sola petición y todo apagado con «Abriendo el pago…»', async () => {
    const respuesta = deferred<{ checkoutUrl: string }>()
    vi.mocked(api.payRequestedDeposit).mockReturnValue(respuesta.promise)
    await abrir()
    const boton = pagar()
    fireEvent.click(boton); fireEvent.click(boton); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: 'Abriendo el pago…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancelar Reservación' }) as HTMLButtonElement).disabled).toBe(true)
    respuesta.resolve({ checkoutUrl: '#pago' }); await flush()
    expect(window.location.hash).toBe('#pago')
    // Mientras el navegador sale hacia el pago, sigue apagado.
    expect((screen.getByRole('button', { name: 'Abriendo el pago…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('regresa con «atrás» y el navegador enseña la página tal como la dejó: el botón vuelve a servir', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) }); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    fireEvent.click(pagar()); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(2)
  })

  it('ya se había pagado (`paid`): no va a ningún lado, relee la cita y enseña lo que diga el SERVIDOR', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ paid: true })
    await abrir()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ depositStatus: 'PAID', depositPayable: { ok: false, motivo: 'ALREADY_PAID' } }))
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe(''); expect(sessionStorage.getItem(GUARDADA)).toBeNull()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('OWN-A')).toBeTruthy(); sinBoton()
  })

  it('409 DEPOSIT_NOT_PAYABLE: enseña el mensaje del SERVIDOR tal cual y relee la cita', async () => {
    const mensaje = 'El negocio ya registró tu llegada: lo que falte lo pagas ahí.'
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(
      Object.assign(new Error(mensaje), { status: 409, data: { message: mensaje, code: 'DEPOSIT_NOT_PAYABLE', details: { motivo: 'ARRIVED' } } }))
    await abrir()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ status: 'CHECKED_IN', depositPayable: { ok: false, motivo: 'ARRIVED' } }))
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe(mensaje)
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Llegó')).toBeTruthy(); sinBoton()
  })

  it.each([
    ['503', Object.assign(new Error('HTTP 503'), { status: 503, data: { code: 'DEPOSIT_LINK_UNAVAILABLE' } })],
    ['sin red', new TypeError('Failed to fetch')],
    ['429', Object.assign(new Error('Too many requests'), { status: 429 })],
  ])('%s: «No pudimos abrir el pago…» y el botón listo otra vez', async (_caso, error) => {
    vi.mocked(api.payRequestedDeposit).mockRejectedValueOnce(error).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe(NO_SE_PUDO)
    expect(window.location.hash).toBe('')
    fireEvent.click(pagar()); await flush()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(window.location.hash).toBe('#pago')
  })

  it('no contesta en 20 s: se corta y sale el mismo texto', async () => {
    vi.mocked(api.payRequestedDeposit).mockImplementation((_s, _c, _b, signal) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    await abrir()
    fireEvent.click(pagar()); await advance(19_900)
    expect(screen.getByRole('button', { name: 'Abriendo el pago…' })).toBeTruthy()
    await advance(200)
    expect(screen.getByRole('alert').textContent).toBe(NO_SE_PUDO)
    expect(pagar().disabled).toBe(false)
  })

  it('cambió de cita mientras esperaba: no va a pagar la de antes', async () => {
    const respuesta = deferred<{ checkoutUrl: string }>()
    vi.mocked(api.payRequestedDeposit).mockReturnValue(respuesta.promise)
    const vista = await abrir()
    fireEvent.click(pagar()); await flush()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ confirmationCode: 'OWN-B' }))
    vista.rerender(<ManageBooking {...props} cancelSecret="local-b" />); await flush()
    respuesta.resolve({ checkoutUrl: '#pago' }); await flush()
    expect(window.location.hash).toBe(''); expect(sessionStorage.getItem(GUARDADA)).toBeNull()
    expect(screen.getByText('OWN-B')).toBeTruthy()
    expect(pagar().disabled).toBe(false)
  })

  it.each([
    ['no se puede pagar', { depositPayable: { ok: false, motivo: 'HAS_BILL' } }],
    ['no lo pidió el personal', { depositRequestedByStaff: false }],
    ['un SERVIDOR anterior', { depositRequestedByStaff: undefined, depositPayable: undefined }],
  ])('sin botón: %s', async (_caso, cambios) => {
    await abrir(cita(cambios))
    expect(screen.getByText('OWN-A')).toBeTruthy(); sinBoton()
  })

  it('con el cuadro de cancelar abierto, mientras cancela y ya cancelada: sin botón, aunque la consulta siguiente falle', async () => {
    const respuesta = deferred<any>()
    vi.mocked(api.cancelReservation).mockReturnValue(respuesta.promise)
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush(); sinBoton()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush(); sinBoton()
    vi.mocked(api.getReservation).mockRejectedValue(new TypeError('offline'))
    respuesta.resolve({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-07T16:00:00Z' }); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy(); sinBoton()
  })
})
