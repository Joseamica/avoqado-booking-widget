import { afterEach, describe, expect, it } from 'vitest'
import { depositCheckoutUrl } from './depositReturn'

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
})
