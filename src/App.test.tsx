import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import * as api from './api/booking'
import { apiError, paquetePagadoEn, venueInfo } from './state/booking'
import type { PublicVenueInfo, WidgetProps } from './types'

vi.mock('./api/booking', async importOriginal => ({
  ...(await importOriginal<typeof import('./api/booking')>()), getVenueInfo: vi.fn(), getCreditPacks: vi.fn(async () => []),
}))

// hz:0e9fdf20:D1: el chat sale de la misma lectura del negocio que la página repite con «Intentar de Nuevo». Negocio que sólo tiene
// teléfono: el SERVIDOR no recibe mensajes por él.
const negocio: PublicVenueInfo = {
  slug: 'estetica', name: 'Estética', type: 'SALON', logo: null, address: null, phone: '5500000000', timezone: 'America/Mexico_City',
  products: [], publicBooking: { enabled: true, requireEmail: false, requirePhone: true }, chat: { mode: 'WA_ME_FALLBACK', canMessage: true },
}
const flush = () => act(async () => { for (let i = 0; i < 16; i++) await Promise.resolve() })
const avisos: unknown[] = []
const alAviso = (e: Event) => { avisos.push((e as CustomEvent).detail) }
async function abrir() {
  const props: WidgetProps = { venue: 'estetica', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
  render(<App {...props} />); await flush()
}

beforeEach(() => {
  localStorage.clear(); venueInfo.value = null; apiError.value = null; paquetePagadoEn.value = null; avisos.length = 0
  window.addEventListener('avoqado:chat-availability', alAviso)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.removeEventListener('avoqado:chat-availability', alAviso) })

it('falla la lectura del negocio y toca «Intentar de Nuevo»: el chat regresa con ella y abre WhatsApp', async () => {
  vi.mocked(api.getVenueInfo).mockRejectedValue(new TypeError('offline'))
  await abrir()
  expect(avisos).toEqual([])
  vi.mocked(api.getVenueInfo).mockResolvedValue(negocio)
  fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush()
  expect(avisos).toEqual([{ canMessage: true, porWhatsApp: true }])
  const open = vi.spyOn(window, 'open').mockReturnValue(null)
  fireEvent.click(screen.getByRole('button', { name: 'Escríbenos por WhatsApp' })); await flush()
  expect(String(open.mock.calls[0]?.[0])).toContain('https://wa.me/525500000000')
  expect(screen.queryByRole('dialog')).toBeNull()
})

it.each([
  ['sin haber leído el negocio no dice que no tiene WhatsApp', () => Promise.reject(new TypeError('offline')), 'No pudimos enviar tu mensaje. Intenta de nuevo.'],
  ['leído y sin teléfono sí lo dice, como hoy', () => Promise.resolve({ ...negocio, phone: null }), 'El negocio todavía no tiene WhatsApp configurado. Intenta más tarde.'],
])('manda el formulario y el SERVIDOR no recibe mensajes: %s', async (_caso, lectura, texto) => {
  vi.mocked(api.getVenueInfo).mockImplementation(lectura)
  await abrir()
  fireEvent.click(screen.getByRole('button', { name: 'Envíanos un mensaje' })); await flush()
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'venue_not_available' }, { status: 409 })))
  fireEvent.input(screen.getByLabelText('Nombre'), { target: { value: 'Ana' } })
  fireEvent.input(screen.getByLabelText('Mensaje'), { target: { value: 'Hola, una duda' } })
  fireEvent.submit(screen.getByLabelText('Mensaje').closest('form')!); await flush()
  expect(document.querySelector('.avq-chat-error')?.textContent).toBe(texto)
})

// hz:8c06746c:D2: el aviso flotante duraba 4 s y después nada decía que la compra del paquete quedó.
const RECIBIDO = '¡Listo! Recibimos tu pago: los créditos quedan en la cuenta con la que pagaste.'
it('vuelve de pagar un paquete: el aviso sale desde que carga, sigue después de 4 s y se quita al cerrarlo', async () => {
  vi.useFakeTimers()
  try {
    window.history.replaceState({}, '', '/estetica?avq_credits=success')
    let contesta: (n: PublicVenueInfo) => void = () => {}
    vi.mocked(api.getVenueInfo).mockReturnValue(new Promise(si => { contesta = si }))
    await abrir()
    expect(screen.getByText(RECIBIDO)).toBeTruthy() // con la red lenta, también mientras carga
    await act(async () => { contesta(negocio) }); await flush()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1) // sin repetirlo en el flotante
    expect(window.location.search).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }))
    expect(screen.queryByText(RECIBIDO)).toBeNull()
  } finally { vi.useRealTimers() }
})

it('vuelve de pagar y la página no carga: el aviso está junto al error, y sigue al reintentar', async () => {
  window.history.replaceState({}, '', '/estetica?avq_credits=success')
  vi.mocked(api.getVenueInfo).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(negocio)
  await abrir()
  expect(screen.getByText(RECIBIDO)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush()
  expect(screen.getByText(RECIBIDO)).toBeTruthy()
})

it.each([
  ['cancela el pago', '?avq_credits=cancel', 'estetica'], ['entra sin venir de pagar', '', 'estetica'], ['pagó en otro negocio de la misma página', '', 'otro'],
])('%s: sin aviso de pago recibido', async (_caso, busca, pagadoEn) => {
  window.history.replaceState({}, '', `/estetica${busca}`)
  if (pagadoEn !== 'estetica') paquetePagadoEn.value = { venue: pagadoEn, cliente: null }
  vi.mocked(api.getVenueInfo).mockResolvedValue(negocio)
  await abrir()
  expect(screen.queryByText(RECIBIDO)).toBeNull()
})

it('en la ventana del botón «Reservar» no sale otra vez el aviso de las reservas de abajo', async () => {
  paquetePagadoEn.value = { venue: 'estetica', cliente: null }
  vi.mocked(api.getVenueInfo).mockResolvedValue(negocio)
  render(<App venue="estetica" locale="es" theme="light" mode="inline" flowType="appointments" enVentana hostElement={document.createElement('div')} />); await flush()
  expect(screen.queryByText(RECIBIDO)).toBeNull()
})

it('lo de arriba crece al cargar y empuja el aviso: se vuelve a ver; si ella ya se movió, la página no se mueve sola', async () => {
  let crece = () => {}
  vi.stubGlobal('ResizeObserver', class { vivo = true; constructor(f: () => void) { crece = () => { if (this.vivo) f() } } observe() {} disconnect() { this.vivo = false } })
  const ver = vi.fn(); const antes = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = ver
  const medidas = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as any) // jsdom no mide
  try {
    window.history.replaceState({}, '', '/estetica?avq_credits=success')
    vi.mocked(api.getVenueInfo).mockResolvedValue(negocio)
    await abrir()
    const alSalir = ver.mock.calls.length; expect(alSalir).toBeGreaterThan(0)
    crece(); expect(ver).toHaveBeenCalledTimes(alSalir + 1)
    medidas.mockReturnValue([] as any); crece(); expect(ver).toHaveBeenCalledTimes(alSalir + 1) // el sitio la escondió (codex r3 #7)
    medidas.mockReturnValue([{}] as any); fireEvent.wheel(window); crece(); expect(ver).toHaveBeenCalledTimes(alSalir + 1)
  } finally { medidas.mockRestore(); Element.prototype.scrollIntoView = antes }
})
