import { h } from 'preact'
import { cleanup, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'
import { AppointmentSummarySidebar, duracionDeSesion } from './AppointmentSummarySidebar'
import { createT, fijarIdioma } from '../i18n'
import type { Product } from '../types'

afterEach(cleanup)
const products = [{ id: 's1', name: 'Corte', price: 500, duration: 60 } as Product]
const show = (taxes?: number) =>
  render(<AppointmentSummarySidebar products={products} totalPrice={500} totalDuration={60} showTotals subtotal={500} taxes={taxes} dueToday={0} dueAtVenue={500} t={createT('es')} />)

describe('«Impuestos» en el resumen de reservas (en México el precio ya incluye IVA)', () => {
  it('taxes={0}: no se muestra la fila', () => {
    show(0)
    expect(screen.queryByText('Impuestos')).toBeNull()
    expect(screen.getByText('Total')).toBeTruthy()
  })
  it('sin taxes: tampoco', () => {
    show()
    expect(screen.queryByText('Impuestos')).toBeNull()
  })
  it('con impuestos de verdad sí se muestra y suma al total', () => {
    show(80)
    expect(screen.getByText('Impuestos')).toBeTruthy()
    expect(screen.getByText('$580')).toBeTruthy()
  })
})

describe('Task 13 fix r1 #1: `sinPrecios` (una clase con `showPrices` apagado)', () => {
  it('no enseña precio, «Variable», totales ni «$0»', () => {
    const clase = [{ id: 'c1', name: 'Lagree', price: 325, duration: 50 } as Product]
    const { container } = render(<AppointmentSummarySidebar products={clase} totalPrice={null} totalDuration={50} sinPrecios t={createT('es')} />)
    expect(container.textContent).toContain('Lagree')
    expect(container.textContent).not.toMatch(/\$|Variable|A pagar|Total/)
  })
  it('sin la marca, citas sigue igual', () => {
    show(0)
    expect(screen.getByText('A pagar hoy')).toBeTruthy()
    expect(screen.getAllByText('$500').length).toBeGreaterThan(0)
  })
})

describe('Task 16: duración real de la sesión de una clase', () => {
  const slot = { startsAt: '2026-12-01T18:15:00.000Z', endsAt: '2026-12-01T19:05:00.000Z' }
  it('18:15–19:05 ⇒ 50 min, aunque el producto diga 60', () => {
    expect(duracionDeSesion(slot, 60)).toBe(50)
    const { container } = render(<AppointmentSummarySidebar products={products} totalPrice={null} totalDuration={duracionDeSesion(slot, 60)} sinPrecios t={createT('es')} />)
    expect(container.textContent).toContain('50 min')
    expect(container.textContent).not.toContain('1 h')
  })
  it('sin sesión o con fechas inválidas, cae a la duración de siempre', () => {
    expect(duracionDeSesion(null, 60)).toBe(60)
    expect(duracionDeSesion({ startsAt: 'x', endsAt: slot.endsAt }, 60)).toBe(60)
    expect(duracionDeSesion({ startsAt: slot.endsAt, endsAt: slot.startsAt }, 60)).toBe(60)
  })
})

describe('hz:24d26862:D3: la fecha del resumen sale en el idioma de la página', () => {
  afterEach(() => fijarIdioma('es'))
  it.each([['es', 'Martes, 1 de diciembre'], ['en', 'Tuesday, December 1']] as const)('%s', (idioma, fecha) => {
    fijarIdioma(idioma)
    const { container } = render(<AppointmentSummarySidebar products={products} totalPrice={500} totalDuration={60} selectedDate="2026-12-01" t={createT(idioma)} />)
    expect(container.textContent).toContain(fecha)
  })
})
