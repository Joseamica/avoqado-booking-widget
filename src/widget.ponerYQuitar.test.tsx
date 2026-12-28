// hz:dfe25992:D21 (auditoría r6 de las pantallas): la reserva es UNA para toda la página. El sitio puede agregar otro formulario, cambiarle el
// negocio, quitarlo o moverlo con la página abierta: mientras quede uno, la reserva sigue; al irse el último, el siguiente empieza limpio.
import { act, fireEvent, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api/booking'
import * as state from './state/booking'
import type { PublicReservationDetail, PublicVenueInfo } from './types'

const { pendingModule } = vi.hoisted(() => ({
  pendingModule: async (load: () => Promise<any>) =>
    Object.fromEntries(Object.entries(await load()).map(([k, v]) => [k, typeof v === 'function' && !/^[A-Z]/.test(k) ? vi.fn(() => new Promise(() => {})) : v])),
}))
vi.mock('./api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(), getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(),
  getAvailability: vi.fn(), getClassSessionsRange: vi.fn(), createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(),
  holdReleaseUrl: vi.fn(), getMisReservasDeClase: vi.fn(), createPackCheckout: vi.fn(), esAndroid: () => false,
  nuevoNumeroDeApartado: vi.fn(() => 'c'.padEnd(25, '0')), cotizarCita: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(), cancelReservation: vi.fn(),
}))
vi.mock('./api/venueChat', () => pendingModule(() => vi.importActual('./api/venueChat')))
import './widget'

const base = {
  logo: null, address: null, timezone: 'America/Mexico_City', canCharge: false, products: [], chat: { mode: 'DISABLED', canMessage: false },
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true }, scheduling: { maxAdvanceDays: 60, minNoticeMin: 0, autoConfirm: true },
}
const mesas = { ...base, slug: 'fonda', name: 'La Fonda', type: 'RESTAURANT', phone: '55 1111 1111', tableBooking: { maxPartySize: 6 } } as unknown as PublicVenueInfo
const consulta = { id: 'consulta', name: 'Consulta', type: 'APPOINTMENTS_SERVICE', price: 100, duration: 60, eventCapacity: 20, modifierGroups: [] }
const citas = { ...base, slug: 'clinica', name: 'La Clínica', type: 'CLINIC', phone: '55 2222 2222', products: [consulta] } as unknown as PublicVenueInfo
const sinMesas = { ...mesas, slug: 'bar', name: 'El Bar', phone: '55 3333 3333', tableBooking: undefined, publicBooking: { ...base.publicBooking, enabled: false } } as PublicVenueInfo
const estudio = { ...citas, slug: 'estudio', name: 'El Estudio', products: [consulta, { ...consulta, id: 'yoga', name: 'Yoga', type: 'CLASS' }] } as unknown as PublicVenueInfo
const fichas: Record<string, PublicVenueInfo> = { fonda: mesas, clinica: citas, bar: sinMesas, estudio }
const HECHA = { confirmationCode: 'NEW-A', cancelSecret: 'new-a', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', status: 'CONFIRMED' }

const flush = () => act(async () => { for (let i = 0; i < 40; i++) await Promise.resolve() })
const poner = async (venue: string, attrs: Record<string, string> = {}) => {
  const el = document.createElement('avoqado-booking')
  for (const [k, v] of Object.entries({ venue, ...attrs })) el.setAttribute(k, v)
  await act(async () => { document.body.appendChild(el) }); await flush()
  return el
}
const cambia = async (el: Element, venue: string) => { await act(async () => { el.setAttribute('venue', venue) }); await flush() }
const quita = async (el: Element) => { await act(async () => { el.remove() }); await flush() }
const en = (el: Element) => within(el.shadowRoot!.lastElementChild as HTMLElement)
/** Lo que se lee, sin las hojas de estilo. */
const lee = (el: Element) => {
  const copia = el.shadowRoot!.lastElementChild!.cloneNode(true) as HTMLElement
  copia.querySelectorAll('style').forEach(e => e.remove())
  return copia.textContent ?? ''
}
const toca = async (el: Element, nombre: string | RegExp) => {
  const boton = en(el).getByRole('button', { name: nombre }) as HTMLButtonElement
  expect(boton.disabled, `«${nombre}» está apagado`).toBe(false)
  fireEvent.click(boton); await flush()
}
const DIA = '8 de octubre de 2026'
/** Recién confirmada, la página ignora los toques de 400 ms: el segundo de un doble toque (`dropEarly`). */
const pasaElDobleToque = () => act(() => new Promise<void>(r => { setTimeout(r, 420) }))
const elige = async (el: Element, n: number) => { fireEvent.change(en(el).getByRole('combobox'), { target: { value: String(n) } }); await flush() }
const escribe = async (el: Element, etiqueta: RegExp, valor: string) => { fireEvent.input(en(el).getByLabelText(etiqueta), { target: { value: valor } }); await flush() }
const datos = async (el: Element) => { await escribe(el, /Nombre/, 'Ana'); await escribe(el, /Teléfono/, '5512345678') }
/** Una promesa que contesta cuando la prueba quiere. */
const tarda = <T,>() => { let llega!: (v: T) => void; return { promesa: new Promise<T>(r => { llega = r }), llega: async (v: T) => { await act(async () => llega(v)); await flush() } } }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime('2026-10-06T18:00:00Z')
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/sitio')
  state.reservationSubmittingRef.current = false; state.olvidarReserva() // la que se fue a pagar en la prueba anterior sigue ocupada 10 s
  vi.mocked(api.getVenueInfo).mockImplementation(async slug => structuredClone(fichas[slug])) // cada respuesta es una ficha nueva, como en la red
  vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.getClassSessionsRange).mockResolvedValue({ slots: [{ startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', productId: 'yoga', productName: 'Yoga', available: true, classSessionId: 'c1', capacity: 10, remaining: 5 }] } as any)
  vi.mocked(api.getAvailability).mockResolvedValue({ date: '2026-10-08', slots: [{ startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', available: true }] })
  vi.mocked(api.createReservation).mockResolvedValue(HECHA as any)
  vi.mocked(api.createHold).mockResolvedValue({ holdId: 'apartado-1', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
  vi.mocked(api.cancelHold).mockResolvedValue(undefined as any)
  vi.mocked(api.cotizarCita).mockRejectedValue(new Error('sin cotizar'))
})
afterEach(async () => { await act(async () => { document.body.innerHTML = '' }); await flush(); state.toastMessage.value = null; vi.useRealTimers() })

describe('el sitio agrega, cambia o quita formularios con la página abierta', () => {
  it('ella ya eligió 6 y su día, y el sitio agrega otro del mismo restaurante: los dos siguen en 6 y se reserva para 6', async () => {
    const primero = await poner('fonda')
    await elige(primero, 6); await toca(primero, DIA)
    const segundo = await poner('fonda')
    await toca(segundo, '10:00')
    expect([lee(primero), lee(segundo)].map(x => /Mesa para (\d)/.exec(x)?.[1])).toEqual(['6', '6'])
    await datos(primero); await toca(primero, 'Reservar mesa')
    expect(vi.mocked(api.createReservation).mock.calls.map(([slug, r]) => [slug, r.partySize])).toEqual([['fonda', 6]])
  })

  it('el sitio agrega otro sólo de clases: los dos pasan a clases desde el principio, no a media cita', async () => {
    const primero = await poner('estudio', { 'flow-type': 'appointments' })
    await toca(primero, DIA); await toca(primero, '10:00')
    expect(state.slotHoldToken.value).toBe('apartado-1')
    const segundo = await poner('estudio', { 'flow-type': 'classes' })
    expect([state.flowType.value, state.selectedProducts.value, state.selectedSlot.value]).toEqual(['classes', [], null])
    expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['estudio', 'apartado-1']])
    expect(lee(segundo)).not.toMatch(/Consulta|Tus datos/)
  })

  it.each([
    ['le cambia el negocio', async (el: Element) => { await cambia(el, 'fonda'); return el }],
    ['lo quita y pone otro', async (el: Element) => { await quita(el); return poner('fonda') }],
  ])('de un estudio de clases a un restaurante (%s): pregunta cuántas personas, no enseña clases', async (_caso, pasa) => {
    const antes = await poner('estudio')
    expect(lee(antes)).toContain('Próximas clases')
    const el = await pasa(antes)
    expect(lee(el)).not.toMatch(/clases/i)
    await elige(el, 4); await toca(el, DIA); await toca(el, '10:00')
    expect(lee(el)).toContain('Mesa para 4')
  })

  it('… y si estaba escribiendo sus datos, no se le borran', async () => {
    const primero = await poner('fonda')
    await toca(primero, DIA); await toca(primero, '10:00'); await datos(primero)
    const otra = tarda<PublicVenueInfo>()
    vi.mocked(api.getVenueInfo).mockReturnValue(otra.promesa)
    await poner('fonda')
    expect((en(primero).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    await otra.llega(mesas)
    expect((en(primero).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
  })

  it('quita el formulario y pone otro con la liga de 4 personas: abre las horas de 4', async () => {
    await quita(await poner('fonda'))
    window.history.replaceState({}, '', '/fonda/appointments?dia=2026-10-08&personas=4')
    const el = await poner('fonda', { 'show-identity': 'true' })
    expect((en(el).getByRole('combobox') as HTMLSelectElement).value).toBe('4')
    expect(en(el).getByRole('button', { name: '10:00' })).toBeTruthy()
  })

  it('lo cambia de negocio mientras carga: la ficha del primero, que llega tarde, no se mete en la reserva del segundo', async () => {
    const fonda = tarda<PublicVenueInfo>()
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => (slug === 'fonda' ? fonda.promesa : fichas[slug]))
    const el = await poner('fonda')
    await cambia(el, 'clinica')
    await toca(el, DIA); await toca(el, /10:00/); await datos(el)
    await fonda.llega(mesas)
    expect(lee(el)).toContain('La Clínica')
    expect(lee(el)).not.toMatch(/La Fonda|[Mm]esa/)
    await toca(el, 'Reserva cita')
    expect(vi.mocked(api.createReservation).mock.calls.map(([slug, r]) => [slug, r.productId])).toEqual([['clinica', 'consulta']])
  })

  it('dos del mismo negocio y cambia sólo el primero: el segundo ya no reserva en uno enseñando el otro', async () => {
    const primero = await poner('fonda'), segundo = await poner('fonda')
    await cambia(primero, 'clinica')
    expect(lee(primero)).toContain('La Clínica')
    expect(segundo.shadowRoot!.querySelector('a')?.getAttribute('href')).toBe('https://book.avoqado.io/fonda')
    expect(lee(segundo)).not.toContain('La Clínica')
    await cambia(segundo, 'clinica')
    expect(segundo.shadowRoot!.querySelector('a[href="https://book.avoqado.io/clinica"]')).toBeNull()
  })

  it('la cita del segundo negocio no hereda las 6 personas, ni lo que escribió para el primero', async () => {
    const el = await poner('fonda')
    await elige(el, 6); await toca(el, DIA); await toca(el, '10:00'); await datos(el); await toca(el, /Atrás|Volver/)
    await cambia(el, 'clinica')
    await toca(el, DIA); await toca(el, /10:00/)
    expect((en(el).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('')
    await datos(el); await toca(el, 'Reserva cita')
    expect(vi.mocked(api.createReservation).mock.calls.map(([slug, r]) => [slug, r.partySize])).toEqual([['clinica', 1]])
  })

  it('reservó desde el segundo formulario: «Reservar de nuevo» en el primero no regresa lo que había escrito para la anterior', async () => {
    const primero = await poner('fonda'), segundo = await poner('fonda')
    await toca(primero, DIA); await toca(primero, '10:00'); await escribe(primero, /Nombre/, 'Beto'); await toca(primero, /Atrás|Volver/)
    await toca(segundo, '10:00'); await datos(segundo); await toca(segundo, 'Reservar mesa')
    await pasaElDobleToque(); await toca(primero, /Reservar de nuevo|Reservar otra/)
    await toca(primero, DIA); await toca(primero, '10:00')
    expect((en(primero).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('')
  })

  it('reservó, el sitio pone otro negocio y su ficha falla: «Intentar de Nuevo» la vuelve a pedir, no enseña la reserva anterior', async () => {
    const el = await poner('fonda')
    await toca(el, DIA); await toca(el, '10:00'); await datos(el); await toca(el, 'Reservar mesa')
    expect(lee(el)).toContain('Gracias por tu reserva')
    await quita(el)
    vi.mocked(api.getVenueInfo).mockRejectedValue(new TypeError('sin red'))
    const otro = await poner('clinica')
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => structuredClone(fichas[slug])) // cada respuesta es una ficha nueva, como en la red
    await toca(otro, 'Intentar de Nuevo')
    expect(lee(otro)).not.toContain('Gracias por tu reserva')
    expect(en(otro).getByRole('button', { name: DIA })).toBeTruthy()
  })

  it('estaba en «Tu Reservación» y el sitio cambia a uno que no recibe mesas en línea: lo dice, no se queda vacío', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({
      ...HECHA, duration: 60, partySize: 4, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
      depositAmount: null, depositStatus: null, cancellation: { allowed: true }, reschedule: { allowed: true, kind: 'appointment' },
    } as unknown as PublicReservationDetail)
    window.history.replaceState({}, '', '/fonda?manage=secreto-1')
    const el = await poner('fonda'); await flush()
    expect(lee(el)).toContain('Tu Reservación')
    window.history.replaceState({}, '', '/sitio')
    await cambia(el, 'bar')
    expect(lee(el)).toContain('Reservaciones en línea no disponibles')
  })

  it('mandó su reserva y, antes de la respuesta, el sitio cambia de negocio: no se le confirma con el nombre del otro', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const el = await poner('fonda')
    await toca(el, DIA); await toca(el, '10:00'); await datos(el); await toca(el, 'Reservar mesa')
    await cambia(el, 'clinica')
    await respuesta.llega(HECHA)
    expect(lee(el)).not.toContain('Gracias por tu reserva')
    expect(en(el).getByRole('button', { name: DIA })).toBeTruthy()
  })

  it.each([
    ['sin anticipo: el sitio se entera igual que antes', HECHA],
    ['con anticipo: la lleva a pagar igual que antes', { ...HECHA, checkoutUrl: '#pagar' }],
  ])('«Reservar» en el botón, y toca fuera de la ventana mientras se manda · %s', async (_caso, contesta) => {
    const respuesta = tarda<any>(), avisos: any[] = []
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const boton = document.createElement('avoqado-book-button')
    boton.setAttribute('venue', 'clinica'); boton.addEventListener('avoqado:confirmed', e => avisos.push((e as CustomEvent).detail))
    await act(async () => { document.body.appendChild(boton) }); await flush()
    fireEvent.click(boton.shadowRoot!.querySelector('button')!); await flush()
    await toca(boton, DIA); await toca(boton, /10:00/); await datos(boton); await toca(boton, 'Reserva cita')
    fireEvent.click([...boton.shadowRoot!.querySelectorAll('div')].find(d => d.style.backdropFilter)!); await flush()
    expect(boton.shadowRoot!.querySelector('input')).toBeNull()
    expect(api.cancelHold).not.toHaveBeenCalled() // la hora que se está reservando no se suelta
    await respuesta.llega(contesta)
    if ('checkoutUrl' in contesta) expect(window.location.hash).toBe('#pagar')
    else expect(avisos).toEqual([expect.objectContaining({ confirmationCode: 'NEW-A', productName: 'Consulta' })])
  })

  /** «Reservar» en el sitio de la clínica, hasta sus datos. `fuera` cierra la ventana. */
  const conBoton = async () => {
    const boton = document.createElement('avoqado-book-button')
    boton.setAttribute('venue', 'clinica')
    await act(async () => { document.body.appendChild(boton) }); await flush()
    const abre = async () => { fireEvent.click(boton.shadowRoot!.querySelector('button')!); await flush() }
    const fuera = async () => { fireEvent.click([...boton.shadowRoot!.querySelectorAll('div')].find(d => d.style.backdropFilter)!); await flush() }
    await abre(); await toca(boton, DIA); await toca(boton, /10:00/); await datos(boton)
    return { boton, abre, fuera }
  }
  const mandadas = () => vi.mocked(api.createReservation).mock.calls.map(([slug, r]) => [slug, (r as any).holdId])

  it('toca fuera de la ventana mientras se espera su apartado: su cita se manda igual, con su hora (r7 #3)', async () => {
    const apartado = tarda<any>()
    vi.mocked(api.createHold).mockReturnValue(apartado.promesa)
    const { boton, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera()
    await apartado.llega({ holdId: 'apartado-1', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
    expect(mandadas()).toEqual([['clinica', 'apartado-1']])
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect([state.step.value, state.selectedSlot.value]).toEqual([0, null]) // y al acabar, la que siga empieza limpia
  })

  it('… y si la vuelve a abrir antes de la respuesta, ve cómo quedó', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const { boton, abre, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera(); await abre()
    await respuesta.llega(HECHA)
    expect(lee(boton)).toContain('Gracias por tu reserva')
    expect(mandadas()).toHaveLength(1)
  })

  it('… y si no quedó, su hora se suelta', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa.then(e => { throw e }))
    const { boton, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera()
    expect(api.cancelHold).not.toHaveBeenCalled()
    await respuesta.llega(Object.assign(new Error('no'), { status: 422, data: { message: 'No se pudo' } }))
    expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['clinica', 'apartado-1']])
  })

  it('cambia de negocio mientras se espera el apartado: la cita del primero se manda, y el segundo empieza limpio', async () => {
    const apartado = tarda<any>()
    vi.mocked(api.createHold).mockReturnValue(apartado.promesa)
    const el = await poner('clinica')
    await toca(el, DIA); await toca(el, /10:00/); await datos(el); await toca(el, 'Reserva cita')
    await cambia(el, 'fonda')
    await apartado.llega({ holdId: 'apartado-1', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
    expect(mandadas()).toEqual([['clinica', 'apartado-1']])
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect(lee(el)).toContain('La Fonda')
    expect(lee(el)).not.toMatch(/confirmada|Gracias por tu reserva/)
    expect(en(el).getByRole('button', { name: DIA })).toBeTruthy()
  })

  it('la manda desde uno, el sitio agrega otro y quita los dos: la hora que se está reservando no se suelta (r7 #7)', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const a = await poner('clinica')
    await toca(a, DIA); await toca(a, /10:00/); await datos(a); await toca(a, 'Reserva cita')
    const b = await poner('clinica')
    await quita(a); await quita(b)
    await respuesta.llega(HECHA)
    expect(api.cancelHold).not.toHaveBeenCalled()
    expect([state.step.value, state.bookingResult.value]).toEqual([0, null])
  })

  it('dos iguales desde el principio, y sus fichas llegan una después de la otra: en los dos se puede reservar (r7 #6)', async () => {
    const una = tarda<PublicVenueInfo>(), otra = tarda<PublicVenueInfo>()
    vi.mocked(api.getVenueInfo).mockReturnValueOnce(una.promesa).mockReturnValueOnce(una.promesa).mockReturnValue(otra.promesa)
    const primero = await poner('fonda'), segundo = await poner('fonda')
    await una.llega(structuredClone(mesas)); await otra.llega(structuredClone(mesas))
    for (const el of [primero, segundo]) expect(en(el).getByRole('button', { name: DIA })).toBeTruthy()
  })

  it('«Intentar de Nuevo» con la liga de su reserva abre «Tu Reservación», no el calendario (r7 #4)', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({
      ...HECHA, duration: 60, partySize: 4, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
      depositAmount: null, depositStatus: null, cancellation: { allowed: true }, reschedule: { allowed: true, kind: 'appointment' },
    } as unknown as PublicReservationDetail)
    window.history.replaceState({}, '', '/clinica?manage=secreto-1')
    vi.mocked(api.getVenueInfo).mockRejectedValue(new TypeError('sin red'))
    const el = await poner('clinica')
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => structuredClone(fichas[slug]))
    await toca(el, 'Intentar de Nuevo'); await flush()
    expect(lee(el)).toContain('Tu Reservación')
    expect(api.getReservation).toHaveBeenCalledWith('clinica', 'secreto-1', expect.anything())
  })

  it('vuelve a la pestaña, el sitio cambia de negocio y la ficha del primero llega al último: no se mete en la del segundo (r7 #1)', async () => {
    const el = await poner('fonda')
    const vieja = tarda<PublicVenueInfo>()
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => (slug === 'fonda' ? vieja.promesa : structuredClone(fichas[slug])))
    const seVe = (v: 'hidden' | 'visible') => { vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(v); document.dispatchEvent(new Event('visibilitychange')) }
    seVe('hidden'); vi.setSystemTime('2026-10-06T18:06:00Z'); seVe('visible')
    await cambia(el, 'clinica')
    await vieja.llega({ ...structuredClone(mesas), phone: '55 9999 9999' })
    expect([state.venueInfo.value?.name, state.venueInfo.value?.phone]).toEqual(['La Clínica', '55 2222 2222'])
  })

  it('Atrás del navegador mientras se manda una cita por aprobar: ve «Solicitud recibida» y su hora no se suelta (r7 #5)', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const el = await poner('estudio', { 'flow-type': 'appointments' })
    await toca(el, DIA); await toca(el, /10:00/); await datos(el); await toca(el, 'Reserva cita')
    await act(async () => { el.setAttribute('flow-type', 'classes') }); await flush()
    await respuesta.llega({ ...HECHA, status: 'PENDING' })
    expect(lee(el)).toContain('Solicitud recibida')
    expect(api.cancelHold).not.toHaveBeenCalled()
  })

  it('cambia de negocio con una hora apartada: se suelta en el negocio que la tenía', async () => {
    const el = await poner('clinica')
    await toca(el, DIA); await toca(el, /10:00/)
    expect(api.createHold).toHaveBeenCalledTimes(1)
    await cambia(el, 'fonda')
    expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['clinica', 'apartado-1']])
  })

  it('mueve el formulario de lugar en su página: sigue ahí, listo para reservar', async () => {
    const el = await poner('fonda')
    const otroLugar = document.body.appendChild(document.createElement('section'))
    await act(async () => { otroLugar.appendChild(el) }); await flush()
    expect(en(el).getByRole('button', { name: DIA })).toBeTruthy()
  })
})
