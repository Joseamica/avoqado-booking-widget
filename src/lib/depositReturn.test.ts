import { afterEach, describe, expect, it } from 'vitest'
import { depositCheckoutUrl, depositNotice } from './depositReturn'

afterEach(() => { window.history.replaceState({}, '', '/') })

describe('depositCheckoutUrl', () => {
  it('la lista o la cuenta abiertas (#packs / #cuenta) no viajan a Stripe (codex r1 #4)', () => {
    window.history.replaceState({}, '', '/un-estudio/classes?manage=x&packs=1#packs')
    const url = new URL(depositCheckoutUrl('success', 'r1'))
    expect(url.hash).toBe('')
    expect(url.searchParams.get('avq_payment')).toBe('success')
    expect(url.searchParams.get('manage')).toBeNull()
    expect(url.searchParams.get('packs')).toBeNull() // el recordatorio no reabre la lista al volver (codex r3 #4)
  })
  it('un ?packs= que es del sitio del negocio se queda (codex r4 #1)', () => {
    window.history.replaceState({}, '', '/un-estudio?packs=citas')
    expect(new URL(depositCheckoutUrl('cancelled')).searchParams.get('packs')).toBe('citas')
  })
  it('hz:0e9fdf20:D1: con la cita que se paga, `manage` viaja sólo si la dirección ya lo traía, y es el de ESA cita', () => {
    window.history.replaceState({}, '', '/un-estudio?manage=otra')
    expect(new URL(depositCheckoutUrl('success', 'r1', 'esta')).searchParams.get('manage')).toBe('esta')
    window.history.replaceState({}, '', '/un-estudio')
    expect(new URL(depositCheckoutUrl('success', 'r1', 'esta')).searchParams.get('manage')).toBeNull()
  })
})

describe('depositNotice (hz:cf6cbc51:D3)', () => {
  it('sin depósito (estado null) y sin volver de Stripe no hay aviso', () => {
    expect(depositNotice(null, false, false)).toBeNull()
  })
  it('con depósito y un estado que no conocemos sigue diciendo «deposit.unknown»', () => {
    expect(depositNotice('NEW_STATUS', false, false)).toBe('deposit.unknown')
    expect(depositNotice('constructor', false, false)).toBe('deposit.unknown')
  })
  it('volvió de Stripe sin estado todavía: «deposit.returnUnverified»', () => {
    expect(depositNotice(null, false, true)).toBe('deposit.returnUnverified')
  })
  // hz:fa9494ad:D8: la clienta volvió de Stripe sin pagar y canceló: la reserva cancelada sin depósito no dice «expiró» ni «aún no
  // pudimos consultar», aunque haya vuelto de Stripe. El vencido de verdad (EXPIRED) sigue diciendo «expiró».
  it('cancelada sin depósito: sin aviso, aunque haya vuelto de Stripe', () => {
    expect(depositNotice(null, false, true, undefined, 'CANCELLED')).toBeNull()
    expect(depositNotice(null, false, false, undefined, 'CANCELLED')).toBeNull()
    expect(depositNotice('EXPIRED', false, true, undefined, 'CANCELLED')).toBe('deposit.expired')
    expect(depositNotice(null, false, true, undefined, 'PENDING')).toBe('deposit.returnUnverified')
  })
  it('los estados conocidos no cambian', () => {
    expect(depositNotice('PAID', false, false)).toBe('deposit.paid')
    expect(depositNotice('PENDING', true, true)).toBe('deposit.confirming')
    expect(depositNotice('PENDING', false, false)).toBe('deposit.pending')
  })
  // hz:ea4f509b:D2: cancelada con la devolución pedida: nunca «Pago recibido» mientras el dinero va de regreso.
  it('pagado con la devolución en proceso o fallida lo dice; sin devolución pedida, «pagado»', () => {
    expect(depositNotice('PAID', false, false, 'PENDING')).toBe('deposit.refunding')
    expect(depositNotice('PAID', false, false, 'FAILED')).toBe('deposit.refundFailed')
    expect(depositNotice('PAID', false, false, null)).toBe('deposit.paid')
    expect(depositNotice('REFUNDED', false, false, 'SUCCEEDED')).toBe('deposit.refunded')
  })
  // hz:0e9fdf20:D5: el negocio no devolvió nada. Un SERVIDOR anterior no manda `refundStatus`: ahí se queda lo de siempre.
  it('devuelto sin una devolución del negocio: se lo regresó su banco', () => {
    expect(depositNotice('REFUNDED', false, false, null)).toBe('deposit.refundedByBank')
    expect(depositNotice('REFUNDED', false, false)).toBe('deposit.refunded')
  })
})
