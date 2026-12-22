import { h } from 'preact'
import { useMemo } from 'preact/hooks'
import type { CobroDeLaCita, CustomerCreditBalance, Product, UpfrontPolicy } from '../types'
import type { TFunction } from '../i18n'
import { precio } from '../lib/precio'
import { avisoDelPaquete, cubreLaClase, cubreLugares, noLoPaga, venceEl } from '../lib/credits'
import { cuantasCubre } from '../lib/eleccionDePaquete'
import { lineaDeVencimiento } from '../lib/vencimientoAlReservar'
import { Icono } from './ui/Icono'

interface PaymentSelectorProps {
  product: Product
  /** Number of credits this booking consumes (typically party size or # of seats). */
  seats: number
  /** Customer credit balance for this venue (only matching pack purchases). */
  credits: CustomerCreditBalance | null
  /** Resolved policy for this product — already merged with venue defaults. */
  upfrontPolicy: UpfrontPolicy
  /**
   * Whether the venue can actually collect money online (chargeable e-commerce
   * rail). When false, we hide the "buy a pack" CTAs (buying would dead-end at
   * checkout) and treat any upfront policy as "pay at venue" (the backend already
   * falls back to that). Redeeming EXISTING credits still works — it moves no
   * money. Undefined (older backend) is treated as "can charge" for compatibility.
   */
  canCharge?: boolean
  /** User picked "use credits" — pass the credit-pack item-balance ID to consume. */
  onSelectCredits: (creditItemBalanceId: string) => void
  /** User picked "pay cash now" or "pay at venue" — proceeds with reservation, no credit. */
  onSelectCash: () => void
  /** No matching credits found and user wants to buy a pack first. */
  onBuyPack: () => void
  /** Zona del negocio, para «Ilimitado · vence el …» y «Tu paquete vencerá el …». */
  timezone: string
  /** hz:cf6cbc51:D1 r4 #3: el cobro que calculó el SERVIDOR para TODA la cita. Si llega, la opción en dinero dice lo mismo que
   *  cobra Stripe (antes leía sólo el primer servicio: «Pagar $250 al llegar» y Stripe pedía $400). */
  cobro?: CobroDeLaCita | null
  /** r5 #6: es una cita (el importe lo decide el SERVIDOR). Sin `cobro`, la opción en dinero no inventa un precio. */
  esCita?: boolean
  /** Inicio del horario elegido: un Ilimitado que vence antes no lo paga. */
  startsAt?: string | null
  t: TFunction
}

/**
 * Phase 3: payment-method selector shown before reservation submit when a
 * product offers both cash and credit-redeem paths.
 *
 * UX rules (Square + Avoqado hybrid):
 * - upfrontPolicy='required' + cashPrice>0 + creditCost>0 → cash + credits side-by-side
 * - upfrontPolicy='at_venue' + creditCost>0 → "use credits" + "pay at venue" side-by-side
 * - creditCost==0 OR no matching credits → just the cash path with policy hint
 * - matching credits but insufficient → show "buy more" CTA
 */
export function PaymentSelector({
  product,
  seats,
  credits,
  upfrontPolicy,
  canCharge,
  onSelectCredits,
  onSelectCash,
  onBuyPack,
  timezone,
  startsAt,
  cobro,
  esCita,
  t,
}: PaymentSelectorProps) {
  // When the venue can't charge online, hide anything that would move money
  // online: no "buy a pack" CTA, and any upfront requirement collapses to
  // "pay at venue" (matching the backend's graceful fallback). Redeeming
  // EXISTING credits stays available — it charges nothing.
  const cannotCharge = canCharge === false
  const effectivePolicy: UpfrontPolicy = cannotCharge ? 'at_venue' : upfrontPolicy
  const creditCost = product.creditCost == null ? 1 : product.creditCost
  const cashPrice = product.price ?? 0
  const creditOnly = product.requireCreditForBooking === true
  const acceptsCash = cashPrice > 0 && !creditOnly
  const acceptsCredits = creditCost > 0

  // Find matching credit balances for this product, sorted descending by remaining
  // so the most generous balance shows first.
  const creditBalances = useMemo(() => {
    if (!credits) return []
    const totalNeeded = seats * creditCost
    return credits.purchases
      .filter(p => p.status === 'ACTIVE')
      .flatMap(p =>
        p.itemBalances.map(b => ({
          ...b,
          packName: p.creditPack.name,
          expiresAt: p.expiresAt,
          diasDesdePrimera: p.daysFromFirstClass,
          // D679: un Ilimitado cubre 1 lugar (es personal) y sólo horarios antes de que venza. La fecha vive en la compra, no en
          // el saldo: sin pasársela, un horario posterior al vencimiento se ofrecía y lo rechazaba el SERVIDOR.
          sufficient: cubreLugares({ ...b, expiresAt: p.expiresAt }, seats, creditCost, startsAt),
          totalNeeded,
        })),
      )
      .filter(b => cubreLaClase(b, product.id) && b.remainingQuantity > 0)
      .sort((a, b) => b.remainingQuantity - a.remainingQuantity)
  }, [credits, product.id, seats, creditCost, startsAt])

  // hz:cf6cbc51:D5: como `saldosDeLaCita`: primero un Ilimitado (no gasta nada), luego el que sirve para menos clases, luego el que más tiene.
  // Sólo aquí y no en la lista: «solo tienes N» sigue diciendo el saldo más grande.
  const sufficientBalance = creditBalances.filter(b => b.sufficient)
    .sort((a, b) => Number(!!b.unlimited) - Number(!!a.unlimited) || cuantasCubre(a) - cuantasCubre(b))[0] ?? null
  // hz:79185340:D6 (Codex código r1 H4): esta opción confirma directo, así que dice antes la fecha en que vencerá el paquete si la
  // reserva lo estrena o lo adelanta (la misma línea que «Confirma tu reserva»).
  const vencera = sufficientBalance
    ? lineaDeVencimiento(t, { vence: sufficientBalance.expiresAt ?? null, diasDesdePrimera: sufficientBalance.diasDesdePrimera }, startsAt, timezone)
    : null
  // D679: el Ilimitado que no cubre (2+ lugares) no es «te faltan créditos»: se dice aparte que es personal.
  // hz:cc60a312:D1: un paquete normal que vence antes del horario tampoco es «te faltan»: se dice que vence antes.
  const ilimitadoNoCubre = !sufficientBalance ? creditBalances.find(b => noLoPaga(b, seats, startsAt, creditCost)) : undefined
  // Al que le falta cantidad se le dice «te faltan», aunque además venza antes (Codex código r4 #3).
  const insufficientBalance = !sufficientBalance ? creditBalances.find(b => !b.unlimited && !noLoPaga(b, seats, startsAt, creditCost)) ?? null : null

  const pagaHoy = cobro ? cobro.aPagarHoy > 0 : effectivePolicy === 'required'
  // hz:cf6cbc51:D1 r5 #6: una cita sin cotización (falló) no sabe qué cobra Stripe: el primer servicio no es la respuesta.
  const sinImporte = esCita === true && !cobro
  const cashLabel = sinImporte
    ? t('payment.payWithoutCredits')
    : cobro
    ? pagaHoy
      ? t('payment.payNow', { amount: formatPrice(cobro.aPagarHoy) })
      : t('payment.payAtVenue', { amount: formatPrice(cobro.aPagarEnLaCita) })
    : effectivePolicy === 'required'
      ? t('payment.payNow', { amount: formatPrice(cashPrice * seats) })
      : t('payment.payAtVenue', { amount: formatPrice(cashPrice * seats) })

  const cashHint = sinImporte
    ? t('payment.amountBeforePayingHint')
    : cobro
    ? pagaHoy
      ? cobro.aPagarEnLaCita > 0
        ? `${t('payment.payNowHint')} · ${t('deposit.owedAtAppointment', { monto: formatPrice(cobro.aPagarEnLaCita) })}`
        : t('payment.payNowHint')
      : t('payment.payAtVenueHint')
    : effectivePolicy === 'required'
      ? t('payment.payNowHint')
      : effectivePolicy === 'at_venue'
        ? t('payment.payAtVenueHint')
        : t('payment.payOptionalHint')

  return (
    <div class="avq-animate-in" style={{ padding: '4px 0' }}>
      <h3 style={{ fontSize: '15px', fontWeight: '600', color: 'var(--avq-fg, #111827)', margin: '0 0 16px' }}>
        {t('payment.title')}
      </h3>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {/* Credits option (when applicable + customer has matching balance) */}
        {acceptsCredits && sufficientBalance && (
          <button
            type="button"
            onClick={() => onSelectCredits(sufficientBalance.id)}
            style={paymentOptionStyle(true)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={iconBadgeStyle('success')}><Icono nombre="tarjeta" /></span>
              <div style={{ textAlign: 'left', flex: 1 }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
                  {/* D687: un pase no tiene «créditos»: «Usar mi pase (…)». */}
                  {sufficientBalance.unlimited
                    ? t('payment.useMyPass', { pack: sufficientBalance.packName })
                    : seats * creditCost === 1
                      ? t('payment.useOneCredit', { pack: sufficientBalance.packName })
                      : t('payment.useNCredits', { count: seats * creditCost, pack: sufficientBalance.packName })}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>
                  {sufficientBalance.unlimited
                    ? `${venceEl(t, sufficientBalance.expiresAt, timezone, sufficientBalance.diasDesdePrimera)} · ${t('creditPacks.inYourName')}`
                    : t('payment.creditsRemaining', {
                        remaining: sufficientBalance.remainingQuantity - seats * creditCost,
                        total: sufficientBalance.originalQuantity,
                      })}
                </div>
                {vencera && <div style={{ fontSize: '12px', fontWeight: '600', color: 'var(--avq-fg, #111827)', marginTop: '2px' }}>{vencera}</div>}
              </div>
            </div>
          </button>
        )}

        {/* D679: el Ilimitado no paga 2+ lugares; se dice, sin «te faltan» ni su número */}
        {acceptsCredits && ilimitadoNoCubre && (
          <div role="status" style={{ ...paymentOptionStyle(true, true), cursor: 'default', display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={iconBadgeStyle('warning')}><Icono nombre="persona" /></span>
            <span style={{ fontSize: '13px', fontWeight: '600', color: 'var(--avq-fg, #111827)', textAlign: 'left' }}>
              {avisoDelPaquete(t, ilimitadoNoCubre, startsAt, timezone)}
            </span>
          </div>
        )}

        {/* Insufficient credits — show "buy more" CTA (only if the venue can charge) */}
        {!cannotCharge && acceptsCredits && !sufficientBalance && insufficientBalance && (
          <button
            type="button"
            onClick={onBuyPack}
            style={paymentOptionStyle(false, true)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={iconBadgeStyle('warning')}><Icono nombre="alerta" /></span>
              <div style={{ textAlign: 'left', flex: 1 }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
                  {t('payment.creditsInsufficient')}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>
                  {t('payment.creditsInsufficientHint', {
                    needed: seats * creditCost,
                    available: insufficientBalance.remainingQuantity,
                  })}
                </div>
              </div>
            </div>
          </button>
        )}

        {/* No matching credit balance at all — buy pack option (only if the venue can charge) */}
        {!cannotCharge && acceptsCredits && creditBalances.length === 0 && (
          <button
            type="button"
            onClick={onBuyPack}
            style={paymentOptionStyle(false, true)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={iconBadgeStyle('accent')}><Icono nombre="paquete" /></span>
              <div style={{ textAlign: 'left', flex: 1 }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
                  {t('payment.buyPack')}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>
                  {t('payment.buyPackHint')}
                </div>
              </div>
            </div>
          </button>
        )}

        {/* Cash option (shown when cashPrice>0 and credit isn't strictly required) */}
        {acceptsCash && (
          <button
            type="button"
            onClick={onSelectCash}
            style={paymentOptionStyle(true)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <span style={iconBadgeStyle(pagaHoy ? 'accent' : 'neutral')}>
                <Icono nombre={pagaHoy ? 'tarjeta' : 'tienda'} />
              </span>
              <div style={{ textAlign: 'left', flex: 1 }}>
                <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
                  {cashLabel}
                </div>
                <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>
                  {cashHint}
                </div>
              </div>
            </div>
          </button>
        )}
      </div>
    </div>
  )
}

function formatPrice(amount: number): string {
  return precio(amount) // diseño 18-nov: un solo formato (src/lib/precio.ts)
}

function paymentOptionStyle(enabled: boolean, dashed: boolean = false): h.JSX.CSSProperties {
  return {
    width: '100%',
    padding: '14px',
    borderRadius: '12px',
    border: dashed
      ? '1.5px dashed var(--avq-border, #e8eaed)'
      : '1px solid var(--avq-border, #e8eaed)',
    background: 'var(--avq-bg, #ffffff)',
    cursor: enabled ? 'pointer' : 'not-allowed',
    opacity: enabled ? 1 : 0.5,
    transition: 'border-color 0.15s ease, background 0.15s ease',
  }
}

function iconBadgeStyle(variant: 'success' | 'warning' | 'accent' | 'neutral'): h.JSX.CSSProperties {
  const colors: Record<string, string> = {
    success: 'var(--avq-success-bg)',
    warning: 'var(--avq-warning-bg)',
    accent: 'color-mix(in srgb, var(--avq-accent, #6366f1) 12%, var(--avq-bg))',
    neutral: 'var(--avq-muted, #f8f9fb)',
  }
  return {
    width: '40px',
    height: '40px',
    borderRadius: '10px',
    background: colors[variant],
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '18px',
    flexShrink: 0,
  }
}
