import { h } from 'preact'
import { useContext } from 'preact/hooks'
import { OrderStoreContext } from '../store'
import { createOrderT } from '../i18n'
import { checkoutOf, comprobarAhora, horaNueva, pideRevisar, retry, send } from '../checkout'
import { pendingAttempt } from '../attempt'
import { formatMXN } from '../money'
import { aQueHora } from '../salida'
import { packContentsText } from './lineOptions'
import { Notice } from './StoreStatusBanner'
import { Spinner } from '../../components/ui/Spinner'

/** «Café gratis» ⇒ «café gratis» dentro de una frase. */
const enFrase = (s: string) => s.charAt(0).toLocaleLowerCase('es') + s.slice(1)

/**
 * Lo que quedó del último envío: «el precio cambió» (sólo se manda con el toque), el error o, para una salida, «Reintentar» si su intento
 * sigue vivo (también tras recargar). Se pinta en UN lugar por pantalla. Son tarjetas de la
 * tienda (`Notice`): sin red es un estado normal (ámbar, nube tachada), no un fallo en rojo.
 */
function UltimoEnvio() {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const c = checkoutOf(store)
  // hz:a5bfc2b4:D1: con la oferta de su salida cerrada no hay nada que confirmar (lo dice la franja), aunque la pregunta llegue después.
  const cerrada = store.salida?.oferta.value?.permitido === false
  const f = cerrada && pideRevisar(c.feedback.value) ? null : c.feedback.value
  if (c.busy.value) return null
  // hz:a5bfc2b4:D1: entró a media compra y su paquete cubre algo: sólo donde están «Pedir» y su total.
  if (f?.kind === 'paqueteCubre')
    return store.screen.value !== 'details' ? null
      : <Notice role="status" tone="ok" text={f.total === 0 ? t('checkout.packCoversAll') : t('checkout.packCovers', { total: formatMXN(f.total, store.locale) })} />
  // Sin cuerpo (`paraConfirmar`), el aviso no trae su «Confirmar»: se confirma con el botón del pie.
  const cuerpo = f?.kind === 'priceChanged' ? f.body : null
  const confirmar = cuerpo ? () => void send(store, cuerpo) : undefined
  const accion = confirmar && { label: t('checkout.confirmNewTotal'), onClick: confirmar }
  // codex-w3-r1 #1: el pedido anterior salió con su sesión y quizá ya se creó: sólo se termina entrando otra vez (nunca se repite sin ella).
  if (f?.kind === 'sesionParaTerminar')
    return (
      <Notice role="alert" tone="warn" title={t('cart.benefits.sessionTitle')} text={t('checkout.finishSignedIn')}
        action={{ label: t('cart.benefits.signInAgain'), onClick: () => store.go('entrar') }} />
    )
  // W3 (1h·3): lo que ya no está, dicho con su causa. hz:a5bfc2b4:D1: su paquete cubre menos (gastó sus créditos en otro lado); si además se
  // perdió un beneficio, se dicen los dos.
  const p = f?.kind === 'priceChanged' && f.motivo !== 'SIN_SESION' ? f : null
  const beneficio = p?.motivo === 'PAQUETE' ? p.descartados?.[0] : p?.motivo
  const perdido = [
    p?.motivo === 'PAQUETE' && t('checkout.packShort'),
    beneficio === 'PREMIO' && (p?.premio ? t('checkout.premioUsed', { premio: enFrase(p.premio) }) : t('checkout.premioUsedGeneric')),
    beneficio === 'PUNTOS' && t('checkout.pointsGone'),
    beneficio === 'CUPON' && t('checkout.couponGone'),
  ].filter(Boolean).join('. ')
  // Paquete en el folio: cambió el paquete (y quizá también se perdió un beneficio: se dicen los dos). El aviso dice lo que trae AHORA y su
  // precio: también sale donde no se ve el renglón (la carta, tras «Reintentar»), y con «Confirmar» acepta ESE paquete.
  if (f?.kind === 'priceChanged' && f.paquetes)
    return (
      <Notice role="alert" tone="warn" title={t('checkout.packChanged')}
        text={[
          ...f.paquetes.map(p => `${p.name}: ${[packContentsText(t, p.packContents, store.locale), formatMXN(p.unitPrice, store.locale)].filter(Boolean).join(' · ')}.`),
          ...(perdido ? [`${perdido}.`] : []),
          t('checkout.packChangedTotal', { total: formatMXN(f.total, store.locale) }),
        ].join(' ')}
        action={accion} />
    )
  // W3 (1h·4): la sesión se cerró entre cotizar y pedir. Entrar otra vez es lo primero (es lo que ella quería).
  if (f?.kind === 'priceChanged' && f.motivo === 'SIN_SESION')
    return (
      <div class="avq-o-why">
        <Notice role="alert" tone="warn" title={t('cart.benefits.sessionTitle')} text={t('cart.benefits.sessionText')} />
        <button type="button" class="avq-o-btn avq-o-btn--primary" onClick={() => store.go('entrar')}>{t('cart.benefits.signInAgain')}</button>
        {confirmar && <button type="button" class="avq-o-btn avq-o-btn--quiet" onClick={confirmar}>
          {t('checkout.orderWithout', { total: formatMXN(f.total, store.locale) })}
        </button>}
      </div>
    )
  // W3 (1h·3): un beneficio ya no está (otro pedido usó el premio): dice POR QUÉ cambió y nunca crea un folio más caro sin el toque.
  if (f?.kind === 'priceChanged' && perdido) {
    return (
      <div class="avq-o-why">
        <Notice role="alert" tone="warn" title={perdido} text={t('checkout.newTotal', { total: formatMXN(f.total, store.locale) })} />
        {confirmar && <button type="button" class="avq-o-btn avq-o-btn--primary" onClick={confirmar}>
          <span>{t('checkout.confirmNewTotal')}</span> <span>{formatMXN(f.total, store.locale)}</span>
        </button>}
        <button type="button" class="avq-o-btn avq-o-btn--quiet" onClick={() => { c.feedback.value = null; store.go('cart') }}>{t('checkout.backToOrder')}</button>
      </div>
    )
  }
  if (f?.kind === 'priceChanged')
    return (
      <Notice role="alert" tone="warn" text={t('checkout.priceChanged', { total: formatMXN(f.total, store.locale) })} action={accion} />
    )
  if (f?.kind === 'error') {
    // Por el texto (es lo único que trae): el envío sin red llega con `common.offline` (`errorText`), y «el precio cambió; revisa tu
    // pedido» (checkout.ts, un intento viejo con otro carrito) tampoco es un fallo. Los dos van en ámbar; lo demás, en rojo.
    const offline = f.message === t('common.offline')
    // D661: la tarjeta de «Nadie» que no se puede ahora tampoco es un fallo: se paga en caja.
    const warn = offline || f.tono === 'warn'
      || ['checkout.priceChangedReview', 'checkout.packChangedReview', 'checkout.needsPhone', 'checkout.cardNadieUnavailable', 'checkout.cardNadieBusy',
        'checkout.cardNadiePending', 'checkout.cardNadieAmount', 'checkout.alLlegar.cambio', 'checkout.alLlegar.enEspera'].some(k => f.message === t(k))
    return (
      <Notice role="alert" tone={warn ? 'warn' : 'error'} icon={offline ? 'cloudOff' : warn ? undefined : 'alert'} text={f.message}
        action={f.retryable ? { label: t('common.retry'), onClick: () => void retry(store) } : undefined} />
    )
  }
  // En la pantalla del código el intento espera la verificación, no la conexión.
  if (c.pending.value && store.screen.value !== 'otp') {
    // Pulido W5: la causa real. Un 401 de su sesión (el intento espera entrar) o ya entró otra vez tras él: es la sesión, no la red.
    const a = pendingAttempt(store.ambito)
    if (a?.requiereEntrar)
      return (
        <Notice role="alert" tone="warn" title={t('cart.benefits.sessionTitle')} text={t('checkout.finishSignedIn')}
          action={{ label: t('cart.benefits.signInAgain'), onClick: () => store.go('entrar') }} />
      )
    return a?.porSesion
      ? <Notice tone="warn" text={t('checkout.pendingSesion')} action={{ label: t('common.retry'), onClick: () => void retry(store) }} />
      : <Notice tone="warn" icon="cloudOff" text={t('checkout.pending')} action={{ label: t('common.retry'), onClick: () => void retry(store) }} />
  }
  return null
}

/**
 * hz:16b4e757:D4: en la tienda normal, mientras su pedido va en camino o se averigua cómo terminó, esto tapa la pantalla (OrderApp): no hay nada
 * que tocar ni que cambiar hasta saberlo, y al irse la de antes sigue como la dejó.
 */
export function EnCamino() {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const c = checkoutOf(store)
  // Al abrir con uno sin respuesta todavía no empieza la pregunta (`pending`): ya se dice que se está comprobando.
  const a = c.averigua.value
  const tarda = !!a?.tarda
  const averigua = !!a || !c.busy.value
  const tel = store.info.value?.contact?.phone
  return (
    <div role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '48px 16px', textAlign: 'center' }}>
      <Spinner size={32} />
      <h2 class="avq-o-title" tabIndex={-1}>{t(tarda ? 'checkout.tarda' : averigua ? 'checkout.comprobando' : 'checkout.enviando')}</h2>
      {averigua && <p style={{ margin: 0 }}>{t(a?.sinRed ? 'checkout.comprobandoSinRed' : tarda ? 'checkout.tardaAyuda' : 'checkout.comprobandoAyuda')}</p>}
      {tarda && tel && <p style={{ margin: 0 }}>{t('checkout.tardaTelefono')} <a href={`tel:${tel.replace(/[^\d+]/g, '')}`} style={{ color: 'inherit', whiteSpace: 'nowrap' }}>{tel}</a></p>}
      {tarda && <button type="button" class="avq-o-btn avq-o-btn--neutral" disabled={!a?.puedeYa} onClick={() => comprobarAhora(store)}>{t('checkout.comprobarAhora')}</button>}
    </div>
  )
}

/** Lo del último envío. Para una salida (hz:a5bfc2b4:D1), antes va que su hora cambió. */
export function CheckoutStatus() {
  const store = useContext(OrderStoreContext)!
  const hora = horaNueva(store)
  return (
    <>
      {hora && (
        <Notice role="alert" tone="warn" text={createOrderT(store.locale)('salida.cambio', {
          cuando: aQueHora(hora, store.info.value?.venue.timezone ?? 'America/Mexico_City', store.locale, new Date()),
        })} />
      )}
      <UltimoEnvio />
    </>
  )
}
