import { h } from 'preact'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { esAlLlegar, tarjetaAlLlegar } from '../alLlegar'
import { OrderStoreContext, type Screen } from '../store'
import { ApiError, getTracking } from '../api'
import { createOrderT } from '../i18n'
import { alCambiarElUltimoEnOtra, clearLastOrder, loadLastOrder } from '../session'
import { soltarCompraConTarjeta } from '../attempt'
import { isFinalStatus, type GuardadoVista, type Tracking } from '../types'
import { avisarSiCambio, emitStoreLoaded } from '../events'
import { closesAt, formatTime } from '../hours'
import { MenuScreen } from './MenuScreen'
import { CartScreen } from './CartScreen'
import { DetailsScreen } from './DetailsScreen'
import { OtpScreen } from './OtpScreen'
import { CambiarNumero } from '../../components/CambiarNumero'
import { EntrarConCuenta } from '../../components/EntrarConCuenta'
import { createT } from '../../i18n'
import { traePaquete } from '../cart'
import { averiguarAlVolver, checkoutOf, comprobar, EN_LA_TIENDA, entroEnLaTienda, errorText, horaNueva, nav, pideRevisar, regresar, salioEnLaTienda, soltar401 } from '../checkout'
import { guardadoVisible, paginaDe, salidaDe, type ClienteDeSesion } from '../../lib/sesionDeCliente'
import { CustomerPortal } from '../../components/CustomerPortal'
import { Back } from './icons'
import { CheckoutStatus, EnCamino } from './CheckoutStatus'
import { queHacerAlLlegar } from './GuardadoCard'
import { TrackingScreen, isLapsedFolio, lateWindowOpen, partialLine, partialOf } from './TrackingScreen'
import { Notice, VerLaTienda } from './StoreStatusBanner'
import { STORE_CSS, accentFor, loadStoreFonts } from './theme'
import { VenueMark, logoOf } from './VenueMark'
import { focusLost, tapTime } from './focus'

/** Las pantallas a las que se llega «hacia adelante»: al cambiar a una de ellas la tienda sube a su inicio y se enfoca su titular. */
const ARRIVALS: ReadonlySet<string> = new Set(['cart', 'details', 'otp', 'tracking', 'whatsapp'])
/** Como los de `EntrarConCuenta` y `CambiarNumero`, que ocupan ese mismo lugar. */
const tituloDePuerta = { margin: 0, fontSize: '18px', fontWeight: '700', textAlign: 'center' }
/** Durante cuánto, tras cambiar la vista (la pantalla, o abrir o cerrar la ficha), la tienda ignora los toques: el segundo de un doble toque. */
const TAP_GUARD_MS = 400

/**
 * Raíz de la tienda. La marca sale de `/info` (no de reservas); `accentColor` es el respaldo del atributo `accent-color`.
 * Pinta la hoja de estilos de la tienda (`STORE_CSS`) dentro de su raíz y pide las tipografías una sola vez.
 * Encabezado: la portada completa (foto, logo, nombre, dirección y chips) sólo en la carta; en datos y código, una cabecera compacta
 * (logo y nombre); el carrito no lleva ninguna (su tarjeta «Recoges en» ya trae el logo y el nombre); el seguimiento trae la suya, y la
 * ficha de un producto ocupa el lugar de la tienda.
 * Al CAMBIAR a una pantalla de adelante (carrito, datos, código o seguimiento; no al cargar la página ni al volver a la carta) la
 * ventana conserva el scroll de la anterior y la nueva podría abrir a media página: si el borde de arriba de la tienda quedó sobre
 * la ventana, sube SÓLO la raíz de la tienda a su inicio (nunca el host ni nada del sitio; el mismo principio mínimo de la ficha, §12.2);
 * y el foco va al titular de la pantalla, sin mover la página, sólo si nadie lo tiene (el código lleva el suyo a su primera caja).
 * Tras cambiar la vista, los clics de los primeros 400 ms no llegan a nada (ver `dropEarly`).
 */
export function OrderApp({ accentColor }: { accentColor?: string }) {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const token = store.trackingToken.value
  useEffect(() => { loadStoreFonts() }, [])
  // También al salir del seguimiento («Pedir algo más»): ahí todavía no se había pedido la carta.
  useEffect(() => { if (!store.menu.value) void store.load() }, [store, token])
  // hz:16b4e757:D4: ¿quedó un pedido sin respuesta (recargó, el celular cerró la pestaña)? Se averigua cómo terminó.
  useEffect(() => { void comprobar(store); return averiguarAlVolver(store) }, [store])
  useEffect(() => alCambiarElUltimoEnOtra(store.ambito, () => { checkoutOf(store).referencia.value++ }), [store])
  // ¿Queda un pedido en curso de este comensal? Aquí y no en la carta: con el plan vencido, la tienda apagada o `/info`
  // caído también tiene que poder volver a su pedido. Final o 404 ⇒ se olvida (y el 404 se avisa). Se vuelve a mirar al
  // salir del seguimiento: el pedido que se acaba de hacer también es «el pedido en curso».
  // Un pedido guardado (pagar al llegar) en GUARDADO también es «el pedido en curso»; vencido o cancelado, final.
  // Plan 2 r3: la sesión de la tienda decide si se ve un guardado; una respuesta tardía que deja la referencia hace releerla.
  const { clientaDeLaPagina, referencia } = checkoutOf(store)
  const clienta = clientaDeLaPagina.value
  const releer = referencia.value
  const [active, setActive] = useState<{ token: string; tracking: Tracking } | { token: string; guardado: GuardadoVista; cliente?: string; salio?: string | null } | null>(null)
  useEffect(() => {
    const last = loadLastOrder(store.ambito)
    if (!last) return void setActive(null)
    if (last.trackingToken === token) return
    if (last.cancelado) setActive(null) // lo que se veía era de antes de cancelar
    let off = false
    let timer: ReturnType<typeof setInterval> | null = null
    const stop = () => { if (timer) clearInterval(timer); timer = null }
    // Mientras el pedido siga vivo (o en su ventana tardía) se relee cada 30 s y al volver a la pestaña: un abono o un pago que
    // llega con la clienta en el menú cambia el aviso. Al ser final, se olvida y se deja de leer.
    let seen: Tracking | null = null // la última respuesta buena, para vigilar el tope aunque las lecturas fallen
    let seq = 0 // lecturas que se traslapan (intervalo y pestaña): sólo aplica la última que salió
    const forget = () => { stop(); clearLastOrder(store.ambito); setActive(null) }
    const read = () => {
      if (seen && isFinalStatus(seen.status) && !lateWindowOpen(seen)) return forget()
      const mine = ++seq
      return getTracking(store.slug, last.trackingToken).then(
      r => {
        if (off || mine !== seq) return
        if ('guardado' in r) {
          seen = null
          if (r.guardado.status === 'GUARDADO' && last.cancelado) return // una lectura de antes de cancelar
          if (r.guardado.status === 'GUARDADO') setActive({ token: last.trackingToken, guardado: r.guardado, cliente: last.cliente, salio: last.salio })
          else forget()
          return
        }
        avisarSiCambio(store.host, store.slug, last.trackingToken, seen, r) // W4: «Mi cuenta» se vuelve a leer
        seen = r
        // Pagó y volvió directo aquí, sin pasar por su seguimiento: otra compra igual ya es otra. Con el banco confirmando el que se prepara al
        // llegar, todavía no (la misma regla que TrackingScreen): se abriría otra página de pago.
        if (r.status !== 'AWAITING_PAYMENT' && r.alLlegar?.pagado !== false) soltarCompraConTarjeta(store.slug, last.trackingToken)
        if (isFinalStatus(r.status) && !lateWindowOpen(r)) forget()
        else if (last.cancelado && r.status === 'PENDING_ACCEPTANCE' && !r.paid) return // una lectura de antes de cancelar
        else setActive({ token: last.trackingToken, tracking: r })
      },
      e => {
        if (off || mine !== seq || !(e instanceof ApiError) || e.status !== 404) return
        stop()
        clearLastOrder(store.ambito)
        setActive(null)
        store.notice.value = t('tracking.notFound')
      },
    ) }
    const again = () => { if (!off && timer && document.visibilityState === 'visible') void read() }
    timer = setInterval(again, 30_000)
    document.addEventListener('visibilitychange', again)
    void read()
    return () => { off = true; stop(); document.removeEventListener('visibilitychange', again) }
  }, [store, token, clienta, releer])
  // Un folio de «Nadie» dice cuál es y hasta qué hora; los demás pedidos, lo de siempre.
  const reminder = (a: NonNullable<typeof active>): { title?: string; text: string } => {
    if ('guardado' in a) return { text: t('guardado.reminder', { folio: a.guardado.folio }) }
    const r = a.tracking
    if (r.requiresAcceptance !== false) return { text: t('tracking.inProgress') }
    // D661: la tarjeta de «Nadie» nunca se paga en caja: cobrada (y sin devolución), «está pagado»; apartada, lo de siempre.
    if (r.paymentMode === 'CARD_ONLINE') return { text: r.paid && !r.refund ? t('tracking.folio.reminderPaid', { folio: r.orderNumber }) : t('tracking.inProgress') }
    if (partialOf(r)) return { title: t('tracking.folio.reminderTitle', { folio: r.orderNumber }), text: partialLine(r, t, store.locale) }
    if (isLapsedFolio(r) && !r.paid) return { title: t('tracking.folio.reminderTitle', { folio: r.orderNumber }), text: t('tracking.folio.reminderExpired') }
    if (r.paid || r.status !== 'PENDING_ACCEPTANCE') return { text: t('tracking.folio.reminderPaid', { folio: r.orderNumber }) }
    const tz = r.venueTimezone ?? store.info.value?.venue.timezone ?? 'America/Mexico_City'
    return { title: t('tracking.folio.reminderTitle', { folio: r.orderNumber }), text: t('tracking.folio.reminderText', { time: formatTime(r.acceptDeadlineAt, tz, store.locale) }) }
  }
  const info = store.info.value
  const name = info?.venue.name || null
  // La página hospedada pone el nombre real en su título (no el que adivina del slug).
  useEffect(() => { if (name && store.host) emitStoreLoaded(store.host, { slug: store.slug, name }) }, [store, name])
  // El color de la marca (o del atributo) sólo se usa si da 4.5:1 con el texto blanco del botón; si no, negro.
  const accent = accentFor(info?.brand.primaryColor || accentColor)
  const logo = logoOf(info)
  const cover = info?.brand.heroImageUrl || null
  // Una imagen que no carga se quita, sin dejar un hueco gris: la portada cae a la cabecera sin foto (el logo, a las iniciales: lo
  // resuelve `VenueMark`). Se guarda la LIGA que falló, así una liga nueva (otro /info) se intenta de nuevo.
  const [badCover, setBadCover] = useState<string | null>(null)
  const showCover = !!cover && badCover !== cover
  // «Abierto hasta las 22:00» (el cierre de la franja de ahora); sin horario, o fuera de toda franja, «Abierto» a secas. Con la
  // tienda no abierta no hay chips: el aviso de abajo (pausa, cerrado…) ocupa su lugar.
  const chips = () => {
    // «Nadie» sin aparato que cobre folios: sólo el chip que lo dice (el aviso de abajo explica qué hacer).
    if (esAlLlegar(info)) return <div class="avq-o-chips"><span class="avq-o-chip">{t(tarjetaAlLlegar(info) ? 'store.cardOrCounterChip' : 'store.alLlegar.chip')}</span></div>
    if (info?.status === 'OFFLINE' && info.requiresAcceptance === false)
      return <div class="avq-o-chips"><span class="avq-o-chip">{t('store.noDeviceChip')}</span></div>
    if (info?.status !== 'OPEN') return null
    const until = closesAt(info.hours, new Date(), info.venue.timezone ?? 'America/Mexico_City')
    const { payAtPickup, cardOnline } = info.paymentModes ?? {}
    // D661: «Nadie» con tarjeta en línea: se paga en línea (con su cuenta) o en caja.
    const payChip = info.requiresAcceptance === false ? (cardOnline || tarjetaAlLlegar(info) ? 'store.cardOrCounterChip' : 'store.payAtCounterChip')
      : cardOnline ? (payAtPickup ? 'store.cardOrPickupChip' : 'store.cardChip') : payAtPickup ? 'store.payAtPickupChip' : null
    return (
      <div class="avq-o-chips">
        <span class="avq-o-chip avq-o-chip--ok">
          <span class="avq-o-dot" aria-hidden="true" />
          {until ? t('store.openUntil', { time: until }) : t('store.open')}
        </span>
        {info.estimatedPrepMinutes > 0 && <span class="avq-o-chip">{t('store.readyIn', { n: info.estimatedPrepMinutes })}</span>}
        {payChip && <span class="avq-o-chip">{t(payChip)}</span>}
      </div>
    )
  }
  const address = info?.contact?.address || null
  const notice = store.notice.value
  const screen = store.screen.value
  const root = useRef<HTMLDivElement>(null)
  const { busy, pending, recotiza } = checkoutOf(store)
  const enCamino = !store.salida && screen !== 'tracking' && ((busy.value && !recotiza.value) || (pending.value && EN_LA_TIENDA.has(screen)))
  const from = useRef(screen)
  // Pulido W6: en «entrar» y «Mi cuenta» hay UN solo «atrás», el de la tienda. Lo de adentro le presta su paso anterior (`pasoAtras`); sin
  // él, sale a la pantalla de donde vino (entrar: carrito, datos…) o al menú («Mi cuenta»).
  const [pasoAtras, setPasoAtras] = useState<(() => void) | null>(null)
  const prestarAtras = (f: (() => void) | null) => setPasoAtras(() => f)
  const vinoDe = useRef<Screen>('cart')
  // D661: entró para pagar con tarjeta («Pagar ahora» en «Nadie» sin sesión): al entrar regresa a «Tus datos», no al carrito. Se decide
  // al llegar a «entrar» (y se apaga): si se sale con la flecha, la siguiente entrada (sus premios) regresa al carrito como siempre.
  const paraPagar = useRef(false)
  useLayoutEffect(() => {
    const prev = from.current
    from.current = screen
    if (screen === 'entrar' && prev !== 'entrar') {
      vinoDe.current = prev
      const c = checkoutOf(store)
      paraPagar.current = c.paraPagar
      c.paraPagar = false
    }
    const el = root.current
    if (!el || prev === screen || !ARRIVALS.has(screen)) return
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
    // El titular (`tabindex -1`, sin contorno) y, si nadie tiene el foco, ahí va. Un hijo que ya lo tomó (la primera caja del código) o
    // una persona que ya está en otro elemento, del sitio o de la tienda, se quedan como están.
    const arrive = () => {
      const title = el.querySelector<HTMLElement>('.avq-o-title')
      if (!title) return false
      if (focusLost(el)) title.focus({ preventScroll: true })
      return true
    }
    if (arrive()) return
    // El seguimiento trae sus datos al llegar: su titular aparece después. Se espera a que salga (y se deja de esperar al cambiar de pantalla).
    const watch = new MutationObserver(() => { if (arrive()) watch.disconnect() })
    watch.observe(el, { childList: true, subtree: true })
    return () => watch.disconnect()
  }, [screen])
  // Un doble toque: el primero cambia la vista (la fila abre la ficha, «Agregar» la cierra, «Continuar» lleva a los datos…) y el segundo
  // caería en lo que apareció debajo (una opción con sobreprecio, «Ver pedido»…). Se anota cuándo cambió la pantalla o la ficha (al montar
  // la tienda no cambió nada) y la raíz, en la fase de captura, descarta los clics de los 400 ms siguientes, a la hora del TOQUE (`tapTime`):
  // ni el botón ni el navegador (una casilla, un enlace) los ven. El primer toque siempre pasa, porque llega antes del cambio que provoca;
  // un toque o una tecla de verdad, más lentos que eso, también.
  // hz:a5bfc2b4:D1: para una salida, primero su cuenta con su WhatsApp probado. La puerta tapa la pantalla sin cambiarla: al entrar sigue donde
  // iba, con su carrito (de «Tus datos», al carrito: lo cotizado se fue con la sesión). El código y el seguimiento no: el primero también la
  // mete a su cuenta, el segundo no la pide.
  const puerta = screen === 'menu' || screen === 'product' || screen === 'cart' || screen === 'details' ? store.salida?.puerta.value ?? null : null
  // Una puerta que aparece o se va cambia la pantalla que tenía el foco: la tienda sube a su inicio y el foco va al título de la que sigue (en
  // la carta, el nombre del negocio). «Cargando…» se anuncia solo y no lo toma. La primera vista al cargar la página no mueve nada, sea cual sea.
  const primeraVista = useRef(true)
  useLayoutEffect(() => {
    const el = root.current
    if (!el || !store.salida || puerta === 'CARGANDO') return
    if (primeraVista.current) return void (primeraVista.current = false)
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
    const titulo = el.querySelector<HTMLElement>(puerta ? '.avq-o-entrar h2' : '.avq-o-title, .avq-o-hero__name')
    if (!titulo || !focusLost(el)) return
    titulo.tabIndex = -1
    titulo.style.outline = 'none'
    titulo.focus({ preventScroll: true })
  }, [puerta])
  // `EnCamino` aparece o se va sin cambiar de pantalla: igual que con la puerta. La primera vista al cargar la página no mueve nada.
  const estaba = useRef(enCamino)
  useLayoutEffect(() => {
    const el = root.current
    if (!el || estaba.current === enCamino) return
    estaba.current = enCamino
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
    if (focusLost(el)) el.querySelector<HTMLElement>('.avq-o-title')?.focus({ preventScroll: true })
  }, [enCamino])
  const pid = store.productId.value
  const changedAt = useRef(-Infinity)
  const mounted = useRef(false)
  useLayoutEffect(() => {
    if (mounted.current) changedAt.current = performance.now()
    mounted.current = true
  }, [screen, pid, pasoAtras, puerta, enCamino]) // pulido W6: un paso atrás dentro de la pantalla también cambia la vista (un doble toque no salta dos)
  // Una pregunta que aparece («El precio cambió», «El paquete de tu pedido cambió») también: el segundo toque de «Pedir» o de «Reintentar»
  // caería en «Confirmar» (o en «Pedir», otra vez activo) y la contestaría sin leerla. Cada pregunta es un objeto nuevo; al irse, nada. Lo
  // mismo con «Tu salida cambió…» (hz:a5bfc2b4:D1), y otra vez si la hora vuelve a cambiar.
  const feedback = checkoutOf(store).feedback.value
  const pregunta = pideRevisar(feedback) ? feedback : null
  useLayoutEffect(() => { if (pregunta) changedAt.current = performance.now() }, [pregunta])
  const hora = horaNueva(store)
  useLayoutEffect(() => { if (hora) changedAt.current = performance.now() }, [hora])
  const dropEarly = (e: Event) => {
    if (tapTime(e) - changedAt.current >= TAP_GUARD_MS) return
    e.preventDefault()
    e.stopPropagation()
  }
  const hasBrand = !!(name || logo)
  const hero = hasBrand && !puerta && (screen === 'menu' || screen === 'product') && !pid
  const compact = hasBrand && (puerta || screen === 'details' || screen === 'otp' || screen === 'entrar' || screen === 'cuenta' || screen === 'whatsapp')
  // W4: «Entrar» sin sesión de la tienda; con ella, «Mi cuenta». Los dos llevan a «Mi cuenta» (sin sesión, a entrar).
  // D16: sin sesión, «Entrar» no sale si el SERVIDOR dice que el negocio no tiene nada de cuenta (sin el campo, como antes). Con sesión,
  // «Mi cuenta» sale siempre: ahí están sus pedidos y su «Cerrar sesión» (codex-d16-r1 #1).
  const conSesion = checkoutOf(store).conSesion.value
  // Un folio guardado con dueña, y alguien tocó «Cerrar sesión» desde entonces: quien sigue sin sesión puede ser otra persona.
  const deQuienSalio = (a: { cliente?: string; salio?: string | null }) => !conSesion && !!a.cliente && a.salio !== undefined && a.salio !== salidaDe(store.slug)
  // Sin su sesión no hay a qué cuenta ligarle el número: al carrito, que lo dice y se cotiza sin ella.
  useLayoutEffect(() => { if (screen === 'whatsapp' && !conSesion) store.go('cart') }, [screen, conSesion])
  const hayCuenta = conSesion || info?.cuentaConBeneficios !== false
  const tz = info?.venue.timezone ?? 'America/Mexico_City'
  if (enCamino)
    return (
      <div ref={root} class="avq-o-root" style={{ ['--avq-accent' as any]: accent }} onClickCapture={dropEarly}>
        <style>{STORE_CSS}</style>
        {hasBrand && <header class="avq-o-head"><VenueMark small />{name && <span class="avq-o-head__name">{name}</span>}</header>}
        <EnCamino />
      </div>
    )
  return (
    <div ref={root} class="avq-o-root" style={{ ['--avq-accent' as any]: accent }} onClickCapture={dropEarly}>
      <style>{STORE_CSS}</style>
      {/* De quién es la tienda, arriba de todo; el seguimiento pinta su propia cabecera chica (TrackingScreen). */}
      {hero && (
        <header class={showCover ? 'avq-o-hero avq-o-hero--cover' : 'avq-o-hero'}>
          {showCover && <img class="avq-o-hero__img" src={cover!} alt="" onError={() => setBadCover(cover)} />}
          <div class="avq-o-hero__id">
            <VenueMark />
            {(name || address) && (
              <div class="avq-o-hero__names">
                {name && <h1 class="avq-o-hero__name">{name}</h1>}
                {address && <p class="avq-o-hero__addr">{t('store.pickupAt', { address })}</p>}
              </div>
            )}
            {hayCuenta && <button type="button" class="avq-o-ent" onClick={() => store.go('cuenta')}>{t(conSesion ? 'cuenta.mia' : 'cuenta.entrar')}</button>}
          </div>
          {chips()}
        </header>
      )}
      {compact && (
        <header class="avq-o-head">
          <VenueMark small />
          {name && <span class="avq-o-head__name">{name}</span>}
        </header>
      )}
      {notice && <Notice tone="neutral" text={notice} action={{ label: t('common.close'), onClick: () => { store.notice.value = null } }} />}
      {active && screen !== 'tracking' && screen !== 'cuenta' && (!('guardado' in active) || (guardadoVisible(active.cliente, conSesion, clienta) && !deQuienSalio(active))) && (
        <Notice tone="neutral" {...reminder(active)}
          action={{ label: t('tracking.view'), onClick: () => { store.trackingToken.value = active.token; store.go('tracking') } }} />
      )}
      {puerta && (
        <div class="avq-o-entrar">
          {pasoAtras && <button type="button" class="avq-o-back" aria-label={t('entrar.atras')} onClick={pasoAtras}><Back /></button>}
          {puerta === 'CARGANDO' ? (
            <p role="status" class="avq-o-empty">{t('common.loading')}</p>
          ) : puerta === 'FALLO' ? (
            <div class="avq-o-why">
              <h2 style={tituloDePuerta}>{t('salida.fallo')}</h2>
              <Notice role="alert" tone={store.infoError.value?.network ? 'warn' : 'error'} icon={store.infoError.value?.network ? 'cloudOff' : 'alert'}
                text={errorText(t, store.infoError.value)} action={{ label: t('common.retry'), onClick: () => store.salida!.releer() }} />
            </div>
          ) : puerta === 'AJENA' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'center' }}>
              <h2 style={tituloDePuerta}>{t('salida.noEsDeEstaCuenta')}</h2>
              <p style={{ margin: 0 }}>{t('salida.entraConLaOtra')}</p>
              {/* Cierra ésta (su carrito se queda) y pide entrar. */}
              <button type="button" class="avq-o-btn avq-o-btn--primary" onClick={() => salioEnLaTienda(store)}>{t('salida.otraCuenta')}</button>
            </div>
          ) : puerta === 'TELEFONO' ? (
            // Con su correo o con Google ya entró: el WhatsApp se liga a ESA cuenta (la dueña de la reserva) con su sesión, sin volver a entrar.
            <CambiarNumero slug={store.slug} superficie="pedidos" t={createT(store.locale)} confirmar={paginaDe(store.slug, 'pedidos')?.datos as ClienteDeSesion}
              token={() => paginaDe(store.slug, 'pedidos')?.token ?? null} onListo={r => entroEnLaTienda(store, r, screen === 'details' ? 'cart' : null)}
              onReentrar={() => { store.salida!.puerta.value = 'REENTRAR' }} on401={(_e, tkn) => soltar401(store, tkn)} alCambiarAtras={prestarAtras} />
          ) : (
            // La reserva ya es de una cuenta: crear otra aquí nunca sirve.
            <EntrarConCuenta key={puerta} slug={store.slug} negocio={name} t={createT(store.locale)} sinCuentaNueva alCambiarAtras={prestarAtras}
              onEntro={r => entroEnLaTienda(store, r, screen === 'details' ? 'cart' : null)}
              introAlInicio={t(puerta === 'REENTRAR' ? 'salida.reentrar' : 'salida.entrar')} />
          )}
          {puerta !== 'CARGANDO' && <div style={{ marginTop: '4px', textAlign: 'center' }}><VerLaTienda salida={store.salida!} /></div>}
        </div>
      )}
      {/* Datos y código pintan el estado del envío junto a su botón; las demás, arriba. */}
      {!puerta && (screen === 'menu' || screen === 'product' || screen === 'cart') && <CheckoutStatus />}
      {!puerta && (screen === 'menu' || screen === 'product') && <MenuScreen />}
      {!puerta && screen === 'cart' && <CartScreen />}
      {!puerta && screen === 'details' && <DetailsScreen />}
      {screen === 'otp' && <OtpScreen />}
      {/* W3 (e): «Entrar otra vez» dentro de la tienda; al entrar, la página toma esa sesión y vuelve al carrito (W4 lo reutiliza). */}
      {screen === 'entrar' && (
        <div class="avq-o-entrar">
          <button type="button" class="avq-o-back" aria-label={t(pasoAtras ? 'entrar.atras' : 'entrar.back')}
            onClick={() => (pasoAtras ? pasoAtras() : regresar(store, vinoDe.current))}><Back /></button>
          {/* Con un paquete en el pedido se entra para comprarlo (sin cuenta no se vende), se llegue por donde se llegue: se dice eso. */}
          <EntrarConCuenta slug={store.slug} negocio={name} t={createT(store.locale)} onEntro={r => entroEnLaTienda(store, r, paraPagar.current ? 'details' : 'cart')} alCambiarAtras={prestarAtras}
            introAlInicio={traePaquete(store.cart.value) ? t('entrar.paquete') : undefined} />
        </div>
      )}
      {/* hz:a5bfc2b4:D1: su pedido lleva algo de su cuenta, que todavía no prueba un WhatsApp (entró con su correo o con Google): se liga a ESA
          cuenta, sin volver a entrar, y regresa a «Tus datos» con lo que escribió y el precio que ya vio. */}
      {screen === 'whatsapp' && conSesion && (
        <div class="avq-o-entrar">
          <button type="button" class="avq-o-back" aria-label={t(pasoAtras ? 'entrar.atras' : 'entrar.back')}
            onClick={() => (pasoAtras ? pasoAtras() : regresar(store, 'details'))}><Back /></button>
          <CambiarNumero slug={store.slug} superficie="pedidos" t={createT(store.locale)} paraPedido confirmar={paginaDe(store.slug, 'pedidos')?.datos as ClienteDeSesion}
            token={() => paginaDe(store.slug, 'pedidos')?.token ?? null} onListo={r => { entroEnLaTienda(store, r, null); regresar(store, 'details') }}
            onReentrar={() => store.go('entrar')} on401={(_e, tkn) => soltar401(store, tkn)} alCambiarAtras={prestarAtras} />
        </div>
      )}
      {/* W4: «Mi cuenta» es la misma de reservas, con la sesión de la TIENDA; su folio de este aparato va arriba con la línea exacta. */}
      {screen === 'cuenta' && (
        <div class="avq-o-entrar">
          <button type="button" class="avq-o-back" aria-label={t(pasoAtras ? 'entrar.atras' : 'cuenta.volver')}
            onClick={() => (pasoAtras ? pasoAtras() : store.go('menu'))}><Back /></button>
          <CustomerPortal
            venueSlug={store.slug}
            timezone={tz}
            t={createT(store.locale)}
            superficie="pedidos"
            negocio={name}
            venuePhone={info?.contact?.phone}
            onBack={() => store.go('menu')}
            onManageBooking={secret => nav.assign(`https://book.avoqado.io/${encodeURIComponent(store.slug)}?manage=${encodeURIComponent(secret)}`)}
            onVerPedido={tt => { store.trackingToken.value = tt; store.go('tracking') }}
            pedidoDeHoy={active ? {
              ...('guardado' in active
                ? { folio: active.guardado.folio, estado: 'GUARDADO', pagado: false, cliente: active.cliente }
                : { folio: active.tracking.orderNumber, estado: active.tracking.status, pagado: !!active.tracking.paid }),
              // El folio y «se prepara al llegar» ya van en el renglón de «Mi cuenta»: aquí, qué hacer.
              linea: 'guardado' in active ? t(queHacerAlLlegar(active.guardado)) : reminder(active).text, trackingToken: active.token,
            } : undefined}
            alEntrar={r => entroEnLaTienda(store, r, null)}
            alSalir={() => { salioEnLaTienda(store); store.go('menu') }}
            alCambiarAtras={prestarAtras}
          />
        </div>
      )}
      {screen === 'tracking' && <TrackingScreen key={store.trackingToken.value} />}
    </div>
  )
}
