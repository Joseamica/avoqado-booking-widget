import { cleanup, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it } from 'vitest'
import { createT } from '../i18n'
import type { CustomerCreditBalance, Product } from '../types'
import { PaymentChoiceInline } from './PaymentChoiceInline'

// hz:cc60a312:D1 (Codex código r1 #6): «Tu paquete vence el …» sólo cuando ése es el porqué de cada servicio que no se cubre.
const servicio = (id: string): Product => ({ id, name: id, price: 400, creditCost: 1 }) as unknown as Product
const compra = (id: string, productId: string, expiresAt: string, cantidad = 3) => ({
  id: `c-${id}`,
  creditPack: { name: `Paquete ${id}` },
  expiresAt,
  status: 'ACTIVE',
  itemBalances: [
    { id, productId, product: { id: productId, name: productId, type: 'SERVICE' }, originalQuantity: 5, remainingQuantity: cantidad },
  ],
})
const CITA = '2027-01-04T15:00:00.000Z'
const VENCE_ANTES = '2027-01-03T06:00:00.000Z'
const VIGENTE = '2027-02-01T06:00:00.000Z'

function pintar(products: Product[], purchases: ReturnType<typeof compra>[]) {
  const credits = { customer: null, purchases } as unknown as CustomerCreditBalance
  return render(
    <PaymentChoiceInline
      products={products}
      seats={1}
      startsAt={CITA}
      timezone="America/Mexico_City"
      credits={credits}
      upfrontPolicy="at_venue"
      selected={null}
      onChange={() => {}}
      locale="es"
      t={createT('es')}
    />,
  )
}

describe('PaymentChoiceInline · aviso de vencimiento (hz:cc60a312:D1)', () => {
  afterEach(cleanup)
  it('al único servicio sólo le falla el vencimiento → «Tu paquete vence el 3 de enero, antes de este horario.»', () => {
    pintar([servicio('masaje')], [compra('b1', 'masaje', VENCE_ANTES)])
    expect(screen.getByText('Tu paquete vence el 3 de enero, antes de este horario.')).toBeTruthy()
  })

  it('el primero tiene un saldo que sirve y otro que vence antes; al segundo le falta saldo → no culpa al vencimiento', () => {
    pintar(
      [servicio('masaje'), servicio('facial')],
      [compra('b1', 'masaje', VIGENTE), compra('b2', 'masaje', VENCE_ANTES)],
    )
    expect(screen.queryByText(/vence el/)).toBeNull()
  })

  it('Codex código r3 #3: el primero sólo tiene uno que vence antes y al segundo le falta → el aviso del primero, como antes', () => {
    pintar([servicio('masaje'), servicio('facial')], [compra('b2', 'masaje', VENCE_ANTES)])
    expect(screen.getByText('Tu paquete vence el 3 de enero, antes de este horario.')).toBeTruthy()
  })
})
