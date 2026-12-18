import { h } from 'preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/preact'
import { createT } from '../i18n'
import type { CustomerCreditBalance, Product } from '../types'
import { PaymentChoiceInline } from './PaymentChoiceInline'

// hz:cf6cbc51:D1 · Codex r3 #9: la opción «en dinero» del selector de paquete dice lo mismo que el resumen.
const t = createT('es')
const corte = { id: 'corte', name: 'Corte', price: '250', duration: 30, type: 'APPOINTMENTS_SERVICE', upfrontPolicy: 'at_venue' } as unknown as Product
const tratamiento = { id: 'trat', name: 'Tratamiento', price: '400', duration: 60, type: 'APPOINTMENTS_SERVICE', upfrontPolicy: 'required' } as unknown as Product
const credits: CustomerCreditBalance = {
  customer: { id: 'c1' },
  purchases: [{
    id: 'p1', creditPack: { name: 'Paquete belleza' }, expiresAt: null, status: 'ACTIVE',
    itemBalances: [
      { id: 'b1', productId: 'corte', product: { id: 'corte', name: 'Corte', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 5 },
      { id: 'b2', productId: 'trat', product: { id: 'trat', name: 'Tratamiento', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 5 },
    ],
  }],
} as unknown as CustomerCreditBalance
const pintar = (cobro?: any) =>
  render(<PaymentChoiceInline products={[corte, tratamiento]} seats={1} credits={credits} upfrontPolicy="at_venue" cobro={cobro} selected={null} onChange={vi.fn()} locale="es" timezone="America/Mexico_City" t={t} />)

afterEach(() => cleanup())

describe('D1 · el selector de paquete usa el cobro del SERVIDOR', () => {
  it('servicio en el local + servicio obligatorio: «Pagar ahora» con lo de hoy y lo de la cita, como el resumen', () => {
    const { container } = pintar({ aPagarHoy: 400, aPagarEnLaCita: 250, total: 650, precioVariable: false, forma: 'EN_LINEA' })
    expect(container.textContent).toContain('Pagar ahora')
    expect(container.textContent).toContain('Cobramos $400 ahora a tu tarjeta y pagas $250 en la cita')
  })

  it('todo en el local: «Pagar al llegar» con el total', () => {
    const { container } = pintar({ aPagarHoy: 0, aPagarEnLaCita: 650, total: 650, precioVariable: false, forma: 'EN_EL_LOCAL' })
    expect(container.textContent).toContain('Pagar al llegar')
    expect(container.textContent).toContain('Pagas $650 en la cita')
  })

  // r6 #7: sin la cotización del SERVIDOR no se inventa un importe (decía «Pagar al llegar · Pagas $650 en la cita» y Stripe
  // cobraba $400 ahora). Como el otro selector (r5 #6): texto neutro; el importe exacto sale antes de pagar.
  it('r6 #7 · sin cobro del SERVIDOR (no llegó): «Pagar sin usar créditos · Ves el importe exacto antes de pagar», sin importe', () => {
    const { container } = pintar()
    expect(container.textContent).toContain('Pagar sin usar créditos')
    expect(container.textContent).toContain('Ves el importe exacto antes de pagar')
    expect(container.textContent).not.toMatch(/\$\d/)
    expect(container.textContent).not.toContain('Pagar al llegar')
  })
})
