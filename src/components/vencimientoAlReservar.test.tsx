/**
 * hz:79185340:D6 · la fecha en que vencerá el paquete, ANTES de confirmar (clase, cita y «Pagar con créditos»), y los botones de
 * comprar que entregan el paquete entero (de él sale lo que vio la clienta al pagar). Sin los campos nuevos, todo se ve como hoy.
 */
import { h } from 'preact'
import { useState } from 'preact/hooks'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { OpcionDePaquete } from '../lib/eleccionDePaquete'
import type { CreditPackPublic, CustomerCreditBalance, Product, PublicVenueInfo } from '../types'
import { ConfirmarReserva } from './ConfirmarReserva'
import { CreditPackBanner } from './CreditPackBanner'
import { CreditPacksModal } from './CreditPacksModal'
import { CreditSelector } from './CreditSelector'
import { PaymentChoiceInline } from './PaymentChoiceInline'
import { PaymentSelector } from './PaymentSelector'
import { UnifiedLanding } from './UnifiedLanding'
import { VenueSidebarCard } from './VenueSidebarCard'

afterEach(() => cleanup())
const TZ = 'America/Mexico_City'
const fn = vi.fn()

describe('hz:79185340:D6 · «Confirma tu reserva»: «Tu paquete vencerá el …» antes del botón', () => {
  const nuevo: OpcionDePaquete = { balanceId: 'nuevo', packName: 'Nuevo', restante: 8, original: 8, ilimitado: false, vence: null, soloEstaClase: true, diasDesdePrimera: 30 }
  const viejo: OpcionDePaquete = { balanceId: 'viejo', packName: 'Viejo', restante: 4, original: 8, ilimitado: false, vence: '2027-02-14T06:00:00Z', soloEstaClase: true, diasDesdePrimera: 30 }
  function Pantalla({ opciones, startsAt, locale = 'es' }: { opciones: OpcionDePaquete[]; startsAt?: string; locale?: 'es' | 'en' }) {
    const [elegida, setElegida] = useState<string | null>(opciones[0].balanceId)
    return (
      <ConfirmarReserva
        clase="Yoga" cuando="Dom 10 · 11:00" coach={null} lugares={[]} opciones={opciones} elegida={elegida} onElegir={setElegida}
        pago="paquete" precio={200} politica={null} nota="" onNota={fn} enviando={false} onConfirmar={fn} timeZone={TZ}
        startsAt={startsAt} t={createT(locale)}
      />
    )
  }
  const linea = () => document.body.textContent ?? ''

  it('sin estrenar, clase el 15-ene: «Tu paquete vencerá el 14 de febrero», y va ANTES del botón', () => {
    const { container } = render(<Pantalla opciones={[nuevo]} startsAt="2027-01-15T17:00:00Z" />)
    const p = screen.getByText('Tu paquete vencerá el 14 de febrero')
    const boton = screen.getByRole('button', { name: 'Confirmar reserva' })
    expect(p.compareDocumentPosition(boton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.textContent).not.toContain('en lugar del')
  })

  it('al elegir otro paquete la línea cambia: del que se estrena al que se adelanta', () => {
    render(<Pantalla opciones={[nuevo, viejo]} startsAt="2027-01-10T17:00:00Z" />)
    expect(screen.getByText('Tu paquete vencerá el 9 de febrero')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar' }))
    fireEvent.click(screen.getByRole('radio', { name: /Viejo/ }))
    expect(screen.getByText('Tu paquete vencerá el 9 de febrero en lugar del 14 de febrero')).toBeTruthy()
    expect(linea()).not.toContain('Tu paquete vencerá el 9 de febrero Tu')
  })

  it('un paquete que ya vence antes de lo que daría esta clase no dice nada', () => {
    render(<Pantalla opciones={[viejo]} startsAt="2027-01-20T17:00:00Z" />)
    expect(linea()).not.toContain('vencerá')
  })

  it('en inglés', () => {
    render(<Pantalla opciones={[nuevo, viejo]} startsAt="2027-01-10T17:00:00Z" locale="en" />)
    expect(screen.getByText('Your pack will expire on February 9')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(screen.getByRole('radio', { name: /Viejo/ }))
    expect(screen.getByText('Your pack will expire on February 9 instead of February 14')).toBeTruthy()
  })

  it('compra normal (sin los días: SERVIDOR viejo o interruptor apagado) y sin horario: nada, como hoy', () => {
    render(<Pantalla opciones={[{ ...nuevo, diasDesdePrimera: undefined }]} startsAt="2027-01-15T17:00:00Z" />)
    expect(linea()).not.toContain('vencerá')
    cleanup()
    render(<Pantalla opciones={[nuevo]} />)
    expect(linea()).not.toContain('vencerá')
  })
})

describe('hz:79185340:D6 · selector de crédito de una cita: la línea cambia por paquete', () => {
  const compra = (id: string, nombre: string, extra: Record<string, unknown> = {}) => ({
    id: `p-${id}`, creditPack: { name: nombre }, status: 'ACTIVE', daysFromFirstClass: 30, expiresAt: null,
    itemBalances: [{ id, productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 8, remainingQuantity: 8 }],
    ...extra,
  })
  const credits = {
    customer: { id: 'c1', firstName: 'Ana' },
    purchases: [compra('b1', 'Nuevo'), compra('b2', 'Viejo', { expiresAt: '2027-02-14T06:00:00Z' })],
  } as unknown as CustomerCreditBalance
  const ver = (locale: 'es' | 'en' = 'es', startsAt = '2027-01-10T17:00:00Z') =>
    render(<CreditSelector credits={credits} productId="yoga" seats={1} onSelect={fn} onSkip={fn} timezone={TZ} startsAt={startsAt} t={createT(locale)} />)

  it('cada paquete dice la suya: el que se estrena, y el que se adelanta con «en lugar del …»', () => {
    ver()
    expect(screen.getByRole('button', { name: /Nuevo/ }).textContent).toContain('Tu paquete vencerá el 9 de febrero')
    expect(screen.getByRole('button', { name: /Nuevo/ }).textContent).not.toContain('en lugar del')
    expect(screen.getByRole('button', { name: /Viejo/ }).textContent).toContain('Tu paquete vencerá el 9 de febrero en lugar del 14 de febrero')
  })

  it('en inglés, y un paquete que no cambia de fecha no dice nada', () => {
    ver('en')
    expect(screen.getByRole('button', { name: /Viejo/ }).textContent).toContain('Your pack will expire on February 9 instead of February 14')
    cleanup()
    ver('es', '2027-01-20T17:00:00Z')
    expect(screen.getByRole('button', { name: /Viejo/ }).textContent).not.toContain('vencerá')
    expect(screen.getByRole('button', { name: /Nuevo/ }).textContent).toContain('Tu paquete vencerá el 19 de febrero')
  })

  it('sin los días (SERVIDOR viejo): nada, como hoy', () => {
    const viejoServidor = { customer: credits.customer, purchases: credits.purchases.map(p => ({ ...p, daysFromFirstClass: undefined })) } as unknown as CustomerCreditBalance
    render(<CreditSelector credits={viejoServidor} productId="yoga" seats={1} onSelect={fn} onSkip={fn} timezone={TZ} startsAt="2027-01-10T17:00:00Z" t={createT('es')} />)
    expect(document.body.textContent).not.toContain('vencerá')
  })
})

describe('hz:79185340:D6 · «Pagar con créditos» de una cita', () => {
  const servicio = { id: 'masaje', name: 'Masaje', price: 400, creditCost: 1 } as unknown as Product
  const compra = (id: string, restante: number, extra: Record<string, unknown> = {}, balance: Record<string, unknown> = {}) => ({
    id: `c-${id}`, creditPack: { name: `Paquete ${id}` }, status: 'ACTIVE', expiresAt: null, daysFromFirstClass: 30,
    itemBalances: [{ id, productId: 'masaje', product: { id: 'masaje', name: 'Masaje', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 8, remainingQuantity: restante, ...balance }],
    ...extra,
  })
  const pintar = (purchases: unknown[], startsAt: string, locale: 'es' | 'en' = 'es') =>
    render(
      <PaymentChoiceInline products={[servicio]} seats={1} startsAt={startsAt} timezone={TZ}
        credits={{ customer: null, purchases } as unknown as CustomerCreditBalance} upfrontPolicy="at_venue"
        selected={null} onChange={fn} locale={locale} t={createT(locale)} />,
    )

  it('el paquete que se estrena dice cuándo vencerá; si se elige otro (el de más créditos), la línea es la de ése', () => {
    pintar([compra('a', 3), compra('b', 5, { expiresAt: '2027-02-14T06:00:00Z' })], '2027-01-10T17:00:00Z')
    // El de más créditos (b) es el que se ofrece: se adelanta del 14 al 9 de febrero.
    expect(screen.getByRole('button', { name: /Pagar con créditos/ }).textContent).toContain('Tu paquete vencerá el 9 de febrero en lugar del 14 de febrero')
    cleanup()
    pintar([compra('a', 7), compra('b', 5, { expiresAt: '2027-02-14T06:00:00Z' })], '2027-01-10T17:00:00Z')
    const t = screen.getByRole('button', { name: /Pagar con créditos/ }).textContent ?? ''
    expect(t).toContain('Tu paquete vencerá el 9 de febrero')
    expect(t).not.toContain('en lugar del')
  })

  it('sin los días (SERVIDOR viejo): nada, como hoy', () => {
    pintar([compra('a', 3, { daysFromFirstClass: undefined })], '2027-01-10T17:00:00Z')
    expect(screen.getByRole('button', { name: /Pagar con créditos/ }).textContent).not.toContain('vencerá')
  })

  it('un Ilimitado que no cubre una cita anterior a noAntesDe NO se ofrece (copia noAntesDe al elegir el saldo)', () => {
    // La cita es el 12-ene; el Ilimitado cubre desde el 20-ene (la fecha la manda el SERVIDOR).
    const ilimitado = compra('u', 99999, { daysFromFirstClass: undefined, expiresAt: '2027-03-01T06:00:00Z' }, { unlimited: true, noAntesDe: '2027-01-20T06:00:00Z' })
    pintar([ilimitado], '2027-01-12T17:00:00Z')
    expect(screen.queryByRole('button', { name: /Pagar con créditos/ })).toBeNull()
    expect(screen.getByText(/tu Ilimitado cubre clases desde el 20 de enero/)).toBeTruthy()
  })

  it('el mismo Ilimitado sí se ofrece en una cita desde noAntesDe', () => {
    const ilimitado = compra('u', 99999, { daysFromFirstClass: undefined, expiresAt: '2027-03-01T06:00:00Z' }, { unlimited: true, noAntesDe: '2027-01-20T06:00:00Z' })
    pintar([ilimitado], '2027-01-21T17:00:00Z')
    expect(screen.getByRole('button', { name: /Pagar con créditos/ })).toBeTruthy()
  })
})

// Codex código r1 H4: con red lenta aparece el selector de pago alterno; «Usar 1 crédito» / «Usar mi pase» confirman directo,
// así que la fecha va en la misma opción, antes de tocarla.
describe('hz:79185340:D6 · selector de pago alterno: «Usar 1 crédito» / «Usar mi pase» dicen la fecha', () => {
  const yoga = { id: 'yoga', name: 'Yoga', price: 200, creditCost: 1, upfrontPolicy: 'at_venue' } as unknown as Product
  const compra = (extra: Record<string, unknown> = {}, balance: Record<string, unknown> = {}) => ({
    id: 'p1', creditPack: { name: 'Mensual' }, status: 'ACTIVE', expiresAt: null, daysFromFirstClass: 30,
    itemBalances: [{ id: 'b1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 8, remainingQuantity: 8, ...balance }],
    ...extra,
  })
  const pintar = (c: unknown, startsAt: string, locale: 'es' | 'en' = 'es') =>
    render(
      <PaymentSelector product={yoga} seats={1} credits={{ customer: null, purchases: [c] } as unknown as CustomerCreditBalance}
        upfrontPolicy="at_venue" onSelectCredits={fn} onSelectCash={fn} onBuyPack={fn} timezone={TZ} startsAt={startsAt} t={createT(locale)} />,
    )
  const opcion = (nombre: RegExp) => screen.getByRole('button', { name: nombre }).textContent ?? ''

  it('sin estrenar, clase el 15-ene: «Tu paquete vencerá el 14 de febrero» en «Usar 1 crédito»', () => {
    pintar(compra(), '2027-01-15T17:00:00Z')
    expect(opcion(/Usar 1 crédito/)).toContain('Tu paquete vencerá el 14 de febrero')
    expect(opcion(/Usar 1 crédito/)).not.toContain('en lugar del')
  })

  it('un pase ya estrenado que esta clase adelanta: «… el 9 de febrero en lugar del 14 de febrero», también en inglés', () => {
    const pase = compra({ expiresAt: '2027-02-14T06:00:00Z' }, { originalQuantity: 99999, remainingQuantity: 99999, unlimited: true })
    pintar(pase, '2027-01-10T17:00:00Z')
    expect(opcion(/Usar mi pase/)).toContain('Tu paquete vencerá el 9 de febrero en lugar del 14 de febrero')
    cleanup()
    pintar(pase, '2027-01-10T17:00:00Z', 'en')
    expect(opcion(/Use my pass/)).toContain('Your pack will expire on February 9 instead of February 14')
  })

  it('la fecha no cambia, o compra normal (SERVIDOR viejo o interruptor apagado): nada, como hoy', () => {
    pintar(compra({ expiresAt: '2027-02-14T06:00:00Z' }), '2027-01-20T17:00:00Z')
    expect(opcion(/Usar 1 crédito/)).not.toContain('vencerá')
    cleanup()
    pintar(compra({ daysFromFirstClass: undefined }), '2027-01-15T17:00:00Z')
    expect(opcion(/Usar 1 crédito/)).not.toContain('vencerá')
  })
})

describe('hz:79185340:D6 · los botones de comprar entregan el paquete ENTERO', () => {
  const pack: CreditPackPublic = {
    id: 'pk1', name: 'Mensual 8', price: 1200, currency: 'MXN', validityDays: 30, validityStartsOnFirstClass: true,
    items: [{ id: 'i1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS', price: 200 }, quantity: 8 }],
  }
  const yoga: Product = { id: 'yoga', name: 'Yoga', price: 200, duration: 60, eventCapacity: null, type: 'CLASS', upfrontPolicy: 'at_venue' }
  const info = { name: 'Estudio', slug: 'estudio', logo: null, type: 'FITNESS', address: null, phone: null, timezone: TZ, products: [] } as unknown as PublicVenueInfo
  const t = createT('es')

  it('banner', () => {
    const onBuy = vi.fn()
    render(<CreditPackBanner packs={[pack]} onBuy={onBuy} buyingPackId={null} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' }))
    expect(onBuy).toHaveBeenCalledWith(pack)
  })
  it('ventana', () => {
    const onBuy = vi.fn()
    render(<CreditPacksModal packs={[pack]} buyingPackId={null} onBuy={onBuy} onClose={fn} locale="es" t={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' }))
    expect(onBuy).toHaveBeenCalledWith(pack)
  })
  it('pestaña de paquetes', () => {
    const onBuyPack = vi.fn()
    render(<UnifiedLanding products={[yoga]} creditPacks={[pack]} onPickAppointments={fn} onPickClasses={fn} onBuyPack={onBuyPack} buyingPackId={null} initialTab="packs" t={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Comprar' }))
    expect(onBuyPack).toHaveBeenCalledWith(pack)
  })
  it('tarjeta del costado (el más barato)', () => {
    const onBuyPack = vi.fn()
    const caro = { ...pack, id: 'pk2', name: 'Caro', price: 5000 }
    render(<VenueSidebarCard info={info} creditPacks={[caro, pack]} onBuyPack={onBuyPack} customerInfo={null} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: /Mensual 8/ }))
    expect(onBuyPack).toHaveBeenCalledWith(pack)
  })
})
