import { h } from 'preact'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PaymentSelector } from './PaymentSelector'
import { createT } from '../i18n'
import type { CustomerCreditBalance, Product } from '../types'

const VENCE = '2026-12-23T05:00:00Z' // 22-dic en CDMX

const credits: CustomerCreditBalance = {
  customer: { id: 'c1', firstName: 'Ana' },
  purchases: [
    {
      id: 'p1', creditPack: { name: 'Mensual Ilimitado' }, expiresAt: VENCE, status: 'ACTIVE',
      itemBalances: [{ id: 'b1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 99999, remainingQuantity: 99999, unlimited: true }],
    },
  ],
}

const yoga = { id: 'yoga', name: 'Yoga', type: 'CLASS', price: 300 } as unknown as Product

const props = (startsAt: string, seats = 1) => ({
  product: yoga, seats, credits, upfrontPolicy: 'at_venue' as const,
  onSelectCredits: vi.fn(), onSelectCash: vi.fn(), onBuyPack: vi.fn(),
  timezone: 'America/Mexico_City', startsAt, t: createT('es'),
})

afterEach(() => cleanup())

describe('D679 · PaymentSelector con un Ilimitado', () => {
  it('horario antes de que venza: ofrece el Ilimitado a su nombre, sin 99999', () => {
    const p = props('2026-12-20T16:00:00Z')
    const { container } = render(<PaymentSelector {...p} />)
    fireEvent.click(screen.getByRole('button', { name: /Mensual Ilimitado/ }))
    expect(p.onSelectCredits).toHaveBeenCalledWith('b1')
    expect(container.textContent).toContain('Ilimitado · vence el 22 de diciembre · a tu nombre')
    expect(container.textContent).not.toMatch(/9999/)
  })

  it('horario DESPUÉS de que venza: no lo ofrece y avisa antes de tocar nada (la fecha vive en la compra, no en el saldo)', () => {
    const { container } = render(<PaymentSelector {...props('2026-12-23T16:00:00Z')} />)
    expect(screen.queryByRole('button', { name: /Mensual Ilimitado/ })).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Tu Ilimitado vence el 22 de diciembre, antes de este horario.')
    expect(container.textContent).not.toMatch(/9999/)
  })

  it.each([
    ['es', 'Usar mi pase (Mensual Ilimitado)'],
    ['en', 'Use my pass (Mensual Ilimitado)'],
  ] as const)('D687: el botón del pase no habla de créditos (%s)', (locale, texto) => {
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z')} t={createT(locale)} />)
    expect(screen.getByRole('button', { name: /Mensual Ilimitado/ }).textContent).toContain(texto)
    expect(screen.queryByText(/crédito|credit/)).toBeNull()
  })

  it('D687: el paquete normal sigue diciendo «Usar 1 crédito (…)» y «Usar N créditos (…)»', () => {
    const normal: CustomerCreditBalance = { customer: { id: 'c1' }, purchases: [{
      id: 'p5', creditPack: { name: 'Paquete 5' }, expiresAt: VENCE, status: 'ACTIVE',
      itemBalances: [{ id: 'b5', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 5 }],
    }] }
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z')} credits={normal} />)
    expect(screen.getByRole('button', { name: /Paquete 5/ }).textContent).toContain('Usar 1 crédito (Paquete 5)')
    cleanup()
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z', 2)} credits={normal} />)
    expect(screen.getByRole('button', { name: /Paquete 5/ }).textContent).toContain('Usar 2 créditos (Paquete 5)')
  })

  it('2 lugares: no lo ofrece y dice que es personal', () => {
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z', 2)} />)
    expect(screen.queryByRole('button', { name: /Mensual Ilimitado/ })).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')
  })
})

// hz:cf6cbc51:D1 r4 #3: con créditos sólo para el corte ($250) y un tratamiento obligatorio ($400), la opción en dinero decía
// «Pagar $250 al llegar» y Stripe pedía $400. Ahora dice lo que calculó el SERVIDOR para TODA la cita.
describe('D1 · la opción en dinero dice lo mismo que cobra Stripe', () => {
  const corte = { id: 'corte', name: 'Corte', type: 'APPOINTMENTS_SERVICE', price: 250 } as unknown as Product
  const paquete: CustomerCreditBalance = { customer: { id: 'c1' }, purchases: [{
    id: 'p1', creditPack: { name: 'Paquete cortes' }, expiresAt: VENCE, status: 'ACTIVE',
    itemBalances: [{ id: 'b1', productId: 'corte', product: { id: 'corte', name: 'Corte', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 5 }],
  }] }
  const base = {
    product: corte, seats: 1, credits: paquete, upfrontPolicy: 'at_venue' as const,
    onSelectCredits: vi.fn(), onSelectCash: vi.fn(), onBuyPack: vi.fn(), timezone: 'America/Mexico_City', t: createT('es'),
  }

  it('cobro del SERVIDOR $400 hoy y $250 en la cita → «Pagar $400 con tarjeta» y avisa los $250', () => {
    const { container } = render(
      <PaymentSelector {...base} cobro={{ aPagarHoy: 400, aPagarEnLaCita: 250, total: 650, precioVariable: false, forma: 'EN_LINEA' }} />,
    )
    expect(container.textContent).toContain('Pagar $400 con tarjeta')
    expect(container.textContent).toContain('Pagas $250 en la cita')
    expect(container.textContent).not.toContain('Pagar $250 al llegar')
  })

  it('sin cobro en línea → «Pagar $650 al llegar» (toda la cita)', () => {
    const { container } = render(
      <PaymentSelector {...base} cobro={{ aPagarHoy: 0, aPagarEnLaCita: 650, total: 650, precioVariable: false, forma: 'EN_EL_LOCAL' }} />,
    )
    expect(container.textContent).toContain('Pagar $650 al llegar')
  })

  it('regresión: fuera de una cita (clase) y sin cobro del SERVIDOR sigue con el precio del servicio', () => {
    const { container } = render(<PaymentSelector {...base} />)
    expect(container.textContent).toContain('Pagar $250 al llegar')
  })

  // r5 #6: en una cita sin cotización (falló la primera), el precio del primer servicio no es lo que cobra Stripe: no se inventa.
  it('r5 #6: cita sin cotización → no dice «Pagar $250 al llegar» ni ningún importe; avisa que el importe se ve al confirmar', () => {
    const { container } = render(<PaymentSelector {...base} esCita />)
    expect(container.textContent).not.toMatch(/\$\d/)
    expect(container.textContent).toContain('Pagar sin usar créditos')
    expect(container.textContent).toContain('Ves el importe exacto antes de pagar')
  })
})

describe('hz:cc60a312:D1 · Codex código r4 #3', () => {
  it('2 lugares con 1 crédito que además vence antes: dice que le falta un crédito (como main), no el vencimiento', () => {
    const corto: CustomerCreditBalance = {
      customer: { id: 'c1', firstName: 'Ana' },
      purchases: [{
        id: 'p2', creditPack: { name: 'Paquete 5' }, expiresAt: VENCE, status: 'ACTIVE',
        itemBalances: [{ id: 'b2', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 1 }],
      }],
    }
    const { container } = render(<PaymentSelector {...props('2026-12-23T16:00:00Z', 2)} credits={corto} />)
    expect(container.textContent).toContain('Necesitas 2 y solo tienes 1')
    expect(container.textContent).not.toContain('antes de este horario')
  })
})

describe('hz:cf6cbc51:D5 · un saldo que sirve para varias clases', () => {
  it('se ofrece también para una que no es la primera del paquete', () => {
    const compartido: CustomerCreditBalance = { customer: { id: 'c1' }, purchases: [{
      id: 'p8', creditPack: { name: '8 en total' }, expiresAt: VENCE, status: 'ACTIVE',
      itemBalances: [{
        id: 's', productId: 'barre', product: { id: 'barre', name: 'Barre', type: 'CLASS' }, originalQuantity: 8, remainingQuantity: 5,
        covers: [{ id: 'barre', name: 'Barre', type: 'CLASS' }, { id: 'yoga', name: 'Yoga', type: 'CLASS' }],
      }],
    }] }
    const p = props('2026-12-20T16:00:00Z')
    render(<PaymentSelector {...p} credits={compartido} />)
    fireEvent.click(screen.getByRole('button', { name: /8 en total/ }))
    expect(p.onSelectCredits).toHaveBeenCalledWith('s')
  })

  const barreYYoga = ['barre', 'yoga'].map(id => ({ id, name: id, type: 'CLASS' }))
  const saldo = (id: string, quedan: number, covers?: typeof barreYYoga, unlimited?: boolean) => ({
    id, creditPack: { name: id }, expiresAt: VENCE, status: 'ACTIVE',
    itemBalances: [{ id, productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 8, remainingQuantity: quedan, covers, unlimited }],
  })

  it.each([
    ['un Ilimitado antes que gastar un crédito, aunque sirva para más clases', [saldo('propio', 3), saldo('pase', 99999, [...barreYYoga, { id: 'pilates', name: 'pilates', type: 'CLASS' }], true)], 'pase'],
    ['el de sólo esta clase aunque tenga menos: deja libre el flexible', [saldo('compartido', 8, barreYYoga), saldo('propio', 3)], 'propio'],
    ['entre iguales, el que más tiene, como siempre', [saldo('tres', 3), saldo('cinco', 5)], 'cinco'],
  ])('ofrece %s', (_n, purchases, id) => {
    const p = props('2026-12-20T16:00:00Z')
    render(<PaymentSelector {...p} credits={{ customer: { id: 'c1' }, purchases }} />)
    // Por el nombre del paquete: lo que se ve es lo que se manda.
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`\\(${id}\\)`) }))
    expect(p.onSelectCredits).toHaveBeenCalledWith(id)
  })

  it('si ninguno alcanza, «solo tienes» sigue diciendo el saldo más grande', () => {
    const purchases = [saldo('compartido', 3, barreYYoga), saldo('propio', 1)]
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z', 4)} credits={{ customer: { id: 'c1' }, purchases }} />)
    expect(screen.getByText('Necesitas 4 y solo tienes 3. Compra más.')).toBeTruthy()
  })
})

describe('hz:05efe1a4:D3 · «Comprar un paquete» dice lo que se reserva', () => {
  const sinSaldo: CustomerCreditBalance = { customer: { id: 'c1' }, purchases: [] }
  it.each([
    ['CLASS', 'es', 'Reservas con créditos en lugar de pagar cada clase'],
    ['CLASS', 'en', 'Book with credits instead of paying each class'],
    ['APPOINTMENTS_SERVICE', 'es', 'Reservas con créditos en lugar de pagar cada cita'],
    ['APPOINTMENTS_SERVICE', 'en', 'Book with credits instead of paying each appointment'],
    [undefined, 'es', 'Reservas con créditos en lugar de pagar cada clase o cita'],
  ] as const)('%s en %s', (type, locale, texto) => {
    render(<PaymentSelector {...props('2026-12-20T16:00:00Z')} product={{ ...yoga, type } as Product} credits={sinSaldo} t={createT(locale)} />)
    expect(screen.getByText(texto)).toBeTruthy()
  })
})
