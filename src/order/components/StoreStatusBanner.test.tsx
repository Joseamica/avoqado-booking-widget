import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOrderT } from '../i18n'
import { storeStatus } from './StoreStatusBanner'
import { infoOf } from './testKit'

const t = createOrderT('es')
// Reloj fijo: jueves 10-dic-2026 12:00 en Ciudad de México (UTC-6).
const vale = '2026-12-11T04:00:00Z' // hoy 22:00
const abre = '2026-12-11T17:00:00Z' // mañana 11:00
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T18:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

describe('storeStatus con «pedir y pagar al llegar»', () => {
  it('OFFLINE + permitido: «Ahorita no hay nadie en caja», tono warn y «Vale hasta»', () => {
    const s = storeStatus(infoOf({ status: 'OFFLINE', requiresAcceptance: false, alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), t, 'es')
    expect(s.title).toBe('Ahorita no hay nadie en caja')
    expect(s.tone).toBe('warn')
    expect(s.text).toBe('Puedes pedir ahora y pagar al llegar. Tu pedido se prepara cuando llegues a caja. Vale hasta hoy a las 22:00.')
  })
  it('CLOSED + abrimos: «Cerrado: abrimos …»', () => {
    const s = storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: abre, valeHasta: vale } }), t, 'es')
    expect(s.title).toBe('Cerrado: abrimos mañana a las 11:00')
  })
  it('Plan 2 r1 #8: CLOSED sin abrimos (corte de pedidos inmediatos, la caja sigue cobrando) no dice «nadie en caja»: sólo el texto', () => {
    const s = storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), t, 'es')
    expect(s.title).toBeUndefined()
    expect(s.text).toBe('Puedes pedir ahora y pagar al llegar. Tu pedido se prepara cuando llegues a caja. Vale hasta hoy a las 22:00.')
  })
  it('hz:be9ff982:D1: si también se ofrece la tarjeta, lo dice; con `null`, el texto de hoy', () => {
    const cerrada = { status: 'CLOSED' as const, requiresAcceptance: false, alLlegar: { permitido: true as const, abrimos: abre, valeHasta: vale } }
    expect(storeStatus(infoOf({ ...cerrada, tarjetaAlLlegar: { valeHasta: vale, abrimos: abre } }), t, 'es').text)
      .toBe('Puedes pedir ahora y pagar con tarjeta o al llegar. Tu pedido se prepara cuando llegues a caja. Vale hasta hoy a las 22:00.')
    // Sin conexión, con esa hora ya pasada: su fecha completa, nunca «hoy».
    vi.setSystemTime(new Date('2026-12-11T07:00:00Z'))
    expect(storeStatus(infoOf({ ...cerrada, tarjetaAlLlegar: { valeHasta: vale, abrimos: abre } }), t, 'es').text).toContain('Vale hasta el jueves 10 de diciembre a las 22:00.')
    vi.setSystemTime(new Date('2026-12-10T18:00:00Z'))
    expect(storeStatus(infoOf({ ...cerrada, tarjetaAlLlegar: null }), t, 'es').text)
      .toBe('Puedes pedir ahora y pagar al llegar. Tu pedido se prepara cuando llegues a caja. Vale hasta hoy a las 22:00.')
  })
  it('en inglés', () => {
    const s = storeStatus(infoOf({ status: 'OFFLINE', alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), createOrderT('en'), 'en')
    expect(s.title).toBe('No one is at the counter right now')
    expect(s.text).toContain('when you get to the counter.')
  })
  it('hz:a5bfc2b4:D1: con todo cubierto ($0) no habla de pagar, aunque también se ofrezca la tarjeta; el título y la hora, iguales', () => {
    const cerrada = infoOf({ status: 'CLOSED', requiresAcceptance: false, alLlegar: { permitido: true, abrimos: abre, valeHasta: vale } })
    const s = storeStatus(cerrada, t, 'es', true)
    expect(s.title).toBe('Cerrado: abrimos mañana a las 11:00')
    expect(s.text).toBe('Puedes pedir ahora. Tu pedido se prepara cuando llegues a caja. Vale hasta hoy a las 22:00.')
    expect(storeStatus({ ...cerrada, tarjetaAlLlegar: { valeHasta: vale, abrimos: abre } }, t, 'es', true).text).toBe(s.text)
    expect(storeStatus(cerrada, createOrderT('en'), 'en', true).text)
      .toBe('You can order now. Your order is prepared when you get to the counter. Valid until today at 10:00 PM.')
    // Si no se puede pedir, el $0 no cambia nada.
    const pausa = infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE' })
    expect(storeStatus(pausa, t, 'es', true)).toEqual(storeStatus(pausa, t, 'es'))
  })
  it('regresión: sin alLlegar, el texto de hoy', () => {
    expect(storeStatus(infoOf({ status: 'OFFLINE', requiresAcceptance: false, alLlegar: null }), t, 'es').title).toBe('Pide directo en caja')
    expect(storeStatus(infoOf({ status: 'CLOSED', hours: null }), t, 'es').text).toBe('Cerrado ahora.')
    expect(storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: false, abrimos: null, valeHasta: null } }), t, 'es').title).toBeUndefined()
  })
})
