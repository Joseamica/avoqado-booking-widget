import { describe, expect, it } from 'vitest'
import { createOrderT } from '../i18n'
import { storeStatus } from './StoreStatusBanner'
import { infoOf } from './testKit'

const t = createOrderT('es')
const vale = new Date(Date.now() + 3_600_000).toISOString()
const abre = new Date(Date.now() + 36 * 3_600_000).toISOString()

describe('storeStatus con «pedir y pagar al llegar»', () => {
  it('OFFLINE + permitido: «Ahorita no hay nadie en caja», tono warn y «Vale hasta»', () => {
    const s = storeStatus(infoOf({ status: 'OFFLINE', requiresAcceptance: false, alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), t, 'es')
    expect(s.title).toBe('Ahorita no hay nadie en caja')
    expect(s.tone).toBe('warn')
    expect(s.text).toMatch(/^Puedes pedir ahora y pagar al llegar\..*Vale hasta (hoy|mañana) a las \d+:\d\d\.$/)
  })
  it('CLOSED + abrimos: «Cerrado: abrimos …»', () => {
    const s = storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: abre, valeHasta: vale } }), t, 'es')
    expect(s.title).toMatch(/^Cerrado: abrimos (mañana|el \S+|hoy) a las \d+:\d\d$/)
  })
  it('CLOSED sin abrimos cae al título de sin caja', () => {
    const s = storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), t, 'es')
    expect(s.title).toBe('Ahorita no hay nadie en caja')
  })
  it('en inglés', () => {
    const s = storeStatus(infoOf({ status: 'OFFLINE', alLlegar: { permitido: true, abrimos: null, valeHasta: vale } }), createOrderT('en'), 'en')
    expect(s.title).toBe('No one is at the register right now')
  })
  it('regresión: sin alLlegar, el texto de hoy', () => {
    expect(storeStatus(infoOf({ status: 'OFFLINE', requiresAcceptance: false, alLlegar: null }), t, 'es').title).toBe('Pide directo en caja')
    expect(storeStatus(infoOf({ status: 'CLOSED', hours: null }), t, 'es').text).toBe('Cerrado ahora.')
    expect(storeStatus(infoOf({ status: 'CLOSED', alLlegar: { permitido: false, abrimos: null, valeHasta: null } }), t, 'es').title).toBeUndefined()
  })
})
