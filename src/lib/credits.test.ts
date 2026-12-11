import { describe, expect, it } from 'vitest'
import { createT } from '../i18n'
import { alcanzaLaClase, avisoDelPaquete, cubreLugares, hayIlimitado, noLoPaga, saldoRestante, totalDeSesiones, venceAntes, venceEl } from './credits'

const ILIMITADO = { unlimited: true, remainingQuantity: 99999 }

describe('D679 · el Ilimitado es personal: cubre 1 lugar', () => {
  it('Ilimitado cubre 1 lugar y no 2 (su 99,999 no cuenta)', () => {
    expect(cubreLugares(ILIMITADO, 1)).toBe(true)
    expect(cubreLugares(ILIMITADO, 2)).toBe(false)
  })
  it('un paquete normal cubre lo que le alcanza, como hoy', () => {
    expect(cubreLugares({ remainingQuantity: 3 }, 2)).toBe(true)
    expect(cubreLugares({ remainingQuantity: 1 }, 2)).toBe(false)
    expect(cubreLugares({ remainingQuantity: 3 }, 2, 2)).toBe(false) // 2 lugares × 2 créditos por lugar
  })
})

describe('D679 · nunca 99,999 en lo que se enseña', () => {
  it('totalDeSesiones: con un renglón Ilimitado es «ilimitado»; sin él, la suma de siempre', () => {
    expect(totalDeSesiones([{ quantity: 99999, unlimited: true }])).toBe('ilimitado')
    expect(totalDeSesiones([{ quantity: 4 }, { quantity: 99999, unlimited: true }])).toBe('ilimitado')
    expect(totalDeSesiones([{ quantity: 4 }, { quantity: 6 }])).toBe(10)
  })
  it('saldoRestante sólo suma los normales', () => {
    expect(saldoRestante([ILIMITADO, { remainingQuantity: 3 }])).toBe(3)
    expect(saldoRestante([ILIMITADO])).toBe(0)
  })
  it('hayIlimitado mira los saldos de cada compra', () => {
    expect(hayIlimitado([{ itemBalances: [{ unlimited: false }] }, { itemBalances: [ILIMITADO] }])).toBe(true)
    expect(hayIlimitado([{ itemBalances: [] }, { itemBalances: [{}] }])).toBe(false)
  })
  it('venceEl: «Ilimitado · vence el …» con la fecha del negocio, en es y en', () => {
    // 05:00 UTC del 23-dic = 23:00 del 22-dic en CDMX
    expect(venceEl(createT('es'), '2026-12-23T05:00:00Z', 'America/Mexico_City')).toBe('Ilimitado · vence el 22 de diciembre')
    expect(venceEl(createT('en'), '2026-12-23T05:00:00Z', 'America/Mexico_City')).toBe('Unlimited · expires December 22')
    expect(venceEl(createT('es'), null)).toBe('Ilimitado')
  })
})

// hz:cc60a312:D1 (founder, «2»): un paquete normal tampoco paga un horario que empieza cuando ya venció (el SERVIDOR lo rechaza).
describe('D1 · paquete normal que vence antes del horario', () => {
  const VENCE = '2027-01-03T06:00:00Z' // 3 de enero, 00:00 en CDMX
  const normal = { remainingQuantity: 5, expiresAt: VENCE }
  it('no cubre un horario que empieza cuando ya venció (ni justo al vencer); sí uno antes', () => {
    expect(cubreLugares(normal, 1, 1, '2027-01-04T15:00:00Z')).toBe(false)
    expect(cubreLugares(normal, 1, 1, VENCE)).toBe(false)
    expect(cubreLugares(normal, 1, 1, '2027-01-03T05:59:59Z')).toBe(true)
    expect(venceAntes(normal, '2027-01-04T15:00:00Z')).toBe(true)
  })
  it('sin horario o sin vencimiento, como hoy', () => {
    expect(cubreLugares(normal, 1)).toBe(true)
    expect(cubreLugares({ remainingQuantity: 5, expiresAt: null }, 1, 1, '2030-01-01T00:00:00Z')).toBe(true)
  })
  it('avisoDelPaquete dice «Tu paquete vence el …» o «Tu Ilimitado vence el …», con la fecha del negocio', () => {
    const t = createT('es')
    expect(avisoDelPaquete(t, normal, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Tu paquete vence el 3 de enero, antes de este horario.',
    )
    expect(avisoDelPaquete(t, { ...ILIMITADO, expiresAt: VENCE }, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Tu Ilimitado vence el 3 de enero, antes de este horario.',
    )
    expect(avisoDelPaquete(createT('en'), normal, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Your pack expires January 3, before this time slot.',
    )
  })
  it('noLoPaga: el saldo con clase que no paga ESTE horario por vencimiento (o el Ilimitado por ser personal)', () => {
    expect(noLoPaga(normal, 1, '2027-01-04T15:00:00Z')).toBe(true)
    expect(noLoPaga(normal, 1, '2027-01-02T15:00:00Z')).toBe(false)
    expect(noLoPaga({ remainingQuantity: 0, expiresAt: VENCE }, 1, '2027-01-04T15:00:00Z')).toBe(false) // sin saldo no se explica
    expect(noLoPaga({ ...ILIMITADO }, 2, '2027-01-02T15:00:00Z')).toBe(true)
  })
  it('alcanzaLaClase (Codex código r4 #1): un paquete en venta sólo se ofrece si su vigencia llega al horario', () => {
    const ahora = Date.parse('2027-01-01T15:00:00Z')
    expect(alcanzaLaClase({ validityDays: 1 }, '2027-01-03T15:00:00Z', ahora)).toBe(false)
    expect(alcanzaLaClase({ validityDays: 2 }, '2027-01-03T15:00:00Z', ahora)).toBe(false) // vence justo al empezar: >= como el SERVIDOR
    expect(alcanzaLaClase({ validityDays: 3 }, '2027-01-03T15:00:00Z', ahora)).toBe(true)
    expect(alcanzaLaClase({ validityDays: null }, '2027-01-03T15:00:00Z', ahora)).toBe(true) // sin vigencia
  })
  it('noLoPaga (Codex código r3 #4): a un normal que vence antes y tampoco le alcanza no se le culpa al vencimiento', () => {
    const uno = { ...normal, remainingQuantity: 1 }
    expect(noLoPaga(uno, 2, '2027-01-04T15:00:00Z')).toBe(false) // 2 lugares con 1 crédito: adelantar la clase no basta
    expect(noLoPaga(uno, 1, '2027-01-04T15:00:00Z')).toBe(true)
    expect(noLoPaga({ ...normal, remainingQuantity: 3 }, 2, '2027-01-04T15:00:00Z', 2)).toBe(false) // 2 × 2 créditos = 4
  })
})
