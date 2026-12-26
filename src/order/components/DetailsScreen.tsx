import { h } from 'preact'
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { aQuien, esAlLlegar, pagaEnLinea, puedePedir, soloTarjeta, tarjetaAlLlegar } from '../alLlegar'
import { OrderStoreContext } from '../store'
import { createOrderT } from '../i18n'
import { API_BASE } from '../api'
import {
  alCarrito, beneficiosCotizados, buildOrderBody, checkoutOf, cuerpoFijo, empezarDeNuevo, errorText, llenarConSuCuenta, send, telefonoDeLaSesion, telefonoParaDecir,
} from '../checkout'
import { pendingAttempt, seComparte } from '../attempt'
import { esPack, traePaquete } from '../cart'
import { hastaCuando } from '../hours'
import { formatMXN } from '../money'
import { phoneE164 } from '../phone'
import { detectCountryFromFullNumber } from '../../data/countries'
import { comoSeLee } from '../../components/CambiarNumero'
import { CountryPhoneInput } from '../../components/ui/CountryPhoneInput'
import { ClosingSoonNotice, Notice, StoreStatusBanner } from './StoreStatusBanner'
import { CheckoutStatus } from './CheckoutStatus'
import { Back } from './icons'
import { packContentsText } from './lineOptions'
import { tapTime } from './focus'
import type { PaymentMode } from '../types'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Durante cuánto, al aparecer la pantalla, «Confirmar pedido» ignora los toques (ver `confirm`). */
const ENTRY_GUARD_MS = 400

/**
 * Nombre, WhatsApp (el mismo texto que se verifica por código), correo opcional, aviso simplificado y «Confirmar pedido». El botón,
 * con el total, va en un pie pegajoso DENTRO de la tienda (el mismo `.avq-o-cartfoot` del carrito, nunca `position: fixed`), con lo
 * que falta y el estado del envío arriba de él. Fase 2: con tarjeta en línea, «¿Cómo quieres pagar?» ofrece «Pagar ahora con tarjeta»
 * (primera y elegida) y, si el negocio lo acepta, «Pagar al recoger»; sólo con tarjeta no hay selector. Con tarjeta no se pide el código.
 * D661: en «Nadie» con tarjeta en línea, «Pagar ahora con tarjeta» (elegida sólo con sesión) o «Pagar en caja»; la tarjeta va con su
 * cuenta (sin sesión, a entrar) y el pie dice antes de pagar qué pasa con su dinero.
 * hz:be9ff982:D1: con la caja apagada, la tarjeta se cobra ahora y el pedido se prepara cuando ella llegue: el pie dice eso, hasta cuándo vale y a
 * quién pedirle la devolución. La modalidad la decide el medio: en caja sigue siendo «al llegar» (cerrada) o de ahora (abierta).
 */
export function DetailsScreen() {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const id = useId()
  const [shownAt] = useState(() => performance.now())
  const c = checkoutOf(store)
  const d = c.draft.value
  const set = (patch: Partial<typeof d>) => { c.draft.value = { ...c.draft.value, ...patch } }
  const info = store.info.value
  const q = store.quote.value
  // Pedir sin caja prendida: la tienda sólo recibe pedidos «al llegar». Para la salida de una clase (hz:a5bfc2b4:D1) lo es siempre, también si
  // la oferta se acaba de cerrar: nunca la de pagar en caja.
  const { salida } = store
  const sinCaja = !!salida || esAlLlegar(info)
  // Nace con el teléfono de la sesión, si hay y todavía no escribió uno (después de pintar: leer la sesión puede soltarla).
  // Para una salida, el teléfono es el de su cuenta y no se escribe aquí: lo que se llena es su nombre y su correo.
  useEffect(() => {
    if (salida) return llenarConSuCuenta(store)
    const tel = sinCaja && !c.draft.value.national && telefonoDeLaSesion(store)
    const partes = tel ? detectCountryFromFullNumber(tel) : null
    if (partes) set(partes)
  }, [])
  // D661: en «Nadie», con tarjeta en línea también se elige «Pagar ahora con tarjeta» (con su cuenta) o «Pagar en caja», que siempre existe.
  const modoNadie = info?.requiresAcceptance === false
  const tarjeta = tarjetaAlLlegar(info)
  const enLinea = pagaEnLinea(info)
  // Paquete en el folio: un pedido con paquete se paga en la caja (nunca en línea) y no se guarda para después («Al llegar»).
  const paquete = traePaquete(store.cart.value)
  // hz:a5bfc2b4:D1: todo cubierto por su paquete (o un premio): no hay nada que pagar ni forma de pago que elegir.
  const sinPago = q?.total === 0
  const choose = !paquete && !sinPago && enLinea && !soloTarjeta(info)
  // Sin elegir: en «Mi equipo» la tarjeta (no pide código); en «Nadie» sólo con sesión, porque sin ella «Pedir» llevaría a entrar
  // (ronda 1, Ruling 46). Las dos opciones siguen a la vista. Pasada por familias (Ruling 83): con un pedido en camino o la pregunta del
  // precio a la vista, el medio que se ve es el que se manda (`cuerpoFijo`); con el pedido en camino, además, el radio no se mueve.
  const pendiente = c.pending.value
  const fijo = cuerpoFijo(store)
  const payment: PaymentMode = fijo?.paymentMode ?? (paquete || sinPago || !enLinea ? 'PAY_AT_PICKUP'
    : !choose ? 'CARD_ONLINE'
    : d.payment ?? (modoNadie && !c.conSesion.value ? 'PAY_AT_PICKUP' : 'CARD_ONLINE'))
  const card = payment === 'CARD_ONLINE'
  // La tarjeta «al llegar»: hasta cuándo vale lo que se va a mandar.
  const valeHasta = !card ? undefined : fijo ? fijo.valeHastaVisto : tarjeta?.valeHasta
  // Pagar «al llegar» en caja pide el teléfono (como «Mi equipo», con su código).
  const alLlegar = sinCaja && !valeHasta
  // «Nadie»: sólo nombre y nota, sin teléfono ni código (en caja, o con tarjeta y su cuenta). Un servidor viejo = «Mi equipo».
  const nadie = modoNadie && !alLlegar
  // Ronda 2 #5 (Ruling 58): «El precio cambió · Confirmar» lleva el cuerpo con el medio de antes: al cambiar de medio la pregunta se va y
  // «Pedir» manda el que se ve, con el total nuevo (ya está en la cotización).
  const elegir = (m: PaymentMode) => {
    set({ payment: m })
    // hz:be9ff982:D1: el tope «al llegar» era del envío anterior; si en éste también topa, vuelve a salir.
    const f = c.feedback.value
    if (f?.kind === 'priceChanged' || (f?.kind === 'error' && f.message === t('checkout.alLlegar.enEspera'))) c.feedback.value = null
  }

  // hz:a5bfc2b4:D1: para una salida es el WhatsApp ya probado de su cuenta (la dueña de la reserva): no se escribe aquí, porque otro número la
  // metería a otra cuenta. Se lee al tocar (`confirm`).
  const phone = phoneE164(d.dial, d.national)
  // Lo mismo si el pedido lleva algo de su cuenta (lo que cubre su paquete, su premio, puntos o cupón; lo que eligió y no se pudo usar no
  // cuenta): el SERVIDOR sólo lo da si el teléfono es el que esa cuenta probó. Una vez que lo llevó se queda hasta salir de aquí: el campo no
  // va y viene mientras se vuelve a cotizar.
  const llevoLoSuyo = useRef(false)
  if (q && (q.lines.some(l => l.conPaquete?.unidades) || beneficiosCotizados(store, q))) llevoLoSuyo.current = true
  const deSuCuenta = !salida && !nadie && c.conSesion.value && llevoLoSuyo.current
  const suTelefono = deSuCuenta ? telefonoParaDecir(store) : null
  const name = d.name.trim()
  const email = d.email.trim()
  const missing =
    name.length < 2 || name.length > 80 ? t('details.needName')
    : nadie ? null
    : !salida && !deSuCuenta && !(d.dial === '52' ? /^\+52\d{10}$/ : /^\+\d{8,15}$/).test(phone) ? t('details.needPhone')
    : email && (!EMAIL_RE.test(email) || email.length > 120) ? t('details.needEmail')
    : !d.accepted ? t('details.needAccept')
    : null
  const busy = c.busy.value
  // La barra se llenó, su clase ya empezó, ya pidió…: al carrito, que se queda, con la franja diciendo por qué (como tras el rechazo del
  // SERVIDOR). Con su pedido en camino se espera la respuesta.
  const cerrada = salida?.oferta.value?.permitido === false
  useLayoutEffect(() => { if (cerrada && !busy) alCarrito(store) }, [cerrada, busy])
  const f = c.feedback.value
  // Limpieza final (3): con un pedido pendiente, la línea del radio dice sólo lo que puede hacer: entrar otra vez (su sesión se cerró: no hay
  // «Reintentar»), sólo empezar de nuevo (su cuenta está desactivada: tampoco), o reintentar. Mientras va en camino, nada.
  // Ajuste final (Ruling 111): una compra con tarjeta pendiente se recupera con SU llave antes de empezar otra (pudo pagarse en otra pestaña):
  // sin «Empezar de nuevo» mientras «Reintentar» o entrar otra vez la puedan traer. Sólo con la cuenta desactivada (no hay cómo traerla).
  // Pedir sin caja prendida: un intento «al llegar» sigue la misma regla (reintentar o verificar el teléfono lo traen con su llave).
  const intento = pendingAttempt(store.ambito)
  const deTarjeta = intento?.body.paymentMode === 'CARD_ONLINE' || intento?.body.modalidad === 'AL_LLEGAR'
  const sinSalida = f?.kind === 'error' && !f.retryable
  const bloqueo = !pendiente || busy ? null
    : intento?.requiereEntrar || f?.kind === 'sesionParaTerminar' ? (deTarjeta ? 'details.payLockedCardSesion' : 'details.payLockedSesion')
    : sinSalida ? 'details.payLockedSolo'
    : deTarjeta ? 'details.payLockedCard' : 'details.payLocked'
  const empezar = !!bloqueo && (!deTarjeta || sinSalida)
  const open = puedePedir(info)
  // Con un intento pendiente se manda ESE (el pedido anterior), no lo que hay en pantalla: su «Reintentar» o «Empezar de nuevo».
  // Tras un 409 MODALIDAD_CAMBIO, apagado («Actualizando…») hasta releer /info completo.
  const vieja = store.infoVieja.value
  const canSend = !missing && !!q?.ok && !busy && open && !pendiente && !vieja && !(paquete && alLlegar)

  const confirm = (e: Event) => {
    // Al aparecer, «Confirmar pedido» queda donde estaba «Continuar» del carrito: con la sesión verificada y los datos ya completos,
    // el segundo toque de un doble toque crearía el pedido sin que la persona viera esta pantalla. Lo de los primeros 400 ms se ignora,
    // contando la hora del TOQUE (`tapTime`), no la de atenderlo. La raíz de la tienda (OrderApp) ya descarta los toques de los 400 ms que
    // siguen a un cambio de pantalla; ésta es la guarda propia del botón, medida desde que se pinta esta pantalla.
    if (!canSend || tapTime(e) - shownAt < ENTRY_GUARD_MS) return
    const tel = salida || deSuCuenta ? telefonoDeLaSesion(store) : phone
    if (!tel) {
      // Su cuenta todavía no prueba un WhatsApp: a confirmarlo. O su sesión se acaba de cerrar: el carrito lo dice y se cotiza sin ella (para una
      // salida, la tienda ya le pide entrar).
      if (deSuCuenta) store.go(c.conSesion.value ? 'whatsapp' : 'cart')
      return
    }
    void send(store, buildOrderBody(store, {
      customer: nadie ? { name } : { name, phone: tel, ...(email ? { email } : {}) },
      note: d.note || null,
      paymentMode: payment,
    }))
  }
  const venue = info?.venue.name || t('details.theRestaurant')
  // Piezas, como el contador de la barra del carrito.
  const n = store.cart.value.reduce((s, l) => s + l.quantity, 0)

  return (
    <div class="avq-o-details">
      <StoreStatusBanner />
      {/* «Si no pasas a pagar antes, tu pedido se cancela» no es para quien paga ahora y llega después, ni para quien no debe nada. */}
      {!valeHasta && !sinPago && <ClosingSoonNotice />}
      <button type="button" class="avq-o-back" aria-label={t('details.back')} onClick={() => store.go('cart')}><Back /></button>
      <div class="avq-o-form">
        <div class="avq-o-form__intro">
          <h2 class="avq-o-title" tabIndex={-1}>{t('details.title')}</h2>
          <p>{t(nadie ? 'details.helperNadie' : 'details.helper')}</p>
        </div>
        <div class="avq-o-field">
          <label for={`${id}-name`}>{t('details.name')}</label>
          <input id={`${id}-name`} class="avq-o-input" type="text" autoComplete="name" maxLength={80} value={d.name}
            onInput={(e: any) => set({ name: e.currentTarget.value })} />
        </div>
        {/* El campo es compartido con reservas: `inputId` (sólo con `look="tienda"`) le pone id al número, y así «WhatsApp» es su etiqueta real. */}
        {nadie ? (<>
          <div class="avq-o-field">
            <label for={`${id}-note`}>{t('details.note')}</label>
            <textarea id={`${id}-note`} class="avq-o-input" rows={2} maxLength={300} placeholder={t('details.notePlaceholder')} value={d.note}
              onInput={(e: any) => set({ note: e.currentTarget.value })} />
          </div>
          {/* W4 (1b): sin sesión, entrar para usar sus premios en ESTE pedido (de regreso al carrito, donde se eligen). D16: sólo si el negocio tiene algo de cuenta. */}
          {!c.conSesion.value && info?.cuentaConBeneficios !== false && (
            <div class="avq-o-why">
              <Notice tone="neutral" title={t('details.premiosTitulo', { venue })} text={t('details.premiosTexto')}
                action={{ label: t('details.premiosEntrar'), onClick: () => store.go('entrar') }} />
            </div>
          )}
        </>) : <>
        {deSuCuenta && <p class="avq-o-help">{suTelefono ? t('details.phoneSuyo', { phone: comoSeLee(suTelefono) }) : t('details.phoneSePide')}</p>}
        {!salida && !deSuCuenta && <div class="avq-o-field">
          <label for={`${id}-phone`}>{t('details.phone')}</label>
          <CountryPhoneInput look="tienda" inputId={`${id}-phone`} dialCode={d.dial} nationalNumber={d.national}
            onDialCodeChange={dial => set({ dial })} onNationalNumberChange={national => set({ national })}
            numberPlaceholder={t('details.phonePlaceholder')} searchPlaceholder={t('details.countrySearch')} noResultsText={t('details.countryNoResults')} />
          {!card && <p class="avq-o-help">{t('details.phoneHelp')}</p>}
        </div>}
        <div class="avq-o-field">
          <label for={`${id}-email`}>{t('details.email')}</label>
          <input id={`${id}-email`} class="avq-o-input" type="email" autoComplete="email" maxLength={120} value={d.email}
            onInput={(e: any) => set({ email: e.currentTarget.value })} />
        </div>
        </>}
        {paquete && !pendiente && (
          <div class="avq-o-field">
            {/* Lo que va a recibir, de la misma cotización que se manda (su `packVersion`). */}
            {q?.packs?.map(p => p.packContents && (
              <div key={p.lineIndex} class="avq-o-line__info">
                <span class="avq-o-line__name">{p.name}</span>
                <span class="avq-o-line__sub">{packContentsText(t, p.packContents, store.locale)}</span>
              </div>
            ))}
            <p class="avq-o-help">{t(alLlegar ? 'cart.issues.PACK_NOT_FOR_LATER' : 'cart.issues.PACK_PAY_AT_COUNTER')}</p>
            {alLlegar && (
              <button type="button" class="avq-o-btn avq-o-btn--quiet"
                onClick={() => { store.cart.value = store.cart.value.filter(l => !esPack(l)); store.go('cart') }}>{t('details.packRemove')}</button>
            )}
          </div>
        )}
        {choose && (
          <div class="avq-o-field">
            <h3 id={`${id}-pay`} class="avq-o-group__title">{t('details.payHow')}</h3>
            <div class="avq-o-group__opts" role="radiogroup" aria-labelledby={`${id}-pay`}>
              {(['CARD_ONLINE', 'PAY_AT_PICKUP'] as const).map(m => (
                <div key={m} class="avq-o-opt">
                  <label class="avq-o-opt__main">
                    <span class="avq-o-opt__mark">
                      {/* Ronda 3 (Minor 4) y Ruling 83: con «Pedir» en camino, o un pedido pendiente, no se cambia (se manda el de ese pedido). */}
                      <input class="avq-o-opt__input" type="radio" name={`${id}-pay`} checked={payment === m} disabled={busy || pendiente} onChange={() => elegir(m)}
                        aria-describedby={m === 'CARD_ONLINE' && valeHasta && nadie && !pendiente ? `${id}-nota` : undefined} />
                    </span>
                    <span class="avq-o-opt__text">{t(m === 'CARD_ONLINE' ? ((card ? valeHasta : tarjeta) ? 'details.payCardAlLlegar' : 'details.payCard')
                      : sinCaja ? 'details.payCounterAlLlegar' : modoNadie ? 'details.payCounter' : 'details.payPickup')}</span>
                  </label>
                </div>
              ))}
            </div>
            {/* D661: en «Nadie» la tarjeta es de su cuenta; sin sesión, «Pedir» la lleva a entrar y la regresa aquí. Ajuste final (Ruling 113): las
                condiciones de una compra nueva no se dicen con un pedido pendiente (puede ser de otro modo: se resuelve como se mandó). */}
            {nadie && card && !c.conSesion.value && !pendiente && <p class="avq-o-help">{t('details.cardNeedsAccount')}</p>}
          </div>
        )}
        {/* Ajuste final (Ruling 114): el pedido pendiente y su salida, también sin selector (un solo medio): con la cuenta desactivada no hay
            «Reintentar» y «Empezar de nuevo» es la única. */}
        {bloqueo && (
          <div class="avq-o-field">
            <p class="avq-o-help">{t(bloqueo)}</p>
            {empezar && <>
              <button type="button" class="avq-o-btn avq-o-btn--quiet" onClick={() => empezarDeNuevo(store)}>{t('details.startOver')}</button>
              {/* Limpieza final (5): si el pendiente ya llegó, empezar de nuevo hace otro (uno de caja no se comparte, R54; uno con tarjeta sólo
                  se suelta con la cuenta desactivada, Ruling 111). Si se comparte (hz:a5bfc2b4:D1) y ella sigue en su cuenta, el mismo carrito
                  recupera su llave: no lo repite. */}
              {!(intento && seComparte(intento.body) && c.conSesion.value) && <p class="avq-o-help">{t('details.startOverRepeats')}</p>}
            </>}
          </div>
        )}
        <div class="avq-o-privacy">
          <p class="avq-o-help">{t(nadie ? 'details.privacyNadie' : 'details.privacy', { venue })}</p>
          {info?.privacyNoticePath && (
            <a href={API_BASE + info.privacyNoticePath} target="_blank" rel="noopener noreferrer">{t('details.privacyLink')}</a>
          )}
          {!nadie && (
            <label class="avq-o-check">
              <input type="checkbox" checked={d.accepted} onChange={(e: any) => set({ accepted: e.currentTarget.checked })} />
              <span>{t('details.accept')}</span>
            </label>
          )}
        </div>
      </div>
      <div class="avq-o-foot">
        {info?.contact?.address && <p>{info.contact.address}</p>}
        {info?.contact?.phone && <p>{info.contact.phone}</p>}
        {!nadie && !alLlegar && !pendiente && <>
          {!sinPago && <p>{card ? t('details.payCardNote') : t('cart.payAtPickup')}</p>}
          <p>{t('details.cancelPolicy')}</p>
          <p>{t('details.updates')}</p>
        </>}
      </div>
      <div class="avq-o-cartfoot avq-o-confirm">
        <p class="avq-o-confirm__sum">
          <span>{n === 1 ? t('details.summaryOne') : t('details.summary', { n })}</span>
          <span>{t('details.taxIncluded')}</span>
        </p>
        {sinPago && !pendiente && f?.kind !== 'paqueteCubre' && <p class="avq-o-confirm__pay">{t('details.nothingToPay')}</p>}
        {/* D661: con «Pagar ahora», antes de pagar, qué pasa con su dinero. Pasada por familias (Ruling 87): sólo lo que la promesa garantiza
            (se cobra al abrirlo; si nadie lo abre a tiempo, no; sin recoger o arrepentida, no se devuelve solo): nunca saldo a favor ni un destino. */}
        {nadie && !pendiente && !sinPago && <p id={valeHasta && `${id}-nota`} class="avq-o-confirm__pay">{
          valeHasta ? t('details.cardAlLlegarNote', {
            hasta: hastaCuando(valeHasta, info?.venue.timezone ?? 'America/Mexico_City', store.locale, new Date()), quien: aQuien(t, venue, info?.contact?.phone),
          })
            : card ? t('details.cardNadieNote', { negocio: venue }) : t('details.payAtCounter')}</p>}
        {/* «Al llegar»: el total es estimado; lo elegido (cupón, puntos) que sí se pudo usar se aplica al pagar en caja. Para una salida, dónde y
            cuándo se paga ya lo dice la franja. */}
        {alLlegar && !pendiente && !sinPago && q && <p class="avq-o-confirm__pay">{t(
          beneficiosCotizados(store, q) ? 'checkout.alLlegar.estimado' : salida ? 'guardado.total' : 'checkout.alLlegar.estimadoSinBeneficios',
          { total: formatMXN(q.total, store.locale) })}</p>}
        <CheckoutStatus />
        {/* La relectura tras el cambio falló: el error de red de siempre y «Reintentar» relee. */}
        {vieja && store.infoError.value && (
          <Notice role="alert" tone={store.infoError.value.network ? 'warn' : 'error'} icon={store.infoError.value.network ? 'cloudOff' : 'alert'}
            text={errorText(t, store.infoError.value)} action={{ label: t('common.retry'), onClick: () => void store.releerTrasCambio() }} />
        )}
        {missing && <p class="avq-o-confirm__msg">{missing}</p>}
        {/* Pulido W4 (1h·3 y 1h·4): el aviso trae sus propios botones («Confirmar» / «Pedir sin beneficios»); el del pie no compite. Tampoco si
            cambió el paquete: «Pedir» con el mismo importe no diría que ya es otro paquete. */}
        {!(f?.kind === 'priceChanged' && f.body && (f.motivo || f.paquetes)) && (
          <button type="button" class="avq-o-btn avq-o-btn--primary" disabled={!canSend} onClick={confirm}>
            {busy ? <span>{t('details.sending')}</span>
              : vieja ? <span>{t('checkout.alLlegar.actualizando')}</span>
              : alLlegar && !sinPago ? <span>{t('checkout.alLlegar.submit')}</span>
              : q ? <><span>{t(nadie ? 'details.confirmNadie' : 'details.confirm')}</span> <span>{formatMXN(q.total, store.locale)}</span></>
              : <span>{t(nadie ? 'details.confirmNadie' : 'details.confirm')}</span>}
          </button>
        )}
      </div>
    </div>
  )
}
