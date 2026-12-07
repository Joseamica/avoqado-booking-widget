import { h } from 'preact'
import type { ComponentChildren } from 'preact'
import { useState, useEffect, useRef } from 'preact/hooks'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'
import type { TFunction } from '../i18n'
import { Spinner } from './ui/Spinner'
import { Button } from './ui/Button'
import { Textarea } from './ui/Input'
import * as api from '../api/booking'
import { RescheduleFlow } from './RescheduleFlow'
import { depositNotice } from '../lib/depositReturn'
import { precio } from '../lib/precio'
import { peticionesDeLaClienta } from '../lib/peticionesDeLaClienta'

interface ManageBookingProps {
  venueSlug: string
  cancelSecret: string
  timezone: string
  locale?: 'en' | 'es'
  /** Venue info — needed by the reschedule mini-flow to drive DatePicker / SeatPicker. */
  venueInfo: PublicVenueInfo
  t: TFunction
  onBack: () => void
  depositReturn?: boolean
  /** D683: regresó de Stripe sin la marca de pago hecho. Con el depósito PENDING, se le dice que falta pagar (no «confirmando»). */
  paymentUnfinished?: boolean
  /** D681: regresó por la liga «atrás» de Stripe (`cancel_url`). Sólo cambia el texto: el lugar lo suelta el aviso de Stripe. */
  paymentCancelled?: boolean
  /**
   * Task 14: al volver de Stripe, una reserva de CLASE ya `CONFIRMED` y con el depósito `PAID` enseña «¡Tu lugar está apartado!»
   * (lo que pinta esta función) en vez de «Gestionar». Pendiente, fallida, vencida o reembolsada: «Gestionar» como hoy, con su espera
   * y sus avisos. `verGestion` deja ver «Gestionar» de esta reserva.
   */
  confirmacionDeClase?: (reservation: PublicReservationDetail, verGestion: () => void) => ComponentChildren
  /** Fix r1 #1: esa pantalla ya se enseñó para ESTA reserva (se lee al abrir): volver desde «Mi cuenta» abre «Gestionar». */
  confirmacionYaVista?: boolean
  /** Fix r1 #1: se enseñó la pantalla de «Listo» de esta reserva. */
  onConfirmacionVista?: () => void
}

const statusConfig: Record<string, { bg: string; text: string }> = {
  PENDING: { bg: '#fef9c3', text: '#854d0e' },
  CONFIRMED: { bg: '#dcfce7', text: '#166534' },
  CHECKED_IN: { bg: '#dbeafe', text: '#1e40af' },
  COMPLETED: { bg: '#f3f4f6', text: '#1f2937' },
  CANCELLED: { bg: '#fee2e2', text: '#991b1b' },
  NO_SHOW: { bg: '#ffedd5', text: '#9a3412' },
}

export function ManageBooking({ venueSlug, cancelSecret, timezone, locale = 'es', venueInfo, t, onBack, depositReturn = false, paymentUnfinished = false, paymentCancelled = false, confirmacionDeClase, confirmacionYaVista = false, onConfirmacionVista }: ManageBookingProps) {
  const [reservation, setReservation] = useState<PublicReservationDetail | null>(null)
  // Se lee al abrir (no después): marcarla vista mientras se ve no la quita de la pantalla; al volver de «Mi cuenta», «Gestionar».
  const yaVista = useRef(confirmacionYaVista)
  yaVista.current = confirmacionYaVista
  const [verGestion, setVerGestion] = useState(confirmacionYaVista)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showCancel, setShowCancel] = useState(false)
  const [showReschedule, setShowReschedule] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelling, setCancelling] = useState(false)

  const [querying, setQuerying] = useState(false)
  const [notFound, setNotFound] = useState(false)
  // hz:cf6cbc51:D1 r9 #1: la cancelación no tuvo respuesta. «revisando» hasta que llega la primera lectura; luego, lo que ella diga.
  // r14 #1: «sinConsulta» = la consulta también falló: no se sabe cómo quedó hasta consultar de nuevo.
  const [sinRespuesta, setSinRespuesta] = useState<'revisando' | 'sabido' | 'sinConsulta' | null>(null)
  // r13 #2 + r14 #2: el motivo del rechazo de una cancelación. Se enseña hasta releer la ficha (`revisado`); si ya está cancelada, se
  // dice eso en vez del motivo.
  const [rechazo, setRechazo] = useState<{ motivo: string; revisado: boolean } | null>(null)
  // r13 #1: el reloj de 15 s de la cancelación en camino; se limpia al salir de la ficha (sin cortar la petición).
  const relojDeCancelarRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const sourceRef = useRef({ venueSlug, cancelSecret })
  if (sourceRef.current.venueSlug !== venueSlug || sourceRef.current.cancelSecret !== cancelSecret) {
    sourceRef.current = { venueSlug, cancelSecret }
  }
  const renderSource = sourceRef.current
  const generationRef = useRef(0)
  const stopRef = useRef<(() => void) | null>(null)

  function stopReads() {
    generationRef.current++
    stopRef.current?.()
    stopRef.current = null
  }

  function startRound(initial = false) {
    stopReads()
    const generation = generationRef.current
    const source = sourceRef.current
    const current = () => generation === generationRef.current && source === sourceRef.current
    let controller: AbortController | null = null
    let timeout: ReturnType<typeof setTimeout> | undefined
    let next: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    stopRef.current = () => { controller?.abort(); clearTimeout(timeout); clearTimeout(next) }
    setError(null)
    // r15 #1: una consulta nueva no borra la duda de una cancelación sin respuesta: vuelve a «revisando» hasta que llegue.
    setSinRespuesta(s => (s ? 'revisando' : null))
    setNotFound(false)
    setQuerying(true)
    setLoading(initial)

    async function read() {
      if (!current()) return
      attempts++
      controller = new AbortController()
      try {
        const timedOut = new Promise<never>((_, reject) => {
          timeout = setTimeout(() => { controller?.abort(); reject(new Error('Reservation read timed out')) }, 10000)
        })
        const fresh = await Promise.race([
          api.getReservation(source.venueSlug, source.cancelSecret, controller.signal), timedOut,
        ])
        if (!current()) return
        setReservation(fresh)
        setSinRespuesta(s => (s ? 'sabido' : s))
        setRechazo(r => r && { ...r, revisado: true })
        setLoading(false)
        if (fresh.depositStatus === 'PENDING' && attempts < 12) {
          next = setTimeout(read, 2500)
        } else {
          setQuerying(false)
        }
      } catch (err) {
        if (!current()) return
        const missing = (err as { status?: number })?.status === 404
        setNotFound(missing)
        setSinRespuesta(s => (s === 'revisando' ? 'sinConsulta' : null))
        setRechazo(r => r && { ...r, revisado: true })
        if (missing) setReservation(null)
        setError(t(missing ? 'errors.reservationNotFound' : 'errors.reservationQueryFailed'))
        setLoading(false)
        setQuerying(false)
      } finally {
        clearTimeout(timeout)
      }
    }
    void read()
  }

  useEffect(() => {
    setReservation(null)
    setVerGestion(yaVista.current)
    setShowCancel(false)
    setShowReschedule(false)
    setCancelReason('')
    setCancelling(false)
    setRechazo(null)
    setSinRespuesta(null)
    startRound(true)
    return () => { stopReads(); clearTimeout(relojDeCancelarRef.current); sourceRef.current = { ...sourceRef.current } }
  }, [venueSlug, cancelSecret])

  async function handleCancel() {
    const source = sourceRef.current
    stopReads()
    setQuerying(false)
    setCancelling(true)
    setError(null)
    setSinRespuesta(null) // r10 #2: el intento nuevo trae su propia respuesta; el aviso del anterior ya no aplica
    setRechazo(null)
    try {
      // hz:cf6cbc51:D1 r12 #1: la espera tiene tope, como la consulta: a los 15 s cuenta como «sin respuesta» (no trae `status`) y
      // se revisa cómo quedó. Sin tope, una respuesta que se queda a medias dejaba la pantalla girando para siempre.
      const tope = new AbortController()
      const cancelada = await Promise.race([
        api.cancelReservation(source.venueSlug, source.cancelSecret, cancelReason || undefined, tope.signal),
        new Promise<never>((_, reject) => {
          relojDeCancelarRef.current = setTimeout(() => { tope.abort(); reject(new Error('Cancel timed out')) }, 15000)
        }),
      ]).finally(() => clearTimeout(relojDeCancelarRef.current))
      if (source !== sourceRef.current) return
      setShowCancel(false)
      // hz:cf6cbc51:D1 r5 #5: lo que dijo la cancelación ya vale, aunque la consulta siguiente falle: nada de «Confirmada» con saldo.
      setReservation(r => (r ? { ...r, status: cancelada?.status ?? 'CANCELLED', aPagarEnLaCita: null } : r))
      startRound()
    } catch (err) {
      if (source !== sourceRef.current) return
      // hz:cf6cbc51:D1 r6 #8: sin respuesta del SERVIDOR (red caída o respuesta perdida) no sabemos si se canceló: se vuelve a
      // consultar y la ficha enseña lo que diga el SERVIDOR (si la consulta también falla, lo dice). Un rechazo trae su motivo.
      // r15 #2: un 5xx (p. ej. un 502 de un intermediario) tampoco es un rechazo: la cancelación pudo guardarse.
      const status = (err as { status?: number })?.status
      if (status == null || status >= 500) {
        setShowCancel(false)
        startRound()
        // r7 #5 + r8 #4 + r9 #1: el aviso queda aunque la consulta diga que sigue confirmada, y sale del estado: «revisando» hasta la
        // primera lectura y después cómo quedó (si la consulta falla, sólo dice que no pudo consultar).
        setSinRespuesta('revisando')
        return
      }
      const serverMsg = err instanceof Error && err.message ? err.message : ''
      // r13 #2: un rechazo puede venir de que la cancelación anterior (la que no tuvo respuesta) sí entró: se relee la ficha y, si
      // ya está cancelada, se dice eso en vez del motivo.
      setShowCancel(false)
      startRound()
      setRechazo({ motivo: serverMsg || t('errors.generic'), revisado: false })
    } finally {
      if (source === sourceRef.current) setCancelling(false)
    }
  }

  // D681/D683: texto honesto, sin tocar el SERVIDOR (el lugar lo suelta el aviso de Stripe cuando vence la liga). Sólo quien volvió
  // por la liga de pago hecho lee «Estamos confirmando». Con la reserva y el depósito aún pendientes, cualquiera otro lee que falta
  // su pago (y, si volvió por «atrás», que no se completó). Con cualquier otro estado del depósito (pagado, reembolsado, vencido…)
  // manda ese estado.
  const conConfirmacion = !!(
    confirmacionDeClase && depositReturn && !verGestion && reservation?.className
    && reservation.status === 'CONFIRMED' && reservation.depositStatus === 'PAID'
  )
  useEffect(() => { if (conConfirmacion) onConfirmacionVista?.() }, [conConfirmacion])

  const returnedPaid = depositReturn && !paymentUnfinished
  const awaitingPayment = reservation?.status === 'PENDING' && reservation.depositStatus === 'PENDING' && !returnedPaid

  const noticeKey = awaitingPayment
    ? (paymentCancelled ? 'deposit.notCompleted' : 'deposit.waiting')
    : depositNotice(reservation?.depositStatus ?? null, querying && returnedPaid, depositReturn)
  // hz:cf6cbc51:D1 + D3: sin depósito no hay aviso de su estado, pero «Pagas $X en la cita» se sigue enseñando.
  const aPagarEnLaCitaDeLaFicha = reservation?.aPagarEnLaCita ?? 0
  const financialNotice = (noticeKey || aPagarEnLaCitaDeLaFicha > 0) && (
    <div role="status" aria-live="polite" style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '12px', background: 'var(--avq-muted, #f8f9fb)', fontSize: '13px' }}>
      {noticeKey && t(noticeKey)}
      {/* hz:cf6cbc51:D1 r3 #6: lo que falta pagar en la cita (antes sólo se veía el estado del anticipo). */}
      {aPagarEnLaCitaDeLaFicha > 0 && (
        <div style={{ marginTop: noticeKey ? '4px' : 0 }}>{t('deposit.owedAtAppointment', { monto: precio(aPagarEnLaCitaDeLaFicha, 'MXN', locale) })}</div>
      )}
    </div>
  )

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center', justifyContent: 'center', padding: '64px 0' }}>
        <Spinner size={28} />
        {depositReturn && financialNotice}
      </div>
    )
  }

  if (!reservation) {
    return (
      <div class="avq-animate-in" style={{ padding: '48px 0', textAlign: 'center' }}>
        <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #9ca3af)" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        </div>
        <p style={{ fontWeight: '600', color: 'var(--avq-fg, #111827)', marginBottom: '4px' }}>{error ?? t('errors.reservationQueryFailed')}</p>
        {notFound && <p style={{ fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', marginBottom: '20px' }}>{t('errors.reservationNotFoundDescription')}</p>}
        {depositReturn && financialNotice}
        {!notFound && <Button variant="outline" disabled={querying} onClick={() => startRound()}>{t('manage.checkAgain')}</Button>}
        <Button variant="outline" onClick={onBack}>{t('actions.goBack')}</Button>
      </div>
    )
  }

  if (conConfirmacion && confirmacionDeClase) {
    return <>{confirmacionDeClase(reservation, () => setVerGestion(true))}</>
  }

  const isCancelled = reservation.status === 'CANCELLED'
  const startDate = new Date(reservation.startsAt)
  const endDate = new Date(reservation.endsAt)
  const dateLocale = locale === 'en' ? 'en-US' : 'es-MX'
  // Sólo la primera letra en mayúscula: con `text-transform: capitalize` salía «Jueves, 8 De Octubre De 2026» (Task 14).
  const fecha = startDate.toLocaleDateString(dateLocale, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone,
  })
  const dateStr = fecha.charAt(0).toLocaleUpperCase() + fecha.slice(1)
  const timeStr = `${startDate.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: timezone })} - ${endDate.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: timezone })}`

  const sc = statusConfig[reservation.status] ?? statusConfig.COMPLETED

  // r10 #1 + r14: mientras no sabemos cómo quedó la cancelación (revisando, la consulta falló o un rechazo sin releer), no se actúa
  // sobre la ficha (cambiar horario detenía la consulta) ni se enseñan su estado y su saldo de antes, que podrían ya no valer.
  const revisando = sinRespuesta === 'revisando' || sinRespuesta === 'sinConsulta' || (!!rechazo && !rechazo.revisado)
  const puedeCancelar = !isCancelled && reservation.status !== 'COMPLETED' && reservation.status !== 'NO_SHOW' && !!reservation.cancellation?.allowed

  return (
    <div class="avq-animate-in">
      <h2 style={{ fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', marginBottom: '20px' }}>
        {t('manage.title')}
      </h2>

      {!revisando && financialNotice}
      {error && sinRespuesta !== 'sinConsulta' && <p role="alert">{error}</p>}
      {rechazo && (
        <p role="alert">
          {!rechazo.revisado ? t('errors.cancelChecking') : isCancelled ? t('errors.cancelAlreadyCancelled') : rechazo.motivo}
        </p>
      )}
      {sinRespuesta && (
        <p role="alert">
          {/* r13 #2 (founder, 7-dic: «Nunca afirmar»): la consulta puede adelantarse a una cancelación que sigue en camino, así que
              nunca se dice «no se canceló»: se dice cómo aparece ahora y, si todavía puede, que reintentar es seguro (r10 #3). */}
          {sinRespuesta === 'revisando' ? t('errors.cancelNoAnswerChecking')
            : sinRespuesta === 'sinConsulta' ? t('errors.cancelNoAnswerUnknown')
            : reservation.status === 'CANCELLED' ? t('errors.cancelNoAnswerCancelled')
            : t(puedeCancelar ? 'errors.cancelNoAnswerNotCancelled' : 'errors.cancelNoAnswerNotCancelledFinal',
              { estado: t(`status.${reservation.status}`) })}
        </p>
      )}

      {/* Status (r14: oculto mientras no sabemos cómo quedó la cancelación) */}
      {!revisando && <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
        <span style={{
          borderRadius: '8px', padding: '4px 12px',
          fontSize: '12px', fontWeight: '600',
          background: sc.bg, color: sc.text,
          letterSpacing: '0.02em',
        }}>
          {t(`status.${reservation.status}`)}
        </span>
      </div>}

      {/* Code */}
      <div style={{
        borderRadius: '14px', padding: '16px',
        background: 'var(--avq-muted, #f8f9fb)',
        border: '1px solid var(--avq-border, #e8eaed)',
        textAlign: 'center', marginBottom: '16px',
      }}>
        <p style={{ margin: '0 0 4px', fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', fontWeight: '500', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
          {t('confirmation.code')}
        </p>
        <p style={{ margin: 0, fontSize: '26px', fontWeight: '700', letterSpacing: '0.06em', color: 'var(--avq-fg, #111827)' }}>
          {reservation.confirmationCode}
        </p>
      </div>

      {/* Refund result — visible after a CANCELLED transition that returned credits */}
      {isCancelled && reservation.cancellation && reservation.cancellation.creditsRefundable > 0 && (
        <div
          role="status"
          aria-live="polite"
          style={{
            marginBottom: '16px', padding: '12px 14px',
            borderRadius: '12px',
            background: 'var(--avq-success-bg)',
            border: '1px solid var(--avq-success-border)',
            color: 'var(--avq-success-fg)', fontSize: '13px', fontWeight: '500',
            display: 'flex', alignItems: 'center', gap: '10px',
          }}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-success-accent)" stroke-width="2" aria-hidden="true">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
          </svg>
          {/* D687: con un Ilimitado no se «devuelven créditos»: el pase queda igual (como dijo el diálogo de cancelar). */}
          {reservation.cancellation.unlimited
            ? t('manage.unlimitedKept')
            : t('manage.refundedSuccess', { count: reservation.cancellation.creditsRefundable })}
        </div>
      )}

      {/* Details */}
      <div style={{
        borderRadius: '14px', border: '1px solid var(--avq-border, #e8eaed)',
        padding: '16px', marginBottom: '20px',
        display: 'flex', flexDirection: 'column', gap: '14px',
      }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
          <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          </div>
          <div>
            <p style={{ margin: 0, fontSize: '14px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>{dateStr}</p>
            <p style={{ margin: '2px 0 0', fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)' }}>{timeStr}</p>
          </div>
        </div>

        {reservation.product && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </div>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--avq-fg, #111827)' }}>{reservation.product.name}</p>
          </div>
        )}

        {peticionesDeLaClienta(reservation.specialRequests) && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            </div>
            <div>
              <p style={{ margin: '0 0 2px', fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>{t('manage.specialRequests')}</p>
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)' }}>{peticionesDeLaClienta(reservation.specialRequests)}</p>
            </div>
          </div>
        )}
      </div>

      {/* Cancel dialog inline */}
      {showCancel && (
        <div style={{
          borderRadius: '14px', border: '1.5px solid var(--avq-danger-border)',
          background: 'var(--avq-danger-bg)', padding: '16px',
          marginBottom: '16px',
        }}>
          <h3 style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: '600', color: 'var(--avq-danger-fg)' }}>{t('manage.cancelTitle')}</h3>
          <p style={{ margin: '0 0 14px', fontSize: '13px', color: 'var(--avq-danger-accent)', opacity: 0.9 }}>{t('manage.cancelDescription')}</p>

          {/* Refund policy preview — only when this booking actually used credits */}
          {reservation.cancellation && reservation.cancellation.creditsUsed > 0 && (
            <div style={{
              marginBottom: '14px', padding: '11px 13px',
              borderRadius: '10px',
              border: '1px solid var(--avq-warning-border)',
              background: 'var(--avq-warning-bg)',
              fontSize: '12px', color: 'var(--avq-warning-fg)',
              lineHeight: '1.5',
            }}>
              {reservation.cancellation.unlimited ? (
                // D679: todos sus canjes son de un Ilimitado: cancelar no le quita nada (ni en la ventana tardía).
                <span>{t('manage.unlimitedCancelFree')}</span>
              ) : reservation.cancellation.creditsRefundable > 0 ? (
                <span>{t('manage.refundPreview', {
                  refunded: reservation.cancellation.creditsRefundable,
                  total: reservation.cancellation.creditsUsed,
                })}</span>
              ) : (
                <span>{t('manage.noRefund', { count: reservation.cancellation.creditsUsed })}</span>
              )}
            </div>
          )}

          <div style={{ marginBottom: '14px' }}>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--avq-danger-fg)', marginBottom: '6px' }}>{t('manage.cancelReasonLabel')}</label>
            <Textarea
              value={cancelReason}
              onInput={(e) => setCancelReason((e.target as HTMLTextAreaElement).value)}
              placeholder={t('manage.cancelReasonPlaceholder')}
              rows={2}
            />
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {/* r11 #2: con la cancelación en camino no se sale del diálogo (no se abre «Cambiar horario» a media cancelación) */}
            <Button variant="outline" onClick={() => setShowCancel(false)} disabled={cancelling} class="flex-1">{t('actions.goBack')}</Button>
            <Button variant="destructive" onClick={handleCancel} disabled={cancelling} class="flex-1">
              {cancelling ? <Spinner size={16} /> : t('manage.cancelConfirm')}
            </Button>
          </div>
        </div>
      )}

      {/* Reschedule inline mini-flow */}
      {showReschedule && (
        <div style={{
          marginBottom: '16px', padding: '14px',
          borderRadius: '14px', border: '1px solid var(--avq-border, #e8eaed)',
          background: 'var(--avq-bg, #fff)',
        }}>
          <RescheduleFlow
            venueSlug={venueSlug}
            cancelSecret={cancelSecret}
            reservation={reservation}
            venueInfo={venueInfo}
            t={t}
            onSuccess={() => {
              if (renderSource !== sourceRef.current) return
              setShowReschedule(false)
              startRound()
            }}
            onCancel={() => setShowReschedule(false)}
          />
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {!isCancelled && reservation.status !== 'COMPLETED' && reservation.status !== 'NO_SHOW' && !showCancel && !showReschedule && (
          <>
            {/* Reschedule — primary outline. Disabled when out of window. */}
            {reservation.reschedule && (
              <Button
                variant="outline"
                fullWidth
                // r11 #1: la clienta eligió otra cosa: el aviso de la cancelación sin respuesta ya no aplica
                onClick={() => { stopReads(); setQuerying(false); setSinRespuesta(null); setRechazo(null); setShowReschedule(true) }}
                disabled={!reservation.reschedule.allowed || revisando}
                title={!reservation.reschedule.allowed && reservation.reschedule.minHoursBeforeStart != null
                  ? t('manage.rescheduleDisabledTooltip', {
                      defaultValue: 'Solo puedes cambiar el horario hasta {{hours}}h antes del inicio.',
                      hours: reservation.reschedule.minHoursBeforeStart,
                    })
                  : undefined}
              >
                {t('manage.rescheduleButton', { defaultValue: 'Cambiar horario' })}
              </Button>
            )}
            {reservation.cancellation && (
              <Button
                variant="destructive"
                fullWidth
                onClick={() => setShowCancel(true)}
                disabled={!reservation.cancellation.allowed || revisando}
                title={!reservation.cancellation.allowed && reservation.cancellation.minHoursBeforeStart != null
                  ? t('manage.cancelDisabledTooltip', {
                      defaultValue: 'Solo puedes cancelar hasta {{hours}}h antes del inicio.',
                      hours: reservation.cancellation.minHoursBeforeStart,
                    })
                  : undefined}
              >
                {t('manage.cancelButton')}
              </Button>
            )}
          </>
        )}
        <Button variant="outline" fullWidth disabled={querying || cancelling || showReschedule} onClick={() => startRound()}>
          {t('manage.checkAgain')}
        </Button>
        <Button variant="outline" fullWidth onClick={onBack}>
          {t('manage.backToBooking')}
        </Button>
      </div>
    </div>
  )
}
