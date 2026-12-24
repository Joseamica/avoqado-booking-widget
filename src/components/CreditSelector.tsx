import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { CustomerCreditBalance } from '../types'
import type { TFunction } from '../i18n'
import { avisoDelPaquete, cubreLaClase, cubreLugares, noLoPaga, reservaDe, tiposDeLaCompra, venceAntes, venceEl } from '../lib/credits'
import { lineaDeVencimiento } from '../lib/vencimientoAlReservar'

interface CreditSelectorProps {
  credits: CustomerCreditBalance
  productId: string
  /** Number of credits this booking will consume (one per seat). */
  seats: number
  onSelect: (balanceId: string, productId: string) => void
  onSkip: () => void
  onBuyMore?: () => void
  required?: boolean
  /** Zona del negocio, para «Ilimitado · vence el …» y «Tu paquete vencerá el …». */
  timezone: string
  /** Inicio del horario elegido: un Ilimitado que vence antes no lo paga. */
  startsAt?: string | null
  t: TFunction
}

const TX = 'background 0.15s var(--avq-ease), border-color 0.15s var(--avq-ease), box-shadow 0.15s var(--avq-ease), color 0.15s var(--avq-ease)'

export function CreditSelector({ credits, productId, seats, onSelect, onSkip, onBuyMore, required, timezone, startsAt, t }: CreditSelectorProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [skipHover, setSkipHover] = useState(false)

  const { sufficient, insufficient, allInsufficient, faltaCantidad, ordered } = useMemo(() => {
    const matching = credits.purchases
      .filter(p => p.status === 'ACTIVE')
      .flatMap(p =>
        p.itemBalances
          .filter(b => cubreLaClase(b, productId) && b.remainingQuantity > 0)
          .map(b => ({ ...b, packName: p.creditPack.name, expiresAt: p.expiresAt, diasDesdePrimera: p.daysFromFirstClass, tipos: tiposDeLaCompra(p) }))
      )
    // D679: un Ilimitado cubre 1 lugar (es personal) y sólo horarios antes de que venza; su 99,999 no cuenta.
    const suff = matching.filter(b => cubreLugares(b, seats, 1, startsAt))
    const insuff = matching.filter(b => !cubreLugares(b, seats, 1, startsAt))
    return {
      sufficient: suff,
      insufficient: insuff,
      allInsufficient: suff.length === 0 && matching.length > 0,
      // «No usar crédito» se esconde como en main: si a ninguno le alcanza la CANTIDAD. Uno que sólo vence antes no la esconde
      // (hz:cc60a312:D1, Codex código r3 #1 y r4 #2).
      faltaCantidad: matching.length > 0 && !matching.some(b => (b.unlimited ? seats <= 1 : b.remainingQuantity >= seats)),
      ordered: [...suff, ...insuff],
    }
  }, [credits, productId, seats, startsAt])

  if (ordered.length === 0) return null
  // hz:05efe1a4:D3: el tipo de lo que se reserva; si el saldo sirve para varios servicios, el de éste.
  const tipoReservado = (b: (typeof ordered)[number]) => (b.covers?.find(c => c.id === productId) ?? b.product)?.type
  const ilimitadoNoCubre = insufficient.find(b => noLoPaga(b, seats, startsAt))

  return (
    <div class="avq-animate-in" style={{ padding: '4px 0' }}>
      {/* Header — green when sufficient, amber when not */}
      <div
        role="status"
        aria-live="polite"
        style={{
          display: 'flex', alignItems: 'center', gap: '8px',
          padding: '12px 14px', borderRadius: '12px',
          background: allInsufficient ? 'var(--avq-warning-bg)' : 'var(--avq-success-bg)',
          border: `1px solid ${allInsufficient ? 'var(--avq-warning-border)' : 'var(--avq-success-border)'}`,
          marginBottom: '20px',
        }}
      >
        {allInsufficient ? (
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--avq-warning-accent)" stroke-width="2" aria-hidden="true">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
            <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        ) : (
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--avq-success-accent)" stroke-width="2" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
            <polyline points="22 4 12 14.01 9 11.01"/>
          </svg>
        )}
        <span style={{
          fontSize: '14px', fontWeight: '500',
          color: allInsufficient ? 'var(--avq-warning-fg)' : 'var(--avq-success-fg)',
        }}>
          {allInsufficient
            ? ilimitadoNoCubre
              ? avisoDelPaquete(t, ilimitadoNoCubre, startsAt, timezone)
              : t('creditPacks.insufficient', { needed: seats, available: ordered[0].remainingQuantity })
            : seats > 1
              ? t('creditPacks.willUseN', { count: seats })
              : sufficient.every(b => b.unlimited)
                ? venceEl(t, sufficient[0].expiresAt, timezone, sufficient[0].diasDesdePrimera, sufficient[0].tipos)
                : t('creditPacks.hasCredits', { reserva: reservaDe(t, [tipoReservado(sufficient[0])]) })}
        </span>
      </div>

      {/* Balance options */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
        {ordered.map(balance => {
          const canUse = cubreLugares(balance, seats, 1, startsAt)
          const isHov = canUse && hoveredId === balance.id
          const remainingAfter = balance.remainingQuantity - seats
          // Al que además le falta cantidad se le dice «Insuficientes», como el encabezado (Codex código r5 #3).
          // hz:79185340:D6: lo que pasa con la fecha de ESTE paquete si reserva este horario; cambia al elegir otro.
          const vencera = canUse ? lineaDeVencimiento(t, { vence: balance.expiresAt ?? null, diasDesdePrimera: balance.diasDesdePrimera }, startsAt, timezone) : null
          // hz:79185340:D6 (revisión final): a un normal que sí le alcanza pero que el Ilimitado de su compra deja fuera se le dice
          // el mismo motivo que el encabezado, nunca «Insuficientes».
          const noLoPagaEste = noLoPaga(balance, seats, startsAt)
          const motivoLargo = noLoPagaEste && !balance.unlimited && !venceAntes(balance, startsAt)
          const noAlcanza = motivoLargo
            ? avisoDelPaquete(t, balance, startsAt, timezone)
            : noLoPagaEste && venceAntes(balance, startsAt)
              ? t('creditPacks.expiresBefore')
              : !balance.unlimited ? t('creditPacks.notEnough') : t('creditPacks.oneSpotOnly')

          return (
            <button
              key={balance.id}
              type="button"
              onClick={() => canUse && onSelect(balance.id, productId)}
              disabled={!canUse}
              onMouseEnter={() => canUse && setHoveredId(balance.id)}
              onMouseLeave={() => canUse && setHoveredId(null)}
              aria-label={canUse
                ? t('creditPacks.useN', { count: seats }) + ' — ' + balance.packName
                : noAlcanza + ' — ' + balance.packName}
              style={{
                display: 'flex', width: '100%', alignItems: 'center', justifyContent: 'space-between',
                padding: '14px 16px', borderRadius: '14px', textAlign: 'left',
                cursor: canUse ? 'pointer' : 'not-allowed',
                border: `1.5px solid ${isHov ? 'var(--avq-accent, #6366f1)' : 'var(--avq-border, #e8eaed)'}`,
                background: !canUse
                  ? 'var(--avq-muted, #f8f9fb)'
                  : isHov
                    ? 'color-mix(in srgb, var(--avq-accent, #6366f1) 5%, var(--avq-bg, #ffffff))'
                    : 'var(--avq-bg, #ffffff)',
                opacity: canUse ? 1 : 0.6,
                transition: TX,
                boxShadow: isHov ? '0 0 0 4px color-mix(in srgb, var(--avq-accent, #6366f1) 10%, transparent)' : 'none',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: 1 }}>
                <span style={{
                  fontSize: '14px', fontWeight: '600',
                  color: canUse ? 'var(--avq-fg, #111827)' : 'var(--avq-muted-fg, #9ca3af)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}>
                  {balance.packName}
                </span>
                <span style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)' }}>
                  {balance.unlimited ? (
                    canUse
                      ? `${venceEl(t, balance.expiresAt, timezone, balance.diasDesdePrimera, balance.tipos)} · ${t('creditPacks.inYourName')}`
                      : avisoDelPaquete(t, balance, startsAt, timezone)
                  ) : (
                    <>
                      {t('creditPacks.remaining', {
                        remaining: balance.remainingQuantity,
                        total: balance.originalQuantity,
                      })}
                      {canUse && seats > 0 && (
                        <> · {t('creditPacks.afterUse', { remaining: remainingAfter })}</>
                      )}
                    </>
                  )}
                </span>
                {vencera && <span style={{ fontSize: '12px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>{vencera}</span>}
              </div>
              <div style={{
                marginLeft: '12px', flexShrink: 0,
                padding: '5px 11px', borderRadius: '999px',
                background: canUse ? 'var(--avq-success-bg)' : 'var(--avq-warning-bg)',
                color: canUse ? 'var(--avq-success-fg)' : 'var(--avq-warning-fg)',
                fontSize: '12px', fontWeight: '600',
                whiteSpace: 'nowrap',
                // El motivo largo del Ilimitado (hz:79185340:D6) se parte en renglones en vez de salirse de la fila.
                ...(motivoLargo && !canUse ? { whiteSpace: 'normal', maxWidth: '55%', borderRadius: '12px', textAlign: 'right' } : {}),
              }}>
                {canUse
                  ? (seats > 1 ? t('creditPacks.useN', { count: seats }) : t('creditPacks.useCredit'))
                  : noAlcanza}
              </div>
            </button>
          )
        })}
      </div>

      {/* Buy more button — shown when insufficient */}
      {allInsufficient && onBuyMore && (
        <button
          type="button"
          onClick={onBuyMore}
          style={{
            width: '100%', padding: '13px',
            borderRadius: '12px', border: 'none',
            background: 'var(--avq-accent, #6366f1)',
            fontSize: '14px', fontWeight: '600', color: '#ffffff',
            cursor: 'pointer', transition: TX, marginBottom: '8px',
            textAlign: 'center',
            letterSpacing: '0.01em',
          }}
        >
          {t('creditPacks.buyMore')}
        </button>
      )}

      {/* Skip — sólo se esconde si el servicio exige paquete (hz:cc60a312:D1, Codex código r3 #1: con todos sin servir, era la
          única salida de una cita que no lo exige) */}
      {!required && !faltaCantidad && (
        <button
          type="button"
          onClick={onSkip}
          onMouseEnter={() => setSkipHover(true)}
          onMouseLeave={() => setSkipHover(false)}
          style={{
            width: '100%', padding: '11px',
            borderRadius: '12px', border: '1px solid transparent',
            background: skipHover ? 'var(--avq-muted, #f8f9fb)' : 'transparent',
            fontSize: '13px', fontWeight: '500', color: 'var(--avq-muted-fg, #6b7280)',
            cursor: 'pointer', transition: TX,
            textAlign: 'center',
          }}
        >
          {t('creditPacks.skipCredit')}
        </button>
      )}
    </div>
  )
}
