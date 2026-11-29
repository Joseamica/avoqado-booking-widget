import { h } from 'preact'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GuestInfoForm } from './GuestInfoForm'
import { createT } from '../i18n'
import type { PublicVenueInfo } from '../types'

afterEach(cleanup)

const negocio = {
  slug: 'un-estudio', name: 'Un Estudio', type: 'FITNESS', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', primaryColor: null, products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true },
} as unknown as PublicVenueInfo

function pintar() {
  const onSubmit = vi.fn()
  render(<GuestInfoForm venueInfo={negocio} onSubmit={onSubmit} isSubmitting={false} t={createT('es')} hidePartySize />)
  return { onSubmit, telefono: document.getElementById('avq-phone') as HTMLInputElement }
}

// Founder 28-nov: «que permita números nada más el teléfono».
describe('Teléfono: sólo números', () => {
  it('las letras no entran; el celular abre el teclado de teléfono', () => {
    const { telefono } = pintar()
    expect(telefono.getAttribute('inputmode')).toBe('tel')
    fireEvent.input(telefono, { target: { value: 'we55 32ab02-0146' } })
    expect(telefono.value).toBe('5532020146')
  })

  it('un «+» sólo al principio (lada)', () => {
    const { telefono } = pintar()
    fireEvent.input(telefono, { target: { value: '+52+55 3202 0146' } })
    expect(telefono.value).toBe('+525532020146')
  })

  it('con menos de 10 dígitos no se manda y lo dice', () => {
    const { telefono, onSubmit } = pintar()
    fireEvent.input(telefono, { target: { value: '55320' } })
    fireEvent.input(document.getElementById('avq-name') as HTMLInputElement, { target: { value: 'Ana' } })
    fireEvent.submit(telefono.closest('form')!)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText('Escribe un teléfono de 10 dígitos')).toBeTruthy()
  })
})
