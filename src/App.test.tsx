import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import App from './App'
import * as api from './api/booking'
import { apiError, venueInfo } from './state/booking'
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
  localStorage.clear(); venueInfo.value = null; apiError.value = null; avisos.length = 0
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
