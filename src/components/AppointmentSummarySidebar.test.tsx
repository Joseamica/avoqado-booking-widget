import { h } from 'preact'
import { cleanup, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'
import { AppointmentSummarySidebar, duracionDeSesion } from './AppointmentSummarySidebar'
import { createT, fijarIdioma } from '../i18n'
import type { Product } from '../types'

afterEach(cleanup)
const products = [{ id: 's1', name: 'Corte', price: 500, duration: 60 } as Product]
const show = (taxes?: number) =>
  render(<AppointmentSummarySidebar timezone="America/Mexico_City" products={products} totalPrice={500} totalDuration={60} showTotals subtotal={500} taxes={taxes} dueToday={0} dueAtVenue={500} t={createT('es')} />)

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
    const { container } = render(<AppointmentSummarySidebar timezone="America/Mexico_City" products={clase} totalPrice={null} totalDuration={50} sinPrecios t={createT('es')} />)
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
    const { container } = render(<AppointmentSummarySidebar timezone="America/Mexico_City" products={products} totalPrice={null} totalDuration={duracionDeSesion(slot, 60)} sinPrecios t={createT('es')} />)
    expect(container.textContent).toContain('50 min')
    expect(container.textContent).not.toContain('1 h')
  })
  it('sin sesión o con fechas inválidas, cae a la duración de siempre', () => {
    expect(duracionDeSesion(null, 60)).toBe(60)
    expect(duracionDeSesion({ startsAt: 'x', endsAt: slot.endsAt }, 60)).toBe(60)
    expect(duracionDeSesion({ startsAt: slot.endsAt, endsAt: slot.startsAt }, 60)).toBe(60)
  })
})

// hz:dfe25992:D11: tocaba «21:30» y aquí leía la hora de su teléfono. Las pruebas corren con el reloj de CDMX; el negocio, en Cancún (+1 h).
describe('el horario es el del negocio, no el del teléfono', () => {
  const horario = (startsAt: string, idioma: 'es' | 'en' = 'es') => {
    const { container } = render(<AppointmentSummarySidebar products={products} totalPrice={500} totalDuration={60}
      selectedDate={null} selectedSlot={{ startsAt, endsAt: startsAt, available: true }} timezone="America/Cancun" t={createT(idioma)} />)
    return container.textContent
  }
  it('la misma hora que tocó', () => {
    expect(horario('2026-12-26T02:30:00.000Z')).toContain('Viernes, 25 de diciembre · 21:30')
  })
  it('y el mismo día, aunque en su teléfono todavía sea el anterior', () => {
    expect(horario('2026-12-26T05:30:00.000Z')).toContain('Sábado, 26 de diciembre · 00:30')
  })
  it('en la página en inglés, en inglés', () => {
    expect(horario('2026-12-26T02:30:00.000Z', 'en')).toContain('Friday, December 25 · 21:30')
  })
  it('en una clase en inglés, en 12 horas, como el horario donde la tocó', () => {
    const { container } = render(<AppointmentSummarySidebar products={[{ ...products[0], type: 'CLASS' }]} totalPrice={500} totalDuration={60}
      selectedSlot={{ startsAt: '2026-12-26T02:30:00.000Z', endsAt: '2026-12-26T03:30:00.000Z', available: true }} timezone="America/Cancun" t={createT('en')} />)
    expect(container.textContent!.replace(/\u202f/g, ' ')).toContain('Friday, December 25 · 9:30 PM')
  })
  it('con sólo el día elegido, ese día y en el idioma de la página', () => {
    const { container } = render(<AppointmentSummarySidebar products={products} totalPrice={500} totalDuration={60}
      selectedDate="2026-12-26" timezone="America/Cancun" t={createT('en')} />)
    expect(container.textContent).toContain('Saturday, December 26')
  })
})

describe('hz:24d26862:D3: la fecha del resumen sale en el idioma de la página', () => {
  afterEach(() => fijarIdioma('es'))
  it.each([['es', 'Martes, 1 de diciembre'], ['en', 'Tuesday, December 1']] as const)('%s', (idioma, fecha) => {
    fijarIdioma(idioma)
    const { container } = render(<AppointmentSummarySidebar products={products} totalPrice={500} totalDuration={60} selectedDate="2026-12-01" timezone="America/Mexico_City" t={createT(idioma)} />)
    expect(container.textContent).toContain(fecha)
  })
})
