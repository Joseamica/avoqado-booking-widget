import { h } from 'preact'
import type { CobroDeLaCita, CustomerCreditBalance, Product, UpfrontPolicy } from '../types'
import type { TFunction } from '../i18n'
import { precio } from '../lib/precio'
import { avisoDelPaquete, cubreLugares, noLoPaga } from '../lib/credits'
import { lineaDeVencimiento } from '../lib/vencimientoAlReservar'
import { Icono, type NombreIcono } from './ui/Icono'

/** What the customer picked. The widget reads this on submit:
 *  - 'credits' + balanceIds[]: every service maps to a balance, redeem from each
 *  - 'cash': skip credit-check API + submit normally
 *  - null: customer hasn't picked yet (Reserva cita stays disabled) */
export type InlineChoice =
  | { kind: 'credits'; creditBalanceId: string; packName: string; balanceIdsByProduct: Record<string, string> }
  | { kind: 'cash' }
  | null

interface PaymentChoiceInlineProps {
  /** Every service the customer added. PaymentChoiceInline ONLY enables the
   *  credits option when EVERY product in this list has a covering balance. */
  products: Product[]
  /** Number of seats / credits per service. partySize rolled up. */
  seats: number
  /** D679: lugares que paga con créditos, como los cuenta el SERVIDOR (lugares del mapa o, sin mapa, personas). Default `seats`. */
  creditSeats?: number
  /** D679: inicio del horario elegido (un Ilimitado que vence antes no lo paga) y zona del negocio para su fecha. */
  startsAt?: string | null
  timezone?: string
  /** Customer credit balances, fetched eagerly with productIds=all-products. */
  credits: CustomerCreditBalance | null
  /** Lead product's policy — drives the cash label (now / at venue). */
  upfrontPolicy: UpfrontPolicy
  /** hz:cf6cbc51:D1: el cobro que calculó el SERVIDOR. Si llega, la opción en dinero dice lo mismo que el resumen. */
  cobro?: CobroDeLaCita | null
  selected: InlineChoice
  onChange: (choice: InlineChoice) => void
  locale: 'en' | 'es'
  t: TFunction
}

function formatPriceMXN(amount: number): string {
  return precio(amount) // diseño 18-nov: un solo formato (src/lib/precio.ts)
}

interface MatchingBalance {
  id: string
  packName: string
  remainingQuantity: number
  productId: string
  required: number
  unlimited?: boolean
  /** hz:79185340:D6: para decir cuándo vencerá si reserva esta cita. */
  vence: string | null
  diasDesdePrimera?: number | null
}

/**
 * For each product in `products`, find the BEST matching balance (most credits
 * remaining, sufficient quantity). Returns null when ANY product lacks coverage
 * — the credits option is only viable when every service is covered.
 */
function pickBalancesForAllProducts(
  products: Product[],
  credits: CustomerCreditBalance | null,
  seats: number,
  startsAt?: string | null,
): { balances: MatchingBalance[]; totalCreditsRequired: number } | null {
  if (!credits || products.length === 0) return null

  const allBalances = credits.purchases
    .filter(p => p.status === 'ACTIVE')
    .flatMap(p =>
      p.itemBalances.map(b => ({
        id: b.id,
        productId: b.productId,
        remainingQuantity: b.remainingQuantity,
        unlimited: b.unlimited,
        expiresAt: p.expiresAt,
        packName: p.creditPack.name,
        // hz:79185340:D6: sin copiarlos, un Ilimitado que deja fuera esta cita (`noAntesDe`) se ofrecía igual.
        noAntesDe: b.noAntesDe,
        daysFromFirstClass: p.daysFromFirstClass,
      })),
    )

  const picked: MatchingBalance[] = []
  let totalRequired = 0

  for (const product of products) {
    const required = seats * (product.creditCost ?? 1)
    totalRequired += required

    // Best matching balance for this product = highest remaining that covers
    // the requirement. Picking the most-stocked balance leaves smaller
    // balances available for other bookings.
    const candidate = allBalances
      // D679: un Ilimitado cubre 1 lugar (es personal) y sólo horarios antes de que venza.
      .filter(b => b.productId === product.id && cubreLugares(b, seats, product.creditCost ?? 1, startsAt))
      .sort((a, b) => b.remainingQuantity - a.remainingQuantity)[0]

    if (!candidate) return null

    picked.push({
      id: candidate.id,
      packName: candidate.packName,
      remainingQuantity: candidate.remainingQuantity,
      productId: candidate.productId,
      required,
      unlimited: candidate.unlimited,
      vence: candidate.expiresAt ?? null,
      diasDesdePrimera: candidate.daysFromFirstClass,
    })
  }

  return { balances: picked, totalCreditsRequired: totalRequired }
}

export function PaymentChoiceInline({
  products,
  seats,
  creditSeats = seats,
  startsAt,
  timezone,
  credits,
  upfrontPolicy,
  cobro,
  selected,
  onChange,
  locale,
  t,
}: PaymentChoiceInlineProps) {
  // Cash viability — every selected product must accept cash. A single
  // credit-only product disables the cash option.
  const acceptsCash = products.length > 0 && products.every(p => (p.price ?? 0) > 0 && p.requireCreditForBooking !== true)

  // Credits viability — pickBalancesForAllProducts returns null unless every
  // product has a covering balance.
  const coverage = pickBalancesForAllProducts(products, credits, creditSeats, startsAt)
  const acceptsCredits = coverage !== null

  // D679: si un Ilimitado de estos servicios no paga ESTA cita (2+ personas, o vence antes del horario), se dice por qué.
  // hz:cc60a312:D1: también un paquete normal. Se dice el porqué del primer servicio que lo tiene, como antes (Codex código r3 #3).
  const saldos = !credits ? [] : credits.purchases
    .filter(p => p.status === 'ACTIVE')
    .flatMap(p => p.itemBalances.map(b => ({ ...b, expiresAt: p.expiresAt })))
  const sinCubrir = products.filter(p => !saldos.some(b => b.productId === p.id && cubreLugares(b, creditSeats, p.creditCost ?? 1, startsAt)))
  const porQue = sinCubrir.map(p => saldos.find(b => b.productId === p.id && noLoPaga(b, creditSeats, startsAt, p.creditCost ?? 1)))
  const ilimitado = acceptsCredits ? undefined : porQue.find(b => !!b)
  if (acceptsCash && ilimitado) {
    return (
      <p role="status" style={{ margin: '0 0 20px', fontSize: '13px', fontWeight: '500', color: 'var(--avq-warning-fg)' }}>
        {avisoDelPaquete(t, ilimitado, startsAt, timezone)}
      </p>
    )
  }

  // Don't render unless there's a real choice. Single-only fall-throughs
  // (cash-only or credit-only) keep going through the post-submit selectors.
  if (!acceptsCredits || !acceptsCash) return null

  const pagaHoy = cobro ? cobro.aPagarHoy > 0 : upfrontPolicy === 'required'

  // The picker stores the LEAD balance id in creditBalanceId for back-compat
  // with the legacy single-balance redemption path; the full per-product map
  // lives in balanceIdsByProduct so the widget can send creditItemBalanceIds[]
  // when multiple products redeem.
  const leadBalance = coverage!.balances[0]
  const balanceIdsByProduct: Record<string, string> = {}
  const uniquePackNames = new Set<string>()
  for (const b of coverage!.balances) {
    balanceIdsByProduct[b.productId] = b.id
    uniquePackNames.add(b.packName)
  }

  const tx = locale === 'en'
    ? {
      title: 'How do you want to pay?',
      credits: 'Pay with credits',
      cash: !cobro ? 'Pay without credits' : pagaHoy ? 'Pay now' : 'Pay at the appointment',
      creditsHintSingle: (n: number, p: string) => `Use ${n} credit${n === 1 ? '' : 's'} from "${p}"`,
      creditsHintMulti: (n: number, p: string) => `Use ${n} credits across ${products.length} services from "${p}"`,
      creditsHintMixed: (n: number, services: number) => `Use ${n} credits across ${services} services`,
      cashHint: (price: string) => pagaHoy ? `Charge ${price} now to your card` : `Pay ${price} when you arrive`,
      cashHintMixto: (hoy: string, enLaCita: string) => `Charge ${hoy} now to your card and pay ${enLaCita} at the appointment`,
    }
    : {
      title: '¿Cómo quieres pagar?',
      credits: 'Pagar con créditos',
      cash: !cobro ? 'Pagar sin usar créditos' : pagaHoy ? 'Pagar ahora' : 'Pagar al llegar',
      creditsHintSingle: (n: number, p: string) => `Usa ${n} crédito${n === 1 ? '' : 's'} de "${p}"`,
      creditsHintMulti: (n: number, p: string) => `Usa ${n} créditos en ${products.length} servicios de "${p}"`,
      creditsHintMixed: (n: number, services: number) => `Usa ${n} créditos en ${services} servicios`,
      cashHint: (price: string) => pagaHoy ? `Cobramos ${price} ahora a tu tarjeta` : `Pagas ${price} en la cita`,
      cashHintMixto: (hoy: string, enLaCita: string) => `Cobramos ${hoy} ahora a tu tarjeta y pagas ${enLaCita} en la cita`,
    }

  const isCreditsSelected = selected?.kind === 'credits'
  const isCashSelected = selected?.kind === 'cash'

  // Render the right credit hint:
  //  - 1 service          → "Use N credits from X"
  //  - N services, 1 pack → "Use N credits across X services from Y"
  //  - N services, N packs → "Use N credits across X services"
  const creditsHint = (products.length === 1
    ? tx.creditsHintSingle(coverage!.totalCreditsRequired, leadBalance.packName)
    : uniquePackNames.size === 1
      ? tx.creditsHintMulti(coverage!.totalCreditsRequired, leadBalance.packName)
      : tx.creditsHintMixed(coverage!.totalCreditsRequired, products.length))
    // D679: el Ilimitado es personal; la reserva va a su nombre.
    + (coverage!.balances.some(b => b.unlimited) ? ` · ${t('creditPacks.inYourName')}` : '')
  // hz:79185340:D6: cuándo vencerá lo que se va a usar si reserva esta cita (un renglón por fecha distinta; casi siempre uno).
  const vencera = [...new Set(coverage!.balances.map(b => lineaDeVencimiento(t, b, startsAt, timezone)).filter((x): x is string => !!x))].join(' · ')

  return (
    <div style={{ marginBottom: '20px' }}>
      <h3 style={{
        margin: '0 0 12px',
        fontSize: '15px', fontWeight: '700',
        color: 'var(--avq-fg, #111827)',
      }}>
        {tx.title}
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <Option
          selected={isCreditsSelected}
          onClick={() => onChange({
            kind: 'credits',
            creditBalanceId: leadBalance.id,
            packName: leadBalance.packName,
            balanceIdsByProduct,
          })}
          icon="tarjeta"
          title={tx.credits}
          hint={creditsHint}
          extra={vencera || undefined}
        />
        <Option
          selected={isCashSelected}
          onClick={() => onChange({ kind: 'cash' })}
          icon="banco"
          title={tx.cash}
          // hz:cf6cbc51:D1 r6 #7: sin la cotización del SERVIDOR no se suma nada aquí (Stripe podía pedir otro importe): el
          // importe exacto sale antes de pagar, como en el otro selector (r5 #6).
          hint={
            !cobro ? (locale === 'en' ? 'You see the exact amount before paying' : 'Ves el importe exacto antes de pagar')
              : cobro.aPagarHoy > 0 && cobro.aPagarEnLaCita > 0 ? tx.cashHintMixto(formatPriceMXN(cobro.aPagarHoy), formatPriceMXN(cobro.aPagarEnLaCita))
                : tx.cashHint(formatPriceMXN(cobro.aPagarHoy > 0 ? cobro.aPagarHoy : cobro.aPagarEnLaCita))
          }
        />
      </div>
    </div>
  )
}

function Option({
  selected,
  onClick,
  icon,
  title,
  hint,
  extra,
}: {
  selected: boolean
  onClick: () => void
  icon: NombreIcono
  title: string
  hint: string
  extra?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      style={{
        display: 'flex', alignItems: 'center', gap: '12px',
        width: '100%', padding: '14px 16px',
        borderRadius: '12px',
        border: selected
          ? '2px solid var(--avq-accent, #2563eb)'
          : '1.5px solid var(--avq-border, #e8eaed)',
        background: selected
          ? 'color-mix(in srgb, var(--avq-accent, #2563eb) 6%, var(--avq-bg, #fff))'
          : 'var(--avq-bg, #fff)',
        cursor: 'pointer',
        textAlign: 'left',
        fontFamily: 'inherit',
        transition: 'all 0.15s ease',
        boxShadow: selected
          ? '0 0 0 3px color-mix(in srgb, var(--avq-accent, #2563eb) 12%, transparent)'
          : 'none',
      }}
    >
      <span style={{
        width: '36px', height: '36px', borderRadius: '50%',
        background: selected
          ? 'var(--avq-accent, #2563eb)'
          : 'color-mix(in srgb, var(--avq-accent, #2563eb) 10%, var(--avq-bg, #fff))',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
        fontSize: '16px',
        filter: selected ? 'brightness(1.1)' : undefined,
      }}>
        <Icono nombre={icon} size={18} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
          {title}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>
          {hint}
        </div>
        {extra && <div style={{ fontSize: '12px', fontWeight: '600', color: 'var(--avq-fg, #111827)', marginTop: '2px' }}>{extra}</div>}
      </div>
      <span style={{
        width: '20px', height: '20px', borderRadius: '50%',
        border: selected ? 'none' : '2px solid var(--avq-border, #e8eaed)',
        background: selected ? 'var(--avq-accent, #2563eb)' : 'transparent',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        {selected && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
        )}
      </span>
    </button>
  )
}
