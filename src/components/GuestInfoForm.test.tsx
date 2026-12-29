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

// hz:a71fa74a:D9: en el celular el botón va abajo y los campos arriba, fuera de la vista: parecía que el botón no servía.
describe('Falta un dato: la vista y el foco van al primer campo con error', () => {
  it('teléfono, luego nombre; con todo completo no se mueve nada', () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    try {
      const { telefono, onSubmit } = pintar()
      const nombre = document.getElementById('avq-name') as HTMLInputElement
      const form = telefono.closest('form')!
      fireEvent.submit(form)
      expect(document.activeElement).toBe(telefono)
      expect(scroll.mock.contexts).toEqual([telefono])
      expect(scroll).toHaveBeenLastCalledWith({ block: 'center', behavior: 'instant' })
      fireEvent.input(telefono, { target: { value: '5512345678' } })
      fireEvent.submit(form)
      expect(document.activeElement).toBe(nombre)
      expect(scroll.mock.contexts).toEqual([telefono, nombre])
      expect(onSubmit).not.toHaveBeenCalled()
      fireEvent.input(nombre, { target: { value: 'Ana' } })
      fireEvent.submit(form)
      expect(onSubmit).toHaveBeenCalledTimes(1)
      expect(scroll).toHaveBeenCalledTimes(2)
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('personas en 0: no había ningún aviso; el foco va a ese campo', () => {
    render(<GuestInfoForm venueInfo={negocio} onSubmit={vi.fn()} isSubmitting={false} t={createT('es')} />)
    const campo = (id: string) => document.getElementById(id) as HTMLInputElement
    fireEvent.input(campo('avq-phone'), { target: { value: '5512345678' } })
    fireEvent.input(campo('avq-name'), { target: { value: 'Ana' } })
    fireEvent.input(campo('avq-party'), { target: { value: '0' } })
    fireEvent.submit(campo('avq-party').closest('form')!)
    expect(document.activeElement).toBe(campo('avq-party'))
  })
})

// hz:341cde6e:D1 (Codex r20 #3): escribió como invitada, volvió a elegir hora y entró con otra cuenta: veía el correo de la cuenta y se mandaba el que escribió.
it('con su cuenta abierta manda el contacto que ve, no el que escribió antes', () => {
  const onSubmit = vi.fn()
  const { container } = render(<GuestInfoForm venueInfo={negocio} onSubmit={onSubmit} isSubmitting={false} t={createT('es')} hidePartySize
    initialData={{ guestName: 'Ana', guestPhone: '5511111111', guestEmail: 'ana@ejemplo.mx' }}
    loggedInCustomer={{ id: 'c9', firstName: 'Bea', lastName: null, email: 'bea@ejemplo.mx', phone: '5522222222' } as any} />)
  expect(container.textContent).toContain('bea@ejemplo.mx')
  fireEvent.submit(container.querySelector('form')!)
  expect(onSubmit.mock.calls[0][0]).toMatchObject({ guestPhone: '5522222222', guestEmail: 'bea@ejemplo.mx' })
  expect(container.textContent).toContain(`Reservando como ${onSubmit.mock.calls[0][0].guestName}`)
})
