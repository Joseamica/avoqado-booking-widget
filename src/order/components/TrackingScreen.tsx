import { h } from 'preact'
import { useContext, useEffect, useId, useRef, useState } from 'preact/hooks'
import { textoDeEspera } from '../alLlegar'
import { ApiError, abandonPayment, cancelOrder, getTracking } from '../api'
import { checkoutOf, continuarAlPago, errorText, nav } from '../checkout'
import { avisarSiCambio, emitMenuAbierto } from '../events'
import { formatTime } from '../hours'
import { createOrderT } from '../i18n'
import { formatMXN } from '../money'
import { aQueHora, lineaDeEspera, urlDeSalida } from '../salida'
import { abandonPending, clearAbandon, clearLastOrder, loadLastOrder, markAbandon, salidaDelPedido, saveLastOrder } from '../session'
import { llaveDelPedido, soltarCompraConTarjeta } from '../attempt'
import { OrderStoreContext } from '../store'
import { Icono } from '../../components/ui/Icono'
import { isFinalStatus, type GuardadoVista, type OnlineOrderStatus, type Tracking, type TrackingResponse } from '../types'
import { GuardadoCard } from './GuardadoCard'
import { focusLost } from './focus'
import { Notice, type NoticeIcon } from './StoreStatusBanner'
import { VenueMark } from './VenueMark'
import { optionsText } from './lineOptions'

const POLL_MS = 10_000
/** Un pedido guardado (pagar al llegar) cambia poco: se relee cada minuto (y al volver a la pestaña). */
const GUARDADO_POLL_MS = 60_000
/** «En vivo» sólo con una lectura así de reciente: caben una perdida y una respuesta lenta. */
const EN_VIVO_MS = 3 * POLL_MS
/** Los 4 pasos del avance, en orden. Rechazado, vencido y cancelado no tienen paso: ahí no se pinta el avance. */
const STEPS = ['received', 'preparing', 'ready', 'completed'] as const
const STEP_OF: Partial<Record<OnlineOrderStatus, number>> = { PENDING_ACCEPTANCE: 0, ACCEPTED: 1, READY: 2, COMPLETED: 3 }
/** Cerrado sin entregar (también el borrador de tarjeta que no se pagó): ahí la línea del dinero dice qué pasó con la tarjeta. */
const CLOSED: ReadonlySet<OnlineOrderStatus> = new Set(['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_STAFF', 'PAYMENT_NOT_COMPLETED'])
/** Fase 2: un pedido final cuyo dinero sigue en duda (apartado, cobrándose o liberándose) se sigue sondeando (Codex plan r1 #3). */
const MONEY_IN_DOUBT: ReadonlySet<string> = new Set(['AUTHORIZED', 'CONFIRMING', 'RELEASING'])
/** Un folio de «Nadie» vencido se sigue consultando 2 h después de su hora: un efectivo registrado tarde lo pasa a «PAGADO». */
const LATE_MONEY_MS = 2 * 60 * 60_000
const isFolioOf = (r: Tracking) => r.requiresAcceptance === false && r.paymentMode !== 'CARD_ONLINE'
/** D661: pagado con tarjeta en línea en «Nadie»: se aparta al pagar y se cobra cuando una caja lo abre (nadie lo acepta). */
const isNadieCard = (r: Tracking) => r.requiresAcceptance === false && r.paymentMode === 'CARD_ONLINE'
/** D661: ya no es para recoger: se devolvió, se está devolviendo o el cierre del día lo dio por «No lo recogió». */
const nadieCardClosedOut = (r: Tracking) => !!(r.refundedAt || r.refund || r.notPickedUpAt)
/** Un folio vencido o cancelado sin dinero sigue en la ventana de 2 h: el menú lo recuerda y el seguimiento lo consulta. */
const LAPSED: ReadonlySet<OnlineOrderStatus> = new Set(['EXPIRED', 'CANCELLED_BY_STAFF', 'CANCELLED_BY_CUSTOMER'])
export const isLapsedFolio = (r: Tracking) => isFolioOf(r) && LAPSED.has(r.status)
/** Con dinero el servidor lo revive (ACCEPTED, luego READY/COMPLETED): se sigue hasta 24 h. */
/** Un vencido o cancelado que dice `paid` y nunca se revive deja de consultarse a las 24 h (Wc1-m1). */
const CANCELLED_PAID_MS = 24 * 60 * 60_000
export const lateWindowOpen = (r: Tracking) => {
  if (!isLapsedFolio(r)) return false
  // Con dinero el servidor lo revive en ~30 s; si en 24 h no lo hizo, ya no se espera más (ni se recuerda en el menú).
  return Date.now() < Date.parse(r.acceptDeadlineAt) + (r.paid ? CANCELLED_PAID_MS : LATE_MONEY_MS)
}
/** D661: la devolución de un «Nadie» con tarjeta va en camino, o ya se hizo y el pedido todavía no cierra «Devuelto» (ronda 1 M3). */
const refundOpen = (r: Tracking) =>
  isNadieCard(r) && (r.refund?.status === 'PENDING' || (r.refund?.status === 'DONE' && !r.refundedAt))
/**
 * D661: con esa devolución abierta tampoco se para (aunque el pedido ya sea final), pero sólo 2 h desde que esta vista la vio
 * (`refundSince`; ronda 1 M8): lo que pase después lo trae la relectura al volver a la vista.
 */
const done = (r: Tracking, refundSince: number | null) =>
  isFinalStatus(r.status) && !MONEY_IN_DOUBT.has(r.cardStatus ?? '') && !lateWindowOpen(r)
  && !(refundOpen(r) && (refundSince == null || Date.now() < refundSince + LATE_MONEY_MS))
/**
 * Ronda 2 #3 (Ruling 56): un pedido con tarjeta ya devuelto (`refundedAt`) se relee cada 10 min con la pestaña a la vista, hasta 24 h
 * desde que esta vista lo vio así: el SERVIDOR vuelve a revisar la devolución y el banco puede regresarla.
 */
const REFUNDED_POLL_MS = 10 * 60_000
const REFUNDED_WATCH_MS = 24 * 60 * 60_000
const FOLIO_STEPS = ['order', 'paid', 'ready', 'completed'] as const
const FOLIO_PAID: ReadonlySet<OnlineOrderStatus> = new Set(['ACCEPTED', 'READY', 'COMPLETED'])
const FOLIO_VOID: ReadonlySet<OnlineOrderStatus> = new Set(['CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_STAFF', 'REJECTED', 'PAYMENT_NOT_COMPLETED'])
/** Abono sin pagar del todo (R18): la cuenta no vence, así que no hay cuenta regresiva ni «se cancela solo». */
export const partialOf = (r: Tracking) => isFolioOf(r) && r.status === 'PENDING_ACCEPTANCE' && !r.paid && (r.amountPaid ?? 0) > 0 && r.remaining != null
export const partialLine = (r: Tracking, t: ReturnType<typeof createOrderT>, locale: 'es' | 'en') =>
  t('tracking.folio.partial', { paid: formatMXN(r.amountPaid ?? 0, locale), left: formatMXN(r.remaining ?? 0, locale) })
/**
 * D661: un «Nadie» con tarjeta ya cobrado (y todavía para recoger) se ve como el folio pagado: «¡Pagado!», PAGADO y «En vivo».
 * hz:a5bfc2b4:D1: un folio con `refundedAt` no: es el de una salida que la barra devolvió antes de prepararlo (cierra `COMPLETED`).
 * hz:be9ff982:D1: pagado «al llegar», sólo cuando el banco ya confirmó y mientras no venza.
 */
const folioPaidOf = (r: Tracking) =>
  (isFolioOf(r) && !r.refundedAt && !FOLIO_VOID.has(r.status) && (r.paid || FOLIO_PAID.has(r.status)))
  || (isNadieCard(r) && FOLIO_PAID.has(r.status) && (r.paid || r.cardStatus === 'CAPTURED') && !nadieCardClosedOut(r)
    && (!r.alLlegar || (r.alLlegar.pagado && !r.alLlegar.vencido)))

// Íconos de «Cómo llegar» y «Llamar» (de la maqueta; sólo se usan aquí).
const Pin = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" />
  </svg>
)
const Phone = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
  </svg>
)

/**
 * Seguimiento del pedido. No usa `/info` ni `/menu` (el plan puede haber vencido): todo sale de la respuesta del seguimiento (el logo,
 * si `/info` cargó). Lleva su propio encabezado chico, el titular del estado con su línea de hora, el avance en 4 pasos, el ticket con
 * el folio enorme y los renglones SIN importe (spec §11.2: no cuadraría con cortesías ni descuentos), «Dónde recoger», cancelar y
 * «Pedir algo más». Fase 2 (tarjeta): el borrador «Confirmando tu pago…» (sin folio), el pago no completado, la línea del dinero según
 * `cardStatus`, y el regreso de Stripe: con `?pago=cancelado` primero se avisa al servidor (`abandon-payment`, nunca `cancel`).
 * D661 (tarjeta en «Nadie»): apartado, «Avisando a…»; cobrado, como el folio pagado; luego «no pudo atender», «No lo recogiste»,
 * «Devolviendo…» o «Devuelto», con el estado y el medio de la devolución (regresada por el banco, en el titular). Con la devolución en
 * camino sigue consultando hasta 2 h, y al volver a la vista relee aunque el pedido ya sea final. «Mi equipo» y el folio pagado en caja
 * no cambian. hz:be9ff982:D1: el que se prepara cuando ella llegue dice lo de `textoDeEspera`, igual que «Mi cuenta».
 */
export function TrackingScreen() {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const whereId = useId()
  const token = store.trackingToken.value
  /** La última respuesta buena: el seguimiento de hoy, o el vale de un pedido guardado (`'guardado' in r`). */
  const [resp, setResp] = useState<TrackingResponse | null>(null)
  const tracking: Tracking | null = resp && !('guardado' in resp) ? resp : null
  const guardado: GuardadoVista | null = resp && 'guardado' in resp ? resp.guardado : null
  /**
   * Lo que dejó «Sí, cancelar», hasta la siguiente lectura buena. `CANCELADA`: respondió sólo `{status}` (la cuenta ya había nacido y se canceló):
   * «Cancelaste tu pedido.». `EN_DUDA`: falló, por lo que sea: puede que sí se haya cancelado (hz:a5bfc2b4:D1).
   */
  const [trasCancelar, setTrasCancelar] = useState<'CANCELADA' | 'EN_DUDA' | null>(null)
  /** Ronda 2 #3: la hora de la última lectura buena («Actualizado a las HH:MM» bajo el dinero de un pedido con tarjeta ya final). */
  const [readAt, setReadAt] = useState<number | null>(null)
  /** Llave del aviso de la última consulta fallida: sin red, o el servidor falló (no es lo mismo). */
  const [problem, setProblem] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cancelMsg, setCancelMsg] = useState<{ text: string; tone: 'neutral' | 'warn' | 'error'; icon?: NoticeIcon } | null>(null)
  const refresh = useRef<(relee?: boolean) => Promise<void>>(async () => {})
  /** Mientras se cancela un guardado no se lee, como en el abandono del pago: una lectura de media cancelación ya no diría cómo quedó. */
  const pausar = useRef<(si: boolean) => void>(() => {})
  /** Lo que el sondeo hace al terminar un intento de cancelar (con su respuesta, o `null` si falló): ver el efecto. */
  const afterCancel = useRef<(r: { guardado: GuardadoVista } | { status: string } | null) => void>(() => {})
  const cancelling = useRef(false)
  const cancelBtn = useRef<HTMLButtonElement>(null)
  const noBtn = useRef<HTMLButtonElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  /** «No» cerró la confirmación (y no un intento de cancelar): sólo entonces el foco vuelve a «Cancelar pedido» al cerrarse. */
  const closedByNo = useRef(false)
  /** Cuenta los intentos de cancelar ya resueltos y con la vista refrescada (ver el efecto de abajo). */
  const [settled, setSettled] = useState(0)
  // De regreso de Stripe: se lee UNA vez y se borra de la tienda, así volver a esta pantalla no repite nada. Un abandono que quedó
  // pendiente (falló y se recargó la pestaña) también arranca cancelando (fix ronda 1).
  const [entry] = useState(() => {
    const ret = store.paymentReturn
    store.paymentReturn = null
    return { ret, cancel: ret === 'cancelled' || (!!token && abandonPending(token)) }
  })
  /** «Cancelando el pago…» hasta que el servidor confirma el abandono; sin red o con un 5xx sigue así, con «Reintentar». */
  const [abandoning, setAbandoning] = useState(entry.cancel)
  const [abandonError, setAbandonError] = useState<string | null>(null)
  const retryAbandon = useRef<() => void>(() => {})
  /** «Cancelar el pago» del borrador (volvió de Stripe con «atrás», sin `?pago`): el mismo abandono. */
  const startAbandon = useRef<() => void>(() => {})
  /** hz:16b4e757:D4: «Continuar al pago» del borrador, desde el navegador que lo mandó. */
  const [pagando, setPagando] = useState(false)
  const [pagoError, setPagoError] = useState<string | null>(null)
  /** Cambia al irse de este seguimiento. */
  const visita = useRef(0)
  const seguirAlPago = async () => {
    if (pagando || !token) return
    const esta = visita.current
    setPagando(true)
    setPagoError(null)
    try {
      // Si no se abrió, quizá ya se pagó, se canceló o venció: se relee, y si de verdad falta, se dice.
      if (!(await continuarAlPago(store, token, () => visita.current === esta))) {
        setPagoError(t('tracking.continuePaymentFailed'))
        void refresh.current(true)
      }
    } catch (e) {
      setPagoError(errorText(t, e))
    } finally {
      setPagando(false)
    }
  }

  useEffect(() => {
    if (!token) return
    let stopped = false
    let finished = false
    let inflight = false // una consulta del seguimiento
    let sending = false // un abandono
    /** Sube con cada abandono: una consulta que salió antes ya no pinta nada (llegaría con el borrador vivo). */
    let epoch = 0
    // Mientras no se confirme el abandono del pago, el sondeo no corre (diría «Confirmando tu pago…» del borrador vivo).
    let cancelling = entry.cancel
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastValid: Tracking | null = null // la última respuesta buena: con ella se vigila el tope aunque las lecturas fallen
    let every = POLL_MS // cada minuto con un pedido guardado
    let releePending = false // una relectura pedida con otra lectura en camino: se hace al terminar ésa
    /** D661 (ronda 1 M8): desde cuándo esta vista ve la devolución abierta; a las 2 h deja de consultar. */
    let refundSince: number | null = null
    /** Ronda 2 #3: desde cuándo esta vista ve el pedido con tarjeta ya devuelto; mientras, relee cada 10 min. */
    let refundedSince: number | null = null
    const vigilaDevuelto = () => refundedSince != null && Date.now() < refundedSince + REFUNDED_WATCH_MS
    // Un solo temporizador: si ya hay uno agendado, se respeta. Terminado, sólo la relectura lenta de un «Devuelto».
    const later = () => {
      if (stopped || cancelling || timer) return
      if (!finished) timer = setTimeout(() => void run(), every)
      else if (vigilaDevuelto()) timer = setTimeout(() => void run(true), REFUNDED_POLL_MS)
    }
    const apply = (r: TrackingResponse) => {
      setTrasCancelar(null)
      setResp(r)
      setProblem(null)
      if ('guardado' in r) {
        // Pagar al llegar: sin dinero, cocina ni devolución. Sigue mientras esté GUARDADO; vencido o cancelado ya no cambia.
        lastValid = null
        refundSince = refundedSince = null
        every = GUARDADO_POLL_MS
        finished = r.guardado.status !== 'GUARDADO'
        return
      }
      every = POLL_MS
      avisarSiCambio(store.host, store.slug, token, lastValid, r) // W4: «Mi cuenta» se vuelve a leer
      lastValid = r
      setReadAt(Date.now())
      // Ronda 2 #1: su pago ya se resolvió (pagado o no completado): la misma compra en otra pestaña ya es una nueva. Mientras el banco confirma
      // el que se prepara al llegar (hz:be9ff982:D1), todavía no.
      if (r.status !== 'AWAITING_PAYMENT' && r.alLlegar?.pagado !== false) soltarCompraConTarjeta(store.slug, token)
      refundSince = refundOpen(r) ? refundSince ?? Date.now() : null
      refundedSince = r.paymentMode === 'CARD_ONLINE' && r.refundedAt ? refundedSince ?? Date.now() : null
      // D661: una relectura al volver a la vista puede traer una devolución en camino: entonces el sondeo se reanuda (si no lleva 2 h).
      finished = done(r, refundSince)
    }
    const vanish = () => {
      finished = true
      setGone(true)
      clearLastOrder(store.ambito)
    }
    /** `relee` (D661): al volver a la vista, un «Nadie» con tarjeta se lee aunque ya sea final (el negocio pudo devolverlo después). */
    const run = async (relee = false) => {
      if (timer) clearTimeout(timer)
      timer = null
      if (stopped || cancelling || document.visibilityState !== 'visible') return
      if (finished && !relee) return
      // El tope de 24 h se evalúa ANTES de cada lectura, con la última respuesta buena: sin red o con 5xx nunca llegaría otra.
      if (!relee && lastValid && done(lastValid, refundSince)) { finished = true; return }
      // Una consulta vieja sigue en camino (salió antes de un abandono, o la red va lenta): se intenta en el siguiente tick, nunca se
      // deja el sondeo parado (fix ronda 2).
      if (inflight) {
        if (relee) releePending = true
        return later()
      }
      inflight = true
      const mine = epoch
      try {
        const r = await getTracking(store.slug, token)
        // Salió antes de un abandono: no pinta nada (traería el borrador vivo), pero el sondeo sigue (`later` de abajo).
        if (!stopped && mine === epoch) apply(r)
      } catch (e) {
        if (stopped || mine !== epoch) {
          /* respuesta vieja: se descarta */
        } else if (e instanceof ApiError && e.status === 404) vanish()
        // Un vale ya final (vencido o cancelado; `lastValid` sólo guarda el seguimiento de hoy) es la verdad: una relectura que falla no
        // deja «reintentando…» pegado (ya no se reintenta). La cuenta ya final de una salida (hz:a5bfc2b4:D1), igual.
        else if (finished && (!lastValid || lastValid.salida)) { /* nada que avisar */ }
        else setProblem(e instanceof ApiError && e.network ? 'store.reconnecting' : 'tracking.updateFailed')
      } finally {
        inflight = false
      }
      if (releePending) {
        releePending = false
        return run(true)
      }
      later()
    }
    // `?pago=cancelado`: el servidor nunca cancela un pedido aquí; responde el borrador no completado, o el pedido si ya se pagó.
    const abandon = async () => {
      if (stopped || sending) return
      sending = true
      epoch++
      if (timer) clearTimeout(timer)
      timer = null
      // La intención se guarda ANTES de llamar, sólo en sessionStorage y por pedido (fix ronda 3: el widget nunca toca la URL): si la
      // respuesta se pierde y se recarga, la vista nueva de ESTE pedido vuelve a intentarlo. Sin almacenamiento queda «Cancelar el pago».
      markAbandon(token)
      setAbandonError(null)
      try {
        const r = await abandonPayment(store.slug, token)
        clearAbandon(token) // el servidor contestó (aunque esta vista ya se haya ido)
        if (stopped) return
        cancelling = false
        setAbandoning(false)
        apply(r)
      } catch (e) {
        // Una respuesta definitiva (4xx que no sea 408 ni 429, 404 incluido) también cierra la intención; sin red, 408, 429 o 5xx se
        // conserva para reintentar al volver a montar.
        if (e instanceof ApiError && !e.network && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429)
          clearAbandon(token)
        if (stopped) return
        if (e instanceof ApiError && e.status === 404) {
          cancelling = false
          setAbandoning(false)
          vanish()
        } else setAbandonError(errorText(t, e))
      } finally {
        sending = false
      }
      later()
    }
    refresh.current = run
    // Toda lectura que salió antes de terminar el cancelar ya no pinta nada (podría regresar «Cancelar pedido»). Un vale que responde
    // el POST ya es la verdad; `{status}` dice que la cuenta ya nacida se canceló.
    afterCancel.current = r => {
      epoch++
      if (stopped) return
      if (r && 'guardado' in r) apply(r)
      // hz:a5bfc2b4:D1 y hz:16b4e757:D4: la cuenta, con el estado que contestó: ya no le pide pagar, aunque falle la lectura siguiente.
      else if (r && lastValid) apply({ ...lastValid, status: r.status as OnlineOrderStatus, canCancel: false })
      else {
        setTrasCancelar(r ? 'CANCELADA' : 'EN_DUDA')
        every = POLL_MS // mientras no se sabe cómo quedó no espera el minuto de un guardado (`apply` lo regresa)
      }
    }
    pausar.current = si => {
      epoch++
      cancelling = si
    }
    retryAbandon.current = () => void abandon()
    startAbandon.current = () => {
      cancelling = true
      setAbandoning(true)
      void abandon()
    }
    const onVisible = () => void run(!!lastValid && (isNadieCard(lastValid) || vigilaDevuelto()))
    document.addEventListener('visibilitychange', onVisible)
    void (cancelling ? abandon() : run())
    return () => {
      stopped = true
      visita.current++
      if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [store, token])

  // El foco sigue a la confirmación: al abrirla va a «No» (el botón que no hace nada); al cerrarla con «No» vuelve a «Cancelar pedido»,
  // que regresa a su lugar. Al cargar la pantalla no se toca. Tras un intento de cancelar NO vuelve aquí: aún no se sabe si el botón
  // seguirá (lo decide el efecto de abajo, con la vista ya refrescada).
  useEffect(() => {
    if (asking) noBtn.current?.focus()
    else if (closedByNo.current) {
      closedByNo.current = false
      cancelBtn.current?.focus()
    }
  }, [asking])

  // Un intento de cancelar ya resuelto y la vista ya refrescada: la confirmación se fue con el foco que tenía. Si el botón también se
  // fue (el pedido se canceló, o ya no se puede), el foco pasa al titular del estado, que dice lo que pasó; si sigue (sin red, un 409
  // que lo deja cancelable), vuelve a «Cancelar pedido». Sólo si el foco se perdió: quien ya está en otro elemento, ahí se queda.
  useEffect(() => {
    const target = cancelBtn.current ?? titleRef.current
    if (settled && target && focusLost(target)) target.focus()
  }, [settled])

  // Folio de «Nadie»: el reloj corre cada segundo (la cuenta regresiva y el «En vivo»), también con «reducir movimiento».
  // Sólo corre mientras algo cambia en pantalla: la cuenta regresiva (por pagar) o el «En vivo» (pagado y sin entregar; D661: también
  // el cobrado en línea de «Nadie», que no tiene cuenta regresiva).
  const folioMode = !!tracking
    && ((isFolioOf(tracking) && tracking.status === 'PENDING_ACCEPTANCE') || (folioPaidOf(tracking) && tracking.status !== 'COMPLETED'))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!folioMode) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [folioMode])
  // El seguimiento no trae el nombre: es el que se guardó al pedir (sin almacenamiento, no se muestra).
  const [who] = useState(() => {
    const last = loadLastOrder(store.ambito)
    return last && last.trackingToken === token ? last.name ?? null : null
  })
  // Con «¡Listo!» la pestaña lo dice, para verlo aunque esté en otra app; al salir vuelve su título.
  const readyTab = tracking && folioPaidOf(tracking) && tracking.status === 'READY' ? t('tracking.folio.tab', { venue: tracking.venueName }) : null
  useEffect(() => {
    if (!readyTab) return
    const before = document.title
    document.title = readyTab
    return () => { document.title = before }
  }, [readyTab])

  // De vuelta a la carta (el aviso «Tienes un pedido en curso · Ver» de OrderApp regresa aquí). Si el pago no se completó, «Volver al menú».
  // hz:a5bfc2b4:D1: uno por salida, así que a dónde va lo decide ESTE pedido. De una salida y vivo (lo dice su última lectura, y llegó): lo demás es de la
  // tienda normal; vencido también, a propósito: vence cuando su clase ya pasó. De una salida y ya no, o no se sabe: a pedir otra vez para SU clase; sin
  // el atajo que recuerda cuál es, «Mi cuenta» las tiene todas. Si no es de una salida (lo abrió desde «Mi cuenta»), sigue en la carta donde estaba; con
  // una salida abierta y sin ninguna lectura buena, no se sabe si es de ella o de otra: cuenta como de otra.
  const codigo = token ? salidaDelPedido(store.slug, token) : null
  const deSalida = !!codigo || !!(resp ? (guardado ?? tracking)?.salida : store.salida)
  const pedirMas = () => {
    const sigue = !!resp && !problem && !gone && !trasCancelar && guardado?.status !== 'CANCELADO' && !tracking?.status.startsWith('CANCELLED_')
    if (deSalida && sigue && store.salida) return store.salida.verTienda()
    const otraVez = deSalida && !sigue
    if (otraVez && codigo && codigo !== store.salida?.codigo) return nav.assign(String(urlDeSalida(codigo)))
    store.trackingToken.value = null
    store.salida?.verSalida()
    store.salida?.releer()
    if (otraVez && !codigo) {
      store.notice.value = t('salida.otraVez')
      return store.go('cuenta')
    }
    store.go('menu')
    if (store.host && !store.salida) emitMenuAbierto(store.host)
  }
  const orderMore = (
    <div class="avq-o-track__more">
      <button type="button" class="avq-o-btn avq-o-btn--neutral" disabled={busy && deSalida} onClick={pedirMas}>
        {t(tracking?.status === 'PAYMENT_NOT_COMPLETED' || (tracking?.status === 'CANCELLED_BY_STAFF' && tracking.requiresAcceptance === false) ? 'tracking.backToMenu' : 'tracking.orderMore')}
      </button>
    </div>
  )
  // Sin red, o el servidor falló, mientras se reintenta solo: es un estado normal (ámbar), nunca un error en rojo.
  const problemNotice = problem && <Notice tone="warn" icon={problem === 'store.reconnecting' ? 'cloudOff' : undefined} text={t(problem)} />
  if (gone) return <div class="avq-o-track"><Notice tone="neutral" text={t('tracking.notFound')} />{orderMore}</div>
  if (abandoning)
    return (
      <div class="avq-o-track">
        <div class="avq-o-track__intro" role="status">
          <h2 ref={titleRef} class="avq-o-title" tabIndex={-1}>{t('tracking.abandoning')}</h2>
        </div>
        {abandonError && (
          <Notice tone="warn" icon={abandonError === t('common.offline') ? 'cloudOff' : undefined} text={abandonError}
            action={{ label: t('common.retry'), onClick: () => retryAbandon.current() }} />
        )}
      </div>
    )
  if (guardado) {
    // Las horas del vale sólo con la zona del negocio: la que trae o la de `/info` (sin ellas, sin horas; nunca la del aparato ni una por respaldo).
    const tzG = guardado.venueTimezone ?? store.info.value?.venue.timezone ?? null
    return (
      <div class="avq-o-track">
        {problemNotice}
        {trasCancelar === 'CANCELADA' ? (
          <div class="avq-o-track__intro" role="status">
            <h2 ref={titleRef} class="avq-o-title" tabIndex={-1}>{t('tracking.cancelledByCustomer')}</h2>
          </div>
        ) : (
          <GuardadoCard guardado={guardado} tz={tzG} locale={store.locale} onCancel={() => void doCancel()} cancelando={busy}
            enDuda={trasCancelar === 'EN_DUDA'} titleRef={titleRef} />
        )}
        {cancelMsg && <Notice tone={cancelMsg.tone} icon={cancelMsg.icon} text={cancelMsg.text} />}
        {orderMore}
      </div>
    )
  }
  // hz:be9ff982:D1 (N6): el servidor no contesta y nunca se ha leído el pedido. No se sabe si pagó (al recargar, la dirección ya no trae `?pago=1`):
  // ni se afirma, ni se le ofrece pedir (y pagar) otra vez.
  if (!tracking && problemNotice)
    return (
      <div class="avq-o-track">
        <div class="avq-o-track__intro" role="status">
          {entry.ret === 'returned' && <h2 ref={titleRef} class="avq-o-title" tabIndex={-1}>{t('tracking.head.AWAITING_PAYMENT')}</h2>}
          <p>{t('tracking.noPaguesOtraVez')}</p>
        </div>
        {problemNotice}
      </div>
    )
  if (!tracking)
    // `?pago=1`: de regreso de Stripe, lo primero que se ve es que el pago se está confirmando.
    return <p role="status" class="avq-o-empty">{t(entry.ret === 'returned' ? 'tracking.head.AWAITING_PAYMENT' : 'tracking.loading')}</p>

  const tz = tracking.venueTimezone ?? store.info.value?.venue.timezone ?? 'America/Mexico_City'
  const time = (iso: string) => formatTime(iso, tz, store.locale)
  const isFolio = isFolioOf(tracking)
  const nadieCard = isNadieCard(tracking)
  // Folio de «Nadie»: pagado en caja (o dinero que llegó tarde a uno vencido) pasa a «PAGADO»; cancelado por alguien, no.
  const folioPaid = folioPaidOf(tracking)
  // Pagado, y todavía nadie lo prepara: espera a que ella llegue (hz:be9ff982:D1). La devolución gana siempre, y el de la salida de una clase
  // con su hora la dice (`folioHead`).
  const espera = tracking.salida?.sale || tracking.status === 'READY' || isFinalStatus(tracking.status) || nadieCardClosedOut(tracking) ? null
    : textoDeEspera(t, tracking, {
      negocio: tracking.venueName, telefono: tracking.venueContact?.phone ?? store.info.value?.contact?.phone, tz, locale: store.locale, ahora: new Date(),
    })
  // D661: el de tarjeta de «Nadie» avanza por los pasos del folio (Pedido, Pagado, Listo, Entregado); devuelto, no recogido o vencido, sin pasos.
  const step = isFolio || nadieCard
    ? folioPaid ? (tracking.status === 'COMPLETED' ? 3 : tracking.status === 'READY' ? 2 : 1)
      : tracking.status === 'PENDING_ACCEPTANCE' || espera?.estado === 'CONFIRMANDO' ? 0 : undefined
    : STEP_OF[tracking.status]
  const offline = problem === 'store.reconnecting'
  // Sin hora del servidor en la respuesta: reloj del aparato, y pasada la hora límite no hay cuenta (nunca «Faltan 1 min»).
  const msLeft = Date.parse(tracking.acceptDeadlineAt) - now
  const left = Math.ceil(msLeft / 60_000)
  const shownName = tracking.customerName || who
  const clock = new Intl.DateTimeFormat(store.locale === 'en' ? 'en-US' : 'es-MX', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now)
  // hz:be9ff982:D1 (H5): es lo que la cajera mira para creerle a la pantalla. Si la última lectura falló, o no hay una reciente, no lo dice.
  const enVivo = !problem && readAt != null && now - readAt < EN_VIVO_MS
  // Algo que recoger: esperando, en preparación o listo. Un estado que la tienda no conoce no se da por confirmado.
  const toPickUp = step !== undefined && tracking.status !== 'COMPLETED'
  const card = tracking.paymentMode === 'CARD_ONLINE'
  const closed = CLOSED.has(tracking.status)
  // «No se te cobró nada» sólo con la tarjeta liberada (o sin cargo): apartada, cobrándose o liberándose, todavía no se sabe.
  const released = !tracking.cardStatus || tracking.cardStatus === 'RELEASED'
  // Titular y su línea de hora; rechazado, vencido y cancelado dicen su frase de hoy, sin línea. Un estado nuevo del servidor, uno
  // neutro (y el sondeo sigue: no es final).
  const folioHead = (): [string, string | null] | null => {
    if (!isFolio && !folioPaid) return null
    const f = (k: string, v?: Record<string, string>) => t(`tracking.folio.${k}`, v)
    if (folioPaid) {
      if (tracking.status === 'COMPLETED') return [f('head.completed'), shownName ? f('sub.completed', { name: shownName }) : f('sub.completedAnon')]
      // D661: cobrado en línea en «Nadie»: la barra lo entrega buscando su nombre o su folio.
      if (nadieCard)
        return [
          f(tracking.status === 'READY' ? 'head.ready' : 'head.paid'),
          tracking.status !== 'READY' && tracking.estimatedReadyAt
            ? t('tracking.nadie.sub.paidEta', { time: time(tracking.estimatedReadyAt) })
            : t('tracking.nadie.sub.paid'),
        ]
      if (tracking.status === 'READY') return [f('head.ready'), f('sub.ready')]
      // hz:a5bfc2b4:D1: espera la hora de su salida: todavía nadie lo prepara.
      const { salida } = tracking
      if (salida?.sale)
        return salida.motivo ? [t('tracking.paid'), lineaDeEspera(t, salida, tz, store.locale, new Date(now))]
          : [f('head.espera', { cuando: aQueHora(salida.hora, tz, store.locale, new Date(now)) }), f('sub.paid')]
      return [f('head.paid'), tracking.estimatedReadyAt ? f('sub.paidEta', { time: time(tracking.estimatedReadyAt) }) : f('sub.paid')]
    }
    if (tracking.refundedAt) return [t('tracking.nadie.head.refunded'), null]
    if (tracking.status === 'PENDING_ACCEPTANCE') return [f('head.pay'), partialOf(tracking) ? partialLine(tracking, t, store.locale) : f('sub.pay', { time: time(tracking.acceptDeadlineAt) })]
    if (tracking.status === 'EXPIRED') return [f('head.expired'), f('sub.expired')]
    if (tracking.status === 'CANCELLED_BY_STAFF') return [f('head.staff'), f('sub.staff')]
    return null
  }
  // D661: el de tarjeta de «Nadie» fuera de lo pagado: apartado, no lo pudo atender, no lo recogió, devolviéndose o devuelto. «Devuelto»
  // es `refundedAt`: `refund` sólo dice cómo va el dinero (una devolución hecha sin el pedido cerrado todavía es «Devolviendo…»).
  const nadieHead = (): [string, string | null] | null => {
    if (!nadieCard || folioPaid) return null
    const negocio = { negocio: tracking.venueName }
    // Ronda 1 I1: el banco regresó la devolución: el negocio todavía se la debe, aunque el pedido ya haya cerrado «Devuelto».
    if (tracking.refund?.status === 'REVERSED') return [t('tracking.refund.REVERSED', negocio), null]
    if (tracking.refundedAt) return [t('tracking.nadie.head.refunded'), null]
    if (tracking.refund) return [t('tracking.nadie.head.refunding'), null]
    if (tracking.notPickedUpAt) return [t('tracking.nadie.head.notPickedUp'), t('tracking.nadie.sub.notPickedUp', negocio)]
    if (tracking.status === 'PENDING_ACCEPTANCE') return [t('tracking.nadie.head.hold', negocio), null]
    // Nadie lo abrió a tiempo, o el cobro falló. «No se te cobró» sólo con el apartado ya liberado (la regla de siempre).
    if (tracking.status === 'EXPIRED' || tracking.status === 'REJECTED')
      return [t(released ? 'tracking.nadie.head.goneFree' : 'tracking.nadie.head.gone', negocio), null]
    return null
  }
  // De regreso de pagar no: su pago se está confirmando.
  const porPagar = tracking.status === 'AWAITING_PAYMENT' && entry.ret !== 'returned' && !!token && !!llaveDelPedido(store.slug, token)
  const [head, sub] = (espera ? [espera.titulo, espera.detalle] as const : null) ?? folioHead() ?? nadieHead() ?? ((): [string, string | null] => {
    switch (tracking.status) {
      case 'PENDING_ACCEPTANCE': return [t('tracking.head.PENDING_ACCEPTANCE'), t('tracking.sub.waiting', { time: time(tracking.acceptDeadlineAt) })]
      case 'ACCEPTED':
        return [t('tracking.head.ACCEPTED'), tracking.estimatedReadyAt ? t('tracking.sub.eta', { time: time(tracking.estimatedReadyAt) }) : null]
      case 'READY': return [t('tracking.head.READY'), t('tracking.sub.ready')]
      case 'COMPLETED': return [t('tracking.head.COMPLETED'), t('tracking.sub.completed')]
      case 'AWAITING_PAYMENT': return [t(porPagar ? 'tracking.paymentDue' : 'tracking.head.AWAITING_PAYMENT'), t('tracking.sub.paidWait')]
      // Sin liberar todavía (o cobrada afuera): el titular no promete «No se te cobró nada»; la línea del dinero dice qué pasa.
      case 'PAYMENT_NOT_COMPLETED': {
        const nuevo = tracking.precioNuevo
        return [
          t(released ? 'tracking.notCompleted' : 'tracking.card.notCompleted'),
          !nuevo ? null : nuevo.total == null ? t('tracking.totalChangedUnknown') : t('tracking.totalChanged', { total: formatMXN(nuevo.total, store.locale) }),
        ]
      }
      // Con tarjeta, el titular no habla del dinero (puede haberse cobrado): lo dice la línea del dinero.
      case 'REJECTED':
        if (tracking.rejectReason === 'PAYMENT_FAILED') return [t('tracking.paymentFailed'), null]
        return [
          tracking.rejectReason
            ? t(card ? 'tracking.card.rejected' : 'tracking.rejected', { reason: t(`tracking.reason.${tracking.rejectReason}`) })
            : t(card ? 'tracking.card.rejectedNoReason' : 'tracking.rejectedNoReason'),
          null,
        ]
      case 'EXPIRED': return [t(card ? 'tracking.card.expired' : 'tracking.expired'), null]
      case 'CANCELLED_BY_CUSTOMER': return [t('tracking.cancelledByCustomer'), null]
      case 'CANCELLED_BY_STAFF': return [t('tracking.cancelledByStaff'), null]
      default: return [t('tracking.head.unknown'), null]
    }
  })()
  // Con tarjeta, qué pasó con el dinero según `cardStatus`. Liberada (o sin estado) en cerrado: nada se cobró; el borrador no
  // completado ya lo dice en su titular.
  const cardPay = (): string | null => {
    const s = tracking.cardStatus
    if (nadieCard) {
      const rf = tracking.refund
      const negocio = tracking.venueName
      // D661: la devolución, según sus filas: en camino o hecha, y por dónde le llega el dinero. Regresada por el banco ya lo dice el
      // titular (ronda 1 I1).
      if (rf?.status === 'REVERSED') return null
      if (rf) return t(`tracking.refund.${rf.status}`, { negocio, medio: t(`tracking.refund.medio.${rf.medio}`, { negocio }) })
      // Apartada: el titular ya dice que se cobra cuando reciban el pedido («cuando el negocio acepte» es de «Mi equipo»).
      if (!closed && (s === 'AUTHORIZED' || s === 'CONFIRMING')) return null
      // El titular ya dijo «No se te cobró»: falta sólo lo del banco.
      if ((tracking.status === 'EXPIRED' || tracking.status === 'REJECTED') && released) return t('tracking.nadie.bankRelease')
    }
    if (s === 'CAPTURED') return t(closed ? 'tracking.card.refundDue' : 'tracking.card.captured')
    // Cerrado con la tarjeta aún apartada o confirmándose: se va a liberar (fix ronda 1), nunca «se cobra cuando acepte».
    if (s === 'RELEASING' || (closed && (s === 'AUTHORIZED' || s === 'CONFIRMING'))) return t('tracking.card.releasing')
    if (s === 'AUTHORIZED' || s === 'CONFIRMING') return t('tracking.card.authorized')
    return closed && tracking.status !== 'PAYMENT_NOT_COMPLETED' ? t('tracking.card.notCharged') : tracking.paid ? t('tracking.paid') : null
  }
  // Sin cobro, «Pagas al recoger» sólo en curso o entregado (la regla de hoy): no en cancelado, rechazado, vencido ni un estado nuevo.
  // Pulido W1: el folio mira «pagado» primero (un pago en caja puede llegar con el estado todavía en PENDING_ACCEPTANCE).
  // D661: el cobrado en línea de «Nadie» dice «Pagado», como el folio pagado en caja.
  const pay = folioPaid ? t('tracking.paid')
    : isFolio ? (tracking.status === 'PENDING_ACCEPTANCE' ? t('tracking.folio.tax') : null)
    : card ? cardPay() : tracking.paid ? t('tracking.paid') : step !== undefined ? t(tracking.total === 0 ? 'details.nothingToPay' : 'cart.taxPickup') : null

  // «Hoy» es el día del NEGOCIO: pasada su medianoche el pago lleva su fecha.
  const dayOf = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(ms)
  const paidOnOtherDay = !!tracking.paidAt && dayOf(Date.parse(tracking.paidAt)) !== dayOf(Date.now())
  const paidDate = tracking.paidAt
    ? new Intl.DateTimeFormat(store.locale === 'en' ? 'en-US' : 'es-MX', { timeZone: tz, day: 'numeric', month: 'short' }).format(Date.parse(tracking.paidAt)).replace('.', '')
    : ''
  // Lo que se paga en línea y espera a que llegue no trae su hora, y pudo ser de la víspera: sólo su nombre.
  const paidWho = nadieCard && espera && !tracking.paidAt ? shownName
    : tracking.paidAt
    ? paidOnOtherDay
      ? shownName ? t('tracking.folio.paidByOn', { name: shownName, date: paidDate, time: time(tracking.paidAt) }) : t('tracking.folio.paidTodayOn', { date: paidDate, time: time(tracking.paidAt) })
      : shownName ? t('tracking.folio.paidByAt', { name: shownName, time: time(tracking.paidAt) }) : t('tracking.folio.paidTodayAt', { time: time(tracking.paidAt) })
    : shownName ? t('tracking.folio.paidBy', { name: shownName }) : t('tracking.folio.paidToday')

  // W5 (S14, mockups 1i, 1i·2 y 1j): lo que sumó, si su premio regresó y sus beneficios en el ticket; sólo lo que el SERVIDOR manda.
  const l = tracking.lealtad
  const sumaste = [
    // `ganados` es el contador de HOY de la cartilla donde cayó el sello (S14): llena puede ser por una compra posterior. No se dice
    // «10 de 10» como avance de hoy (nota de S14) ni que ESTA compra la completó (codex-w5w6-r1 #3): sólo que la cartilla está completa.
    l?.sello && (l.sello.ganados >= l.sello.meta
      ? t('tracking.loyalty.stampFull')
      : t('tracking.loyalty.stamp', { n: l.sello.ganados, meta: l.sello.meta })),
    l?.puntos && t(l.puntos === 1 ? 'tracking.loyalty.point' : 'tracking.loyalty.points', { n: new Intl.NumberFormat(store.locale === 'en' ? 'en-US' : 'es-MX').format(l.puntos) }),
  ].filter((x): x is string => !!x)
  // Paquete en el folio: pagado y con TODOS sus paquetes entregados (lo dice el SERVIDOR; uno viejo no lo manda), dónde quedaron las sesiones.
  const paquetes = tracking.items.filter(it => it.esPaquete)
  const sesionesListas = folioPaid && paquetes.length > 0 && paquetes.every(it => it.creditPackDelivered === true)
  const ben = tracking.beneficios ?? []
  // R1 de S14: el SERVIDOR publica hasta 10 filas y dice cuántas son; las demás se cuentan, nunca se esconden.
  const benMas = Math.max(0, (tracking.beneficiosTotal ?? ben.length) - ben.length)
  const paidWithBen = folioPaid && ben.length > 0
  const totalLabel = paidWithBen ? 'tracking.folio.paidTotal'
    : isFolio && ben.length > 0 && tracking.status === 'PENDING_ACCEPTANCE' && !partialOf(tracking) ? 'tracking.folio.totalToPay'
    : 'cart.totalShort'

  async function doCancel() {
    if (cancelling.current || !token) return
    cancelling.current = true
    setBusy(true)
    setCancelMsg(null)
    if (guardado) pausar.current(true)
    try {
      const r = await cancelOrder(store.slug, token)
      // También si ya salió de esta pantalla: el menú deja de pedirle el pago. Se sigue recordando por si un pago llegó tarde.
      const ultimo = loadLastOrder(store.ambito)
      if (ultimo?.trackingToken === token) {
        saveLastOrder(store.ambito, { ...ultimo, cancelado: true })
        checkoutOf(store).referencia.value++
      }
      afterCancel.current(r)
    } catch (e) {
      afterCancel.current(null)
      const code = e instanceof ApiError ? e.code : undefined
      // hz:ac771187:D4: quizá lo canceló esta misma petición, reenviada: se lee cómo quedó antes de decir que ya no se puede (sigue «Cancelando…»).
      if (code === 'ORDER_STATE_CHANGED' && !guardado) await refresh.current(true)
      if (code === 'ORDER_STATE_CHANGED') setCancelMsg({ text: t('tracking.stateChanged'), tone: 'neutral' })
      else if (code === 'ORDER_HAS_PAYMENTS') setCancelMsg({ text: t('tracking.hasPayments'), tone: 'neutral' })
      else if (code === 'ORDER_NOT_FOUND') setCancelMsg({ text: t('tracking.notFound'), tone: 'neutral' })
      // De un guardado sólo se dice lo que contestó el SERVIDOR: la duda la dice su tarjeta, y cómo quedó, la siguiente lectura.
      else if (guardado) { /* sin aviso */ }
      else if (e instanceof ApiError && e.network) setCancelMsg({ text: t('common.offline'), tone: 'warn', icon: 'cloudOff' })
      else setCancelMsg({ text: t('checkout.failed'), tone: 'error', icon: 'alert' })
    } finally {
      cancelling.current = false
      setBusy(false)
      setAsking(false)
    }
    // Un guardado se queda sin su botón, o vuelve otro: el foco pasa a su titular ya, sin esperar una relectura lenta.
    if (guardado) {
      pausar.current(false)
      setSettled(n => n + 1)
    }
    // Se relee aunque lo pintado ya sea final (un vale cancelado): una relectura que falla no regresa el botón.
    await refresh.current(true)
    setSettled(n => n + 1)
  }

  const contact = tracking.venueContact
  // hz:ac771187:D4: si el pedido ya dice «Cancelaste tu pedido.», el aviso de un intento que falló sobra: se canceló y sólo se perdió la
  // respuesta (el navegador reenvía solo la petición y la segunda contesta 409).
  const avisoAlCancelar = tracking.status === 'CANCELLED_BY_CUSTOMER' ? null : cancelMsg
  return (
    <div class="avq-o-track">
      <header class="avq-o-head">
        <VenueMark small name={tracking.venueName} />
        <span class="avq-o-head__name">{tracking.venueName}</span>
      </header>
      {isFolio && offline ? <Notice tone="warn" icon="cloudOff" text={t('tracking.folio.offline')} /> : problemNotice}
      {/* Un cambio de estado se anuncia (como la frase de hoy, que era `role="status"`). */}
      <div class="avq-o-track__intro" role="status">
        <h2 ref={titleRef} class="avq-o-title" tabIndex={-1}>{head}</h2>
        {sub && <p>{sub}</p>}
        {isFolio && !folioPaid && tracking.status === 'PENDING_ACCEPTANCE' && !offline && msLeft > 0 && !partialOf(tracking) && (
          <p class="avq-o-track__chip"><span class={left <= 5 ? 'avq-o-chip avq-o-chip--warn' : 'avq-o-chip'}><span aria-hidden="true">◷</span>{t('tracking.folio.left', { n: String(left) })}</span></p>
        )}
      </div>
      {tracking.beneficioRegresado && <Notice tone="ok" title={t('tracking.benefits.returned')} text={t('tracking.benefits.returnedHint')} />}
      {sumaste.length > 0 && <Notice tone="ok" title={sumaste[0]} text={sumaste[1]} />}
      {sesionesListas && (
        <Notice tone="ok" text={t('tracking.sessionsReady')}
          action={{ label: t('cuenta.mia'), onClick: () => { store.trackingToken.value = null; store.go('cuenta') } }} />
      )}
      {isFolio && tracking.status === 'EXPIRED' && !folioPaid && (
        <div class="avq-o-track__again"><strong>{t('tracking.folio.againTitle')}</strong><span>{t('tracking.folio.againHint')}</span></div>
      )}
      {/* Volvió de Stripe con «atrás» (sin `?pago`): puede soltar la página de pago; si ya pagó, el servidor responde el pedido. */}
      {tracking.status === 'AWAITING_PAYMENT' && (
        <div class="avq-o-track__pay">
          {pagoError && <Notice tone="warn" icon={pagoError === t('common.offline') ? 'cloudOff' : undefined} text={pagoError} />}
          {porPagar && (
            <button type="button" class="avq-o-btn avq-o-btn--primary" disabled={pagando} aria-busy={pagando} onClick={() => void seguirAlPago()}>{t('tracking.continuePayment')}</button>
          )}
          <button type="button" class="avq-o-btn avq-o-btn--neutral" disabled={pagando} onClick={() => startAbandon.current()}>{t('tracking.cancelPayment')}</button>
        </div>
      )}
      {step !== undefined && (
        <ol class="avq-o-steps" role="list" aria-label={t('tracking.progress')}>
          {STEPS.map((k, i) => (
            <li key={k} class={i <= step ? 'avq-o-step avq-o-step--done' : 'avq-o-step'} aria-current={i === step ? 'step' : undefined}>
              {isFolio || nadieCard ? t(`tracking.folio.steps.${FOLIO_STEPS[i]}`) : t(`tracking.steps.${k}`)}
            </li>
          ))}
        </ol>
      )}
      <div class="avq-o-ticket">
        {/* El borrador de tarjeta no tiene folio todavía (nace al confirmarse el pago). */}
        {tracking.orderNumber && folioPaid && (
          <>
            <div class="avq-o-paid">
              <span class="avq-o-paid__stamp"><Icono nombre="check" size={14} /> {t('tracking.folio.stamp')}</span>
              <span class="avq-o-paid__n">{tracking.orderNumber}</span>
              <span class="avq-o-paid__items">{tracking.items.map(it => (it.quantity > 1 ? `${it.quantity} × ${it.name}` : it.name)).join(' · ')}</span>
              <span class="avq-o-paid__who">{paidWho}</span>
            </div>
            {tracking.status !== 'COMPLETED' && (
              <p class="avq-o-live">
                {enVivo && <span class="avq-o-live__dot" aria-hidden="true" />}
                <span>{enVivo ? t('tracking.folio.live', { time: clock }) : t('tracking.folio.leido', { time: time(new Date(readAt ?? now).toISOString()) })}</span>
              </p>
            )}
          </>
        )}
        {tracking.orderNumber && !folioPaid && (
          <>
            <div class="avq-o-ticket__folio">
              <span class="avq-o-ticket__label">{t('tracking.folioLabel')}</span>
              <span class={isFolio ? `avq-o-ticket__n avq-o-ticket__n--folio${tracking.status === 'EXPIRED' ? ' avq-o-ticket__n--void' : ''}` : 'avq-o-ticket__n'}>{tracking.orderNumber}</span>
              {isFolio && shownName && <span class="avq-o-ticket__who">{shownName}</span>}
              {/* Ronda 1 M6: el de tarjeta de «Nadie» apartado todavía no llegó a ninguna caja: no se habla del mostrador. */}
              {isFolio ? tracking.status === 'PENDING_ACCEPTANCE' && <span class="avq-o-ticket__say">{t('tracking.folio.say')}</span>
                : toPickUp && !nadieCard && <span class="avq-o-ticket__say">{t('tracking.sayAtCounter')}</span>}
            </div>
            <div class="avq-o-ticket__tear" aria-hidden="true" />
          </>
        )}
        <div class="avq-o-ticket__body">
          {!folioPaid && <ul class="avq-o-ticket__lines" role="list">
            {tracking.items.map((it, i) => {
              const options = optionsText(it.modifiers)
              return (
                <li key={i}>
                  {/* Pulido W10 (1c): nombre y extras a la izquierda, el precio del renglón a la derecha. */}
                  <span class="avq-o-ticket__item">
                    <span>{it.quantity} × {it.name}</span>
                    {it.esPaquete && <span class="avq-o-ticket__sub">{t('tracking.pack')}</span>}
                    {options && <span class="avq-o-ticket__sub">{options}</span>}
                    {it.note && <span class="avq-o-ticket__sub">{it.note}</span>}
                  </span>
                  {isFolio && it.total != null && <span class="avq-o-ticket__price">{formatMXN(it.total, store.locale)}</span>}
                </li>
              )
            })}
          </ul>}
          <div class="avq-o-ticket__sum">
            {ben.map((b, i) => (
              <p key={i} class="avq-o-total__row avq-o-total__row--ben">
                <span>{b.nombre || t('tracking.benefits.unnamed')}</span><span>−{formatMXN(b.monto, store.locale)}</span>
              </p>
            ))}
            {benMas > 0 && <p class="avq-o-total__tax">{t('tracking.benefits.more', { n: benMas })}</p>}
            <p class="avq-o-total__row"><span>{t(totalLabel)}</span><span>{formatMXN(tracking.total, store.locale)}</span></p>
            {/* «Pagaste $69» ya dice que se pagó (1j). */}
            {pay && !paidWithBen && <p class="avq-o-total__tax">{pay}</p>}
            {/* Ronda 2 #3: el dinero de un pedido con tarjeta ya cerrado todavía puede cambiar (una devolución que el banco regresa). */}
            {card && isFinalStatus(tracking.status) && readAt != null && (
              <p class="avq-o-help">{t('tracking.checkedAt', { time: time(new Date(readAt).toISOString()) })}</p>
            )}
          </div>
          {isFolio && !folioPaid && tracking.status === 'PENDING_ACCEPTANCE' && <p class="avq-o-total__tax">{t('tracking.folio.closePage')}</p>}
        </div>
      </div>
      {(contact?.address || contact?.phone) && (
        <section class="avq-o-where" aria-labelledby={whereId}>
          <h3 id={whereId} class="avq-o-where__title">{t('tracking.whereTitle')}</h3>
          {contact.address && <p>{contact.address}</p>}
          {/* El número también a la vista: en una computadora el «Llamar» no marca. */}
          {contact.phone && <p>{contact.phone}</p>}
          <div class="avq-o-where__actions">
            {contact.address && (
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(contact.address)}`} target="_blank" rel="noopener noreferrer">
                <Pin />{t('tracking.directions')}
              </a>
            )}
            {contact.phone && <a href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}><Phone />{t('tracking.call')}</a>}
          </div>
        </section>
      )}
      {(avisoAlCancelar || tracking.canCancel) && (
        <div class="avq-o-track__cancel">
          {avisoAlCancelar && <Notice tone={avisoAlCancelar.tone} icon={avisoAlCancelar.icon} text={avisoAlCancelar.text} />}
          {tracking.canCancel && !asking && (
            <button ref={cancelBtn} type="button" class="avq-o-btn avq-o-btn--quiet" onClick={() => { setCancelMsg(null); setAsking(true) }}>{t(isFolio ? 'tracking.folio.cancel' : 'tracking.cancel')}</button>
          )}
          {/* La pantalla no tiene acción principal (§5.6): los dos botones pesan igual y el acento no «recomienda» cancelar. */}
          {tracking.canCancel && asking && (
            <div role="group" aria-label={t('tracking.cancelAsk')} class="avq-o-track__ask">
              <p>{t('tracking.cancelAsk')}</p>
              {isFolio && <p class="avq-o-track__note">{t('tracking.folio.cancelNote', { folio: tracking.orderNumber })}</p>}
              <div>
                <button type="button" class="avq-o-btn avq-o-btn--neutral" disabled={busy} onClick={() => void doCancel()}>{busy ? t('tracking.cancelling') : t('tracking.cancelYes')}</button>
                <button ref={noBtn} type="button" class="avq-o-btn avq-o-btn--neutral" disabled={busy} onClick={() => { closedByNo.current = true; setAsking(false) }}>{t('tracking.cancelNo')}</button>
              </div>
            </div>
          )}
        </div>
      )}
      {orderMore}
    </div>
  )
}
