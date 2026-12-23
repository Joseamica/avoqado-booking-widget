import { h } from 'preact'
import { cleanup, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { CreditPackPublic } from '../types'
import { UnifiedLanding } from './UnifiedLanding'

const paquete = (type: string) => ({
  id: type, name: `Paquete ${type}`, price: 900, currency: 'MXN',
  items: [{ id: `i-${type}`, productId: type, product: { id: type, name: type, type, price: 150 }, quantity: 5 }],
}) as unknown as CreditPackPublic

afterEach(() => cleanup())

describe('hz:05efe1a4:D3 · «Comprar paquetes» dice para qué sirven los que están a la venta', () => {
  it.each([
    ['es', ['CLASS'], 'Compra créditos para reservar varias clases'],
    ['en', ['CLASS'], 'Buy credits to book multiple classes'],
    ['es', ['APPOINTMENTS_SERVICE'], 'Compra créditos para reservar varias citas'],
    ['en', ['APPOINTMENTS_SERVICE'], 'Buy credits to book multiple appointments'],
    ['es', ['CLASS', 'APPOINTMENTS_SERVICE'], 'Compra créditos para reservar varias clases o citas'],
    ['es', ['ALGO_NUEVO'], 'Compra créditos para reservar varias clases o citas'],
  ] as const)('%s con %j', (locale, tipos, texto) => {
    render(<UnifiedLanding products={[]} creditPacks={tipos.map(paquete)} onPickAppointments={vi.fn()} onPickClasses={vi.fn()} onBuyPack={vi.fn()} buyingPackId={null} initialTab="packs" t={createT(locale)} />)
    expect(screen.getByText(texto)).toBeTruthy()
  })
})
