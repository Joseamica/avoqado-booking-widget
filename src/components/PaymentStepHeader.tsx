import { h } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { slotHoldExpiresAt } from '../state/booking'

interface PaymentStepHeaderProps {
  locale: 'en' | 'es'
  /** Called when the countdown reaches zero. The parent typically routes the
   *  customer back to the time-slot picker with a "slot expired" toast. */
  onExpired?: () => void
  /** No se supo si su cita quedó: el tiempo ya no decide (hz:341cde6e:D1) y no se enseña. */
  enDuda?: boolean
  /** Subject of the hold — "cita" by default. Task 13: a class ('class') has no countdown at all — the SERVIDOR holds nothing
   *  for a class, so "Clase reservada durante 9:56" promised a hold that did not exist (only the title is shown). Una mesa ('table')
   *  tampoco se aparta (hz:dfe25992:D21): sin reloj. */
  kind?: 'appointment' | 'class' | 'table'
  /** hz:dfe25992:D3: el «A pagar hoy» del resumen; sin él, todavía no se sabe. */
  aPagarHoy?: number
  /** La cotización sigue en camino. */
  cotizando?: boolean
}

/**
 * Header of the last step: «Confirma tu cita» when nothing is charged online, «Proceso de pago» when something is (hz:dfe25992:D3).
 *
 * The clock says «Tienes 9:56 min para confirmar», not that the slot is held: at zero the customer always goes back to pick a time, but
 * the server-side hold is optional (it can fail and the clock still runs).
 *
 * The countdown reads `slotHoldExpiresAt` from state. If the backend hold
 * endpoint hasn't been deployed yet, the form-step entry effect in BookingFlow
 * sets a visual-only expiry of now+10min so the UI doesn't look broken — the
 * timer ticks but the slot isn't actually held server-side.
 *
 * TODO(jose): when POST /reservations/hold ships, hydrate slotHoldExpiresAt
 * from the server response and remove the visual-only fallback below.
 */
export function PaymentStepHeader({ locale, onExpired, kind = 'appointment', aPagarHoy, cotizando = false, enDuda = false }: PaymentStepHeaderProps) {
  const [secondsLeft, setSecondsLeft] = useState<number>(0)

  const conReloj = kind === 'appointment'

  useLayoutEffect(() => {
    // Task 13: una clase (o una mesa) no se aparta (el SERVIDOR no guarda nada al llegar aquí): sin reloj, sin apartado visual y sin vencer.
    if (!conReloj) return
    let expiresAt = slotHoldExpiresAt.value
    // Visual-only fallback: 10-minute countdown from form-step entry. Real hold
    // tokens come from the (future) backend endpoint.
    if (!expiresAt) {
      expiresAt = Date.now() + 10 * 60 * 1000
      slotHoldExpiresAt.value = expiresAt
    }

    function tick() {
      const left = Math.max(0, Math.ceil(((slotHoldExpiresAt.value ?? expiresAt!) - Date.now()) / 1000))
      setSecondsLeft(left)
      if (left <= 0) {
        clearInterval(interval)
        if (onExpired) onExpired()
      }
    }
    const interval = setInterval(tick, 1000)
    tick()
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const mm = String(Math.floor(secondsLeft / 60)).padStart(1, '0')
  const ss = String(secondsLeft % 60).padStart(2, '0')

  // Mientras se cotiza conserva el último título; la primera vez espera en blanco (con su alto) en vez de decir uno y luego otro.
  const ultimo = useRef<number | undefined>(undefined)
  if (aPagarHoy != null) ultimo.current = aPagarHoy
  const titleText = ultimo.current == null && cotizando
    ? '\u00a0'
    : (ultimo.current ?? 0) > 0
      ? (locale === 'en' ? 'Checkout' : 'Proceso de pago')
      : kind === 'table'
        ? (locale === 'en' ? 'Confirm your reservation' : 'Confirma tu reserva')
        : (locale === 'en' ? 'Confirm your appointment' : 'Confirma tu cita')
  const holdText = locale === 'en' ? `You have ${mm}:${ss} min to confirm` : `Tienes ${mm}:${ss} min para confirmar`

  return (
    <div style={{ textAlign: 'center', marginBottom: '24px' }}>
      <h1 style={{
        margin: 0, fontSize: '20px', fontWeight: '700',
        color: 'var(--avq-fg, #111827)',
        letterSpacing: '-0.3px',
      }}>
        {titleText}
      </h1>
      {conReloj && !enDuda && (
        <p style={{
          margin: '4px 0 0', fontSize: '13px',
          color: secondsLeft < 60 ? '#dc2626' : 'var(--avq-muted-fg, #6b7280)',
          fontVariantNumeric: 'tabular-nums',
        }}>
          {holdText}
        </p>
      )}
    </div>
  )
}
