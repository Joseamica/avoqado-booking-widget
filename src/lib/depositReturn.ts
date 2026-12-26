import type { PublicBookingResult, PublicReservationDetail } from '../types'

const legacyKey = 'avq:pendingReservation'
const reservationKey = (venue: string) => `${legacyKey}:${venue}`
/** hz:0f02ba7c:D1: la marca (`ref`, no es secreta) del último pago hecho. En localStorage: una página que el navegador revive con «atrás»
 *  trae su copia vieja de sessionStorage y no se entera de que ya se pagó (medido en Chromium). */
const paidRefKey = (venue: string) => `avq:paidRef:${venue}`
export function pagoHecho(venue: string, ref?: string | null, anotar = false) {
  if (!ref) return false
  try {
    if (anotar) localStorage.setItem(paidRefKey(venue), ref)
    return localStorage.getItem(paidRefKey(venue)) === ref
  } catch { return false }
}
/** Cómo regresó de Stripe: por la liga de pago hecho (`success`) o por la de «atrás» (`cancelled`). */
type PaymentOutcome = 'success' | 'cancelled'
/** `ref`: la marca que viaja en las ligas de regreso de ESA reserva (D681). Si regresa con otra, la vuelta es de otra reserva. */
type SavedReservation = {
  venue: string; cancelSecret: string; confirmationCode: string; outcome?: PaymentOutcome; ref?: string
  /** hz:0e9fdf20:D1: la abre la liga de su reserva (`?manage=`): el anticipo que pidió el personal o, desde hz:0f02ba7c:D8, una reserva en
   *  línea que volvió por la dirección del SERVIDOR. Los textos no salen de aquí: los decide `depositRequestedByStaff`. */
  anticipo?: boolean
  /** hz:0f02ba7c:D7: su página de pago, para «Pagar» en «Tu Reservación» si regresa sin pagar. Es la única: nunca se pide otra. */
  liga?: string
}

function readSaved(key: string, venue: string): SavedReservation | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    return saved?.venue === venue && typeof saved.cancelSecret === 'string' && saved.cancelSecret.length > 0
      && typeof saved.confirmationCode === 'string' ? saved : null
  } catch { return null }
}

export function savePendingReservation(
  venue: string,
  result: Pick<PublicBookingResult, 'cancelSecret' | 'confirmationCode'> & Pick<SavedReservation, 'outcome' | 'ref' | 'anticipo' | 'liga'>,
) {
  try {
    const outcome = result.outcome === 'success' || result.outcome === 'cancelled' ? { outcome: result.outcome } : {}
    const ref = typeof result.ref === 'string' && result.ref.length > 0 ? { ref: result.ref } : {}
    sessionStorage.setItem(reservationKey(venue), JSON.stringify({ venue, cancelSecret: result.cancelSecret, confirmationCode: result.confirmationCode, ...outcome, ...ref, ...(result.anticipo ? { anticipo: true } : {}), ...(result.liga ? { liga: result.liga } : {}) }))
    if (readSaved(legacyKey, venue)) sessionStorage.removeItem(legacyKey)
  } catch { /* blocked storage: the return screen explains it */ }
}

export function clearPendingReservation(venue: string) {
  try {
    sessionStorage.removeItem(reservationKey(venue))
    if (readSaved(legacyKey, venue)) sessionStorage.removeItem(legacyKey)
  } catch { /* blocked storage */ }
}

export function resolveDepositReturn(venue: string) {
  const url = new URL(window.location.href)
  const manage = url.searchParams.get('manage')
  // hz:0e9fdf20:D1: si el SERVIDOR no acepta nuestra dirección de regreso, usa la suya: la liga de la cita con `payment`. Sólo cuenta con `manage`.
  const nuestra = url.searchParams.get('avq_payment')
  const flag = nuestra ?? (manage ? url.searchParams.get('payment') : null)
  const returned = flag === 'success' || flag === 'cancelled'
  if (flag === 'success') pagoHecho(venue, url.searchParams.get('avq_ref'), true)
  // Ownership is checked before either return flag can consume anything.
  let saved = readSaved(reservationKey(venue), venue) ?? readSaved(legacyKey, venue)
  // D681: el navegador guarda UNA reserva por negocio. Si regresa de Stripe con la marca de otra (abrió un segundo pago en la misma
  // pestaña y volvió del primero), no se le habla de la guardada: es la vuelta de una reserva que este navegador ya no tiene.
  const ref = url.searchParams.get('avq_ref')
  // hz:0e9fdf20:D1: un anticipo que volvió por la dirección del SERVIDOR se guardó sin marca: una vuelta con marca no es la suya.
  if (nuestra && returned && saved && (saved.ref || saved.anticipo) && ref !== (saved.ref ?? null)) saved = null
  // hz:0e9fdf20:D1 y hz:0f02ba7c:D8: la vuelta que trae `manage` dice qué reserva es, aunque aquí no se guarde nada (reservó desde otro sitio).
  if (returned && manage && (ref || !nuestra)) {
    saved = { ...(saved?.cancelSecret === manage ? saved : { venue, cancelSecret: manage, confirmationCode: '', ...(ref ? { ref } : {}) }), anticipo: true }
  }
  // Pagó el anticipo de una cita y en la misma pestaña abrió la liga de otra: manda la de la dirección.
  if (!returned && saved?.anticipo && manage && manage !== saved.cancelSecret) saved = null
  if (saved) {
    // D683: se recuerda cómo regresó, para que recargar no cambie lo que se le dice.
    if (flag === 'success' || flag === 'cancelled') saved.outcome = flag
    if (pagoHecho(venue, saved.ref)) saved.outcome = 'success'
    savePendingReservation(venue, saved)
    if (returned) {
      url.searchParams.delete('avq_payment')
      url.searchParams.delete('avq_ref')
      if (saved.anticipo) url.searchParams.delete('payment')
      window.history.replaceState(window.history.state, '', url.toString())
    }
  }
  // Sin la marca de pago hecho (volvió por «atrás» de Stripe o con el del navegador), el pago no se terminó.
  return { saved, returned, paymentUnfinished: Boolean(saved) && saved?.outcome !== 'success' }
}

/** `manage` (hz:0e9fdf20:D1): la cita que se paga. Vuelve en la dirección sólo si ya venía en ella (abrió la liga del WhatsApp). */
export function depositCheckoutUrl(flag: 'success' | 'cancelled', ref?: string, manage?: string) {
  const url = new URL(window.location.href)
  if (manage && url.searchParams.has('manage')) url.searchParams.set('manage', manage)
  else url.searchParams.delete('manage')
  // La lista o la cuenta abiertas (#packs / #cuenta) y el recordatorio de paquetes (?packs=1) no viajan a Stripe: al volver
  // reabrían la lista encima del resultado del depósito (codex r1 #4, r3 #4).
  if (url.hash === '#packs' || url.hash === '#cuenta') url.hash = ''
  if (url.searchParams.get('packs') === '1') url.searchParams.delete('packs') // sólo el recordatorio; un ?packs= del sitio se queda (codex r4 #1)
  url.searchParams.delete('avq_payment')
  url.searchParams.delete('avq_credits')
  url.searchParams.delete('avq_ref')
  url.searchParams.set('avq_payment', flag)
  if (ref) url.searchParams.set('avq_ref', ref)
  return url.toString()
}

/** hz:0f02ba7c:D11: a dónde vuelve quien pagó un paquete desde la ventana del botón: la página general, que enseña su aviso. */
export const paquetePagadoEnLaGeneral = (venue: string) => `https://book.avoqado.io/${encodeURIComponent(venue)}?avq_credits=success&avq_de=${encodeURIComponent(venue)}`

/** A dónde vuelve quien pagó un paquete en esta misma página (la lista o «Mi cuenta»), con la marca que enseña su aviso. */
export function paquetePagadoAqui(venue: string) {
  const url = new URL(window.location.href)
  // La lista o el recordatorio (?packs=1) se reabrirían encima del aviso de pago recibido (codex r1 #4, r3 #4).
  if (url.hash === '#packs' || url.hash === '#cuenta') url.hash = ''
  if (url.searchParams.get('packs') === '1') url.searchParams.delete('packs') // sólo el recordatorio; un ?packs= del sitio se queda (codex r4 #1)
  url.searchParams.set('avq_credits', 'success')
  url.searchParams.set('avq_de', venue)
  return url.toString()
}

/** A dónde vuelve quien canceló desde «Mi cuenta»: aquí, sin una marca de otro pago que siguiera en la dirección (hz:8c06746c:D2, codex r2 #1). */
export function sinMarcaDePago() {
  const url = new URL(window.location.href)
  url.searchParams.delete('avq_credits')
  return url.toString()
}

const COMPRA_DE = 'avq:compraDe'
/** Qué negocio y qué clienta se fueron a pagar un paquete en esta pestaña. */
export function recordarCompra(venue: string, cliente: string | null) {
  try { sessionStorage.setItem(COMPRA_DE, JSON.stringify({ venue, cliente })) } catch { /* */ }
}
export function olvidarCompra() {
  try { sessionStorage.removeItem(COMPRA_DE) } catch { /* */ }
}
function compraRecordada(): { venue?: string; cliente?: string | null } | null {
  try { return JSON.parse(sessionStorage.getItem(COMPRA_DE) ?? 'null') } catch { return null }
}
/** `book.avoqado.io/estudio-ca%C3%B1a` le pasa su negocio al widget sin decodificar; el sitio, con la ñ (codex r4 #1). */
const mismoNegocio = (a: string, b: string) => { try { return decodeURIComponent(a) === decodeURIComponent(b) } catch { return a === b } }
/**
 * hz:8c06746c:D2: ¿volvió de pagar un paquete, y de qué negocio? Lo dice la dirección (`avq_de`), así que lo puede leer la primera pieza que
 * abra, sea de quien sea y aunque el navegador no haya guardado nada. Sin `avq_de` (la dirección que pone el SERVIDOR) es el de las reservas
 * que la leen. La compra guardada sólo sirve para saber si quien vuelve es quien compró.
 */
export function volvioDePagarPaquete(venue: string, en: 'reservas' | 'portal'): { venue: string; cliente: string | null } | null {
  const url = new URL(window.location.href)
  if (url.searchParams.get('avq_credits') !== 'success') return null
  const de = url.searchParams.get('avq_de') || (en === 'reservas' ? venue : '')
  if (!de) return null
  const compra = compraRecordada()
  url.searchParams.delete('avq_credits')
  url.searchParams.delete('avq_de')
  window.history.replaceState(window.history.state, '', url.toString())
  olvidarCompra()
  return { venue: mismoNegocio(de, venue) ? venue : de, cliente: compra?.venue && mismoNegocio(compra.venue, de) ? compra.cliente ?? null : null }
}

/** D681: marca de una sola reserva para sus ligas de regreso de Stripe. No es secreta: sólo distingue una vuelta de otra. */
export function newReturnRef() {
  return Math.random().toString(36).slice(2, 12)
}

/** `null` = sin aviso: la reserva no tiene depósito en línea (pagada con paquete, o «pagas en el estudio»: el SERVIDOR deja
 *  `depositStatus` en null) y no volvió de Stripe. Antes caía en «deposit.unknown» y parecía un pago mal hecho (hz:cf6cbc51:D3). */
export function depositNotice(
  status: PublicReservationDetail['depositStatus'],
  querying: boolean,
  returned: boolean,
  refundStatus?: string | null,
  reservationStatus?: PublicReservationDetail['status'] | null,
): string | null {
  // hz:fa9494ad:D8: cancelada sin depósito (la clienta volvió de Stripe sin pagar y canceló): nada que decir del depósito.
  if (status == null && (!returned || reservationStatus === 'CANCELLED')) return null
  // hz:ea4f509b:D2: cancelada con la devolución pedida: nunca «Pago recibido» mientras el dinero va de regreso.
  if (status === 'PAID' && refundStatus === 'PENDING') return 'deposit.refunding'
  if (status === 'PAID' && refundStatus === 'FAILED') return 'deposit.refundFailed'
  if (status === 'PENDING') return querying ? 'deposit.confirming' : 'deposit.pending'
  const known: Record<string, string> = {
    PAID: 'deposit.paid', REFUNDED: 'deposit.refunded', CARD_HOLD: 'deposit.cardHold',
    FORFEITED: 'deposit.forfeited', EXPIRED: 'deposit.expired', DISPUTED: 'deposit.disputed',
  }
  return Object.prototype.hasOwnProperty.call(known, status ?? '')
    ? known[status!] : returned ? 'deposit.returnUnverified' : 'deposit.unknown'
}

/**
 * hz:0e9fdf20:D1: el aviso del anticipo que pidió el PERSONAL. Aquí la cita ya existe y no se cancela sola por falta de pago: nunca dice
 * «tu lugar se libera» ni «aún no se confirma», y siempre dice «anticipo», nunca «depósito». Un motivo que esta página no conoce no
 * enseña nada.
 */
export function avisoDelAnticipo(
  r: Pick<PublicReservationDetail, 'status' | 'depositStatus' | 'refundStatus' | 'depositPayable'>,
  confirmando: boolean,
): string | null {
  if (r.depositStatus !== 'PENDING') {
    const aviso = depositNotice(r.depositStatus, false, false, r.refundStatus, r.status)
    switch (aviso) {
      // «Menciónalo al pagar el resto» sólo mientras quede algo por pagar en la cita.
      case 'deposit.paid': return ['PENDING', 'CONFIRMED', 'CHECKED_IN'].includes(r.status) ? 'deposit.advancePaid' : aviso
      case 'deposit.refunding': return 'deposit.advanceRefunding'
      case 'deposit.refundFailed': return 'deposit.advanceRefundFailed'
      case 'deposit.refunded': return 'deposit.advanceRefunded'
      case 'deposit.forfeited': return 'deposit.advanceForfeited'
      case 'deposit.expired': return null // sólo queda así con la cita cancelada: nunca se le pasó un plazo
      case 'deposit.disputed': return 'deposit.advanceDisputed'
      case 'deposit.unknown': return 'deposit.advanceUnknown'
      default: return aviso
    }
  }
  if (confirmando) return 'deposit.advanceConfirming'
  if (r.status === 'CANCELLED') return null
  if (r.depositPayable?.ok) return 'deposit.advancePending'
  switch (r.depositPayable?.motivo) {
    case 'ONLINE_CHARGES_OFF': return 'deposit.advanceOnlineOff'
    case 'ARRIVED':
    case 'HAS_BILL': return 'deposit.advanceAtVenue'
    case 'ABOVE_TOTAL': return 'deposit.advanceAboveTotal'
    default: return null
  }
}
