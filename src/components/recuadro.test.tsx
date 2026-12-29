// hz:a71fa74a:D12 — dentro de un recuadro (iframe) en el sitio del negocio no se puede pagar, ni recordar a la clienta, ni mover la página
// de afuera. Ahí sólo elige: tocar un servicio, una clase, «Mi cuenta» o «Comprar» abre la página del negocio, ya en eso, en otra pestaña.
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/booking'
import * as state from '../state/booking'
import type { Product, PublicVenueInfo, WidgetProps } from '../types'
import { BookingFlow } from './BookingFlow'

vi.mock('../api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(), getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(),
  getAvailability: vi.fn(), getClassSessionsRange: vi.fn(), createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(),
  holdReleaseUrl: vi.fn(), getMisReservasDeClase: vi.fn(), createPackCheckout: vi.fn(), esAndroid: () => false,
  nuevoNumeroDeApartado: vi.fn(() => 'c'.padEnd(25, '0')), cotizarCita: vi.fn(() => Promise.reject(new Error('sin cotizar'))),
}))

const servicio = (id: string, name: string): Product =>
  ({ id, name, price: 500, duration: 60, eventCapacity: null, type: 'APPOINTMENTS_SERVICE' }) as Product
const lagree = { ...servicio('class-a', 'Lagree'), type: 'CLASS' } as Product
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null, timezone: 'America/Mexico_City', canCharge: false,
  products: [servicio('service-a', 'Corte'), servicio('service-b', 'Tinte')],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true },
}
const clase = {
  startsAt: '2026-10-08T17:00:00Z', endsAt: '2026-10-08T17:50:00Z', available: true, classSessionId: 'session-lagree', productId: 'class-a',
  productName: 'Lagree', remaining: 8, capacity: 10, enrolled: 2,
}
const PAQUETE = { id: 'pack-a', name: 'Paquete 8', price: 900, currency: 'MXN', validityDays: 30, items: [{ quantity: 8, product: { id: 'service-a', name: 'Corte', type: 'APPOINTMENTS_SERVICE' } }] }

async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
const abrir = vi.fn()
let hora = Date.parse('2026-10-06T18:00:00Z')
/** `window.top` no se puede cambiar en jsdom: se cambia `self`, que da lo mismo (`self !== top`). */
const enUnIframe = () => vi.stubGlobal('self', {})

async function montar(info: PublicVenueInfo, extra: Partial<WidgetProps> = {}) {
  vi.mocked(api.getVenueInfo).mockResolvedValue(info)
  const host = document.body.appendChild(document.createElement('avoqado-booking'))
  if (extra.showIdentity) host.setAttribute('show-identity', 'true')
  const p: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'unified', hostElement: host, ...extra }
  render(<BookingFlow props={p} />); await flush()
  return host
}
const toca = async (nombre: string | RegExp) => { fireEvent.click(screen.getByRole('button', { name: nombre })); await flush() }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(hora += 60_000); vi.resetAllMocks()
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/embed?venue=studio-a')
  state.resetBooking(venue); state.venueInfo.value = null; state.flowType.value = 'unified'; state.showPortal.value = false
  state.creditPacks.value = []; state.creditPacksLoaded.value = false; state.hayClasesProximas.value = null; state.toastMessage.value = null
  vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [clase] })
  vi.stubGlobal('open', abrir); abrir.mockReturnValue({})
})
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('la reserva pegada en un recuadro', () => {
  it('tocar un servicio abre la página del negocio ya en él, en otra pestaña, y la lista se queda como estaba', async () => {
    enUnIframe(); await montar(venue)
    await toca(/Corte/)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/appointments/services/service-a', '_blank')
    expect(screen.getByRole('button', { name: /Tinte/ })).toBeTruthy()
  })

  it('con un solo servicio también enseña la lista: sin ella no habría qué tocar', async () => {
    enUnIframe(); await montar({ ...venue, products: [venue.products[0]] })
    await toca(/Corte/)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/appointments/services/service-a', '_blank')
  })

  it('no enseña el resumen vacío con «Siguiente» en gris', async () => {
    enUnIframe(); await montar(venue)
    expect(screen.queryByRole('button', { name: 'Siguiente' })).toBeNull()
  })

  it('tocar una clase abre su liga', async () => {
    enUnIframe(); await montar({ ...venue, products: [lagree] })
    await toca(/Lagree.*11:00/)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/classes?clase=session-lagree', '_blank')
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
  })

  it('«Mi cuenta» y «Comprar» también salen, en el idioma del recuadro', async () => {
    enUnIframe(); vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE] as any)
    await montar({ ...venue, canCharge: true }, { locale: 'en' })
    await toca('My account')
    expect(abrir).toHaveBeenLastCalledWith('https://book.avoqado.io/studio-a?locale=en#cuenta', '_blank')
    expect(state.showPortal.value).toBe(false)
    vi.advanceTimersByTime(2000)
    fireEvent.click(screen.getByRole('tab', { name: 'Buy packs' })); await flush(); await toca('Buy')
    expect(abrir).toHaveBeenLastCalledWith('https://book.avoqado.io/studio-a?locale=en#packs', '_blank')
  })

  it('quien pegó en el recuadro la liga de su página, en vez del código, tampoco puede cobrar ahí: también sale', async () => {
    enUnIframe(); vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://dashboard.avoqado.io.otro.example/')
    const host = await montar(venue, { showIdentity: true }); await toca(/Corte/)
    expect(abrir).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    await act(async () => { host.dispatchEvent(new CustomEvent('_avq_show_account')) }) // «Mi cuenta» de la barra de su página
    expect(abrir).toHaveBeenLastCalledWith('https://book.avoqado.io/studio-a#cuenta', '_blank')
    expect(state.showPortal.value).toBe(false)
  })

  it.each(['dermédica', 'derm%C3%A9dica'])('un negocio con acento en su liga (%s): la misma dirección, sin codificarla dos veces', async slug => {
    enUnIframe(); await montar(venue, { venue: slug }); await toca(/Corte/)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/derm%C3%A9dica/appointments/services/service-a', '_blank')
  })

  it('doble toque: una sola pestaña', async () => {
    enUnIframe(); await montar(venue)
    await toca(/Corte/); await toca(/Corte/)
    expect(abrir).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /Tinte/ })).toBeTruthy()
  })

  it('quien pegó la liga de un solo servicio: «Añadir» sale a su página, porque adentro no podría pagar', async () => {
    window.history.replaceState({}, '', '/studio-a/appointments/services/service-a')
    enUnIframe(); await montar(venue, { showIdentity: true, flowType: 'appointments' }); await toca(/Añadir/)
    expect(abrir).toHaveBeenCalledExactlyOnceWith('https://book.avoqado.io/studio-a/appointments/services/service-a', '_blank')
    expect(screen.getByRole('button', { name: /Añadir/ })).toBeTruthy()
  })

  it('y si su sitio no deja abrir nada, «Añadir» lo agrega ahí mismo, como hoy', async () => {
    window.history.replaceState({}, '', '/studio-a/appointments/services/service-a')
    enUnIframe(); abrir.mockReturnValue(null)
    vi.stubGlobal('top', { get location(): Location { throw new DOMException('', 'SecurityError') } })
    await montar(venue, { showIdentity: true, flowType: 'appointments' }); await toca(/Añadir/)
    expect(state.selectedProducts.value.map(p => p.id)).toEqual(['service-a'])
  })

  it('si el sitio no deja abrir pestañas ni moverse, sigue adentro como siempre: nunca un toque muerto', async () => {
    enUnIframe(); abrir.mockReturnValue(null)
    vi.stubGlobal('top', { get location(): Location { throw new DOMException('', 'SecurityError') } })
    await montar(venue); await toca(/Corte/)
    expect(screen.getByRole('button', { name: /Añadir/ })).toBeTruthy()
  })
})

// hz:dfe25992:D19: la raíz (App) ya pone el color de la marca ajustado para que se lea; ponerlo otra vez aquí, tal cual, lo tapaba.
it('el color de la marca no se vuelve a poner sin ajustar dentro del widget', async () => {
  await montar({ ...venue, primaryColor: '#cda2a2', branding: { ...state.DEFAULT_BRANDING, accentColor: '#cda2a2' } })
  expect(document.querySelector('[style*="--avq-accent:"], [style*="--avq-accent :"]')).toBeNull()
})

describe('fuera de un recuadro nada cambia', () => {
  it('con el código HTML, tocar un servicio se queda en el sitio', async () => {
    await montar(venue); await toca(/Corte/)
    expect(abrir).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Añadir/ })).toBeTruthy()
  })

  it('la vista previa del panel enseña la página tal cual', async () => {
    enUnIframe(); vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://dashboard.avoqado.io/')
    await montar(venue, { showIdentity: true }); await toca(/Corte/)
    expect(abrir).not.toHaveBeenCalled()
  })
})

// Tocar el nombre del negocio dentro de la vista previa recarga la página ahí mismo: `referrer` ya es la suya, y la de arriba sigue siendo el panel.
describe('después de tocar una liga adentro del recuadro', () => {
  const arriba = (origen: string) => {
    enUnIframe(); vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://book.avoqado.io/studio-a')
    Object.defineProperty(window.location, 'ancestorOrigins', { value: [origen], configurable: true })
  }
  afterEach(() => { delete (window.location as any).ancestorOrigins })

  it.each(['https://dashboardv2.avoqado.io', 'https://dashboard.avoqado.io'])('la vista previa del panel (%s) sigue enseñando la página tal cual', async origen => {
    arriba(origen); await montar(venue, { showIdentity: true }); await toca(/Corte/)
    expect(abrir).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Añadir/ })).toBeTruthy()
  })

  it.each(['https://sitio.example', 'https://dashboard.avoqado.io.otro.example'])('en el sitio de otro (%s) sigue abriendo la página del negocio', async origen => {
    arriba(origen); await montar(venue, { showIdentity: true }); await toca(/Corte/)
    expect(abrir).toHaveBeenCalledTimes(1)
  })
})

describe('la liga de un servicio en la página del negocio', () => {
  it('si es el único, no hay ficha que abrir: su día, con la identidad del negocio arriba', async () => {
    window.history.replaceState({}, '', '/studio-a/appointments/services/service-a')
    await montar({ ...venue, products: [venue.products[0]] }, { showIdentity: true, hideVenueHeader: true, flowType: 'appointments' })
    expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Studio A' })).toBeTruthy()
    expect(window.location.pathname).toBe('/studio-a/appointments')
  })
})

describe('la liga de una clase (?clase=) en la página del negocio', () => {
  const enSuPagina = (liga: string) => { window.history.replaceState({}, '', liga); return montar({ ...venue, products: [lagree] }, { showIdentity: true, flowType: 'classes' }) }

  it('abre esa clase, buscándola en los 60 días, y limpia la barra', async () => {
    await enSuPagina('/studio-a/classes?clase=session-lagree&locale=es')
    expect(api.getClassSessionsRange).toHaveBeenCalledWith('studio-a', { dateFrom: '2026-10-06', dateTo: '2026-12-05' })
    expect(screen.queryByRole('button', { name: /Lagree.*11:00/ })).toBeNull()
    expect(document.body.textContent).toContain('Lagree')
    expect(window.location.pathname + window.location.search).toBe('/studio-a/classes?locale=es')
  })

  it('si se llenó en el camino, abre esa clase y ahí lo dice', async () => {
    vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-12-05', slots: [{ ...clase, available: false, remaining: 0, enrolled: 10 }] })
    await enSuPagina('/studio-a/classes?clase=session-lagree')
    expect((screen.getByRole('button', { name: 'Reservar' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('si la clase ya no está, lo dice y enseña el horario', async () => {
    await enSuPagina('/studio-a/classes?clase=otra')
    expect(state.toastMessage.value?.text).toBe('Esa clase ya no está disponible')
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
  })

  it('en el sitio de otro negocio, un «?clase=» suyo no es nuestro', async () => {
    window.history.replaceState({}, '', '/horario?clase=session-lagree'); await montar({ ...venue, products: [lagree] })
    expect(screen.getByRole('button', { name: /Lagree.*11:00/ })).toBeTruthy()
    expect(window.location.search).toBe('?clase=session-lagree')
  })
})
