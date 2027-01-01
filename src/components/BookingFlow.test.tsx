import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingFlow } from './BookingFlow'
import * as api from '../api/booking'
import * as state from '../state/booking'
import { borrarSesion, fijarPagina, guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import { resolveDepositReturn, savePendingReservation } from '../lib/depositReturn'
import type { CustomerCreditBalance, MiReservaDeClase, PublicCancellationPolicy, PublicVenueInfo, PublicReservationDetail, WidgetProps } from '../types'

vi.mock('../api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(),
  getAvailability: vi.fn(), getClassSessionsRange: vi.fn(), createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(), holdReleaseUrl: vi.fn(),
  nuevoNumeroDeApartado: vi.fn(() => 'c' + Array.from({ length: 24 }, () => Math.floor(Math.random() * 36).toString(36)).join('')), // al azar hasta el final, como el real
  // hz:cf6cbc51:D1: sin cotización (como sin red): el resumen dice «—» y se puede reservar igual.
  cotizarCita: vi.fn(() => Promise.reject(new Error('sin cotizar'))),
  payRequestedDeposit: vi.fn(), getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(), createPackCheckout: vi.fn(), getMisReservasDeClase: vi.fn(),
  esAndroid: () => false, // D656: «Mi cuenta» lo lee al pintarse
}))
// «Entra a tu cuenta» de verdad pide un código o Google; aquí sólo importa que, al entrar, guarde la sesión y avise (como el real).
vi.mock('./EntrarConCuenta', async () => {
  const { h: hh } = await import('preact')
  const ses = await import('../lib/sesionDeCliente')
  return {
    EntrarConCuenta: (p: { slug: string; onEntro: (s: any) => void }) => (((globalThis as any).__onEntro = p.onEntro), hh('div', null,
      hh('h2', null, 'Entra a tu cuenta'),
      hh('button', {
        type: 'button',
        onClick: () => {
          const e = (globalThis as any).__entradaDePrueba
          ses.guardarSesion(p.slug, { ...e, guardadaEn: Date.now() })
          p.onEntro(e)
        },
      }, 'Simular entrar'),
    )),
  }
})
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'FITNESS', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', canCharge: false,
  products: [{ id: 'service-a', name: 'Servicio propio', price: 500, duration: 60, eventCapacity: null, type: 'APPOINTMENTS_SERVICE', upfrontPolicy: 'required' }],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true },
}
const detail: PublicReservationDetail = {
  confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
  duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null,
  specialRequests: null, depositAmount: 500, depositStatus: 'PAID',
}
const saved = { venue: 'studio-a', cancelSecret: 'stored-a', confirmationCode: 'OWN-A' }
function props(slug = 'studio-a', locale: 'en' | 'es' = 'es'): WidgetProps {
  return { venue: slug, locale, theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
}
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function resetSignals() {
  state.resetBooking(venue); state.venueInfo.value = null; state.step.value = 0
  state.isLoading.value = false; state.apiError.value = null; state.manageSecret.value = null
  state.creditPacks.value = []; state.creditPacksLoaded.value = false; state.creditPacksLoading.value = false
  state.customerInfo.value = null; state.customerToken.value = null; state.portalData.value = null
  state.bookingAccess.value = null; state.showPortal.value = false; state.toastMessage.value = null
  state.branding.value = state.DEFAULT_BRANDING; state.flowType.value = 'unified'
  state.comprandoPaquete.clear() // D656: una compra que una prueba dejó colgada no frena a la siguiente
  state.reservationSubmittingRef.current = false // … ni una reserva
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')); vi.resetAllMocks()
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/studio-a/appointments'); resetSignals()
  vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...venue, slug, name: slug === 'studio-a' ? 'Studio A' : 'Studio B' }))
  vi.mocked(api.getCreditPacks).mockResolvedValue([]); vi.mocked(api.getReservation).mockResolvedValue(detail)
  vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08',
    slots: [{ startsAt: detail.startsAt, endsAt: detail.endsAt, available: true }] })
  vi.mocked(api.createHold).mockRejectedValue(Object.assign(new Error('not deployed'), { status: 404 }))
  vi.mocked(api.createReservation).mockResolvedValue({ confirmationCode: 'NEW-A', cancelSecret: 'new-a',
    startsAt: detail.startsAt, endsAt: detail.endsAt, status: 'PENDING', depositRequired: true, depositAmount: 500,
    // Hash navigation models the browser handoff without contacting a provider.
    checkoutUrl: '#provider',
  })
})

/** hz:8c06746c:D2: el aviso fijo de «Recibimos tu pago» lo enseñan las reservas de studio-a. */
const PAGADO = expect.objectContaining({ venue: 'studio-a' })

/** La clienta se va a otra pestaña y vuelve a los 6 minutos: la página relee el catálogo. */
async function dejarYVolver() {
  const ver = vi.spyOn(document, 'visibilityState', 'get')
  ver.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
  vi.setSystemTime(Date.now() + 6 * 60_000)
  ver.mockReturnValue('visible'); await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush()
  ver.mockRestore()
}

async function openAppointmentForm(widgetProps = props()) {
  render(<BookingFlow props={widgetProps} />); await flush()
  fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
  fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
}

describe('BookingFlow booking repair', () => {
  it.each(['_avq_show_account', '_avq_show_manage'])('blocks the hosted %s event until the reservation POST resolves', async event => {
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    const widgetProps = props()
    await openAppointmentForm(widgetProps)
    const name = screen.getByLabelText(/Nombre/) as HTMLInputElement
    fireEvent.input(name, { target: { value: 'Ana Hospedada' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    try {
      await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent(event, { detail: { cancelSecret: 'external-a' } })) }); await flush()
      expect(state.showPortal.value).toBe(false)
      expect(state.manageSecret.value).toBeNull()
      expect(screen.getByLabelText(/Nombre/)).toBe(name)
      expect(api.cancelHold).not.toHaveBeenCalled()
      expect(api.getReservation).not.toHaveBeenCalled()
      await act(async () => reject({ status: 400, data: { message: 'Corrige la reserva hospedada' } })); await flush()
      expect(screen.getByRole('alert').textContent).toContain('Corrige la reserva hospedada')
      expect(name.value).toBe('Ana Hospedada')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent(event, { detail: { cancelSecret: 'external-a' } })) }); await flush()
      if (event === '_avq_show_account') expect(state.showPortal.value).toBe(true)
      else expect(state.manageSecret.value).toBe('external-a')
    } finally {
      await act(async () => reject({ status: 400, data: { message: 'Fin del caso' } })); await flush()
    }
  })

  it.each(['_avq_show_account', '_avq_show_manage'])('blocks the hosted %s event during expiration-owned hold release', async event => {
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'host-expiring', expiresAt: new Date(Date.now() + 2000).toISOString(), ttlSeconds: 2 })
    let release!: () => void
    vi.mocked(api.cancelHold).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const widgetProps = props()
    await openAppointmentForm(widgetProps)
    try {
      await advance(2000); await flush()
      await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent(event, { detail: { cancelSecret: 'external-a' } })) }); await flush()
      expect(state.showPortal.value).toBe(false)
      expect(state.manageSecret.value).toBeNull()
      expect(state.selectedSlot.value).not.toBeNull()
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(api.getReservation).not.toHaveBeenCalled()
      await act(async () => release()); await flush()
      expect(state.selectedSlot.value).toBeNull()
      await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent(event, { detail: { cancelSecret: 'external-a' } })) }); await flush()
      if (event === '_avq_show_account') expect(state.showPortal.value).toBe(true)
      else expect(state.manageSecret.value).toBe('external-a')
      expect(api.createReservation).not.toHaveBeenCalled()
    } finally {
      if (release) { await act(async () => release()); await flush() }
    }
  })

  it('preserves fields written without submitting when an appointment hold expires', async () => {
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'draft-expiring', expiresAt: new Date(Date.now() + 2000).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Sin Enviar' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.input(screen.getByLabelText(/Correo/), { target: { value: 'correo-incompleto' } })
    fireEvent.input(screen.getByLabelText(/Peticiones/), { target: { value: 'Necesito acceso' } })
    await advance(2000); await flush()
    expect(state.selectedSlot.value).toBeNull()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Sin Enviar')
    expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe('5512345678')
    expect((screen.getByLabelText(/Correo/) as HTMLInputElement).value).toBe('correo-incompleto')
    expect((screen.getByLabelText(/Peticiones/) as HTMLTextAreaElement).value).toBe('Necesito acceso')
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.input(screen.getByLabelText(/Correo/), { target: { value: 'ana@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ guestName: 'Ana Sin Enviar', guestEmail: 'ana@example.test' })
    // hz:79185340:D6 (Codex código r2 H3): la hora esperada es sólo de las clases; una cita no la manda.
    expect(vi.mocked(api.createReservation).mock.calls[0][1]).not.toHaveProperty('expectedStartsAt')
  })

  it('Task 13: una clase no se aparta ni vence (sin reloj): pasados 10 min, la confirmación sigue con lo escrito, sin apartado ni POST', async () => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [{ ...venue.products[0], id: 'class-a', name: 'Clase propia', type: 'CLASS' }] })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
      classSessionId: 'session-draft', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2,
    }] })
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Clase propia.*11:00/ })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' })); await flush()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Clase' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Agregar una nota para tu coach' }))
    fireEvent.input(screen.getByLabelText(/Algo que tu coach deba saber/), { target: { value: 'Clase sin perder borrador' } })
    expect(document.body.textContent).not.toMatch(/para confirmar/)
    await advance(601000); await flush()
    expect(state.selectedSlot.value?.classSessionId).toBe('session-draft')
    expect(state.slotHoldExpiresAt.value).toBeNull()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Clase')
    expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe('5512345678')
    expect((screen.getByLabelText(/Algo que tu coach deba saber/) as HTMLTextAreaElement).value).toBe('Clase sin perder borrador')
    expect(api.createHold).not.toHaveBeenCalled()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('alcance A: una sesión que entró en otra pestaña no cambia la pestaña abierta ni reserva sola (se toma al recargar)', async () => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [{ ...venue.products[0], id: 'class-a', name: 'Clase propia', type: 'CLASS' }] })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
      classSessionId: 'session-otra', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2,
    }] })
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    window.history.replaceState({}, '', '/studio-a/classes')
    state.bindCustomerSessionToVenue('studio-a')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Clase propia.*11:00/ })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' })); await flush()
    guardarSesion('studio-a', {
      token: 'tok-otra', customer: { id: 'c9', firstName: 'Bea', lastName: null, email: 'bea@correo.mx', phone: '5511112222' },
      contactos: [{ tipo: 'PHONE', valor: '+525511112222', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    })
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush()
    expect(state.customerInfo.value).toBeNull()
    expect(api.createReservation).not.toHaveBeenCalled()
    state.clearCustomerSession('studio-a')
  })

  it('alcance A (1): la sesión de la pestaña dejó de valer a media reserva ⇒ 401, «sin sesión» con calma, sin rojo, sin perder lo escrito ni reintentar', async () => {
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    })
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!) // la pestaña abrió con la sesión de Ana
    expect(state.customerToken.value).toBe('tok-ana')
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.createReservation).mockImplementationOnce(async () => {
      // Lo que hace `request` cuando otra pestaña salió o el SERVIDOR la rechazó: la página queda sin sesión.
      state.clearCustomerSession('studio-a', 'tok-ana')
      throw Object.assign(new Error('Tu sesión se cerró. Entra otra vez.'), {
        status: 401, data: { message: 'Tu sesión se cerró. Entra otra vez.', code: 'CUSTOMER_SESSION_CLOSED' }, enviado: 'tok-ana',
      })
    })
    await openAppointmentForm()
    expect(screen.getByText('Reservando como Ana Ruiz')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    expect(state.toastMessage.value).toEqual({ text: 'Tu sesión se cerró. Puedes seguir sin cuenta o entrar otra vez.', type: 'success' })
    expect(state.customerToken.value).toBeNull()
    // Ya sin sesión, el formulario enseña los campos con lo que traía: puede seguir sin cuenta sin volver a escribir.
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Ruiz')
    expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe('5512345678')
    expect(state.selectedSlot.value).not.toBeNull()
  })

  it('codex-r5 E6: el sondeo de créditos al volver de Stripe se detiene con un 401 (no sigue ni pasa a otra sesión)', async () => {
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    })
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCustomerCredits).mockRejectedValue(Object.assign(new Error('x'), { status: 401, data: { message: 'x' }, enviado: 'tok-ana' }))
    sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: 'studio-a', cliente: 'c1' })) // ella compró (codex r5 #5)
    window.history.replaceState({}, '', '/studio-a/appointments?avq_credits=success')
    render(<BookingFlow props={props()} />); await flush()
    await advance(10000); await flush()
    expect(api.getCustomerCredits).toHaveBeenCalledTimes(1)
    state.clearCustomerSession('studio-a')
  })

  it.each(['', '5512345678'])('optional phone %j reaches the public contract', async phone => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, publicBooking: { ...venue.publicBooking, requirePhone: false } })
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: phone } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    const body = JSON.parse(JSON.stringify(vi.mocked(api.createReservation).mock.calls[0][1]))
    if (phone) expect(body.guestPhone).toBe(phone)
    else expect(body).not.toHaveProperty('guestPhone')
  })

  it.each(['reserva una cita', 'la reserva falla', 'reserva aquí, pero el paquete es de otro negocio'])('hz:8c06746c:D2: volvió de pagar un paquete y %s', async caso => {
    const deOtro = caso.includes('otro negocio'), pagado = deOtro ? expect.objectContaining({ venue: 'studio-b' }) : PAGADO // codex r3 #8
    window.history.replaceState({}, '', `/studio-a/appointments?avq_credits=success${deOtro ? '&avq_de=studio-b' : ''}`)
    if (caso === 'la reserva falla') vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 500, data: { message: 'x' } }))
    else vi.mocked(api.createReservation).mockResolvedValueOnce({ confirmationCode: 'OK-1', cancelSecret: 'sec-ok', startsAt: detail.startsAt, endsAt: detail.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any)
    await openAppointmentForm()
    expect(state.paquetePagadoEn.value).toEqual(pagado) // elegir día y hora no lo quita
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalled()
    expect(state.paquetePagadoEn.value).toEqual(caso === 'reserva una cita' ? null : pagado)
    state.paquetePagadoEn.value = null
  })

  it('required phone still blocks an empty submission', async () => {
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    expect(screen.getByText('El teléfono es requerido')).toBeTruthy()
  })

  it('an authoritative hold expires back to availability and cannot submit the old slot', async () => {
    vi.mocked(api.createHold).mockResolvedValue({ holdId: 'held-slot', expiresAt: new Date(Date.now() + 2000).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    expect(state.slotHoldToken.value).toBe('held-slot')
    await advance(2000); await flush()
    expect(api.cancelHold).toHaveBeenCalledWith('studio-a', 'held-slot')
    expect(state.selectedSlot.value).toBeNull()
    expect(state.slotHoldToken.value).toBeNull()
    expect(state.slotHoldExpiresAt.value).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reserva cita' })).toBeNull()
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('transitions once after a fractional hold timestamp without renewal or POST', async () => {
    const expiry = Date.now() + 2500
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'fractional-hold', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 3 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    const availabilityReads = vi.mocked(api.getAvailability).mock.calls.length
    await advance(2000); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(state.selectedSlot.value).not.toBeNull()
    expect(state.slotHoldToken.value).toBe('fractional-hold')
    expect(state.slotHoldExpiresAt.value).toBe(expiry)
    await advance(1000); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(api.cancelHold).toHaveBeenCalledWith('studio-a', 'fractional-hold')
    expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads + 1)
    expect(state.selectedSlot.value).toBeNull()
    expect(state.slotHoldToken.value).toBeNull()
    expect(state.slotHoldExpiresAt.value).toBeNull()
    await advance(3000); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(api.createHold).toHaveBeenCalledTimes(1)
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('preserves a POST error before fractional expiry and later expires once with its draft', async () => {
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    const expiry = Date.now() + 2500
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'fractional-error', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 3 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    const name = screen.getByLabelText(/Nombre/) as HTMLInputElement
    fireEvent.input(name, { target: { value: 'Ana Fracción' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    const availabilityReads = vi.mocked(api.getAvailability).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    await advance(2100); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(state.slotHoldExpiresAt.value).toBe(expiry)
    await act(async () => reject({ status: 400, data: { message: 'Error antes del vencimiento real' } })); await flush()
    expect(screen.getByLabelText(/Nombre/)).toBe(name)
    expect(name.value).toBe('Ana Fracción')
    expect(screen.getByRole('alert').textContent).toContain('Error antes del vencimiento real')
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads)
    expect(state.selectedSlot.value).not.toBeNull()
    expect(state.slotHoldExpiresAt.value).toBe(expiry)
    await advance(900); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads + 1)
    expect(state.selectedSlot.value).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Error antes del vencimiento real')
    await advance(3000); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    const freshExpiry = Date.now() + 600000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'fractional-fresh', expiresAt: new Date(freshExpiry).toISOString(), ttlSeconds: 600 })
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Fracción')
    expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe('5512345678')
    expect(state.slotHoldExpiresAt.value).toBe(freshExpiry)
    expect(api.createReservation).toHaveBeenCalledTimes(1)
  })

  it('blocks navigation during timer-owned cancellation and enables it after completion', async () => {
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'account-pending', expiresAt: new Date(Date.now() + 2000).toISOString(), ttlSeconds: 2 })
    let release!: () => void
    vi.mocked(api.cancelHold).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    await openAppointmentForm()
    const account = screen.getByRole('button', { name: /Mi cuenta/i }) as HTMLButtonElement
    const back = screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement
    expect(account.disabled).toBe(false)
    expect(back.disabled).toBe(false)
    try {
      await advance(2000); await flush()
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(account.disabled).toBe(true)
      expect(back.disabled).toBe(true)
      fireEvent.click(account); fireEvent.click(back); await flush()
      expect(state.showPortal.value).toBe(false)
      expect(state.selectedSlot.value).not.toBeNull()
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(api.createReservation).not.toHaveBeenCalled()
      await act(async () => release()); await flush()
      expect(state.selectedSlot.value).toBeNull()
      expect((screen.getByRole('button', { name: /Mi cuenta/i }) as HTMLButtonElement).disabled).toBe(false)
      expect(screen.queryByRole('button', { name: 'Atrás' })).toBeNull() // hz:ebce2124:D1: un solo servicio, el calendario es el primer paso
      await act(async () => (screen.getByRole('button', { name: /Mi cuenta/i }) as HTMLButtonElement).click()); await flush()
      expect(state.showPortal.value).toBe(true)
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(api.createReservation).not.toHaveBeenCalled()
    } finally {
      if (release) { await act(async () => release()); await flush() }
    }
  })

  it.each(['Atrás', 'Mi cuenta'])('Task 13: en clases nada vence en la confirmación; «%s» funciona sin esperar a un reloj', async control => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [{ ...venue.products[0], id: 'class-a', name: 'Clase propia', type: 'CLASS' }] })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
      classSessionId: 'session-expiring', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2,
    }] })
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Clase propia.*11:00/ })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' })); await flush()
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    expect(state.slotHoldToken.value).toBeNull()
    expect(state.slotHoldExpiresAt.value).toBeNull()
    await advance(11 * 60 * 1000); await flush()
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    expect(state.selectedSlot.value).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Reservar clase' })).toBeNull()
    expect((screen.getByRole('button', { name: /Mi cuenta/i }) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(false)
    expect(api.createHold).not.toHaveBeenCalled()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: new RegExp(control, 'i') })); await flush()
    if (control === 'Mi cuenta') expect(state.showPortal.value).toBe(true)
    else {
      expect(screen.queryByRole('button', { name: 'Atrás' })).toBeNull()
      expect(screen.getByRole('button', { name: /Clase propia.*11:00/ })).toBeTruthy()
    }
  })

  it.each(['error', 'confirmation', 'checkout'] as const)('resolves a pending POST before expiry handling: %s', async outcome => {
    let resolve!: (result: Awaited<ReturnType<typeof api.createReservation>>) => void
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((ok, fail) => { resolve = ok; reject = fail }))
    const expiry = Date.now() + 2000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'short-hold', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    const p = props(); const confirmed = vi.fn(); p.hostElement.addEventListener('avoqado:confirmed', confirmed)
    render(<BookingFlow props={p} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    const name = screen.getByLabelText(/Nombre/) as HTMLInputElement
    fireEvent.input(name, { target: { value: 'Ana Espera' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.input(screen.getByLabelText(/Correo/), { target: { value: 'espera@example.test' } })
    fireEvent.input(screen.getByLabelText(/Peticiones/), { target: { value: 'Conservar borrador' } })
    const availabilityReads = vi.mocked(api.getAvailability).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    await advance(2000); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads)
    expect(screen.getByLabelText(/Nombre/)).toBe(name)
    expect(state.selectedSlot.value).not.toBeNull()
    expect(state.slotHoldToken.value).toBe('short-hold')
    expect(state.slotHoldExpiresAt.value).toBe(expiry)
    expect(screen.getByText('Tienes 0:00 min para confirmar')).toBeTruthy()
    fireEvent.submit(name.form!); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    const result = { confirmationCode: 'R1-RESULT', cancelSecret: 'r1-result', startsAt: detail.startsAt,
      endsAt: detail.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: 0 }
    if (outcome === 'error') {
      await act(async () => reject({ status: 400, data: { message: 'Error después de esperar' } })); await flush()
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(api.cancelHold).toHaveBeenCalledWith('studio-a', 'short-hold')
      expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads + 1)
      expect(state.selectedSlot.value).toBeNull()
      expect(state.slotHoldExpiresAt.value).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('Error después de esperar')
      await advance(5000)
      expect(screen.getByRole('alert').textContent).toContain('Error después de esperar')
      const freshExpiry = Date.now() + 600000
      vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'fresh-hold', expiresAt: new Date(freshExpiry).toISOString(), ttlSeconds: 600 })
      fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
      expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Espera')
      expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe('5512345678')
      expect((screen.getByLabelText(/Correo/) as HTMLInputElement).value).toBe('espera@example.test')
      expect((screen.getByLabelText(/Peticiones/) as HTMLTextAreaElement).value).toBe('Conservar borrador')
      expect(state.slotHoldExpiresAt.value).toBe(freshExpiry)
      expect(state.slotHoldToken.value).toBe('fresh-hold')
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
      expect(vi.mocked(api.createReservation).mock.calls[1][1]).toMatchObject({ holdId: 'fresh-hold', guestName: 'Ana Espera' })
    } else {
      await act(async () => resolve(outcome === 'checkout' ? { ...result, status: 'PENDING', depositRequired: true, depositAmount: 500, checkoutUrl: '#r1-checkout' } : result)); await flush()
      await advance(2000); await flush()
      expect(api.cancelHold).not.toHaveBeenCalled()
      expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads)
      expect(state.slotHoldToken.value).toBeNull()
      expect(state.slotHoldExpiresAt.value).toBeNull()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      if (outcome === 'confirmation') {
        expect(state.bookingResult.value).toEqual(result)
        expect(screen.getByRole('heading', { name: 'Gracias por tu reserva' })).toBeTruthy()
        expect(confirmed).toHaveBeenCalledTimes(1)
        expect((confirmed.mock.calls[0][0] as CustomEvent).detail.confirmationCode).toBe('R1-RESULT')
      } else {
        expect(window.location.hash).toBe('#r1-checkout')
        expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!)).toEqual({ venue: 'studio-a', cancelSecret: 'r1-result', confirmationCode: 'R1-RESULT', ref: expect.any(String) })
        expect(confirmed).not.toHaveBeenCalled()
      }
    }
  })

  // hz:a71fa74a:D4: con internet lento, el apartado seguía en camino y la reserva salía sin él: el SERVIDOR contestaba 409 por el
  // apartado de la misma clienta.
  describe('el apartado sigue en camino al tocar «Reserva cita»', () => {
    const LAS_10_30 = { startsAt: '2026-10-08T16:30:00Z', endsAt: '2026-10-08T17:30:00Z' }
    const LISTA = { confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: detail.startsAt, endsAt: detail.endsAt, status: 'CONFIRMED',
      depositRequired: false, depositAmount: null }
    type Apartado = { startsAt: string; llega: (id: string) => Promise<void>; falla: (err: unknown) => Promise<void> }
    let apartados: Apartado[]
    const boton = () => screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement
    const mandadas = () => vi.mocked(api.createReservation).mock.calls.map(c => [c[1].startsAt, c[1].holdId])
    const sinConfirmar = () => vi.mocked(api.createReservation).mock.calls.map(c => c[1].holdIdSinConfirmar)
    const marcas = () => vi.mocked(api.createReservation).mock.calls.map(c => new URL(c[1].successUrl!).searchParams.get('avq_ref'))
    /** hz:a71fa74a:D7: el número que la página escogió para su apartado `i`. */
    const suNumero = (i: number) => vi.mocked(api.createHold).mock.calls[i][1].holdId!
    /** Los números que mandó soltar, sin contar repeticiones: soltar dos veces el mismo no hace daño. */
    const sueltos = () => [...new Set(vi.mocked(api.cancelHold).mock.calls.map(c => c[1]))]
    const elegir = async (hora: RegExp) => { fireEvent.click(screen.getByRole('button', { name: hora })); await flush() }
    const regresar = async () => { fireEvent.click(screen.getByRole('button', { name: /Regresar|Atrás|Volver/ })); await flush() }
    async function tocarReserva() {
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana De Prisa' } })
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(boton()); await flush()
    }
    beforeEach(() => {
      apartados = []
      vi.mocked(api.createHold).mockImplementation((_slug, data) => new Promise((ok, no) => {
        apartados.push({
          startsAt: data.startsAt,
          llega: async id => { await act(async () => ok({ holdId: id, expiresAt: new Date(Date.now() + 600000).toISOString(), ttlSeconds: 600 })); await flush() },
          falla: async err => { await act(async () => no(err)); await flush() },
        })
      }))
      vi.mocked(api.cancelHold).mockResolvedValue(undefined)
      vi.mocked(api.createReservation).mockResolvedValue(LISTA as any)
      vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [
        { startsAt: detail.startsAt, endsAt: detail.endsAt, available: true }, { ...LAS_10_30, available: true },
      ] })
    })

    it('espera el apartado con el botón apagado y «Reservando...»; el doble toque manda UNA reserva, con su apartado', async () => {
      await openAppointmentForm()
      await tocarReserva()
      expect(mandadas()).toEqual([])
      // En el teléfono el aviso de arriba queda fuera de la vista: lo dice el botón que acaba de tocar.
      const enCurso = screen.getByRole('button', { name: 'Reservando...' }) as HTMLButtonElement
      expect(enCurso.disabled).toBe(true)
      fireEvent.click(enCurso); await flush()
      await apartados[0].llega('hold-10')
      expect(mandadas()).toEqual([[detail.startsAt, 'hold-10']])
      expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
      expect(api.cancelHold).not.toHaveBeenCalled()
    })

    it.each([
      ['el SERVIDOR truena', { status: 503, data: { message: 'Intenta más tarde' } }, true],
      ['no existe', { status: 404 }, false],
      ['se cae la red', new TypeError('Failed to fetch'), true],
    ])('el apartado es opcional: si %s, la reserva sale igual; con su número si pudo quedar (D7)', async (_caso, err, pudoQuedar) => {
      await openAppointmentForm()
      await tocarReserva()
      await apartados[0].falla(err)
      expect(mandadas()).toEqual([[detail.startsAt, undefined]])
      // Siempre lleva un número: con él, volver a tocar no crea otra cita (auditoría r2 #1).
      expect(sinConfirmar()).toEqual([pudoQuedar ? suNumero(0) : expect.stringMatching(/^c[a-z0-9]{24}$/)])
      if (!pudoQuedar) expect(sinConfirmar()[0]).not.toBe(suNumero(0))
      expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
    })

    it.each([
      ['llega', (a: Apartado) => a.llega('hold-tarde')],
      ['contesta 409', (a: Apartado) => a.falla({ status: 409, data: { message: 'Ocupado' } })],
    ])('si no contesta en 5 s, la reserva sale con su número sin confirmar; cuando después %s, la cita ya hecha se queda en pantalla', async (_caso, despues) => {
      await openAppointmentForm()
      await tocarReserva()
      await advance(4900); expect(mandadas()).toEqual([])
      await advance(200); await flush()
      expect(mandadas()).toEqual([[detail.startsAt, undefined]])
      expect(sinConfirmar()).toEqual([suNumero(0)])
      const paso = state.step.value
      await despues(apartados[0])
      expect(state.step.value).toBe(paso)
      expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
      expect(state.toastMessage.value).toBeNull()
      expect(state.slotHoldToken.value).toBeNull()
      if (_caso === 'llega') expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['studio-a', 'hold-tarde']])
    })

    it('cambió de hora: el apartado viejo se suelta al llegar y nunca viaja con la hora nueva', async () => {
      await openAppointmentForm()
      await regresar(); await elegir(/10:30/)
      expect(apartados.map(a => a.startsAt)).toEqual([detail.startsAt, LAS_10_30.startsAt])
      await tocarReserva()
      await apartados[0].llega('hold-10')
      expect(sueltos()).toEqual([suNumero(0), 'hold-10'])
      expect(mandadas()).toEqual([])
      await apartados[1].llega('hold-10-30')
      expect(mandadas()).toEqual([[LAS_10_30.startsAt, 'hold-10-30']])
    })

    it('cambió de hora y el apartado nuevo ya llegó: no espera al viejo, que se suelta cuando llegue', async () => {
      await openAppointmentForm()
      await regresar(); await elegir(/10:30/)
      await tocarReserva()
      await apartados[1].llega('hold-10-30')
      expect(mandadas()).toEqual([[LAS_10_30.startsAt, 'hold-10-30']])
      await apartados[0].llega('hold-10')
      expect(sueltos()).toEqual([suNumero(0), 'hold-10'])
      expect(state.slotHoldToken.value).toBeNull()
      expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
    })

    it('el apartado viejo llega mientras elige y soltarlo falla cuando ya eligió otra hora: tampoco viaja con la nueva', async () => {
      let noSeSuelta!: (err: unknown) => void
      vi.mocked(api.cancelHold).mockImplementationOnce(() => new Promise((_, no) => { noSeSuelta = no }))
      await openAppointmentForm()
      await regresar(); await apartados[0].llega('hold-10')
      await elegir(/10:30/)
      await act(async () => noSeSuelta(new TypeError('Failed to fetch'))); await flush()
      await apartados[1].falla(new TypeError('Failed to fetch'))
      await tocarReserva()
      expect(mandadas()).toEqual([[LAS_10_30.startsAt, undefined]])
    })

    it('cambió a una hora que se encima con la anterior: el 409 puede ser de su propio apartado viejo; no la saca y reserva al soltarlo', async () => {
      await openAppointmentForm()
      await regresar(); await elegir(/10:30/)
      await apartados[1].falla({ status: 409, data: { message: 'Ese horario acaba de ocuparse' } })
      expect(state.toastMessage.value).toBeNull()
      await tocarReserva()
      expect(mandadas()).toEqual([])
      await apartados[0].llega('hold-10')
      expect(sueltos()).toEqual([suNumero(0), 'hold-10'])
      expect(mandadas()).toEqual([[LAS_10_30.startsAt, undefined]])
    })

    // hz:a71fa74a:D7: la página escoge el número antes de pedirlo; si la respuesta se pierde, sigue sabiendo cuál es el suyo.
    describe('se pierde la respuesta del apartado', () => {
      it('cada apartado lleva su propio número (cuid v1); con el confirmado, la reserva manda `holdId` y nada sin confirmar', async () => {
        await openAppointmentForm()
        await regresar(); await elegir(/10:30/)
        expect(suNumero(0)).toMatch(/^c[a-z0-9]{24}$/)
        expect(suNumero(1)).toMatch(/^c[a-z0-9]{24}$/)
        expect(suNumero(1)).not.toBe(suNumero(0))
        await apartados[1].llega(suNumero(1))
        await tocarReserva()
        expect(mandadas()).toEqual([[LAS_10_30.startsAt, suNumero(1)]])
        expect(sinConfirmar()).toEqual([undefined])
      })

      it('la respuesta llega mientras la reserva ya va con ese número: no lo suelta', async () => {
        vi.mocked(api.createReservation).mockImplementation(() => new Promise(() => {}))
        await openAppointmentForm()
        await tocarReserva()
        await advance(5100); await flush()
        expect(sinConfirmar()).toEqual([suNumero(0)])
        await apartados[0].llega(suNumero(0))
        expect(api.cancelHold).not.toHaveBeenCalled()
        expect(state.slotHoldToken.value).toBe(suNumero(0))
      })

      it('regresa a los horarios: lo suelta por su número y el siguiente sale sin él', async () => {
        await openAppointmentForm()
        await apartados[0].falla(new TypeError('Failed to fetch'))
        expect(state.toastMessage.value).toBeNull()
        await regresar()
        expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['studio-a', suNumero(0)]])
        await elegir(/10:30/)
        await apartados[1].llega('hold-10-30')
        await tocarReserva()
        expect(mandadas()).toEqual([[LAS_10_30.startsAt, 'hold-10-30']])
      })

      it('se pierde cuando ya regresó: lo suelta callado', async () => {
        await openAppointmentForm()
        await regresar()
        await apartados[0].falla(new TypeError('Failed to fetch'))
        // Al regresar y otra vez al perderse: el primero pudo llegar al SERVIDOR antes que el apartado.
        expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['studio-a', suNumero(0)], ['studio-a', suNumero(0)]])
        expect(state.toastMessage.value).toBeNull()
        expect(state.slotHoldToken.value).toBeNull()
      })

      it('nunca contesta y ella ya eligió otra hora: suelta el viejo al momento, sin esperar su respuesta', async () => {
        await openAppointmentForm()
        await regresar(); await elegir(/10:30/)
        expect(sueltos()).toEqual([suNumero(0)])
      })

      it('cierra la página con el apartado en camino: también lo suelta', async () => {
        const salida = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
        vi.mocked(api.holdReleaseUrl).mockImplementation((slug, id) => `https://api/${slug}/${id}`)
        await openAppointmentForm()
        window.dispatchEvent(new Event('pagehide'))
        expect(salida).toHaveBeenCalledWith(`https://api/studio-a/${suNumero(0)}`, { method: 'DELETE', keepalive: true })
        salida.mockRestore()
      })
    })

    it('regresó y volvió a elegir la misma hora: suelta el de antes y pide otro; reserva con el nuevo', async () => {
      await openAppointmentForm()
      await regresar(); await elegir(/10:00/)
      expect(apartados).toHaveLength(2)
      expect(suNumero(1)).not.toBe(suNumero(0))
      await tocarReserva()
      await apartados[0].llega(suNumero(0))
      await apartados[1].llega(suNumero(1))
      expect(mandadas()).toEqual([[detail.startsAt, suNumero(1)]])
      expect(vi.mocked(api.cancelHold).mock.calls.every(c => c[1] === suNumero(0))).toBe(true)
    })

    // Auditoría r2.
    it('un restaurante sin servicios: no pide apartado ni sale aviso rojo; si se pierde la respuesta, vuelve a tocar con el MISMO número y la siguiente reserva lleva otro', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [] })
      vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      await openAppointmentForm()
      expect(api.createHold).not.toHaveBeenCalled()
      expect(state.toastMessage.value).toBeNull()
      await tocarReserva()
      fireEvent.click(boton()); await flush()
      const [uno, dos] = sinConfirmar()
      expect(uno).toMatch(/^c[a-z0-9]{24}$/)
      expect(dos).toBe(uno)
      expect(mandadas()).toEqual([[detail.startsAt, undefined], [detail.startsAt, undefined]])
      expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
    })

    it('un restaurante: sin saber si quedó, sus datos no se editan y el reintento es la misma mesa, con el mismo número (hz:341cde6e:D1)', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [] })
      vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
      await openAppointmentForm()
      await tocarReserva()
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5587654321' } })
      fireEvent.click(boton()); await flush()
      fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: '6' } })
      fireEvent.click(boton()); await flush()
      const [uno, dos, tres] = sinConfirmar()
      expect([dos, tres]).toEqual([uno, uno])
      expect(vi.mocked(api.createReservation).mock.calls.map(c => [c[1].guestPhone, c[1].partySize])).toEqual(Array(3).fill(['5512345678', 1]))
      expect((screen.getByLabelText(/personas/i).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true)
    })

    // hz:0f02ba7c:D5: el SERVIDOR le contesta la misma reserva con la página de pago del PRIMER envío, que regresa con la marca de ése.
    it.each([
      ['con su apartado confirmado', venue, true],
      ['sin apartado (una mesa)', { ...venue, products: [] }, false],
    ])('se perdió la respuesta y vuelve a tocar, %s: manda la MISMA marca de regreso y es la que guarda para cuando vuelva de pagar', async (_caso, info, conApartado) => {
      vi.mocked(api.getVenueInfo).mockResolvedValue(info as any)
      vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ ...LISTA, status: 'PENDING', checkoutUrl: '#pagar-d5' } as any)
      await openAppointmentForm()
      if (conApartado) await apartados[0].llega(suNumero(0))
      await tocarReserva()
      fireEvent.click(boton()); await flush()
      const [uno, dos] = marcas()
      expect(uno).toMatch(/^[a-z0-9]{4,}$/)
      expect(dos).toBe(uno)
      expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!).ref).toBe(uno)
      window.history.replaceState({}, '', window.location.pathname)
    })

    it('sin saber si quedó, el reintento es el mismo intento y lleva la misma marca de regreso (hz:0f02ba7c:D5, hz:341cde6e:D1)', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [] })
      vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
      await openAppointmentForm()
      await tocarReserva()
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5587654321' } })
      fireEvent.click(boton()); await flush()
      fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: '6' } })
      fireEvent.click(boton()); await flush()
      const [uno, dos, tres] = marcas()
      expect(uno).toMatch(/^[a-z0-9]{4,}$/)
      expect([dos, tres]).toEqual([uno, uno])
    })

    it('cambió las personas y se arrepintió, con su apartado: vuelve a mandar la marca del primer envío, igual que su número (auditoría W1 r1 #1)', async () => {
      vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
      await openAppointmentForm()
      await apartados[0].llega(suNumero(0))
      await tocarReserva()
      for (const personas of ['2', '1']) {
        fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: personas } })
        fireEvent.click(boton()); await flush()
      }
      expect(mandadas().map(m => m[1])).toEqual([suNumero(0), suNumero(0), suNumero(0)])
      expect(marcas()[2]).toBe(marcas()[0])
    })

    it('la hora ya no estaba (409) y reserva la misma otra vez: es otra reserva y lleva otra marca (hz:0f02ba7c:D5)', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [] })
      vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 409, data: { message: 'Ocupado' } })
      await openAppointmentForm()
      await tocarReserva()
      await elegir(/10:00/)
      await tocarReserva()
      expect(marcas()).toHaveLength(2)
      expect(marcas()[1]).not.toBe(marcas()[0])
    })

    it('se va a pagar el anticipo: suelta el apartado que pudo llegar tarde (el de la cita por pagar no lo toca el SERVIDOR)', async () => {
      const salida = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
      vi.mocked(api.holdReleaseUrl).mockImplementation((slug, id) => `https://api/${slug}/${id}`)
      vi.mocked(api.createReservation).mockResolvedValue({ ...LISTA, status: 'PENDING', checkoutUrl: '#pagar-d7' } as any)
      await openAppointmentForm()
      await tocarReserva()
      await apartados[0].falla(new TypeError('Failed to fetch'))
      expect(window.location.hash).toBe('#pagar-d7')
      window.dispatchEvent(new Event('pagehide'))
      expect(salida).toHaveBeenCalledWith(`https://api/studio-a/${suNumero(0)}`, { method: 'DELETE', keepalive: true })
      salida.mockRestore()
      window.history.replaceState({}, '', window.location.pathname)
    })

    it('elige otro día y su lista no llega: no se quedan las horas del día anterior', async () => {
      await openAppointmentForm()
      await regresar()
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      vi.mocked(api.getAvailability).mockImplementation(() => new Promise(() => {}))
      fireEvent.click(screen.getByRole('button', { name: '9 de octubre de 2026' })); await flush()
      expect(state.selectedDate.value).toBe('2026-10-09')
      expect(screen.queryByRole('button', { name: /10:00/ })).toBeNull()
    })

    // Auditoría r1 #1 y #4.
    describe('regresa a los horarios con el apartado en camino', () => {
      const listas = () => vi.mocked(api.getAvailability).mock.calls.length

      it('lo suelta al regresar, sin esperar su respuesta, y vuelve a pedir los horarios cuando ya quedó suelto', async () => {
        let suelto!: () => void
        vi.mocked(api.cancelHold).mockImplementationOnce(() => new Promise(ok => { suelto = ok }))
        await openAppointmentForm()
        const antes = listas()
        await regresar()
        expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['studio-a', suNumero(0)]])
        expect(listas()).toBe(antes + 1) // ésta todavía puede traer su hora ocupada por ella misma
        await act(async () => suelto()); await flush()
        expect(listas()).toBe(antes + 2)
        expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      })

      it('la lista pedida antes de soltarlo llega al último: no pisa a la buena', async () => {
        await openAppointmentForm()
        let vieja!: (r: any) => void
        vi.mocked(api.getAvailability).mockImplementationOnce(() => new Promise(ok => { vieja = ok }))
        await regresar()
        await act(async () => vieja({ date: '2026-10-08', slots: [{ ...LAS_10_30, available: true }] })); await flush()
        expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      })

      it('no se pudo soltar: lo intenta otra vez con el siguiente apartado y antes de reservar', async () => {
        vi.mocked(api.cancelHold).mockRejectedValue(new TypeError('Failed to fetch'))
        await openAppointmentForm()
        await regresar()
        await apartados[0].falla(new TypeError('Failed to fetch'))
        expect(state.toastMessage.value).toBeNull()
        await elegir(/10:30/)
        await apartados[1].falla({ status: 409, data: { message: 'Ocupado' } }) // el suyo de las 10:00 se encima
        const intentos = vi.mocked(api.cancelHold).mock.calls.length
        expect(intentos).toBeGreaterThanOrEqual(3)
        vi.mocked(api.cancelHold).mockResolvedValue(undefined)
        await tocarReserva()
        expect(vi.mocked(api.cancelHold).mock.calls.slice(intentos)).toEqual([['studio-a', suNumero(0)]])
        expect(mandadas()).toEqual([[LAS_10_30.startsAt, undefined]])
        expect(state.bookingResult.value?.confirmationCode).toBe('NEW-A')
      })

      it('cierra la página con uno sin soltar: también lo suelta', async () => {
        const salida = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
        vi.mocked(api.holdReleaseUrl).mockImplementation((slug, id) => `https://api/${slug}/${id}`)
        vi.mocked(api.cancelHold).mockRejectedValue(new TypeError('Failed to fetch'))
        await openAppointmentForm()
        await regresar()
        window.dispatchEvent(new Event('pagehide'))
        expect(salida).toHaveBeenCalledWith(`https://api/studio-a/${suNumero(0)}`, { method: 'DELETE', keepalive: true })
        salida.mockRestore()
      })
    })

    it.each([
      ['otra clienta la tomó (409)', { status: 409, data: { message: 'Ocupado' } }, 'Este horario ya no está disponible. Por favor elige otro horario.'],
      ['cambió la duración del servicio', { status: 409, data: { code: 'APPOINTMENT_WINDOW_CHANGED' } }, null],
    ])('si mientras espera %s, no manda la reserva y vuelve a los horarios', async (_caso, err, aviso) => {
      await openAppointmentForm()
      await tocarReserva()
      await apartados[0].falla(err)
      expect(mandadas()).toEqual([])
      expect(state.selectedSlot.value).toBeNull()
      expect(state.isLoading.value).toBe(false)
      if (aviso) expect(state.toastMessage.value?.text).toBe(aviso)
      expect(screen.getByRole('button', { name: /10:30/ })).toBeTruthy()
    })
  })

  it('blocks a first submit whose hold expired between timer ticks and restores its draft', async () => {
    const expiry = Date.now() + 2000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'already-expired', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Vencida' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    vi.setSystemTime(expiry + 1) // no interval tick before the click
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(state.selectedSlot.value).toBeNull()
    const freshExpiry = Date.now() + 600000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'fresh-first', expiresAt: new Date(freshExpiry).toISOString(), ttlSeconds: 600 })
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Vencida')
    expect(state.slotHoldExpiresAt.value).toBe(freshExpiry)
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('keeps an expired hold blocked when release fails and recovers through the existing retry', async () => {
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    const expiry = Date.now() + 2000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'release-failure', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(undefined)
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Liberación' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    await advance(2000); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    await act(async () => reject({ status: 400, data: { message: 'Datos incorrectos al vencer' } })); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(state.slotHoldToken.value).toBe('release-failure')
    expect(state.slotHoldExpiresAt.value).toBe(expiry)
    expect(state.selectedSlot.value).not.toBeNull()
    expect(screen.getByText('Datos incorrectos al vencer')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement).disabled).toBe(true)
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    fireEvent.submit((screen.getByLabelText(/Nombre/) as HTMLInputElement).form!); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(2)
    expect(state.selectedSlot.value).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('Datos incorrectos al vencer')
    const freshExpiry = Date.now() + 600000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'release-recovered', expiresAt: new Date(freshExpiry).toISOString(), ttlSeconds: 600 })
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Liberación')
    expect(state.slotHoldToken.value).toBe('release-recovered')
  })

  it.each(['conflict', 'window', 'pending-approval', 'rejected-approval'] as const)('preserves the existing error transition after a pending expiry: %s', async kind => {
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'special-error', expiresAt: new Date(Date.now() + 2000).toISOString(), ttlSeconds: 2 })
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Respuesta' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    const availabilityReads = vi.mocked(api.getAvailability).mock.calls.length
    const venueReads = vi.mocked(api.getVenueInfo).mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    await advance(2000); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    const code = kind === 'window' ? 'APPOINTMENT_WINDOW_CHANGED'
      : kind === 'pending-approval' ? 'CUSTOMER_APPROVAL_PENDING' : 'CUSTOMER_APPROVAL_REJECTED'
    await act(async () => reject(kind === 'conflict' ? { status: 409, data: {} } : { status: 403, data: { code } })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    if (kind === 'conflict' || kind === 'window') {
      expect(api.cancelHold).toHaveBeenCalledTimes(1)
      expect(state.selectedSlot.value).toBeNull()
      expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads + 1)
      expect(api.getVenueInfo).toHaveBeenCalledTimes(venueReads + (kind === 'window' ? 1 : 0))
    } else {
      expect(api.cancelHold).not.toHaveBeenCalled()
      expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads)
      expect(state.bookingAccess.value).toMatchObject({ canCreateReservation: false, blockedBy: 'APPROVAL', status: kind === 'pending-approval' ? 'PENDING' : 'REJECTED' })
      expect(screen.queryByLabelText(/Nombre/)).toBeNull()
    }
  })

  it('coalesces expiration and an expired submit while releasing the hold', async () => {
    const expiry = Date.now() + 2000
    vi.mocked(api.createHold).mockResolvedValueOnce({ holdId: 'release-pending', expiresAt: new Date(expiry).toISOString(), ttlSeconds: 2 })
    let release!: () => void
    vi.mocked(api.cancelHold).mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    await openAppointmentForm()
    const name = screen.getByLabelText(/Nombre/) as HTMLInputElement
    fireEvent.input(name, { target: { value: 'Ana Sin Duplicar' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    const availabilityReads = vi.mocked(api.getAvailability).mock.calls.length
    await advance(2000); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    fireEvent.submit(name.form!); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' })); await flush()
    expect(api.cancelHold).toHaveBeenCalledTimes(1)
    expect(api.createReservation).not.toHaveBeenCalled()
    await act(async () => release()); await flush()
    expect(state.selectedSlot.value).toBeNull()
    expect(api.getAvailability).toHaveBeenCalledTimes(availabilityReads + 1)
  })

  it('D687: un rechazo del SERVIDOR sale UNA vez (el aviso que se queda, sin el toast repetido) y se lleva a la vista', async () => {
    const MSG = 'Ya tienes un lugar en esta clase con tu Ilimitado.'
    const scroll = vi.fn()
    try {
      vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 400, data: { code: 'CREDIT_UNLIMITED_SAME_CLASS', message: MSG } })
      await openAppointmentForm()
      Element.prototype.scrollIntoView = scroll
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
      expect(screen.getAllByText(MSG)).toHaveLength(1)
      expect(screen.getByRole('alert').textContent).toBe(MSG)
      expect(state.toastMessage.value).toBeNull()
      expect(scroll.mock.contexts).toEqual([screen.getByRole('alert')])
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('retains the mounted draft during failure and retries once with the correction', async () => {
    let reject!: (reason: unknown) => void
    vi.mocked(api.createReservation).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    await openAppointmentForm()
    const name = screen.getByLabelText(/Nombre/) as HTMLInputElement
    fireEvent.input(name, { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.input(screen.getByLabelText(/Correo/), { target: { value: 'ana@example.test' } })
    fireEvent.input(screen.getByLabelText(/Peticiones/), { target: { value: 'Necesito acceso' } })
    const button = screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement
    fireEvent.click(button); await flush()
    expect(screen.getByLabelText(/Nombre/)).toBe(name)
    expect(button.disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: /Mi cuenta/i }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.submit(name.form!); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    await act(async () => reject({ status: 400, data: { message: 'Corrige tus datos' } })); await flush()
    expect(screen.getByRole('alert').textContent).toContain('Corrige tus datos')
    await advance(5000)
    expect(screen.getByRole('alert').textContent).toContain('Corrige tus datos')
    expect((screen.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).disabled).toBe(false)
    expect(name.value).toBe('Ana Prueba')
    expect((screen.getByLabelText(/Correo/) as HTMLInputElement).value).toBe('ana@example.test')
    expect((screen.getByLabelText(/Peticiones/) as HTMLTextAreaElement).value).toBe('Necesito acceso')
    fireEvent.input(name, { target: { value: 'Ana Corregida' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(2)
    expect(vi.mocked(api.createReservation).mock.calls[1][1]).toMatchObject({ guestName: 'Ana Corregida', guestEmail: 'ana@example.test', specialRequests: 'Necesito acceso' })
  })

  it('management → a new class opens «Confirma tu reserva» (no countdown) and submits without manage', async () => {
    vi.useRealTimers()
    const settle = () => new Promise(resolve => setTimeout(resolve, 150))
    const classVenue: PublicVenueInfo = { ...venue, products: [{ ...venue.products[0], id: 'class-a', name: 'Clase propia', type: 'CLASS' }, { ...venue.products[0], id: 'class-b', name: 'Otra clase', type: 'CLASS' }, venue.products[0]] }
    vi.mocked(api.getVenueInfo).mockResolvedValue(classVenue)
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail, status: 'PENDING', depositStatus: 'PENDING' })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
      classSessionId: 'session-new', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2,
    }] })
    window.history.replaceState({}, '', '/studio-a/classes?manage=url-secret&campaign=fall')
    // A previous form's visual retention is expired when opening management.
    state.slotHoldExpiresAt.value = Date.now() - 1000
    await import('../widget')
    const container = document.createElement('avoqado-booking')
    for (const [key, value] of Object.entries({ venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', 'flow-type': 'classes', 'hide-chat-fab': 'true' })) container.setAttribute(key, value)
    document.body.append(container)
    const view = within(container.shadowRoot!.querySelector('.avq-root') as HTMLElement)
    try {
      await settle()
      expect(view.getByText('OWN-A')).toBeTruthy()
      ;(view.getByRole('button', { name: 'Hacer una Nueva Reservación' }) as HTMLButtonElement).click(); await settle()
      ;(view.getByRole('button', { name: /Clase propia.*11:00/ }) as HTMLButtonElement).click(); await settle()
      ;(view.getByRole('button', { name: 'Reservar' }) as HTMLButtonElement).click()
      await settle()
      // Una clase no se aparta: ni el reloj de antes ni el apartado vencido de un formulario anterior la frenan (Task 13).
      expect(view.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
      expect(container.shadowRoot!.textContent).not.toMatch(/para confirmar/)
      const button = view.getByRole('button', { name: 'Confirmar reserva' }) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      ;(view.getByRole('button', { name: 'Atrás' }) as HTMLButtonElement).click(); await settle()
      ;(view.getByRole('button', { name: /Clase propia.*11:00/ }) as HTMLButtonElement).click(); await settle()
      ;(view.getByRole('button', { name: 'Reservar' }) as HTMLButtonElement).click(); await settle()
      expect(api.createReservation).not.toHaveBeenCalled()
      fireEvent.input(view.getByLabelText(/Nombre/), { target: { value: 'Ana Clase' } })
      fireEvent.input(view.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      ;(view.getByRole('button', { name: 'Confirmar reserva' }) as HTMLButtonElement).click(); await settle()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(api.createHold).not.toHaveBeenCalled()
      const body = vi.mocked(api.createReservation).mock.calls[0][1]
      expect(body.classSessionId).toBe('session-new')
      for (const url of [body.successUrl, body.cancelUrl]) {
        expect(new URL(url!).searchParams.has('manage')).toBe(false)
        expect(new URL(url!).searchParams.get('campaign')).toBe('fall')
      }
    } finally { container.remove() }
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); resetSignals() })

describe('BookingFlow deposit return through mounted components', () => {
  it.each([
    ['es', 'Jueves, 8 de octubre de 2026', '10:00 a.m. - 11:00 a.m.'],
    ['en', 'Thursday, October 8, 2026', '10:00 AM - 11:00 AM'],
  ] as const)('passes widget %s locale into the managed reservation', async (locale, date, time) => {
    window.history.replaceState({}, '', '?manage=url-secret')
    render(<BookingFlow props={props('studio-a', locale)} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy()
    expect(screen.getByText(date)).toBeTruthy()
    expect(screen.getByText(time)).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(1)
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it.each(['success', 'cancelled'])('recovers owned legacy storage on %s without confirming from URL', async flag => {
    sessionStorage.setItem('avq:pendingReservation', JSON.stringify(saved))
    window.history.replaceState({}, '', `?avq_payment=${flag}&publicCampaign=fall`)
    const p = props(); const confirmed = vi.fn(); p.hostElement.addEventListener('avoqado:confirmed', confirmed)
    render(<BookingFlow props={p} />); await flush()
    expect(api.getReservation).toHaveBeenCalledWith('studio-a', 'stored-a', expect.any(AbortSignal))
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(screen.getByText('Pago recibido')).toBeTruthy()
    // D683: la referencia pasa a su llave del negocio y recuerda cómo regresó de Stripe (para que recargar diga lo mismo).
    expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!)).toEqual({ ...saved, outcome: flag })
    expect(window.location.search).toBe('?publicCampaign=fall'); expect(confirmed).not.toHaveBeenCalled()
  })
  it('persists the saved reference across reload and clears only on an explicit back click', async () => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(saved)); window.history.replaceState({}, '', '?avq_payment=success')
    const first = render(<BookingFlow props={props()} />); await flush(); first.unmount(); resetSignals()
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(api.getReservation).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: 'Hacer una Nueva Reservación' })); await flush()
    expect(sessionStorage.getItem('avq:pendingReservation:studio-a')).toBeNull()
    expect(screen.queryByText('OWN-A')).toBeNull()
  })
  it.each(['success', 'cancelled'])('a foreign legacy venue leaves storage and %s params untouched', async flag => {
    const other = JSON.stringify({ ...saved, venue: 'studio-b', cancelSecret: 'stored-b' })
    sessionStorage.setItem('avq:pendingReservation', other); window.history.replaceState({}, '', `?avq_payment=${flag}`)
    render(<BookingFlow props={props()} />); await flush()
    expect(api.getReservation).not.toHaveBeenCalled(); expect(sessionStorage.getItem('avq:pendingReservation')).toBe(other)
    expect(window.location.search).toBe(`?avq_payment=${flag}`)
    expect(screen.getByText('No pudimos recuperar esta reserva en este navegador. Si ya pagaste, no vuelvas a pagar: busca tu confirmación o contacta al negocio')).toBeTruthy()
  })
  it('another venue mounted first cannot consume or query the owner reference', async () => {
    sessionStorage.setItem('avq:pendingReservation', JSON.stringify(saved)); window.history.replaceState({}, '', '?avq_payment=success')
    const b = render(<BookingFlow props={props('studio-b')} />); await flush()
    expect(api.getReservation).not.toHaveBeenCalled(); expect(window.location.search).toBe('?avq_payment=success')
    const a = render(<BookingFlow props={props()} />); await flush()
    expect(within(a.container as HTMLElement).getByText('OWN-A')).toBeTruthy()
    expect(vi.mocked(api.getReservation).mock.calls.every(([slug, secret]) => slug === 'studio-a' && secret === 'stored-a')).toBe(true)
    expect(within(b.container as HTMLElement).queryByText('OWN-A')).toBeNull()
  })
  it.each(['missing', 'corrupt', 'corrupt-scoped', 'wrong-shape', 'blocked'])('%s storage keeps a persistent neutral notice and cannot use a URL secret', async mode => {
    if (mode === 'corrupt') sessionStorage.setItem('avq:pendingReservation', '{broken')
    if (mode === 'corrupt-scoped') sessionStorage.setItem('avq:pendingReservation:studio-a', '{broken')
    if (mode === 'wrong-shape') sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify({ venue: 'studio-a', cancelSecret: 123, confirmationCode: 'BAD' }))
    if (mode === 'blocked') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked') })
    window.history.replaceState({}, '', '?avq_payment=success&manage=url-secret')
    render(<BookingFlow props={props()} />); await flush(); await advance(5000)
    expect(screen.getByText('No pudimos recuperar esta reserva en este navegador. Si ya pagaste, no vuelvas a pagar: busca tu confirmación o contacta al negocio')).toBeTruthy()
    expect(api.getReservation).not.toHaveBeenCalled(); expect(window.location.search).toContain('avq_payment=success')
    expect(window.location.search).toContain('manage=url-secret')
    expect(screen.queryByText(/correo|WhatsApp|sin cargo|Pago recibido/i)).toBeNull()
  })
  it.each([
    ['guardada en el navegador', false], ['con el almacenamiento bloqueado', true],
  ])('hz:0e9fdf20:D1: vuelve de pagar su anticipo con la liga del WhatsApp (%s): abre su cita una sola vez', async (_caso, bloqueado) => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify({ venue: 'studio-a', cancelSecret: 'url-secret', confirmationCode: 'OWN-A', ref: 'r-1' }))
    if (bloqueado) for (const m of ['getItem', 'setItem'] as const) vi.spyOn(Storage.prototype, m).mockImplementation(() => { throw new DOMException('blocked') })
    window.history.replaceState({}, '', '/studio-a?manage=url-secret&avq_payment=success&avq_ref=r-1')
    const p = props()
    render(<BookingFlow props={p} />)
    p.hostElement.dispatchEvent(new CustomEvent('_avq_show_manage', { detail: { cancelSecret: 'url-secret' } })) // index.html también la pide
    await flush()
    expect(screen.getAllByText('OWN-A')).toHaveLength(1)
    expect(api.getReservation).toHaveBeenCalledTimes(1)
    expect(api.getReservation).toHaveBeenCalledWith('studio-a', 'url-secret', expect.any(AbortSignal))
    expect(screen.queryByText(/No pudimos recuperar esta reserva/)).toBeNull()
    expect(window.location.search).toBe('?manage=url-secret') // recargar abre la cita sin repetir la vuelta
  })
  describe('hz:0e9fdf20:D1: dos ligas en la misma pestaña', () => {
    const porPagar = (secreto: string) => ({
      ...detail, confirmationCode: secreto, depositStatus: 'PENDING', depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null },
    }) as PublicReservationDetail
    async function abrir(url: string, ficha = porPagar) {
      cleanup(); resetSignals(); vi.mocked(api.getReservation).mockClear()
      vi.mocked(api.getReservation).mockImplementation(async (_slug, secreto) => ficha(secreto))
      window.history.replaceState({}, '', url)
      render(<BookingFlow props={props()} />); await flush()
    }
    it('paga el anticipo de A y abre la liga de B: abre B, sin el aviso de A; recargar la vuelta de A sigue abriendo A', async () => {
      savePendingReservation('studio-a', { cancelSecret: 'cita-a', confirmationCode: 'cita-a', ref: 'r-a', anticipo: true })
      await abrir('/studio-a?manage=cita-a&avq_payment=success&avq_ref=r-a')
      expect(screen.getByText('cita-a')).toBeTruthy()
      await abrir('/studio-a?manage=cita-a')
      expect(screen.getByText('cita-a')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe('Estamos confirmando tu pago…')
      await abrir('/studio-a?manage=cita-b')
      expect(screen.getByText('cita-b')).toBeTruthy()
      expect(vi.mocked(api.getReservation).mock.calls.map(c => c[1])).toEqual(['cita-b'])
      expect(screen.getByRole('status').textContent).toContain('Falta tu anticipo')
    })
    // Desde «Mi cuenta» la dirección no trae `?manage=`. El SERVIDOR entrega la MISMA liga mientras siga abierta: regresa con la
    // dirección que mandó el PRIMER toque.
    async function miCuenta() {
      const p = props()
      window.history.replaceState({}, '', '/studio-a')
      vi.mocked(api.getReservation).mockImplementation(async (_slug, x) => porPagar(x))
      render(<BookingFlow props={p} />); await flush()
      return p
    }
    async function abrirYPagar(p: WidgetProps, secreto: string) {
      await act(async () => { p.hostElement.dispatchEvent(new CustomEvent('_avq_show_manage', { detail: { cancelSecret: secreto } })) }); await flush()
      expect(screen.getByText(secreto)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Pagar anticipo · $500' })); await flush()
      return vi.mocked(api.payRequestedDeposit).mock.calls.slice(-1)[0][2]
    }
    it.each([
      ['regresó sin pagar y tocó otra vez', () => Promise.resolve({ checkoutUrl: '#pago' })],
      ['el primer toque perdió la respuesta', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('paga en el segundo intento con la liga del primero (%s): abre su cita con «Estamos confirmando»', async (_caso, primero) => {
      vi.mocked(api.payRequestedDeposit).mockImplementationOnce(primero as any).mockResolvedValue({ checkoutUrl: '#pago' })
      const { successUrl, cancelUrl } = await abrirYPagar(await miCuenta(), 'cita-a')
      if (sessionStorage.length) { await abrir(cancelUrl); expect(screen.getByRole('status').textContent).toContain('No se completó el pago') }
      fireEvent.click(screen.getByRole('button', { name: 'Pagar anticipo · $500' })); await flush()
      expect(api.payRequestedDeposit).toHaveBeenCalledTimes(2)
      await abrir(successUrl!)
      expect(screen.getByText('cita-a')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe('Estamos confirmando tu pago…')
    })
    it('dos citas desde «Mi cuenta»: la vuelta de una no abre la otra', async () => {
      vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
      const p = await miCuenta()
      const deA = await abrirYPagar(p, 'cita-a')
      const deB = await abrirYPagar(p, 'cita-b')
      await abrir(deA.successUrl!)
      expect(api.getReservation).not.toHaveBeenCalled()
      expect(screen.getByText(/No pudimos recuperar esta reserva/)).toBeTruthy()
      await abrir(deB.successUrl!)
      expect(screen.getByText('cita-b')).toBeTruthy()
    })

    // El dominio del sitio no coincide con el registrado: el SERVIDOR ignora nuestras direcciones y regresa a la liga de la cita.
    it.each([
      ['success', 'Estamos confirmando tu pago…'], ['cancelled', 'No se completó el pago. Puedes intentarlo otra vez.'],
    ])('regresa por la dirección propia del SERVIDOR (payment=%s): es la vuelta de ESA cita, aunque haya otra guardada', async (payment, texto) => {
      savePendingReservation('studio-a', { cancelSecret: 'otra', confirmationCode: 'otra' })
      await abrir(`/studio-a?manage=cita-a&payment=${payment}&reservationId=r1`)
      expect(screen.getByText('cita-a')).toBeTruthy()
      expect(screen.getByRole('status').textContent).toBe(texto)
      expect(window.location.search).toBe('?manage=cita-a&reservationId=r1')
      await advance(5_000); expect(vi.mocked(api.getReservation).mock.calls.length).toBeGreaterThan(1) // viene de pagar: sigue consultando
    })
    // hz:0f02ba7c:D8: reservó EN LÍNEA desde el sitio del negocio y el SERVIDOR no lo reconoció: vuelve igual, pero nadie le pidió un anticipo.
    it.each([
      ['pagó', 'success', 'Estamos confirmando el depósito'],
      ['regresó sin pagar', 'cancelled', 'No se completó el pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
    ])('reserva en línea que vuelve por la dirección del SERVIDOR · %s: ve SU reserva y no se le habla de un anticipo', async (_caso, payment, texto) => {
      let pagada = {}
      const enLinea = (secreto: string) => ({
        ...porPagar(secreto), status: 'PENDING', depositRequestedByStaff: false, depositPayable: { ok: false, motivo: 'NOT_REQUESTED' }, ...pagada,
      }) as PublicReservationDetail
      await abrir(`/studio-a?manage=cita-a&payment=${payment}&reservationId=r1`, enLinea)
      expect(screen.getByRole('status').textContent).toBe(texto)
      expect(screen.queryByText(/anticipo/)).toBeNull()
      await abrir(window.location.href, enLinea) // recargar dice lo mismo
      expect(screen.getByRole('status').textContent).toBe(texto)
      pagada = { status: 'CONFIRMED', depositStatus: 'PAID' }
      await advance(2_500)
      expect(screen.getByRole('status').textContent).toBe('Pago recibido')
    })
    it('volvió de A por la dirección del SERVIDOR (guardada sin marca) y luego vuelve el pago de otra reserva: no abre A', async () => {
      await abrir('/studio-a?manage=cita-a&payment=cancelled')
      expect(screen.getByText('cita-a')).toBeTruthy()
      await abrir('/studio-a?avq_payment=success&avq_ref=de-otra&payment=success')
      expect(api.getReservation).not.toHaveBeenCalled()
      expect(screen.getByText(/No pudimos recuperar esta reserva/)).toBeTruthy()
    })
    it('la vuelta con nuestras direcciones también quita `payment`, y recargar sigue diciendo lo mismo', async () => {
      savePendingReservation('studio-a', { cancelSecret: 'cita-a', confirmationCode: 'cita-a', ref: 'cita-a', anticipo: true })
      await abrir('/studio-a?manage=cita-a&avq_payment=success&avq_ref=cita-a&payment=success')
      expect(window.location.search).toBe('?manage=cita-a')
      await abrir('/studio-a?manage=cita-a')
      expect(screen.getByRole('status').textContent).toBe('Estamos confirmando tu pago…')
    })
    it.each([
      ['sin `manage`, `payment` solo no es una vuelta', '/studio-a/appointments?payment=success&reservationId=r1', undefined],
      ['la vuelta de una reserva en línea conserva `payment` en la dirección', '/studio-a/appointments?avq_payment=success&payment=success', 'cita-a'],
    ])('reserva en línea, como hoy: %s', async (_caso, url, guardada) => {
      if (guardada) savePendingReservation('studio-a', { cancelSecret: guardada, confirmationCode: guardada })
      await abrir(url)
      expect(Boolean(screen.queryByText('cita-a'))).toBe(Boolean(guardada))
      expect(window.location.search).toContain('payment=success')
      expect(screen.queryByText(/No pudimos recuperar esta reserva/)).toBeNull()
    })

    it.each([
      ['el anticipo guardado y sin `manage` en la dirección', true, '/studio-a'],
      ['una reserva en línea guardada, aunque la dirección traiga otra', undefined, '/studio-a?manage=cita-b'],
    ])('como hoy, manda la guardada: %s', async (_caso, anticipo, url) => {
      savePendingReservation('studio-a', { cancelSecret: 'cita-a', confirmationCode: 'cita-a', ref: 'r-a', anticipo })
      await abrir(url)
      expect(screen.getByText('cita-a')).toBeTruthy()
    })
  })
  it.each([
    ['abre la liga de su cita', '/studio-a?manage=cita-a'],
    ['vuelve de pagar su anticipo', '/studio-a?manage=cita-a&avq_payment=success&avq_ref=cita-a'],
  ])('hz:0e9fdf20:D1: %s con mala señal y falla la lectura del negocio: «Intentar de Nuevo» la repite las veces que haga falta y llega a SU cita', async (_caso, url) => {
    vi.mocked(api.getVenueInfo).mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'))
    window.history.replaceState({}, '', url)
    render(<BookingFlow props={props()} />); await flush()
    for (const lecturas of [2, 3]) {
      expect(screen.getByText('Algo salió mal. Por favor intenta de nuevo.')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush()
      expect(api.getVenueInfo).toHaveBeenCalledTimes(lecturas)
    }
    expect(screen.getByText('OWN-A')).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(1)
    expect(api.getReservation).toHaveBeenCalledWith('studio-a', 'cita-a', expect.any(AbortSignal))
  })
  // hz:0e9fdf20:D1: el sitio abre el widget en una ventana; con la primera lectura del negocio colgada, el cliente la cierra y la vuelve a abrir.
  it.each([
    ['se corta', (fin: any) => fin.falla(new TypeError('offline'))],
    ['por fin contesta', (fin: any) => fin.llega({ ...venue })],
  ])('la lectura del negocio que quedó de la ventana cerrada %s: ni tapa la nueva ni le borra lo que ya eligió', async (_caso, termina) => {
    let fin: any
    vi.mocked(api.getVenueInfo).mockImplementationOnce(() => new Promise((llega, falla) => { fin = { llega, falla } }))
    const cerrada = render(<BookingFlow props={props()} />); await flush(); cerrada.unmount()
    await openAppointmentForm()
    const nombre = screen.getByLabelText(/Nombre/)
    await act(async () => termina(fin)); await flush()
    expect(screen.queryByText('Algo salió mal. Por favor intenta de nuevo.')).toBeNull()
    expect(screen.getByLabelText(/Nombre/)).toBe(nombre)
  })
  it('… y si la nueva sigue cargando cuando la de antes se corta: sigue «Cargando…», no una página en blanco', async () => {
    const lecturas: any[] = []
    vi.mocked(api.getVenueInfo).mockImplementation(() => new Promise((llega, falla) => { lecturas.push({ llega, falla }) }))
    const cerrada = render(<BookingFlow props={props()} />); await flush(); cerrada.unmount()
    expect(state.isLoading.value).toBe(false) // cerrada, no deja girando a otro widget de la página
    render(<BookingFlow props={props()} />); await flush()
    await act(async () => lecturas[0].falla(new TypeError('offline'))); await flush()
    expect(screen.getByText('Cargando horarios disponibles...')).toBeTruthy()
    await act(async () => lecturas[1].llega({ ...venue })); await flush()
    expect(screen.queryByText('Cargando horarios disponibles...')).toBeNull()
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
  })
  it('a return whose first read fails shows neutral financial notice and retries with a real click', async () => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(saved)); window.history.replaceState({}, '', '?avq_payment=cancelled')
    vi.mocked(api.getReservation).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(detail)
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.getByText('Volviste del pago; aún no pudimos consultar su resultado')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(screen.getByText('Pago recibido')).toBeTruthy()
  })
  it('venue load and unified auto-skip preserve recovery', async () => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(saved)); window.history.replaceState({}, '', '/studio-a?avq_payment=success')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(api.getReservation).toHaveBeenCalledTimes(1)
  })
  it.each(['es', 'en'] as const)('financial notice uses %s catalog and does not infer administrative confirmation', async locale => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(saved)); window.history.replaceState({}, '', '?avq_payment=success')
    vi.mocked(api.getReservation).mockResolvedValue({ ...detail, status: 'CONFIRMED', depositStatus: 'PENDING' })
    render(<BookingFlow props={props('studio-a', locale)} />); await flush()
    expect(screen.getByText(locale === 'es' ? 'Estamos confirmando el depósito' : 'We are confirming the deposit')).toBeTruthy()
    expect(screen.queryByText(locale === 'es' ? 'Pago recibido' : 'Payment received')).toBeNull()
  })
  it.each([false, true])('manage link → real submit strips provider URL secrets; storage write blocked=%s', async blockedWrite => {
    window.history.replaceState({}, '', '?manage=url-secret&avq_credits=old&campaign=fall#context')
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Hacer una Nueva Reservación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    if (blockedWrite) vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked') })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    const body = vi.mocked(api.createReservation).mock.calls[0][1]
    // D681: las dos ligas de regreso llevan la misma marca de esta reserva, y es la que se guarda con ella.
    const ref = new URL(body.successUrl!).searchParams.get('avq_ref')
    expect(ref).toMatch(/^[a-z0-9]{4,}$/); expect(new URL(body.cancelUrl!).searchParams.get('avq_ref')).toBe(ref)
    for (const [key, flag] of [['successUrl', 'success'], ['cancelUrl', 'cancelled']] as const) {
      const url = new URL(body[key]!); expect(url.searchParams.get('avq_payment')).toBe(flag)
      expect(url.searchParams.has('manage')).toBe(false); expect(url.searchParams.has('avq_credits')).toBe(false)
      expect(url.searchParams.get('campaign')).toBe('fall'); expect(url.hash).toBe('#context')
      expect(url.href).not.toContain('url-secret')
    }
    if (blockedWrite) expect(sessionStorage.getItem('avq:pendingReservation:studio-a')).toBeNull()
    else expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!)).toEqual({ venue: 'studio-a', cancelSecret: 'new-a', confirmationCode: 'NEW-A', ref })
    expect(sessionStorage.getItem('avq:pendingReservation')).toBeNull()
  })
})

const PAQUETE = {
  id: 'pk1', name: 'Mega Pack', price: 900, currency: 'MXN', validityDays: 30,
  items: [{ id: 'i1', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE', price: 500 }, quantity: 5 }],
}
const TEL = { tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }
const ANA = { id: 'c1', firstName: 'Ana', lastName: null, email: null as string | null, phone: '+525544422262' as string | null }
const BEA = { ...ANA, id: 'c2', firstName: 'Bea', phone: '+525599998888' }
const entra = (token: string, customer: typeof ANA) => act(async () => {
  state.bindCustomerSessionToVenue('studio-a') // lo hace `widget.ts` al montar el elemento
  guardarSesion('studio-a', { token, customer, contactos: [TEL], guardadaEn: Date.now() })
  state.entroAqui('studio-a', leerSesion('studio-a')!)
})
/** Abre la pestaña de paquetes y devuelve su «Comprar», sin tocarlo. */
async function abrirPaquetes(extra: Partial<WidgetProps> = {}) {
  vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
  vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
  window.history.replaceState({}, '', '/studio-a')
  render(<BookingFlow props={{ ...props(), flowType: 'unified', ...extra }} />); await flush()
  fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
  return screen.getByRole('button', { name: 'Comprar' })
}
/** Abre la pestaña de paquetes y toca «Comprar». */
async function comprar() {
  fireEvent.click(await abrirPaquetes()); await flush()
}

describe('Founder 18-nov («A», con WhatsApp, correo o Google): «Comprar» un paquete pide la cuenta, nunca un teléfono escrito', () => {
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a'); delete (globalThis as any).__entradaDePrueba })

  it('sin sesión: «Comprar» enseña «Entra a tu cuenta» y no pide teléfono ni prepara el pago', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    await comprar()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    expect(screen.queryByLabelText(/Teléfono/)).toBeNull()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
  })

  it('sin sesión: entra con Google (sin teléfono), ve con qué cuenta entró y SU toque en «Ir al pago» paga con su sesión', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = {
      token: 'tok-G', customer: { ...ANA, phone: null, email: 'ana@gmail.com' },
      contactos: [{ tipo: 'EMAIL', valor: 'ana@gmail.com', metodo: 'GOOGLE', probadoEn: 1 }],
    }
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago-de-ana' })
    await comprar()
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    expect(api.createPackCheckout).not.toHaveBeenCalled() // entrar no manda a pagar solo
    expect(screen.getByText('Entraste como Ana · ana@gmail.com')).toBeTruthy()
    expect(within(screen.getByRole('dialog')).getByText('Mega Pack')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
    const [, packId, data, token] = vi.mocked(api.createPackCheckout).mock.calls[0]
    expect(packId).toBe('pk1')
    expect(token).toBe('tok-G')
    expect(data.phone).toBeUndefined()
    expect(window.location.hash).toBe('#pago-de-ana')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sin sesión: cerrar la ventana no prepara nada, y entrar después por otro lado tampoco compra solo', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    await comprar()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' })); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    await entra('tok-A', ANA); await flush()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
  })

  it('con sesión de Google sin teléfono: «Comprar» va directo al pago, sin ventana', async () => {
    await entra('tok-G', { ...ANA, phone: null, email: 'ana@gmail.com' })
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago-de-ana' })
    await comprar()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-G')
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][2].phone).toBeUndefined()
    expect(window.location.hash).toBe('#pago-de-ana')
  })
})

describe('hz:79185340:D6 · lo que vio al pagar viaja con el pago (`shown`), sacado de la tarjeta que tocó', () => {
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a'); delete (globalThis as any).__entradaDePrueba })
  const shownDe = () => vi.mocked(api.createPackCheckout).mock.calls[0][2].shown
  const conPaquete = (extra: Record<string, unknown>) => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE, ...extra }] as any)
  }

  it('con sesión: precio en centavos y vigencia; sin el campo nuevo (SERVIDOR viejo) no manda startsOnFirstClass', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    await comprar()
    expect(shownDe()).toEqual({ priceCents: 90000, validityDays: 30 })
    expect('startsOnFirstClass' in shownDe()!).toBe(false)
  })

  it('hz:cf6cbc51:D5: la `version` del paquete viaja si el SERVIDOR la mandó', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    conPaquete({ version: 'v1' })
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(shownDe()).toEqual({ priceCents: 90000, validityDays: 30, version: 'v1' })
  })

  it.each([true, false])('el SERVIDOR mandó validityStartsOnFirstClass=%s: se manda tal cual', async (valor) => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE, price: 899.5, validityStartsOnFirstClass: valor }] as any)
    window.history.replaceState({}, '', '/studio-a')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(shownDe()).toEqual({ priceCents: 89950, validityDays: 30, startsOnFirstClass: valor })
  })

  it('sin sesión: entra primero y el pago sale con lo de la TARJETA que tocó, aunque la lista cambie mientras tanto', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = {
      token: 'tok-G', customer: { ...ANA, phone: null, email: 'ana@gmail.com' },
      contactos: [{ tipo: 'EMAIL', valor: 'ana@gmail.com', metodo: 'GOOGLE', probadoEn: 1 }],
    }
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago-de-ana' })
    conPaquete({ validityStartsOnFirstClass: true })
    window.history.replaceState({}, '', '/studio-a')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    // Mientras entraba, otra lista trae otro precio y otra vigencia: no es lo que ella vio.
    await act(async () => { state.creditPacks.value = [{ ...PAQUETE, price: 1000, validityDays: 60, validityStartsOnFirstClass: false } as any] })
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
    expect(shownDe()).toEqual({ priceCents: 90000, validityDays: 30, startsOnFirstClass: true })
  })

  it('409 «el paquete cambió»: dice el mensaje del SERVIDOR y vuelve a leer los paquetes (la tarjeta enseña lo nuevo)', async () => {
    await entra('tok-A', ANA)
    const MENSAJE = 'El paquete cambió. Revísalo antes de pagar.'
    vi.mocked(api.createPackCheckout).mockRejectedValue({ status: 409, data: { code: 'KIOSK_PACK_CHANGED', message: MENSAJE } })
    const boton = await abrirPaquetes()
    expect(api.getCreditPacks).toHaveBeenCalledTimes(1)
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE, price: 1000 }] as any)
    fireEvent.click(boton); await flush()
    expect(state.toastMessage.value?.text).toBe(MENSAJE)
    expect(api.getCreditPacks).toHaveBeenCalledTimes(2)
    expect(document.body.textContent).toContain('$1,000')
  })
})

const OTRO_PAGO = 'Ya estamos preparando un pago en esta página. Si no se abre, vuelve a tocar «Comprar» en un momento.'
describe('Codex r1 (paquete con cuenta): la ventana y el pago no se cruzan con otra elección, sesión o negocio', () => {
  const ENTRADA_G = {
    token: 'tok-G', customer: { ...ANA, phone: null, email: 'ana@gmail.com' },
    contactos: [{ tipo: 'EMAIL', valor: 'ana@gmail.com', metodo: 'GOOGLE', probadoEn: 1 }],
  }
  afterEach(() => {
    cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a')
    delete (globalThis as any).__entradaDePrueba; delete (globalThis as any).__onEntro
  })

  it('#1: cerró la ventana mientras se validaba su código y eligió otra vez ⇒ la entrada tardía no compra ni cierra la nueva', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    await comprar()
    const entradaVieja = (globalThis as any).__onEntro
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(screen.getByRole('dialog')).toBeTruthy()
    await act(async () => {
      guardarSesion('studio-a', { ...ENTRADA_G, guardadaEn: Date.now() } as any)
      entradaVieja(ENTRADA_G)
    }); await flush()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(state.customerToken.value).toBeNull()
  })

  it('#2: mientras se prepara el pago, otra pestaña del negocio cierra su sesión ⇒ no se abre el pago', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    borrarSesion('studio-a') // la otra pestaña
    await act(async () => { resolver({ checkoutUrl: '#pago-de-ana' }) }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('#3: el widget cambia de negocio con la ventana abierta ⇒ se cierra; y un pago en vuelo del otro negocio no se abre', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    const { rerender } = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(screen.getByRole('dialog')).toBeTruthy()
    rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('#3: un pago en vuelo de A no se abre si el widget ya enseña B', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    const { rerender } = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />); await flush()
    await act(async () => { resolver({ checkoutUrl: '#pago-de-a' }) }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('#4: página con dos negocios (la sesión activa es la de B): entra en A desde la ventana y A sí va a pagar', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = ENTRADA_G
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago-de-ana' })
    await comprar()
    await act(async () => { state.bindCustomerSessionToVenue('studio-b') }) // se montó el portal de B al final
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][0]).toBe('studio-a')
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-G')
    expect(window.location.hash).toBe('#pago-de-ana')
  })

  it('#5: entra mientras otro pago de la página sigue en vuelo ⇒ se le avisa, no se descarta en silencio', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = ENTRADA_G
    await comprar()
    state.comprandoPaquete.add('studio-a') // el pago de la sesión anterior todavía no responde
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
    expect(state.toastMessage.value?.text).toBe(OTRO_PAGO)
  })

  it('#6 y r2 #1: la sesión venció al comprar (401) ⇒ «Entra otra vez», sin «sigue sin cuenta» y sin abrir sola una ventana', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockImplementationOnce(async () => {
      state.clearCustomerSession('studio-a') // como la API real: suelta la sesión antes de lanzar el 401
      throw { status: 401, enviado: 'tok-A' }
    })
    await comprar()
    expect(state.toastMessage.value?.text).toBe('Tu sesión se cerró. Entra otra vez.')
    // Un 401 tardío no cambia el paquete de una ventana que la clienta ya abrió para otro: no abre ninguna.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('r2 #3: el widget se retira de la página con el pago en vuelo ⇒ no se abre', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    cleanup()
    await act(async () => { resolver({ checkoutUrl: '#pago-de-ana' }) }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('r2 #4: cambia de Google a correo y responden las dos ⇒ la ventana enseña la última cuenta y paga con ésa', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    await comprar()
    const entrar = (globalThis as any).__onEntro
    const CORREO = { token: 'tok-C', customer: { ...ANA, firstName: 'Ana', phone: null, email: 'ana@correo.mx' },
      contactos: [{ tipo: 'EMAIL', valor: 'ana@correo.mx', metodo: 'CODIGO', probadoEn: 1 }] }
    await act(async () => {
      guardarSesion('studio-a', { ...CORREO, guardadaEn: Date.now() } as any); entrar(CORREO)
      guardarSesion('studio-a', { ...ENTRADA_G, guardadaEn: Date.now() } as any); entrar(ENTRADA_G) // Google respondió tarde
    }); await flush()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
    expect(screen.getByText('Entraste como Ana · ana@gmail.com')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-G')
  })

  it('r2 #5: página con dos negocios y sesión en A (la activa es B) ⇒ «Comprar» de A va directo, sin pedir entrar', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago-de-ana' })
    const boton = await abrirPaquetes()
    await act(async () => { state.bindCustomerSessionToVenue('studio-b') })
    fireEvent.click(boton); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][0]).toBe('studio-a')
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-A')
  })

  it('r3 #1: con la confirmación del paquete 1 abierta elige el 2 por otro lado ⇒ la del 1 se cierra (no queda para pagarla después)', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = ENTRADA_G
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE, { ...PAQUETE, id: 'pk2', name: 'Mini Pack' }] as any)
    window.history.replaceState({}, '', '/studio-a')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[0]); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    expect(screen.getByRole('button', { name: 'Ir al pago' })).toBeTruthy()
    vi.mocked(api.createPackCheckout).mockRejectedValueOnce({ status: 400, data: { message: 'falló' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[1]); await flush() // el 2, p. ej. desde la cabecera
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][1]).toBe('pk2')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Ir al pago' })).toBeNull()
  })

  it('r3 #2: «Usar otra cuenta» en la confirmación sale de esa cuenta y vuelve a «Entra a tu cuenta»', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = ENTRADA_G
    await comprar()
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    expect(state.customerToken.value).toBe('tok-G')
    fireEvent.click(screen.getByRole('button', { name: 'Usar otra cuenta' })); await flush()
    expect(state.customerToken.value).toBeNull()
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
  })

  it('r3 #3: pago en vuelo en A, el widget va a B y regresa a A antes de la respuesta ⇒ no se abre', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    const { rerender } = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />); await flush()
    rerender(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    await act(async () => { resolver({ checkoutUrl: '#pago-de-a' }) }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('r3 #4: «Ir al pago» y otra pestaña cambia la sesión ⇒ no se abre y se le dice por qué', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    ;(globalThis as any).__entradaDePrueba = ENTRADA_G
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    fireEvent.click(screen.getByRole('button', { name: 'Simular entrar' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Ir al pago' })); await flush()
    borrarSesion('studio-a') // la otra pestaña
    await act(async () => { resolver({ checkoutUrl: '#pago' }) }); await flush()
    expect(window.location.hash).toBe('')
    expect(state.toastMessage.value?.text).toBe('Cambió la cuenta o el negocio mientras preparábamos tu pago. Vuelve a tocar «Comprar».')
  })

  it('r4 #1: el widget se retira con «Entra a tu cuenta» validando ⇒ esa entrada tardía no activa su cuenta en la página', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    await comprar()
    const entradaVieja = (globalThis as any).__onEntro
    cleanup() // la clienta salió de la sección de reservas
    await act(async () => {
      guardarSesion('studio-a', { ...ENTRADA_G, guardadaEn: Date.now() } as any)
      entradaVieja(ENTRADA_G)
    }); await flush()
    expect(state.customerToken.value).toBeNull()
  })

  it('r4 #2: la liga de A responde justo al cambiar a B, antes de que corran los efectos ⇒ no se abre', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    const { rerender } = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    await act(async () => {
      rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />)
      resolver({ checkoutUrl: '#pago-de-a' })
      await Promise.resolve(); await Promise.resolve()
    }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('r4 #4: con sesión, «Comprar» dice que se está preparando el pago y de qué paquete', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockReturnValue(new Promise(() => {}))
    await comprar()
    expect(state.toastMessage.value?.text).toBe('Preparando tu pago de Mega Pack…')
  })

  it('r5 #1: abre «Mi cuenta» mientras se valida su código ⇒ esa entrada no cuenta y al volver no hay confirmación vieja', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    await comprar()
    const entradaVieja = (globalThis as any).__onEntro
    await act(async () => { state.showPortal.value = true }); await flush()
    await act(async () => {
      guardarSesion('studio-a', { ...ENTRADA_G, guardadaEn: Date.now() } as any)
      entradaVieja(ENTRADA_G)
    }); await flush()
    expect(state.customerToken.value).toBeNull()
    await act(async () => { state.showPortal.value = false }); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('r5 #2: elegir otro paquete con la ventana abierta la abre de nuevo, en limpio (no conserva el código anterior)', async () => {
    await act(async () => { state.bindCustomerSessionToVenue('studio-a') })
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE, { ...PAQUETE, id: 'pk2', name: 'Mini Pack' }] as any)
    window.history.replaceState({}, '', '/studio-a')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[0]); await flush()
    const primera = screen.getByRole('heading', { name: 'Entra a tu cuenta' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[1]); await flush()
    expect(screen.getByRole('heading', { name: 'Entra a tu cuenta' })).not.toBe(primera) // otra ventana, no la misma con su estado
  })

  it('r5 #3: el reloj de «Preparando…» no borra el aviso del 401 que llegó después', async () => {
    await entra('tok-A', ANA)
    let rechazar: (e: unknown) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise((_, no) => { rechazar = no }))
    await comprar()
    await advance(3990)
    await act(async () => { state.clearCustomerSession('studio-a'); rechazar({ status: 401, enviado: 'tok-A' }) }); await flush()
    await advance(20); await flush()
    expect(state.toastMessage.value?.text).toBe('Tu sesión se cerró. Entra otra vez.')
  })

  it('r5 #4: el error de un pago de A no se enseña tras cambiar a B', async () => {
    await entra('tok-A', ANA)
    let rechazar: (e: unknown) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise((_, no) => { rechazar = no }))
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    const { rerender } = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />); await flush()
    state.toastMessage.value = null
    await act(async () => { rechazar({ status: 401 }) }); await flush()
    expect(state.toastMessage.value).toBeNull()
  })

  it('r5 #5: vuelve de Stripe y en la pestaña ya es OTRA cuenta ⇒ aviso neutro, sin consultar ni anunciar saldo', async () => {
    sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: 'studio-a', cliente: 'c1' })) // pagó Ana
    await entra('tok-B', BEA) // al volver, la pestaña es de Bea
    window.history.replaceState({}, '', '/studio-a?avq_credits=success')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    expect(api.getCustomerCredits).not.toHaveBeenCalled()
    expect(state.paquetePagadoEn.value).toEqual(PAGADO) // el aviso neutro, siempre el mismo
  })

  it('r6 #1: vuelve de Stripe quien ya tenía otra compra ⇒ no se le dice «ya están en tu cuenta» por una compra vieja', async () => {
    await entra('tok-A', ANA)
    sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: 'studio-a', cliente: 'c1' }))
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [{ id: 'vieja' }] } as any) // su compra de antes
    window.history.replaceState({}, '', '/studio-a?avq_credits=success')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    await advance(100); await flush()
    expect(state.paquetePagadoEn.value).toEqual(PAGADO) // el aviso neutro, siempre el mismo
  })

  it('r6 #1: el saldo del regreso de Stripe no se publica si en otra pestaña cerró su sesión mientras llegaba', async () => {
    await entra('tok-A', ANA)
    sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: 'studio-a', cliente: 'c1' }))
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    let resolver: (r: unknown) => void = () => {}
    vi.mocked(api.getCustomerCredits).mockImplementationOnce(() => new Promise(si => { resolver = si }) as any)
    window.history.replaceState({}, '', '/studio-a?avq_credits=success')
    render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
    state.customerCredits.value = null
    borrarSesion('studio-a') // la otra pestaña
    await act(async () => { resolver({ purchases: [{ id: 'nueva' }] }) }); await flush()
    expect(state.customerCredits.value).toBeNull()
  })

  it('r6 #2: el 401 de la sesión vieja no le dice «Tu sesión se cerró» a la cuenta que entró después', async () => {
    await entra('tok-A', ANA)
    let rechazar: (e: unknown) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise((_, no) => { rechazar = no }))
    await comprar()
    await entra('tok-B', BEA) // salió y entró otra persona
    state.toastMessage.value = null
    await act(async () => { rechazar({ status: 401 }) }); await flush()
    expect(state.toastMessage.value).toBeNull()
  })

  it('r7 #1: se le venció SU sesión al comprar (la API la suelta antes del error) ⇒ sí se le dice «Entra otra vez»', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockImplementationOnce(async () => {
      state.clearCustomerSession('studio-a') // lo que hace la API con un 401 antes de lanzar
      throw { status: 401, enviado: 'tok-A' }
    })
    await comprar()
    expect(state.toastMessage.value?.text).toBe('Tu sesión se cerró. Entra otra vez.')
  })

  it('r2 #6: con un pago de la página en vuelo, otro «Comprar» avisa en vez de tragarse el toque', async () => {
    await entra('tok-A', ANA)
    state.comprandoPaquete.add('studio-a') // p. ej. el de «Mi cuenta»
    await comprar()
    expect(api.createPackCheckout).not.toHaveBeenCalled()
    expect(state.toastMessage.value?.text).toBe(OTRO_PAGO)
  })
})

describe('D656: el pago de un paquete se prepara una sola vez, y sólo para quien sigue en sesión', () => {
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a') })

  it('P3: dos toques antes de que el botón se repinte ⇒ UNA sola petición de pago', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockReturnValue(new Promise(() => {}))
    const boton = await abrirPaquetes()
    await act(async () => { boton.click(); boton.click() }); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
  })

  it('P3: tras un fallo, el segundo toque sí prepara el pago y la clienta va a pagar', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout)
      .mockRejectedValueOnce({ status: 400, data: { message: 'Sin pagos en línea' } })
      .mockResolvedValueOnce({ checkoutUrl: '#pago' })
    await comprar()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(2)
    expect(window.location.hash).toBe('#pago')
  })

  it('P2: Ana compra con sesión, entra Bea y llega tarde la respuesta EXITOSA de Ana ⇒ no se abre su pago', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-A')
    await entra('tok-B', BEA)
    await act(async () => { resolver({ checkoutUrl: '#pago-de-ana' }) }); await flush()
    expect(window.location.hash).toBe('')
  })

  it('P2: renovar la sesión de Ana (otro token, misma clienta) no cancela su compra', async () => {
    await entra('tok-A', ANA)
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    await entra('tok-A2', ANA)
    await act(async () => { resolver({ checkoutUrl: '#pago-de-ana' }) }); await flush()
    expect(window.location.hash).toBe('#pago-de-ana')
  })

  it('codex-r1 #2: sesión vieja sin ficha que se completa mientras se prepara el pago ⇒ sí va a pagar', async () => {
    let ficha: (d: unknown) => void = () => {}
    vi.mocked(api.getCustomerPortal).mockImplementation(() => new Promise(si => { ficha = si }) as any)
    await act(async () => {
      state.bindCustomerSessionToVenue('studio-a')
      // Una sesión de antes (sólo el token de reservas, sin la ficha guardada): la ficha se completa al leer «Mi cuenta». Vive en lo
      // guardado de antes (`avq_customer_token:<negocio>`), que es lo que la página vuelve a mirar antes de abrir el pago.
      localStorage.setItem('avq_customer_token:studio-a', 'tok-viejo')
      fijarPagina('studio-a', 'reservas', { token: 'tok-viejo', identidad: 'hoy:reservas|tok-viejo', datos: null })
    })
    let resolver: (r: { checkoutUrl: string }) => void = () => {}
    vi.mocked(api.createPackCheckout).mockImplementationOnce(() => new Promise(si => { resolver = si }))
    await comprar()
    expect(vi.mocked(api.createPackCheckout).mock.calls[0][3]).toBe('tok-viejo')
    await act(async () => { ficha({ customer: { ...ANA, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] }, reservations: { upcoming: [], past: [] } }) }); await flush()
    expect(state.customerInfo.value?.id).toBe('c1')
    await act(async () => { resolver({ checkoutUrl: '#pago-de-ana' }) }); await flush()
    expect(window.location.hash).toBe('#pago-de-ana')
  })

  it('codex-r1 #1: el pago en vuelo y la página abre «Mi cuenta» (evento): su «Comprar» no prepara otro pago', async () => {
    await entra('tok-A', ANA)
    const vacia = { items: [], total: 0, nextCursor: null }
    vi.mocked(api.getCustomerPortal).mockResolvedValue({
      customer: { ...ANA, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] }, reservations: { upcoming: [], past: [] },
      invitadaRequiereEntrar: false, descuentos: vacia, tarjetas: vacia, pedidos: vacia, otraFicha: null,
    } as any)
    vi.mocked(api.createPackCheckout).mockReturnValue(new Promise(() => {}))
    const widgetProps = { ...props(), flowType: 'unified' as const }
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    window.history.replaceState({}, '', '/studio-a')
    render(<BookingFlow props={widgetProps} />); await flush()
    fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent('_avq_show_account')) }); await flush()
    expect(state.showPortal.value).toBe(true)
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush()
    expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
  })

  // hz:0f02ba7c:D4: el pago ya se preparó y su página tarda en abrir: cada toque preparaba OTRA página de pago.
  describe('hz:0f02ba7c:D4 · la página de pago del paquete tarda en abrir', () => {
    const ocupado = () => state.comprandoPaquete.has('studio-a') // también lo lee «Mi cuenta»
    const toca = async () => { fireEvent.click(screen.getByRole('button', { name: 'Comprar' })); await flush() }
    beforeEach(async () => {
      await entra('tok-A', ANA)
      vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    })

    /** Los paquetes a la vista, con dos: el tocado se queda en «Procesando...» y el otro sigue con su «Comprar». */
    async function conDos() {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE, { ...PAQUETE, id: 'pk2', name: 'Otro Pack' }] as any)
      window.history.replaceState({}, '', '/studio-a')
      const vista = render(<BookingFlow props={{ ...props(), flowType: 'unified' }} />); await flush()
      fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
      fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[0]); await flush()
      return vista
    }

    it('🔴 con el pago ya preparado, otro «Comprar» avisa y no prepara otro; a los 10 s se suelta y sí', async () => {
      await conDos(); expect(window.location.hash).toBe('#pago')
      await advance(9_900); await toca()
      expect(api.createPackCheckout).toHaveBeenCalledTimes(1)
      expect(state.toastMessage.value?.text).toBe(OTRO_PAGO)
      await advance(100)
      expect(screen.getAllByRole('button', { name: 'Comprar' })).toHaveLength(2)
      fireEvent.click(screen.getAllByRole('button', { name: 'Comprar' })[0]); await flush()
      expect(api.createPackCheckout).toHaveBeenCalledTimes(2)
    })

    it('🔴 al volver de la página de pago con «atrás» se suelta en ese momento, y el reloj del primero no suelta al segundo', async () => {
      await comprar(); expect(ocupado()).toBe(true)
      await advance(5_000)
      await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) }); await flush()
      expect(ocupado()).toBe(false)
      await toca(); await advance(5_100)
      expect(api.createPackCheckout).toHaveBeenCalledTimes(2)
      expect(ocupado()).toBe(true)
    })

    it('🔴 si el widget se quita de la página, «Mi cuenta» no se queda sin poder comprar', async () => {
      await comprar(); expect(ocupado()).toBe(true)
      cleanup(); await flush()
      expect(ocupado()).toBe(false)
    })

    it('🔴 ni si pasa a otro negocio', async () => {
      const vista = await conDos()
      expect(ocupado()).toBe(true)
      vista.rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'unified' }} />); await flush()
      expect(ocupado()).toBe(false)
    })
  })
})

describe('founder 28-nov: desde «Mi cuenta» la barra de la página sí lleva a otra pantalla', () => {
  afterEach(() => { cleanup(); state.showPortal.value = false })
  async function enMiCuenta() {
    const widgetProps = { ...props(), flowType: 'classes' as const, showIdentity: true }
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true })
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    const vistas: string[] = []
    widgetProps.hostElement!.addEventListener('avoqado:vista', e => { vistas.push((e as CustomEvent).detail.vista) })
    render(<BookingFlow props={widgetProps} />); await flush()
    await act(async () => { widgetProps.hostElement!.dispatchEvent(new CustomEvent('_avq_show_account')) }); await flush()
    expect(state.showPortal.value).toBe(true)
    expect(vistas[vistas.length - 1]).toBe('cuenta')
    return { host: widgetProps.hostElement!, vistas }
  }

  it('«Paquetes» de la barra cierra «Mi cuenta» y abre la lista', async () => {
    const { host, vistas } = await enMiCuenta()
    await act(async () => { host.dispatchEvent(new CustomEvent('_avq_show_credit_packs')) }); await flush()
    expect(state.showPortal.value).toBe(false)
    // Un solo aviso: de «cuenta» directo a «paquetes» (la página cambia #cuenta por #packs, sin regresar a medias).
    expect(vistas.slice(-2)).toEqual(['cuenta', 'paquetes'])
    expect(screen.getByText('Comprar créditos')).toBeTruthy()
  })
})

// hz:05efe1a4:D4: con internet lento la barra ya se ve y el negocio sigue cargando. Al llegar sus datos, la reserva empezaba limpia y cerraba
// la cuenta que la clienta acababa de pedir.
describe('«Mi cuenta» pedida mientras el negocio carga', () => {
  afterEach(() => { cleanup(); state.showPortal.value = false; state.hayClasesProximas.value = null })
  const conClases = { ...venue, products: [...venue.products, { ...venue.products[0], id: 'clase-1', name: 'Yoga', type: 'CLASS' }] }
  const pide = (host: HTMLElement) => act(async () => { host.dispatchEvent(new CustomEvent('_avq_show_account')) })
  async function cargando(extra: Partial<WidgetProps> = {}) {
    let llega!: () => void
    vi.mocked(api.getVenueInfo).mockImplementation(slug => new Promise(r => { llega = () => r({ ...conClases, slug } as any) }))
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [] })
    const p = { ...props(), showIdentity: true, ...extra }
    const vistas: string[] = []
    p.hostElement!.addEventListener('avoqado:vista', e => { vistas.push((e as CustomEvent).detail.vista) })
    const r = render(<BookingFlow props={p} />); await flush()
    return { p, r, vistas, llega: async () => { await act(async () => llega()); await flush() } }
  }

  // Sin clases agendadas, «classes» y la portada saltan solas a citas: otro reinicio que tampoco debe cerrarla.
  it.each(['appointments', 'classes', 'unified'] as const)('entrando por %s, al llegar el negocio la cuenta sigue abierta', async flowType => {
    const { p, vistas, llega } = await cargando({ flowType })
    await pide(p.hostElement!); await llega()
    expect(state.flowType.value).toBe('appointments')
    expect(state.showPortal.value).toBe(true)
    expect(vistas).toEqual(['reserva', 'cuenta'])
  })

  it('`#cuenta` en la dirección abre la cuenta y ahí se queda', async () => {
    window.history.replaceState({}, '', '/studio-a/appointments#cuenta')
    const { llega } = await cargando(); await llega()
    expect(state.showPortal.value).toBe(true)
  })

  it('una cuenta que quedó abierta de antes, o de otro negocio, no pasa a éste', async () => {
    state.showPortal.value = true
    const { p, r, llega } = await cargando(); await llega()
    expect(state.showPortal.value).toBe(false)
    await pide(p.hostElement!)
    r.rerender(<BookingFlow props={{ ...p, venue: 'studio-b' }} />); await flush(); await llega()
    expect(state.showPortal.value).toBe(false)
  })
})

describe('diseño 18-nov: la portada de la reserva no se repite en el detalle de un servicio', () => {
  afterEach(() => { cleanup() })
  it('se ve en la lista de servicios y no en el detalle', async () => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({
      ...venue, heroImageUrl: 'https://img.test/portada.png',
      branding: { ...state.DEFAULT_BRANDING, showHeroImage: true },
      products: [...venue.products, { ...venue.products[0], id: 'service-b', name: 'Otro servicio' }],
    } as any)
    render(<BookingFlow props={props()} />); await flush()
    expect(document.querySelector('.avq-hero')).not.toBeNull()
    fireEvent.click(screen.getByText('Otro servicio')); await flush()
    expect(screen.getByRole('heading', { name: 'Otro servicio' })).toBeTruthy()
    expect(document.querySelector('.avq-hero')).toBeNull()
  })
})

describe('diseño 18-nov: «Clases» se esconde si no hay clases agendadas en 30 días', () => {
  afterEach(() => { cleanup(); state.hayClasesProximas.value = null })
  const conClases = {
    ...venue,
    products: [...venue.products, { ...venue.products[0], id: 'clase-1', name: 'Yoga', type: 'CLASS' }],
  }
  async function portada() {
    vi.mocked(api.getVenueInfo).mockResolvedValue(conClases as any)
    window.history.replaceState({}, '', '/studio-a')
    const host = document.createElement('div')
    const avisos: unknown[] = []
    host.addEventListener('avoqado:classes-availability', e => avisos.push((e as CustomEvent).detail))
    render(<BookingFlow props={{ ...props(), flowType: 'unified', hostElement: host }} />); await flush()
    return avisos
  }
  it('sin clases agendadas: la portada no ofrece «Clases» y avisa a la página', async () => {
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [] })
    const avisos = await portada()
    expect(screen.queryByRole('button', { name: /Clases/ })).toBeNull()
    // Diseño 27-nov: sin la pantalla «¿Qué quieres reservar?», la portada va directo a lo que sí hay (citas).
    expect(state.flowType.value).toBe('appointments')
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
    expect(avisos).toEqual([{ hayClases: false }])
  })
  it('con clases agendadas: «Clases» sigue', async () => {
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{ id: 's1' }] } as any)
    const avisos = await portada()
    expect(screen.getByRole('button', { name: /Clases/ })).toBeTruthy()
    expect(avisos).toEqual([{ hayClases: true }])
  })
  it('si la consulta falla, «Clases» se queda (como antes)', async () => {
    vi.mocked(api.getClassSessionsRange).mockRejectedValue(new Error('sin red'))
    await portada()
    expect(screen.getByRole('button', { name: /Clases/ })).toBeTruthy()
  })
})

// D684a (Mindform, 22-nov): volvió de Stripe sin pagar a «Tu Reservación» y tocar «Citas · Clases · Comprar paquetes» no hacía
// nada. Cada pestaña es un enlace que recarga la página, y la página nueva volvía a abrir «Tu Reservación» con la reserva
// guardada en el navegador. La cabecera ahora avisa (`leaveManageBooking`) antes de seguir el enlace.
describe('D684a: elegir otra pestaña desde «Tu Reservación»', () => {
  const salir = (host: HTMLElement) => act(async () => { host.dispatchEvent(new CustomEvent('_avq_leave_manage')) })

  it('volvió de Stripe sin pagar y eligió otra pestaña: la página nueva enseña la pestaña, no «Tu Reservación» otra vez', async () => {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(saved))
    window.history.replaceState({}, '', '/studio-a/appointments?avq_payment=cancelled&payment=cancelled&reservationId=r1')
    const p = props()
    const antes = render(<BookingFlow props={p} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy()
    await salir(p.hostElement!); await flush()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(sessionStorage.getItem('avq:pendingReservation:studio-a')).toBeNull()
    // El enlace de la pestaña carga la página de nuevo.
    antes.unmount(); resetSignals()
    window.history.replaceState({}, '', '/studio-a/appointments')
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledTimes(1)
  })

  it('🔴 Codex texto r3 #1: llegó por la liga del correo (?manage=): sale de «Tu Reservación» SIN tocar la dirección', async () => {
    // La pestaña de la cabecera navega a /<negocio>#packs. Con `?manage=` todavía en la barra es una página nueva (como en main) y
    // abre los paquetes; si el widget lo quitara antes, sólo cambiaría el «#» y se quedaría en la portada.
    window.history.replaceState({}, '', '/studio-a?manage=url-secret&campaign=fall')
    const p = props()
    render(<BookingFlow props={p} />); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy()
    await salir(p.hostElement!); await flush()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(window.location.search).toBe('?manage=url-secret&campaign=fall')
  })

  it('«Hacer una Nueva Reservación» desde la liga del correo sí quita `?manage=` (para que recargar no la vuelva a abrir)', async () => {
    window.history.replaceState({}, '', '/studio-a/appointments?manage=url-secret&campaign=fall')
    render(<BookingFlow props={props()} />); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Hacer una Nueva Reservación' })); await flush()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(window.location.search).toBe('?campaign=fall')
  })

  it('fuera de «Tu Reservación» el aviso de la cabecera no toca lo que lleva escrito', async () => {
    const p = props()
    await openAppointmentForm(p)
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Escribiendo' } })
    await salir(p.hostElement!); await flush()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Escribiendo')
  })
})

it('🔴 red lenta: el apartado se rechaza cuando ya escribió sus datos; al elegir otra hora siguen ahí (hz:7adb287b:D1)', async () => {
  let rechaza!: (e: unknown) => void
  vi.mocked(api.createHold).mockImplementationOnce(() => new Promise((_, no) => { rechaza = no }))
  await openAppointmentForm()
  fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
  fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
  await act(async () => rechaza({ status: 409, data: { message: 'Este horario ya no está disponible. Por favor elige otro horario.' } })); await flush()
  expect(screen.queryByLabelText(/Nombre/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
  expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
  expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toContain('5512345678'.slice(-4))
})

it('🔴 si «Cierra sesión» después de ese rechazo, quien reserve luego en la misma pestaña no ve sus datos (hz:7adb287b:D1)', async () => {
  const VACIA = { items: [], total: 0, nextCursor: null }
  vi.mocked(api.getCustomerCredits).mockResolvedValue([] as any)
  vi.mocked(api.getCustomerPortal).mockResolvedValue({ customer: { ...ANA, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] }, reservations: { upcoming: [], past: [] },
    invitadaRequiereEntrar: false, descuentos: VACIA, tarjetas: VACIA, pedidos: VACIA, otraFicha: null } as any)
  await entra('tok-ana', ANA)
  let rechaza!: (e: unknown) => void
  vi.mocked(api.createHold).mockImplementationOnce(() => new Promise((_, no) => { rechaza = no }))
  await openAppointmentForm()
  fireEvent.input(screen.getByLabelText(/Peticiones/), { target: { value: 'Soy alérgica' } })
  await act(async () => rechaza({ status: 409, data: { message: 'Este horario ya no está disponible. Por favor elige otro horario.' } })); await flush()
  await act(async () => { state.showPortal.value = true }); await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' })); await flush()
  expect(state.customerToken.value).toBeNull()
  await act(async () => { state.showPortal.value = false }); await flush()
  fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
  expect((screen.getByLabelText(/Peticiones/) as HTMLTextAreaElement).value).toBe('')
  expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('')
})

// hz:7adb287b:D3: con la página abierta desde antes de las 22:00, el cajón seguía diciendo «Abierto · Cierra a las 22:00».
it('🔴 le repite a la página si el negocio está abierto, con la hora de ese momento, y lo que manda se puede copiar', async () => {
  const dia = { enabled: true, ranges: [{ open: '09:00', close: '22:00' }] }
  const operatingHours = { monday: dia, tuesday: dia, wednesday: dia, thursday: dia, friday: dia, saturday: dia, sunday: dia }
  vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, timezone: 'UTC', operatingHours } as PublicVenueInfo)
  const host = document.createElement('div')
  const textos: string[] = []
  host.addEventListener('avoqado:venue-loaded', e => { textos.push(structuredClone((e as CustomEvent).detail).venue.hoursLabel) })
  host.addEventListener('avoqado:hours-label', e => { textos.push((e as CustomEvent).detail.hoursLabel) })
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] }); vi.setSystemTime(new Date('2027-01-11T21:59:45.000Z'))
  try {
    const { unmount } = render(<BookingFlow props={{ ...props(), hostElement: host }} />); await flush()
    vi.advanceTimersByTime(30_000)
    expect(textos).toEqual(['Abierto · Cierra a las 22:00', 'Cerrado · Abre el martes a las 09:00'])
    vi.setSystemTime(new Date('2027-01-12T09:00:00.000Z')); document.dispatchEvent(new Event('visibilitychange'))
    expect(textos[textos.length - 1]).toBe('Abierto · Cierra a las 22:00')
    unmount(); vi.advanceTimersByTime(60_000)
    expect(textos).toHaveLength(3)
  } finally { vi.useRealTimers() }
})

// D684b (Mindform, 22-nov): un estudio que sólo da clases enseñaba «Citas» en la cabecera de book.avoqado.io. Lo único que cambia
// en el widget es el aviso a la página: `hasAppointments`, con el catálogo COMPLETO (no la ventana de 30 días de las clases). La
// página (public/index.html) esconde «Citas» sólo con `false`. Lo demás del widget (portada, /appointments) queda como en `main`.
describe('D684b: el widget le dice a la página si hay citas', () => {
  const clase = { ...venue.products[0], id: 'clase-1', name: 'Clase Lagree', type: 'CLASS' }
  async function avisoAlCargar(products: object[], sesiones: object[] = []) {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products } as PublicVenueInfo)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: sesiones } as any)
    const host = document.createElement('div')
    const avisos: Record<string, unknown>[] = []
    host.addEventListener('avoqado:venue-loaded', e => avisos.push((e as CustomEvent).detail.venue))
    render(<BookingFlow props={{ ...props(), hostElement: host }} />); await flush()
    return avisos[0]
  }

  it('🔴 estudio que sólo da clases: hasAppointments false (la cabecera esconde «Citas»)', async () => {
    expect(await avisoAlCargar([clase])).toMatchObject({ hasClasses: true, hasAppointments: false })
  })
  it('sin productos (un restaurante que recibe reservas): hasAppointments true, «Citas» se queda', async () => {
    expect(await avisoAlCargar([])).toMatchObject({ hasClasses: false, hasAppointments: true })
  })
  it('con servicios con cita (con o sin clases): hasAppointments true', async () => {
    expect(await avisoAlCargar([venue.products[0]])).toMatchObject({ hasClasses: false, hasAppointments: true })
    cleanup(); resetSignals()
    expect(await avisoAlCargar([venue.products[0], clase])).toMatchObject({ hasClasses: true, hasAppointments: true })
  })
  it('clases sin sesiones en 30 días: el aviso usa el catálogo completo, no esa ventana', async () => {
    // Con servicios y clases sin sesiones próximas, «Citas» sigue (como en main); sólo «Clases» depende de los 30 días.
    expect(await avisoAlCargar([venue.products[0], clase], [])).toMatchObject({ hasClasses: true, hasAppointments: true })
    cleanup(); resetSignals()
    expect(await avisoAlCargar([clase], [])).toMatchObject({ hasClasses: true, hasAppointments: false })
  })
  it('/appointments sigue como en main: sin productos abre el calendario', async () => {
    await avisoAlCargar([])
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
  })
})

describe('hz:0e9fdf20:D1: el negocio no recibe reservas en línea', () => {
  // La respuesta mínima del SERVIDOR, tal cual: sin logo, dirección, horario, `canCharge` ni nada más.
  const minima = { name: 'Studio A', slug: 'studio-a', phone: null, timezone: 'America/Mexico_City', products: [], publicBooking: { enabled: false } }
  const NO_DISPONIBLE = 'Reservaciones en línea no disponibles'
  const porPagar = {
    ...detail, depositAmount: '300', depositStatus: 'PENDING', depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null },
    reschedule: { allowed: true, kind: 'appointment', minHoursBeforeStart: 2, productId: 'service-a' },
  }
  async function abrir(url: string, flowType: WidgetProps['flowType'] = 'unified') {
    window.history.replaceState({}, '', url)
    vi.mocked(api.getVenueInfo).mockResolvedValue(minima as unknown as PublicVenueInfo)
    vi.mocked(api.getReservation).mockResolvedValue(porPagar as unknown as PublicReservationDetail)
    const p = { ...props(), flowType }
    render(<BookingFlow props={p} />); await flush()
    return p
  }

  it.each(['unified', 'appointments', 'classes'] as const)('la liga de su cita (%s) la abre con su botón de pagar; «Atrás» lleva a «no disponible»; sin errores en la consola', async flowType => {
    const errores = vi.spyOn(console, 'error')
    await abrir('/studio-a?manage=url-secret', flowType)
    expect(screen.getByText('OWN-A')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Pagar anticipo · $300' })).toBeTruthy()
    expect(screen.queryByText(NO_DISPONIBLE)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Hacer una Nueva Reservación' })).toBeNull() // ahí no se puede
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar horario' })); await flush()
    expect(screen.getByText('OWN-A')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Atrás' }).pop()!); await flush()
    expect(screen.getByText(NO_DISPONIBLE)).toBeTruthy()
    expect(screen.queryByText('OWN-A')).toBeNull()
    expect(window.location.search).toBe('')
    expect(errores).not.toHaveBeenCalled()
  })

  it('sin la liga de una cita: «no disponible», como hoy, también si pide «Mi cuenta»; y no ofrece paquetes', async () => {
    const p = await abrir('/studio-a')
    expect(screen.getByText(NO_DISPONIBLE)).toBeTruthy()
    await act(async () => { p.hostElement.dispatchEvent(new CustomEvent('_avq_show_account')) }); await flush()
    expect(screen.getByText(NO_DISPONIBLE)).toBeTruthy()
    expect(api.getReservation).not.toHaveBeenCalled(); expect(api.getCreditPacks).not.toHaveBeenCalled()
  })
})

// D683 (Mindform, 22-nov): reservó «Clase Lagree» $325, fue a Stripe y regresó sin pagar. «Tu Reservación» decía «Estamos
// confirmando el depósito · Pendiente», como si hubiera pagado. D681 (sólo texto, 22-nov): el SERVIDOR no cambia nada y el lugar lo
// suelta el aviso de Stripe cuando vence la liga. Al volver por «atrás»: «No se completó el pago. Si no lo terminas, tu lugar se
// libera solo cuando venza el enlace de pago». Sin volver por la liga de pago hecho, nunca «Estamos confirmando». Para pagar,
// «Pagar $X con tarjeta» le pide al SERVIDOR la misma página de pago (hz:0f02ba7c:D7 y D5).
describe('D683: volvió de Stripe sin pagar', () => {
  const permitido = { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' }
  const sinPagar = { ...detail, status: 'PENDING', depositStatus: 'PENDING', cancellation: permitido }
  const NO_SE_COMPLETO = 'No se completó el pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'
  const ESPERANDO = 'Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'
  async function volver(url: string, reserva: object = sinPagar, guardada: object = saved) {
    sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify(guardada))
    window.history.replaceState({}, '', url)
    vi.mocked(api.getReservation).mockResolvedValue(reserva as PublicReservationDetail)
    const vista = render(<BookingFlow props={props()} />); await flush()
    return vista
  }
  const aviso = () => screen.getByRole('status').textContent ?? ''

  it('🔴 D681: al volver por «atrás» de Stripe dice que no se completó y que se libera solo; consulta como en main', async () => {
    await volver('/studio-a/classes?avq_payment=cancelled&payment=cancelled&reservationId=r1')
    expect(aviso()).toBe(NO_SE_COMPLETO)
    expect(screen.queryByText(/Estamos confirmando/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Pagar/ })).toBeNull() // un SERVIDOR que no dice si se paga aquí: como hoy
    expect(screen.getByRole('button', { name: 'Cancelar Reservación' })).toBeTruthy()
    await advance(40000); expect(api.getReservation).toHaveBeenCalledTimes(12)
    expect(api.getReservation).toHaveBeenCalledWith('studio-a', 'stored-a', expect.any(AbortSignal))
  })

  it('la marca de regreso se guarda con la reserva y se quita de la dirección al reconocerla; sólo se guarda lo que se nombra', async () => {
    savePendingReservation('studio-a', { cancelSecret: 'c1', confirmationCode: 'C1', ref: 'r-c1', checkoutUrl: 'https://checkout.stripe.com/x' } as any)
    expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!)).toEqual({ venue: 'studio-a', cancelSecret: 'c1', confirmationCode: 'C1', ref: 'r-c1' })
    window.history.replaceState({}, '', '/studio-a/classes?avq_payment=cancelled&avq_ref=r-c1')
    expect(resolveDepositReturn('studio-a').saved?.cancelSecret).toBe('c1')
    expect(window.location.search).toBe('')
  })

  it('🔴 D681 (Codex #1): regresa de Stripe con la marca de OTRA reserva: no le habla de la guardada', async () => {
    // Abrió el pago de A, luego el de B en la misma pestaña (el navegador guarda sólo B) y volvió por la liga de A.
    await volver('/studio-a/classes?avq_payment=cancelled&avq_ref=marca-de-a&payment=cancelled&reservationId=ra', sinPagar,
      { ...saved, ref: 'marca-de-b' })
    expect(api.getReservation).not.toHaveBeenCalled()
    expect(screen.getByText('No pudimos recuperar esta reserva en este navegador. Si ya pagaste, no vuelvas a pagar: busca tu confirmación o contacta al negocio')).toBeTruthy()
    expect(screen.queryByText(/No se completó el pago|Esperando tu pago/)).toBeNull()
    expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!)).toEqual({ ...saved, ref: 'marca-de-b' })
  })

  it('regresa con la marca de la reserva guardada: la abre', async () => {
    await volver('/studio-a/classes?avq_payment=cancelled&avq_ref=marca-de-b', sinPagar, { ...saved, ref: 'marca-de-b' })
    expect(aviso()).toBe(NO_SE_COMPLETO)
    expect(window.location.search).toBe('')
  })

  it('recargar después de volver sin pagar sigue diciendo que no se completó', async () => {
    const antes = await volver('/studio-a/classes?avq_payment=cancelled')
    antes.unmount(); resetSignals()
    render(<BookingFlow props={props()} />); await flush()
    expect(aviso()).toBe(NO_SE_COMPLETO)
  })

  it('regresó con «atrás» del navegador (sin pasar por Stripe de vuelta): espera su pago, sin «confirmando»', async () => {
    await volver('/studio-a/classes')
    expect(aviso()).toBe(ESPERANDO)
  })

  it('volvió pagado y recarga mientras llega el aviso del banco: sigue «Estamos confirmando»', async () => {
    const antes = await volver('/studio-a/classes?avq_payment=success')
    expect(aviso()).toContain('Estamos confirmando el depósito')
    antes.unmount(); resetSignals()
    render(<BookingFlow props={props()} />); await flush()
    expect(aviso()).toContain('Estamos confirmando el depósito')
  })

  it.each([
    ['vencida por Stripe', { ...sinPagar, status: 'CANCELLED', depositStatus: 'EXPIRED' }, 'El plazo del depósito expiró'],
    ['pagada y reembolsada', { ...sinPagar, status: 'CANCELLED', depositStatus: 'REFUNDED' }, 'Depósito reembolsado'],
    ['pagada por la liga que seguía abierta', { ...sinPagar, status: 'CONFIRMED', depositStatus: 'PAID' }, 'Pago recibido'],
  ])('volvió por «atrás» y la reserva ya está %s: manda el depósito, sin «No se completó»', async (_caso, reserva, texto) => {
    await volver('/studio-a/classes?avq_payment=cancelled', reserva)
    expect(aviso()).toContain(texto)
    expect(screen.queryByText(/No se completó el pago|Esperando tu pago/)).toBeNull()
  })
})

// hz:0f02ba7c:D1: toca «atrás» en la página de pago y el navegador revive la página desde su memoria (`pageshow` con `persisted`), tal como
// se quedó: el formulario lleno y su botón activo, como si no hubiera reservado. Mandaba otra. Recargar sí abría «Tu Reservación».
describe('hz:0f02ba7c:D1 · «atrás» desde la página de pago, con la página revivida', () => {
  const porPagar = { ...detail, status: 'PENDING', depositStatus: 'PENDING', depositPayable: { ok: true, motivo: null } } as PublicReservationDetail
  const CLASE = { ...venue.products[0], id: 'class-a', name: 'Clase propia', type: 'CLASS' }
  const GUARDADA = 'avq:pendingReservation:studio-a'
  const boton = (name: string | RegExp) => screen.queryByRole('button', { name })
  const nombre = () => screen.queryByLabelText(/Nombre/) as HTMLInputElement | null
  async function revive(persisted = true) {
    await act(async () => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted })) }); await flush()
  }
  /** Pagó y vio su confirmación en otra carga de la página. Medido en Chromium: la revivida trae su copia VIEJA de sessionStorage. */
  function pagoEnOtraCarga() {
    const vieja = sessionStorage.getItem(GUARDADA)!, aqui = window.location.href
    window.history.replaceState({}, '', `/studio-a/appointments?avq_payment=success&avq_ref=${JSON.parse(vieja).ref}`)
    expect(resolveDepositReturn('studio-a').paymentUnfinished).toBe(false)
    sessionStorage.setItem(GUARDADA, vieja); window.history.replaceState({}, '', aqui)
  }
  async function datos() {
    fireEvent.input(nombre()!, { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } }); await flush()
  }
  async function seFueAPagar(flujo = 'cita') {
    vi.mocked(api.getReservation).mockResolvedValue(porPagar)
    // El SERVIDOR contesta la misma página, con la marca del envío con que nació.
    vi.mocked(api.payRequestedDeposit).mockImplementation(async () =>
      ({ checkoutUrl: '#provider', envio: new URL(vi.mocked(api.createReservation).mock.calls[0][1].cancelUrl!).searchParams.get('avq_ref') }))
    if (flujo === 'cita') await openAppointmentForm()
    else {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [CLASE] } as PublicVenueInfo)
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
        startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
        classSessionId: 's1', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2 }] } as any)
      window.history.replaceState({}, '', '/studio-a/classes')
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
      fireEvent.click(boton(/Clase propia.*11:00/)!); await flush()
      fireEvent.click(boton('Reservar')!); await flush()
    }
    await datos()
    fireEvent.click(boton(/^(Reserva cita|Pagar )/)!); await flush()
    expect(window.location.hash).toBe('#provider')
    expect(api.createReservation).toHaveBeenCalledTimes(1)
  }
  function abrioSuReserva() {
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(api.getReservation).toHaveBeenCalledWith('studio-a', 'new-a', expect.any(AbortSignal))
    expect(nombre()).toBeNull()
    expect(boton('Reserva cita')).toBeNull()
  }
  const pagar = () => boton('Pagar $500 con tarjeta')

  it.each(['cita', 'clase'])('🔴 %s: abre «Tu Reservación», que espera su pago; el formulario ya no está para mandar otra', async flujo => {
    await seFueAPagar(flujo); await revive()
    abrioSuReserva()
    expect(screen.getByRole('status').textContent).toMatch(/^Esperando tu pago/)
    // hz:0f02ba7c:D7: y desde ahí la paga, en la misma página de pago: ni otra reserva ni otra liga.
    window.history.replaceState({}, '', '#aqui')
    fireEvent.click(pagar()!); await flush()
    expect(window.location.hash).toBe('#provider')
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    await revive(); abrioSuReserva()
    expect((pagar() as HTMLButtonElement).disabled).toBe(false)
    // Desde ahí puede empezar otra, limpia; revivir otra vez no le regresa la anterior.
    fireEvent.click(boton('Hacer una Nueva Reservación')!); await flush()
    expect(state.selectedSlot.value).toBeNull()
    await revive()
    expect(screen.queryByText('Tu Reservación')).toBeNull()
  })

  it('pagó, vio su confirmación y tocó «atrás» hasta aquí: no le dice que falta su pago (el banco todavía no avisa)', async () => {
    await seFueAPagar()
    pagoEnOtraCarga()
    await revive()
    abrioSuReserva()
    expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
  })

  it('volvió sin pagar, y con «adelante» sí pagó: al revivir otra vez ya no dice que falta su pago', async () => {
    await seFueAPagar(); await revive()
    await advance(40000) // ya dejó de consultar
    pagoEnOtraCarga()
    await revive()
    expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
  })

  // hz:0f02ba7c:D7: «‹ Regresar» de la página de pago carga ésta de nuevo.
  describe('hz:0f02ba7c:D7 · regresó cargando la página de nuevo', () => {
    async function regresaCargando() {
      await seFueAPagar(); cleanup(); resetSignals()
      window.history.replaceState({}, '', `/studio-a/appointments?avq_payment=cancelled&avq_ref=${JSON.parse(sessionStorage.getItem(GUARDADA)!).ref}`)
      render(<BookingFlow props={props()} />); await flush()
      abrioSuReserva()
    }
    it('🔴 la puede pagar, y otra recarga no se lo quita', async () => {
      await regresaCargando()
      expect(screen.getByRole('status').textContent).toMatch(/^No se completó el pago/)
      cleanup(); resetSignals(); render(<BookingFlow props={props()} />); await flush()
      fireEvent.click(pagar()!); await flush()
      expect(window.location.hash).toBe('#provider')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })
    it('la pagó y tocó «atrás» hasta aquí antes de que el banco avise: no le ofrece pagarla otra vez', async () => {
      await regresaCargando()
      fireEvent.click(pagar()!); await flush()
      pagoEnOtraCarga(); await revive()
      expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
      await advance(40_000)
      expect(pagar()).toBeNull()
    })
    it('ya pagó y ve «¡Tu lugar está apartado!»: va a otra página del sitio y regresa con «atrás», y ahí sigue', async () => {
      await seFueAPagar('clase'); cleanup(); resetSignals()
      window.history.replaceState({}, '', `/studio-a/classes?avq_payment=success&avq_ref=${JSON.parse(sessionStorage.getItem(GUARDADA)!).ref}`)
      vi.mocked(api.getReservation).mockResolvedValue({ ...porPagar, status: 'CONFIRMED', depositStatus: 'PAID', className: 'Clase propia' } as PublicReservationDetail)
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
      expect(screen.getByText('¡Tu lugar está apartado!')).toBeTruthy()
      await revive()
      expect(screen.getByText('¡Tu lugar está apartado!')).toBeTruthy()
    })
    // Auditoría r2 #1 y #2, medidas en Chromium con las reservas pegadas 1,500 px abajo.
    async function vista(f: (lleva: ReturnType<typeof vi.fn>) => Promise<void>) {
      const antes = Element.prototype.scrollIntoView, lleva = vi.fn()
      const abajo = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 5000 } as DOMRect)
      Element.prototype.scrollIntoView = lleva
      try { await f(lleva) } finally { Element.prototype.scrollIntoView = antes; abajo.mockRestore() }
    }
    it('pegada más abajo en el sitio del negocio: «‹ Regresar» lo carga desde arriba, y la página baja hasta «Tu Reservación»; otra recarga no', () => vista(async lleva => {
      await regresaCargando()
      expect(lleva).toHaveBeenLastCalledWith({ block: 'start', behavior: 'instant' })
      cleanup(); resetSignals(); lleva.mockClear(); render(<BookingFlow props={props()} />); await flush()
      abrioSuReserva()
      expect(lleva).not.toHaveBeenCalled()
    }))
    it('ya la había visto, fue a otra página del sitio y volvió con «atrás»: la página no se mueve sola', () => vista(async lleva => {
      await seFueAPagar(); await revive(); abrioSuReserva()
      expect(lleva).toHaveBeenCalled(); lleva.mockClear()
      await revive(); abrioSuReserva()
      expect(lleva).not.toHaveBeenCalled()
    }))
    it('desde ahí empieza otra y sale a otra liga del sitio: al revivir sigue en la nueva', async () => {
      await regresaCargando()
      fireEvent.click(boton('Hacer una Nueva Reservación')!); await flush()
      await revive()
      expect(screen.queryByText('Tu Reservación')).toBeNull()
    })
  })

  it('con el almacenamiento bloqueado también: la página se acuerda de la suya', async () => {
    const bloqueo = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked') })
    try {
      await seFueAPagar(); await revive()
      expect(sessionStorage.getItem(GUARDADA)).toBeNull()
      abrioSuReserva()
      expect(pagar()).toBeTruthy()
    } finally { bloqueo.mockRestore() }
  })

  it('revive por otra razón (fue a otra liga del sitio) con una reserva vieja guardada: sigue en lo que estaba haciendo', async () => {
    await openAppointmentForm(); await datos()
    sessionStorage.setItem(GUARDADA, JSON.stringify(saved))
    await revive()
    expect(nombre()!.value).toBe('Ana Prueba')
    expect(boton('Reserva cita')).toBeTruthy()
    expect(api.getReservation).not.toHaveBeenCalled()
  })

  it('ya la vio y pasó a «Mi cuenta»: si de ahí sale y regresa, sigue en «Mi cuenta»', async () => {
    await seFueAPagar(); await revive(); abrioSuReserva()
    await act(async () => { state.showPortal.value = true }); await flush()
    await revive()
    expect(state.showPortal.value).toBe(true)
  })

  it('pagó, y lo guardado ya es de otra reserva: la que recuerda la página tampoco dice que falta su pago', async () => {
    await seFueAPagar()
    pagoEnOtraCarga()
    sessionStorage.setItem(GUARDADA, JSON.stringify({ ...saved, cancelSecret: 'otra-suya', ref: 'otra-marca' }))
    await revive()
    abrioSuReserva()
    expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
  })

  it('pagó, y la dirección trae todavía la vuelta de OTRO pago que este navegador no reconoció: no le dice que falta el suyo', async () => {
    await seFueAPagar()
    pagoEnOtraCarga()
    window.history.replaceState({}, '', '/studio-a/appointments?avq_payment=success&avq_ref=otro-pago')
    await revive()
    abrioSuReserva()
    expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
  })

  it('pegado en el sitio del negocio, regresa a la altura del botón: la vista se lleva al inicio de «Tu Reservación»', async () => {
    await seFueAPagar()
    const llevaLaVista = vi.fn(), antes = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = llevaLaVista
    // hz:0f02ba7c:D7: y otra vez ya leída: mientras carga es corta, y al crecer el navegador sostenía lo de abajo (medido en Chromium y en la tablet).
    const conLaFicha: boolean[] = []
    llevaLaVista.mockImplementation(() => { conLaFicha.push(!!screen.queryByText('Tu Reservación')) })
    try { await revive(); abrioSuReserva(); expect(conLaFicha).toContain(true) } finally { Element.prototype.scrollIntoView = antes }
  })

  it('volvió sin pagar, abrió «Mi cuenta» y con «adelante» sí pagó: al cerrar «Mi cuenta» ya no dice que falta su pago', async () => {
    await seFueAPagar(); await revive(); abrioSuReserva()
    await act(async () => { state.showPortal.value = true }); await flush()
    pagoEnOtraCarga()
    await revive()
    await act(async () => { state.showPortal.value = false }); await flush()
    expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
  })

  it('el widget ya es de otro negocio: no le abre la del anterior', async () => {
    const vista = render(<BookingFlow props={props()} />); await flush()
    fireEvent.click(boton('8 de octubre de 2026')!); await flush()
    fireEvent.click(boton(/10:00/)!); await flush(); await datos()
    fireEvent.click(boton('Reserva cita')!); await flush()
    vista.rerender(<BookingFlow props={props('studio-b')} />); await flush()
    await revive()
    expect(api.getReservation).not.toHaveBeenCalled()
    expect(screen.queryByText('Tu Reservación')).toBeNull()
  })

  // hz:0f02ba7c:D2: con mala señal la página de pago tarda en abrir y ésta sigue a la vista: otro toque guardaba OTRA reserva.
  describe('hz:0f02ba7c:D2 · la página de pago tarda en abrir', () => {
    const MANDA = /^(Reserva cita|Reservando|Pagar \$|Confirmando)/
    const activo = () => { const b = boton(MANDA) as HTMLButtonElement; return !b.disabled }
    // jsdom avisa `popstate` al cambiar el «#» que aquí hace de página de pago; irse a otra página no lo hace.
    const callar = (e: Event) => { if (e.isTrusted) e.stopImmediatePropagation() }
    beforeEach(() => window.addEventListener('popstate', callar))
    afterEach(() => window.removeEventListener('popstate', callar))
    async function toca() { fireEvent.click(boton(MANDA)!); await flush() }
    /** Lo que hace el navegador con «atrás» cuando la entrada anterior es de esta misma página. */
    async function atras() { await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')) }); await flush() }
    /** El viaje no terminó: la dirección sigue siendo la de la página. */
    const noSalio = () => window.history.replaceState({}, '', window.location.pathname)

    it.each(['cita', 'clase'])('🔴 %s: el botón sigue ocupado; a los 10 s se suelta y otro toque abre la MISMA liga, nunca otra reserva', async flujo => {
      await seFueAPagar(flujo)
      expect(activo()).toBe(false)
      expect(state.isLoading.value).toBe(false) // es de toda la página: otro widget no se queda «Cargando…»
      await toca(); await advance(9_900); await toca()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(activo()).toBe(false)
      noSalio(); await advance(100)
      expect(activo()).toBe(true)
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5587654321' } }); await flush() // corregirlo no la hace otra
      await toca()
      expect(window.location.hash).toBe('#provider')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(activo()).toBe(false)
    })

    it.each<[string, string, () => void]>([
      ['otras personas', 'cita', () => fireEvent.input(screen.getByLabelText(/personas/), { target: { value: '2' } })],
      ['otra hora', 'cita', () => { state.selectedSlot.value = { ...state.selectedSlot.value!, startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z' } }],
      ['otra clase a la misma hora', 'clase', () => { state.selectedSlot.value = { ...state.selectedSlot.value!, classSessionId: 's2' } }],
      ['otros lugares', 'clase', () => { state.selectedSpotIds.value = ['t2'] }],
    ])('si a los 10 s cambió a %s, es otra reserva', async (_que, flujo, cambia) => {
      await seFueAPagar(flujo); noSalio(); await advance(10_000)
      await act(async () => cambia()); await flush(); await toca()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
    })

    // Revisión de D2: con otro extra, con otra persona o pagando con su paquete, la liga ya abierta le cobraría lo anterior.
    it.each<[string, () => void]>([
      ['agregó un extra', () => { state.selectedModifiers.value = [{ productId: 'service-a', modifierId: 'm1', quantity: 1 }] }],
      ['escogió a otra persona', () => { state.selectedStaffId.value = 'staff-b' }],
      ['va a pagar con su paquete', () => fireEvent.click(boton(/Pagar con créditos/)!)],
    ])('🔴 si a los 10 s %s, es otra reserva; y «atrás» la deja en ella', async (_que, cambia) => {
      anaConCreditos([{ id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE', itemBalances: [
        { id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 },
      ] }])
      try {
        vi.mocked(api.getReservation).mockResolvedValue(porPagar)
        await openAppointmentForm() // con su cuenta no se le piden sus datos
        fireEvent.click(boton(/Pagar sin usar créditos/)!); await flush()
        await toca(); noSalio(); await advance(10_000)
        await act(async () => cambia()); await flush()
        await atras()
        expect(screen.queryByText('Tu Reservación')).toBeNull()
        await toca()
        expect(api.createReservation).toHaveBeenCalledTimes(2)
      } finally { state.clearCustomerSession('studio-a') }
    })

    it.each<[string, string, number]>([
      ['cita', 'antes de que abra', 2_000], ['clase', 'antes de que abra', 2_000], ['cita', 'ya suelto el botón', 12_000],
    ])('🔴 %s, «atrás» dentro de la página %s: abre «Tu Reservación», y «Hacer una Nueva Reservación» sí manda otra', async (flujo, _cuando, ms) => {
      await seFueAPagar(flujo); noSalio(); await advance(ms); await atras()
      abrioSuReserva()
      fireEvent.click(boton('Hacer una Nueva Reservación')!); await flush()
      if (flujo === 'clase') { fireEvent.click(boton(/Clase propia.*11:00/)!); await flush(); fireEvent.click(boton('Reservar')!); await flush() }
      else { fireEvent.click(boton('8 de octubre de 2026')!); await flush(); fireEvent.click(boton(/10:00/)!); await flush() }
      await datos()
      expect(activo()).toBe(true)
      await toca()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
    })

    it('volvió de la página de pago antes de los 10 s: nada queda trabado para la siguiente', async () => {
      await seFueAPagar(); await revive(); abrioSuReserva()
      fireEvent.click(boton('Hacer una Nueva Reservación')!); await flush()
      fireEvent.click(boton('8 de octubre de 2026')!); await flush(); fireEvent.click(boton(/10:00/)!); await flush(); await datos()
      expect(activo()).toBe(true)
      await toca()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
      await advance(9_900) // el reloj de la primera ya no suelta la segunda
      expect(activo()).toBe(false)
    })

    it('volvió a escoger la misma hora y se le apartó otra vez: abre la misma liga, suelta ese apartado y su vencimiento no la mueve', async () => {
      vi.mocked(api.cancelHold).mockResolvedValue(undefined)
      await seFueAPagar(); noSalio(); await advance(10_000)
      vi.mocked(api.createHold).mockResolvedValue({ holdId: 'h2', expiresAt: new Date(Date.now() + 60_000).toISOString(), ttlSeconds: 60 })
      fireEvent.click(boton('Atrás')!); await flush(); fireEvent.click(boton(/10:00/)!); await flush()
      expect(state.slotHoldToken.value).toBe('h2')
      await toca()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(window.location.hash).toBe('#provider')
      expect(state.slotHoldToken.value).toBeNull()
      await revive(); await advance(61_000)
      abrioSuReserva()
    })

    it('🔴 hz:0f02ba7c:D6 · cita que no se paga en línea: el segundo toque de un doble toque no la saca de su confirmación; a los 401 ms sí', async () => {
      vi.mocked(api.createReservation).mockResolvedValue({ ...porPagar, confirmationCode: 'OK-1', cancelSecret: 'sec-ok', status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any)
      await openAppointmentForm(); await datos(); await toca()
      const otra = () => boton('Reservar de nuevo')!
      fireEvent.click(otra()); await flush(); await advance(399); fireEvent.click(otra()); await flush()
      expect(boton('Reservar de nuevo')).toBeTruthy()
      await advance(2); fireEvent.click(otra()); await flush()
      expect(boton('Reservar de nuevo')).toBeNull()
    })

    it('«atrás» dentro de la página sin haber reservado: el formulario se queda como estaba', async () => {
      await openAppointmentForm(); await datos(); await atras()
      expect(nombre()!.value).toBe('Ana Prueba')
      expect(activo()).toBe(true)
    })
  })
})

function anaConCreditos(purchases: unknown[]) {
  guardarSesion('studio-a', {
    token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
    contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
  })
  state.bindCustomerSessionToVenue('studio-a')
  state.entroAqui('studio-a', leerSesion('studio-a')!)
  vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: { id: 'c1' }, purchases } as any)
  vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
}

describe('D679 · pagar una cita con un Ilimitado (Codex pantallas r1 #1 y #2)', () => {
  const saldo = (id: string, extra: Record<string, unknown>) => ({
    id, productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, ...extra,
  })
  const ilimitado = (expiresAt: string) => ({
    id: 'p-ili', creditPack: { name: 'Mensual Ilimitado' }, expiresAt, status: 'ACTIVE',
    itemBalances: [saldo('b-ili', { originalQuantity: 99999, remainingQuantity: 99999, unlimited: true })],
  })
  const normal = { id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE', itemBalances: [saldo('b-5', { originalQuantity: 5, remainingQuantity: 3 })] }
  afterEach(() => state.clearCustomerSession('studio-a'))

  it('#1: «Número de personas: 2» cuenta como 2 lugares: el Ilimitado deja de ofrecerse, sale su aviso y no se manda con él', async () => {
    anaConCreditos([ilimitado('2026-11-05T06:00:00Z')])
    await openAppointmentForm()
    fireEvent.click(screen.getByRole('button', { name: /Pagar con créditos/ })); await flush()
    fireEvent.input(screen.getByLabelText(/Número de personas/), { target: { value: '2' } }); await flush()
    expect(screen.queryByRole('button', { name: /Pagar con créditos/ })).toBeNull()
    expect(screen.getByText('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    // Lo elegido con 1 persona ya no vale con 2: no se manda con el Ilimitado (el SERVIDOR lo rechazaría); pregunta cómo pagar.
    expect(api.createReservation).not.toHaveBeenCalled()
    expect(screen.getByText('¿Cómo quieres pagar?')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Usar 1 crédito|Usar mi pase/ })).toBeNull()
  })

  it('#2: un Ilimitado que vence antes de la cita no se ofrece; lo dice con su fecha', async () => {
    anaConCreditos([ilimitado('2026-10-07T05:00:00Z')]) // vence el 6-oct (CDMX); la cita es el 8
    await openAppointmentForm()
    expect(screen.queryByRole('button', { name: /Pagar con créditos/ })).toBeNull()
    expect(screen.getByText('Tu Ilimitado vence el 6 de octubre, antes de este horario.')).toBeTruthy()
  })

  it('#2: con un paquete normal que sí sirve, se elige ése y no el Ilimitado vencido para esa fecha', async () => {
    anaConCreditos([ilimitado('2026-10-07T05:00:00Z'), normal])
    await openAppointmentForm()
    const opcion = screen.getByRole('button', { name: /Pagar con créditos/ })
    expect(opcion.textContent).toContain('Paquete 5')
    expect(opcion.textContent).not.toContain('Mensual Ilimitado')
  })
})

describe('hz:341cde6e:D1 · lo que ve es lo que se manda, aunque salga del formulario o se pierda la respuesta', () => {
  const saldos = { customer: { id: 'c1' }, purchases: [{
    id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
    itemBalances: [{ id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 }],
  }] }
  const reservar = () => screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement
  const cerrado = () => (screen.getByLabelText(/personas/i).closest('fieldset') as HTMLFieldSetElement).disabled
  const pagina = () => document.body.textContent ?? ''
  const miCuenta = async () => {
    await act(async () => { state.showPortal.value = true }); await flush(); expect(screen.queryByLabelText(/personas/i)).toBeNull()
    await act(async () => { state.showPortal.value = false }); await flush()
  }
  /** Con sesión, sin que hayan llegado sus paquetes; `consulta` contesta la que hace «Reserva cita». */
  async function conSesion(servicios?: any[]) {
    anaConCreditos([]); vi.mocked(api.getCustomerCredits).mockReset().mockReturnValue(new Promise(() => {}))
    await openAppointmentForm(); if (servicios) { await act(async () => { state.selectedProducts.value = servicios }); await flush() }
    let llega!: (x: unknown) => void
    vi.mocked(api.getCustomerCredits).mockReset().mockImplementationOnce(() => new Promise(si => { llega = si }) as any).mockReturnValue(new Promise(() => {}))
    return (x: unknown) => act(async () => { llega(x) }).then(flush)
  }
  afterEach(() => { state.clearCustomerSession('studio-a'); state.showPortal.value = false })

  it('mientras se consultan sus paquetes se va a «Mi cuenta» y regresa: ese toque ya no reserva, y puede seguir editando', async () => {
    const consulta = await conSesion()
    fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: '2' } }); await flush(); fireEvent.click(reservar()); await flush(); expect(cerrado()).toBe(true)
    await miCuenta(); expect(cerrado()).toBe(false)
    await consulta({ customer: { id: 'c1' }, purchases: [] })
    expect(api.createReservation).not.toHaveBeenCalled(); expect(cerrado()).toBe(false); expect(reservar().disabled).toBe(false)
  })

  it('mientras se consultan sus paquetes toca «Atrás» y elige otra vez: no se reserva sola', async () => {
    const consulta = await conSesion(); fireEvent.click(reservar()); await flush()
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    await consulta({ customer: { id: 'c1' }, purchases: [] })
    expect(api.createReservation).not.toHaveBeenCalled(); expect(cerrado()).toBe(false)
  })

  it('tocó «Atrás» y no se pudo soltar su hora: lo último que tocó fue «Atrás», así que no se reserva', async () => {
    vi.mocked(api.createHold).mockResolvedValue({ holdId: 'suyo', expiresAt: new Date(Date.now() + 600_000).toISOString(), ttlSeconds: 600 })
    const consulta = await conSesion(); fireEvent.click(reservar()); await flush(); expect(state.slotHoldToken.value).toBeTruthy()
    vi.mocked(api.cancelHold).mockRejectedValue(new TypeError('Failed to fetch'))
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush(); expect(screen.getByLabelText(/personas/i)).toBeTruthy()
    await consulta({ customer: { id: 'c1' }, purchases: [] })
    expect(api.createReservation).not.toHaveBeenCalled(); expect(cerrado()).toBe(false)
  })

  it('eligió su paquete en la segunda pantalla y se pierde la respuesta: ve que va con su paquete, y así se repite', async () => {
    const consulta = await conSesion(); fireEvent.click(reservar()); await flush(); await consulta(saldos)
    vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    fireEvent.click(screen.getByText(/^Usar 1 crédito/).closest('button')!); await flush()
    expect(pagina()).toMatch(/No supimos si tu reserva quedó/); expect(pagina()).toMatch(/A pagar en la cita\$0/); expect(pagina()).toMatch(/se paga con créditos de un paquete/)
    expect(screen.queryByRole('button', { name: /Pagar al llegar/ })).toBeNull()
    await miCuenta(); fireEvent.click(reservar()); await flush()
    const [primero, segundo] = vi.mocked(api.createReservation).mock.calls.map(c => c[1])
    const sinLigas = ({ successUrl, cancelUrl, ...x }: any) => x
    expect(primero.creditItemBalanceId).toBe('b-5'); expect(sinLigas(segundo)).toEqual(sinLigas(primero))
  })

  it('con dos servicios, un crédito no paga todo: no promete «A pagar en la cita $0»', async () => {
    const dos = [venue.products[0], { ...venue.products[0], id: 'service-b', name: 'Facial' }]
    const consulta = await conSesion(dos); fireEvent.click(reservar()); await flush(); await consulta(saldos)
    vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    fireEvent.click(screen.getByText(/^Usar 1 crédito/).closest('button')!); await flush()
    expect(pagina()).toMatch(/No supimos si tu reserva quedó/); expect(pagina()).toMatch(/A pagar hoy—/); expect(pagina()).toMatch(/A pagar en la cita—/)
    expect(pagina()).toMatch(/Con tu paquete pagas uno de los servicios/); expect(pagina()).not.toMatch(/se paga con créditos de un paquete/)
  })

  it('sin saber si quedó, entra a su cuenta y regresa: sigue viendo los datos que mandó, no los de su cuenta', async () => {
    state.clearCustomerSession('studio-a'); vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {})); await openAppointmentForm()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } }); await flush()
    vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch')); fireEvent.click(reservar()); await flush(); expect(pagina()).toMatch(/No supimos/)
    const nombre = () => (screen.getByLabelText(/Nombre/) as HTMLInputElement).value, correo = () => (screen.getByLabelText(/Correo/) as HTMLInputElement).value, antes = nombre()
    await act(async () => { state.showPortal.value = true }); await flush()
    guardarSesion('studio-a', { token: 'tok-otra', customer: { id: 'c9', firstName: 'Bea', lastName: null, email: 'bea@ejemplo.mx', phone: null }, contactos: [], guardadaEn: Date.now() } as any)
    await act(async () => { state.bindCustomerSessionToVenue('studio-a'); state.entroAqui('studio-a', leerSesion('studio-a')!) }); await flush()
    await act(async () => { state.showPortal.value = false }); await flush()
    expect(correo()).toBe(''); expect(nombre()).toBe(antes)
  })

  it('lo que escribió para esa cita no pasa a otro negocio', async () => {
    const de = props(), vista = render(<BookingFlow props={de} />); await flush()
    const aLaHora = async () => { fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush(); fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush() }
    await aLaHora(); fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); await advance(601000); await flush()
    vista.rerender(<BookingFlow props={{ ...de, venue: 'studio-b' }} />); await flush(); await aLaHora()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('')
  })

  it('el sitio quita la página con su tiempo ya vencido y pone otra: empieza en el catálogo, sin «Intentar de Nuevo» de la anterior', async () => {
    await openAppointmentForm(); state.slotHoldToken.value = 'hold-a'; state.slotHoldExpiresAt.value = Date.now() - 1000
    let falla!: (e: unknown) => void, abre!: (v: unknown) => void
    vi.mocked(api.cancelHold).mockImplementation(() => new Promise((_, no) => { falla = no }) as any); vi.mocked(api.getVenueInfo).mockImplementation(() => new Promise(si => { abre = si }) as any)
    cleanup() // al quitarla se suelta lo suyo (hz:dfe25992:D21)
    render(<BookingFlow props={{ ...props(), venue: 'studio-b' }} />); await flush(); await advance(1100)
    expect(falla).toBeTruthy(); await act(async () => falla(new TypeError('Failed to fetch'))); await flush()
    await act(async () => abre({ ...venue, slug: 'studio-b' })); await flush()
    expect(pagina()).not.toMatch(/No pudimos liberar/)
    const reintenta = screen.queryByRole('button', { name: 'Intentar de Nuevo' }); if (reintenta) fireEvent.click(reintenta); await flush()
    expect(state.selectedDate.value).toBeNull(); expect(state.step.value).toBeLessThan(3)
  })

  it('el reintento la reconoce: «Gracias», sin el aviso de que no se supo', async () => {
    const consulta = await conSesion(); fireEvent.click(reservar()); await flush()
    vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')); await consulta({ customer: { id: 'c1' }, purchases: [] })
    vi.mocked(api.createReservation).mockResolvedValue({ confirmationCode: 'QA1', cancelSecret: 's', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any)
    expect(pagina()).toMatch(/No supimos/); fireEvent.click(reservar()); await flush()
    expect(state.bookingResult.value).toBeTruthy(); expect(pagina()).not.toMatch(/No supimos/)
  })
})

describe('hz:cf6cbc51:D5 · una cita con un saldo que sirve para varios servicios', () => {
  const facial = { ...venue.products[0], id: 'service-b', name: 'Facial' }
  // Su primer servicio (`productId`) no está en la cita: manda `covers`.
  const compartido = (remainingQuantity: number, extra: Record<string, unknown> = {}) => ({
    id: 'p-8', creditPack: { name: '8 en total' }, expiresAt: '2026-11-05T06:00:00Z', status: 'ACTIVE',
    itemBalances: [{
      id: 's', productId: 'service-c', product: { id: 'service-c', name: 'Masaje', type: 'APPOINTMENTS_SERVICE' },
      covers: [venue.products[0], facial].map(({ id, name, type }) => ({ id, name, type })), originalQuantity: 8, remainingQuantity, ...extra,
    }],
  })
  const conCreditos = () => screen.queryByRole('button', { name: /Pagar con créditos/ })
  const reservar = () => screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement
  const mandado = () => vi.mocked(api.createReservation).mock.calls[0][1]
  async function citaDeDosServicios(propio = venue.products[0]) {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [propio, facial] })
    render(<BookingFlow props={props()} />); await flush()
    for (const nombre of [/Servicio propio/, /Facial/]) {
      fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
      fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
  }
  afterEach(() => state.clearCustomerSession('studio-a'))

  describe('PaymentChoiceInline y el botón «Reserva cita» contestan lo mismo', () => {
    it('mientras se consultan sus paquetes, sus datos y el botón se cierran: no cambia lo que ya mandó (hz:341cde6e:D1)', async () => {
      anaConCreditos([compartido(1)]); await citaDeDosServicios()
      let llega!: (x: unknown) => void; vi.mocked(api.getCustomerCredits).mockImplementationOnce(() => new Promise(si => { llega = si }) as any)
      vi.mocked(api.createReservation).mockReturnValue(new Promise(() => {}))
      const cerrado = () => (screen.getByLabelText(/personas/i).closest('fieldset') as HTMLFieldSetElement).disabled
      expect(cerrado()).toBe(false); fireEvent.click(reservar()); await flush()
      expect(cerrado()).toBe(true); expect(reservar().disabled).toBe(true); expect(api.createReservation).not.toHaveBeenCalled()
      await act(async () => llega({ customer: { id: 'c1' }, purchases: [] })); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1); expect(cerrado()).toBe(true)
    })
    it('1 crédito y 2 servicios: sin opción de paquete y botón prendido', async () => {
      anaConCreditos([compartido(1)])
      await citaDeDosServicios()
      expect(conCreditos()).toBeNull()
      expect(reservar().disabled).toBe(false)
    })

    it('2 créditos y 2 servicios: con opción de paquete, y el botón espera a que elija', async () => {
      anaConCreditos([compartido(2)])
      await citaDeDosServicios()
      expect(conCreditos()).toBeTruthy()
      expect(reservar().disabled).toBe(true)
    })

    it('el SERVIDOR dijo que un saldo de una sola clase no paga ese horario: sin opción de paquete y botón prendido', async () => {
      const veredicto = { sirve: false, motivo: 'VENCE_ANTES', paraHorario: '2026-10-08T16:00:00Z', paraLugares: 1 }
      anaConCreditos([compartido(8, { productId: 'service-a', covers: undefined, ...veredicto })])
      await openAppointmentForm()
      expect(conCreditos()).toBeNull()
      expect(reservar().disabled).toBe(false)
    })
  })

  // No cambia: una cita a medio cubrir es de hz:58b8415a:D1.
  it('enviar esa cita sin elegir: el selector de hoy ofrece el paquete, se manda UN id y el otro servicio queda por cobrar', async () => {
    anaConCreditos([compartido(1)])
    await citaDeDosServicios()
    fireEvent.click(reservar()); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Usar 1 crédito \(8 en total\)/ })); await flush()
    expect(mandado()).toMatchObject({ productIds: ['service-a', 'service-b'], creditItemBalanceId: 's' })
    expect(mandado().creditItemBalanceIds).toBeUndefined()
  })

  it('hz:99e19f75:D2: si el primero es gratis, no se le ofrece gastar la sesión en él aunque el otro sea de paga', async () => {
    anaConCreditos([compartido(1)])
    await citaDeDosServicios({ ...venue.products[0], price: 0 })
    fireEvent.click(reservar()); await flush()
    expect(mandado()).toMatchObject({ productIds: ['service-a', 'service-b'] })
    expect(mandado().creditItemBalanceId).toBeUndefined()
  })

  it('al reservar manda un id por servicio aunque se repita', async () => {
    anaConCreditos([compartido(2)])
    await citaDeDosServicios()
    fireEvent.click(screen.getByRole('button', { name: /Pagar con créditos/ })); await flush()
    fireEvent.click(reservar()); await flush()
    expect(mandado()).toMatchObject({ productIds: ['service-a', 'service-b'], creditItemBalanceIds: ['s', 's'] })
    expect(mandado().creditItemBalanceId).toBeUndefined()
  })
})

// Diseño 27-nov (portada): la entrada a reservar es el horario con la identidad del negocio; con clases y citas, «Clases | Citas».
describe('Portada: identidad del negocio, horario directo y «Clases | Citas»', () => {
  const lagree = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const }
  const barre = { ...venue.products[0], id: 'class-b', name: 'Barre', price: 325, duration: 50, type: 'CLASS' as const }
  const sesiones = { dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
    startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T17:50:00Z', available: true,
    classSessionId: 'session-lagree', productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2,
  }] }
  const soloClases: PublicVenueInfo = { ...venue, address: 'Calle Uno 10', products: [lagree] }
  // Un estudio con 2 clases y UN servicio de citas.
  const lasDos: PublicVenueInfo = { ...venue, address: 'Calle Uno 10', products: [lagree, barre, venue.products[0]] }
  afterEach(() => { cleanup(); state.hayClasesProximas.value = null; state.clearCustomerSession('studio-a') })

  function montar(info: PublicVenueInfo, extra: Partial<WidgetProps> = {}) {
    vi.mocked(api.getVenueInfo).mockResolvedValue(info)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue(sesiones)
    const p: WidgetProps = { ...props(), flowType: 'unified', ...extra }
    const navegaciones: unknown[] = []
    p.hostElement.addEventListener('avoqado:navigate', e => navegaciones.push((e as CustomEvent).detail))
    return { p, navegaciones, ...render(<BookingFlow props={p} />) }
  }

  it('negocio con clases y sin citas: no pregunta «¿Qué quieres reservar?»; la portada ES el horario', async () => {
    window.history.replaceState({}, '', '/studio-a')
    montar(soloClases); await flush()
    expect(screen.queryByText('¿Qué quieres reservar?')).toBeNull()
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
    expect(state.flowType.value).toBe('classes')
    // Sin citas no hay interruptor.
    expect(screen.queryByRole('button', { name: 'Citas' })).toBeNull()
  })

  it('las dos, en la página propia: abre en lo que tiene más y tocar «Citas» pide a la página cambiar su liga', async () => {
    window.history.replaceState({}, '', '/studio-a')
    const push = vi.spyOn(window.history, 'pushState')
    const { navegaciones } = montar(lasDos, { showIdentity: true }); await flush()
    expect(screen.queryByText('¿Qué quieres reservar?')).toBeNull()
    expect(screen.getByRole('button', { name: 'Clases' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Clases en grupo con horario fijo')).toBeTruthy()
    // La entrada reemplaza la liga de la portada (no deja /studio-a en el historial).
    expect(navegaciones).toEqual([{ flow: 'classes', replace: true }])
    fireEvent.click(screen.getByRole('button', { name: 'Citas' })); await flush()
    expect(navegaciones).toEqual([{ flow: 'classes', replace: true }, { flow: 'appointments' }])
    // El `pushState` y el `flow-type` los hace la página (index.html), no el widget.
    expect(push).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Citas' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('Sesiones sólo para ti: eliges el servicio, el día y la hora')).toBeTruthy()
  })

  // hz:dfe25992:D21: un restaurante que sólo reserva mesas no tiene servicios; su portada decía «No hay servicios disponibles», sin nada que tocar.
  // Si las recibe en línea lo dice el SERVIDOR (`tableBooking`), no el giro.
  describe('sin servicios ni clases', () => {
    beforeEach(() => { state.creditPacksLoaded.value = false })
    const vacio = (type: string): PublicVenueInfo => ({ ...venue, type, products: [], canCharge: true })
    const conMesas: PublicVenueInfo = { ...vacio('RESTAURANT'), tableBooking: { maxPartySize: 6 } }
    const paquete = { id: 'p1', name: 'Cuatro catas', price: 900, currency: 'MXN',
      items: [{ id: 'i1', quantity: 4, product: { id: 'cata', name: 'Cata', type: 'EVENT' } }] } as any
    const calendario = () => screen.queryByRole('button', { name: '8 de octubre de 2026' })
    const noRecibe = () => screen.queryByText('Este negocio no recibe reservas en línea por ahora.')

    it('recibe reservas de mesa: abre directo en el calendario', async () => {
      const { navegaciones } = montar(conMesas, { showIdentity: true }); await flush()
      expect(noRecibe()).toBeNull()
      expect(calendario()).toBeTruthy()
      expect(navegaciones).toEqual([{ flow: 'appointments', replace: true }])
    })

    it.each(['RESTAURANT', 'NIGHTCLUB'])('%s que no recibe mesas en línea: lo dice', async type => {
      montar({ ...vacio(type), tableBooking: null }); await flush()
      expect(noRecibe()).toBeTruthy()
      expect(calendario()).toBeNull()
    })

    it.each(['SALON', 'OTHER'])('%s: lo mismo de siempre', async type => {
      montar(vacio(type)); await flush()
      expect(screen.getByText('No hay servicios disponibles')).toBeTruthy()
      expect(noRecibe()).toBeNull()
    })

    it('pegado en el sitio del restaurante: reserva hasta el final con sus personas y sin servicio', async () => {
      const { navegaciones } = montar(conMesas); await flush()
      expect(navegaciones).toEqual([])
      fireEvent.change(screen.getByLabelText('¿Para cuántas personas?'), { target: { value: '4' } }); await flush()
      fireEvent.click(calendario()!); await flush()
      fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5500001234' } })
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reservar mesa' })); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      const pedido = vi.mocked(api.createReservation).mock.calls[0][1]
      expect(pedido).toMatchObject({ partySize: 4, startsAt: detail.startsAt })
      expect(pedido.productId).toBeUndefined()
    })

    it('restaurante con paquetes: siguen las dos pestañas y «Reservar» lleva al calendario', async () => {
      vi.mocked(api.getCreditPacks).mockResolvedValue([paquete])
      montar(conMesas); await flush()
      expect(screen.getByRole('tab', { name: 'Comprar paquetes' })).toBeTruthy()
      expect(noRecibe()).toBeNull()
      expect(screen.queryByText('Citas')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: /Mesa/ })); await flush()
      expect(calendario()).toBeTruthy()
    })

    it('restaurante que no recibe mesas en línea, con paquetes: «Reservar» lo dice y «Comprar paquetes» sigue sirviendo', async () => {
      vi.mocked(api.getCreditPacks).mockResolvedValue([paquete])
      montar({ ...vacio('RESTAURANT'), tableBooking: null }); await flush()
      expect(noRecibe()).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Mesa/ })).toBeNull()
      fireEvent.click(screen.getByRole('tab', { name: 'Comprar paquetes' })); await flush()
      expect(noRecibe()).toBeNull()
      expect(screen.getByText('Cuatro catas')).toBeTruthy()
    })

    it('mientras no llegan los paquetes (internet lento), el restaurante que recibe mesas no lee que no recibe reservas', async () => {
      vi.mocked(api.getCreditPacks).mockReturnValue(new Promise(() => {}))
      montar(conMesas); await flush()
      expect(noRecibe()).toBeNull()
      expect(screen.getByRole('button', { name: /Mesa/ })).toBeTruthy()
    })
  })

  it('incrustado en otro sitio: tocar «Citas» no cambia la URL del sitio; cambia el flujo por dentro con su servicio elegido', async () => {
    window.history.replaceState({}, '', '/pagina-del-estudio')
    const push = vi.spyOn(window.history, 'pushState')
    const replace = vi.spyOn(window.history, 'replaceState')
    const { navegaciones } = montar(lasDos); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Citas' })); await flush()
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(window.location.pathname).toBe('/pagina-del-estudio')
    expect(navegaciones).toEqual([])
    expect(state.flowType.value).toBe('appointments')
    expect(state.selectedProducts.value.map(x => x.id)).toEqual(['service-a'])
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
  })

  it('el apartado de la cita y la precarga de sus créditos siguen la señal del flujo (incrustado, sin cambiar el atributo)', async () => {
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    })
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.createHold).mockResolvedValue({ holdId: 'hold-cita', expiresAt: new Date(Date.now() + 600000).toISOString(), ttlSeconds: 600 })
    window.history.replaceState({}, '', '/pagina-del-estudio')
    montar(lasDos); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Citas' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    expect(api.createHold).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createHold).mock.calls[0][1]).toMatchObject({ productIds: ['service-a'] })
    // hz:58b8415a:D2: con el horario elegido, la precarga pide el veredicto del SERVIDOR para ESA hora.
    expect(api.getCustomerCredits).toHaveBeenCalledWith('studio-a', { seats: 1, productIds: ['service-a'], startsAt: '2026-10-08T16:00:00Z' }, 'tok-ana')
  })

  it('r2 B9: la página propia cambia `flow-type` (atrás, adelante o su liga) ⇒ el flujo nuevo empieza limpio', async () => {
    window.history.replaceState({}, '', '/studio-a/classes')
    const { p, rerender } = montar(lasDos, { showIdentity: true, flowType: 'classes' }); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Lagree.*11:00/ })); await flush()
    expect(screen.getByRole('button', { name: 'Reservar' })).toBeTruthy()
    window.history.replaceState({}, '', '/studio-a/appointments')
    rerender(<BookingFlow props={{ ...p, flowType: 'appointments' }} />); await flush()
    // Un estudio con 2 clases y UN servicio llega a citas con ese servicio ya elegido, como hoy.
    expect(state.selectedProducts.value.map(x => x.id)).toEqual(['service-a'])
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
    // De regreso a clases: el horario, no el detalle que quedó abierto.
    window.history.replaceState({}, '', '/studio-a/classes')
    rerender(<BookingFlow props={{ ...p, flowType: 'classes' }} />); await flush()
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reservar' })).toBeNull()
  })

  it('negocio sin clases: igual que hoy, va a citas; incrustado no toca la URL del sitio', async () => {
    window.history.replaceState({}, '', '/pagina-del-estudio')
    const replace = vi.spyOn(window.history, 'replaceState')
    const { navegaciones } = montar(venue); await flush()
    expect(screen.queryByText('¿Qué quieres reservar?')).toBeNull()
    expect(state.flowType.value).toBe('appointments')
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Clases' })).toBeNull()
    expect(replace).not.toHaveBeenCalled()
    expect(navegaciones).toEqual([])
  })

  it('negocio sin clases, en la página propia: va a citas y le pide a la página reemplazar su liga', async () => {
    window.history.replaceState({}, '', '/studio-a')
    const { navegaciones } = montar(venue, { showIdentity: true }); await flush()
    expect(state.flowType.value).toBe('appointments')
    expect(navegaciones).toEqual([{ flow: 'appointments', replace: true }])
  })

  it('la identidad del negocio sólo se pinta en la página propia (show-identity), con «Escríbenos» si puede recibir mensajes', async () => {
    window.history.replaceState({}, '', '/pagina-del-estudio')
    const incrustado = montar(soloClases); await flush()
    expect(document.querySelector('.avq-identidad')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Escríbenos' })).toBeNull()
    incrustado.unmount(); resetSignals()
    window.history.replaceState({}, '', '/studio-a')
    const propia = montar(soloClases, { showIdentity: true }); await flush()
    expect(document.querySelector('.avq-identidad-nombre')?.textContent).toBe('Studio A')
    expect(screen.getByRole('button', { name: 'Escríbenos' })).toBeTruthy()
    propia.unmount(); resetSignals()
    montar({ ...soloClases, chat: { mode: 'DISABLED', canMessage: false } }, { showIdentity: true }); await flush()
    expect(document.querySelector('.avq-identidad')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Escríbenos' })).toBeNull()
  })

  // W2 (banco, 27-nov): a 390 px el horario iba a 40 px del borde (12 de la página + 16 del widget + 12 de aquí). Ya no suma nada:
  // queda en 28 px, como la identidad; citas no cambia.
  it('celular (≤ 640 px): el horario no suma margen propio a los de la página y el widget (28 px en total; sin tocar citas)', async () => {
    window.history.replaceState({}, '', '/studio-a')
    montar(soloClases); await flush()
    expect(document.querySelector('.avq-classes-main .avq-horario')).not.toBeNull()
    const css = Array.from(document.querySelectorAll('style')).map(x => x.textContent ?? '').join('\n')
    expect(css).not.toMatch(/\.avq-classes-main\s*\{[^}]*padding-inline/)
    expect(css).not.toMatch(/\.avq-horario\s*\{[^}]*padding-inline/)
    expect(css).not.toMatch(/\.avq-appts-main\s*\{[^}]*padding-inline/)
  })

  it('una liga vieja a los paquetes (/<negocio>#packs) abre la lista de paquetes encima del horario', async () => {
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE, items: [{ ...PAQUETE.items[0], productId: 'class-a' }] }] as any)
    window.history.replaceState({}, '', '/studio-a#packs')
    montar({ ...soloClases, canCharge: true }, { showIdentity: true }); await flush()
    expect(screen.getByRole('dialog', { name: 'Comprar créditos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
  })
})

describe('Task 10: lo que la clienta ya tiene, en el horario', () => {
  const lagree = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const }
  const estudio: PublicVenueInfo = { ...venue, canCharge: true, products: [lagree] }
  const PAQ_LAGREE = { ...PAQUETE, id: 'pk-lagree', name: 'Paquete Lagree', items: [{ ...PAQUETE.items[0], productId: 'class-a' }] }
  const clase = (id: string, inicio: string, extra: Record<string, unknown> = {}) => ({
    startsAt: inicio, endsAt: new Date(new Date(inicio).getTime() + 50 * 60000).toISOString(), available: true,
    classSessionId: id, productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2, ...extra,
  })
  // Jueves 8 de octubre en CDMX (UTC−6): 11:00, 13:00 (llena) y 15:00.
  const s11 = clase('s-11', '2026-10-08T17:00:00Z')
  const s13 = clase('s-13', '2026-10-08T19:00:00Z', { available: false, remaining: 0, enrolled: 10 })
  const s15 = clase('s-15', '2026-10-08T21:00:00Z')
  const SES_ANA = { token: 'tok-ana', customer: ANA, contactos: [TEL] }
  const SES_BEA = { token: 'tok-bea', customer: BEA, contactos: [TEL] }
  const VENTANA = { dateFrom: '2026-10-06', dateTo: '2026-11-05' }

  function saldo(...compras: Array<{ id: string; restante: number; original: number; vence?: string; ilimitado?: boolean }>): CustomerCreditBalance {
    return {
      customer: null,
      purchases: compras.map(c => ({
        id: `compra-${c.id}`, creditPack: { name: c.ilimitado ? 'Ilimitado' : `Paquete de ${c.original}` }, expiresAt: c.vence, status: 'ACTIVE',
        itemBalances: [{
          id: c.id, productId: 'class-a', product: { id: 'class-a', name: 'Lagree', type: 'CLASS' },
          originalQuantity: c.ilimitado ? 99999 : c.original, remainingQuantity: c.ilimitado ? 99998 : c.restante, unlimited: c.ilimitado,
        }],
      })),
    }
  }
  const mia = (classSessionId: string, extra: Partial<MiReservaDeClase> = {}): MiReservaDeClase => ({
    classSessionId, spotIds: [], confirmationCode: `C-${classSessionId}`, cancelSecret: `sec-${classSessionId}`,
    startsAt: '2026-10-08T17:00:00Z', status: 'CONFIRMED', depositStatus: null, usedUnlimited: false, envio: null, ...extra,
  })
  const pagina = (reservations: MiReservaDeClase[], extra: Record<string, unknown> = {}) =>
    ({ reservations, total: reservations.length, nextCursor: null, unlimitedUsedSessionIds: [] as string[], ...extra })
  const entrar = (slug: string, ses: typeof SES_ANA) => {
    state.bindCustomerSessionToVenue(slug)
    guardarSesion(slug, { ...ses, guardadaEn: Date.now() })
    state.entroAqui(slug, leerSesion(slug)!)
  }
  const fila = (re: RegExp, dentro: HTMLElement = document.body) => within(dentro).getByRole('button', { name: re }) as HTMLButtonElement
  const franja = (dentro: ParentNode = document) => dentro.querySelector('.avq-franja')?.textContent ?? null
  async function horario(slots = [s11, s13, s15]) {
    vi.mocked(api.getVenueInfo).mockResolvedValue(estudio)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots })
    window.history.replaceState({}, '', '/studio-a/classes')
    const r = render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />)
    await flush(); await flush()
    return r
  }

  beforeEach(() => {
    fijarPagina('studio-a', 'reservas', null); fijarPagina('studio-b', 'reservas', null)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'b5', restante: 4, original: 5, vence: '2026-12-11T18:00:00Z' }))
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([]))
  })
  afterEach(() => { cleanup(); fijarPagina('studio-a', 'reservas', null); fijarPagina('studio-b', 'reservas', null) })

  it('con sesión y un paquete de 5 con 4: «Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic»; el costado ya no le vende el paquete', async () => {
    entrar('studio-a', SES_ANA)
    await horario()
    expect(franja()).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
    // El saldo se lee SIN productId (con él, el SERVIDOR recorta los saldos y «sesiones de Lagree» saldría mal).
    expect(api.getCustomerCredits).toHaveBeenCalledWith('studio-a', {}, 'tok-ana')
    const costado = document.querySelector('.avq-classes-sidebar') as HTMLElement
    expect(costado.textContent).toContain('Tu paquete: 4 de 5 · vence el 11 dic')
    expect(costado.textContent).not.toContain('Paquete Lagree')
    expect(costado.textContent).toContain('Ana')
    // Las clases que su paquete paga dicen «Incluida en tu paquete», no el precio suelto.
    expect(within(fila(/Lagree.*11:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
    expect(fila(/Lagree.*11:00/).textContent).not.toContain('$325')
  })

  it('hz:cf6cbc51:D5: un total para varias: la franja dice «clases» y la que no es la primera también dice «Incluida»', async () => {
    entrar('studio-a', SES_ANA)
    const c = saldo({ id: 's', restante: 5, original: 8, vence: '2026-12-11T18:00:00Z' })
    const covers = [{ id: 'class-b', name: 'Hatha', type: 'CLASS' }, { id: 'class-a', name: 'Lagree', type: 'CLASS' }]
    vi.mocked(api.getCustomerCredits).mockResolvedValue({
      ...c, purchases: c.purchases.map(p => ({ ...p, itemBalances: p.itemBalances.map(b => ({ ...b, productId: 'class-b', covers })) })),
    })
    await horario()
    expect(franja()).toBe('Hola, Ana · tienes 5 clases · vencen el 11 dic')
    expect(within(fila(/Lagree.*11:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
  })

  it('una sesión: «tienes 1 sesión de Lagree · vence el …»; un Ilimitado nunca enseña su número', async () => {
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'b1', restante: 1, original: 5, vence: '2026-12-11T18:00:00Z' }))
    const r = await horario()
    expect(franja()).toBe('Hola, Ana · tienes 1 sesión de Lagree · vence el 11 dic')
    r.unmount()
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-12-20T18:00:00Z' }))
    await horario()
    expect(franja()).toBe('Hola, Ana · tienes Ilimitado de Lagree · vence el 20 dic')
    const costado = document.querySelector('.avq-classes-sidebar') as HTMLElement
    expect(costado.textContent).toContain('Tu paquete: Ilimitado · vence el 20 dic')
    expect(document.body.textContent).not.toMatch(/9999/)
  })

  it('sus clases se marcan «Reservada · lugar 3», «Falta pagar» o «Por aprobar»; tocar la suya, aunque esté llena, abre el detalle', async () => {
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([
      mia('s-11', { spotIds: ['3'] }),
      mia('s-13', { status: 'PENDING', depositStatus: 'PENDING', startsAt: s13.startsAt }),
      mia('s-15', { status: 'PENDING', depositStatus: null, startsAt: s15.startsAt }),
    ]))
    await horario()
    // La misma ventana que el horario, con el token de ESTE estudio.
    expect(api.getMisReservasDeClase).toHaveBeenCalledWith('studio-a', VENTANA, 'tok-ana')
    expect(within(fila(/Lagree.*11:00/)).getByText('Reservada · lugar 3')).toBeTruthy()
    expect(within(fila(/Lagree.*13:00/)).getByText('Falta pagar')).toBeTruthy()
    expect(within(fila(/Lagree.*15:00/)).getByText('Por aprobar')).toBeTruthy()
    const llena = fila(/Lagree.*13:00/)
    expect(llena.disabled).toBe(false)
    fireEvent.click(llena); await flush()
    // Ruling 1: abre el DETALLE de la clase (Task 11 dibuja ahí «Ya tienes lugar en esta clase»).
    expect(screen.getByRole('button', { name: 'Horario' })).toBeTruthy()
    expect(state.selectedSlot.value?.classSessionId).toBe('s-13')
  })

  it('hz:dfe25992:D18: con mapa, el horario, la vista de semana y el detalle dicen el número del lugar («16»), no su id («r3c3»)', async () => {
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['r3c3'] })]))
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...estudio, products: estudio.products.map((p: any) => ({
      ...p, layoutConfig: { iconType: 'bike', rows: 4, cols: 5, spots: [{ id: 'r3c3', row: 3, col: 3, label: '16', enabled: true }] },
    })) } as any)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11] })
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
    expect(within(fila(/Lagree.*11:00/)).getByText('Reservada · lugar 16')).toBeTruthy()
    fireEvent.click(fila(/Lagree.*11:00/)); await flush()
    expect(document.body.textContent).toMatch(/Ya tienes lugar en esta clase · lugar 16/i)
    expect(document.body.textContent).not.toContain('r3c3')
  })

  it('«Incluida» se decide por sesión: no después de que vence el Ilimitado, ni donde ya lo usó', async () => {
    entrar('studio-a', SES_ANA)
    // El Ilimitado vence el jueves 8 a las 14:00 de CDMX.
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-10-08T20:00:00Z' }))
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([], { unlimitedUsedSessionIds: ['s-11'] }))
    const s12 = clase('s-12', '2026-10-08T18:00:00Z')
    await horario([s11, s12, s15])
    expect(within(fila(/Lagree.*12:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
    // 15:00 empieza después de que vence: precio suelto.
    expect(fila(/Lagree.*15:00/).textContent).not.toContain('Incluida')
    expect(within(fila(/Lagree.*15:00/)).getByText('$325 · clase suelta')).toBeTruthy()
    // 11:00: ya usó su Ilimitado en esa clase (el SERVIDOR rechaza el segundo).
    expect(fila(/Lagree.*11:00/).textContent).not.toContain('Incluida')
    // Y no se marca como reservada: usar el Ilimitado no es lo mismo que tener lugar.
    expect(fila(/Lagree.*11:00/).textContent).not.toContain('Reservada')
  })

  // hz:79185340:D6: el SERVIDOR manda `noAntesDe` en el saldo del Ilimitado; el horario de la semana lo lee una sola vez y sin horario.
  it('hz:79185340:D6: un Ilimitado con noAntesDe no marca «Incluida» las clases de antes; la franja lo sigue enseñando aunque hoy sea antes de esa fecha', async () => {
    entrar('studio-a', SES_ANA)
    const c = saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2099-12-31T18:00:00Z' })
    // Hoy es 6-oct. El Ilimitado cubre clases desde el 8-oct 14:00 (CDMX): 11:00 y 12:00 quedan fuera, 15:00 entra.
    vi.mocked(api.getCustomerCredits).mockResolvedValue({
      ...c, purchases: c.purchases.map(p => ({ ...p, itemBalances: p.itemBalances.map(b => ({ ...b, noAntesDe: '2026-10-08T20:00:00Z' })) })),
    })
    const s12 = clase('s-12', '2026-10-08T18:00:00Z')
    await horario([s11, s12, s15])
    expect(fila(/Lagree.*11:00/).textContent).not.toContain('Incluida')
    expect(fila(/Lagree.*12:00/).textContent).not.toContain('Incluida')
    expect(within(fila(/Lagree.*15:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
    // La franja pregunta con «ahora» (6-oct), no con una clase: sigue diciendo que tiene el Ilimitado.
    expect(franja()).toContain('tienes Ilimitado de Lagree')
    const costado = document.querySelector('.avq-classes-sidebar') as HTMLElement
    expect(costado.textContent).toContain('Tu paquete: Ilimitado')
    // Y todo salió del saldo que ya se había leído, sin pedirle otra cosa al SERVIDOR.
    expect(api.getCustomerCredits).toHaveBeenCalledTimes(1)
  })

  it('hz:79185340:D6: una compra sin estrenar se enseña en la franja como «Empieza en tu primera clase · 30 días»', async () => {
    entrar('studio-a', SES_ANA)
    const c = saldo({ id: 'b8', restante: 8, original: 8 })
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ ...c, purchases: c.purchases.map(p => ({ ...p, daysFromFirstClass: 30 })) })
    await horario()
    expect(franja()).toBe('Hola, Ana · tienes 8 sesiones de Lagree · Empieza en tu primera clase · 30 días')
    expect(within(fila(/Lagree.*11:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
  })

  it('con 250 reservas en el rango recorre las tres páginas y marca todas', async () => {
    entrar('studio-a', SES_ANA)
    const relleno = (n: number, desde: number) => Array.from({ length: n }, (_, i) => mia(`otra-${desde + i}`))
    vi.mocked(api.getMisReservasDeClase)
      .mockResolvedValueOnce(pagina([mia('s-11', { spotIds: ['1'] }), ...relleno(99, 0)], { total: 250, nextCursor: 'p2' }))
      .mockResolvedValueOnce(pagina([...relleno(99, 99), mia('s-13', { spotIds: ['2'] })], { total: 250, nextCursor: 'p3' }))
      .mockResolvedValueOnce(pagina([...relleno(49, 198), mia('s-15', { spotIds: ['5'] })], { total: 250, nextCursor: null }))
    await horario(); await flush()
    expect(vi.mocked(api.getMisReservasDeClase).mock.calls).toEqual([
      ['studio-a', VENTANA, 'tok-ana'],
      ['studio-a', { ...VENTANA, cursor: 'p2' }, 'tok-ana'],
      ['studio-a', { ...VENTANA, cursor: 'p3' }, 'tok-ana'],
    ])
    expect(within(fila(/Lagree.*11:00/)).getByText('Reservada · lugar 1')).toBeTruthy()
    expect(within(fila(/Lagree.*13:00/)).getByText('Reservada · lugar 2')).toBeTruthy()
    expect(within(fila(/Lagree.*15:00/)).getByText('Reservada · lugar 5')).toBeTruthy()
  })

  it('sin sesión: ni franja ni marcas, y no se llama a ninguna de las dos lecturas', async () => {
    const r = await horario()
    expect(api.getCustomerCredits).not.toHaveBeenCalled()
    expect(api.getMisReservasDeClase).not.toHaveBeenCalled()
    expect(franja()).toBeNull()
    expect(r.container.textContent).not.toMatch(/Reservada|Tu paquete|Incluida/)
    expect(fila(/Lagree.*13:00/).disabled).toBe(true)
    expect(within(fila(/Lagree.*11:00/)).getByText('$325 · clase suelta')).toBeTruthy()
  })

  it.each([
    ['el saldo', () => vi.mocked(api.getCustomerCredits).mockRejectedValue(Object.assign(new Error('x'), { status: 500 }))],
    ['sus reservas (SERVIDOR viejo, 404)', () => vi.mocked(api.getMisReservasDeClase).mockRejectedValue(Object.assign(new Error('x'), { status: 404 }))],
  ])('si falla %s, el horario se ve igual sin esa parte y sin avisos de error', async (_que, fallar) => {
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['3'] })]))
    fallar()
    await horario()
    const fallaElSaldo = _que === 'el saldo'
    expect(franja()).toBe(fallaElSaldo ? null : 'Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
    expect(fila(/Lagree.*11:00/).textContent?.includes('Reservada · lugar 3')).toBe(fallaElSaldo)
    expect(fila(/Lagree.*15:00/)).toBeTruthy()
    expect(state.toastMessage.value).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('dos <avoqado-booking> de dos estudios: cada uno pinta sólo el nombre, saldo y reservas de SU estudio', async () => {
    entrar('studio-a', SES_ANA)
    entrar('studio-b', SES_BEA) // el último en montarse: las señales compartidas son de Bea
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...estudio, slug, name: slug === 'studio-a' ? 'Studio A' : 'Studio B' }))
    vi.mocked(api.getClassSessionsRange).mockImplementation(async slug => ({
      ...VENTANA, slots: [clase(slug === 'studio-a' ? 'sa-11' : 'sb-11', '2026-10-08T17:00:00Z')],
    }))
    vi.mocked(api.getCustomerCredits).mockImplementation(async (slug: string) => slug === 'studio-a'
      ? saldo({ id: 'ba', restante: 4, original: 5, vence: '2026-12-11T18:00:00Z' })
      : saldo({ id: 'bb', restante: 2, original: 10, vence: '2026-12-20T18:00:00Z' }))
    vi.mocked(api.getMisReservasDeClase).mockImplementation(async (slug: string) =>
      pagina([slug === 'studio-a' ? mia('sa-11', { spotIds: ['3'] }) : mia('sb-11', { spotIds: ['7'] })]))
    window.history.replaceState({}, '', '/pagina-con-dos-estudios')
    const a = render(<BookingFlow props={{ ...props('studio-a'), flowType: 'classes' }} />)
    const b = render(<BookingFlow props={{ ...props('studio-b'), flowType: 'classes' }} />)
    await flush(); await flush()
    const enA = a.container as HTMLElement
    const enB = b.container as HTMLElement
    expect(franja(enA)).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
    expect(franja(enB)).toBe('Hola, Bea · tienes 2 sesiones de Lagree · vencen el 20 dic')
    expect(within(fila(/Lagree.*11:00/, enA)).getByText('Reservada · lugar 3')).toBeTruthy()
    expect(within(fila(/Lagree.*11:00/, enB)).getByText('Reservada · lugar 7')).toBeTruthy()
    expect(enA.textContent).not.toMatch(/Bea|lugar 7|2 de 10/)
    expect(enB.textContent).not.toMatch(/Ana|lugar 3|4 de 5/)
    // Cada lectura sale con el token de SU estudio.
    for (const [slug, , token] of [...vi.mocked(api.getCustomerCredits).mock.calls, ...vi.mocked(api.getMisReservasDeClase).mock.calls]) {
      expect(token).toBe(slug === 'studio-a' ? 'tok-ana' : 'tok-bea')
    }
  })

  // W4 (banco, 27-nov): con dos estudios DISTINTOS en la página (sus clases no son las mismas), el primero perdía la franja
  // «Hola, Ana · tienes …» al montarse el segundo: la franja buscaba la clase que paga su saldo entre los productos de la señal
  // compartida `venueInfo`, que es del último estudio que cargó. Cada widget la busca entre los productos de SU estudio.
  it('dos estudios con clases distintas: al montarse el segundo, el primero conserva su franja (y el segundo no pinta la de Ana)', async () => {
    const yoga = { ...lagree, id: 'class-y', name: 'Yoga', price: 280 }
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => slug === 'studio-a'
      ? { ...estudio, slug, name: 'Studio A', products: [lagree] }
      : { ...estudio, slug, name: 'Studio B', products: [yoga] })
    vi.mocked(api.getClassSessionsRange).mockImplementation(async slug => ({
      ...VENTANA,
      slots: [slug === 'studio-a' ? clase('sa-11', '2026-10-08T17:00:00Z') : { ...clase('sb-11', '2026-10-08T17:00:00Z'), productId: 'class-y', productName: 'Yoga' }],
    }))
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('sa-11', { spotIds: ['3'] })]))
    window.history.replaceState({}, '', '/pagina-con-dos-estudios')
    const a = render(<BookingFlow props={{ ...props('studio-a'), flowType: 'classes' }} />)
    await flush(); await flush()
    const enA = a.container as HTMLElement
    expect(franja(enA)).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')

    const b = render(<BookingFlow props={{ ...props('studio-b'), flowType: 'classes' }} />)
    await flush(); await flush()
    const enB = b.container as HTMLElement
    expect(franja(enA)).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
    expect(within(fila(/Lagree.*11:00/, enA)).getByText('Reservada · lugar 3')).toBeTruthy()
    // El segundo estudio no tiene sesión de Ana: ni franja ni nada de ella.
    expect(franja(enB)).toBeNull()
    expect(enB.textContent).not.toMatch(/Ana|Reservada|Tu paquete|sesiones de Lagree|lugar 3/)
    expect(api.getCustomerCredits).not.toHaveBeenCalledWith('studio-b', expect.anything(), expect.anything())
  })

  it('fix r1: con un Ilimitado, la clase que ya reservó (donde ya lo usó) no enseña precio junto a «Reservada»', async () => {
    entrar('studio-a', SES_ANA)
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-12-20T18:00:00Z' }))
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['3'], usedUnlimited: true })], {
      unlimitedUsedSessionIds: ['s-11'],
    }))
    await horario()
    const suya = fila(/Lagree.*11:00/)
    expect(within(suya).getByText('Reservada · lugar 3')).toBeTruthy()
    expect(suya.textContent).not.toMatch(/\$|clase suelta|Incluida/)
    // Las demás: su Ilimitado las paga.
    expect(within(fila(/Lagree.*15:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
  })

  it('fix r1: vuelve de Stripe y el paquete llega en el sondeo ⇒ la franja y «Incluida» se ponen al día sin recargar', async () => {
    entrar('studio-a', SES_ANA)
    let comprado = false
    vi.mocked(api.getCustomerCredits).mockImplementation(async () => (comprado
      ? saldo({ id: 'b5', restante: 5, original: 5, vence: '2026-12-11T18:00:00Z' })
      : { customer: null, purchases: [] }))
    sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: 'studio-a', cliente: ANA.id }))
    vi.mocked(api.getVenueInfo).mockResolvedValue(estudio)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11, s13, s15] })
    window.history.replaceState({}, '', '/studio-a/classes?avq_credits=success')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />)
    await flush(); await flush()
    expect(franja()).toBeNull()
    expect(within(fila(/Lagree.*11:00/)).getByText('$325 · clase suelta')).toBeTruthy()
    comprado = true // el aviso de Stripe acreditó el paquete
    await advance(1500); await flush()
    expect(franja()).toBe('Hola, Ana · tienes 5 sesiones de Lagree · vencen el 11 dic')
    expect(within(fila(/Lagree.*11:00/)).getByText('Incluida en tu paquete')).toBeTruthy()
  })

  it('hz:8c06746c:D2: «Mi cuenta» leyó el pago antes que estas reservas ⇒ el saldo también se pone al día (codex r2 #4)', async () => {
    entrar('studio-a', SES_ANA)
    state.paquetePagadoEn.value = { venue: 'studio-a', cliente: ANA.id }
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'b5', restante: 5, original: 5, vence: '2026-12-11T18:00:00Z' }))
    vi.mocked(api.getVenueInfo).mockResolvedValue(estudio)
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11, s13, s15] })
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />)
    await flush(); await flush()
    expect(franja()).toBe('Hola, Ana · tienes 5 sesiones de Lagree · vencen el 11 dic')
    state.paquetePagadoEn.value = null
  })

  describe('hz:8c06746c:D2: el saldo nuevo con más de un horario en la página', () => {
    const LAGREE_5 = () => saldo({ id: 'b5', restante: 5, original: 5, vence: '2026-12-11T18:00:00Z' })
    const NADA = { customer: null, purchases: [] }
    const horarioDe = (cual = '') => <BookingFlow key={cual} props={{ ...props(), flowType: 'classes' }} />
    const incluidas = () => screen.queryAllByText('Incluida en tu paquete').length > 0
    beforeEach(() => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio)
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11, s13, s15] })
      vi.mocked(api.getCustomerCredits).mockResolvedValue(NADA)
    })
    afterEach(() => { state.paquetePagadoEn.value = null })
    const paga = async () => { await act(async () => { state.paquetePagadoEn.value = { venue: 'studio-a', cliente: ANA.id } }); await flush() }

    it('los dos horarios quedan al día, no sólo el que preguntó (codex r4 #2)', async () => {
      const { container } = render(<><div id="uno">{horarioDe()}</div><div id="dos">{horarioDe()}</div></>); await flush(); await flush()
      await paga(); expect(incluidas()).toBe(false)
      vi.mocked(api.getCustomerCredits).mockResolvedValue(LAGREE_5())
      await advance(1500); await flush()
      for (const cual of ['#uno', '#dos']) expect(within(fila(/Lagree.*11:00/, container.querySelector<HTMLElement>(cual)!)).getByText('Incluida en tu paquete')).toBeTruthy()
    })

    it('con dos horarios se pregunta UNA vez, y lo que se ve sale de lo que cada uno relee después (codex r3 #1, r7 #1)', async () => {
      const { container } = render(<><div id="uno">{horarioDe()}</div><div id="dos">{horarioDe()}</div></>); await flush(); await flush()
      const llegan: ((v: unknown) => void)[] = [], antes = vi.mocked(api.getCustomerCredits).mock.calls.length
      vi.mocked(api.getCustomerCredits).mockImplementation(() => new Promise(r => { llegan.push(r as any) }))
      await paga(); expect(llegan).toHaveLength(1)
      await act(async () => { llegan[0](LAGREE_5()) }); await flush()
      expect(vi.mocked(api.getCustomerCredits).mock.calls.length - antes).toBe(3) // la pregunta y la relectura de cada horario
      await act(async () => { llegan[2](LAGREE_5()); llegan[1](LAGREE_5()) }); await flush()
      for (const cual of ['#uno', '#dos']) expect(within(fila(/Lagree.*11:00/, container.querySelector<HTMLElement>(cual)!)).getByText('Incluida en tu paquete')).toBeTruthy()
    })

    it('cerró la ventana antes de que llegara y la volvió a abrir: lo retoma (codex r4 #3)', async () => {
      const { rerender } = render(horarioDe('1')); await flush(); await flush()
      await paga()
      rerender(horarioDe('2')); await flush(); await flush()
      expect(incluidas()).toBe(false)
      vi.mocked(api.getCustomerCredits).mockResolvedValue(LAGREE_5())
      await advance(1500); await flush()
      expect(incluidas()).toBe(true)
    })

    it('el sitio cambió esas reservas por otras: la respuesta atrasada no le toca el saldo a la cita nueva, y el horario nuevo sí relee (codex r11 #1)', async () => {
      const { rerender } = render(horarioDe('1')); await flush(); await flush()
      let llega = (_: unknown) => {}
      vi.mocked(api.getCustomerCredits).mockReturnValueOnce(new Promise(r => { llega = r }) as any)
      await paga()
      rerender(horarioDe('2')); await flush(); await flush()
      const deSuCita = LAGREE_5(); state.customerCredits.value = deSuCita
      vi.mocked(api.getCustomerCredits).mockClear().mockResolvedValue(LAGREE_5())
      await act(async () => { llega(saldo({ id: 'viejo', restante: 1, original: 4, vence: '2026-10-11T18:00:00Z' })) }); await flush()
      expect(state.customerCredits.value).toBe(deSuCita)
      expect(api.getCustomerCredits).toHaveBeenCalledTimes(1)
      expect(incluidas()).toBe(true)
    })

    it('con otro negocio activo en la página, pregunta con la sesión de ÉSTE y su horario queda al día (codex r3 #4)', async () => {
      render(horarioDe()); await flush(); await flush()
      await act(async () => { state.bindCustomerSessionToVenue('studio-b') }); await flush()
      vi.mocked(api.getCustomerCredits).mockClear().mockResolvedValue(LAGREE_5())
      await paga(); await flush()
      expect(vi.mocked(api.getCustomerCredits).mock.calls.every(([negocio, , token]) => negocio === 'studio-a' && token === 'tok-ana')).toBe(true)
      expect(incluidas()).toBe(true)
    })

    it('vuelve sin sesión y luego entra otra persona: no se pregunta por una compra que no es suya', async () => {
      state.clearCustomerSession('studio-a')
      render(horarioDe()); await flush(); await flush()
      vi.mocked(api.getCustomerCredits).mockClear()
      await paga(); expect(api.getCustomerCredits).not.toHaveBeenCalled()
      await act(async () => { entrar('studio-a', SES_BEA) }); await flush()
      const deBea = vi.mocked(api.getCustomerCredits).mock.calls.length
      await advance(1500 * 5); await flush()
      expect(vi.mocked(api.getCustomerCredits).mock.calls.length).toBe(deBea) // sólo leyó lo suyo
    })
  })

  it('hz:8c06746c:D2: el sitio le pone el negocio después de montarlas ⇒ el aviso sale cuando ya sabe cuál es (codex r2 #3)', async () => {
    window.history.replaceState({}, '', '/studio-a/classes?avq_credits=success')
    const { rerender } = render(<BookingFlow props={{ ...props(), venue: '', flowType: 'classes' }} />); await flush()
    expect(state.paquetePagadoEn.value).toBeNull()
    rerender(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
    expect(state.paquetePagadoEn.value).toEqual(PAGADO)
    state.paquetePagadoEn.value = null
  })

  describe('fix r1: al volver a la pestaña', () => {
    let visible = true
    beforeEach(() => {
      visible = true
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (visible ? 'visible' : 'hidden') })
    })
    afterEach(() => { delete (document as any).visibilityState })

    it('después de un rato fuera, vuelve a leer su saldo y sus reservas (compró o reservó en otra pestaña)', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: null, purchases: [] })
      await horario()
      expect(franja()).toBeNull()
      const lecturas = vi.mocked(api.getMisReservasDeClase).mock.calls.length
      visible = false
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      await advance(6 * 60 * 1000)
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'b5', restante: 4, original: 5, vence: '2026-12-11T18:00:00Z' }))
      vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-15', { spotIds: ['8'] })]))
      visible = true
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush(); await flush()
      expect(vi.mocked(api.getMisReservasDeClase).mock.calls.length).toBe(lecturas + 1)
      expect(franja()).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
      expect(within(fila(/Lagree.*15:00/)).getByText('Reservada · lugar 8')).toBeTruthy()
    })
  })

  it('cambia de cuenta en el mismo estudio: lo de Ana se borra al instante y su respuesta tardía no se pinta', async () => {
    let reservasDeAna!: (p: ReturnType<typeof pagina>) => void
    vi.mocked(api.getCustomerCredits).mockImplementation((_s: string, _p: unknown, token: string) =>
      token === 'tok-ana' ? Promise.resolve(saldo({ id: 'b5', restante: 4, original: 5, vence: '2026-12-11T18:00:00Z' })) : new Promise(() => {}))
    vi.mocked(api.getMisReservasDeClase).mockImplementation((_s: string, _p: unknown, token: string) =>
      token === 'tok-ana' ? new Promise(ok => { reservasDeAna = ok }) : new Promise(() => {}))
    entrar('studio-a', SES_ANA)
    await horario()
    expect(franja()).toBe('Hola, Ana · tienes 4 sesiones de Lagree · vencen el 11 dic')
    await act(async () => {
      guardarSesion('studio-a', { ...SES_BEA, guardadaEn: Date.now() })
      state.entroAqui('studio-a', leerSesion('studio-a')!)
    })
    await flush()
    expect(franja()).toBeNull()
    expect(document.body.textContent).not.toContain('4 de 5')
    await act(async () => reservasDeAna(pagina([mia('s-11', { spotIds: ['3'] })]))); await flush()
    expect(document.body.textContent).not.toContain('Reservada')
    expect(api.getCustomerCredits).toHaveBeenCalledWith('studio-a', {}, 'tok-bea')
    expect(api.getMisReservasDeClase).toHaveBeenCalledWith('studio-a', VENTANA, 'tok-bea')
  })

  describe('Task 11: el detalle de la clase', () => {
    // Jueves 8 a las 15:00 de CDMX; «ahora» es el martes 6 a las 12:00.
    const POLITICA = { allowCustomerCancel: true, minHoursBeforeStart: null, creditRefundMode: 'TIME_BASED' as const,
      creditFreeRefundHoursBefore: 24, creditLateRefundPercent: 0 }
    const sinRastroDePolitica = () => expect(document.body.textContent).not.toMatch(/cancela|12\s?h/i)

    it('tocar su clase marcada ⇒ «Ya tienes lugar en esta clase · lugar 3»; «Ver mi reserva» abre «Gestionar» con su cancelSecret', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['3'] })]))
      await horario()
      fireEvent.click(fila(/Lagree.*11:00/)); await flush()
      expect(screen.getByText('Ya tienes lugar en esta clase · lugar 3')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Reservar' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Ver mi reserva' })); await flush()
      expect(state.manageSecret.value).toBe('sec-s-11')
      expect(vi.mocked(api.getReservation).mock.calls[0].slice(0, 2)).toEqual(['studio-a', 'sec-s-11'])
      expect(screen.queryByText('Ya tienes lugar en esta clase · lugar 3')).toBeNull()
      expect(api.createReservation).not.toHaveBeenCalled()
    })

    // codex-r2 #1: el detalle quedaba abierto detrás, ya sin horario elegido, y la página se veía vacía, sin un botón para seguir.
    it('con una clase abierta, «Mi cuenta» → «Gestionar» → «Hacer una Nueva Reservación» regresa al horario', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getCustomerPortal).mockResolvedValue({
        customer: { id: ANA.id, firstName: 'Ana', lastName: null, email: null, phone: null, loyaltyPoints: 0, totalVisits: 0 },
        reservations: { upcoming: [{ id: 'r1', confirmationCode: 'C-1', cancelSecret: 'sec-s-11', status: 'CONFIRMED', startsAt: '2026-10-08T17:00:00Z',
          endsAt: '2026-10-08T17:50:00Z', partySize: 1, product: null }], past: [] },
        credits: { purchases: [] }, invitadaRequiereEntrar: false, otraFicha: null, descuentos: { items: [], total: 0, nextCursor: null },
        tarjetas: { items: [], total: 0, nextCursor: null }, pedidos: { items: [], total: 0, nextCursor: null },
      } as any)
      await horario()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      await act(async () => { state.showPortal.value = true }); await flush(); await flush()
      fireEvent.click(screen.getAllByRole('button', { name: 'Gestionar' })[0]); await flush(); await flush()
      fireEvent.click(screen.getByRole('button', { name: 'Hacer una Nueva Reservación' })); await flush(); await flush()
      expect(fila(/Lagree.*11:00/)).toBeTruthy()
    })

    it('«Reservar otro lugar para alguien» sigue el flujo normal sin mandar nada al SERVIDOR y deja la marca para la confirmación', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['3'] })]))
      await horario()
      fireEvent.click(fila(/Lagree.*11:00/)); await flush()
      fireEvent.click(screen.getByRole('button', { name: 'Reservar otro lugar para alguien' })); await flush()
      expect(screen.queryByText('Ya tienes lugar en esta clase · lugar 3')).toBeNull()
      expect(state.selectedSlot.value?.classSessionId).toBe('s-11')
      // Para Task 13: «Otro lugar en esta clase» y sin Ilimitado. Sólo vale para ESA clase.
      expect(state.otroLugarEnLaClase.value).toBe('s-11')
      expect(state.esOtroLugarEnLaClase()).toBe(true)
      expect(api.createReservation).not.toHaveBeenCalled()
      expect(api.createHold).not.toHaveBeenCalled()
    })

    it('«Reservar» a secas no deja la marca, y la marca sólo vale para la clase en que se tocó', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-11', { spotIds: ['3'] })]))
      await horario()
      // Una marca vieja (de otra visita a la de las 15:00) no sobrevive a volver a tocar la clase en el horario.
      state.otroLugarEnLaClase.value = 's-15'
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(state.otroLugarEnLaClase.value).toBeNull()
      expect(screen.queryByText(/Ya tienes lugar/)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Reservar' })); await flush()
      expect(state.otroLugarEnLaClase.value).toBeNull()
      expect(state.esOtroLugarEnLaClase()).toBe(false)
      // La de otra clase no cuenta para la elegida.
      state.otroLugarEnLaClase.value = 's-11'
      expect(state.esOtroLugarEnLaClase()).toBe(false)
    })

    it('con la clase llena y su lugar, «Reservar otro lugar» no aparece', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getMisReservasDeClase).mockResolvedValue(pagina([mia('s-13', { spotIds: ['4'], startsAt: s13.startsAt })]))
      await horario()
      fireEvent.click(fila(/Lagree.*13:00/)); await flush()
      expect(screen.getByText('Ya tienes lugar en esta clase · lugar 4')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Ver mi reserva' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /otro lugar/ })).toBeNull()
    })

    it('con su paquete: «Incluida en tu paquete», «Te quedan 4 sesiones de Lagree» y la política real del SERVIDOR; sin «o 1 crédito»', async () => {
      entrar('studio-a', SES_ANA)
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...estudio, cancellationPolicy: POLITICA })
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11, s13, s15] })
      window.history.replaceState({}, '', '/studio-a/classes')
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(screen.getByText('Incluida en tu paquete')).toBeTruthy()
      expect(screen.getByText('Te quedan 4 sesiones de Lagree · vencen el 11 dic')).toBeTruthy()
      expect(screen.getByText(
        'Cancela gratis hasta el miércoles 7 a las 15:00 y la sesión regresa a tu paquete. Hasta el jueves 8 a las 15:00 puedes cancelar, pero ya no regresa.',
      )).toBeTruthy()
      expect(document.body.textContent).not.toMatch(/crédito|\$325/)
      expect(screen.getByRole('button', { name: 'Reservar' })).toBeTruthy()
    })

    it('sin sesión paga con tarjeta: «$325 · clase suelta» y la línea sólo dice hasta cuándo cancelar en línea', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...estudio, cancellationPolicy: POLITICA })
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s11, s13, s15] })
      window.history.replaceState({}, '', '/studio-a/classes')
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(screen.getByText('$325 · clase suelta')).toBeTruthy()
      expect(screen.getByText('Puedes cancelar en línea hasta el jueves 8 a las 15:00.')).toBeTruthy()
      expect(document.body.textContent).not.toContain('Incluida')
    })

    it('SERVIDOR viejo (sin `cancellationPolicy`): no hay línea de política y nunca «12h»', async () => {
      entrar('studio-a', SES_ANA)
      await horario()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(screen.getByText('Incluida en tu paquete')).toBeTruthy()
      sinRastroDePolitica()
    })

    it('«¿Dudas sobre esta clase? Escríbenos» sólo si el negocio recibe mensajes', async () => {
      const r = await horario()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(screen.getByRole('button', { name: '¿Dudas sobre esta clase? Escríbenos' })).toBeTruthy()
      r.unmount()
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...estudio, chat: { mode: 'DISABLED', canMessage: false } })
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(fila(/Lagree.*15:00/)); await flush()
      expect(screen.queryByRole('button', { name: /Escríbenos/ })).toBeNull()
    })
  })
})

describe('Task 12: entrar en una ventanita sin salir de la clase, y aviso cuando alguien toma tu lugar', () => {
  // Un «dado» de 3 × 3 con cinco máquinas (maqueta pasos-con-aire-v7, paso 3).
  const DADO = {
    iconType: 'reformer' as const, rows: 3, cols: 3, showInstructor: true,
    spots: [
      { id: 'p1', row: 0, col: 0, label: '1', enabled: true },
      { id: 'p2', row: 0, col: 2, label: '2', enabled: true },
      { id: 'p3', row: 1, col: 1, label: '3', enabled: true },
      { id: 'p4', row: 2, col: 0, label: '4', enabled: true },
      { id: 'p5', row: 2, col: 2, label: '5', enabled: true },
    ],
  }
  const lagree = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const }
  const conMapa = { ...lagree, layoutConfig: DADO }
  const VENTANA = { dateFrom: '2026-10-06', dateTo: '2026-11-05' }
  // Jueves 8 de octubre a las 15:00 de CDMX.
  const s15 = (extra: Record<string, unknown> = {}) => ({
    startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', available: true, classSessionId: 's-15',
    productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2, takenSpotIds: [] as string[], ...extra,
  })
  const SES_ANA = { token: 'tok-ana', customer: ANA, contactos: [TEL] }
  const PAQ_LAGREE = { ...PAQUETE, id: 'pk-lagree', name: 'Paquete Lagree', items: [{ ...PAQUETE.items[0], productId: 'class-a' }] }
  const CONFIRMADA = {
    confirmationCode: 'OK-1', cancelSecret: 'sec-ok', startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z',
    status: 'CONFIRMED', depositRequired: false,
  } as any
  const GENERICO = 'Este horario ya no está disponible. Por favor elige otro horario.'
  const conflicto = (data: Record<string, unknown>) => Object.assign(new Error('Conflicto'), { status: 409, data: { message: 'Conflicto', ...data } })
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const dialogo = () => screen.queryByRole('dialog', { name: 'Entra para reservar' })
  const aviso = () => state.toastMessage.value?.text ?? null
  const enElHorario = () => screen.queryByRole('button', { name: /Lagree.*15:00/ })
  const entrar = () => {
    guardarSesion('studio-a', { ...SES_ANA, guardadaEn: Date.now() })
    state.entroAqui('studio-a', leerSesion('studio-a')!)
  }
  /** El horario con la clase de las 15:00 y su detalle abierto. */
  async function abrirClase(producto: Record<string, unknown>, estudio: Partial<PublicVenueInfo> = {}) {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [producto as any], ...estudio })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] })
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
  }
  /** Lo que devuelve la relectura de la clase tras el 409 (y cualquier lectura del horario después). */
  const alReleer = (slots: unknown[]) => vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots } as any)
  const lecturaTrasElConflicto = (desde: number) => vi.mocked(api.getClassSessionsRange).mock.calls[desde]

  beforeEach(() => {
    fijarPagina('studio-a', 'reservas', null)
    state.bindCustomerSessionToVenue('studio-a')
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCreditPacks).mockResolvedValue([])
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: null, purchases: [] } as any)
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue({ reservations: [], total: 0, nextCursor: null, unlimitedUsedSessionIds: [] })
  })
  afterEach(() => {
    cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a'); fijarPagina('studio-a', 'reservas', null)
    delete (globalThis as any).__entradaDePrueba; delete (globalThis as any).__onEntro
  })

  describe('entrar en una ventanita', () => {
    it('sin sesión, clase que exige paquete: «Reservar» abre «Entra para reservar» (no «Mi cuenta»); al entrar sigue al mapa con la MISMA clase', async () => {
      ;(globalThis as any).__entradaDePrueba = SES_ANA
      await abrirClase({ ...conMapa, requireCreditForBooking: true })
      fireEvent.click(boton('Reservar')); await flush()
      const d = dialogo()!
      expect(d).toBeTruthy()
      expect(within(d).getByText('Lagree · jueves 8 · 15:00')).toBeTruthy()
      expect(state.showPortal.value).toBe(false)
      expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
      fireEvent.click(within(d).getByRole('button', { name: 'Simular entrar' })); await flush()
      expect(dialogo()).toBeNull()
      expect(state.showPortal.value).toBe(false)
      expect(state.customerToken.value).toBe('tok-ana')
      expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
      expect(state.selectedSlot.value?.classSessionId).toBe('s-15')
      expect(api.createReservation).not.toHaveBeenCalled()
    })

    it.each([['de un tipo a dos', 1, 2], ['de dos a uno', 2, 1]])('hz:be63b0ba:D2: sale por su código y mientras el estudio pasa %s: al entrar sigue al mapa', async (_caso, antes, despues) => {
      ;(globalThis as any).__entradaDePrueba = SES_ANA
      const suya = { ...conMapa, requireCreditForBooking: true } as any
      const con = (n: number) => ({ ...venue, canCharge: true, products: [suya, { ...suya, id: 'otra', name: 'Barre' }].slice(0, n) })
      await abrirClase(suya, con(antes))
      fireEvent.click(boton('Reservar')); await flush()
      vi.mocked(api.getVenueInfo).mockResolvedValue(con(despues)); await dejarYVolver()
      fireEvent.click(within(dialogo()!).getByRole('button', { name: 'Simular entrar' })); await flush()
      expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
    })

    it('cerrar la ventanita deja el detalle; una entrada que termina tarde no adopta la cuenta ni sigue sola', async () => {
      await abrirClase({ ...conMapa, requireCreditForBooking: true })
      fireEvent.click(boton('Reservar')); await flush()
      const entradaVieja = (globalThis as any).__onEntro
      fireEvent.keyDown(document, { key: 'Escape' }); await flush()
      expect(dialogo()).toBeNull()
      expect(boton('Reservar')).toBeTruthy()
      await act(async () => {
        guardarSesion('studio-a', { ...SES_ANA, guardadaEn: Date.now() })
        entradaVieja(SES_ANA)
      }); await flush()
      expect(state.customerToken.value).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
      expect(state.showPortal.value).toBe(false)
    })

    it('negocio con «Requerir cuenta para reservar»: el botón de la puerta abre la ventanita, no «Mi cuenta»', async () => {
      ;(globalThis as any).__entradaDePrueba = SES_ANA
      await abrirClase(lagree, { publicBooking: { ...venue.publicBooking, requireAccount: true } })
      fireEvent.click(boton('Reservar')); await flush()
      expect(screen.getByRole('heading', { name: 'Inicia sesión para reservar' })).toBeTruthy()
      fireEvent.click(boton('Iniciar sesión / crear cuenta')); await flush()
      expect(dialogo()).toBeTruthy()
      expect(state.showPortal.value).toBe(false)
      fireEvent.click(within(dialogo()!).getByRole('button', { name: 'Simular entrar' })); await flush()
      expect(dialogo()).toBeNull()
      expect(state.showPortal.value).toBe(false)
      expect(screen.queryByRole('heading', { name: 'Inicia sesión para reservar' })).toBeNull()
      expect(state.selectedSlot.value?.classSessionId).toBe('s-15')
    })

    it('clase que acepta tarjeta y paquete, sin sesión: el formulario enseña «¿Ya tienes paquete? Entra para usarlo» y abre la ventanita', async () => {
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush()
      fireEvent.click(boton('¿Ya tienes paquete? Entra para usarlo')); await flush()
      expect(dialogo()).toBeTruthy()
      expect(state.showPortal.value).toBe(false)
    })

    it('hz:cf6cbc51:D5: también con un paquete que sirve para varias clases, aunque ésta no sea la primera', async () => {
      const enTotal = { ...PAQUETE, items: [{ ...PAQUETE.items[0], covers: [{ id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, { id: 'class-a', name: 'Lagree', type: 'CLASS' }] }] }
      vi.mocked(api.getCreditPacks).mockResolvedValue([enTotal] as any)
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush()
      expect(boton('¿Ya tienes paquete? Entra para usarlo')).toBeTruthy()
    })

    it('sin un paquete que pague la clase, el formulario no lo ofrece', async () => {
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any) // es de otro servicio
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush()
      expect(screen.getByLabelText(/Nombre/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Ya tienes paquete/ })).toBeNull()
    })

    it('401 al leer sus paquetes en la confirmación ⇒ la ventanita (con «Tu sesión se cerró»), nunca «Mi cuenta», sin reserva', async () => {
      entrar()
      // Task 13: el saldo se lee al llegar a «Confirma tu reserva» (sin productId); el 401 suelta la sesión como lo hace `request`.
      let lecturas = 0
      vi.mocked(api.getCustomerCredits).mockImplementation(async () => {
        if (++lecturas >= 2) {
          state.clearCustomerSession('studio-a', 'tok-ana')
          throw Object.assign(new Error('x'), { status: 401, data: { message: 'x' }, enviado: 'tok-ana' })
        }
        return { customer: null, purchases: [] } as any
      })
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush(); await flush()
      expect(dialogo()).toBeTruthy()
      expect(within(dialogo()!).getByRole('status').textContent).toBe('Tu sesión se cerró. Puedes seguir sin cuenta o entrar otra vez.')
      expect(state.showPortal.value).toBe(false)
      expect(state.customerToken.value).toBeNull()
      expect(api.createReservation).not.toHaveBeenCalled()
    })

    it('401 al confirmar ⇒ la ventanita, nunca «Mi cuenta», sin reserva creada', async () => {
      entrar()
      vi.mocked(api.createReservation).mockImplementationOnce(async () => {
        // Lo que hace `request`: la página queda sin sesión antes de lanzar el error.
        state.clearCustomerSession('studio-a', 'tok-ana')
        throw Object.assign(new Error('x'), { status: 401, data: { message: 'x', code: 'CUSTOMER_SESSION_CLOSED' }, enviado: 'tok-ana' })
      })
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush(); await flush()
      // Task 13: ya no se reserva sola; la clienta toca «Pagar $325» (la clase se paga en línea).
      expect(api.createReservation).not.toHaveBeenCalled()
      fireEvent.click(boton('Pagar $325')); await flush(); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(dialogo()).toBeTruthy()
      expect(within(dialogo()!).getByRole('status').textContent).toBe('Tu sesión se cerró. Puedes seguir sin cuenta o entrar otra vez.')
      expect(state.showPortal.value).toBe(false)
      expect(state.bookingResult.value).toBeNull()
      expect(state.selectedSlot.value?.classSessionId).toBe('s-15')
    })
  })

  describe('alguien tomó tu lugar o la clase se llenó', () => {
    /** Task 13: nada se reserva solo; la clienta toca «Confirmar reserva» (o «Pagar $X» en una clase que se paga en línea). */
    const confirmar = async () => { fireEvent.click(boton(/^(Confirmar reserva|Pagar )/)); await flush(); await flush() }
    async function alMapaYContinuar(lugares: string[]) {
      fireEvent.click(boton('Reservar')); await flush()
      for (const l of lugares) { fireEvent.click(boton(`Lugar ${l}`)); await flush() }
      fireEvent.click(boton(/^Continuar con /)); await flush(); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      await confirmar()
    }

    it('409 SPOTS_TAKEN: relee con la MISMA ventana del horario, regresa al mapa sin el lugar tomado y con el aviso; el tomado no vuelve a viajar', async () => {
      entrar()
      vi.mocked(api.createReservation)
        .mockRejectedValueOnce(conflicto({ code: 'SPOTS_TAKEN', details: { takenSpotIds: ['p3'] } }))
        .mockResolvedValueOnce(CONFIRMADA)
      await abrirClase(conMapa)
      // El horario ya cargado llega a 60 días («Más fechas»): la relectura usa ESA ventana, no la de arranque ni «el día local».
      fireEvent.click(screen.getByRole('button', { name: 'Horario' })); await flush()
      fireEvent.click(boton('Más fechas')); await flush(); await flush()
      const VENTANA_60 = { dateFrom: '2026-10-06', dateTo: '2026-12-05' }
      const leidas = vi.mocked(api.getClassSessionsRange).mock.calls
      expect(leidas[leidas.length - 1]).toEqual(['studio-a', VENTANA_60])
      fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
      const lecturas = vi.mocked(api.getClassSessionsRange).mock.calls.length
      alReleer([s15({ takenSpotIds: ['p3', 'p2'], remaining: 6 })])
      await alMapaYContinuar(['1', '3'])
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(vi.mocked(api.createReservation).mock.calls[0][1].spotIds).toEqual(['p1', 'p3'])
      expect(lecturaTrasElConflicto(lecturas)).toEqual(['studio-a', VENTANA_60])
      expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
      expect(boton('Lugar 3, ocupado').disabled).toBe(true)
      expect(boton('Lugar 2, ocupado').disabled).toBe(true)
      expect(state.selectedSpotIds.value).toEqual(['p1'])
      expect(aviso()).toBe('Ese lugar lo acaba de tomar alguien; elige otro')
      expect(state.bookingResult.value).toBeNull()
      fireEvent.click(boton('Continuar con el lugar 1')); await flush(); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      await confirmar()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
      expect(vi.mocked(api.createReservation).mock.calls[1][1].spotIds).toEqual(['p1'])
    })

    it('409 CLASS_FULL con available 0 ⇒ regresa al horario recargado con «Esta clase se acaba de llenar»', async () => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'CLASS_FULL', details: { available: 0 } }))
      await abrirClase(conMapa)
      const lecturas = vi.mocked(api.getClassSessionsRange).mock.calls.length
      alReleer([s15({ remaining: 0, available: false, enrolled: 10 })])
      await alMapaYContinuar(['3'])
      expect(lecturaTrasElConflicto(lecturas)).toEqual(['studio-a', VENTANA])
      expect(aviso()).toBe('Esta clase se acaba de llenar')
      expect(state.selectedSlot.value).toBeNull()
      expect(enElHorario()).toBeTruthy()
      // El horario se volvió a pedir al regresar: la clase ya sale llena.
      expect(vi.mocked(api.getClassSessionsRange).mock.calls.length).toBeGreaterThan(lecturas + 1)
      expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
    })

    it('409 CLASS_FULL con 1 lugar y dos pedidos ⇒ se queda en el mapa con «Sólo queda 1 lugar» hasta quitar uno', async () => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'CLASS_FULL', details: { available: 1 } }))
      await abrirClase(conMapa)
      alReleer([s15({ remaining: 1, enrolled: 9 })])
      await alMapaYContinuar(['1', '3'])
      expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
      expect(screen.getByRole('alert').textContent).toBe('Sólo queda 1 lugar')
      expect(state.selectedSpotIds.value).toEqual(['p1', 'p3'])
      expect(boton('Continuar con los lugares 1 y 3').disabled).toBe(true)
      fireEvent.click(boton('Lugar 3')); await flush()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(boton('Continuar con el lugar 1').disabled).toBe(false)
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    it('si al releer la clase ya no aparece ⇒ regresa al horario con «Esa clase ya no está disponible»', async () => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'SPOTS_TAKEN', details: { takenSpotIds: ['p3'] } }))
      await abrirClase(conMapa)
      alReleer([])
      await alMapaYContinuar(['3'])
      expect(aviso()).toBe('Esa clase ya no está disponible')
      expect(state.selectedSlot.value).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
    })

    it.each([
      [undefined, 3, GENERICO], ['CLASS_FULL', 3, GENERICO], ['SPOTS_TAKEN', 3, GENERICO],
      [undefined, 0, 'Esta clase se acaba de llenar'], ['CLASS_FULL', 0, 'Esta clase se acaba de llenar'],
      ['SPOTS_TAKEN', 0, 'Esta clase se acaba de llenar'],
    ] as const)('clase sin mapa (1 lugar), 409 con código %s y %i lugares al releer ⇒ «%s» y al horario', async (code, libres, texto) => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto(code ? { code, details: {} } : {}))
      await abrirClase(lagree)
      alReleer([s15(libres ? { remaining: libres } : { remaining: 0, available: false })])
      fireEvent.click(boton('Reservar')); await flush(); await flush()
      await confirmar()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(aviso()).toBe(texto)
      expect(state.selectedSlot.value).toBeNull()
      expect(enElHorario()).toBeTruthy()
    })

    it.each([
      ['sin lugares', s15({ remaining: 0, available: false }), { horario: 'Esta clase se acaba de llenar' }],
      ['su lugar ocupado', s15({ takenSpotIds: ['p3'], remaining: 6 }), { mapa: ['p1'], toast: 'Ese lugar lo acaba de tomar alguien; elige otro' }],
      ['menos lugares que los elegidos', s15({ remaining: 1 }), { mapa: ['p1', 'p3'], alerta: 'Sólo queda 1 lugar' }],
      ['nada que lo explique', s15(), { horario: GENERICO }],
    ] as const)('SERVIDOR viejo (409 sin código) con mapa, %s: decide con la relectura', async (_caso, relectura, espera: any) => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({}))
      await abrirClase(conMapa)
      alReleer([relectura])
      await alMapaYContinuar(['1', '3'])
      if (espera.horario) {
        expect(aviso()).toBe(espera.horario)
        expect(state.selectedSlot.value).toBeNull()
        expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
      } else {
        expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
        expect(state.selectedSpotIds.value).toEqual(espera.mapa)
        if (espera.toast) expect(aviso()).toBe(espera.toast)
        if (espera.alerta) expect(screen.getByRole('alert').textContent).toBe(espera.alerta)
      }
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    it('la relectura falla (sin red): con lo que dijo el 409 basta para quitar el lugar tomado', async () => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'SPOTS_TAKEN', details: { takenSpotIds: ['p3'] } }))
      await abrirClase(conMapa)
      vi.mocked(api.getClassSessionsRange).mockRejectedValue(new TypeError('Failed to fetch'))
      await alMapaYContinuar(['1', '3'])
      expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
      expect(boton('Lugar 3, ocupado').disabled).toBe(true)
      expect(state.selectedSpotIds.value).toEqual(['p1'])
      expect(aviso()).toBe('Ese lugar lo acaba de tomar alguien; elige otro')
    })

    // hz:79185340:D6 (Codex código r2 H3): la reserva viaja con la hora que vio la clienta; si RECEPCIÓN movió la clase mientras
    // confirmaba, el SERVIDOR contesta 409 CLASS_TIME_CHANGED sin reservar (el mismo contrato que «Cambiar de clase»).
    it('la reserva de una clase lleva la hora que vio la clienta (expectedStartsAt)', async () => {
      entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce(CONFIRMADA)
      await abrirClase(lagree)
      fireEvent.click(boton('Reservar')); await flush(); await flush()
      await confirmar()
      expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ classSessionId: 's-15', expectedStartsAt: '2026-10-08T21:00:00Z' })
    })

    const MOVIDA = 'La clase cambió de hora: revisa el horario y vuelve a intentarlo.'
    it.each([
      ['sin mapa', lagree, async () => { fireEvent.click(boton('Reservar')); await flush(); await flush(); await confirmar() }],
      ['con mapa', conMapa, () => alMapaYContinuar(['3'])],
    ] as const)('409 CLASS_TIME_CHANGED (%s) ⇒ al horario releído, con el mensaje del SERVIDOR y nada reservado', async (_caso, producto, reservar) => {
      entrar()
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'CLASS_TIME_CHANGED', message: MOVIDA }))
      await abrirClase(producto)
      const lecturas = vi.mocked(api.getClassSessionsRange).mock.calls.length
      // Recepción la movió de las 15:00 a las 16:00.
      alReleer([s15({ startsAt: '2026-10-08T22:00:00Z', endsAt: '2026-10-08T22:50:00Z' })])
      await reservar()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(aviso()).toBe(MOVIDA)
      expect(state.selectedSlot.value).toBeNull()
      expect(state.bookingResult.value).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
      // El horario se volvió a pedir: la clase sale con su hora de ahora.
      expect(vi.mocked(api.getClassSessionsRange).mock.calls.length).toBeGreaterThan(lecturas)
      expect(screen.getByRole('button', { name: /Lagree.*16:00/ })).toBeTruthy()
      expect(enElHorario()).toBeNull()
    })

    // hz:nube0000:na2e9b25: el dueño cerró ese día mientras ella confirmaba. No es «alguien tomó tu lugar».
    it('409 CLASS_DATE_CLOSED ⇒ al horario, con el mensaje del SERVIDOR', async () => {
      entrar()
      const CERRO = 'Ese día el negocio cambió su horario. Elige otra clase.'
      vi.mocked(api.createReservation).mockRejectedValueOnce(conflicto({ code: 'CLASS_DATE_CLOSED', message: CERRO }))
      await abrirClase(lagree)
      alReleer([])
      fireEvent.click(boton('Reservar')); await flush(); await flush()
      await confirmar()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(aviso()).toBe(CERRO)
      expect(state.selectedSlot.value).toBeNull()
      expect(state.bookingResult.value).toBeNull()
    })
  })
})

describe('Task 13: «Confirma tu reserva» — nada se reserva sin el botón, y tras un error de red se revisa si quedó', () => {
  const DADO = {
    iconType: 'reformer' as const, rows: 3, cols: 3, showInstructor: true,
    spots: [
      { id: 'p1', row: 0, col: 0, label: '1', enabled: true },
      { id: 'p2', row: 0, col: 2, label: '2', enabled: true },
      { id: 'p3', row: 1, col: 1, label: '3', enabled: true },
    ],
  }
  // `venue.products[0]` cobra al reservar (`required`): con `canCharge` es una clase que se paga en línea.
  const enLinea = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const }
  const enEstudio = { ...enLinea, upfrontPolicy: 'at_venue' as const }
  const gratis = { ...enEstudio, price: 0 }
  const soloPaquete = { ...enEstudio, requireCreditForBooking: true }
  const VENTANA = { dateFrom: '2026-10-06', dateTo: '2026-11-05' }
  // Jueves 8 de octubre a las 15:00 de CDMX, con Fer.
  const s15 = (extra: Record<string, unknown> = {}) => ({
    startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', available: true, classSessionId: 's-15',
    productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2, takenSpotIds: [] as string[],
    instructor: { firstName: 'Fer', lastName: 'Ruiz' }, ...extra,
  })
  const SES_ANA = { token: 'tok-ana', customer: ANA, contactos: [TEL] }
  const SES_BEA = { token: 'tok-bea', customer: BEA, contactos: [TEL] }
  const PAQ_LAGREE = { ...PAQUETE, id: 'pk-lagree', name: 'Paquete Lagree', items: [{ ...PAQUETE.items[0], productId: 'class-a' }] }
  const CONFIRMADA = {
    confirmationCode: 'OK-1', cancelSecret: 'sec-ok', startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z',
    status: 'CONFIRMED', depositRequired: false, depositAmount: null,
  } as any
  function saldo(...compras: Array<{ id: string; restante: number; original: number; vence?: string; ilimitado?: boolean }>): CustomerCreditBalance {
    return {
      customer: null,
      purchases: compras.map(c => ({
        id: `compra-${c.id}`, creditPack: { name: c.ilimitado ? 'Mensual Ilimitado' : `Paquete de ${c.original}` }, expiresAt: c.vence,
        status: 'ACTIVE',
        itemBalances: [{
          id: c.id, productId: 'class-a', product: { id: 'class-a', name: 'Lagree', type: 'CLASS' },
          originalQuantity: c.ilimitado ? 99999 : c.original, remainingQuantity: c.ilimitado ? 99998 : c.restante, unlimited: c.ilimitado,
        }],
      })),
    }
  }
  const B5 = { id: 'b5', restante: 4, original: 5, vence: '2026-12-11T18:00:00Z' }
  const B10 = { id: 'b10', restante: 9, original: 10, vence: '2027-01-20T18:00:00Z' }
  const mia = (extra: Partial<MiReservaDeClase> = {}): MiReservaDeClase => ({
    classSessionId: 's-15', spotIds: [], confirmationCode: 'NUEVA', cancelSecret: 'sec-nueva',
    startsAt: '2026-10-08T21:00:00Z', status: 'CONFIRMED', depositStatus: null, usedUnlimited: false, envio: null, ...extra,
  })
  const pagina = (reservations: MiReservaDeClase[]) => ({ reservations, total: reservations.length, nextCursor: null, unlimitedUsedSessionIds: [] as string[] })
  /** Lo que el SERVIDOR tiene guardado: la siguiente lectura de sus reservas lo trae. */
  let guardadas: MiReservaDeClase[] = []
  /** Mientras sea verdadero, sus lecturas fallan como sin red (la del horario ya pasó). */
  let lecturasSinRed = false
  let fallaLectura: (() => unknown) | null = null
  const entrar = (ses = SES_ANA) => {
    guardarSesion('studio-a', { ...ses, guardadaEn: Date.now() })
    state.entroAqui('studio-a', leerSesion('studio-a')!)
  }
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const elBoton = () => boton(/^(Confirmar reserva|Pagar )/)
  const sinRed = () => new TypeError('Failed to fetch')
  const texto = () => document.body.textContent ?? ''
  /** El elemento anfitrión del último widget montado (los avisos `avoqado:*` salen ahí). */
  let anfitrion: HTMLElement
  async function abrirClase(producto: Record<string, unknown>, estudio: Partial<PublicVenueInfo> = {}) {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [producto as any], ...estudio })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] } as any)
    window.history.replaceState({}, '', '/studio-a/classes')
    const p = { ...props(), flowType: 'classes' as const }
    anfitrion = p.hostElement
    const r = render(<BookingFlow props={p} />); await flush(); await flush()
    fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
    return r
  }
  /** Del detalle a «Confirma tu reserva» (por el mapa si la clase lo tiene). */
  async function aConfirmar(producto: Record<string, unknown>, estudio: Partial<PublicVenueInfo> = {}, lugares: string[] = []) {
    const r = await abrirClase(producto, estudio)
    fireEvent.click(boton('Reservar')); await flush()
    for (const l of lugares) { fireEvent.click(boton(`Lugar ${l}`)); await flush() }
    if (lugares.length) { fireEvent.click(boton(/^Continuar con /)); await flush() }
    await flush()
    return r
  }
  const datosDeInvitada = (telefono = '5512345678') => {
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Invitada' } })
    if (telefono) fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: telefono } })
  }
  /** Las dos revisiones (2 s y 5 s). */
  async function revisar() { await advance(2000); await flush(); await advance(5000); await flush() }

  beforeEach(() => {
    fijarPagina('studio-a', 'reservas', null)
    state.bindCustomerSessionToVenue('studio-a')
    guardadas = []; lecturasSinRed = false; fallaLectura = null
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCreditPacks).mockResolvedValue([])
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(B5))
    vi.mocked(api.getMisReservasDeClase).mockImplementation(async () => {
      if (fallaLectura) throw fallaLectura()
      if (lecturasSinRed) throw sinRed()
      return pagina(guardadas)
    })
    vi.mocked(api.getReservation).mockImplementation(async (_slug: string, secret: string) => ({
      ...detail, confirmationCode: guardadas.find(r => r.cancelSecret === secret)?.confirmationCode ?? 'X',
      status: guardadas.find(r => r.cancelSecret === secret)?.status ?? 'CONFIRMED',
      depositStatus: guardadas.find(r => r.cancelSecret === secret)?.depositStatus ?? null,
      startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z',
    }))
    vi.mocked(api.createReservation).mockResolvedValue(CONFIRMADA)
  })
  afterEach(() => {
    cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a'); fijarPagina('studio-a', 'reservas', null)
    delete (globalThis as any).__entradaDePrueba; delete (globalThis as any).__onEntro
  })

  /** Ana confirma; el SERVIDOR guarda la reserva pero la respuesta se pierde. */
  const respuestaPerdida = (extra: Partial<MiReservaDeClase> = {}, y = () => {}) =>
    vi.mocked(api.createReservation).mockImplementationOnce(async (_slug, body) => {
      guardadas = [...guardadas, mia({ envio: body.holdIdSinConfirmar!.slice(-10), ...extra })]
      y()
      throw sinRed()
    })

  it('con sesión y un paquete de 5 con 4: «Confirma tu reserva», «Usa 1 de tus 4 sesiones de Lagree» y «A pagar hoy $0»; nada se manda hasta el botón, y entonces UNA vez con el paquete que vence primero', async () => {
    entrar()
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(B10, B5))
    await aConfirmar(enEstudio)
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
    expect(screen.getByText('Paquete de 5 · vence el 11 dic')).toBeTruthy()
    const confirmar = document.querySelector('.avq-confirmar') as HTMLElement
    expect(within(confirmar).getByText('A pagar hoy').nextElementSibling?.textContent).toBe('$0')
    // Sin reloj (el SERVIDOR no aparta nada para una clase).
    expect(texto()).not.toMatch(/para confirmar|Proceso de pago/)
    await advance(60_000); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    const [slug, body, token] = vi.mocked(api.createReservation).mock.calls[0]
    expect(slug).toBe('studio-a')
    expect(token).toBe('tok-ana')
    expect(body).toMatchObject({ classSessionId: 's-15', creditItemBalanceId: 'b5', guestName: 'Ana' })
  })

  it('doble clic en «Confirmar reserva» ⇒ una sola llamada', async () => {
    entrar()
    vi.mocked(api.createReservation).mockImplementation(() => new Promise(() => {}))
    await aConfirmar(enEstudio)
    const b = boton('Confirmar reserva')
    fireEvent.click(b); fireEvent.click(b); await flush()
    // Ya repintado dice «Reservando…» y no responde.
    const enviando = boton(/Reservando/)
    expect(enviando.disabled).toBe(true)
    fireEvent.click(enviando); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
  })

  it('respuesta perdida, con sesión: «Revisando…» sin botones; la revisión la encuentra ⇒ «¡Tu lugar está apartado!» con su clase, hora y lugar, y UNA sola llamada', async () => {
    entrar()
    respuestaPerdida({ spotIds: ['p3'] })
    await aConfirmar({ ...enEstudio, layoutConfig: DADO }, {}, ['3'])
    const confirmada = vi.fn()
    state.paquetePagadoEn.value = { venue: 'studio-a', cliente: null } // venía de pagar su paquete (hz:8c06746c:D2, codex r1 #7)
    anfitrion.addEventListener('avoqado:confirmed', confirmada)
    expect(screen.getByText('Lugar').nextElementSibling?.textContent).toBe('3')
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(screen.getByText('Revisando si tu reserva quedó…')).toBeTruthy()
    expect(texto()).toContain('No toques nada; en un momento te decimos')
    expect(screen.queryByRole('button', { name: /Intentar de nuevo|Confirmar reserva|Revisar de nuevo/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Atrás' })?.hasAttribute('disabled') ?? true).toBe(true)
    await advance(2000); await flush()
    expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
    expect(state.paquetePagadoEn.value).toBeNull()
    expect(texto()).toContain('Lagree')
    expect(texto()).toContain('Jueves 8 de octubre · 15:00')
    // Task 14: la misma pantalla que una reserva que respondió (la coach con su nombre y el lugar aparte).
    expect(screen.getByText('Fer Ruiz')).toBeTruthy()
    expect(screen.getByText('Lugar 3')).toBeTruthy()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    // La página se entera, como con una reserva que respondió.
    expect(confirmada).toHaveBeenCalledTimes(1)
    expect((confirmada.mock.calls[0][0] as CustomEvent).detail.confirmationCode).toBe('NUEVA')
    const ultima = <T,>(xs: T[]): T | undefined => xs[xs.length - 1]
    expect(ultima(vi.mocked(api.getReservation).mock.calls)?.slice(0, 2)).toEqual(['studio-a', 'sec-nueva'])
    // La misma ventana del horario, con el token de su estudio.
    expect(ultima(vi.mocked(api.getMisReservasDeClase).mock.calls)).toEqual(['studio-a', VENTANA, 'tok-ana'])
    // Task 14: con cuenta, «Ver mis reservas» abre «Mi cuenta» (la invitada ve «Ver mi reserva»).
    fireEvent.click(boton('Ver mis reservas')); await flush()
    expect(state.showPortal.value).toBe(true)
  })

  it.each([
    ['PENDING con el depósito pendiente', 'Tu lugar quedó apartado, pero falta pagar', { status: 'PENDING' as const, depositStatus: 'PENDING' }],
    // hz:0f02ba7c:D5: RECEPCIÓN la confirmó o ya registró su llegada, y su pago en línea sigue pendiente.
    ['CONFIRMED con el depósito pendiente', 'Tu lugar quedó apartado, pero falta pagar', { status: 'CONFIRMED' as const, depositStatus: 'PENDING' }],
    ['CHECKED_IN con el depósito pendiente', 'Tu lugar quedó apartado, pero falta pagar', { status: 'CHECKED_IN' as const, depositStatus: 'PENDING' }],
    ['PENDING sin depósito', 'Tu reserva quedó y espera la aprobación del estudio', { status: 'PENDING' as const, depositStatus: null }],
  ])('la encontrada está %s ⇒ «%s», con «Pagar» si falta; «Ver mi reserva» lleva a «Gestionar»', async (_caso, titulo, extra) => {
    entrar()
    respuestaPerdida(extra)
    await aConfirmar(enEstudio)
    fireEvent.click(boton('Confirmar reserva')); await flush()
    await advance(2000); await flush()
    expect(screen.getByRole('heading', { name: titulo })).toBeTruthy()
    expect(texto()).not.toContain('¡Tu lugar está apartado!')
    expect(!!screen.queryByRole('button', { name: 'Pagar $325' })).toBe(!!extra.depositStatus)
    fireEvent.click(boton('Ver mi reserva')); await flush()
    expect(state.manageSecret.value).toBe('sec-nueva')
    expect(state.step.value).toBe(99)
  })

  // hz:0f02ba7c:D5: el número de este envío. Con el mismo, el SERVIDOR contesta la reserva que ya quedó y su misma página de pago.
  describe('el número de una clase', () => {
    const numeros = () => vi.mocked(api.createReservation).mock.calls.map(c => c[1].holdIdSinConfirmar)
    const marcas = () => vi.mocked(api.createReservation).mock.calls.map(c => new URL(c[1].cancelUrl!).searchParams.get('avq_ref'))
    const PAGA = { ...CONFIRMADA, status: 'PENDING', depositRequired: true, depositAmount: 325, checkoutUrl: 'https://checkout.stripe.com/la-misma' }

    it('invitada, respuesta perdida: «Intentar de nuevo» lleva el mismo número y la misma marca de regreso', async () => {
      vi.mocked(api.createReservation).mockRejectedValueOnce(sinRed()).mockResolvedValueOnce(PAGA)
      await aConfirmar(enLinea)
      datosDeInvitada()
      fireEvent.click(boton(/^Pagar /)); await flush()
      fireEvent.click(boton('Intentar de nuevo')); await flush()
      const [a, b] = numeros()
      expect(a).toMatch(/^c[a-z0-9]{24}$/)
      expect(b).toBe(a)
      expect(marcas()).toEqual([a!.slice(-10), a!.slice(-10)])
      expect(vi.mocked(api.createReservation).mock.calls[0][1].holdId).toBeUndefined()
    })

    it('con cuenta: la revisión encontró su lugar; «Reservar otro lugar para alguien» en la misma clase estrena número', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await advance(2000); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      fireEvent.click(boton('Reservar otra clase')); await flush(); await flush()
      fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
      fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
      vi.mocked(api.createReservation).mockResolvedValueOnce(CONFIRMADA)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(numeros()).toHaveLength(2)
      expect(numeros()[1]).not.toBe(numeros()[0])
    })

    it('con cuenta: si ya quedó y falta pagar, «Pagar» manda el MISMO pedido con su número y abre su página de pago', async () => {
      entrar()
      respuestaPerdida({ status: 'PENDING', depositStatus: 'PENDING' })
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
      await aConfirmar(enLinea)
      fireEvent.click(boton(/^Pagar /)); await flush()
      await advance(2000); await flush()
      expect(screen.getByRole('heading', { name: 'Tu lugar quedó apartado, pero falta pagar' })).toBeTruthy()
      // El SERVIDOR no pudo abrir el pago esta vez: sigue siendo la suya, nunca «No encontramos tu reserva».
      vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 503, data: { code: 'DEPOSIT_LINK_UNAVAILABLE' } }))
      fireEvent.click(boton('Pagar $325')); await flush()
      await revisar()
      expect(screen.getByRole('heading', { name: 'Tu lugar quedó apartado, pero falta pagar' })).toBeTruthy()
      vi.mocked(api.createReservation).mockResolvedValueOnce(PAGA)
      fireEvent.click(boton('Pagar $325')); await flush()
      expect(new Set(numeros()).size).toBe(1)
      expect(numeros()).toHaveLength(3)
      // Lo que dice el botón viaja en los tres: si el negocio cambió el precio, el SERVIDOR no le abre otro importe.
      expect(vi.mocked(api.createReservation).mock.calls.map(c => c[1].aPagarHoyEsperado)).toEqual([325, 325, 325])
      expect(JSON.parse(sessionStorage.getItem('avq:pendingReservation:studio-a')!).cancelSecret).toBe(PAGA.cancelSecret)
    })

    // Codex r3 #4: su página de pago nunca llegó a este navegador. «Tu Reservación» se la pide al SERVIDOR.
    it.each(['Ver mi reserva', 'Atrás'])('con cuenta: ya quedó y falta pagar; sale con «%s» y en «Tu Reservación» la paga', async salida => {
      entrar()
      respuestaPerdida({ status: 'PENDING', depositStatus: 'PENDING' })
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
      vi.mocked(api.getReservation).mockResolvedValue({
        ...detail, status: 'PENDING', depositStatus: 'PENDING', depositAmount: 325, depositPayable: { ok: true, motivo: null },
      } as PublicReservationDetail)
      vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#la-misma', envio: 'x' })
      await aConfirmar(enLinea)
      fireEvent.click(boton(/^Pagar /)); await flush()
      await advance(2000); await flush()
      fireEvent.click(boton(salida)); await flush(); await flush()
      if (salida === 'Atrás') {
        if (screen.queryByRole('button', { name: /Lagree.*15:00/ })) { fireEvent.click(boton(/Lagree.*15:00/)); await flush() }
        fireEvent.click(boton('Ver mi reserva')); await flush()
      }
      fireEvent.click(boton('Pagar $325 con tarjeta')); await flush()
      expect(vi.mocked(api.payRequestedDeposit).mock.calls[0].slice(0, 2)).toEqual(['studio-a', 'sec-nueva'])
      expect(window.location.hash).toBe('#la-misma')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    // Codex r3 #5: la revisión tomaba por suya la de la otra pestaña, y «Pagar» apartaba otro lugar con el número de ésta.
    it('con dos pestañas: la de la otra no es la de este envío; dice «No encontramos tu reserva»', async () => {
      entrar()
      await aConfirmar(enEstudio)
      respuestaPerdida({ envio: 'otra-pest', confirmationCode: 'OTRA-PESTAÑA' })
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await revisar()
      expect(screen.getByText('No encontramos tu reserva')).toBeTruthy()
      expect(texto()).not.toContain('apartado')
    })

    // Codex r2 #2: con el número nuevo en cada «Reservar otro lugar para alguien», el segundo intento apartaba un tercer lugar.
    it('con cuenta: pide otro lugar, se pierde la respuesta y tampoco se pudo revisar; pedirlo otra vez lleva el MISMO número', async () => {
      guardadas = [mia({ confirmationCode: 'PRIMERA', cancelSecret: 'sec-primera' })]
      entrar()
      await abrirClase(enEstudio)
      const pideOtro = async () => {
        fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
        fireEvent.click(boton('Confirmar reserva')); await flush()
      }
      vi.mocked(api.createReservation).mockImplementationOnce(async () => { lecturasSinRed = true; throw sinRed() })
      await pideOtro(); await revisar()
      expect(screen.getByText('Sin conexión')).toBeTruthy()
      fireEvent.click(boton('Atrás')); await flush(); await flush()
      if (screen.queryByRole('button', { name: /Lagree.*15:00/ })) { fireEvent.click(boton(/Lagree.*15:00/)); await flush() }
      await pideOtro()
      expect(numeros()).toHaveLength(2)
      expect(numeros()[1]).toBe(numeros()[0])
    })

    // Codex r3 #2: «otro lugar» lo había pedido Ana; con esa marca, el primer lugar de Bea y su «otro lugar» eran el mismo pedido.
    it('Ana pide otro lugar, entra Bea y reserva el suyo; el «otro lugar» de Bea lleva otro número', async () => {
      guardadas = [mia({ confirmationCode: 'ANA', cancelSecret: 'sec-ana' })]
      let deBea: MiReservaDeClase[] = []
      vi.mocked(api.getMisReservasDeClase).mockImplementation(async (_s: string, _p: unknown, token: string) => {
        if (lecturasSinRed) throw sinRed()
        return pagina(token === 'tok-ana' ? guardadas : deBea)
      })
      entrar()
      await abrirClase(enEstudio)
      fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
      await act(async () => { entrar(SES_BEA) }); await flush(); await flush()
      vi.mocked(api.createReservation).mockImplementationOnce(async () => { lecturasSinRed = true; throw sinRed() })
      fireEvent.click(elBoton()); await flush(); await revisar()
      expect(screen.getByText('Sin conexión')).toBeTruthy()
      lecturasSinRed = false
      deBea = [mia({ confirmationCode: 'BEA', cancelSecret: 'sec-bea' })]
      fireEvent.click(boton('Atrás')); await flush(); await flush()
      await act(async () => { entrar(SES_BEA) }); await flush(); await flush()
      if (screen.queryByRole('button', { name: /Lagree.*15:00/ })) { fireEvent.click(boton(/Lagree.*15:00/)); await flush() }
      await dejarYVolver()
      fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
      vi.mocked(api.createReservation).mockResolvedValueOnce(CONFIRMADA)
      fireEvent.click(elBoton()); await flush()
      expect(numeros()).toHaveLength(2)
      expect(numeros()[1]).not.toBe(numeros()[0])
    })

    // Codex r2 #3: la página de pago no abrió y ella sigue aquí. La liga recordada sólo sirve para lo mismo que se le mandó a pagar.
    describe('la página de pago no abrió (10 s) y vuelve a tocar', () => {
      const callar = (e: Event) => { if (e.isTrusted) e.stopImmediatePropagation() }
      beforeEach(() => window.addEventListener('popstate', callar))
      afterEach(() => window.removeEventListener('popstate', callar))
      const noAbrio = async () => {
        vi.mocked(api.createReservation).mockResolvedValue({ ...PAGA, checkoutUrl: '#pago' })
        fireEvent.click(boton('Pagar $325')); await flush()
        expect(window.location.hash).toBe('#pago')
        window.history.replaceState({}, '', window.location.pathname); await advance(10_000)
      }

      it('subió el precio: no la manda a la de $325 con un botón que dice «Pagar $400»; abre su reserva, que dice lo que cuesta', async () => {
        guardadas = [mia({ cancelSecret: PAGA.cancelSecret, status: 'PENDING', depositStatus: 'PENDING' })]
        await aConfirmar(enLinea); datosDeInvitada(); await noAbrio()
        vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [{ ...enLinea, price: 400 } as any] })
        await dejarYVolver()
        fireEvent.click(boton('Pagar $400')); await flush()
        expect(window.location.hash).toBe('')
        expect(api.createReservation).toHaveBeenCalledTimes(1)
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
      })

      // Codex r3 #3: el precio es el mismo; lo que cambió es que ahora se paga allá (y la duración: sola, la forma de pago no refresca la página).
      it('el estudio la pasó a «Pagas en el estudio»: «Confirmar reserva» no abre la página de pago; abre su reserva', async () => {
        guardadas = [mia({ cancelSecret: PAGA.cancelSecret, status: 'PENDING', depositStatus: 'PENDING' })]
        await aConfirmar(enLinea); datosDeInvitada(); await noAbrio()
        vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [{ ...enEstudio, duration: 55 } as any] })
        await dejarYVolver()
        fireEvent.click(boton('Confirmar reserva')); await flush()
        expect(window.location.hash).toBe('')
        expect(api.createReservation).toHaveBeenCalledTimes(1)
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
      })

      it.each([
        ['otra cuenta', async () => { await act(async () => { entrar(SES_BEA) }); await flush() }],
        ['otro lugar en la misma clase', async () => { await act(async () => { state.otroLugarEnLaClase.value = 's-15' }); await flush() }],
      ])('%s: es otra reserva, con otro número', async (_que, cambia) => {
        entrar()
        vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
        await aConfirmar(enLinea); await noAbrio()
        await cambia()
        fireEvent.click(boton('Pagar $325')); await flush()
        expect(numeros()).toHaveLength(2)
        expect(numeros()[1]).not.toBe(numeros()[0])
      })
    })

    it.each([
      ['tras un 409 (su lugar ya se liberó)', async () => {
        vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 409, data: { code: 'APPOINTMENT_DEPOSIT_EXPIRED' } }))
        fireEvent.click(elBoton()); await flush(); await flush()
        fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
        fireEvent.click(boton('Reservar')); await flush()
      }],
      ['si entra otra cuenta', async () => {
        vi.mocked(api.createReservation).mockRejectedValueOnce(Object.assign(new Error('x'), { status: 400, data: { message: 'x' } }))
        fireEvent.click(elBoton()); await flush()
        await act(async () => { entrar(SES_BEA) }); await flush()
      }],
    ])('estrena número %s', async (_caso, pasa) => {
      entrar()
      await aConfirmar(enEstudio)
      await pasa()
      fireEvent.click(elBoton()); await flush()
      const [a, b] = numeros()
      expect(a).toBeTruthy(); expect(b).toBeTruthy()
      expect(b).not.toBe(a)
    })
  })

  it('no quedó: dos revisiones sin reserva nueva ⇒ «No encontramos tu reserva»; «Intentar de nuevo» manda el MISMO pedido, sólo al tocarlo', async () => {
    entrar()
    vi.mocked(api.createReservation).mockRejectedValueOnce(sinRed()).mockResolvedValueOnce(CONFIRMADA)
    await aConfirmar(enEstudio)
    fireEvent.click(boton('Agregar una nota para tu coach'))
    fireEvent.input(screen.getByLabelText('Algo que tu coach deba saber (lesión, embarazo…)'), { target: { value: 'Rodilla' } })
    fireEvent.click(boton('Confirmar reserva')); await flush()
    await revisar()
    expect(screen.getByText('No encontramos tu reserva')).toBeTruthy()
    expect(screen.getByText('No hay una reserva nueva a tu nombre en esta clase. Puedes intentarlo otra vez.')).toBeTruthy()
    expect(texto()).not.toMatch(/no se guardó|no se descontó|no se cobró/i)
    await advance(60_000); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    fireEvent.click(boton('Intentar de nuevo')); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(2)
    const campos = (i: number) => {
      const { successUrl: _s, cancelUrl: _c, ...resto } = vi.mocked(api.createReservation).mock.calls[i][1]
      return resto
    }
    expect(campos(1)).toEqual(campos(0))
    expect(campos(1)).toMatchObject({ creditItemBalanceId: 'b5', specialRequests: 'Rodilla', classSessionId: 's-15' })
  })

  it('sin red también al revisar ⇒ «Sin conexión» con «Revisar de nuevo» (revisa, no reserva); nunca «Intentar de nuevo» mientras no se sepa', async () => {
    entrar()
    respuestaPerdida({}, () => { lecturasSinRed = true })
    await aConfirmar(enEstudio)
    fireEvent.click(boton('Confirmar reserva')); await flush()
    await revisar()
    expect(screen.getByText('Sin conexión')).toBeTruthy()
    expect(texto()).toContain('Cuando vuelva el internet, toca «Revisar de nuevo»')
    expect(screen.queryByRole('button', { name: 'Intentar de nuevo' })).toBeNull()
    const lecturas = vi.mocked(api.getMisReservasDeClase).mock.calls.length
    lecturasSinRed = false
    fireEvent.click(boton('Revisar de nuevo')); await flush()
    expect(screen.queryByRole('button', { name: /Intentar de nuevo|Revisar de nuevo/ })).toBeNull()
    await advance(2000); await flush()
    expect(vi.mocked(api.getMisReservasDeClase).mock.calls.length).toBe(lecturas + 1)
    expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['404 (un SERVIDOR viejo sin la ruta)', 404],
    ['401 (la sesión se cerró)', 401],
  ] as const)('la revisión no está disponible: %s ⇒ «No pudimos revisar…», «Ver mi cuenta» e «Intentar de nuevo», sin ciclo de «Revisar de nuevo»', async (_caso, status) => {
    entrar()
    vi.mocked(api.createReservation).mockImplementationOnce(async () => {
      fallaLectura = () => {
        if (status === 401) state.clearCustomerSession('studio-a', 'tok-ana') // lo que hace `request` con un 401
        return Object.assign(new Error('x'), { status, data: { message: 'x' } })
      }
      throw sinRed()
    })
    await aConfirmar(enEstudio)
    fireEvent.click(boton('Confirmar reserva')); await flush()
    await advance(2000); await flush()
    expect(screen.getByText('No pudimos revisar si tu reserva quedó')).toBeTruthy()
    expect(screen.getByText('Antes de intentar de nuevo, revisa «Mi cuenta» o tu correo.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Revisar de nuevo' })).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
    const lecturas = vi.mocked(api.getMisReservasDeClase).mock.calls.length
    await advance(10_000); await flush()
    expect(vi.mocked(api.getMisReservasDeClase).mock.calls.length).toBe(lecturas) // una sola lectura: sin la segunda
    expect(boton('Intentar de nuevo')).toBeTruthy()
    fireEvent.click(boton('Ver mi cuenta')); await flush()
    expect(state.showPortal.value).toBe(true)
  })

  describe('la cuenta cambió entre el toque y la respuesta ⇒ no se enseña ninguna reserva', () => {
    const NO_PUDIMOS = 'No pudimos confirmar tu reserva'

    it('durante el POST (que sí respondió)', async () => {
      entrar()
      vi.mocked(api.createReservation).mockImplementationOnce(async () => { entrar(SES_BEA); return CONFIRMADA })
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
      expect(screen.getByText(NO_PUDIMOS)).toBeTruthy()
      expect(screen.getByText('Revisa «Mi cuenta».')).toBeTruthy()
      expect(state.bookingResult.value).toBeNull()
      expect(texto()).not.toMatch(/Confirmada|OK-1|apartado/)
    })

    it('durante el POST que se perdió: no se revisa con la otra cuenta', async () => {
      entrar()
      respuestaPerdida({}, () => entrar(SES_BEA))
      await aConfirmar(enEstudio)
      const lecturas = vi.mocked(api.getMisReservasDeClase).mock.calls.length
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await revisar()
      expect(screen.getByText(NO_PUDIMOS)).toBeTruthy()
      expect(texto()).not.toContain('apartado')
      // La revisión no leyó nada (ni con la sesión de Ana ni con la de Bea): sólo el horario de Bea se pone al día con la suya.
      expect(vi.mocked(api.getMisReservasDeClase).mock.calls.slice(lecturas).every(c => c[2] !== 'tok-ana')).toBe(true)
    })

    it('durante una lectura de la revisión', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      vi.mocked(api.getMisReservasDeClase).mockImplementationOnce(async () => { entrar(SES_BEA); return pagina(guardadas) })
      await advance(2000); await flush()
      expect(screen.getByText(NO_PUDIMOS)).toBeTruthy()
      expect(texto()).not.toContain('apartado')
    })

    it('durante el GET de la reserva encontrada (y la página no se entera de una reserva confirmada)', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      const confirmada = vi.fn()
      anfitrion.addEventListener('avoqado:confirmed', confirmada)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      vi.mocked(api.getReservation).mockImplementationOnce(async () => { entrar(SES_BEA); return { ...detail, confirmationCode: 'NUEVA' } })
      await advance(2000); await flush()
      expect(screen.getByText(NO_PUDIMOS)).toBeTruthy()
      expect(texto()).not.toContain('apartado')
      expect(confirmada).not.toHaveBeenCalled()
    })

    it('ya con «¡Tu lugar está apartado!» a la vista, entra otra cuenta ⇒ la pantalla deja de enseñar esa reserva', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await advance(2000); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      await act(async () => { entrar(SES_BEA) }); await flush()
      expect(texto()).not.toContain('apartado')
      expect(screen.getByText(NO_PUDIMOS)).toBeTruthy()
    })

    it('el widget cambió de estudio mientras revisaba ⇒ nada de esa revisión se pinta', async () => {
      entrar()
      respuestaPerdida()
      const r = await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      r.rerender(<BookingFlow props={{ ...props('studio-b'), flowType: 'classes' }} />); await flush()
      await revisar(); await flush()
      expect(texto()).not.toMatch(/apartado|No pudimos|No encontramos|Revisando/)
    })
  })

  // hz:0e9fdf20:D4 (auditoría de pantallas #5): el borrador guarda las 4 personas de la cita que no salió, y en una clase ese campo no se
  // ve. Apartaba 4 lugares y cobraba $1,300 diciendo «Pagar $325».
  describe('antes intentó una cita para 4 personas', () => {
    async function deLaCitaALaClase(clase: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, lugares: string[] = []) {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [venue.products[0], { ...enLinea, ...clase } as any] })
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15(extra)] } as any)
      vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 400, data: { message: 'x' } })
      const p = props()
      const r = render(<BookingFlow props={p} />); await flush()
      fireEvent.click(boton('8 de octubre de 2026')); await flush()
      fireEvent.click(boton(/10:00/)); await flush()
      datosDeInvitada()
      fireEvent.input(screen.getByLabelText(/Número de personas/), { target: { value: '4' } }); await flush()
      fireEvent.click(boton('Reserva cita')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].partySize).toBe(4)
      r.rerender(<BookingFlow props={{ ...p, flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(boton(/Lagree.*15:00/)); await flush()
      fireEvent.click(boton('Reservar')); await flush()
      for (const l of lugares) { fireEvent.click(boton(`Lugar ${l}`)); await flush() }
      if (lugares.length) { fireEvent.click(boton(/^Continuar con /)); await flush() }
      await flush()
    }

    it.each([
      ['sin mapa: UN lugar, el de «Pagar $325»', {}, {}, [], 'Pagar $325', 1],
      ['sin mapa y con 2 lugares libres: el botón también responde', {}, { remaining: 2 }, [], 'Pagar $325', 1],
      ['con mapa mandan los lugares', { layoutConfig: DADO }, {}, ['1', '2'], 'Pagar $650', 2],
    ])('%s', async (_caso, clase, extra, lugares, nombre, personas) => {
      await deLaCitaALaClase(clase, extra, lugares)
      fireEvent.click(boton(nombre)); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
      expect(vi.mocked(api.createReservation).mock.calls[1][1]).toMatchObject({ classSessionId: 's-15', partySize: personas })
    })
  })

  // hz:0e9fdf20:D4 (auditoría de pantallas #6): el dueño sube el precio con la página abierta; Stripe pedía otro importe que el que leyó.
  describe('el precio de la clase cambió con la página abierta', () => {
    const CON_D4 = { cancellationPolicy: {
      allowCustomerCancel: true, minHoursBeforeStart: 2, creditRefundMode: 'TIME_BASED', creditFreeRefundHoursBefore: 24, creditLateRefundPercent: 0,
      forfeitDeposit: true,
    } } satisfies Partial<PublicVenueInfo>
    const estudio = (...products: Record<string, unknown>[]) => ({ ...venue, ...CON_D4, canCharge: true, products }) as any
    const cambio = () => ({ status: 409, data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'x', details: { cobro: { aPagarHoy: 1 } } } })
    const mandado = (n: number) => JSON.parse(JSON.stringify(vi.mocked(api.createReservation).mock.calls[n][1]))

    it.each([
      ['es', 'Reservar', 'Pagar $325', 'Reservando…', 'Pagar $400', 'Cambió lo que se paga por esta clase. Revisa el resumen y vuelve a tocar «Pagar $400».',
        'Si cancelas con menos de 2 h o no asistes, el negocio puede quedarse con los $400.'],
      ['en', 'Book', 'Pay MX$325', 'Booking…', 'Pay MX$400', 'The amount for this class changed. Review the summary and tap “Pay MX$400” again.',
        'If you cancel less than 2 h before or don’t show up, the business may keep your MX$400.'],
    ] as const)('%s: ve el precio nuevo en el botón y en la frase, y no paga hasta volver a tocar', async (locale, reservarla, antes, espera, ahora, avisa, frase) => {
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio(enLinea))
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] } as any)
      render(<BookingFlow props={{ ...props(), locale, flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(boton(/Lagree/)); await flush()
      fireEvent.click(boton(reservarla)); await flush(); await flush()
      const [nombre, telefono] = locale === 'es' ? [/Nombre/, /Teléfono/] : [/Name/, /Phone/]
      fireEvent.input(screen.getByLabelText(nombre), { target: { value: 'Ana Invitada' } })
      fireEvent.input(screen.getByLabelText(telefono), { target: { value: '5512345678' } })
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      let llega!: (v: unknown) => void
      vi.mocked(api.getVenueInfo).mockReturnValueOnce(new Promise(r => { llega = r }) as any)
      vi.mocked(api.cotizarCita).mockClear()
      fireEvent.click(boton(antes)); await flush()
      expect(mandado(0).aPagarHoyEsperado).toBe(325)
      expect(mandado(0)).not.toHaveProperty('aPagarEnLaCitaEsperado')
      expect(boton(espera).disabled).toBe(true) // mientras relee no se puede volver a tocar con el precio viejo
      // Además el estudio agregó otro tipo de clase: los pasos se recorren y ella se queda donde estaba.
      llega(estudio({ ...enLinea, price: 400 }, { ...enLinea, id: 'class-b', name: 'Yoga' })); await flush()
      expect(screen.getByRole('alert').textContent).toBe(avisa)
      expect(texto()).toContain(frase)
      expect(texto()).not.toContain('325')
      expect(state.toastMessage.value).toBeNull()
      expect(api.cotizarCita).not.toHaveBeenCalled() // eso es de las citas
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      fireEvent.click(boton(ahora)); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
      expect(mandado(1)).toMatchObject({ classSessionId: 's-15', partySize: 1, aPagarHoyEsperado: 400 })
    })

    it('la relectura falla: el siguiente toque vuelve a mandar el precio que ve, y con la siguiente lectura ya sale el nuevo', async () => {
      await aConfirmar(enLinea, CON_D4)
      datosDeInvitada()
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio()).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockRejectedValueOnce(sinRed()).mockResolvedValue(estudio({ ...enLinea, price: 400 }))
      fireEvent.click(boton('Pagar $325')); await flush()
      fireEvent.click(boton('Pagar $325')); await flush()
      expect([mandado(0).aPagarHoyEsperado, mandado(1).aPagarHoyEsperado]).toEqual([325, 325])
      fireEvent.click(boton('Pagar $400')); await flush()
      expect(mandado(2).aPagarHoyEsperado).toBe(400)
    })

    it('el aviso es de ESA clase y sigue al botón: con «Atrás» ya no sale; si vuelve y elige dos lugares, nombra el total de los dos', async () => {
      await aConfirmar({ ...enLinea, layoutConfig: DADO }, CON_D4, ['1'])
      datosDeInvitada()
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio({ ...enLinea, layoutConfig: DADO, price: 400 }))
      fireEvent.click(boton('Pagar $325')); await flush()
      expect(texto()).toContain('vuelve a tocar «Pagar $400».')
      fireEvent.click(boton('Atrás')); await flush()
      expect(texto()).not.toContain('Cambió lo que se paga')
      fireEvent.click(boton(/Lagree.*15:00/)); await flush()
      fireEvent.click(boton('Reservar')); await flush()
      for (const l of ['1', '2']) { fireEvent.click(boton(`Lugar ${l}`)); await flush() }
      fireEvent.click(boton(/^Continuar con /)); await flush(); await flush()
      expect(boton('Pagar $800')).toBeTruthy()
      expect(screen.getByRole('alert').textContent).toContain('vuelve a tocar «Pagar $800».')
    })

    it('el negocio empezó a cobrar en línea con la página abierta: el aviso nombra el botón que quedó', async () => {
      await aConfirmar(enLinea, { ...CON_D4, canCharge: false })
      datosDeInvitada()
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio(enLinea))
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(boton('Pagar $325')).toBeTruthy()
      expect(screen.getByRole('alert').textContent).toContain('vuelve a tocar «Pagar $325».')
    })

    it('junto con el precio quitaron el mapa: vuelve al horario y se le dice', async () => {
      await aConfirmar({ ...enLinea, layoutConfig: DADO }, CON_D4, ['1'])
      datosDeInvitada()
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio({ ...enLinea, price: 400 }))
      fireEvent.click(boton('Pagar $325')); await flush()
      expect(state.selectedSlot.value).toBeNull()
      expect(state.toastMessage.value?.text).toBe('El catálogo se actualizó.')
      expect(texto()).not.toContain('Cambió lo que se paga')
    })

    it.each([
      ['decía «Pagas en el estudio»', enEstudio, 'Pagas en el estudio'],
      ['decía «Clase sin costo»', gratis, 'Clase sin costo'],
    ])('%s y ya se paga en línea: no va a Stripe, ve el importe y la frase, y paga al segundo toque', async (_caso, producto, decia) => {
      await aConfirmar(producto, CON_D4)
      datosDeInvitada()
      expect(texto()).toContain(decia)
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio(enLinea))
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(mandado(0).aPagarHoyEsperado).toBe(0)
      expect(window.location.hash).toBe('')
      expect(screen.getByRole('alert').textContent).toBe('Cambió lo que se paga por esta clase. Revisa el resumen y vuelve a tocar «Pagar $325».')
      expect(texto()).toContain('el negocio puede quedarse con los $325.')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      vi.mocked(api.createReservation).mockResolvedValueOnce({ ...CONFIRMADA, status: 'PENDING', depositRequired: true, depositAmount: 325, checkoutUrl: '#pago' })
      fireEvent.click(boton('Pagar $325')); await flush()
      expect(mandado(1).aPagarHoyEsperado).toBe(325)
      expect(window.location.hash).toBe('#pago')
    })

    it.each([['se paga en el estudio', enEstudio], ['es gratis', gratis]])('%s de verdad: manda 0 y reserva al primer toque', async (_caso, producto) => {
      await aConfirmar(producto)
      datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(mandado(0).aPagarHoyEsperado).toBe(0)
      expect(state.bookingResult.value?.confirmationCode).toBe('OK-1')
    })

    it('ahora se paga en el estudio: el aviso nombra «Confirmar reserva» y manda 0', async () => {
      await aConfirmar(enLinea, CON_D4)
      datosDeInvitada()
      vi.mocked(api.createReservation).mockRejectedValueOnce(cambio())
      vi.mocked(api.getVenueInfo).mockResolvedValue(estudio(enEstudio))
      fireEvent.click(boton('Pagar $325')); await flush()
      expect(screen.getByRole('alert').textContent).toContain('vuelve a tocar «Confirmar reserva».')
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(mandado(1).aPagarHoyEsperado).toBe(0)
    })

    it('tres lugares de $110.10: manda 330.3, sin cola de decimales', async () => {
      await aConfirmar({ ...enLinea, price: 110.1, layoutConfig: DADO }, {}, ['1', '2', '3'])
      datosDeInvitada()
      fireEvent.click(boton('Pagar $330.30')); await flush()
      expect(mandado(0)).toMatchObject({ partySize: 3, aPagarHoyEsperado: 330.3 })
    })

    it.each([
      ['con su paquete', enLinea, {}, true],
      ['con tarjeta y los precios escondidos', enLinea, { branding: { ...state.DEFAULT_BRANDING, showPrices: false } }, false],
    ] as const)('%s: no manda importe', async (_caso, producto, estudioCon, conSesion) => {
      if (conSesion) entrar()
      await aConfirmar(producto, estudioCon as Partial<PublicVenueInfo>)
      if (!conSesion) datosDeInvitada()
      fireEvent.click(elBoton()); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(mandado(0)).not.toHaveProperty('aPagarHoyEsperado')
    })
  })

  describe('invitada sin sesión: su POST no cambia y con error de red no se revisa', () => {
    it.each([
      ['se paga en el estudio', enEstudio],
      ['se paga en línea', enLinea],
    ])('la clase %s', async (_caso, producto) => {
      vi.mocked(api.createReservation).mockRejectedValueOnce(sinRed()).mockResolvedValueOnce(CONFIRMADA)
      await aConfirmar(producto)
      datosDeInvitada()
      fireEvent.click(elBoton()); await flush()
      await revisar()
      // Sin cuenta, sin tope nuevo: sale sin token, como hoy.
      expect(vi.mocked(api.createReservation).mock.calls[0][2]).toBeUndefined()
      expect(api.getMisReservasDeClase).not.toHaveBeenCalled()
      expect(screen.getByText('No pudimos confirmar si tu reserva quedó')).toBeTruthy()
      expect(screen.getByText('Toca «Intentar de nuevo»: si tu lugar ya quedó apartado, no se aparta otro.')).toBeTruthy()
      const chat = vi.fn()
      window.addEventListener('avoqado:open-chat', chat)
      try {
        fireEvent.click(boton('Escribir al estudio'))
        expect(chat).toHaveBeenCalledTimes(1)
      } finally { window.removeEventListener('avoqado:open-chat', chat) }
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      fireEvent.click(boton('Intentar de nuevo')); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(2)
    })

    it('si el negocio no recibe mensajes, no hay «Escribir al estudio»', async () => {
      vi.mocked(api.createReservation).mockRejectedValueOnce(sinRed())
      await aConfirmar(enEstudio, { chat: { mode: 'DISABLED', canMessage: false } } as Partial<PublicVenueInfo>)
      datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByText('No pudimos confirmar si tu reserva quedó')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Escribir al estudio' })).toBeNull()
      expect(boton('Intentar de nuevo')).toBeTruthy()
    })
  })

  it.each([
    ['400', { status: 400, data: { message: 'Corrige tus datos' } }],
    ['409', { status: 409, data: { message: 'Conflicto' } }],
  ])('un %s NO dispara la revisión: sigue su manejo de hoy', async (_c, error) => {
    entrar()
    vi.mocked(api.createReservation).mockRejectedValueOnce(error)
    await aConfirmar(enEstudio)
    const lecturas = vi.mocked(api.getMisReservasDeClase).mock.calls.length
    fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
    expect(texto()).not.toMatch(/Revisando/)
    if (error.status === 400) expect(screen.getByRole('alert').textContent).toContain('Corrige tus datos')
    else expect(state.toastMessage.value?.text).toBe('Este horario ya no está disponible. Por favor elige otro horario.')
    await revisar()
    expect(texto()).not.toMatch(/Revisando|No encontramos|Sin conexión|No pudimos/)
    // Las únicas lecturas de después son la del horario al que regresó (409), nunca dos de revisión.
    expect(vi.mocked(api.getMisReservasDeClase).mock.calls.length - lecturas).toBeLessThan(2)
  })

  it('desde «Reservar otro lugar para alguien»: «Otro lugar en esta clase», sin el Ilimitado (es personal) y el pedido de hoy', async () => {
    entrar()
    guardadas = [mia({ confirmationCode: 'MIA', cancelSecret: 'sec-mia', spotIds: [] })]
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-12-20T18:00:00Z' }))
    await abrirClase(enEstudio)
    fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
    expect(screen.getByText('Otro lugar en esta clase')).toBeTruthy()
    expect(texto()).not.toContain('Usa tu Ilimitado')
    expect(screen.getByText('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')).toBeTruthy()
    expect(screen.getByText('Pagas en el estudio')).toBeTruthy()
    expect(texto()).not.toMatch(/9999/)
    fireEvent.click(boton('Confirmar reserva')); await flush()
    const body = vi.mocked(api.createReservation).mock.calls[0][1]
    expect(body.classSessionId).toBe('s-15')
    expect(body.creditItemBalanceId).toBeUndefined()
  })

  it('la marca de «otro lugar» no vale si la cuenta de ahora no tiene reserva en esa clase (cambió de cuenta)', async () => {
    entrar()
    guardadas = [mia({ confirmationCode: 'MIA', cancelSecret: 'sec-mia' })]
    vi.mocked(api.getMisReservasDeClase).mockImplementation(async (_s: string, _p: unknown, token: string) => pagina(token === 'tok-ana' ? guardadas : []))
    await abrirClase(enEstudio)
    fireEvent.click(boton('Reservar otro lugar para alguien')); await flush(); await flush()
    expect(screen.getByText('Otro lugar en esta clase')).toBeTruthy()
    await act(async () => { entrar(SES_BEA) }); await flush(); await flush()
    expect(screen.queryByText('Otro lugar en esta clase')).toBeNull()
    expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
  })

  it('invitada en una clase gratis o que se paga en el estudio: el resumen lateral no tiene botón y sólo «Confirmar reserva» reserva; con paquete, el resumen dice «Incluida en tu paquete» (ola final W5)', async () => {
    const r = await aConfirmar(gratis)
    const lateral = () => document.querySelector('.avq-appts-sidebar') as HTMLElement
    expect(lateral()).toBeTruthy()
    expect(within(lateral()).queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: 'Reservar clase' })).toBeNull()
    datosDeInvitada()
    await advance(60_000); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    r.unmount(); resetSignals(); state.bindCustomerSessionToVenue('studio-a')
    vi.mocked(api.createReservation).mockClear()
    entrar()
    await aConfirmar(enEstudio)
    expect(within(lateral()).queryAllByRole('button')).toHaveLength(0)
    expect(lateral().textContent).toContain('Incluida en tu paquete')
    expect(lateral().textContent).not.toMatch(/\$|A pagar/)
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('volver atrás desde la confirmación y regresar ⇒ ninguna reserva automática', async () => {
    entrar()
    await aConfirmar(enEstudio)
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    fireEvent.click(boton('Atrás')); await flush(); await flush()
    expect(screen.getByRole('button', { name: /Lagree.*15:00/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
    fireEvent.click(boton('Reservar')); await flush(); await flush()
    expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
    await advance(60_000); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  it('dos paquetes ⇒ «Cambiar», y elegir el otro manda su balanceId', async () => {
    entrar()
    vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(B5, B10))
    await aConfirmar(enEstudio)
    fireEvent.click(boton('Cambiar'))
    fireEvent.click(screen.getByRole('radio', { name: /Usa 1 de tus 9 sesiones de Lagree/ })); await flush()
    expect(screen.getByText('Usa 1 de tus 9 sesiones de Lagree')).toBeTruthy()
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('b10')
  })

  it('con paquete en una clase que también se paga en línea, «Cambiar» ofrece «Pagar $325 con tarjeta» y lleva al pago de hoy', async () => {
    entrar()
    vi.mocked(api.createReservation).mockResolvedValue({ ...CONFIRMADA, status: 'PENDING', depositRequired: true, depositAmount: 325, checkoutUrl: '#pago-tarjeta' })
    await aConfirmar(enLinea)
    fireEvent.click(boton('Cambiar'))
    fireEvent.click(screen.getByRole('radio', { name: 'Pagar $325 con tarjeta' })); await flush()
    fireEvent.click(boton('Pagar $325')); await flush()
    expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    expect(window.location.hash).toBe('#pago-tarjeta')
  })

  it('un solo paquete en una clase que exige paquete ⇒ sin «Cambiar»', async () => {
    entrar()
    await aConfirmar(soloPaquete)
    expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cambiar' })).toBeNull()
  })

  describe('un Ilimitado que vence antes del horario no se ofrece', () => {
    const VENCIDO = { id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-10-08T20:00:00Z' } // jueves 8, 14:00

    it('con otro paquete normal se usa ése', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(VENCIDO, B5))
      await aConfirmar(soloPaquete)
      expect(texto()).not.toContain('Usa tu Ilimitado')
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('b5')
    })

    it('sin ninguno, en una clase que exige paquete: el aviso del Ilimitado y la compra de paquete de hoy, sin reservar', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(VENCIDO))
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
      await aConfirmar(soloPaquete)
      expect(screen.getByText('Tu Ilimitado vence el 8 de octubre, antes de este horario.')).toBeTruthy()
      expect(texto()).toContain('Paquete Lagree')
      expect(screen.queryByRole('button', { name: /^(Confirmar reserva|Pagar )/ })).toBeNull()
      expect(texto()).not.toMatch(/9999/)
      expect(api.createReservation).not.toHaveBeenCalled()
    })

    it('Codex código r6 #1: comprar desde la confirmación de la clase manda esa clase para que el SERVIDOR coteje su hora', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
      vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQ_LAGREE, validityDays: 3 }] as any)
      vi.mocked(api.createPackCheckout).mockRejectedValue({ status: 409, data: { message: 'Este paquete vence antes de la clase: cambió de horario. Elige otra clase u otro paquete.' } })
      await aConfirmar(soloPaquete)
      fireEvent.click(screen.getAllByRole('button', { name: /Comprar/ })[0]); await flush()
      expect(vi.mocked(api.createPackCheckout).mock.calls[0][2]).toEqual(expect.objectContaining({ paraLaClase: expect.any(String) }))
      expect(state.toastMessage.value?.text).toContain('Este paquete vence antes de la clase')
    })

    it('Codex código r7 #2: con la confirmación abierta, comprar desde la cabecera NO manda la clase', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
      vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQ_LAGREE, validityDays: 3 }] as any)
      vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
      await aConfirmar(soloPaquete)
      await act(async () => { anfitrion.dispatchEvent(new CustomEvent('_avq_show_credit_packs')) }); await flush()
      const lista = screen.getByRole('dialog', { name: 'Comprar créditos' })
      fireEvent.click(within(lista).getAllByRole('button', { name: /Comprar/ })[0]); await flush()
      expect(vi.mocked(api.createPackCheckout).mock.calls[0][2]).not.toHaveProperty('paraLaClase')
    })

    it('Codex código r4 #1: sin paquete, en una clase que lo exige, no ofrece uno en venta que vencería antes de la clase', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo())
      vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQ_LAGREE, validityDays: 1 }] as any) // la clase es en 2 días
      await aConfirmar(soloPaquete)
      expect(screen.getByText('Los paquetes a la venta vencen antes de este horario. Elige uno más cercano.')).toBeTruthy()
      expect(texto()).not.toContain('Paquete Lagree')
      cleanup()
      entrar()
      vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQ_LAGREE, validityDays: 3 }] as any)
      await aConfirmar(soloPaquete)
      expect(texto()).toContain('Paquete Lagree')
    })

    it('sin ninguno, en una clase que se paga en el estudio: el aviso y se confirma sin paquete', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(VENCIDO))
      await aConfirmar(enEstudio)
      expect(screen.getByText('Tu Ilimitado vence el 8 de octubre, antes de este horario.')).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    })
  })

  describe('hz:cf6cbc51:D5 · un paquete que sirve para varias clases, aunque ésta no sea la primera', () => {
    const enTotal = (vence: string, restante = 4): CustomerCreditBalance => {
      const c = saldo({ id: 's', restante, original: 8, vence })
      const covers = [{ id: 'class-b', name: 'Barre', type: 'CLASS' }, { id: 'class-a', name: 'Lagree', type: 'CLASS' }]
      return { ...c, purchases: c.purchases.map(p => ({ ...p, itemBalances: p.itemBalances.map(b => ({ ...b, productId: 'class-b', covers })) })) }
    }

    it('paga la clase: se manda su id', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(enTotal('2026-12-11T18:00:00Z'))
      await aConfirmar(soloPaquete)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('s')
    })

    it.each([
      [3, 'Usaste 1 clase · te quedan 3 de 8'],
      [0, 'Usaste tu última clase de este paquete'],
    ])('dice «clases» al confirmar y al terminar (le quedan %i)', async (remaining, listo) => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(enTotal('2026-12-11T18:00:00Z'))
      vi.mocked(api.createReservation).mockResolvedValueOnce({
        ...CONFIRMADA, creditRedeemed: true, creditsUsed: 1,
        creditBalance: { balanceId: 's', packName: 'Paquete de 8', remaining, original: 8, unlimited: false, expiresAt: null },
      })
      await aConfirmar(soloPaquete)
      expect(screen.getByText('Usa 1 de tus 4 clases')).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByText(listo)).toBeTruthy()
    })

    it('si su última clase se gastó en otro celular: el rechazo se lee debajo del encabezado fijo y ya no se le ofrece', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(enTotal('2026-12-11T18:00:00Z', 1))
      vi.mocked(api.createReservation).mockImplementationOnce(async () => {
        vi.mocked(api.getCustomerCredits).mockResolvedValue(enTotal('2026-12-11T18:00:00Z', 0)) // la gastó el otro celular
        throw { status: 400, data: { message: 'No tienes suficientes creditos.' } }
      })
      await aConfirmar(enEstudio)
      expect(screen.getByText('Usa tu última clase')).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
      const aviso = screen.getByRole('alert')
      expect(aviso.textContent).toBe('No tienes suficientes creditos.')
      expect(parseInt(aviso.style.scrollMarginTop)).toBeGreaterThan(64) // lo que mide el encabezado fijo de la página
      expect(texto()).not.toContain('Usa tu última clase')
      expect(screen.getByText('Pagas en el estudio')).toBeTruthy()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    it('si vence antes de la clase, dice por qué no la paga', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(enTotal('2026-10-08T20:00:00Z')) // jueves 8, 14:00
      await aConfirmar(soloPaquete)
      expect(screen.getByText('Tu paquete vence el 8 de octubre, antes de este horario.')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^(Confirmar reserva|Pagar )/ })).toBeNull()
    })
  })

  describe('hz:79185340:D6 · «Tu paquete vencerá el …» en «Confirma tu reserva»', () => {
    // La clase es el jueves 8-oct (CDMX). Un paquete sin estrenar (30 días desde la primera clase) vence el 7-nov.
    const SIN_ESTRENAR = (extra: Record<string, unknown> = {}) => {
      const c = saldo({ id: 'n1', restante: 8, original: 8, ...extra })
      return { ...c, purchases: c.purchases.map(p => ({ ...p, daysFromFirstClass: 30 })) }
    }
    it('sin estrenar: lo dice antes del botón; con otro que vence después, el default es el que vence primero y no se adelanta', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(SIN_ESTRENAR())
      await aConfirmar(soloPaquete)
      const linea = screen.getByText('Tu paquete vencerá el 7 de noviembre')
      expect(linea.compareDocumentPosition(boton('Confirmar reserva')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('n1')
    })
    it('un paquete con fecha que esta clase adelanta: «en lugar del …»; si la clase es después, no dice nada', async () => {
      entrar()
      const c = saldo({ id: 'v1', restante: 4, original: 8, vence: '2026-11-20T06:00:00Z' })
      vi.mocked(api.getCustomerCredits).mockResolvedValue({ ...c, purchases: c.purchases.map(p => ({ ...p, daysFromFirstClass: 30 })) })
      await aConfirmar(soloPaquete)
      // 8-oct + 30 = 7-nov, antes del 20-nov que ya tenía.
      expect(screen.getByText('Tu paquete vencerá el 7 de noviembre en lugar del 20 de noviembre')).toBeTruthy()
      cleanup()
      vi.mocked(api.getCustomerCredits).mockResolvedValue({ ...c, purchases: c.purchases.map(p => ({ ...p, daysFromFirstClass: 60 })) })
      await aConfirmar(soloPaquete)
      expect(texto()).not.toContain('vencerá')
    })
    it('sin los días (SERVIDOR viejo o interruptor apagado): ni una palabra de «vencerá»', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'n1', restante: 8, original: 8 }))
      await aConfirmar(soloPaquete)
      expect(texto()).not.toContain('vencerá')
    })
  })

  describe('hz:79185340:D6 · un Ilimitado que deja fuera esta clase (noAntesDe) no se ofrece', () => {
    // La clase es el jueves 8 a las 15:00 (CDMX). El Ilimitado cubre clases desde el viernes 9, 00:00 (CDMX).
    const DEJA_FUERA = (extra: Partial<Parameters<typeof saldo>[0]> = {}) => {
      const c = saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-11-08T06:00:00Z', ...extra })
      return { ...c, purchases: c.purchases.map(p => ({ ...p, itemBalances: p.itemBalances.map(b => ({ ...b, noAntesDe: '2026-10-09T06:00:00Z' })) })) }
    }
    const AVISO = 'Con lo que ya reservaste, tu Ilimitado cubre clases desde el 9 de octubre. Elige otra fecha o cancela tu última reserva.'

    it('con otro paquete normal se usa ése (el saldo trae `noAntesDe`, sin veredicto del SERVIDOR para esta clase)', async () => {
      entrar()
      const c = DEJA_FUERA()
      vi.mocked(api.getCustomerCredits).mockResolvedValue({ ...c, purchases: [...c.purchases, ...saldo(B5).purchases] })
      await aConfirmar(soloPaquete)
      expect(texto()).not.toContain('Usa tu Ilimitado')
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('b5')
    })

    it('sin ninguno, en una clase que exige paquete: dice el texto del diseño y no sale «Confirmar» ni «Pagar»', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(DEJA_FUERA())
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
      await aConfirmar(soloPaquete)
      expect(screen.getByText(AVISO)).toBeTruthy()
      expect(texto()).not.toContain('Usa tu Ilimitado')
      expect(screen.queryByRole('button', { name: /^(Confirmar reserva|Pagar )/ })).toBeNull()
      expect(texto()).not.toMatch(/9999/)
      expect(api.createReservation).not.toHaveBeenCalled()
    })

    it('en una clase que se paga en el estudio: el aviso y se confirma sin paquete', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(DEJA_FUERA())
      await aConfirmar(enEstudio)
      expect(screen.getByText(AVISO)).toBeTruthy()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    })

    it('la clase del mismo día de noAntesDe sí lo ofrece (el límite es la fecha, como expiresAt)', async () => {
      entrar()
      const c = DEJA_FUERA()
      // La clase empieza el 8-oct 15:00 (CDMX): con noAntesDe justo a esa hora entra.
      vi.mocked(api.getCustomerCredits).mockResolvedValue({
        ...c, purchases: c.purchases.map(p => ({ ...p, itemBalances: p.itemBalances.map(b => ({ ...b, noAntesDe: '2026-10-08T21:00:00Z' })) })),
      })
      await aConfirmar(soloPaquete)
      expect(texto()).toContain('Usa tu Ilimitado')
      expect(texto()).not.toContain('Con lo que ya reservaste')
    })

    it('sin noAntesDe (SERVIDOR viejo) el Ilimitado se ofrece como hoy', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, ilimitado: true, vence: '2026-11-08T06:00:00Z' }))
      await aConfirmar(soloPaquete)
      expect(texto()).toContain('Usa tu Ilimitado')
    })
  })

  it('clase que se paga en línea, sin paquete ⇒ «Pagar $325» y lleva al pago de hoy', async () => {
    vi.mocked(api.createReservation).mockResolvedValue({ ...CONFIRMADA, status: 'PENDING', depositRequired: true, depositAmount: 325, checkoutUrl: '#pago-de-hoy' })
    await aConfirmar(enLinea)
    datosDeInvitada()
    fireEvent.click(boton('Pagar $325')); await flush()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    expect(window.location.hash).toBe('#pago-de-hoy')
  })

  it.each([['gratis', gratis], ['que se paga en el estudio', enEstudio]])('clase %s ⇒ «Confirmar reserva», nunca «Pagar»', async (_c, producto) => {
    await aConfirmar(producto)
    expect(boton('Confirmar reserva')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Pagar / })).toBeNull()
  })

  it('en clases, la nota dice «Algo que tu coach deba saber (lesión, embarazo…)» y viaja como siempre', async () => {
    await aConfirmar(enEstudio)
    expect(screen.queryByLabelText(/Peticiones/)).toBeNull()
    datosDeInvitada()
    fireEvent.click(boton('Agregar una nota para tu coach'))
    fireEvent.input(screen.getByLabelText('Algo que tu coach deba saber (lesión, embarazo…)'), { target: { value: 'Embarazo de 5 meses' } })
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(vi.mocked(api.createReservation).mock.calls[0][1].specialRequests).toBe('Embarazo de 5 meses')
  })

  // hz:3b3000c9:D1: el mismo recorrido en una estética, con un taller.
  it('fuera de un estudio de ejercicio no dice «coach» ni «estudio», y la nota viaja igual', async () => {
    await aConfirmar(enEstudio, { type: 'SPA' })
    const lee = () => { const c = document.body.cloneNode(true) as HTMLElement; c.querySelectorAll('style').forEach(e => e.remove()); return c.textContent ?? '' }
    expect(lee()).toContain('Instructor')
    expect(lee()).toContain('A pagar al llegar')
    datosDeInvitada()
    fireEvent.click(boton('Agregar una nota'))
    fireEvent.input(screen.getByLabelText('Algo que debamos saber (alergias, accesibilidad…)'), { target: { value: 'Alergia al látex' } })
    expect(lee()).not.toMatch(/coach|estudio|embarazo/i)
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(vi.mocked(api.createReservation).mock.calls[0][1].specialRequests).toBe('Alergia al látex')
    expect(lee()).toContain('al llegar')
    expect(lee()).not.toMatch(/coach|estudio/i)
  })

  it('entra desde la ventanita en una clase sin mapa ⇒ espera su paquete (sin dejar pagar de otro modo) y no reserva sola', async () => {
    ;(globalThis as any).__entradaDePrueba = SES_ANA
    let darSaldo!: (s: CustomerCreditBalance) => void
    vi.mocked(api.getCustomerCredits).mockImplementation(() => new Promise(ok => { darSaldo = ok }))
    await abrirClase(soloPaquete)
    fireEvent.click(boton('Reservar')); await flush()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Simular entrar' })); await flush(); await flush()
    expect(screen.getByText('Cargando tu paquete…')).toBeTruthy()
    expect(elBoton().disabled).toBe(true)
    await act(async () => darSaldo(saldo(B5))); await flush()
    expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
    await advance(60_000); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    fireEvent.click(boton('Confirmar reserva')); await flush()
    expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('b5')
  })

  it('hz:8c06746c:D2: su paquete llegó pero su lectura falla ⇒ «Reintentar», nunca «Pagar» con el saldo vacío de antes (codex r8 #1)', async () => {
    entrar()
    const lee = vi.mocked(api.getCustomerCredits)
    lee.mockResolvedValue({ customer: null, purchases: [] } as any)
    await aConfirmar(enLinea)
    const antes = lee.mock.calls.length
    const paga = () => (screen.queryAllByRole('button', { name: /^Pagar / }) as HTMLButtonElement[]).some(b => !b.disabled)
    expect(paga()).toBe(true)
    await act(async () => { state.paquetePagadoEn.value = { venue: 'studio-a', cliente: ANA.id } }); await flush()
    expect(lee.mock.calls.length - antes).toBe(1) // sin compras no hay nada que releer
    lee.mockResolvedValueOnce(saldo(B5)).mockRejectedValueOnce(sinRed()).mockResolvedValue(saldo(B5))
    await advance(1500); await flush()
    expect(paga()).toBe(false)
    await advance(1500 * 5); await flush()
    expect(paga()).toBe(false)
    fireEvent.click(boton('Reintentar')); await flush()
    expect(boton('Confirmar reserva').disabled).toBe(false)
    state.paquetePagadoEn.value = null
  })

  it('hz:8c06746c:D2: su paquete llega cuando ya está por pagar la clase ⇒ el botón espera la relectura y ya no ofrece cobrarla (codex r7 #1)', async () => {
    entrar()
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: null, purchases: [] } as any)
    await aConfirmar(enLinea)
    expect(elBoton().textContent).toContain('Pagar ')
    let relee!: (s: CustomerCreditBalance) => void
    vi.mocked(api.getCustomerCredits).mockResolvedValueOnce(saldo(B5)).mockImplementationOnce(() => new Promise(ok => { relee = ok }))
    await act(async () => { state.paquetePagadoEn.value = { venue: 'studio-a', cliente: ANA.id } }); await flush()
    expect(elBoton().disabled).toBe(true)
    fireEvent.click(elBoton()); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
    await act(async () => relee(saldo(B5))); await flush()
    expect(boton('Confirmar reserva').disabled).toBe(false)
    state.paquetePagadoEn.value = null
  })

  describe('fix r1', () => {
    it('#1: con `showPrices` apagado, el resumen lateral de una clase que se paga en línea no enseña montos ni un «$0» que no es real', async () => {
      await aConfirmar(enLinea, { branding: { ...state.DEFAULT_BRANDING, showPrices: false } })
      const lateral = document.querySelector('.avq-confirmacion-lateral') as HTMLElement
      expect(lateral).toBeTruthy()
      expect(lateral.textContent).not.toMatch(/\$|A pagar|Variable/)
      expect(boton('Pagar con tarjeta')).toBeTruthy()
      expect(document.querySelector('.avq-confirmar')!.textContent).not.toContain('$')
    })

    it('#2: con sesión, «Confirmar reserva» espera también la lectura de sus reservas (sin ella, «antes» saldría vacío)', async () => {
      ;(globalThis as any).__entradaDePrueba = SES_ANA
      let darReservas!: (p: ReturnType<typeof pagina>) => void
      vi.mocked(api.getMisReservasDeClase).mockImplementationOnce(() => new Promise(ok => { darReservas = ok }))
      await abrirClase(soloPaquete)
      fireEvent.click(boton('Reservar')); await flush()
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Simular entrar' })); await flush(); await flush()
      // El saldo ya llegó; sus reservas no.
      expect(screen.getByText('Cargando tu paquete…')).toBeTruthy()
      expect(elBoton().disabled).toBe(true)
      fireEvent.click(elBoton()); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      await act(async () => darReservas(pagina([]))); await flush()
      expect(boton('Confirmar reserva').disabled).toBe(false)
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
    })

    it('#2: si la lectura de sus reservas FALLÓ, deja confirmar; tras un error de red la revisión no toma por nueva una reserva vieja', async () => {
      ;(globalThis as any).__entradaDePrueba = SES_ANA
      // Ya tenía una reserva en esa clase (sin lugar), que la lectura fallida no dejó ver.
      guardadas = [mia({ confirmationCode: 'VIEJA', cancelSecret: 'sec-vieja' })]
      vi.mocked(api.getMisReservasDeClase).mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { status: 500 }) })
      vi.mocked(api.createReservation).mockRejectedValueOnce(sinRed())
      await abrirClase(soloPaquete)
      fireEvent.click(boton('Reservar')); await flush()
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Simular entrar' })); await flush(); await flush()
      expect(boton('Confirmar reserva').disabled).toBe(false)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await revisar()
      expect(screen.getByText('No encontramos tu reserva')).toBeTruthy()
      expect(texto()).not.toContain('¡Tu lugar está apartado!')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    it('#3: clase que se paga en el estudio, con paquete: «Cambiar» también ofrece «Pagar en el estudio»; elegirlo manda sin paquete y el resumen dice lo que se paga ahí', async () => {
      entrar()
      await aConfirmar(enEstudio)
      // Por default, el paquete que vence primero.
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
      fireEvent.click(boton('Cambiar'))
      const grupo = screen.getByRole('radiogroup', { name: 'Cómo quieres pagar' })
      expect(within(grupo).getAllByRole('radio').map(r => r.textContent)).toEqual([
        'Usa 1 de tus 4 sesiones de LagreePaquete de 5 · vence el 11 dic',
        'Pagar en el estudio$325 · clase suelta',
      ])
      fireEvent.click(within(grupo).getByRole('radio', { name: /Pagar en el estudio/ })); await flush()
      expect(screen.getByText('Pagas en el estudio')).toBeTruthy()
      const confirmar = document.querySelector('.avq-confirmar') as HTMLElement
      expect(within(confirmar).getByText('A pagar en el estudio').nextElementSibling?.textContent).toBe('$325')
      const lateral = document.querySelector('.avq-confirmacion-lateral') as HTMLElement
      expect(within(lateral).getByText('A pagar en el estudio').nextElementSibling?.textContent).toBe('$325')
      expect(within(lateral).getByText('A pagar hoy').nextElementSibling?.textContent).toBe('$0')
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBeUndefined()
    })

    it('#3: sin precios, «Pagar en el estudio» se ofrece sin monto y el resumen no enseña cantidades', async () => {
      entrar()
      await aConfirmar(enEstudio, { branding: { ...state.DEFAULT_BRANDING, showPrices: false } })
      fireEvent.click(boton('Cambiar'))
      fireEvent.click(screen.getByRole('radio', { name: 'Pagar en el estudio' })); await flush()
      expect(document.querySelector('.avq-confirmacion-lateral')!.textContent).not.toMatch(/\$|A pagar/)
      expect(document.querySelector('.avq-confirmar')!.textContent).not.toMatch(/\$325|A pagar en el estudio/)
    })
  })

  it('«¿Ya tienes paquete? Entra para usarlo» ⇒ al entrar, la confirmación ofrece su paquete y no reserva sola', async () => {
    ;(globalThis as any).__entradaDePrueba = SES_ANA
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
    await aConfirmar(enLinea)
    expect(boton('Pagar $325')).toBeTruthy()
    fireEvent.click(boton('¿Ya tienes paquete? Entra para usarlo')); await flush()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Simular entrar' })); await flush(); await flush()
    expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
    await advance(60_000); await flush()
    expect(api.createReservation).not.toHaveBeenCalled()
  })

  describe('ola final W1: al volver de la confirmación al horario se releen sus reservas y su saldo', () => {
    it('«Atrás» desde la confirmación vuelve a leer y marca «Reservada» la clase que quedó', async () => {
      entrar()
      await aConfirmar(enEstudio)
      expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
      const reservasAntes = vi.mocked(api.getMisReservasDeClase).mock.calls.length
      const saldosAntes = vi.mocked(api.getCustomerCredits).mock.calls.length
      guardadas = [mia()] // la reserva quedó (p. ej. desde otra pestaña)
      fireEvent.click(boton('Atrás')); await flush(); await flush()
      expect(vi.mocked(api.getMisReservasDeClase).mock.calls.length).toBeGreaterThan(reservasAntes)
      expect(vi.mocked(api.getCustomerCredits).mock.calls.length).toBeGreaterThan(saldosAntes)
      expect(within(screen.getByRole('button', { name: /Lagree.*15:00/ })).getByText('Reservada')).toBeTruthy()
    })

    it('tras «sí quedó» y «Reservar otra clase», la franja enseña el saldo nuevo (una sesión menos)', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await advance(2000); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ ...B5, restante: 3 }))
      fireEvent.click(boton('Reservar otra clase')); await flush(); await flush()
      expect(document.querySelector('.avq-franja')?.textContent).toBe('Hola, Ana · tienes 3 sesiones de Lagree · vencen el 11 dic')
      expect(within(screen.getByRole('button', { name: /Lagree.*15:00/ })).getByText('Reservada')).toBeTruthy()
    })
  })

  describe('ola final W5: el costado de la confirmación no enseña montos de la clase si se paga con paquete o es gratis', () => {
    const costado = () => document.querySelector('.avq-confirmacion-lateral') as HTMLElement

    it('con su paquete: «Incluida en tu paquete», sin «$325», Subtotal, Total ni «A pagar hoy»', async () => {
      entrar()
      await aConfirmar(enEstudio)
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
      expect(costado().textContent).toContain('Incluida en tu paquete')
      expect(costado().textContent).not.toMatch(/\$|Subtotal|Total|A pagar/)
    })

    it('clase gratis: sin montos y sin «Incluida en tu paquete»', async () => {
      await aConfirmar(gratis)
      expect(costado().textContent).not.toMatch(/\$|Subtotal|Total|A pagar|Incluida/)
    })

    it('sin paquete, en el estudio: sigue con «$325» y «A pagar en el estudio $325»', async () => {
      await aConfirmar(enEstudio)
      expect(costado().textContent).toContain('$325')
      expect(within(costado()).getByText('A pagar en el estudio').nextElementSibling?.textContent).toBe('$325')
      expect(costado().textContent).not.toContain('Incluida')
    })
  })

  describe('hz:0e9fdf20:D4 · qué puede perder, junto a «Pagar $325»', () => {
    const politica = (extra: Partial<PublicCancellationPolicy> = {}): PublicCancellationPolicy => ({
      allowCustomerCancel: true, minHoursBeforeStart: 2, creditRefundMode: 'TIME_BASED', creditFreeRefundHoursBefore: 24, creditLateRefundPercent: 0,
      forfeitDeposit: true, ...extra,
    })
    const PIERDE = 'Si cancelas con menos de 2 h o no asistes, el negocio puede quedarse con los $325.'
    const barra = () => document.querySelector('.avq-cf-accion')!

    it('con tarjeta: en la misma barra que «Pagar $325», con lo que paga por sus lugares', async () => {
      await aConfirmar(enLinea, { cancellationPolicy: politica() })
      expect(within(barra() as HTMLElement).getByRole('button', { name: 'Pagar $325' })).toBeTruthy()
      expect(barra().textContent).toContain(PIERDE)
      cleanup()
      await aConfirmar({ ...enLinea, layoutConfig: DADO }, { cancellationPolicy: politica() }, ['1', '3'])
      expect(barra().textContent).toContain('puede quedarse con los $650.')
    })

    it('el ajuste apagado: sólo si no asiste', async () => {
      await aConfirmar(enLinea, { cancellationPolicy: politica({ forfeitDeposit: false }) })
      expect(barra().textContent).toContain('Si no asistes, el negocio puede quedarse con los $325.')
      expect(texto()).not.toMatch(/menos de (0|null)/)
    })

    it('paga con su paquete: no; al cambiar a tarjeta con «Cambiar», aparece', async () => {
      entrar()
      await aConfirmar(enLinea, { cancellationPolicy: politica() })
      expect(texto()).not.toContain('puede quedarse')
      fireEvent.click(boton('Cambiar')); await flush()
      fireEvent.click(screen.getByRole('radio', { name: 'Pagar $325 con tarjeta' })); await flush()
      expect(barra().textContent).toContain(PIERDE)
    })

    it.each([['en el estudio', enEstudio], ['gratis', gratis]])('%s: no', async (_caso, producto) => {
      await aConfirmar(producto, { cancellationPolicy: politica() })
      expect(texto()).not.toContain('puede quedarse')
    })

    it('con los precios escondidos: «tu pago», y ni un «$»', async () => {
      await aConfirmar(enLinea, { cancellationPolicy: politica(), branding: { ...state.DEFAULT_BRANDING, showPrices: false } })
      expect(barra().textContent).toContain('Si cancelas con menos de 2 h o no asistes, el negocio puede quedarse con tu pago.')
      expect(document.querySelector('.avq-confirmar')!.textContent!.replace(document.querySelector('.avq-confirmar style')!.textContent!, '')).not.toContain('$')
    })

    it('en inglés, con el mismo importe del botón', async () => {
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: [enLinea], cancellationPolicy: politica() })
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] } as any)
      render(<BookingFlow props={{ ...props('studio-a', 'en'), flowType: 'classes' }} />); await flush(); await flush()
      fireEvent.click(screen.getByRole('button', { name: /Lagree.*3:00/ })); await flush()
      fireEvent.click(boton(/^(Book|Reserve)/)); await flush(); await flush()
      expect(barra().textContent).toContain('If you cancel less than 2 h before or don’t show up, the business may keep your MX$325.')
    })

    it('un SERVIDOR sin D4 (sin `forfeitDeposit`): no, y se puede pagar igual', async () => {
      await aConfirmar(enLinea, { cancellationPolicy: politica({ forfeitDeposit: undefined }) })
      expect(texto()).not.toContain('puede quedarse')
      expect(elBoton().disabled).toBe(false)
    })
  })

  describe('ola final W6: la confirmación de una clase usa la cuenta de SU estudio, no las señales compartidas', () => {
    it('dos widgets: Ana entró en A (las señales compartidas son suyas) y B no tiene sesión ⇒ B no dice «Reservando como Ana» ni manda su token', async () => {
      entrar() // Ana en studio-a, el estudio activo de las señales compartidas
      expect(state.customerToken.value).toBe('tok-ana')
      vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({
        ...venue, slug, name: slug === 'studio-a' ? 'Studio A' : 'Studio B', canCharge: true, products: [enEstudio as any],
      }))
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] } as any)
      window.history.replaceState({}, '', '/pagina-con-dos-estudios')
      const a = render(<BookingFlow props={{ ...props('studio-a'), flowType: 'classes' }} />)
      const b = render(<BookingFlow props={{ ...props('studio-b'), flowType: 'classes' }} />)
      await flush(); await flush()
      const enA = a.container as HTMLElement
      const enB = b.container as HTMLElement
      expect(enA.querySelector('.avq-franja')?.textContent).toContain('Hola, Ana')
      fireEvent.click(within(enB).getByRole('button', { name: /Lagree.*15:00/ })); await flush()
      fireEvent.click(within(enB).getByRole('button', { name: 'Reservar' })); await flush(); await flush()
      expect(within(enB).getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
      expect(enB.textContent).not.toContain('Reservando como')
      expect(enB.textContent).not.toContain('Ana')
      fireEvent.input(within(enB).getByLabelText(/Nombre/), { target: { value: 'Bea Invitada' } })
      fireEvent.input(within(enB).getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(within(enB).getByRole('button', { name: 'Confirmar reserva' })); await flush()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      const [slug, body, token] = vi.mocked(api.createReservation).mock.calls[0]
      expect(slug).toBe('studio-b')
      expect(token).toBeUndefined()
      expect(body.guestName).toBe('Bea Invitada')
      // B no la trata como de una cuenta: «Ver mi reserva» (de invitada), nunca «Ver mis reservas».
      expect(within(enB).queryByRole('button', { name: 'Ver mis reservas' })).toBeNull()
    })
  })

  describe('ola final W7: con sesión, si no se pudo leer su paquete, no se le ofrece pagar con tarjeta', () => {
    it('la primera lectura del saldo falla ⇒ «No pudimos leer tu paquete» con «Reintentar», sin «Pagar $325» y con el botón deshabilitado; al releerlo, su paquete', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockRejectedValue(sinRed())
      await aConfirmar(enLinea)
      expect(screen.getByRole('heading', { name: 'Confirma tu reserva' })).toBeTruthy()
      expect(screen.getByText('No pudimos leer tu paquete')).toBeTruthy()
      expect(texto()).not.toMatch(/Pagar \$325|con tarjeta|A pagar hoy/)
      expect(elBoton().disabled).toBe(true)
      fireEvent.click(elBoton()); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      const lecturas = vi.mocked(api.getCustomerCredits).mock.calls.length
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo(B5))
      fireEvent.click(boton('Reintentar')); await flush(); await flush()
      expect(vi.mocked(api.getCustomerCredits).mock.calls.length).toBe(lecturas + 1)
      expect(screen.queryByText('No pudimos leer tu paquete')).toBeNull()
      expect(screen.getByText('Usa 1 de tus 4 sesiones de Lagree')).toBeTruthy()
      expect(elBoton().disabled).toBe(false)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1].creditItemBalanceId).toBe('b5')
    })

    it('una clase que sólo se paga con paquete: si falla la lectura, tampoco le dice que no tiene paquete', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockRejectedValue(sinRed())
      await aConfirmar(soloPaquete)
      expect(screen.getByText('No pudimos leer tu paquete')).toBeTruthy()
      expect(boton('Reintentar')).toBeTruthy()
      expect(texto()).not.toContain('Compra un paquete')
      expect(elBoton().disabled).toBe(true)
    })

    it('invitada (sin sesión): sin aviso de paquete, como hoy', async () => {
      vi.mocked(api.getCustomerCredits).mockRejectedValue(sinRed())
      await aConfirmar(enLinea)
      expect(screen.queryByText('No pudimos leer tu paquete')).toBeNull()
      expect(boton('Pagar $325')).toBeTruthy()
    })
  })

  describe('Task 14: «¡Tu lugar está apartado!» dice qué clase, con quién, en qué lugar y cuántas sesiones le quedan', () => {
    const CON_SALDO = {
      ...CONFIRMADA, creditRedeemed: true, creditsUsed: 1,
      creditBalance: { balanceId: 'b5', packName: 'Paquete de 5', remaining: 3, original: 5, unlimited: false, expiresAt: '2026-12-11T18:00:00Z' },
    }

    it('con sesión y paquete: la clase, cuándo, la coach y el saldo que regresó el SERVIDOR; «Ver mis reservas» abre «Mi cuenta»', async () => {
      entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce(CON_SALDO)
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(screen.getByText('Te esperamos, Ana')).toBeTruthy()
      expect(screen.getByText('Lagree')).toBeTruthy()
      expect(screen.getByText('Jueves 8 de octubre · 15:00 – 15:50')).toBeTruthy()
      expect(screen.getByText('Fer Ruiz')).toBeTruthy()
      expect(screen.getByText('Usaste 1 sesión · te quedan 3 de 5 (vencen el 11 dic)')).toBeTruthy()
      expect(texto()).not.toMatch(/Reservación Confirmada|Gestionar Reservación| De /)
      await advance(500) // el guardia de doble toque
      fireEvent.click(boton('Ver mis reservas')); await flush()
      expect(state.showPortal.value).toBe(true)
    })

    it('con mapa y 2 lugares, SERVIDOR viejo (sin `creditBalance`): «Usaste 2 sesiones» y «Lugares 1, 3», sin saldo', async () => {
      entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce({ ...CONFIRMADA, creditRedeemed: true, creditsUsed: 2 })
      await aConfirmar({ ...enEstudio, layoutConfig: DADO }, {}, ['1', '3'])
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByText('Usaste 2 sesiones')).toBeTruthy()
      expect(screen.getByText('Lugares 1, 3')).toBeTruthy()
      expect(texto()).not.toMatch(/te quedan|te queda/)
    })

    it('al gastar la última: «Usaste tu última sesión de este paquete» y «Ver paquetes» abre los paquetes del estudio', async () => {
      entrar()
      vi.mocked(api.getCreditPacks).mockResolvedValue([PAQ_LAGREE] as any)
      vi.mocked(api.createReservation).mockResolvedValueOnce({ ...CON_SALDO, creditBalance: { ...CON_SALDO.creditBalance, remaining: 0 } })
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByText('Usaste tu última sesión de este paquete')).toBeTruthy()
      await advance(500) // el guardia de doble toque
      fireEvent.click(boton('Ver paquetes')); await flush()
      expect(screen.getByRole('dialog')).toBeTruthy()
    })

    it('con su Ilimitado: «Usaste tu Ilimitado», nunca sus números internos', async () => {
      entrar()
      vi.mocked(api.getCustomerCredits).mockResolvedValue(saldo({ id: 'u1', restante: 0, original: 0, vence: '2026-12-20T18:00:00Z', ilimitado: true }))
      vi.mocked(api.createReservation).mockResolvedValueOnce({
        ...CONFIRMADA, creditRedeemed: true, creditsUsed: 1,
        creditBalance: { balanceId: 'u1', packName: 'Mensual Ilimitado', remaining: 99998, original: 99999, unlimited: true, expiresAt: '2026-12-20T18:00:00Z' },
      })
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByText('Usaste tu Ilimitado (vence el 20 dic)')).toBeTruthy()
      expect(texto()).not.toMatch(/9999/)
    })

    it('invitada en una clase que se paga en el estudio: «Pagas $325 en el estudio» y «Ver mi reserva» abre «Gestionar»', async () => {
      await aConfirmar(enEstudio)
      datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(screen.getByText('Te esperamos, Ana')).toBeTruthy()
      expect(screen.getByText('Pagas $325 en el estudio')).toBeTruthy()
      expect(screen.queryByText(/Usaste/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Ver mis reservas' })).toBeNull()
      await advance(500) // el guardia de doble toque
      fireEvent.click(boton('Ver mi reserva')); await flush()
      expect(state.manageSecret.value).toBe('sec-ok')
    })

    // hz:0f02ba7c:D6: con respuesta rápida, el segundo toque de un doble toque caía en un botón de esta pantalla y la perdía de vista.
    it.each([
      ['con sesión', 'Ver mis reservas', () => state.showPortal.value],
      ['invitada', 'Ver mi reserva', () => state.manageSecret.value === 'sec-ok'],
      ['invitada', 'Reservar otra clase', () => boton(/^Lagree/) !== null],
    ])('🔴 doble toque en «Confirmar reserva», %s: el segundo, que cae en «%s», no la saca de su confirmación; a los 401 ms sí', async (quien, donde, salio) => {
      if (quien === 'con sesión') entrar()
      await aConfirmar(enEstudio)
      if (quien === 'invitada') datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      const sigue = () => expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      fireEvent.click(boton(donde)); await flush(); sigue()
      await advance(399); fireEvent.click(boton(donde)); await flush(); sigue()
      await advance(2); fireEvent.click(boton(donde)); await flush()
      expect(salio()).toBe(true)
      expect(screen.queryByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeNull()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
    })

    it('con la reserva a la vista entra otra cuenta del estudio ⇒ «No pudimos confirmar tu reserva», sin un dato de la de Ana', async () => {
      entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce(CON_SALDO)
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      await act(async () => { entrar(SES_BEA) }); await flush()
      expect(screen.getByText('No pudimos confirmar tu reserva')).toBeTruthy()
      expect(texto()).not.toMatch(/apartado|Usaste|Fer Ruiz|Te esperamos/)
    })

    it.each([
      ['con sesión', true],
      ['invitada', false],
    ])('fix r1 #2: %s, la reserva espera la aprobación del estudio (`PENDING` sin depósito) ⇒ «…espera la aprobación del estudio», nunca «apartado»', async (_caso, conSesion) => {
      if (conSesion) entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce({ ...CONFIRMADA, status: 'PENDING' })
      await aConfirmar(enEstudio)
      if (!conSesion) datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush()
      expect(screen.getByRole('heading', { name: 'Tu reserva quedó y espera la aprobación del estudio' })).toBeTruthy()
      expect(texto()).not.toMatch(/apartado|Te esperamos/)
      await advance(500) // el guardia de doble toque
      fireEvent.click(boton('Ver mi reserva')); await flush()
      expect(state.manageSecret.value).toBe('sec-ok')
    })

    it('fix r1 #2: `PENDING` por aprobar y entra otra cuenta ⇒ «No pudimos confirmar tu reserva»', async () => {
      entrar()
      vi.mocked(api.createReservation).mockResolvedValueOnce({ ...CONFIRMADA, status: 'PENDING' })
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await act(async () => { entrar(SES_BEA) }); await flush()
      expect(screen.getByText('No pudimos confirmar tu reserva')).toBeTruthy()
      expect(texto()).not.toMatch(/espera la aprobación|Lagree/)
    })

    // hz:a5bfc2b4:D1: «¿Algo para cuando salgas?» sale por los tres caminos (el de Stripe, abajo con los suyos).
    const conSalida = (status = 200) => {
      const data = { permitido: true, clase: 'Lagree', salida: '2026-10-08T21:50:00.000Z', cierre: '2026-10-08T22:20:00.000Z', libres: 4 }
      const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(status === 200 ? { success: true, data } : {}), { status }))
      vi.stubGlobal('fetch', fetchMock)
      return fetchMock
    }
    afterEach(() => vi.unstubAllGlobals())

    it.each([
      ['la reserva respondió', 'OK-1', false],
      ['se perdió la respuesta y «sí quedó»', 'NUEVA', true],
    ])('pedir para la salida: %s ⇒ pregunta por SU código con la sesión del estudio y la liga lleva ese código', async (_caso, codigo, perdida) => {
      const fetchMock = conSalida()
      entrar()
      if (perdida) respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      if (perdida) { await advance(2000); await flush() }
      await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(screen.getByText('Lo tienes listo a tu salida, 15:50.')).toBeTruthy()
      expect(screen.getByRole('link', { name: 'Pedir' }).getAttribute('href')).toBe(`https://pedidos.avoqado.io/studio-a?salida=${codigo}`)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][0]).toContain(`/venues/studio-a/ordering/salida/${codigo}`)
      expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer tok-ana' })
    })

    it('pedir para la salida: la invitada no pregunta', async () => {
      const fetchMock = conSalida()
      await aConfirmar(enEstudio)
      datosDeInvitada()
      fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(fetchMock).not.toHaveBeenCalled()
      expect(screen.queryByRole('link', { name: 'Pedir' })).toBeNull()
    })

    it('pedir para la salida: un 401 no le cierra la sesión ni le quita su «¡Tu lugar está apartado!»', async () => {
      const fetchMock = conSalida(401)
      entrar()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(boton('Ver mis reservas')).toBeTruthy()
      expect(state.customerToken.value).toBe('tok-ana')
      expect(screen.queryByText('¿Algo para cuando salgas?')).toBeNull()
    })

    it('pedir para la salida: entró otra cuenta en otra pestaña ⇒ al volver, desaparece', async () => {
      const fetchMock = conSalida()
      entrar()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush(); await flush()
      expect(screen.getByRole('link', { name: 'Pedir' })).toBeTruthy()
      guardarSesion('studio-a', { ...SES_BEA, guardadaEn: Date.now() })
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) }); await flush()
      expect(screen.queryByRole('link', { name: 'Pedir' })).toBeNull()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('«sí quedó» (Task 13) enseña la misma pantalla: sin saldo del SERVIDOR, «Usaste 1 sesión»', async () => {
      entrar()
      respuestaPerdida()
      await aConfirmar(enEstudio)
      fireEvent.click(boton('Confirmar reserva')); await flush()
      await advance(2000); await flush()
      expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      expect(screen.getByText('Usaste 1 sesión')).toBeTruthy()
      expect(screen.getByText('Te esperamos, Ana')).toBeTruthy()
      expect(document.querySelector('.avq-listo')).toBeTruthy()
    })

    describe('al volver de Stripe', () => {
      const pagada = {
        ...detail, confirmationCode: 'OK-9', startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', duration: 50,
        depositAmount: 325, depositStatus: 'PAID', status: 'CONFIRMED', className: 'Lagree', instructorName: 'Fer Ruiz', spotIds: ['3'],
      }
      async function volverDeStripe(reserva: object, productos: object[] = [enLinea]) {
        sessionStorage.setItem('avq:pendingReservation:studio-a', JSON.stringify({ venue: 'studio-a', cancelSecret: 'sec-9', confirmationCode: 'OK-9', ref: 'r9' }))
        window.history.replaceState({}, '', '/studio-a/classes?avq_payment=success&avq_ref=r9')
        vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, canCharge: true, products: productos as any })
        vi.mocked(api.getClassSessionsRange).mockResolvedValue({ ...VENTANA, slots: [s15()] } as any)
        vi.mocked(api.getReservation).mockResolvedValue(reserva as PublicReservationDetail)
        render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
      }

      it('CONFIRMED y pagada: la misma pantalla, con la clase, la coach y el lugar guardados (del GET)', async () => {
        await volverDeStripe(pagada)
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
        expect(screen.getByText('Jueves 8 de octubre · 15:00 – 15:50')).toBeTruthy()
        expect(screen.getByText('Fer Ruiz')).toBeTruthy()
        expect(screen.getByText('Lugar 3')).toBeTruthy()
        expect(screen.getByText('Pagaste $325 con tarjeta')).toBeTruthy()
        expect(screen.queryByText('Tu Reservación')).toBeNull()
        fireEvent.click(boton('Ver mi reserva')); await flush()
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
      })

      it('hz:a5bfc2b4:D1: con su cuenta, también ofrece pedir para la salida de ESA reserva', async () => {
        entrar()
        const fetchMock = conSalida()
        await volverDeStripe(pagada); await flush()
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
        expect(screen.getByRole('link', { name: 'Pedir' }).getAttribute('href')).toBe('https://pedidos.avoqado.io/studio-a?salida=OK-9')
        expect(fetchMock).toHaveBeenCalledTimes(1)
      })

      it('el lugar se ve con su número del mapa, no con su id interno (D2: salía «Lugar t9»)', async () => {
        const conMapa = { ...enLinea, layoutConfig: { iconType: 'mat', rows: 1, cols: 3, spots: [{ id: 't3', row: 0, col: 2, label: '3', enabled: true }] } }
        await volverDeStripe({ ...pagada, product: { id: 'class-a', name: 'Lagree', price: 325 }, spotIds: ['t3'] }, [conMapa])
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
        expect(screen.getByText('Lugar 3')).toBeTruthy()
        expect(texto()).not.toContain('t3')
      })

      it('si el mapa cambió mientras pagaba y el lugar ya no está, no enseña su id (codex r1 #9)', async () => {
        const otroMapa = { ...enLinea, layoutConfig: { iconType: 'mat', rows: 1, cols: 1, spots: [{ id: 'r0c0', row: 0, col: 0, label: '1', enabled: true }] } }
        await volverDeStripe({ ...pagada, product: { id: 'class-a', name: 'Lagree', price: 325 }, spotIds: ['t3'] }, [otroMapa])
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
        expect(texto()).not.toContain('t3')
      })

      const portalCon = (upcoming: object[]) => ({
        customer: { ...ANA, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases: [] }, reservations: { upcoming, past: [] },
        invitadaRequiereEntrar: false, descuentos: { items: [], total: 0, nextCursor: null }, tarjetas: { items: [], total: 0, nextCursor: null },
        pedidos: { items: [], total: 0, nextCursor: null }, otraFicha: null,
      }) as any

      it('fix r1 #1: con sesión, «Ver mis reservas» y de vuelta ⇒ «Gestionar» (la pantalla no vuelve a salir)', async () => {
        entrar()
        vi.mocked(api.getCustomerPortal).mockResolvedValue(portalCon([]))
        await volverDeStripe(pagada)
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
        fireEvent.click(boton('Ver mis reservas')); await flush()
        expect(state.showPortal.value).toBe(true)
        await act(async () => { state.showPortal.value = false }); await flush()
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
        expect(texto()).not.toContain('apartado')
      })

      it('fix r1 #1: con sesión también llega a «Gestionar» de ESTA reserva con «Ver o cambiar esta reserva»', async () => {
        entrar()
        await volverDeStripe(pagada)
        fireEvent.click(boton('Ver o cambiar esta reserva')); await flush()
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
        expect(screen.getByText('OK-9')).toBeTruthy()
      })

      it('fix r1 #1: otra clase pagada abierta desde «Mi cuenta» ⇒ «Gestionar», no esta pantalla', async () => {
        entrar()
        vi.mocked(api.getCustomerPortal).mockResolvedValue(portalCon([{
          confirmationCode: 'OTRA-1', cancelSecret: 'sec-otra', status: 'CONFIRMED', startsAt: '2026-10-09T21:00:00Z',
          endsAt: '2026-10-09T21:50:00Z', product: { id: 'class-a', name: 'Lagree' },
        }]))
        await volverDeStripe(pagada)
        vi.mocked(api.getReservation).mockImplementation(async (_slug: string, secret: string) => (
          secret === 'sec-otra' ? { ...pagada, confirmationCode: 'OTRA-1', startsAt: '2026-10-09T21:00:00Z', endsAt: '2026-10-09T21:50:00Z' } : pagada
        ) as PublicReservationDetail)
        fireEvent.click(boton('Ver mis reservas')); await flush(); await flush()
        fireEvent.click(boton('Gestionar')); await flush(); await flush()
        expect(state.manageSecret.value).toBe('sec-otra')
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
        expect(screen.getByText('OTRA-1')).toBeTruthy()
        expect(texto()).not.toContain('apartado')
      })

      it('hz:0f02ba7c:D1: otra SIN anticipo abierta desde «Mi cuenta» ⇒ no le habla de un pago que no es de ésa', async () => {
        entrar()
        vi.mocked(api.getCustomerPortal).mockResolvedValue(portalCon([{
          confirmationCode: 'OTRA-1', cancelSecret: 'sec-otra', status: 'CONFIRMED', startsAt: '2026-10-09T21:00:00Z',
          endsAt: '2026-10-09T21:50:00Z', product: { id: 'class-a', name: 'Lagree' },
        }]))
        await volverDeStripe(pagada)
        vi.mocked(api.getReservation).mockImplementation(async (_slug: string, secret: string) => (
          secret === 'sec-otra' ? { ...pagada, confirmationCode: 'OTRA-1', depositStatus: null } : pagada
        ) as PublicReservationDetail)
        fireEvent.click(boton('Ver mis reservas')); await flush(); await flush()
        fireEvent.click(boton('Gestionar')); await flush(); await flush()
        expect(screen.getByText('OTRA-1')).toBeTruthy()
        expect(texto()).not.toContain('Volviste del pago')
      })

      it('hz:0e9fdf20:D1: volvió de pagar una y abre OTRA con su anticipo por pagar desde «Mi cuenta»: la puede pagar', async () => {
        entrar()
        vi.mocked(api.getCustomerPortal).mockResolvedValue(portalCon([{
          confirmationCode: 'OTRA-1', cancelSecret: 'sec-otra', status: 'CONFIRMED', startsAt: '2026-10-09T21:00:00Z',
          endsAt: '2026-10-09T21:50:00Z', product: { id: 'class-a', name: 'Lagree' },
        }]))
        await volverDeStripe(pagada)
        vi.mocked(api.getReservation).mockResolvedValue({
          ...pagada, confirmationCode: 'OTRA-1', depositStatus: 'PENDING', depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null },
        } as PublicReservationDetail)
        fireEvent.click(boton('Ver mis reservas')); await flush(); await flush()
        fireEvent.click(boton('Gestionar')); await flush(); await flush()
        expect(screen.getByRole('status').textContent).toContain('Falta tu anticipo de $325')
        expect(boton('Pagar anticipo · $325')).toBeTruthy()
      })

      it('el depósito todavía pendiente: «Gestionar» como hoy, con «Estamos confirmando el depósito»', async () => {
        await volverDeStripe({ ...pagada, status: 'PENDING', depositStatus: 'PENDING' })
        expect(screen.getByText('Tu Reservación')).toBeTruthy()
        expect(screen.getByRole('status').textContent).toContain('Estamos confirmando el depósito')
        expect(texto()).not.toContain('apartado')
      })
    })
  })
})

// hz:cf6cbc51:D1 (dirección A, founder 6-dic): «A pagar hoy / en la cita» los calcula el SERVIDOR; la página sólo los enseña, y
// al reservar manda lo que vio. Si el SERVIDOR ya calcula otro importe, o hubo mucho movimiento (D2 r5), la cita no se guardó y
// el horario sigue apartado: nunca «Este horario ya no está disponible».
describe('D1 · el cobro de la cita lo calcula el SERVIDOR', () => {
  const cobro = (aPagarHoy: number, aPagarEnLaCita: number) =>
    ({ aPagarHoy, aPagarEnLaCita, total: aPagarHoy + aPagarEnLaCita, precioVariable: false, forma: aPagarHoy > 0 ? 'EN_LINEA' : 'EN_EL_LOCAL' } as const)
  const fila = (texto: string) => screen.getByText(texto).parentElement!.textContent!
  async function llenar() {
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
  }
  async function reservar() { fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush() }
  const enviado = (n: number) => JSON.parse(JSON.stringify(vi.mocked(api.createReservation).mock.calls[n][1]))

  it('el resumen enseña lo que dijo el SERVIDOR y la reserva manda ese mismo «A pagar hoy»', async () => {
    vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(0, 500))
    await openAppointmentForm()
    expect((api as any).cotizarCita).toHaveBeenCalledWith('studio-a', { productIds: ['service-a'], partySize: 1 })
    expect(fila('A pagar hoy')).toMatch(/\$0/)
    expect(fila('A pagar en la cita')).toMatch(/500/)
    await llenar(); await reservar()
    expect(enviado(0).aPagarHoyEsperado).toBe(0)
    expect(enviado(0).aPagarEnLaCitaEsperado).toBe(500)
  })

  // hz:dfe25992:D3 (founder, 24-dic): el título sale del mismo «A pagar hoy» del resumen, también al elegir un crédito de su paquete.
  const titulo = () => document.querySelector('.avq-appts-main h1')!.textContent!.trim()
  it('el título: si hoy no se paga nada, «Confirma tu cita»; y mientras llega la cotización, en blanco', async () => {
    let llega!: (c: unknown) => void
    vi.mocked((api as any).cotizarCita).mockReturnValue(new Promise(r => { llega = r }))
    await openAppointmentForm()
    expect(titulo()).toBe('')
    llega(cobro(0, 500)); await flush()
    expect(titulo()).toBe('Confirma tu cita')
  })

  it('el título con depósito: «Proceso de pago»; al elegir un crédito de su paquete, «Confirma tu cita»', async () => {
    vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(200, 300))
    anaConCreditos([{ id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE', itemBalances: [
      { id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 },
    ] }])
    await openAppointmentForm()
    expect(titulo()).toBe('Proceso de pago')
    fireEvent.click(screen.getByRole('button', { name: /Pagar con créditos/ })); await flush()
    expect(titulo()).toBe('Confirma tu cita')
    fireEvent.click(screen.getByRole('button', { name: /Pagar ahora/ })); await flush()
    expect(titulo()).toBe('Proceso de pago')
    state.clearCustomerSession('studio-a')
  })

  it('409 «el importe cambió»: se queda en el formulario con el horario apartado, vuelve a cotizar lo elegido AHORA y manda el nuevo', async () => {
    vi.mocked((api as any).cotizarCita).mockResolvedValueOnce(cobro(0, 500)).mockResolvedValue(cobro(500, 0))
    vi.mocked(api.createReservation).mockRejectedValueOnce({
      status: 409,
      // `details.cobro` viejo a propósito: la página no se lo cree (pudo ser de otra selección, Codex r3 #2); vuelve a cotizar.
      data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'Lo que pagas hoy cambió: ahora son $500.00.', details: { cobro: cobro(1, 1) } },
    })
    await openAppointmentForm()
    await llenar(); await reservar()
    expect(screen.getByRole('alert').textContent).toContain('Cambió lo que se paga por esta cita. Revisa el resumen y vuelve a tocar «Reserva cita».')
    expect((api as any).cotizarCita).toHaveBeenCalledTimes(2)
    expect(state.toastMessage.value).toBeNull()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(state.selectedSlot.value).not.toBeNull()
    expect(fila('A pagar hoy')).toMatch(/500/)
    await reservar()
    expect(enviado(1).aPagarHoyEsperado).toBe(500)
    expect(enviado(1).aPagarEnLaCitaEsperado).toBe(0)
  })

  it('503 «mucho movimiento» (D2 r6): se queda en el formulario con el horario apartado, sin «horario ocupado» y en el idioma de la página', async () => {
    vi.mocked(api.createReservation).mockRejectedValueOnce({
      status: 503,
      data: { code: 'APPOINTMENT_BUSY_RETRY', message: 'texto del servidor que no se enseña' },
    })
    await openAppointmentForm()
    await llenar(); await reservar()
    expect(screen.getByRole('alert').textContent).toContain('Había mucho movimiento y tu cita no se guardó. Vuelve a tocar «Reserva cita».')
    expect(state.toastMessage.value).toBeNull()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(state.selectedSlot.value).not.toBeNull()
    expect(screen.getByLabelText(/Nombre/)).toBeTruthy()
  })

  // r4 #2: tras «Cambió lo que se paga», si la nueva cotización falla (sin red), el siguiente toque NO reserva sin haber enseñado
  // el importe nuevo: vuelve a cotizar. En cuanto llega, se reserva con ese importe.
  it('r4 #2: 409 y la nueva cotización falla → el siguiente toque vuelve a cotizar en vez de reservar a ciegas', async () => {
    vi.mocked((api as any).cotizarCita)
      .mockResolvedValueOnce(cobro(0, 500))
      .mockRejectedValueOnce(new Error('sin red'))
      .mockResolvedValue(cobro(500, 0))
    vi.mocked(api.createReservation).mockRejectedValueOnce({
      status: 409, data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'x' },
    })
    await openAppointmentForm()
    await llenar(); await reservar()
    expect((api as any).cotizarCita).toHaveBeenCalledTimes(2) // la nueva falló: el resumen dice «—»
    await reservar()
    expect(api.createReservation).toHaveBeenCalledTimes(1) // no se mandó sin enseñar el importe
    expect((api as any).cotizarCita).toHaveBeenCalledTimes(3)
    expect(fila('A pagar hoy')).toMatch(/500/)
    await reservar()
    expect(enviado(1).aPagarHoyEsperado).toBe(500)
  })

  it('regresión: sin 409 previo y sin cotización (sin red), «Reserva cita» reserva igual', async () => {
    await openAppointmentForm()
    await llenar(); await reservar()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    expect(enviado(0).aPagarHoyEsperado).toBe(0) // hz:0e9fdf20:D4: el «—» que vio; con algo que pagar hoy, el SERVIDOR contesta 409
    expect(enviado(0)).not.toHaveProperty('aPagarEnLaCitaEsperado')
    // Compatibilidad r1 #1: aun sin cotización, la página nueva dice que cobra por servicio; el SERVIDOR no la confunde con la
    // página publicada (que no manda importes) y no le aplica la regla vieja del primer servicio.
    expect(enviado(0).cobroPorServicio).toBe(true)
  })

  // hz:8c06746c:D2 (codex r9 #2): a la cita le llega el saldo en cuanto se sabe, como antes: se le ofrece antes de que mande la reserva.
  it('volvió de pagar y está por reservar una cita que acepta paquete o tarjeta: en cuanto llega su paquete se le pregunta con qué pagar', async () => {
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({
      ...venue, slug, name: 'Studio A', canCharge: true, products: [{ ...venue.products[0], upfrontPolicy: 'required' }],
    }) as any)
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    } as any)
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    let general = 0
    const nuevo = { customer: null, purchases: [{ id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 }] }] }
    vi.mocked(api.getCustomerCredits).mockImplementation((async (_: string, o: any) => (o.productIds || ++general < 3 ? { customer: null, purchases: [] } : nuevo)) as any)
    try {
      state.paquetePagadoEn.value = { venue: 'studio-a', cliente: 'c1' }
      await openAppointmentForm({ ...props(), flowType: 'appointments' })
      expect(screen.queryByText('Pagar con créditos')).toBeNull()
      await advance(3000); await flush()
      expect(screen.getByText('Pagar con créditos')).toBeTruthy()
    } finally { state.paquetePagadoEn.value = null; state.clearCustomerSession('studio-a') }
  })

  // hz:cf6cbc51:D2 r7 #3: pagando con el selector de créditos, el botón que se vuelve a tocar es «Usar crédito», no «Reserva cita».
  it('D2 r7 #3: «mucho movimiento» pagando con créditos → el aviso nombra «Usar crédito»', async () => {
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({
      ...venue, slug, name: 'Studio A', products: [{ ...venue.products[0], requireCreditForBooking: true }],
    }))
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    } as any)
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: { id: 'c1' }, purchases: [{
      id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 }],
    }] } as any)
    vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 503, data: { code: 'APPOINTMENT_BUSY_RETRY', message: 'x' } })
    try {
      await openAppointmentForm()
      await reservar() // con sesión, el formulario ya trae su nombre y teléfono
      fireEvent.click(screen.getByText('Usar crédito').closest('button')!); await flush()
      expect(screen.getByRole('alert').textContent).toContain('Vuelve a tocar «Usar crédito».')
    } finally { state.clearCustomerSession('studio-a') }
  })

  it('hz:99e19f75:D2 — una cita gratis se reserva sin ofrecerle gastar una sesión de su paquete', async () => {
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({
      ...venue, slug, name: 'Studio A', products: [{ ...venue.products[0], type: 'APPOINTMENTS_SERVICE', price: 0 }],
    }) as any)
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    } as any)
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: { id: 'c1' }, purchases: [{
      id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 }],
    }] } as any)
    try {
      await openAppointmentForm()
      await reservar()
      expect(screen.queryByText('Usar crédito')).toBeNull()
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(enviado(0))).not.toContain('b-5')
    } finally { state.clearCustomerSession('studio-a') }
  })

  it('hz:05efe1a4:D3: una cita que sólo se paga con créditos lo dice como cita, no «Esta clase»', async () => {
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({
      ...venue, slug, name: 'Studio A', products: [{ ...venue.products[0], type: 'APPOINTMENTS_SERVICE', requireCreditForBooking: true }],
    }) as any)
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
      contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
    } as any)
    state.bindCustomerSessionToVenue('studio-a')
    state.entroAqui('studio-a', leerSesion('studio-a')!)
    vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: { id: 'c1' }, purchases: [] } as any)
    try {
      await openAppointmentForm()
      await reservar()
      expect(screen.getByText('Esta cita se paga con créditos. Compra un paquete para reservar.')).toBeTruthy()
    } finally { state.clearCustomerSession('studio-a') }
  })

  // hz:dfe25992:D9: un servicio «Requiere crédito para reservar» nunca se cobra: el último paso no dice que se deba dinero.
  describe('una cita que sólo se paga con paquete', () => {
    const NOTA = 'Esta cita se paga con créditos de un paquete.'
    const conServicios = (...extras: Record<string, unknown>[]) => {
      const products = extras.map((extra, i) => ({ ...venue.products[0], ...(i ? { id: 'service-b', name: 'Otro servicio' } : {}), ...extra }))
      vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...venue, slug, name: 'Studio A', products }) as any)
      return products
    }
    const botonReservar = (nombre = 'Reserva cita') => screen.getByRole('button', { name: nombre }) as HTMLButtonElement
    afterEach(() => state.clearCustomerSession('studio-a'))

    it.each([
      ['pago obligatorio', cobro(500, 0)],
      ['pago en la sucursal', cobro(0, 500)],
    ])('%s: «Confirma tu cita», las dos filas en cero y por qué', async (_caso, cotizado) => {
      vi.mocked((api as any).cotizarCita).mockResolvedValue(cotizado)
      conServicios({ requireCreditForBooking: true })
      await openAppointmentForm()
      expect(titulo()).toBe('Confirma tu cita')
      expect(fila('A pagar hoy')).toBe('A pagar hoy$0')
      expect(fila('A pagar en la cita')).toBe('A pagar en la cita$0')
      expect(screen.getByText(NOTA)).toBeTruthy()
    })

    it('el Total sigue siendo el que cotizó el SERVIDOR: trae las personas y los extras', async () => {
      vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(1000, 0))
      conServicios({ requireCreditForBooking: true })
      await openAppointmentForm()
      expect(fila('Total')).toMatch(/1,000/)
      expect(fila('A pagar hoy')).toBe('A pagar hoy$0')
    })

    it('en inglés', async () => {
      vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(500, 0))
      conServicios({ requireCreditForBooking: true })
      render(<BookingFlow props={props('studio-a', 'en')} />); await flush()
      fireEvent.click(screen.getByRole('button', { name: /October 8.* 2026/ })); await flush()
      fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
      expect(titulo()).toBe('Confirm your appointment')
      expect(fila('Due today')).toBe('Due today$0')
      expect(screen.getByText('This appointment is paid with credits from a pack.')).toBeTruthy()
    })

    it('mientras la cotización no llega: título e importes ya puestos y «Reserva cita» no la espera', async () => {
      vi.mocked((api as any).cotizarCita).mockReturnValue(new Promise(() => {}))
      conServicios({ requireCreditForBooking: true })
      await openAppointmentForm()
      expect(titulo()).toBe('Confirma tu cita')
      expect(fila('A pagar hoy')).toBe('A pagar hoy$0')
      expect(botonReservar().disabled).toBe(false)
    })

    it('con precio variable: ni «el precio se determinará en la cita» ni «+$0»', async () => {
      vi.mocked((api as any).cotizarCita).mockResolvedValue({ ...cobro(0, 0), precioVariable: true })
      conServicios({ requireCreditForBooking: true, price: null })
      await openAppointmentForm()
      expect(screen.getByText(NOTA)).toBeTruthy()
      expect(document.body.textContent).not.toContain('se determinará')
      expect(document.body.textContent).not.toContain('+$')
    })

    // Auditoría r1 #1 y #2: el paquete paga el servicio, no los complementos: al llegar, la cuenta los trae (× personas).
    describe('con un complemento de $150', () => {
      const EN_LA_CITA = 'Los complementos se pagan en la cita.'
      const conComplemento = { modifierGroups: [{ id: 'g', name: 'Agrega', description: null, required: false, allowMultiple: true, minSelections: 0,
        maxSelections: null, displayOrder: 0, modifiers: [{ id: 'masaje', name: 'Masaje', price: 150, active: true }] }] }
      const elegirlo = () => act(async () => { state.selectedModifiers.value = [{ productId: 'service-a', modifierId: 'masaje', quantity: 1 }]; await Promise.resolve() })
      // Con un solo servicio, sus complementos se eligen en su ficha, antes del día (hz:dfe25992:D13).
      async function abrirConMasaje() {
        render(<BookingFlow props={props()} />); await flush()
        fireEvent.click(screen.getByRole('button', { name: /Servicio propio/ })); await flush()
        fireEvent.click(screen.getByLabelText(/Masaje/)); await flush()
        for (const name of ['Añadir', 'Siguiente', '8 de octubre de 2026', /10:00/]) { fireEvent.click(screen.getByRole('button', { name })); await flush() }
      }
      function entrarConPaquete(paga = ['service-a']) {
        guardarSesion('studio-a', {
          token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '5512345678' },
          contactos: [{ tipo: 'PHONE', valor: '+525512345678', metodo: 'WHATSAPP', probadoEn: 1 }], guardadaEn: Date.now(),
        } as any)
        state.bindCustomerSessionToVenue('studio-a')
        state.entroAqui('studio-a', leerSesion('studio-a')!)
        vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {}))
        vi.mocked(api.getCustomerCredits).mockResolvedValue({ customer: { id: 'c1' }, purchases: [{
          id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
          itemBalances: paga.map(id => ({ id: `b-${id}`, productId: id, product: { id, name: 'Servicio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 4 })),
        }] } as any)
      }
      const reservada = (extra: Record<string, unknown>) => vi.mocked(api.createReservation).mockResolvedValue({
        confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: detail.startsAt, endsAt: detail.endsAt, status: 'CONFIRMED',
        depositRequired: false, depositAmount: null, checkoutUrl: null, owesAtVenue: false, ...extra } as any)

      it('exige paquete: hoy $0, en la cita los $150, y lo dice', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(650, 0))
        conServicios({ requireCreditForBooking: true, ...conComplemento })
        await abrirConMasaje(); await flush()
        expect(fila('Total')).toMatch(/650/)
        expect(fila('A pagar hoy')).toBe('A pagar hoy$0')
        expect(fila('A pagar en la cita')).toBe('A pagar en la cita$150')
        expect(screen.getByText(`${NOTA} ${EN_LA_CITA}`)).toBeTruthy()
        expect(titulo()).toBe('Confirma tu cita')
      })

      it('con 2 personas son dos complementos', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(1300, 0))
        conServicios({ requireCreditForBooking: true, ...conComplemento })
        await abrirConMasaje()
        fireEvent.input(screen.getByLabelText(/Número de personas/), { target: { value: '2' } }); await flush()
        expect(fila('A pagar en la cita')).toBe('A pagar en la cita$300')
      })

      it('un servicio normal al elegir «Pagar con créditos»: igual, y el Total no cambia por elegirlos', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(0, 1300))
        conServicios({ ...conComplemento }); entrarConPaquete()
        await abrirConMasaje()
        fireEvent.input(screen.getByLabelText(/Número de personas/), { target: { value: '2' } }); await flush()
        expect(fila('Total')).toMatch(/1,300/)
        fireEvent.click(screen.getByText('Pagar con créditos').closest('button')!); await flush()
        expect(fila('Total')).toMatch(/1,300/)
        expect(fila('A pagar hoy')).toBe('A pagar hoy$0')
        expect(fila('A pagar en la cita')).toBe('A pagar en la cita$300')
        expect(screen.getByText(EN_LA_CITA)).toBeTruthy()
      })

      it('la confirmación lo repite: «$150 a pagar en la cita»', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(650, 0))
        conServicios({ requireCreditForBooking: true, ...conComplemento }); entrarConPaquete()
        reservada({ creditRedeemed: true, creditsUsed: 1 })
        await abrirConMasaje(); await reservar()
        fireEvent.click(screen.getByText('Usar crédito').closest('button')!); await flush()
        expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
        expect(screen.getByText('$150 a pagar en la cita')).toBeTruthy()
        expect(screen.getByText('Pagarás $150 en la cita.')).toBeTruthy()
      })

      it('sin complementos, la confirmación de una cita pagada con crédito no dice que deba nada', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(500, 0))
        conServicios({ requireCreditForBooking: true }); entrarConPaquete()
        reservada({ creditRedeemed: true, creditsUsed: 1 })
        await openAppointmentForm(); await reservar()
        fireEvent.click(screen.getByText('Usar crédito').closest('button')!); await flush()
        expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
        expect(document.body.textContent).not.toContain('pagar en la cita')
      })

      // Auditoría r2 #1: de dos servicios, lo que queda por pagar depende de cuántos pagó el paquete (un crédito por servicio y persona).
      describe('dos servicios', () => {
        async function reservarDos() {
          vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(0, 1150))
          render(<BookingFlow props={props()} />); await flush()
          for (const nombre of [/Servicio propio/, /Otro servicio/]) {
            fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
            fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
          }
          await elegirlo()
          fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })); await flush()
          fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
          fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
        }

        it('los créditos pagan los dos: la confirmación dice los $150 del complemento', async () => {
          conServicios({ ...conComplemento }, {}); entrarConPaquete(['service-a', 'service-b'])
          reservada({ creditRedeemed: true, creditsUsed: 2 })
          await reservarDos()
          fireEvent.click(screen.getByText('Pagar con créditos').closest('button')!); await flush()
          expect(fila('A pagar en la cita')).toBe('A pagar en la cita$150')
          await reservar()
          expect(screen.getByText('Pagarás $150 en la cita.')).toBeTruthy()
        })

        // Auditoría r3: de esos dos sólo uno cuesta, y ya lo pagó. Si no cuadra un crédito por servicio, la página no puede saber si se debe algo.
        it('uno pagado con crédito y otro gratis: no dice que falta pagar', async () => {
          conServicios({}, { price: 0 }); entrarConPaquete(['service-a'])
          reservada({ creditRedeemed: true, creditsUsed: 1 })
          await reservarDos(); await reservar()
          fireEvent.click(screen.getByText(/^Usar 1 crédito/).closest('button')!); await flush()
          expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
          expect(document.body.textContent).not.toMatch(/agarás/)
        })
      })

      // Auditoría r1 #4 y #5: lo que eligió pagar con dinero en un servicio normal no sigue al que sólo se paga con paquete.
      it('eligió «Pagar al llegar» en uno normal y cambió al que exige paquete: le ofrece su crédito, no reserva sin él', async () => {
        vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(0, 500))
        const [, exige] = conServicios({}, { requireCreditForBooking: true }); entrarConPaquete(['service-a', 'service-b'])
        render(<BookingFlow props={props()} />); await flush()
        fireEvent.click(screen.getByRole('button', { name: /Servicio propio/ })); await flush()
        fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
        fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })); await flush()
        fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
        fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
        fireEvent.click(screen.getByText('Pagar al llegar').closest('button')!); await flush()
        await act(async () => { state.selectedProducts.value = [exige as any]; state.selectedProduct.value = exige as any; await Promise.resolve() }); await flush()
        await reservar()
        expect(api.createReservation).not.toHaveBeenCalled()
        expect(screen.getByText('Usar crédito')).toBeTruthy()
      })
    })

    // 🔴 De dos o más servicios es otra tarjeta (hz:58b8415a:D1): ahí el SERVIDOR sí puede cobrar dinero y el cero mentiría.
    it('dos servicios y uno exige paquete: se queda con lo que cotizó el SERVIDOR', async () => {
      vi.mocked((api as any).cotizarCita).mockResolvedValue(cobro(600, 400))
      conServicios({ requireCreditForBooking: true }, {})
      render(<BookingFlow props={props()} />); await flush()
      for (const nombre of [/Servicio propio/, /Otro servicio/]) {
        fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
        fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
      }
      fireEvent.click(screen.getByRole('button', { name: 'Siguiente' })); await flush()
      fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
      fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
      expect(titulo()).toBe('Proceso de pago')
      expect(fila('A pagar hoy')).toMatch(/600/)
      expect(fila('A pagar en la cita')).toMatch(/400/)
      expect(screen.queryByText(NOTA)).toBeNull()
    })
  })

  describe('hz:0e9fdf20:D4 · qué puede perder, junto a «Reserva cita»', () => {
    const CON_D4 = { cancellationPolicy: {
      allowCustomerCancel: true, minHoursBeforeStart: 2, creditRefundMode: 'TIME_BASED', creditFreeRefundHoursBefore: 24, creditLateRefundPercent: 0,
      forfeitDeposit: true,
    } } satisfies Partial<PublicVenueInfo>
    const pierde = (monto: string) => `Si cancelas con menos de 2 h o no asistes, el negocio puede quedarse con los ${monto}.`
    const negocio = (extra: Partial<PublicVenueInfo>) =>
      vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...venue, slug, name: 'Studio A', ...extra }))
    const costado = () => document.querySelector('.avq-appts-sidebar')!.textContent!

    it('la cita cobra $300 hoy: la frase con $300, justo arriba del botón', async () => {
      negocio(CON_D4)
      vi.mocked(api.cotizarCita).mockResolvedValue(cobro(300, 200))
      await openAppointmentForm()
      expect(screen.getByText(pierde('$300'))).toBeTruthy()
      expect(costado()).toMatch(/quedarse con los \$300\.\s*Reserva cita$/)
    })

    it('también con la nota de precio variable, sin quitarla', async () => {
      negocio({ ...CON_D4, products: [{ ...venue.products[0], price: null }] })
      vi.mocked(api.cotizarCita).mockResolvedValue({ ...cobro(300, 0), precioVariable: true })
      await openAppointmentForm()
      expect(costado()).toContain(`no se incluye en el total. ${pierde('$300')}`)
    })

    it('elige pagar con sus créditos: no', async () => {
      negocio(CON_D4)
      vi.mocked(api.cotizarCita).mockResolvedValue(cobro(300, 200))
      anaConCreditos([{ id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE', itemBalances: [
        { id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 },
      ] }])
      await openAppointmentForm()
      expect(costado()).toContain(pierde('$300'))
      fireEvent.click(screen.getByRole('button', { name: /Pagar con créditos/ })); await flush()
      expect(document.body.textContent).not.toContain('puede quedarse')
      state.clearCustomerSession('studio-a')
    })

    it.each([
      ['hoy no paga nada', CON_D4, cobro(0, 500)],
      ['un SERVIDOR sin D4', { cancellationPolicy: { ...CON_D4.cancellationPolicy, forfeitDeposit: undefined } }, cobro(300, 200)],
      ['un SERVIDOR sin política', {}, cobro(300, 200)],
    ])('%s: no', async (_caso, extra, cotizado) => {
      negocio(extra)
      vi.mocked(api.cotizarCita).mockResolvedValue(cotizado)
      await openAppointmentForm()
      expect(fila('A pagar hoy')).toContain(`$${cotizado.aPagarHoy}`)
      expect(document.body.textContent).not.toContain('puede quedarse')
    })

    // Auditoría de pantallas #1: con la cotización caída, una cita con depósito llegaba a pagar sin leer cuánto ni qué puede perder.
    describe('sin cotización', () => {
      const CAMBIO = { status: 409, data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'x' } }

      it('y sí había depósito: 409, ve el importe y la frase, y el segundo toque reserva', async () => {
        negocio(CON_D4)
        vi.mocked(api.cotizarCita).mockRejectedValueOnce(new Error('sin red')).mockResolvedValue(cobro(300, 200))
        vi.mocked(api.createReservation).mockRejectedValueOnce(CAMBIO)
        await openAppointmentForm()
        await llenar(); await reservar()
        expect(enviado(0).aPagarHoyEsperado).toBe(0) // lo que vio: «—»
        expect(enviado(0)).not.toHaveProperty('aPagarEnLaCitaEsperado')
        expect(screen.getByRole('alert').textContent).toContain('Revisa el resumen y vuelve a tocar «Reserva cita».')
        expect(fila('A pagar hoy')).toContain('$300')
        expect(costado()).toContain(pierde('$300'))
        expect(api.createReservation).toHaveBeenCalledTimes(1)
        await reservar()
        expect(enviado(1)).toMatchObject({ aPagarHoyEsperado: 300, aPagarEnLaCitaEsperado: 200 })
      })

      it('y tras el 409 vuelve a fallar: ningún toque reserva a ciegas y el botón sigue vivo hasta que llega el importe', async () => {
        negocio(CON_D4)
        vi.mocked(api.cotizarCita).mockRejectedValueOnce(new Error('sin red')).mockRejectedValueOnce(new Error('sin red'))
          .mockRejectedValueOnce(new Error('sin red')).mockResolvedValue(cobro(300, 200))
        vi.mocked(api.createReservation).mockRejectedValueOnce(CAMBIO)
        await openAppointmentForm()
        await llenar(); await reservar(); await reservar()
        expect(api.createReservation).toHaveBeenCalledTimes(1)
        expect((screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement).disabled).toBe(false)
        await reservar()
        expect(api.createReservation).toHaveBeenCalledTimes(1)
        expect(costado()).toContain(pierde('$300'))
        await reservar()
        expect(enviado(1).aPagarHoyEsperado).toBe(300)
      })

      it('pagando con sus créditos no manda importes', async () => {
        negocio(CON_D4)
        anaConCreditos([{ id: 'p-5', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE', itemBalances: [
          { id: 'b-5', productId: 'service-a', product: { id: 'service-a', name: 'Servicio propio', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 },
        ] }])
        await openAppointmentForm()
        fireEvent.click(screen.getByRole('button', { name: /Pagar con créditos/ })); await flush()
        await reservar()
        expect(enviado(0).creditItemBalanceId).toBe('b-5')
        expect(enviado(0)).not.toHaveProperty('aPagarHoyEsperado')
        state.clearCustomerSession('studio-a')
      })
    })

    // Un restaurante con depósito fijo y sin servicios: antes no se cotizaba y el cliente llegaba a pagar sin haber visto cuánto.
    describe('una mesa sin servicio', () => {
      const mesa = (extra: Partial<PublicVenueInfo> = {}) => {
        state.selectedProduct.value = null; state.selectedProducts.value = [] // `resetSignals` deja elegido el servicio de siempre
        negocio({ ...CON_D4, type: 'RESTAURANT', canCharge: true, products: [], ...extra })
      }
      // Así la cotiza el SERVIDOR: `total` es sólo el depósito y siempre `precioVariable`.
      const deposito = (aPagarHoy: number, aPagarEnLaCita = 0) => ({ ...cobro(aPagarHoy, aPagarEnLaCita), precioVariable: true })
      const personas = async (n: string) => { fireEvent.input(screen.getByLabelText(/Número de personas/), { target: { value: n } }); await flush() }

      it('pide la cotización sin servicios: «A pagar hoy $200» y la frase, sin nota de precio variable ni «$0» en la cita', async () => {
        mesa(); vi.mocked(api.cotizarCita).mockResolvedValue(deposito(200))
        await openAppointmentForm()
        expect(api.cotizarCita).toHaveBeenCalledTimes(1)
        expect(api.cotizarCita).toHaveBeenCalledWith('studio-a', { productIds: [], partySize: 1 })
        expect(titulo()).toBe('Proceso de pago')
        expect(fila('A pagar hoy')).toContain('$200')
        expect(costado()).toContain(pierde('$200'))
        expect(costado()).not.toMatch(/variable|\$0/)
      })

      it('al cambiar las personas vuelve a cotizar, y manda lo que vio', async () => {
        mesa(); vi.mocked(api.cotizarCita).mockImplementation(async (_slug, d) => deposito(200 * (d.partySize ?? 1)))
        await openAppointmentForm()
        await personas('4')
        expect(api.cotizarCita).toHaveBeenLastCalledWith('studio-a', { productIds: [], partySize: 4 })
        expect(fila('A pagar hoy')).toContain('$800')
        expect(costado()).toContain(pierde('$800'))
        await llenar(); await reservar()
        expect(enviado(0)).toMatchObject({ partySize: 4, aPagarHoyEsperado: 800 })
        expect(enviado(0)).not.toHaveProperty('aPagarEnLaCitaEsperado')
        expect(enviado(0)).not.toHaveProperty('productId')
      })

      it('respuestas en desorden (4 personas y luego 6; contesta primero la de 6): se queda lo de 6', async () => {
        const llega: Record<number, (c: any) => void> = {}
        mesa(); vi.mocked(api.cotizarCita).mockImplementation((_slug, d) => new Promise(r => { llega[d.partySize!] = r }))
        await openAppointmentForm()
        await personas('4'); await personas('6')
        llega[6](deposito(1200)); await flush()
        llega[4](deposito(800)); await flush()
        expect(fila('A pagar hoy')).toContain('$1,200')
        await llenar(); await reservar()
        expect(enviado(0)).toMatchObject({ partySize: 6, aPagarHoyEsperado: 1200 })
      })

      it('sólo pide depósito desde 8 personas: al bajar a 2 vuelve la pantalla de siempre, con su título', async () => {
        mesa(); vi.mocked(api.cotizarCita).mockImplementation(async (_slug, d) => deposito((d.partySize ?? 1) >= 8 ? 200 : 0))
        await openAppointmentForm()
        await personas('8')
        expect(titulo()).toBe('Proceso de pago')
        await personas('2')
        expect(titulo()).toBe('Confirma tu cita')
        expect(fila('A pagar hoy')).toBe('A pagar hoy—')
      })

      // Casi ninguna mesa pide depósito: esperar la cotización frenaba a todas (hasta 10 s con el SERVIDOR colgado).
      it('con la cotización pendiente no espera ni parpadea, tampoco al cambiar las personas', async () => {
        mesa(); vi.mocked(api.cotizarCita).mockReturnValue(new Promise(() => {}))
        const boton = () => screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement
        await openAppointmentForm()
        expect([titulo(), boton().disabled]).toEqual(['Confirma tu cita', false])
        await personas('4')
        expect([titulo(), boton().disabled]).toEqual(['Confirma tu cita', false])
        await llenar(); await reservar()
        expect(enviado(0)).toMatchObject({ partySize: 4, aPagarHoyEsperado: 0 }) // lo que vio: «—»
      })

      it('toca antes de que llegue la cotización y sí había depósito: 409, ve el importe y el segundo toque reserva', async () => {
        let llega!: (c: any) => void
        mesa(); vi.mocked(api.cotizarCita).mockReturnValueOnce(new Promise(() => {})).mockReturnValue(new Promise(r => { llega = r }))
        vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 409, data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'x' } })
        await openAppointmentForm()
        await llenar(); await reservar()
        expect(enviado(0).aPagarHoyEsperado).toBe(0)
        expect(screen.getByRole('alert').textContent).toContain('Revisa el resumen y vuelve a tocar «Reserva cita».')
        // Aquí sí espera: tiene un importe que ver, y cada toque impaciente volvería a pedir la cotización desde cero.
        expect((screen.getByRole('button', { name: 'Reserva cita' }) as HTMLButtonElement).disabled).toBe(true)
        llega(deposito(200)); await flush()
        expect(fila('A pagar hoy')).toContain('$200')
        expect(costado()).toContain(pierde('$200'))
        await reservar()
        expect(enviado(1).aPagarHoyEsperado).toBe(200)
        expect(api.cotizarCita).toHaveBeenCalledTimes(2)
      })

      it('409 «lo que pagas hoy cambió»: como en una cita, conserva la mesa, vuelve a cotizar y manda el nuevo', async () => {
        mesa(); vi.mocked(api.cotizarCita).mockResolvedValueOnce(deposito(200)).mockResolvedValue(deposito(300))
        vi.mocked(api.createReservation).mockRejectedValueOnce({
          status: 409, data: { code: 'APPOINTMENT_AMOUNT_CHANGED', message: 'Lo que pagas hoy cambió: ahora son $300.00.' },
        })
        await openAppointmentForm()
        await llenar(); await reservar()
        expect(enviado(0).aPagarHoyEsperado).toBe(200)
        expect(screen.getByRole('alert').textContent).toContain('Revisa el resumen y vuelve a tocar «Reserva cita».')
        expect(state.selectedSlot.value).not.toBeNull()
        expect(api.cancelHold).not.toHaveBeenCalled()
        expect(fila('A pagar hoy')).toContain('$300')
        expect(costado()).toContain(pierde('$300'))
        await reservar()
        expect(enviado(1).aPagarHoyEsperado).toBe(300)
      })

      it.each([
        ['un SERVIDOR sin D4 (400)', () => Promise.reject({ status: 400, data: { message: 'Elige al menos un servicio' } })],
        ['sin depósito', async () => ({ ...deposito(0), forma: 'SIN_COBRO' as const })],
        ['el negocio no cobra en línea', async () => deposito(0, 200)],
      ])('%s: la pantalla de siempre, y reserva diciendo que vio «—»', async (_caso, cotiza) => {
        mesa(); vi.mocked(api.cotizarCita).mockImplementation(cotiza)
        await openAppointmentForm()
        expect(titulo()).toBe('Confirma tu cita')
        expect(costado()).toMatch(/Subtotal\$0Total\$0A pagar hoy—A pagar en la cita—Reserva cita$/)
        await llenar(); await reservar()
        // Sin «en la cita»: si cambia lo que se paga en el local, el aviso mandaría a revisar un resumen que no lo enseña.
        expect(enviado(0).aPagarHoyEsperado).toBe(0)
        expect(enviado(0)).not.toHaveProperty('aPagarEnLaCitaEsperado')
      })

      it('con servicios que elegir no es una mesa: no se cotiza hasta que elige uno', async () => {
        mesa({ products: [venue.products[0], { ...venue.products[0], id: 'service-b', name: 'Otro servicio' }] })
        render(<BookingFlow props={props()} />); await flush()
        expect(screen.getByRole('button', { name: /Otro servicio/ })).toBeTruthy()
        expect(api.cotizarCita).not.toHaveBeenCalled()
      })
    })
  })

  it('un 409 sin código (horario ocupado de verdad) sigue como antes', async () => {
    vi.mocked(api.createReservation).mockRejectedValueOnce({ status: 409, data: { message: 'Este horario ya no está disponible.' } })
    await openAppointmentForm()
    await llenar(); await reservar()
    expect(state.selectedSlot.value).toBeNull()
  })
})

// hz:dfe25992:D12: palomeaba «Masaje» en un servicio, regresaba sin agregarlo y ya no podía reservar otro: el complemento viajaba suelto
// y el SERVIDOR lo rechazaba («Modificador … no válido para el servicio seleccionado»). Sólo «Añadir» y «Actualizar» lo guardan.
describe('hz:dfe25992:D12 · lo palomeado en un servicio sólo cuenta si se confirma', () => {
  const grupo = (id: string, extra: Record<string, unknown> = {}) => ({ id: `g-${id}`, name: `Grupo ${id}`, description: null, required: false,
    allowMultiple: true, minSelections: 0, maxSelections: null, displayOrder: 0, modifiers: [
      { id: `${id}-masaje`, name: `Masaje ${id}`, price: 150, durationMin: null, active: true },
      { id: `${id}-aceite`, name: `Aceite ${id}`, price: 50, durationMin: null, active: true },
    ], ...extra })
  const MASAJE_A = { productId: 'service-a', modifierId: 'a-masaje', quantity: 1 }
  const ACEITE_A = { productId: 'service-a', modifierId: 'a-aceite', quantity: 1 }
  const ACEITE_B = { productId: 'service-b', modifierId: 'b-aceite', quantity: 1 }
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const tocar = async (name: string | RegExp) => { fireEvent.click(boton(name)); await flush() }
  const palomear = async (name: string) => { fireEvent.click(screen.getByLabelText(new RegExp(name))); await flush() }
  const palomeado = (name: string) => (screen.getByLabelText(new RegExp(name)) as HTMLInputElement).checked
  /** «Atrás» o «adelante» del navegador: la dirección cambia y la página se acomoda a ella. */
  const irA = async (ruta: string) => { window.history.replaceState({}, '', ruta); await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')) }); await flush() }
  async function abrir(grupoA: Record<string, unknown> = {}) {
    const products = [
      { ...venue.products[0], modifierGroups: [grupo('a', grupoA)] },
      { ...venue.products[0], id: 'service-b', name: 'Otro servicio', modifierGroups: [grupo('b')] },
    ]
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...venue, slug, name: 'Studio A', products }) as any)
    render(<BookingFlow props={props()} />); await flush()
  }
  async function reservar(alElegirDia = async () => {}) {
    await tocar('Siguiente'); await alElegirDia(); await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    await tocar('Reserva cita')
    return vi.mocked(api.createReservation).mock.calls[0][1]
  }

  it.each([
    ['«Todos los servicios»', () => tocar('Todos los servicios')],
    ['«atrás» del navegador', () => irA('/studio-a/appointments')],
  ])('lo palomea y regresa con %s sin agregarlo: el otro servicio se cotiza, se aparta y se reserva sin ese complemento', async (_caso, regresar) => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a')
    await regresar()
    await tocar(/Otro servicio/); await tocar('Añadir')
    const reserva = await reservar()
    expect(reserva.productId).toBe('service-b')
    expect(reserva.modifierSelections).toBeUndefined()
    expect(vi.mocked(api.createHold).mock.calls[0][1]).not.toHaveProperty('modifierSelections')
    expect(vi.mocked(api.cotizarCita)).toHaveBeenLastCalledWith('studio-a', { productIds: ['service-b'], partySize: 1 })
  })

  it('«Añadir» sí lo guarda, y viaja con su servicio', async () => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    await tocar(/Otro servicio/); await palomear('Aceite b'); await tocar('Añadir')
    expect((await reservar()).modifierSelections).toEqual([MASAJE_A, ACEITE_B])
  })

  it('volver a abrir un servicio ya agregado, cambiarlo y regresar sin «Actualizar»: se queda como estaba', async () => {
    await abrir({ required: true, allowMultiple: false, minSelections: 1, maxSelections: 1 })
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    await tocar(/Servicio propio/)
    expect(palomeado('Masaje a')).toBe(true)
    await palomear('Aceite a'); await tocar('Todos los servicios')
    await tocar(/Servicio propio/)
    expect(palomeado('Masaje a')).toBe(true)
    await tocar('Todos los servicios')
    expect((await reservar()).modifierSelections).toEqual([MASAJE_A])
  })

  it('«Actualizar» guarda el cambio de ese servicio y no toca los complementos del otro', async () => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    await tocar(/Otro servicio/); await palomear('Aceite b'); await tocar('Añadir')
    await tocar(/Servicio propio/); await palomear('Masaje a'); await palomear('Aceite a'); await tocar('Actualizar')
    const { modifierSelections } = await reservar()
    expect(modifierSelections).toHaveLength(2)
    expect(modifierSelections).toEqual(expect.arrayContaining([ACEITE_A, ACEITE_B]))
  })

  it('«adelante» del navegador pasa de un servicio a otro sin salir del detalle: lo palomeado en el primero no se guarda', async () => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a')
    await irA('/studio-a/appointments/services/service-b')
    await palomear('Aceite b'); await tocar('Añadir')
    expect((await reservar()).modifierSelections).toEqual([ACEITE_B])
  })

  // codex-r1 #2: con el «atrás» del teléfono a media cita no se ve nada, pero la ficha queda abierta detrás. Al empezar otra cita salía
  // con «Actualizar» sin nada agregado, y su complemento se sumaba al siguiente servicio.
  it.each([
    ['«Reservar de nuevo»', () => tocar('Reservar de nuevo')],
    ['«Reprogramar» y «Hacer una Nueva Reservación»', async () => { await tocar('Reprogramar'); await tocar('Hacer una Nueva Reservación') }],
  ])('otra cita con %s empieza en la lista de servicios, aunque la ficha se haya quedado abierta', async (_caso, otraCita) => {
    await abrir()
    vi.mocked(api.createReservation).mockResolvedValue({ confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: detail.startsAt,
      endsAt: detail.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null, checkoutUrl: null } as any)
    await tocar(/Servicio propio/); await tocar('Añadir')
    await reservar(() => irA('/studio-a/appointments/services/service-a'))
    await advance(500) // el guardia de doble toque
    await otraCita()
    expect(screen.queryByRole('button', { name: 'Actualizar' })).toBeNull()
    expect(boton(/Otro servicio/)).toBeTruthy()
  })

  it('«Actualizar» sin cambiar nada conserva el día ya elegido', async () => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    await tocar('Siguiente'); await tocar('8 de octubre de 2026')
    await tocar(/^Editar/); await tocar('Actualizar')
    expect(state.selectedDate.value).toBe('2026-10-08')
  })

  // hz:dfe25992:D17: «Siguiente» le volvía a preguntar con quién y qué día, aunque no hubiera cambiado nada.
  it('regresa a sus servicios y no cambia nada: «Siguiente» conserva la persona y el día, y vuelve a pedir las horas', async () => {
    await abrir()
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...state.venueInfo.value, staffSelection: { enabled: true, staffByProductId: {
      'service-a': [{ id: 'st1', name: 'Lupita R.', photoUrl: null }], 'service-b': [{ id: 'st1', name: 'Lupita R.', photoUrl: null }] } } } as any)
    cleanup(); render(<BookingFlow props={props()} />); await flush()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir'); await tocar('Siguiente')
    await tocar(/Lupita R\./); await tocar('Siguiente'); await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    await tocar('Atrás'); await tocar(/^Editar/); await tocar('Actualizar')
    vi.mocked(api.getAvailability).mockClear()
    await tocar('Siguiente'); await tocar('Siguiente')
    expect(state.selectedStaffId.value).toBe('st1')
    expect(state.selectedDate.value).toBe('2026-10-08')
    expect(state.selectedSlot.value).toBeNull()
    expect(api.getAvailability).toHaveBeenLastCalledWith('studio-a', expect.objectContaining({ date: '2026-10-08', staffId: 'st1' }))
    expect(boton(/10:00/)).toBeTruthy()
  })

  it('si sí cambia un complemento, «Siguiente» vuelve a preguntar el día', async () => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    await tocar('Siguiente'); await tocar('8 de octubre de 2026')
    await tocar(/^Editar/); await palomear('Aceite a'); await tocar('Actualizar'); await tocar('Siguiente')
    expect(state.selectedDate.value).toBeNull()
  })

  // El negocio quitó el complemento con la página abierta: antes leía el número interno y no podía reservar hasta recargar.
  it.each([
    ['al apartar la hora', () => vi.mocked(api.createHold)],
    ['al reservar', () => vi.mocked(api.createReservation)],
  ])('el SERVIDOR ya no reconoce el complemento %s: lo dice en llano, lo quita y deja reservar sin él', async (caso, quien) => {
    await abrir()
    await tocar(/Servicio propio/); await palomear('Masaje a'); await tocar('Añadir')
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [
      { ...venue.products[0], modifierGroups: [{ ...grupo('a'), modifiers: grupo('a').modifiers.slice(1) }] },
      { ...venue.products[0], id: 'service-b', name: 'Otro servicio' },
    ] } as any)
    quien().mockRejectedValueOnce({ status: 400, data: { message: 'Modificador cmy2t8qx0001 no válido para el servicio seleccionado' } })
    await tocar('Siguiente'); await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    if (caso === 'al reservar') {
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      await tocar('Reserva cita')
    }
    expect(state.toastMessage.value?.text).toBe('Algunos servicios o complementos cambiaron. Revisa tu cita.')
    expect(document.body.textContent).not.toContain('cmy2t8qx0001')
    await tocar(/10:00/)
    if (caso === 'al reservar') expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Prueba')
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    await tocar('Reserva cita')
    const ultima = vi.mocked(api.createReservation).mock.lastCall![1]
    expect(ultima.productId).toBe('service-a')
    expect(ultima.modifierSelections).toBeUndefined()
  })
})

// hz:dfe25992:D11: la cita y la clase son en persona. Se preguntaba «¿En qué zona horaria mostrar los horarios?», en citas no se
// obedecía y el resumen decía la hora del teléfono. Ahora nada se pregunta: siempre la hora del negocio, y se dice si su reloj marca otra.
describe('hz:dfe25992:D11 · siempre la hora del negocio, sin preguntar', () => {
  const AVISO = 'Los horarios son en hora local de Studio A, distinta de la de tu dispositivo.'
  const negocioEn = (timezone: string, extra: Record<string, unknown> = {}) =>
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => ({ ...venue, slug, name: 'Studio A', timezone, ...extra }) as any)
  const costado = () => document.querySelector('aside')!.textContent!
  const tocar = async (name: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name })); await flush() }

  it('cita: la hora que toca es la del resumen, la que se manda y la de la confirmación', async () => {
    negocioEn('America/Cancun')
    vi.mocked(api.createReservation).mockResolvedValue({ confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: detail.startsAt,
      endsAt: detail.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null, checkoutUrl: null } as any)
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    await tocar('8 de octubre de 2026'); await tocar(/11:00/) // 16:00 UTC: 11:00 en Cancún, 10:00 en su teléfono
    expect(costado()).toContain('Jueves, 8 de octubre · 11:00')
    expect(screen.getByText(AVISO)).toBeTruthy()
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    await tocar('Reserva cita')
    expect(vi.mocked(api.createReservation).mock.calls[0][1].startsAt).toBe(detail.startsAt)
    expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
    expect(document.body.textContent).toContain('11:00')
    expect(document.body.textContent).not.toContain('10:00')
  })

  it('en el catálogo de servicios, sin horas a la vista, todavía no se dice', async () => {
    negocioEn('America/Cancun', { products: [venue.products[0], { ...venue.products[0], id: 'service-b', name: 'Otro servicio' }] })
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.queryByText(AVISO)).toBeNull()
  })

  it('otra zona con la misma hora (Monterrey y México): no se dice nada', async () => {
    negocioEn('America/Monterrey')
    await openAppointmentForm()
    expect(costado()).toContain('Jueves, 8 de octubre · 10:00')
    expect(document.body.textContent).not.toContain('tu dispositivo')
  })

  // codex-r1 #1: hoy es 6 de octubre. Denver marca hoy la misma hora que México y desde noviembre una menos; Chicago, al revés.
  it.each([['America/Denver', true], ['America/Chicago', false]])('%s: el aviso es el del día elegido, no el de hoy', async (zona, seDice) => {
    negocioEn(zona)
    render(<BookingFlow props={props()} />); await flush()
    expect(!!screen.queryByText(AVISO)).toBe(!seDice)
    await tocar('Next month'); await tocar('5 de noviembre de 2026')
    expect(!!screen.queryByText(AVISO)).toBe(seDice)
  })

  it('clases: quien antes eligió «Usar mi zona horaria» también ve la hora del estudio, en el horario y al confirmar', async () => {
    localStorage.setItem('avq_tz_preference', 'browser')
    const clase = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const, upfrontPolicy: 'at_venue' as const }
    negocioEn('America/Cancun', { products: [clase] })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', available: true, classSessionId: 's-16',
      productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2, takenSpotIds: [],
    }] } as any)
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(AVISO)).toBeTruthy()
    await tocar(/Lagree.*16:00/); await tocar('Reservar')
    expect(costado()).toContain('16:00')
    expect(document.body.textContent).not.toContain('15:00')
  })

  it('citas: al elegir un día de otro mes el calendario se queda en ese mes, también al regresar con «Atrás» (hz:dfe25992:D21)', async () => {
    render(<BookingFlow props={props()} />); await flush()
    await tocar('Next month'); await tocar('5 de noviembre de 2026')
    const elegido = () => screen.getByRole('button', { name: '5 de noviembre de 2026' }).getAttribute('aria-pressed')
    expect(elegido()).toBe('true')
    await tocar(/10:00/); await tocar('Atrás')
    expect(elegido()).toBe('true')
  })

  it('«hoy» en el calendario es el del negocio', async () => {
    vi.setSystemTime(new Date('2026-10-07T05:30:00Z')) // 00:30 del 7 en Cancún; en su teléfono todavía es el 6
    negocioEn('America/Cancun')
    render(<BookingFlow props={props()} />); await flush()
    expect(screen.getByRole('button', { name: '7 de octubre de 2026' }).style.border).toContain('1.5px')
  })

  it('citas: «Ir a la siguiente disponible» en otro mes también lleva el calendario a ese día (hz:bea1acdf:D3)', async () => {
    vi.mocked(api.getAvailability).mockResolvedValue({ slots: [] } as any)
    render(<BookingFlow props={props()} />); await flush()
    await tocar('31 de octubre de 2026'); await tocar(/siguiente disponible/)
    expect(screen.getByRole('button', { name: '1 de noviembre de 2026' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('citas: sin día elegido abre en el mes de hoy del negocio, y «atrás» nunca pasa de él (hz:bea1acdf:D3)', async () => {
    vi.setSystemTime(new Date('2026-11-01T05:30:00Z')) // 00:30 del 1 de noviembre en Cancún; en su teléfono todavía es octubre
    negocioEn('America/Cancun')
    render(<BookingFlow props={props()} />); await flush()
    const atras = () => screen.getByRole('button', { name: 'Previous month' }) as HTMLButtonElement
    expect(screen.getByText('nov 2026')).toBeTruthy(); expect(atras().disabled).toBe(true)
    await tocar('Next month'); await tocar('1 de diciembre de 2026')
    expect(screen.getByText('dic 2026')).toBeTruthy()
    await tocar('Previous month')
    expect(screen.getByText('nov 2026')).toBeTruthy(); expect(atras().disabled).toBe(true)
  })
})

describe('hz:a71fa74a:D9 · cada paso abre con su inicio a la vista', () => {
  const scroll = vi.fn()
  beforeEach(() => { Element.prototype.scrollIntoView = scroll })
  afterEach(() => { delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView })
  /** Lo que se llevó a la vista desde la última vez: una sola cosa, sin animación, que va antes del contenido del paso. */
  const llevaAlInicioDe = (contenido: Element, cual: string) => {
    expect(scroll, cual).toHaveBeenCalledTimes(1)
    // `nearest`: si el inicio ya se ve, el navegador no mueve nada.
    expect(scroll.mock.calls[0][0], cual).toEqual({ block: 'nearest', behavior: 'instant' })
    expect((scroll.mock.contexts[0] as Element).compareDocumentPosition(contenido) & Node.DOCUMENT_POSITION_FOLLOWING, cual).toBeTruthy()
    scroll.mockClear()
  }

  it('citas: al cargar no se mueve nada, el día y la hora son la misma pantalla, y elegir la hora lleva al inicio de «Tus datos»', async () => {
    render(<BookingFlow props={props()} />); await flush()
    expect(scroll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '8 de octubre de 2026' })); await flush()
    expect(state.step.value).toBe(2) // cambió el paso, no la pantalla: el calendario se queda donde lo tocó
    expect(scroll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    llevaAlInicioDe(screen.getByLabelText(/Teléfono/), 'tus datos')
    fireEvent.click(screen.getByRole('button', { name: 'Atrás' })); await flush()
    llevaAlInicioDe(screen.getByRole('button', { name: '8 de octubre de 2026' }), 'atrás')
  })

  it('pegado en otro sitio: si el paso cambia sin que la clienta haya tocado el widget, la página no brinca', async () => {
    render(<BookingFlow props={props()} />); await flush()
    await act(async () => { state.selectedDate.value = '2026-10-08'; state.step.value = 3 }); await flush()
    expect(screen.getByLabelText(/Teléfono/)).toBeTruthy()
    expect(scroll).not.toHaveBeenCalled()
  })

  it('clases: el detalle y «Confirma tu reserva» también abren en su inicio; sin datos, el foco va al teléfono', async () => {
    const clase = { ...venue.products[0], id: 'class-a', name: 'Lagree', price: 325, duration: 50, type: 'CLASS' as const, upfrontPolicy: 'at_venue' as const }
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [clase] })
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', available: true, classSessionId: 's-15',
      productId: 'class-a', productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2, takenSpotIds: [],
    }] } as any)
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush(); await flush()
    expect(scroll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Lagree.*15:00/ })); await flush()
    llevaAlInicioDe(screen.getByRole('button', { name: 'Reservar' }), 'detalle')
    fireEvent.click(screen.getByRole('button', { name: 'Reservar' })); await flush()
    const telefono = screen.getByLabelText(/Teléfono/)
    llevaAlInicioDe(telefono, 'confirma tu reserva')
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar reserva' })); await flush()
    expect(document.activeElement).toBe(telefono)
    expect(scroll.mock.contexts).toEqual([telefono])
    expect(api.createReservation).not.toHaveBeenCalled()
  })
})

// hz:dfe25992:D13: con un solo servicio no hay lista, y el lápiz del resumen llevaba al paso 0: la página en blanco y sin «Atrás». Tampoco
// había dónde elegir sus complementos; con uno obligatorio el SERVIDOR rechazaba toda reserva.
describe('hz:dfe25992:D13 · un negocio con un solo servicio', () => {
  const grupo = (over: Record<string, unknown> = {}) => ({ id: 'g', name: 'Extras', description: null, required: false, allowMultiple: false,
    minSelections: 0, maxSelections: 1, displayOrder: 0, modifiers: [
      { id: 'masaje', name: 'Masaje', price: 150, durationMin: null, active: true },
      { id: 'aceite', name: 'Aceite', price: 50, durationMin: null, active: true },
    ], ...over })
  const MASAJE = { productId: 'service-a', modifierId: 'masaje', quantity: 1 }
  const con = (...modifierGroups: unknown[]) => ({ ...venue, name: 'Studio A', products: [{ ...venue.products[0], modifierGroups }] }) as any
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const tocar = async (name: string | RegExp) => { fireEvent.click(boton(name)); await flush() }
  const palomear = async (name: string) => { fireEvent.click(screen.getByLabelText(new RegExp(name))); await flush() }
  const abrir = async (info: any) => { vi.mocked(api.getVenueInfo).mockResolvedValue(info); render(<BookingFlow props={props()} />); await flush() }
  async function reservar() {
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    await tocar('Reserva cita')
    return vi.mocked(api.createReservation).mock.lastCall![1]
  }

  it.each([['sin complementos', []], ['con un grupo vacío', [grupo({ modifiers: [] })]]])(
    '%s: entra directo al día y la hora, y sin lápiz (no hay nada que editar)', async (_caso, grupos) => {
      await abrir(con(...grupos))
      expect(boton('8 de octubre de 2026')).toBeTruthy()
      expect(screen.queryByRole('button', { name: /^Editar/ })).toBeNull()
      await tocar('8 de octubre de 2026'); await tocar(/10:00/)
      expect((await reservar()).modifierSelections).toBeUndefined()
    })

  it('con complementos: se eligen en su ficha, viajan en la reserva y el lápiz la vuelve a abrir', async () => {
    await abrir(con(grupo()))
    expect(boton('Siguiente').disabled).toBe(true)
    await tocar(/Servicio propio/); await palomear('Aceite'); await tocar('Añadir'); await tocar('Siguiente')
    await tocar('8 de octubre de 2026'); await tocar(/^Editar/)
    expect((screen.getByLabelText(/Aceite/) as HTMLInputElement).checked).toBe(true)
    await palomear('Masaje'); await tocar('Actualizar'); await tocar('Siguiente')
    await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    expect((await reservar()).modifierSelections).toEqual([MASAJE])
  })

  it('con la página en inglés, el servicio ya elegido dice «Added» y no «Añadido» (hz:be63b0ba:D1)', async () => {
    vi.mocked(api.getVenueInfo).mockResolvedValue(con(grupo())); render(<BookingFlow props={props('studio-a', 'en')} />); await flush()
    await tocar(/Servicio propio/); await tocar('Add')
    expect(screen.getByText('Added')).toBeTruthy()
    expect(screen.queryByText('Añadido')).toBeNull()
  })

  it('con uno obligatorio: no se añade sin elegirlo, y así el SERVIDOR ya no rechaza la reserva', async () => {
    await abrir(con(grupo({ required: true, minSelections: 1 })))
    await tocar(/Servicio propio/)
    expect(boton('Añadir').disabled).toBe(true)
    await palomear('Masaje'); await tocar('Añadir'); await tocar('Siguiente')
    await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    expect((await reservar()).modifierSelections).toEqual([MASAJE])
  })

  it.each([
    ['le queda otro', [grupo({ modifiers: grupo().modifiers.slice(1) })]],
    ['ya no tiene ninguno', []],
  ])('el negocio quita el complemento con la página abierta y %s: sigue en la hora y se puede reservar', async (_caso, quedan) => {
    await abrir(con(grupo()))
    await tocar(/Servicio propio/); await palomear('Masaje'); await tocar('Añadir'); await tocar('Siguiente')
    vi.mocked(api.getVenueInfo).mockResolvedValue(con(...quedan))
    vi.mocked(api.createHold).mockRejectedValueOnce({ status: 400, data: { message: 'Modificador masaje no válido para el servicio seleccionado' } })
    await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    expect(state.step.value).toBe(state.getStepConfig(state.hasServiceStep.value).timeStep)
    await tocar(/10:00/)
    expect((await reservar()).modifierSelections).toBeUndefined()
  })

  it('vuelve a la página después de 5 minutos y cambió el precio: sigue en el día, con su complemento', async () => {
    await abrir(con(grupo()))
    await tocar(/Servicio propio/); await palomear('Masaje'); await tocar('Añadir'); await tocar('Siguiente')
    const nuevo = con(grupo()); nuevo.products[0].price = 999
    vi.mocked(api.getVenueInfo).mockResolvedValue(nuevo)
    await dejarYVolver()
    await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    expect((await reservar()).modifierSelections).toEqual([MASAJE])
  })

  // Auditoría r1 #1: sin lista donde elegirlo, volvía al calendario SIN servicio y el SERVIDOR aceptaba esa reserva.
  const OTRO = { ...venue.products[0], id: 'service-b', name: 'Otro servicio' }
  it.each([
    ['no había elegido y al único le quitaron sus complementos', con(grupo()), null, { ...con(), products: [{ ...venue.products[0], price: 999 }] }, 'service-a'],
    ['no había elegido y quedó uno solo', { ...con(), products: [venue.products[0], OTRO] }, null, con(), 'service-a'],
    ['el que eligió ya no existe y quedó uno solo', { ...con(), products: [venue.products[0], OTRO] }, /Otro servicio/, con(), 'service-a'],
  ])('vuelve después de 5 minutos, %s: queda elegido el único y la reserva lo lleva', async (_caso, antes, elige, queda, id) => {
    await abrir(antes)
    if (elige) { await tocar(elige); await tocar('Añadir') }
    vi.mocked(api.getVenueInfo).mockResolvedValue(queda as any)
    await dejarYVolver()
    await tocar('8 de octubre de 2026'); await tocar(/10:00/)
    expect((await reservar()).productId).toBe(id)
  })

  it('una sola CLASE con complementos no estrena lista: las clases se eligen en su horario', () => {
    state.venueInfo.value = { ...con(grupo()), products: [{ ...venue.products[0], type: 'CLASS', modifierGroups: [grupo()] }] }
    state.flowType.value = 'classes'
    expect(state.hasServiceStep.value).toBe(false)
  })
})

// hz:be63b0ba:D2: al volver a la pestaña tras 5 min con el catálogo cambiado, la reserva ya hecha regresaba al calendario con «Algunos
// servicios o complementos cambiaron. Revisa tu cita.»: parecía que no había quedado.
describe('hz:be63b0ba:D2 · la reserva ya hecha se queda a la vista', () => {
  const A = venue.products[0], B = { ...A, id: 'service-b', name: 'Otro servicio' }
  const cat = (products: unknown[], over: Record<string, unknown> = {}) => ({ ...venue, products, ...over }) as any
  const STAFF = (ids: string[], enabled = true) => ({ staffSelection: { enabled, staffByProductId: Object.fromEntries(ids.map(id => [id, [{ id: 'st1', name: 'Lupita R.', photoUrl: null }]])) } })
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const tocar = async (name: string | RegExp) => { fireEvent.click(boton(name)); await flush() }
  const llega = (info: any) => vi.mocked(api.getVenueInfo).mockResolvedValue(info)
  const LISTA = { confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: detail.startsAt, endsAt: detail.endsAt, status: 'CONFIRMED',
    depositRequired: false, depositAmount: null, checkoutUrl: null } as any
  async function datos() {
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } }); await flush()
  }
  async function citaHecha() {
    vi.mocked(api.createReservation).mockResolvedValue(LISTA)
    llega(cat([A])); await openAppointmentForm(); await datos(); await tocar('Reserva cita')
    expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
    await advance(500) // el guardia de doble toque
  }

  it.each([
    ['cambió un precio', cat([{ ...A, price: 999 }])],
    ['agregó otro servicio (se recorren los pasos)', cat([A, B])],
    ['prendió elegir profesionista', cat([A], STAFF(['service-a']))],
    ['quitó el servicio reservado', cat([B])],
  ])('cita: el negocio %s y la confirmación sigue; «Reservar de nuevo» ya usa el catálogo nuevo', async (_caso, nuevo) => {
    await citaHecha(); llega(nuevo); await dejarYVolver()
    expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
    expect(document.body.textContent).toContain('Servicio propio')
    expect(state.toastMessage.value).toBeNull()
    await tocar('Reservar de nuevo')
    expect(state.venueInfo.value).toEqual(nuevo)
    expect(state.bookingResult.value).toBeNull()
    expect(document.body.textContent).toContain(nuevo.staffSelection ? 'Elige a tu profesionista' : nuevo.products.at(-1).name)
  })

  it('en «Gestionar» tampoco se mueve, y al salir empieza con el catálogo nuevo', async () => {
    await citaHecha(); await tocar('Reprogramar')
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    llega(cat([A, B])); await dejarYVolver()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(state.toastMessage.value).toBeNull()
    await tocar('Hacer una Nueva Reservación')
    expect(boton(/Otro servicio/)).toBeTruthy()
  })

  it('el catálogo nuevo llega mientras la reserva va en camino: termina en su confirmación, sin soltar su horario', async () => {
    vi.mocked(api.createHold).mockResolvedValue({ holdId: 'h1', expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(), ttlSeconds: 1200 } as any)
    vi.mocked(api.cancelHold).mockResolvedValue(undefined)
    llega(cat([A])); await openAppointmentForm(); await datos()
    let contesta!: (r: any) => void, catalogo!: (i: any) => void
    vi.mocked(api.createReservation).mockReturnValue(new Promise(r => { contesta = r }))
    vi.mocked(api.getVenueInfo).mockReturnValue(new Promise(r => { catalogo = r }))
    await dejarYVolver(); await tocar('Reserva cita')
    await act(async () => catalogo(cat([A, B]))); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    await act(async () => contesta(LISTA)); await flush()
    expect(screen.getByText('Gracias por tu reserva')).toBeTruthy()
  })

  it('la reserva se rechaza (409) con el catálogo nuevo en espera: lo estrena al regresar al horario', async () => {
    llega(cat([A])); await openAppointmentForm(); await datos()
    let rechaza!: (e: any) => void
    vi.mocked(api.createReservation).mockReturnValue(new Promise((_, no) => { rechaza = no }))
    await tocar('Reserva cita'); llega(cat([{ ...A, price: 999 }])); await dejarYVolver()
    expect(state.venueInfo.value!.products[0].price).toBe(A.price)
    await act(async () => rechaza(Object.assign(new Error('x'), { status: 409, data: {} }))); await flush()
    expect(state.venueInfo.value!.products[0].price).toBe(999)
    expect(state.step.value).toBe(state.getStepConfig(false, false).timeStep)
    expect(state.toastMessage.value?.text).toMatch(/^Este horario ya no está disponible/) // el porqué del rechazo no se tapa
  })

  it('portada sin clases: si el negocio cambia su único servicio, no le habla de una clase', async () => {
    llega(cat([A])); render(<BookingFlow props={{ ...props(), flowType: undefined } as any} />); await flush()
    await act(async () => { state.flowType.value = 'unified'; state.selectedProduct.value = A as any }); await flush(); llega(cat([B])); await dejarYVolver()
    expect(state.toastMessage.value?.text).not.toMatch(/clase/)
  })

  it('la respuesta se pierde con el catálogo nuevo en espera: sigue en su formulario y no suelta su horario (el reintento es la misma cita)', async () => {
    vi.mocked(api.createHold).mockResolvedValue({ holdId: 'h1', expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(), ttlSeconds: 1200 } as any)
    llega(cat([A])); await openAppointmentForm(); await datos()
    let pierde!: (e: any) => void
    vi.mocked(api.createReservation).mockReturnValue(new Promise((_, no) => { pierde = no }))
    await tocar('Reserva cita'); llega(cat([{ ...A, price: 999 }])); await dejarYVolver()
    await act(async () => pierde(new TypeError('Failed to fetch'))); await flush()
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Prueba')
  })

  describe('clases', () => {
    const C = { ...A, id: 'class-a', name: 'Clase propia', type: 'CLASS', upfrontPolicy: 'at_venue' }, C2 = { ...C, id: 'class-b', name: 'Otra clase' }
    async function claseAConfirmar(antes: unknown[]) {
      llega(cat(antes)); vi.mocked(api.createReservation).mockResolvedValue({ ...LISTA, startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z' })
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
        startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
        classSessionId: 's1', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2 }] } as any)
      window.history.replaceState({}, '', '/studio-a/classes')
      render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
      await tocar(/Clase propia.*11:00/); await tocar('Reservar'); await datos()
    }

    it.each([['de dos tipos de clase a uno', [C, C2], [C]], ['de uno a dos', [C], [C, C2]]])(
      '%s con «Confirma tu reserva» abierta: sigue ahí, con lo escrito, y se puede confirmar', async (_caso, antes, despues) => {
        await claseAConfirmar(antes); llega(cat(despues)); await dejarYVolver()
        expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana Prueba')
        await tocar('Confirmar reserva')
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      })

    it.each([['de dos tipos de clase a uno', [C, C2], [C]], ['de uno a dos', [C], [C, C2]]])(
      '%s con la reserva hecha: sigue «¡Tu lugar está apartado!»', async (_caso, antes, despues) => {
        await claseAConfirmar(antes); await tocar('Confirmar reserva')
        llega(cat(despues)); await dejarYVolver()
        expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
      })
  })

  it.each([['quedan otros dos tipos', 3], ['queda uno solo', 2], ['sigue, pero sin mapa', 0]])('clase: el estudio quita justo la que está eligiendo (%s): vuelve al horario y se lo dice', async (_caso, n) => {
    const K = (id: string, name: string, over = {}) => ({ ...A, id, name, type: 'CLASS', upfrontPolicy: 'at_venue', ...over })
    const todas = [K('class-a', 'Clase propia', { layoutConfig: { iconType: 'mat', rows: 1, cols: 1, spots: [{ id: 't1', row: 0, col: 0, label: '1', enabled: true }] } }), K('class-b', 'Otra clase'), K('class-c', 'Tercera')].slice(0, n || 1)
    llega(cat(todas))
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [{
      startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T18:00:00Z', available: true,
      classSessionId: 's1', productId: 'class-a', productName: 'Clase propia', remaining: 8, capacity: 10, enrolled: 2 }] } as any)
    window.history.replaceState({}, '', '/studio-a/classes')
    render(<BookingFlow props={{ ...props(), flowType: 'classes' }} />); await flush()
    await tocar(/Clase propia.*11:00/); await tocar('Reservar')
    expect(screen.getByRole('heading', { name: 'Elige tu lugar' })).toBeTruthy()
    llega(cat(n ? todas.slice(1) : [{ ...todas[0], price: 999, layoutConfig: null }])); await dejarYVolver()
    expect(state.toastMessage.value?.text).toBe(n ? 'Esa clase ya no está disponible' : 'El catálogo se actualizó.')
    expect(state.selectedSlot.value).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Elige tu lugar' })).toBeNull()
    expect(boton(/Clase propia.*11:00/)).toBeTruthy() // el horario, a la vista (aquí el SERVIDOR de prueba sigue mandando la misma)
  })

  describe('a media cita, con profesionista', () => {
    it('le quitan el servicio y apagan la elección de profesionista: vuelve a la lista, nunca al calendario sin servicio', async () => {
      const D = { ...A, id: 'service-d', name: 'Tercer servicio' }
      llega(cat([A, B, D], STAFF(['service-a', 'service-b', 'service-d']))); render(<BookingFlow props={props()} />); await flush()
      await tocar(/Servicio propio/); await tocar('Añadir'); await tocar('Siguiente')
      state.selectedStaffId.value = 'st1'
      llega(cat([B, D], STAFF([], false))); await dejarYVolver()
      expect(state.step.value).toBe(state.getStepConfig(true, false).serviceStep)
      expect(boton(/Otro servicio/)).toBeTruthy()
    })

    it('desde la lista: pasa por «Elige a tu profesionista» antes del día', async () => {
      llega(cat([A, B], STAFF(['service-a', 'service-b']))); render(<BookingFlow props={props()} />); await flush()
      await tocar(/Servicio propio/); await tocar('Añadir')
      llega(cat([{ ...A, price: 999 }, B], STAFF(['service-a', 'service-b']))); await dejarYVolver()
      expect(state.step.value).toBe(state.getStepConfig(true, true).staffStep)
    })

    it('ya en el día (dijo «cualquiera»): no se le vuelve a preguntar', async () => {
      llega(cat([A], STAFF(['service-a']))); render(<BookingFlow props={props()} />); await flush()
      await act(async () => { state.step.value = state.getStepConfig(false, true).dateStep }); await flush()
      llega(cat([{ ...A, price: 999 }], STAFF(['service-a']))); await dejarYVolver()
      expect(state.step.value).toBe(state.getStepConfig(false, true).dateStep)
    })
  })
})

describe('hz:ebce2124:D1 · con el día elegido, un solo «Atrás» saca del calendario', () => {
  const dos = [venue.products[0], { ...venue.products[0], id: 'service-b', name: 'Otro servicio' }]
  const conPersonal = { staffSelection: { enabled: true, staffByProductId: { 'service-a': [{ id: 'st1', name: 'Lupita R.', photoUrl: null }] } } }
  const DIA = '8 de octubre de 2026'
  const boton = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
  const hay = (name: string | RegExp) => screen.queryByRole('button', { name }) !== null
  const tocar = async (name: string | RegExp) => { fireEvent.click(boton(name)); await flush() }
  async function abrir(over: Record<string, unknown>) {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, ...over } as any)
    render(<BookingFlow props={props()} />); await flush()
  }
  const elegirServicio = async () => { await tocar(/Servicio propio/); await tocar('Añadir'); await tocar('Siguiente') }

  // hz:bea1acdf:D1: la preparación de una cita es la más larga de sus servicios; con sólo el primero, la lista ofrecía horas que se rechazaban.
  it('la lista de horas se pide con todos los servicios elegidos; con uno, como siempre', async () => {
    const pedido = () => vi.mocked(api.getAvailability).mock.lastCall![1]
    await abrir({ products: dos }); await tocar(/Servicio propio/); await tocar('Añadir'); await tocar(/Otro servicio/); await tocar('Añadir'); await tocar('Siguiente')
    await tocar(DIA)
    expect(pedido()).toMatchObject({ productId: 'service-a', productIds: ['service-a', 'service-b'] })
    cleanup(); await abrir({}); await tocar(DIA)
    expect(pedido()).not.toHaveProperty('productIds')
  })

  it('varios servicios: regresa a la lista, y el día elegido se conserva', async () => {
    await abrir({ products: dos }); await elegirServicio(); await tocar(DIA)
    await tocar('Atrás')
    expect(boton(/Otro servicio/)).toBeTruthy()
    expect(hay(DIA)).toBe(false)
    expect(state.selectedDate.value).toBe('2026-10-08')
  })

  it('con personal: regresa a elegir con quién, y de ahí a la lista', async () => {
    await abrir({ products: dos, ...conPersonal }); await elegirServicio(); await tocar('Siguiente'); await tocar(DIA)
    await tocar('Atrás')
    expect(document.body.textContent).toContain('Elige a tu profesionista')
    expect(hay(DIA)).toBe(false)
    await tocar('Atrás')
    expect(boton(/Otro servicio/)).toBeTruthy()
  })

  it('un solo servicio con personal: regresa a elegir con quién, y ahí ya no hay «Atrás»', async () => {
    await abrir(conPersonal); await tocar('Siguiente'); await tocar(DIA)
    await tocar('Atrás')
    expect(document.body.textContent).toContain('Elige a tu profesionista')
    expect(hay('Atrás')).toBe(false)
  })

  it('un solo servicio sin personal: no hay paso anterior, así que no sale un «Atrás» que no hace nada', async () => {
    await abrir({}); await tocar(DIA)
    expect(hay(/10:00/)).toBe(true)
    expect(hay('Atrás')).toBe(false)
  })

  it('desde «Tus datos» el primer «Atrás» sigue regresando al calendario y el segundo sale', async () => {
    await abrir({ products: dos }); await elegirServicio(); await tocar(DIA); await tocar(/10:00/)
    await tocar('Atrás')
    expect(boton(DIA)).toBeTruthy()
    await tocar('Atrás')
    expect(boton(/Otro servicio/)).toBeTruthy()
  })
})

// hz:0f02ba7c:D11: `<avoqado-book-button>` abre las reservas en una ventana, que al volver de pagar está cerrada.
describe('hz:0f02ba7c:D11 · quien paga desde la ventana del botón «Reservar» vuelve a la página general', () => {
  afterEach(() => { cleanup(); borrarSesion('studio-a'); state.clearCustomerSession('studio-a') })
  const alSitio = (url: string) => expect(new URL(url).origin).toBe(window.location.origin)

  it('reserva: no manda a dónde volver al pagar (la pone el SERVIDOR, con su reserva); «‹ Regresar» vuelve al sitio, donde está «Pagar»', async () => {
    await openAppointmentForm({ ...props(), enVentana: true })
    fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana Prueba' } })
    fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
    const body = vi.mocked(api.createReservation).mock.calls[0][1]
    expect(body.successUrl).toBeUndefined()
    alSitio(body.cancelUrl!)
    expect(new URL(body.cancelUrl!).searchParams.get('avq_payment')).toBe('cancelled')
  })

  it('paquete: al pagar, la página general con su aviso; al cancelar, el sitio', async () => {
    await entra('tok-A', ANA)
    vi.mocked(api.createPackCheckout).mockResolvedValue({ checkoutUrl: '#pago' })
    fireEvent.click(await abrirPaquetes({ enVentana: true })); await flush()
    const data = vi.mocked(api.createPackCheckout).mock.calls[0][2]
    expect(data.successUrl).toBe('https://book.avoqado.io/studio-a?avq_credits=success&avq_de=studio-a')
    alSitio(data.cancelUrl)
  })
})
