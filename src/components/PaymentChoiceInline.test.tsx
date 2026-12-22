import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { CustomerCreditBalance, Product } from '../types'
import { PaymentChoiceInline, type InlineChoice } from './PaymentChoiceInline'

// hz:cc60a312:D1 (Codex código r1 #6): «Tu paquete vence el …» sólo cuando ése es el porqué de cada servicio que no se cubre.
const servicio = (id: string): Product => ({ id, name: id, price: 400, creditCost: 1 }) as unknown as Product
const compra = (id: string, productId: string, expiresAt: string, cantidad = 3, extra: Record<string, unknown> = {}) => ({
  id: `c-${id}`,
  creditPack: { name: `Paquete ${id}` },
  expiresAt,
  status: 'ACTIVE',
  itemBalances: [
    { id, productId, product: { id: productId, name: productId, type: 'SERVICE' }, originalQuantity: 5, remainingQuantity: cantidad, ...extra },
  ],
})
const CITA = '2027-01-04T15:00:00.000Z'
const VENCE_ANTES = '2027-01-03T06:00:00.000Z'
const VIGENTE = '2027-02-01T06:00:00.000Z'

function pintar(products: Product[], purchases: ReturnType<typeof compra>[], onChange: (choice: InlineChoice) => void = () => {}) {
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
      onChange={onChange}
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

describe('PaymentChoiceInline · un saldo que sirve para varios servicios (hz:cf6cbc51:D5)', () => {
  afterEach(cleanup)
  const opcion = () => screen.queryByRole('button', { name: /Pagar con créditos/ })
  const compartido = (cantidad: number) =>
    compra('s', 'masaje', VIGENTE, cantidad, { covers: ['masaje', 'facial'].map(id => ({ id, name: id, type: 'SERVICE' })) })

  it('con 2 créditos paga los dos servicios: al elegirlo, cada servicio lleva el mismo saldo', () => {
    const onChange = vi.fn()
    pintar([servicio('masaje'), servicio('facial')], [compartido(2)], onChange)
    expect(opcion()!.textContent).toContain('Usa 2 créditos en 2 servicios de "Paquete s"')
    fireEvent.click(opcion()!)
    expect(onChange).toHaveBeenCalledWith({
      kind: 'credits', creditBalanceId: 's', packName: 'Paquete s', balanceIdsByProduct: { masaje: 's', facial: 's' },
    })
  })

  it('con 1 crédito y dos servicios no se ofrece, ni se culpa a su vencimiento', () => {
    const { container } = pintar([servicio('masaje'), servicio('facial')], [compartido(1)])
    expect(container.textContent).toBe('')
  })

  it('si vence antes de la cita dice por qué, aunque su primer servicio no esté en ella', () => {
    pintar([servicio('facial')], [compra('s', 'masaje', VENCE_ANTES, 3, { covers: [{ id: 'facial', name: 'facial', type: 'SERVICE' }] })])
    expect(screen.getByText('Tu paquete vence el 3 de enero, antes de este horario.')).toBeTruthy()
  })

  it('no culpa al vencido de un servicio que el compartido sí cubre', () => {
    pintar([servicio('masaje'), servicio('facial')], [
      compra('s', 'corporal', VIGENTE, 3, { covers: [{ id: 'masaje', name: 'masaje', type: 'SERVICE' }] }), compra('b2', 'masaje', VENCE_ANTES),
    ])
    expect(screen.queryByText(/vence el/)).toBeNull()
  })

  it('lo que dijo el SERVIDOR para este horario manda, aunque le sobren créditos', () => {
    pintar([servicio('masaje')], [compra('b1', 'masaje', VIGENTE, 8, { sirve: false, motivo: 'VENCE_ANTES', paraHorario: CITA, paraLugares: 1 })])
    expect(opcion()).toBeNull()
  })
})
