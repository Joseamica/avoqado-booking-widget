// hz:dfe25992:D21 (auditoría r6 de las pantallas): la reserva es UNA para toda la página. El sitio puede agregar otro formulario, cambiarle el
// negocio, quitarlo o moverlo con la página abierta: mientras quede uno, la reserva sigue; al irse el último, el siguiente empieza limpio.
import { act, fireEvent, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api/booking'
import * as state from './state/booking'
import { guardarSesion } from './lib/sesionDeCliente'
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
/** Lo que se lee, sin las hojas de estilo; también lo escrito en los campos. */
const lee = (el: Element) => {
  const copia = el.shadowRoot!.lastElementChild!.cloneNode(true) as HTMLElement
  copia.querySelectorAll('style').forEach(e => e.remove())
  return [copia.textContent, ...[...el.shadowRoot!.querySelectorAll<HTMLInputElement>('input, textarea')].map(e => e.value)].join(' ')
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

  const seVe = (boton: Element) => { const fondo = [...boton.shadowRoot!.querySelectorAll('div')].find(d => d.style.backdropFilter); return !!fondo && fondo.parentElement!.style.display !== 'none' }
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
    expect(seVe(boton)).toBe(false)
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
    const { boton, abre, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera()
    await apartado.llega({ holdId: 'apartado-1', expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 })
    expect(mandadas()).toEqual([['clinica', 'apartado-1']])
    expect(api.cancelHold).not.toHaveBeenCalled()
    await abre()
    expect(lee(boton)).toContain('Gracias por tu reserva') // al abrirla ve cómo quedó
    await fuera(); await abre()
    expect(en(boton).getByRole('button', { name: DIA })).toBeTruthy() // y la que siga empieza limpia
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

  it('… y si no quedó, al abrirla lee por qué, con sus datos; si la cierra, su hora se suelta', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa.then(e => { throw e }))
    const { boton, abre, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera()
    await respuesta.llega(Object.assign(new Error('no'), { status: 422, data: { message: 'No se pudo' } }))
    await abre()
    expect(lee(boton)).toContain('No se pudo')
    expect((en(boton).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    expect(api.cancelHold).not.toHaveBeenCalled()
    await fuera()
    expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['clinica', 'apartado-1']])
  })

  // Auditoría r8: al cerrarla a media reserva, la ventana se esconde; su formulario es quien sabe qué mandó.
  /** Del horario a «Confirma tu reserva»: el último «Reservar» es el de la clase; el primero, el del sitio. */
  const apartaLaClase = async (el: Element) => { await toca(el, /Yoga/); fireEvent.click(en(el).getAllByRole('button', { name: 'Reservar' }).slice(-1)[0]); await flush() }
  const numeros = () => { let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c'.padEnd(24, '0') + ++n) }
  const elBoton = async (venue: string) => {
    const boton = document.createElement('avoqado-book-button')
    boton.setAttribute('venue', venue)
    await act(async () => { document.body.appendChild(boton) }); await flush()
    const abre = async () => { fireEvent.click(boton.shadowRoot!.querySelector('button')!); await flush() }
    const fuera = async () => { fireEvent.click([...boton.shadowRoot!.querySelectorAll('div')].find(d => d.style.backdropFilter)!); await flush() }
    await abre()
    return { boton, abre, fuera }
  }

  it('cierra y reabre mientras se manda, y se pierde la respuesta: ve sus datos y, al volver a tocar, es la MISMA reserva (r8 #1)', async () => {
    numeros()
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa.then(e => { throw e }))
    const { boton, abre, fuera } = await elBoton('fonda')
    await elige(boton, 6); await toca(boton, DIA); await toca(boton, '10:00'); await datos(boton); await toca(boton, 'Reservar mesa')
    await fuera(); await abre()
    expect(lee(boton)).toContain('Reservando')
    await respuesta.llega(new TypeError('Failed to fetch'))
    expect((en(boton).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    await toca(boton, 'Reservar mesa')
    const [una, otra] = vi.mocked(api.createReservation).mock.calls.map(([, r]) => r)
    expect(otra).toEqual(una)
    expect([una.partySize, una.guestName, una.holdIdSinConfirmar]).toEqual([6, 'Ana', expect.stringMatching(/^c0+/)])
    expect(lee(boton)).toContain('Gracias por tu reserva')
  })

  it('cierra y reabre mientras se manda, paga y regresa con Atrás: ve «Tu Reservación», no «Reservando...» (r8 #2)', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    vi.mocked(api.getReservation).mockResolvedValue({
      ...HECHA, status: 'PENDING', duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
      depositAmount: 50, depositStatus: 'PENDING', cancellation: { allowed: true }, reschedule: { allowed: true, kind: 'appointment' },
    } as unknown as PublicReservationDetail)
    const { boton, abre, fuera } = await conBoton()
    await toca(boton, 'Reserva cita'); await fuera(); await abre()
    await respuesta.llega({ ...HECHA, status: 'PENDING', checkoutUrl: '#pagar' })
    expect(window.location.hash).toBe('#pagar')
    const regresa = new Event('pageshow'); Object.defineProperty(regresa, 'persisted', { value: true })
    await act(async () => { window.dispatchEvent(regresa) }); await flush()
    expect(lee(boton)).toContain('Tu Reservación')
    expect(lee(boton)).not.toContain('Reservando')
    expect(api.getReservation).toHaveBeenCalledWith('clinica', 'new-a', expect.anything())
  })

  it('cierra y reabre mientras se revisa si su clase quedó: lo sigue viendo y no puede mandar otra (r8 #3)', async () => {
    state.setCustomerSession('estudio', 'tok-ana', { id: 'ana', firstName: 'Ana', lastName: null, email: 'ana@ejemplo.mx', phone: '5512345678' }, null, [])
    const mias = { reservations: [] as any[], total: 0, nextCursor: null, unlimitedUsedSessionIds: [] }
    vi.mocked(api.getMisReservasDeClase).mockImplementation(async () => structuredClone(mias) as any)
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
    vi.mocked(api.createReservation).mockRejectedValue(new TypeError('Failed to fetch'))
    const detalle = tarda<any>()
    vi.mocked(api.getReservation).mockReturnValue(detalle.promesa)
    const { boton, abre, fuera } = await elBoton('estudio')
    await apartaLaClase(boton); await toca(boton, 'Confirmar reserva')
    const envio = (vi.mocked(api.createReservation).mock.calls[0][1] as any).holdIdSinConfirmar.slice(-10)
    mias.reservations = [{ ...HECHA, classSessionId: 'c1', spotIds: [], depositStatus: null, envio }]; mias.total = 1
    expect(lee(boton)).toContain('Revisando si tu reserva quedó')
    await act(() => new Promise<void>(r => { setTimeout(r, 2_100) })); await flush() // la primera lectura sale a los 2 s
    await fuera(); await abre()
    expect(en(boton).queryByRole('button', { name: 'Confirmar reserva' })).toBeNull()
    await detalle.llega({ ...HECHA, depositStatus: null })
    expect(en(boton).queryByRole('button', { name: 'Confirmar reserva' })).toBeNull()
    expect(api.createReservation).toHaveBeenCalledTimes(1)
    state.clearCustomerSession('estudio')
  }, 20_000)

  it('cierra y reabre mientras se manda una clase por aprobar: no lee «Confirmada» (r8 #5)', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const { boton, abre, fuera } = await elBoton('estudio')
    await apartaLaClase(boton); await datos(boton); await toca(boton, 'Confirmar reserva')
    await fuera(); await abre()
    await respuesta.llega({ ...HECHA, status: 'PENDING' })
    expect(lee(boton)).toContain('espera la aprobación')
    expect(lee(boton)).not.toMatch(/Confirmada/i)
  })

  it.each([
    ['una mesa', 'fonda', async (b: Element) => { await toca(b, DIA); await toca(b, '10:00') }, 'Reservar mesa', 'Reservar mesa'],
    ['una clase, de invitada', 'estudio', apartaLaClase, 'Confirmar reserva', 'Intentar de nuevo'],
  ] as const)('se pierde la respuesta de %s, cierra la ventana y la vuelve a abrir: sigue en duda y al volver a tocar es la MISMA', async (_caso, venue, llega, boton1, boton2) => {
    numeros()
    vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { boton, abre, fuera } = await elBoton(venue)
    await llega(boton); await datos(boton); await toca(boton, boton1)
    await fuera(); expect(seVe(boton)).toBe(false); await abre()
    await toca(boton, boton2)
    const mandados = vi.mocked(api.createReservation).mock.calls.map(([, r]) => (r as any).holdIdSinConfirmar)
    expect(mandados).toEqual([mandados[0], mandados[0]])
    await pasaElDobleToque(); await fuera(); await abre()
    expect(lee(boton)).not.toMatch(/Gracias por tu reserva|Tu lugar está apartado/) // ya se sabe cómo quedó: la siguiente empieza limpia
  })

  it('con su cuenta aparta una clase que se paga y cierra la ventana antes de la respuesta: la lleva a pagar (hz:dfe25992:D39)', async () => {
    state.setCustomerSession('estudio', 'tok-ana', { id: 'ana', firstName: 'Ana', lastName: null, email: 'ana@ejemplo.mx', phone: '5512345678' }, null, [])
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue({ reservations: [], total: 0, nextCursor: null, unlimitedUsedSessionIds: [] } as any)
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const { boton, fuera } = await elBoton('estudio')
    await apartaLaClase(boton); await toca(boton, 'Confirmar reserva'); await fuera()
    await respuesta.llega({ ...HECHA, status: 'PENDING', checkoutUrl: '#pagar' })
    expect(window.location.hash).toBe('#pagar')
    state.clearCustomerSession('estudio')
  })

  // La página de D39, probada en el navegador: lo que abrió el esconder la ventana, y la clase en un recuadro que el sitio quita.
  const conAna = (venue: string) => {
    state.setCustomerSession(venue, 'tok-ana', { id: 'ana', firstName: 'Ana', lastName: null, email: 'ana@ejemplo.mx', phone: '5512345678' }, null, [])
    vi.mocked(api.getMisReservasDeClase).mockResolvedValue({ reservations: [], total: 0, nextCursor: null, unlimitedUsedSessionIds: [] } as any)
    vi.mocked(api.getCustomerCredits).mockResolvedValue({ purchases: [] } as any)
  }

  it.each([
    ['una clase', 'estudio', apartaLaClase, 'Confirmar reserva', 'después'],
    ['una cita', 'clinica', async (b: Element) => { await toca(b, DIA); await toca(b, /10:00/) }, 'Reserva cita', 'después'],
    ['una cita', 'clinica', async (b: Element) => { await toca(b, DIA); await toca(b, /10:00/) }, 'Reserva cita', 'antes'],
  ] as const)('reserva %s con su cuenta, cierra la ventana, sale de su cuenta en otra pestaña y alguien abre la ventana (%s): no ve la reserva de ella', async (_caso, venue, llega, manda, cuando) => {
    conAna(venue)
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const { boton, abre, fuera } = await elBoton(venue)
    await llega(boton)
    await toca(boton, manda); await fuera()
    if (cuando === 'después') await respuesta.llega(HECHA)
    localStorage.clear(); sessionStorage.clear()
    await abre()
    if (cuando === 'antes') await respuesta.llega(HECHA)
    expect(lee(boton)).not.toMatch(/Gracias por tu reserva|Tu lugar está apartado|NEW-A|Reservando/)
    expect(lee(boton)).toMatch(/Yoga|octubre|oct 2026/i) // empieza de cero
    state.clearCustomerSession(venue)
  })

  const DE_ANA = /\bAna\b|5512345678|ana@ejemplo|Gracias por tu reserva|Tu lugar está apartado|NEW-A|No supimos|No pudimos confirmar/
  const laDeBerta = () => ({
    token: 'tok-berta', customer: { id: 'berta', firstName: 'Berta', lastName: null, email: 'berta@ejemplo.mx', phone: '5587654321' }, contactos: [], guardadaEn: Date.now(),
  })
  /** Berta entra a su cuenta en otra pestaña: queda guardada en el aparato, sin que esta página se entere. */
  const entraBerta = (venue: string) => localStorage.setItem(`avq_sesion:${venue}`, JSON.stringify(laDeBerta()))

  it.each([
    ['quedó', HECHA, /Gracias por tu reserva|Cancelar/],
    ['se perdió la respuesta', new TypeError('Failed to fetch'), /No supimos/],
  ])('Ana reserva de invitada y cierra (%s); Berta entra a su cuenta en otra pestaña y abre la ventana: no ve la de Ana (r9 #2)', async (_caso, contesta, deAna) => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa.then(r => { if (r instanceof Error) throw r; return r }))
    const { boton, abre, fuera } = await elBoton('fonda')
    await toca(boton, DIA); await toca(boton, '10:00'); await datos(boton); await toca(boton, 'Reservar mesa'); await fuera()
    await respuesta.llega(contesta)
    entraBerta('fonda')
    await abre()
    expect(lee(boton)).not.toMatch(deAna)
    await toca(boton, DIA); await toca(boton, '10:00')
    expect((en(boton).getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('')
    localStorage.clear()
  })

  it('Ana reserva con su cuenta y cierra; Berta entra en otra pestaña y abre la ventana: su formulario no dice «Reservando como Ana» (r9 #3)', async () => {
    conAna('fonda')
    const { boton, abre, fuera } = await elBoton('fonda')
    await toca(boton, DIA); await toca(boton, '10:00')
    expect(lee(boton)).toContain('Reservando como Ana')
    await toca(boton, 'Reservar mesa'); await pasaElDobleToque(); await fuera()
    entraBerta('fonda')
    await abre(); await toca(boton, DIA); await toca(boton, '10:00')
    expect(lee(boton)).not.toMatch(/Ana|ana@ejemplo/)
    state.clearCustomerSession('fonda'); localStorage.clear()
  })

  it.each([
    ['de invitada', false],
    ['con su cuenta', true],
  ])('Ana reserva %s y se pierde la respuesta; Berta entra en otra pestaña, Ana vuelve a tocar y cierra: Berta no ve la de Ana ni sus datos (r10 #1)', async (_caso, cuenta) => {
    if (cuenta) conAna('fonda')
    const otra = tarda<any>()
    vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(otra.promesa)
    const { boton, abre, fuera } = await elBoton('fonda')
    await toca(boton, DIA); await toca(boton, '10:00'); if (!cuenta) await datos(boton)
    await toca(boton, 'Reservar mesa')
    entraBerta('fonda')
    await toca(boton, 'Reservar mesa'); await fuera(); await otra.llega(HECHA)
    await abre()
    expect(lee(boton)).not.toMatch(/Gracias por tu reserva|Cancelar|Reprogramar|Ana|ana@ejemplo/)
    await toca(boton, DIA); await toca(boton, '10:00')
    expect(lee(boton)).not.toMatch(/Ana|ana@ejemplo/)
    expect((en(boton).queryByLabelText(/Nombre/) as HTMLInputElement | null)?.value ?? '').toBe('')
    state.clearCustomerSession('fonda'); localStorage.clear()
  })

  it.each([['ya confirmada', false], ['a media reserva', true]])('Ana reserva con su cuenta en el recuadro, el sitio lo quita (%s), Berta entra en otra pestaña y el sitio lo vuelve a poner: no dice «Reservando como Ana» (r10 #3)', async (_caso, antes) => {
    conAna('fonda')
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa)
    const uno = await poner('fonda')
    await toca(uno, DIA); await toca(uno, '10:00'); await toca(uno, 'Reservar mesa')
    if (!antes) await respuesta.llega(HECHA)
    await quita(uno); entraBerta('fonda')
    const otro = await poner('fonda')
    if (antes) await respuesta.llega(HECHA)
    await toca(otro, DIA); await toca(otro, '10:00')
    expect(lee(otro)).not.toMatch(/Ana|ana@ejemplo/)
    state.clearCustomerSession('fonda'); localStorage.clear()
  })

  it.each(['el botón', 'el recuadro que el sitio vuelve a poner'])('Ana reserva con su cuenta y, antes de la respuesta, Berta entra en otra pestaña y abre %s: ni un dato de Ana, tampoco en los campos (r11 #1)', async donde => {
    conAna('fonda')
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa)
    let el: HTMLElement
    if (donde === 'el botón') {
      const { boton, abre, fuera } = await elBoton('fonda')
      await toca(boton, DIA); await toca(boton, '10:00'); await toca(boton, 'Reservar mesa'); await fuera()
      entraBerta('fonda'); await abre()
      el = boton
    } else {
      const uno = await poner('fonda')
      await toca(uno, DIA); await toca(uno, '10:00'); await toca(uno, 'Reservar mesa'); await quita(uno)
      entraBerta('fonda')
      el = await poner('fonda')
    }
    expect(lee(el)).not.toMatch(/Ana|ana@ejemplo|5512345678/)
    await respuesta.llega(HECHA)
    expect(lee(el)).not.toMatch(/Ana|ana@ejemplo|5512345678|Gracias por tu reserva/)
    state.clearCustomerSession('fonda'); localStorage.clear()
  })

  it.each([
    ['quedó', HECHA, /Gracias por tu reserva/],
    ['se perdió la respuesta', new TypeError('Failed to fetch'), /No supimos/],
    ['quedó, y había entrado en otra pestaña antes de abrir', HECHA, /Gracias por tu reserva/],
  ])('entró a su cuenta pero reserva de invitada, cierra mientras se manda y %s: al abrir ve cómo quedó la suya (r11 #2)', async (caso, contesta, ve) => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa.then(r => { if (r instanceof Error) throw r; return r }))
    const { boton, abre, fuera } = await elBoton('fonda')
    if (caso.includes('otra pestaña')) { await fuera(); entraBerta('fonda'); await abre() }
    else guardarSesion('fonda', laDeBerta()) // la guardó «Mi cuenta» de esta página, que no la toma hasta que toca «Seguir»
    await toca(boton, DIA); await toca(boton, '10:00'); await escribe(boton, /Nombre/, 'Berta'); await escribe(boton, /Teléfono/, '5587654321')
    await toca(boton, 'Reservar mesa'); await fuera(); await respuesta.llega(contesta)
    await abre()
    expect(lee(boton)).toMatch(ve)
    localStorage.clear()
  })

  it('Ana sale de su cuenta en esta misma página, reserva de invitada y cierra mientras se manda: al abrir ve la suya', async () => {
    conAna('fonda')
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa)
    const { boton, abre, fuera } = await elBoton('fonda')
    await act(async () => state.clearCustomerSession('fonda')); await flush()
    await toca(boton, DIA); await toca(boton, '10:00'); await datos(boton)
    await toca(boton, 'Reservar mesa'); await fuera(); await respuesta.llega(HECHA)
    await abre()
    expect(lee(boton)).toMatch(/Gracias por tu reserva/)
    localStorage.clear()
  })

  // La reserva es de quien estaba al ABRIR la ventana: lo que otra pestaña guarde después no la cambia de dueña.
  it.each([
    ['mesa', 'la respuesta se pierde', false], ['mesa', 'queda', true], ['clase', 'la respuesta se pierde', false], ['clase', 'queda', true],
  ])('Ana llena de invitada su %s, Berta entra en otra pestaña, Ana la manda y %s; cierra y Berta abre: ni un dato de Ana (r12 #2)', async (que, _caso, queda) => {
    const venue = que === 'mesa' ? 'fonda' : 'estudio'
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValueOnce(respuesta.promesa.then(r => { if (r instanceof Error) throw r; return r }))
    const { boton, abre, fuera } = await elBoton(venue)
    if (que === 'mesa') { await toca(boton, DIA); await toca(boton, '10:00') } else await apartaLaClase(boton)
    await datos(boton)
    entraBerta(venue)
    await toca(boton, que === 'mesa' ? 'Reservar mesa' : 'Confirmar reserva')
    if (queda) await fuera()
    await respuesta.llega(queda ? HECHA : new TypeError('Failed to fetch'))
    if (!queda) await fuera()
    await abre()
    expect(lee(boton)).not.toMatch(DE_ANA)
    localStorage.clear()
  })

  it.each([['antes', true], ['después', false]])('Ana aparta una clase de invitada y se pierde la respuesta; Berta entra en otra pestaña, Ana toca «Intentar de nuevo» y cierra; Berta abre %s de la respuesta: ni un dato de Ana (r12 #1)', async (_caso, antes) => {
    const otra = tarda<any>()
    vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockReturnValueOnce(otra.promesa)
    const { boton, abre, fuera } = await elBoton('estudio')
    await apartaLaClase(boton); await datos(boton); await toca(boton, 'Confirmar reserva')
    entraBerta('estudio')
    await toca(boton, 'Intentar de nuevo'); await fuera()
    if (!antes) await otra.llega(HECHA)
    await abre()
    expect(lee(boton)).not.toMatch(DE_ANA)
    if (antes) await otra.llega(HECHA)
    expect(lee(boton)).not.toMatch(DE_ANA)
    localStorage.clear()
  })

  it('Ana dejó su cuenta en el recuadro de la página; Berta entra en otra pestaña y abre el botón «Reservar»: no dice «Reservando como Ana» (r10 #3)', async () => {
    conAna('fonda')
    await poner('fonda'); entraBerta('fonda')
    const { boton } = await elBoton('fonda')
    await toca(boton, DIA); await toca(boton, '10:00')
    expect(lee(boton)).not.toMatch(/Ana|ana@ejemplo/)
    state.clearCustomerSession('fonda'); localStorage.clear()
  })

  it('dos botones «Reservar» en la página: se pierde la respuesta, cierra y toca el OTRO: es la misma reserva, no una segunda', async () => {
    numeros()
    vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const uno = await elBoton('fonda')
    await toca(uno.boton, DIA); await toca(uno.boton, '10:00'); await datos(uno.boton); await toca(uno.boton, 'Reservar mesa'); await uno.fuera()
    const dos = await elBoton('fonda') // lo toca
    expect([seVe(uno.boton), seVe(dos.boton)]).toEqual([true, false])
    expect(lee(uno.boton)).toContain('No supimos si tu reserva quedó')
    await toca(uno.boton, 'Reservar mesa')
    const mandados = vi.mocked(api.createReservation).mock.calls.map(([, r]) => (r as any).holdIdSinConfirmar)
    expect(mandados).toEqual([mandados[0], mandados[0]])
    await pasaElDobleToque(); await uno.fuera(); await dos.abre()
    expect([seVe(uno.boton), seVe(dos.boton)]).toEqual([false, true]) // ya se sabe cómo quedó: cada uno abre la suya
  })

  it('… y si el sitio ya quitó ese botón, o está en un menú cerrado, el otro abre la suya', async () => {
    for (const pasa of [async (b: Element) => quita(b), async (b: Element) => { (b as any).checkVisibility = () => false }]) {
      vi.mocked(api.createReservation).mockRejectedValueOnce(new TypeError('Failed to fetch'))
      const uno = await elBoton('fonda')
      await elige(uno.boton, 6); await toca(uno.boton, DIA); await toca(uno.boton, '10:00'); await datos(uno.boton); await toca(uno.boton, 'Reservar mesa'); await uno.fuera()
      await pasa(uno.boton)
      const dos = await elBoton('fonda')
      expect(seVe(dos.boton)).toBe(true)
      // La de antes ya no se puede ver: ésta empieza de cero, no con sus 6 personas y su hora a medias (r9 #7).
      expect((en(dos.boton).getByRole('combobox') as HTMLSelectElement).value).toBe('2')
      expect(en(dos.boton).getByRole('button', { name: DIA })).toBeTruthy()
      expect(state.selectedSlot.value).toBeNull()
      await act(async () => { document.body.innerHTML = '' }); await flush()
    }
  })

  it('al abrirla otra vez la ve desde arriba, no a media confirmación', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const { boton, abre, fuera } = await conBoton()
    const hoja = boton.shadowRoot!.querySelector('.avq-animate-scale')!
    await toca(boton, 'Reserva cita'); hoja.scrollTop = 400; await fuera()
    await respuesta.llega(HECHA); await abre()
    expect(hoja.isConnected && hoja.scrollTop).toBe(0)
  })

  it.each([
    ['con pago: la lleva a pagar y guarda cómo retomarlo', { ...HECHA, status: 'PENDING', checkoutUrl: '#pagar' }],
    ['sin pago: el sitio se entera', HECHA],
  ])('con su cuenta aparta una clase en el recuadro y el sitio lo quita antes de la respuesta · %s (hz:dfe25992:D39)', async (_caso, contesta) => {
    conAna('estudio')
    const respuesta = tarda<any>(), avisos: any[] = []
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const el = await poner('estudio', { 'flow-type': 'classes' })
    el.addEventListener('avoqado:confirmed', e => avisos.push((e as CustomEvent).detail))
    await apartaLaClase(el); await toca(el, 'Confirmar reserva'); await quita(el)
    await respuesta.llega(contesta)
    if ('checkoutUrl' in contesta) {
      expect(window.location.hash).toBe('#pagar')
      expect(JSON.stringify({ ...sessionStorage })).toContain('new-a')
    } else expect(avisos).toEqual([expect.objectContaining({ confirmationCode: 'NEW-A' })])
    state.clearCustomerSession('estudio')
  })

  it.each([['con su cuenta', true], ['de invitada', false]])('manda una clase por aprobar %s y el sitio mueve el recuadro antes de la respuesta: no lee «Confirmada» (r9 #5)', async (_caso, cuenta) => {
    if (cuenta) conAna('estudio')
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const antes = await poner('estudio', { 'flow-type': 'classes' })
    await apartaLaClase(antes); if (!cuenta) await datos(antes)
    await toca(antes, 'Confirmar reserva'); await quita(antes)
    const el = await poner('estudio', { 'flow-type': 'classes' })
    await respuesta.llega({ ...HECHA, status: 'PENDING' })
    expect(lee(el)).toContain('espera la aprobación')
    expect(lee(el)).not.toMatch(/Confirmada/i)
    state.clearCustomerSession('estudio')
  })

  it('… pero si mientras tanto salió de su cuenta, no lleva a pagar a quien sigue ahí', async () => {
    conAna('estudio')
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const el = await poner('estudio', { 'flow-type': 'classes' })
    await apartaLaClase(el); await toca(el, 'Confirmar reserva'); await quita(el)
    localStorage.clear(); sessionStorage.clear()
    await respuesta.llega({ ...HECHA, status: 'PENDING', checkoutUrl: '#pagar' })
    expect(window.location.hash).toBe('')
    state.clearCustomerSession('estudio')
  })

  it('el sitio cambia de negocio a media reserva, la ficha del nuevo falla y luego contesta la de antes: queda «Intentar de Nuevo» (r8 #4)', async () => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa)
    const el = await poner('clinica')
    await toca(el, DIA); await toca(el, /10:00/); await datos(el); await toca(el, 'Reserva cita')
    vi.mocked(api.getVenueInfo).mockRejectedValue(new TypeError('sin red'))
    await cambia(el, 'fonda')
    await respuesta.llega(HECHA)
    vi.mocked(api.getVenueInfo).mockImplementation(async slug => structuredClone(fichas[slug]))
    await toca(el, 'Intentar de Nuevo')
    expect(lee(el)).toContain('La Fonda')
    expect(en(el).getByRole('button', { name: DIA })).toBeTruthy()
  })

  it.each([
    ['quedó', HECHA, 'Gracias por tu reserva'],
    ['se perdió la respuesta', new TypeError('Failed to fetch'), 'oct 2026'],
  ])('el sitio quita el recuadro a media reserva y lo vuelve a poner (%s): espera la respuesta y nunca se queda en «Reservando...»', async (_caso, contesta, dice) => {
    const respuesta = tarda<any>()
    vi.mocked(api.createReservation).mockReturnValue(respuesta.promesa.then(r => { if (r instanceof Error) throw r; return r }))
    const antes = await poner('clinica')
    await toca(antes, DIA); await toca(antes, /10:00/); await datos(antes); await toca(antes, 'Reserva cita')
    await quita(antes)
    const el = await poner('clinica')
    await respuesta.llega(contesta)
    expect(lee(el)).toContain(dice)
    expect(lee(el)).not.toContain('Reservando')
    if (contesta instanceof Error) { await toca(el, DIA); await toca(el, /10:00/); await datos(el); await toca(el, 'Reserva cita') }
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
