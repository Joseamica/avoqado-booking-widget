import { h } from 'preact'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VenueChatModal, enlaceDeWhatsApp } from './VenueChatModal'
import { saveSession } from '../state/venueChatSession'

// Founder 28-nov: «Escríbenos» abre el WhatsApp de la clienta con el negocio (wa.me). El formulario queda sólo para el
// negocio sin teléfono.
const abrir = () => act(() => { window.dispatchEvent(new CustomEvent('avoqado:open-chat')) })

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear() })

describe('Escríbenos por WhatsApp', () => {
  it('con teléfono abre wa.me con un saludo ya escrito, y no el formulario', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<VenueChatModal venueSlug="un-estudio" venuePhone="+52 55 3202 0146" />)
    await abrir()
    expect(open).toHaveBeenCalledTimes(1)
    const url = String(open.mock.calls[0][0])
    expect(url.startsWith('https://wa.me/525532020146?text=')).toBe(true)
    expect(decodeURIComponent(url.split('text=')[1])).toContain('Hola')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('sin teléfono abre el formulario, que no dice «venue»', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<VenueChatModal venueSlug="un-estudio" venuePhone={null} />)
    await abrir()
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/venue/i)
  })

  it('el botón flotante dice «Escríbenos por WhatsApp» cuando hay teléfono', () => {
    render(<VenueChatModal venueSlug="un-estudio" venuePhone="5532020146" />)
    expect(screen.getByRole('button', { name: 'Escríbenos por WhatsApp' })).toBeTruthy()
  })

  it('con una plática ya guardada en la página, el botón dice «Envíanos un mensaje» y la retoma (codex r3 #5)', async () => {
    saveSession('un-estudio', { sessionId: 's1', accessToken: 'tok' } as any)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    render(<VenueChatModal venueSlug="un-estudio" venuePhone="5532020146" />)
    expect(screen.getByRole('button', { name: 'Envíanos un mensaje' })).toBeTruthy()
    await abrir()
    expect(open).not.toHaveBeenCalled()
  })

  it('el número: 10 dígitos de México llevan el 52; sin número no hay liga', () => {
    expect(enlaceDeWhatsApp('55 3202 0146', 'Hola')).toBe('https://wa.me/525532020146?text=Hola')
    expect(enlaceDeWhatsApp('+52 1 55 3202 0146', 'Hola')).toBe('https://wa.me/5215532020146?text=Hola')
    expect(enlaceDeWhatsApp('(55) 3202-0146 x448', 'Hola')).toBe('https://wa.me/525532020146?text=Hola')
    expect(enlaceDeWhatsApp('044 55 3202 0146', 'Hola')).toBe('https://wa.me/525532020146?text=Hola')
    expect(enlaceDeWhatsApp('00 1 631 294 9028', 'Hola')).toBe('https://wa.me/16312949028?text=Hola')
    expect(enlaceDeWhatsApp('55 3202 0146 #12', 'Hola')).toBe('https://wa.me/525532020146?text=Hola')
    expect(enlaceDeWhatsApp('00 47 2212 3456', 'Hola')).toBe('https://wa.me/4722123456?text=Hola')
    expect(enlaceDeWhatsApp('01 800 123 4567', 'Hola')).toBeNull()
    expect(enlaceDeWhatsApp(null, 'Hola')).toBeNull()
    expect(enlaceDeWhatsApp('123', 'Hola')).toBeNull()
  })
})
