// hz:cf6cbc51:D7 — «paga en el negocio» (sin Stripe): la clienta nunca ve la nota interna del negocio, y el resumen previo y
// «Gracias por tu reserva» dicen el MISMO número a pagar en la cita (el total del servicio, no el anticipo que no se cobró).
import { h } from 'preact'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { Product, PublicBookingResult, PublicReservationDetail, PublicVenueInfo } from '../types'
import { ManageBooking } from './ManageBooking'
import { AppointmentConfirmation } from './AppointmentConfirmation'
import { AppointmentSummarySidebar } from './AppointmentSummarySidebar'
import { peticionesDeLaClienta } from '../lib/peticionesDeLaClienta'

vi.mock('../api/booking', () => ({
  getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(),
}))

const t = createT('es')
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
const NOTA = '[PAY-AT-VENUE] Cliente debe $200 al llegar (venue sin Stripe configurado)'
const texto = () => document.body.textContent ?? ''
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }

function detalle(specialRequests: string | null): PublicReservationDetail {
  return { confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null,
    specialRequests, depositAmount: null, depositStatus: null,
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
  }
}
const props = { venueSlug: venue.slug, cancelSecret: 'local-a', timezone: venue.timezone, venueInfo: venue, t, onBack: vi.fn() }

beforeEach(() => { vi.resetAllMocks() })
afterEach(() => { cleanup() })

describe('peticionesDeLaClienta', () => {
  it.each([
    [NOTA, null],
    [`Alergia a nueces • ${NOTA}`, 'Alergia a nueces'],
    ['Silla alta • mesa junto a la ventana', 'Silla alta • mesa junto a la ventana'],
    ['  ', null],
    [null, null],
    [undefined, null],
  ])('%j → %j', (entrada, salida) => {
    expect(peticionesDeLaClienta(entrada)).toBe(salida)
  })
})

describe('Gestionar reserva: nunca la nota interna', () => {
  it('sólo la nota ⇒ no hay bloque de «Peticiones Especiales»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detalle(NOTA))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Jueves, 8 de octubre de 2026')).toBeTruthy()
    expect(texto()).not.toContain('PAY-AT-VENUE')
    expect(texto()).not.toContain('Stripe')
    expect(screen.queryByText('Peticiones Especiales')).toBeNull()
  })

  it('texto de la clienta + nota ⇒ sólo su texto', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(detalle(`Alergia a nueces • ${NOTA}`))
    render(<ManageBooking {...props} />); await flush()
    expect(screen.getByText('Peticiones Especiales')).toBeTruthy()
    expect(screen.getByText('Alergia a nueces')).toBeTruthy()
    expect(texto()).not.toContain('PAY-AT-VENUE')
  })
})

describe('el mismo número en el resumen y en «Gracias por tu reserva»', () => {
  const consulta: Product = { id: 'p1', name: 'Consulta nutrición', price: 500, duration: 60 } as Product
  // El SERVIDOR sin Stripe confirma y manda el anticipo configurado ($200) como «lo que debe»: no se cobró nada en línea.
  const reserva: PublicBookingResult = {
    confirmationCode: 'C-1', cancelSecret: 's-1', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    status: 'CONFIRMED', depositRequired: false, depositAmount: 200, owesAtVenue: true,
  }

  it('dice $500 a pagar en la cita, como el resumen, y nunca $200', () => {
    const resumen = render(
      <AppointmentSummarySidebar timezone="America/Mexico_City" products={[consulta]} totalPrice={500} totalDuration={60} showTotals subtotal={500} taxes={0}
        dueToday={0} dueAtVenue={500} t={t} />,
    )
    expect(resumen.container.textContent).toContain('A pagar en la cita')
    expect(resumen.container.textContent).toContain('$500')
    cleanup()

    render(
      <AppointmentConfirmation booking={reserva} venueInfo={venue} selectedProducts={[consulta]} aPagarEnLaCita={500}
        onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} locale="es" t={t} />,
    )
    expect(texto()).toContain('$500 a pagar en la cita')
    expect(texto()).toContain('Pagarás $500 en la cita.')
    expect(texto()).not.toContain('$200')
  })

  it('sin el total del servicio (p. ej. precio variable) no inventa: dice «A pagar en la cita» sin monto', () => {
    const variable = { ...consulta, price: null } as unknown as Product
    render(
      <AppointmentConfirmation booking={{ ...reserva, owesAtVenue: false, depositAmount: null }} venueInfo={venue}
        selectedProducts={[variable]} aPagarEnLaCita={null}
        onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} locale="es" t={t} />,
    )
    expect(texto()).toContain('A pagar en la cita')
    expect(texto()).toContain('Pagarás en la cita.')
  })

  it('hz:99e19f75:D2 — una cita gratis dice $0, no «Variable», y no le dice a la clienta que va a pagar', () => {
    const valoracion = { ...consulta, name: 'Valoración', price: 0 } as Product
    const resumen = render(<AppointmentSummarySidebar timezone="America/Mexico_City" products={[valoracion]} totalPrice={0} totalDuration={60} t={t} />)
    expect(resumen.container.textContent).toContain('$0 ·')
    expect(resumen.container.textContent).not.toContain('Variable')
    cleanup()

    render(
      <AppointmentConfirmation venueInfo={venue} selectedProducts={[valoracion]} aPagarEnLaCita={0}
        booking={{ ...reserva, owesAtVenue: false, depositAmount: null,
          cobro: { aPagarHoy: 0, aPagarEnLaCita: 0, total: 0, precioVariable: false, forma: 'SIN_COBRO' } }}
        onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} locale="es" t={t} />,
    )
    expect(texto()).toContain('Gracias por tu reserva')
    expect(texto()).not.toMatch(/a pagar en la cita|Pagarás/i)
  })

  // `SIN_COBRO` es «hoy no se cobra en línea», no «gratis»: lo que manda es el total.
  it.each([
    ['cita de $500 que se paga al llegar', 500, 500],
    ['valoración gratis con un extra de $80', 0, 80],
  ])('hz:99e19f75:D2 — %s: sin cobro en línea, sigue diciendo cuánto se paga en la cita', (_caso, precio, debe) => {
    render(
      <AppointmentConfirmation venueInfo={venue} selectedProducts={[{ ...consulta, price: precio } as Product]} aPagarEnLaCita={debe}
        booking={{ ...reserva, owesAtVenue: false, depositAmount: null,
          cobro: { aPagarHoy: 0, aPagarEnLaCita: debe, total: debe, precioVariable: false, forma: 'SIN_COBRO' } }}
        onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} locale="es" t={t} />,
    )
    expect(texto()).toContain(`Pagarás $${debe} en la cita.`)
  })
})
