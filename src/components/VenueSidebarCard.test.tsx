import { h } from 'preact'
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { CreditPackPublic, PublicVenueInfo } from '../types'
import { VenueSidebarCard } from './VenueSidebarCard'

afterEach(cleanup)

const t = createT('es')
const info = { name: 'Estudio', slug: 'estudio', logo: null, type: 'FITNESS', address: null, phone: null, timezone: 'America/Mexico_City', products: [] } as unknown as PublicVenueInfo
const pack = (id: string, price: number, currency = 'MXN'): CreditPackPublic => ({
  id,
  name: `Paquete ${id}`,
  price,
  currency,
  items: [{ id: `i${id}`, productId: 'p', product: { id: 'p', name: 'Clase', type: 'CLASS', price: 150 }, quantity: 1 }],
})
const recomendado = (packs: CreditPackPublic[]) =>
  render(<VenueSidebarCard info={info} creditPacks={packs} onBuyPack={vi.fn()} customerInfo={null} t={t} />).container.textContent

describe('hz:3a184f5b:D3: el paquete «más barato» del recuadro', () => {
  it('$200 gana a $1,000 (antes se comparaba el texto «1000» < «200»)', () => {
    const texto = recomendado([pack('mil', 1000), pack('dos', 200)])
    expect(texto).toContain('Paquete dos')
    expect(texto).not.toContain('Paquete mil')
  })

  it('no compara monedas distintas: US$20 no es más barato que MX$100', () => {
    const texto = recomendado([pack('mx', 100), pack('us', 20, 'USD')])
    expect(texto).toContain('Paquete mx')
  })

  it('«MXN» y «mxn» son la misma moneda (Codex r2 #3)', () => {
    const texto = recomendado([pack('noventa', 90, 'MXN'), pack('ochenta', 80, 'mxn')])
    expect(texto).toContain('Paquete ochenta')
  })
})

describe('hz:dfe25992:D14: los textos de la tarjeta', () => {
  const tarjeta = (idioma: 'es' | 'en') =>
    render(<VenueSidebarCard info={{ ...info, type: 'FITNESS_STUDIO', address: 'Av. Prueba 1, Centro', phone: '5500000000' }} creditPacks={[]} onBuyPack={vi.fn()}
      customerInfo={null} t={createT(idioma)} />).container.textContent

  it('en inglés, sus etiquetas van en inglés', () => {
    expect(tarjeta('en')).toMatch(/Location.*Phone/)
    expect(tarjeta('en')).not.toMatch(/Ubicación|Teléfono/)
  })

  it('no enseña el valor interno del giro ni la zona horaria (el aviso de D11 la dice a quien le hace falta)', () => {
    expect(tarjeta('es')).toMatch(/Ubicación.*Teléfono/)
    expect(tarjeta('es')).not.toMatch(/FITNESS_STUDIO|Mexico City|Zona horaria/)
  })
})
