import { h } from 'preact'
import { useContext, useRef } from 'preact/hooks'
import { OrderStoreContext } from '../store'
import { createOrderT } from '../i18n'
import { cuandoAbrimos, formatTime, hastaCuando, todayRanges } from '../hours'
import { esAlLlegar, puedePedir, tarjetaAlLlegar } from '../alLlegar'
import { esPack } from '../cart'
import { cuandoSales } from '../salida'
import { recordarSalida } from '../session'
import type { SalidaDeLaTienda } from '../store'
import type { StoreInfo } from '../types'

// Íconos de trazo de los avisos (spec §9.6), del estilo de la maqueta: 24×24, trazo de 2 con puntas redondas y `currentColor`.
const ICONS = {
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>, // pausa y cerrado
  cloudOff: <><path d="M7 18a4 4 0 0 1-.5-7.97A6 6 0 0 1 17.9 9 4.5 4.5 0 0 1 17.5 18H7z" /><path d="M4 4l16 16" /></>, // sin conexión
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></>, // error
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>, // apagado
}
export type NoticeIcon = keyof typeof ICONS

/**
 * Aviso de la tienda: tarjeta de radio 16 con el color de su tono, ícono (sin voz: el título ya lo dice), título corto, la
 * frase y, si lo lleva, un botón. Lo usan el estado de la tienda, el aviso general, «Tienes un pedido en curso» y el estado del envío
 * (`CheckoutStatus`, que avisa con `role="alert"` lo que falló o pide decidir ya).
 */
export function Notice({ tone, icon, title, text, action, role = 'status' }: {
  tone: 'neutral' | 'warn' | 'error' | 'ok'
  icon?: NoticeIcon
  title?: string
  text?: string
  action?: { label: string; onClick: () => void }
  role?: 'status' | 'alert'
}) {
  return (
    <div role={role} class={`avq-o-notice avq-o-notice--${tone}`}>
      {icon && (
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {ICONS[icon]}
        </svg>
      )}
      <div class="avq-o-notice__body">
        {title && <span class="avq-o-notice__title">{title}</span>}
        {text && <span>{text}</span>}
      </div>
      {action && <button type="button" class="avq-o-notice__action" onClick={action.onClick}>{action.label}</button>}
    </div>
  )
}

/**
 * Lo que la tienda dice cuando no se puede pedir ahora: la frase de hoy (literal) y, si lleva, su título, el ícono y el tono. Lo
 * usan el aviso de arriba y el motivo de la barra del carrito. Con la tienda abierta no hay nada que decir: no se llama.
 * `sinPago` (hz:a5bfc2b4:D1): lo que va a recoger quedó en $0; no se le habla de pagar.
 */
export function storeStatus(info: StoreInfo, t: ReturnType<typeof createOrderT>, locale: 'es' | 'en', sinPago = false) {
  const tz = info.venue.timezone ?? 'America/Mexico_City'
  let text: string
  // CLOSED y OFFLINE no llevan título (salvo en «pedir al llegar», que pone el suyo): su frase de hoy ya empieza con él («Cerrado ahora. Hoy: …», «El restaurante no está
  // conectado. …») y se leería dos veces. `store.closedTitle` y `store.offlineTitle` quedan en el JSON por si se acortan esas frases.
  let title: string | undefined
  let icon: NoticeIcon = 'clock'
  let tone: 'neutral' | 'warn' = 'warn'
  const nadie = info.requiresAcceptance === false
  // Último pedido para pagar en caja: la tienda de «Nadie» cierra los pedidos 10 min antes que la caja (el servidor ya dice `CLOSED`).
  const lastOrderAt = nadie && info.status === 'CLOSED' && info.closesAt && new Date(info.closesAt).getTime() > Date.now() ? info.closesAt : null
  if (esAlLlegar(info) && info.alLlegar?.permitido) {
    // «Pedir y pagar al llegar» (spec §3): se puede pedir aunque no haya caja; el aviso dice por qué y hasta cuándo vale.
    const now = new Date()
    const abrimos = info.status === 'CLOSED' ? info.alLlegar.abrimos : null
    // Plan 2 r1 #8: «nadie en caja» sólo con OFFLINE. CLOSED sin `abrimos` es el corte de pedidos inmediatos con la caja aún cobrando
    // (franja posterior el mismo día): sin título, sólo el texto de «al llegar».
    title = abrimos ? t('store.alLlegar.closedTitle', { when: cuandoAbrimos(abrimos, tz, locale, now) })
      : info.status === 'OFFLINE' ? t('store.alLlegar.offlineTitle') : undefined
    const tarjeta = tarjetaAlLlegar(info)
    text = t(sinPago ? 'store.alLlegar.textSinPago' : tarjeta ? 'store.alLlegar.textConTarjeta' : 'store.alLlegar.text',
      { until: (tarjeta ? hastaCuando : cuandoAbrimos)(info.alLlegar.valeHasta, tz, locale, now) })
  } else if (lastOrderAt) {
    text = t('store.lastOrder', { time: formatTime(lastOrderAt, tz, locale) })
  } else if (info.status === 'CLOSED') {
    const ranges = todayRanges(info.hours, new Date(), tz)
    const label = (r: { open: string; close: string; overnight: boolean }) =>
      // «02:00» se dice «2:00» en la hora de cierre del día siguiente.
      r.overnight ? t('store.overnightRange', { open: r.open, close: r.close.replace(/^0/, '') }) : `${r.open}–${r.close}`
    text =
      t('store.closedNow') +
      (ranges === null ? '' : ' ' + (ranges.length ? t('store.todayHours', { ranges: ranges.map(label).join(', ') }) : t('store.noOpenToday')))
  } else if (info.status === 'PAUSED') {
    // Una pausa con hora (15/30/60 min de la Bandeja) dice cuándo vuelve; la del gerente, o un servidor viejo, el texto de hoy.
    text =
      info.reason === 'TOO_BUSY' ? t('store.tooBusy')
      // Sin medio de pago vivo (fase 2) no hay hora de regreso: la decide el negocio.
      : info.reason === 'NO_PAYMENT_MODE' ? t('store.noPaymentMode')
      : info.reason === 'MANUAL_PAUSE' && info.pausedUntil ? t('store.pausedUntil', { time: formatTime(info.pausedUntil, tz, locale) })
      : t('store.manualPause')
    title = t('store.pausedTitle')
  } else if (info.status === 'DISABLED') {
    // La carta ya lo dice en lugar de los platillos; aquí sirve en el carrito y en tus datos (p. ej. tras un 409).
    text = t('store.disabled')
    title = t('store.disabledTitle')
    icon = 'lock'
    tone = 'neutral' // no es una pausa: el restaurante no vende en línea
  } else if (nadie) {
    // «Nadie» sin ningún aparato que cobre folios: se puede ver el menú, pero no pedir por aquí.
    text = t('store.noDeviceText')
    title = t('store.noDeviceTitle')
    icon = 'cloudOff'
  } else {
    text = t('store.offline')
    icon = 'cloudOff'
  }
  return { text, title, icon, tone }
}

/** «Nadie» y cierra en menos de 30 min (R56: en los últimos 10 el servidor ya dice CLOSED y manda «Ya no recibimos»). */
const closesSoon = (info: StoreInfo) => {
  const ms = info.closesAt ? new Date(info.closesAt).getTime() - Date.now() : NaN
  return ms > 0 && ms < 30 * 60_000
}

/** «Cerramos a las HH:MM» / «Si no pasas a pagar antes, tu pedido se cancela.»: lo comparten la carta y «Tus datos». */
export function ClosingSoonNotice() {
  const store = useContext(OrderStoreContext)!
  const info = store.info.value
  if (!info || info.status !== 'OPEN' || info.requiresAcceptance !== false || !closesSoon(info)) return null
  const t = createOrderT(store.locale)
  return <Notice tone="warn" title={t('store.closingSoonTitle', { time: formatTime(info.closesAt!, info.venue.timezone ?? 'America/Mexico_City', store.locale) })} text={t('store.closingSoonText')} />
}

/**
 * hz:a5bfc2b4:D1: siempre a la vista en la carta, el carrito y los datos: para qué salida pide y cuándo se paga; si ya no se puede, por qué y a
 * dónde ir. Ocupa el lugar del aviso de la tienda: si está abierta o cerrada ahora no le dice nada de su salida.
 */
function FranjaDeSalida({ salida, sinPago }: { salida: SalidaDeLaTienda; sinPago: boolean }) {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const o = salida.oferta.value
  if (!o) return null
  if (o.permitido) {
    const cuando = cuandoSales(o.salida, store.info.value?.venue.timezone ?? 'America/Mexico_City', store.locale, new Date())
    return <Notice tone="neutral" icon="clock" title={t('salida.para', { cuando, clase: o.clase })} text={t(sinPago ? 'salida.sinPago' : 'salida.paga')} />
  }
  const suPedido = o.trackingToken
  if (o.motivo === 'YA_PEDISTE')
    return <Notice tone="neutral" text={t('salida.yaPediste')}
      action={suPedido ? { label: t('salida.verMiPedido'), onClick: () => {
        recordarSalida(store.slug, suPedido, salida.codigo) // como al crearlo: pudo perderse la respuesta, o pidió en otro celular
        store.trackingToken.value = suPedido
        store.go('tracking')
      } } : undefined} />
  if (o.motivo === 'LLENO') return <Notice tone="warn" text={t('salida.llena')} />
  return <Notice tone="warn" text={t(o.motivo === 'LEJOS' ? 'salida.lejos' : 'salida.noDisponible')} action={{ label: t('salida.verTienda'), onClick: () => salida.verTienda() }} />
}

/** La salida a la tienda normal donde la franja no está: la puerta de entrar y una carga que falló. */
export function VerLaTienda({ salida }: { salida: SalidaDeLaTienda }) {
  const store = useContext(OrderStoreContext)!
  return (
    <button type="button" class="avq-o-btn avq-o-btn--quiet" onClick={() => salida.verTienda()}>
      {createOrderT(store.locale)('salida.verTienda')}
    </button>
  )
}

/**
 * Aviso de por qué no se puede pedir ahora. Con la tienda abierta no pinta nada. hz:a5bfc2b4:D1: con todo cubierto ($0) no le pide pagar: en el
 * carrito y en los datos (en la carta todavía puede agregar algo que sí se paga). Sin cotización, el de siempre; al volver a cotizar, no brinca.
 */
export function StoreStatusBanner() {
  const store = useContext(OrderStoreContext)!
  const info = store.info.value
  const q = store.quote.value
  const enCero = useRef(false)
  if (q) enCero.current = q.total === 0
  const sinPago = enCero.current && store.cart.value.some(l => !esPack(l)) && (store.screen.value === 'cart' || store.screen.value === 'details')
  if (store.salida) return <FranjaDeSalida salida={store.salida} sinPago={sinPago} />
  if (!info || info.status === 'OPEN') return null
  const s = storeStatus(info, createOrderT(store.locale), store.locale, sinPago)
  return <Notice tone={s.tone} icon={s.icon} title={s.title} text={s.text} />
}
