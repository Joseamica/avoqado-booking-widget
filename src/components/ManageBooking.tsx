import { h } from 'preact'
import type { ComponentChildren } from 'preact'
import { useState, useEffect, useRef } from 'preact/hooks'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'
import type { TFunction } from '../i18n'
import { Spinner } from './ui/Spinner'
import { Button } from './ui/Button'
import { Textarea } from './ui/Input'
import * as api from '../api/booking'
import { queReservo } from './PersonasDeLaMesa'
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

type ReservaDeHoy = { status?: string; startsAt?: string; className?: string | null }

/** hz:ea4f509b:D2: la reserva cambió mientras la clienta la veía (409 RESERVATION_CHANGED, no se tocó nada); el texto dice a qué cambió. */
function avisoDeReservaCambiada(d: ReservaDeHoy, t: TFunction, locale: 'en' | 'es', timezone: string): string {
  if (d.status === 'CANCELLED') return t('manage.reservationChangedCancelled')
  if (!d.className || !d.startsAt) return t('manage.reservationChangedGeneric')
  const inicio = new Date(d.startsAt)
  const loc = locale === 'en' ? 'en-US' : 'es-MX'
  return t('manage.reservationChangedNow', {
    className: d.className,
    date: inicio.toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short', timeZone: timezone }),
    time: inicio.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', timeZone: timezone }),
  })
}
const esReservaCambiada = (err: unknown) => (err as { data?: { code?: string } })?.data?.code === 'RESERVATION_CHANGED'
// hz:6ecaa6e1:D2 (Codex r5 #1): mientras el diálogo estaba abierto empezó la clase o cruzó un plazo y ya se devolverían menos clases.
const esDevolucionCambiada = (err: unknown) => (err as { data?: { code?: string } })?.data?.code === 'REFUND_CHANGED'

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
  // hz:dfe25992:D31: la hora (`startsAt`) en que quedó su cambio: se le dice arriba de la ficha mientras siga en ésa y no haga otra cosa.
  const [movida, setMovida] = useState<string | null>(null)
  const avisoRef = useRef<HTMLDivElement & HTMLParagraphElement>(null) // «Listo» o `cambio`, el que haya
  const [cancelReason, setCancelReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  // hz:ea4f509b:D2: aviso de que la reserva cambió mientras la clienta tenía esta página abierta (se relee la vigente).
  const [cambio, setCambio] = useState<string | null>(null)
  // Codex r6 #1: el folio que la clienta veía AL ABRIR «Cancelar Reservación». Si la ficha se relee con el cuadro abierto y la liga ya
  // abre otra clase, se sigue mandando éste y el SERVIDOR contesta «Tu reserva cambió» en vez de cancelar la nueva.
  const folioAlAbrirRef = useRef<string | undefined>(undefined)

  const [querying, setQuerying] = useState(false)
  const [notFound, setNotFound] = useState(false)
  // hz:cf6cbc51:D1 (founder, 7-dic: «como Stripe»): sin respuesta al cancelar, la página REPITE la misma cancelación (el SERVIDOR
  // contesta «Cancelada» aunque ya lo estuviera) en vez de leer la ficha para adivinar. `reintentando`: va en un intento repetido;
  // `sinConfirmar`: se acabaron los intentos sin respuesta. En los dos no se sabe cómo quedó: no se enseñan su estado ni su saldo.
  const [reintentando, setReintentando] = useState(false)
  const [sinConfirmar, setSinConfirmar] = useState(false)
  // r13 #1: el reloj del intento de cancelar (y la pausa entre intentos); se limpia al salir de la ficha (sin cortar la petición).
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

  function startRound(initial = false, avisoAlLeer?: (fresh: PublicReservationDetail) => string) {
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
        // hz:dfe25992:D31: el aviso nunca contradice a la ficha: el de una lectura anterior se quita, y «Tu reserva cambió» dice la hora de ésta.
        if (avisoAlLeer) setCambio(avisoAlLeer(fresh))
        else if (!initial) setCambio(null)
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
    setCambio(null)
    setMovida(null)
    setReintentando(false)
    setSinConfirmar(false)
    startRound(true)
    return () => { stopReads(); clearTimeout(relojDeCancelarRef.current); sourceRef.current = { ...sourceRef.current } }
  }, [venueSlug, cancelSecret])

  /** El 409 trae la reserva de hoy; si la vuelven a mover antes de releerla, manda lo que se leyó (el nombre de la clase es el mismo). */
  function avisarCambio(err: unknown) {
    const deHoy = (err as { data?: { details?: ReservaDeHoy } })?.data?.details ?? {}
    const aviso = ({ status, startsAt }: ReservaDeHoy) => avisoDeReservaCambiada({ ...deHoy, status, startsAt }, t, locale, timezone)
    releerConAviso(aviso(deHoy), aviso)
  }

  /** Cierra lo abierto, olvida la reserva de antes y relee la vigente con el aviso arriba (`alLeer`: como queda con lo que se leyó). */
  function releerConAviso(aviso: string, alLeer?: (fresh: PublicReservationDetail) => string) {
    setShowCancel(false)
    setShowReschedule(false)
    setCambio(aviso)
    // Codex r6 #4: la de antes ya no vale: se olvida y se relee la vigente. Si releer falla, la pantalla dice que cambió (sin botones).
    setReservation(null)
    startRound(true, alLeer)
  }

  async function handleCancel() {
    const source = sourceRef.current
    // r16 #1: tocó «Reintentar» (no sabíamos cómo quedó): seguimos sin saberlo hasta que conteste, así que la ficha no vuelve a enseñar
    // lo de antes y se dice que se está reintentando.
    let huboSinRespuesta = sinConfirmar
    stopReads()
    setQuerying(false)
    setCancelling(true)
    setError(null)
    setCambio(null)
    setMovida(null)
    setReintentando(huboSinRespuesta)
    // hz:ea4f509b:D2: la reserva que la clienta VE al tocar; los reintentos repiten la MISMA cancelación, con el mismo código.
    const codigoVisto = folioAlAbrirRef.current ?? reservation?.confirmationCode
    // Lo que el diálogo le prometió devolver (sólo si se lo enseñó): el SERVIDOR no cancela con menos.
    const prometidas = reservation?.cancellation && reservation.cancellation.creditsUsed > 0 ? reservation.cancellation.creditsRefundable : undefined
    // Espera de cada intento y pausas antes de repetir: con la red caída del todo, ~4.5 s hasta «No pudimos confirmar…»; con un
    // SERVIDOR que no contesta, ~35 s como mucho (r12 #1: nunca gira para siempre).
    const PAUSAS = [1_500, 3_000]
    const esperar = (ms: number) => new Promise<void>(r => { relojDeCancelarRef.current = setTimeout(r, ms) })
    try {
      for (let intento = 0; ; intento++) {
        try {
          const tope = new AbortController()
          const cancelada = await Promise.race([
            prometidas === undefined
              ? api.cancelReservation(source.venueSlug, source.cancelSecret, cancelReason || undefined, codigoVisto, tope.signal)
              : api.cancelReservation(source.venueSlug, source.cancelSecret, cancelReason || undefined, codigoVisto, tope.signal, prometidas),
            new Promise<never>((_, reject) => {
              relojDeCancelarRef.current = setTimeout(() => { tope.abort(); reject(new Error('Cancel timed out')) }, 10_000)
            }),
          ]).finally(() => clearTimeout(relojDeCancelarRef.current))
          if (source !== sourceRef.current) return
          setShowCancel(false)
          setSinConfirmar(false)
          // r5 #5 + r16 #3: lo que contestó la cancelación manda sobre la ficha de antes aunque la consulta siguiente falle: nada de
          // «Confirmada» con saldo, y las clases devueltas y el depósito son los que dice el SERVIDOR, no la vista previa del diálogo.
          setReservation(r => (r ? {
            ...r,
            status: cancelada?.status ?? 'CANCELLED',
            aPagarEnLaCita: null,
            ...(cancelada && 'depositStatus' in cancelada ? { depositStatus: cancelada.depositStatus ?? null } : {}),
            ...(cancelada && 'refundStatus' in cancelada ? { refundStatus: cancelada.refundStatus ?? null } : {}),
            ...(r.cancellation ? { cancellation: { ...r.cancellation, creditsRefundable: cancelada?.creditsRefunded ?? 0 } } : {}),
          } : r))
          startRound()
          return
        } catch (err) {
          if (source !== sourceRef.current) return
          // hz:ea4f509b:D2: la reserva cambió (RECEPCIÓN u otro teléfono): es final aunque antes hubo una duda. No se repite: se
          // avisa con la vigente y se relee.
          if (esReservaCambiada(err)) {
            setSinConfirmar(false)
            return avisarCambio(err)
          }
          if (esDevolucionCambiada(err)) {
            setSinConfirmar(false)
            return releerConAviso(t('manage.refundChanged'))
          }
          const status = (err as { status?: number })?.status
          // Sin `status` (red, tope), 408, 429 o 5xx: no sabemos si entró; se repite la MISMA petición (el SERVIDOR contesta
          // «Cancelada» si ya lo estaba).
          const sinSaber = status == null || status >= 500 || status === 408 || status === 429
          // Un rechazo (4xx) es de verdad si llega antes de cualquier duda, o si sigue llegando en el último intento. r16 #2: después
          // de una respuesta perdida puede venir de que la primera todavía está entrando (y se cruzó el plazo), así que se repite.
          if (!sinSaber && (!huboSinRespuesta || intento >= PAUSAS.length)) {
            setSinConfirmar(false)
            setError((err instanceof Error && err.message) || t('errors.generic'))
            return
          }
          huboSinRespuesta = true
          setShowCancel(false)
          if (intento >= PAUSAS.length) {
            setSinConfirmar(true)
            return
          }
          setReintentando(true)
          await esperar(PAUSAS[intento])
          if (source !== sourceRef.current) return
        }
      }
    } finally {
      if (source === sourceRef.current) {
        setCancelling(false)
        setReintentando(false)
      }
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
  // hz:dfe25992:D31: al cerrarse el cuadro, la pantalla se quedaba hasta abajo y no veía ni la hora nueva ni el aviso. El foco, para que lo
  // lea un lector de pantalla. (En Safari, en un recuadro de otro sitio, nada de esto mueve la página de afuera: ve la hora nueva, y el aviso cortado.)
  useEffect(() => {
    if (loading || !(movida || cambio)) return
    avisoRef.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' })
    avisoRef.current?.focus()
  }, [movida, cambio, loading])

  const returnedPaid = depositReturn && !paymentUnfinished
  const awaitingPayment = reservation?.status === 'PENDING' && reservation.depositStatus === 'PENDING' && !returnedPaid

  const noticeKey = awaitingPayment
    ? (paymentCancelled ? 'deposit.notCompleted' : 'deposit.waiting')
    : depositNotice(reservation?.depositStatus ?? null, querying && returnedPaid, depositReturn, reservation?.refundStatus, reservation?.status)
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
        {cambio && <p ref={avisoRef} role="alert" tabIndex={-1} style={{ fontWeight: '600', color: 'var(--avq-fg, #111827)', marginBottom: '4px', outline: 'none' }}>{cambio}</p>}
        <p style={{ fontWeight: cambio ? '400' : '600', color: 'var(--avq-fg, #111827)', marginBottom: '4px' }}>{error ?? t('errors.reservationQueryFailed')}</p>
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
  const quedo = ['PENDING', 'CONFIRMED'].includes(reservation.status) && movida === reservation.startsAt
  const startDate = new Date(reservation.startsAt)
  const endDate = new Date(reservation.endsAt)
  const dateLocale = locale === 'en' ? 'en-US' : 'es-MX'
  // Sólo la primera letra en mayúscula: con `text-transform: capitalize` salía «Jueves, 8 De Octubre De 2026» (Task 14).
  const fecha = startDate.toLocaleDateString(dateLocale, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: timezone,
  })
  const dateStr = fecha.charAt(0).toLocaleUpperCase() + fecha.slice(1)
  const enHora = (d: Date) => d.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: timezone })
  // De una mesa, sólo a qué hora llega: `endsAt` es el rato de la agenda, no lo que le dura la mesa (hz:dfe25992:D21).
  const timeStr = enHora(startDate) + (venueInfo.tableBooking && !reservation.className ? '' : ` - ${enHora(endDate)}`)

  const cuando = {
    date: startDate.toLocaleDateString(dateLocale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: timezone }),
    time: startDate.toLocaleTimeString(dateLocale, { hour: '2-digit', minute: '2-digit', timeZone: timezone }),
  }

  const sc = statusConfig[reservation.status] ?? statusConfig.COMPLETED

  // Mientras no sabemos cómo quedó la cancelación no se enseñan el estado y el saldo de antes, que podrían ya no valer.
  // r17 #1: mientras se cancela (también el primer intento) no se sabe cómo quedó: ni estado ni saldo de antes.
  const revisando = cancelling || reintentando || sinConfirmar
  const puedeCancelar = !isCancelled && reservation.status !== 'COMPLETED' && reservation.status !== 'NO_SHOW' && !!reservation.cancellation?.allowed

  return (
    <div class="avq-animate-in">
      <h2 style={{ fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', marginBottom: '20px' }}>
        {t('manage.title')}
      </h2>

      {quedo && (
        <div
          ref={avisoRef}
          role="status"
          tabIndex={-1}
          style={{
            marginBottom: '16px', padding: '12px 14px', outline: 'none',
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
          {t('manage.movedTo', cuando)}
        </div>
      )}
      {!revisando && financialNotice}
      {error && <p role="alert">{error}</p>}
      {cambio && !quedo && <p ref={avisoRef} role="alert" tabIndex={-1} style={{ outline: 'none' }}>{cambio}</p>}
      {reintentando ? <p role="status">{t('manage.cancelRetrying')}</p> : sinConfirmar && <p role="alert">{t('errors.cancelUnconfirmed')}</p>}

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

      {/* hz:ea4f509b:D2: la liga de una reserva que se cambió de clase abre la vigente (ésta): se dice a qué clase pasó. */}
      {reservation.changedFrom && !quedo && (
        <div
          role="status"
          style={{
            marginBottom: '16px', padding: '12px 14px', borderRadius: '12px',
            background: 'var(--avq-muted, #f8f9fb)', border: '1px solid var(--avq-border, #e8eaed)',
            color: 'var(--avq-fg, #111827)', fontSize: '13px', fontWeight: '500',
          }}
        >
          {t('manage.changedTo', cuando)}
        </div>
      )}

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

        {queReservo(reservation, venueInfo, t) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '8px', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            </div>
            <p style={{ margin: 0, fontSize: '14px', color: 'var(--avq-fg, #111827)' }}>{queReservo(reservation, venueInfo, t)}</p>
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
                <span>
                  {t('manage.refundPreview', {
                    refunded: reservation.cancellation.creditsRefundable,
                    total: reservation.cancellation.creditsUsed,
                  })}
                  {(reservation.cancellation.creditsLostToExpiry ?? 0) > 0 &&
                    ` ${(reservation.cancellation.creditsLostToExpiry ?? 0) === 1
                      ? t('manage.expiredLostOne')
                      : t('manage.expiredLostSome', { count: reservation.cancellation.creditsLostToExpiry ?? 0 })}`}
                </span>
              ) : (reservation.cancellation.creditsLostToExpiry ?? 0) > 0 ? (
                // hz:cc60a312:D1 (founder, «2»): con el paquete vencido, cancelar le hace perder la clase: se le ofrece cambiarla.
                <div>
                  <span>
                    {/* Codex código r2 #6: aquí no se devuelve nada, así que pierde TODO lo que usó (la política pudo devolver menos). */}
                    {reservation.cancellation.creditsUsed === 1
                      ? t('manage.expiredNoRefundOne')
                      : t('manage.expiredNoRefund', { count: reservation.cancellation.creditsUsed })}{' '}
                    {reservation.reschedule?.allowed
                      ? t('manage.expiredChangeIt')
                      : venueInfo.phone
                        ? t('manage.expiredAskStudioPhone', { phone: venueInfo.phone })
                        : t('manage.expiredAskStudio')}
                  </span>
                  {reservation.reschedule?.allowed && (
                    <div style={{ marginTop: '10px' }}>
                      <Button
                        variant="outline"
                        fullWidth
                        disabled={cancelling}
                        onClick={() => { setShowCancel(false); stopReads(); setQuerying(false); setCambio(null); setMovida(null); setShowReschedule(true) }}
                      >
                        {t('manage.rescheduleButton', { defaultValue: 'Cambiar horario' })}
                      </Button>
                    </div>
                  )}
                </div>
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
            onSuccess={({ confirmationCode, status, startsAt, endsAt }) => {
              if (renderSource !== sourceRef.current) return
              setShowReschedule(false)
              // hz:dfe25992:D31: como al cancelar, lo que contestó el SERVIDOR manda sobre la ficha de antes aunque la consulta siguiente falle.
              // Si puede cancelar o cambiar, y qué se le devuelve, eran de la hora de antes: apagados hasta releerla.
              const porReleer = { allowed: false, minHoursBeforeStart: null }
              setReservation(r => (r ? {
                ...r, confirmationCode, status, startsAt, endsAt,
                cancellation: r.cancellation && { ...r.cancellation, ...porReleer },
                reschedule: r.reschedule && { ...r.reschedule, ...porReleer },
              } : r))
              setMovida(startsAt)
              // Cambio de clase: la reserva de ahora es otra, y esta misma liga ya la abre (con el aviso de a qué clase pasó).
              startRound()
            }}
            onChanged={err => {
              if (renderSource !== sourceRef.current) return
              avisarCambio(err)
            }}
            onDudosa={pedida => {
              if (renderSource !== sourceRef.current) return
              if (pedida) setMovida(pedida) // si la que se lee ya trae esa hora, sí quedó
              // Dirección A (7-dic): no se supo si el cambio quedó; esta liga abre la reserva vigente (la nueva si sí quedó).
              releerConAviso(t('manage.rescheduleUnknownOutcome'))
            }}
            onCancel={() => setShowReschedule(false)}
          />
        </div>
      )}

      {/* Actions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {sinConfirmar && (
          <Button variant="destructive" fullWidth onClick={handleCancel} disabled={cancelling}>{t('manage.cancelRetry')}</Button>
        )}
        {!revisando && !isCancelled && reservation.status !== 'COMPLETED' && reservation.status !== 'NO_SHOW' && !showCancel && !showReschedule && (
          <>
            {/* Reschedule — primary outline. Disabled when out of window. */}
            {reservation.reschedule && (
              <Button
                variant="outline"
                fullWidth
                // r11 #1: la clienta eligió otra cosa: el aviso de la cancelación sin respuesta ya no aplica
                onClick={() => { stopReads(); setQuerying(false); setCambio(null); setMovida(null); setShowReschedule(true) }}
                disabled={!reservation.reschedule.allowed}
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
                onClick={() => {
                  folioAlAbrirRef.current = reservation.confirmationCode
                  setShowCancel(true)
                }}
                disabled={!reservation.cancellation.allowed}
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
        {!revisando && (
          <Button variant="outline" fullWidth disabled={querying || cancelling || showReschedule} onClick={() => startRound()}>
            {t('manage.checkAgain')}
          </Button>
        )}
        <Button variant="outline" fullWidth onClick={onBack}>
          {t('manage.backToBooking')}
        </Button>
      </div>
    </div>
  )
}
