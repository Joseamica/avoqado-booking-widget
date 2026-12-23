/**
 * hz:79185340:D6 · «vigencia desde la primera clase»: lo que enseñan las pantallas de venta y de saldo, y que sin los campos nuevos
 * (un SERVIDOR viejo) todo dice lo de hoy. Las fechas las calcula el SERVIDOR: aquí sólo se leen.
 */
import { h } from 'preact'
import { cleanup, render } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { OpcionDePaquete } from '../lib/eleccionDePaquete'
import type { CreditPackPublic, CustomerCreditBalance, Product } from '../types'
import { ConfirmarReserva } from './ConfirmarReserva'
import { CreditPackBanner } from './CreditPackBanner'
import { CreditPacksModal } from './CreditPacksModal'
import { CreditSelector } from './CreditSelector'
import { PaymentSelector } from './PaymentSelector'
import { partesDeLaFranja, textoDeTuPaquete } from './TuPaqueteFranja'
import { UnifiedLanding } from './UnifiedLanding'

const fn = vi.fn()
const yoga: Product = { id: 'yoga', name: 'Yoga', price: 200, duration: 60, eventCapacity: null, type: 'CLASS', upfrontPolicy: 'at_venue' }
const CITA = { id: 'facial', name: 'Facial', type: 'APPOINTMENTS_SERVICE' }
const pack = (extra: Partial<CreditPackPublic> = {}): CreditPackPublic => ({
  id: 'pk1', name: 'Mensual 8', price: 1200, currency: 'MXN', validityDays: 30,
  items: [{ id: 'i1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS', price: 200 }, quantity: 8 }],
  ...extra,
})
afterEach(() => cleanup())

describe('hz:79185340:D6 · pantallas de venta: «30 días desde tu primera clase»', () => {
  const ventas: [string, (p: CreditPackPublic, locale: 'es' | 'en') => h.JSX.Element][] = [
    ['banner', (p, l) => <CreditPackBanner packs={[p]} onBuy={fn} buyingPackId={null} t={createT(l)} />],
    ['ventana', (p, l) => <CreditPacksModal packs={[p]} buyingPackId={null} onBuy={fn} onClose={fn} locale={l} t={createT(l)} />],
    ['pestaña', (p, l) => <UnifiedLanding products={[yoga]} creditPacks={[p]} onPickAppointments={fn} onPickClasses={fn} onBuyPack={fn} buyingPackId={null} initialTab="packs" t={createT(l)} />],
  ]
  describe.each(ventas)('%s', (_n, ver) => {
    it('con el interruptor, en español y en inglés; nunca «Válido por»', () => {
      const es = render(ver(pack({ validityStartsOnFirstClass: true }), 'es'))
      expect(es.container.textContent).toContain('30 días desde tu primera clase')
      expect(es.container.textContent).not.toContain('Válido por')
      cleanup()
      const en = render(ver(pack({ validityStartsOnFirstClass: true }), 'en'))
      expect(en.container.textContent).toContain('30 days from your first class')
      expect(en.container.textContent).not.toContain('Valid for')
    })
    it.each([
      ['citas', [CITA], 'cita', 'appointment'],
      ['clases y citas', [yoga, CITA], 'clase o cita', 'class or appointment'],
    ] as const)('hz:05efe1a4:D2 · un paquete de %s usa su palabra', (_caso, productos, es, en) => {
      const items = productos.map((p, i) => ({ id: `i${i}`, productId: p.id, product: { id: p.id, name: p.name, type: p.type!, price: 200 }, quantity: 8 }))
      expect(render(ver(pack({ validityStartsOnFirstClass: true, items }), 'es')).container.textContent).toContain(`30 días desde tu primera ${es}`)
      cleanup()
      expect(render(ver(pack({ validityStartsOnFirstClass: true, items }), 'en')).container.textContent).toContain(`30 days from your first ${en}`)
    })
    it('con 1 día: «1 día desde tu primera clase»', () => {
      const { container } = render(ver(pack({ validityDays: 1, validityStartsOnFirstClass: true }), 'es'))
      expect(container.textContent).toContain('1 día desde tu primera clase')
    })
    it('sin el interruptor, o sin el campo (SERVIDOR viejo): «Válido por 30 días» como hoy', () => {
      for (const extra of [{}, { validityStartsOnFirstClass: false }]) {
        const { container } = render(ver(pack(extra), 'es'))
        expect(container.textContent).toContain('Válido por 30 días')
        expect(container.textContent).not.toContain('desde tu primera clase')
        cleanup()
      }
    })
  })
})

describe('hz:79185340:D6 · pantallas de saldo sin estrenar: «Empieza en tu primera clase · 30 días»', () => {
  const sinEstrenar = (extraCompra: Record<string, unknown> = {}): CustomerCreditBalance => ({
    customer: { id: 'c1' },
    purchases: [{
      id: 'p1', creditPack: { name: 'Mensual Ilimitado' }, status: 'ACTIVE', daysFromFirstClass: 30,
      itemBalances: [{ id: 'b1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 99999, remainingQuantity: 99999, unlimited: true }],
      ...extraCompra,
    }],
  })
  const CLASE = '2027-01-12T17:00:00Z'
  const selector = (credits: CustomerCreditBalance, locale: 'es' | 'en' = 'es') =>
    <CreditSelector credits={credits} productId="yoga" seats={1} onSelect={fn} onSkip={fn} timezone="America/Mexico_City" startsAt={CLASE} t={createT(locale)} />
  const pago = (credits: CustomerCreditBalance, locale: 'es' | 'en' = 'es') =>
    <PaymentSelector product={yoga} seats={1} credits={credits} upfrontPolicy="at_venue" onSelectCredits={fn} onSelectCash={fn} onBuyPack={fn} timezone="America/Mexico_City" startsAt={CLASE} t={createT(locale)} />

  it.each([
    ['selector de crédito', selector],
    ['cómo pagar', pago],
  ])('%s: un Ilimitado sin estrenar lo dice, en es y en en', (_n, ver) => {
    expect(render(ver(sinEstrenar(), 'es')).container.textContent).toContain('Empieza en tu primera clase · 30 días')
    cleanup()
    expect(render(ver(sinEstrenar(), 'en')).container.textContent).toContain('Starts on your first class · 30 days')
  })

  it.each([
    ['selector de crédito', selector],
    ['cómo pagar', pago],
  ])('hz:05efe1a4:D2 · %s: un Ilimitado que también trae citas dice «clase o cita», aunque el SERVIDOR sólo mande el saldo de la clase', (_n, ver) => {
    const conCitas = sinEstrenar({ productTypes: ['CLASS', 'APPOINTMENTS_SERVICE'] })
    expect(render(ver(conCitas)).container.textContent).toContain('Empieza en tu primera clase o cita · 30 días')
    cleanup()
    const deCitas = sinEstrenar({ itemBalances: [{ ...sinEstrenar().purchases[0].itemBalances[0], product: CITA }] })
    expect(render(ver(deCitas, 'en')).container.textContent).toContain('Starts on your first appointment · 30 days')
  })

  it.each([
    ['selector de crédito', selector],
    ['cómo pagar', pago],
  ])('%s: con fecha (ya estrenado) se pinta como hoy, y sin los días (SERVIDOR viejo) no inventa nada', (_n, ver) => {
    const estrenado = render(ver(sinEstrenar({ expiresAt: '2027-02-12T06:00:00Z' }))).container.textContent ?? ''
    expect(estrenado).toContain('Ilimitado · vence el 12 de febrero')
    expect(estrenado).not.toContain('Empieza en tu primera clase')
    cleanup()
    const viejo = render(ver(sinEstrenar({ daysFromFirstClass: undefined }))).container.textContent ?? ''
    expect(viejo).not.toContain('Empieza en tu primera clase')
  })
})

describe('hz:79185340:D6 · «Tu paquete» (la franja y la tarjeta del costado)', () => {
  const t = createT('es')
  const tz = 'America/Mexico_City'
  const opcion = (extra: Partial<OpcionDePaquete> = {}): OpcionDePaquete => ({
    balanceId: 'b1', packName: 'Mensual', restante: 8, original: 8, ilimitado: false, vence: null, soloEstaClase: true, diasDesdePrimera: 30, tipos: ['CLASS'], ...extra,
  })
  it('hz:05efe1a4:D2 · de citas dice «primera cita»; con dos compras cuentan las que están sin estrenar', () => {
    const vence = (opciones: OpcionDePaquete[]) => partesDeLaFranja(t, { nombre: null, opciones, nombreClase: 'Facial', timeZone: tz })?.vence
    const cita = opcion({ tipos: ['APPOINTMENTS_SERVICE'] })
    expect(vence([cita])).toBe('Empieza en tu primera cita · 30 días')
    expect(vence([opcion({ ilimitado: true, tipos: ['APPOINTMENTS_SERVICE'] })])).toBe('Empieza en tu primera cita · 30 días')
    expect(textoDeTuPaquete(t, cita, tz)).toBe('Tu paquete: 8 de 8 · Empieza en tu primera cita · 30 días')
    expect(vence([cita, { ...cita, diasDesdePrimera: 60 }])).toBe('Empiezan en tu primera cita')
    expect(vence([cita, opcion({ diasDesdePrimera: undefined })])).toBe('Algunas empiezan en tu primera cita')
    expect(vence([cita, opcion()])).toBe('Empieza en tu primera clase o cita · 30 días')
  })
  it('sin estrenar: en vez de «vence el …», «Empieza en tu primera clase · 30 días»', () => {
    expect(partesDeLaFranja(t, { nombre: 'Ana', opciones: [opcion()], nombreClase: 'Yoga', timeZone: tz })?.vence).toBe('Empieza en tu primera clase · 30 días')
    expect(partesDeLaFranja(t, { nombre: 'Ana', opciones: [opcion({ ilimitado: true })], nombreClase: 'Yoga', timeZone: tz })?.vence).toBe('Empieza en tu primera clase · 30 días')
    expect(textoDeTuPaquete(t, opcion(), tz)).toBe('Tu paquete: 8 de 8 · Empieza en tu primera clase · 30 días')
    expect(textoDeTuPaquete(createT('en'), opcion({ ilimitado: true }), tz)).toBe('Your pack: Unlimited · Starts on your first class · 30 days')
  })
  it('con otro paquete que sí tiene fecha, la fecha de ése manda (las primeras vencen el …)', () => {
    const conFecha = opcion({ balanceId: 'b0', vence: '2026-12-11T18:00:00Z', diasDesdePrimera: undefined, restante: 4 })
    const p = partesDeLaFranja(t, { nombre: null, opciones: [conFecha, opcion()], nombreClase: 'Yoga', timeZone: tz })!
    expect(p.vence).toBe('las primeras vencen el 11 dic')
  })
  // Codex código r1 H5: con dos compras sin estrenar, los días de la PRIMERA no son los de todas.
  it('dos compras sin estrenar con días distintos: «Empiezan en tu primera clase», sin número; con los mismos días, el número', () => {
    const de60 = opcion({ balanceId: 'b2', restante: 10, diasDesdePrimera: 60 })
    const mezcla = partesDeLaFranja(t, { nombre: null, opciones: [opcion({ restante: 5 }), de60], nombreClase: 'Yoga', timeZone: tz })!
    expect(mezcla.tienes).toBe('tienes 15 sesiones de Yoga')
    expect(mezcla.vence).toBe('Empiezan en tu primera clase')
    expect(partesDeLaFranja(createT('en'), { nombre: null, opciones: [opcion({ restante: 5 }), de60], nombreClase: 'Yoga', timeZone: tz })?.vence)
      .toBe('They start on your first class')
    const iguales = partesDeLaFranja(t, { nombre: null, opciones: [opcion({ restante: 5 }), { ...de60, diasDesdePrimera: 30 }], nombreClase: 'Yoga', timeZone: tz })!
    expect(iguales.vence).toBe('Empieza en tu primera clase · 30 días')
  })
  // Codex código r2 R1: otra compra que paga la clase y nunca vence no tiene «30 días»: no se le atribuyen.
  it('unas sin estrenar y otras que nunca vencen: «Algunas empiezan en tu primera clase», sin número; ninguna sin estrenar: nada', () => {
    const nuncaVence = opcion({ balanceId: 'b0', restante: 5, diasDesdePrimera: undefined })
    const p = partesDeLaFranja(t, { nombre: null, opciones: [nuncaVence, opcion({ restante: 10 })], nombreClase: 'Yoga', timeZone: tz })!
    expect(p.tienes).toBe('tienes 15 sesiones de Yoga')
    expect(p.vence).toBe('Algunas empiezan en tu primera clase')
    expect(partesDeLaFranja(createT('en'), { nombre: null, opciones: [opcion({ restante: 10 }), nuncaVence], nombreClase: 'Yoga', timeZone: tz })?.vence)
      .toBe('Some start on your first class')
    const ninguna = partesDeLaFranja(t, { nombre: null, opciones: [nuncaVence, { ...nuncaVence, balanceId: 'b9' }], nombreClase: 'Yoga', timeZone: tz })!
    expect(ninguna.vence).toBeNull()
  })
  it('ya estrenado (con fecha y días) se pinta como hoy; sin los campos nuevos, igual que hoy', () => {
    expect(textoDeTuPaquete(t, opcion({ vence: '2026-12-11T18:00:00Z' }), tz)).toBe('Tu paquete: 8 de 8 · vence el 11 dic')
    expect(textoDeTuPaquete(t, opcion({ diasDesdePrimera: undefined }), tz)).toBe('Tu paquete: 8 de 8')
    expect(partesDeLaFranja(t, { nombre: null, opciones: [opcion({ diasDesdePrimera: undefined })], nombreClase: 'Yoga', timeZone: tz })?.vence).toBeNull()
  })
})

describe('hz:79185340:D6 · «Confirma tu reserva» con un paquete sin estrenar', () => {
  const t = createT('es')
  const props = (opciones: OpcionDePaquete[]) => ({
    clase: 'Yoga', cuando: 'Mar 12 · 11:00', coach: null, lugares: [] as string[],
    opciones, elegida: opciones[0].balanceId, onElegir: fn, pago: 'paquete' as const, precio: 200,
    politica: null, nota: '', onNota: fn, enviando: false, onConfirmar: fn, timeZone: 'America/Mexico_City', t,
  })
  it('dice el paquete y que empieza en su primera clase; con fecha, «vence el …» como hoy', () => {
    const nueva: OpcionDePaquete = { balanceId: 'b1', packName: 'Mensual', restante: 8, original: 8, ilimitado: false, vence: null, soloEstaClase: true, diasDesdePrimera: 30, tipos: ['CLASS'] }
    expect(render(<ConfirmarReserva {...props([nueva])} />).container.textContent).toContain('Mensual · Empieza en tu primera clase · 30 días')
    cleanup()
    const deCitas = { ...nueva, tipos: ['APPOINTMENTS_SERVICE'] }
    expect(render(<ConfirmarReserva {...props([deCitas])} />).container.textContent).toContain('Mensual · Empieza en tu primera cita · 30 días')
    cleanup()
    const conFecha = { ...nueva, vence: '2026-12-11T18:00:00Z' }
    const texto = render(<ConfirmarReserva {...props([conFecha])} />).container.textContent ?? ''
    expect(texto).toContain('Mensual · vence el 11 dic')
    expect(texto).not.toContain('Empieza en tu primera clase')
  })
})
