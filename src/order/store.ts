// Estado de UNA tienda (un elemento `<avoqado-order>`). Todo son señales creadas aquí dentro: dos tiendas nunca comparten
// nada (a diferencia de `src/state/booking.ts`, que es un singleton de módulo y por eso NO se reutiliza).
import { createContext } from 'preact'
import { signal, type Signal } from '@preact/signals'
import { infoParaSalida } from './alLlegar'
import { ApiError, getInfo, getMenu } from './api'
import { abrirCarrito, guardarCarrito, leerCarrito } from './attempt'
import { loadCart, saveCart, storageKey as carritoKey, type Cart } from './cart'
import { getSalida, type SalidaDisponible } from './salida'
import { loadSession } from './session'
import { abrirPagina, alCambiarLaPagina, ambitoDeSalida, sesionParaMandar, soltarLaPagina } from '../lib/sesionDeCliente'
import type { Menu, Quote, StoreInfo } from './types'

/** `entrar` (W3): «Entrar otra vez» dentro de la tienda (`EntrarConCuenta`). `cuenta` (W4): «Mi cuenta» (sin sesión, entrar). `whatsapp`: confirmar el suyo. */
export type Screen = 'menu' | 'product' | 'cart' | 'details' | 'otp' | 'tracking' | 'entrar' | 'cuenta' | 'whatsapp'
export type PaymentReturn = 'returned' | 'cancelled' | null

/**
 * hz:a5bfc2b4:D1: lo que va en lugar de la carta de una salida, el carrito o «Tus datos».
 * - `CARGANDO`: hay sesión y todavía no se sabe nada de su salida (al abrir, o recién entró). `FALLO`: esa pregunta no se pudo.
 * - `ENTRAR`: no hay sesión. `REENTRAR`: la hay, pero no probó ningún contacto (entró con contraseña).
 * - `AJENA`: la reserva no es de esta cuenta. Se dice antes de pedirle su WhatsApp: a una cuenta que no es la dueña no se le cambia el número.
 * - `TELEFONO`: la reserva es suya y todavía se puede; falta su WhatsApp (entró con su correo o con Google).
 */
export type Puerta = 'CARGANDO' | 'FALLO' | 'ENTRAR' | 'REENTRAR' | 'AJENA' | 'TELEFONO'

/** hz:a5bfc2b4:D1: la tienda abierta para la salida de una clase (`?salida=`). */
export interface SalidaDeLaTienda {
  /** El `confirmationCode` de su reserva. */
  codigo: string
  /** A qué hora sale y si todavía puede pedir, como lo dijo el SERVIDOR la última vez; `null` mientras se pregunta. */
  oferta: Signal<SalidaDisponible | null>
  puerta: Signal<Puerta | null>
  /** La oferta que vino en un rechazo al pedir: vale desde ya, y una pregunta que salió antes no la pisa. */
  poner(oferta: SalidaDisponible): void
  /** Desde cero, con «Cargando…»: lo que se sabía ya no vale (cambió la sesión, o canceló su pedido y su lugar es otro), o «Reintentar». */
  releer(): void
  /** A la tienda normal, sin `?salida=`. Lo suyo de esta salida se queda guardado. */
  verTienda(): void
  /** La barra del navegador vuelve a la liga de esta salida (crear el pedido la cambió por la de su seguimiento). */
  verSalida(): void
}

export interface OrderStore {
  slug: string
  /** Con qué se guardan el carrito y el intento: el negocio o, para una salida, `ambitoDeSalida`. */
  ambito: string
  /** `null`: la tienda normal. */
  salida: SalidaDeLaTienda | null
  locale: 'es' | 'en'
  /** El elemento `<avoqado-order>`: de ahí salen sus eventos públicos (`events.ts`). */
  host: EventTarget | null
  screen: Signal<Screen>
  info: Signal<StoreInfo | null>
  infoError: Signal<ApiError | null>
  menu: Signal<Menu | null>
  cart: Signal<Cart>
  /** hz:16b4e757:D4: el de la tienda normal es uno para todas las pestañas: lo pone como está guardado. `true`: otra lo había cambiado. */
  releerCarrito: () => boolean
  /** Sube cada vez que `releerCarrito` lo cambió. */
  cambioAfuera: Signal<number>
  quote: Signal<Quote | null>
  productId: Signal<string | null>
  trackingToken: Signal<string | null>
  /** Fase 2: de regreso de Stripe (`?pago=1` / `?pago=cancelado`). El seguimiento lo lee UNA vez y lo borra. */
  paymentReturn: PaymentReturn
  /** De dónde llegó la clienta: el QR del DASHBOARD trae `?canal=qr`; la liga copiada no. Va en cada pedido. */
  channel: 'QR' | 'LINK'
  notice: Signal<string | null>
  /** hz:dfe25992:D26: lo que tocó en el sitio del negocio (`?abrir=`): un producto o un paquete. La carta lo abre UNA vez, al llegar, y lo borra. */
  abrir: string | null
  load(): Promise<void>
  refreshInfo(): Promise<void>
  /**
   * Pedir sin caja prendida: tras un 409 `MODALIDAD_CAMBIO` lo que se ve ya no vale. `infoVieja` es verdadera desde el 409 hasta una
   * lectura COMPLETA de `/info` pedida después de él (mientras, confirmar está apagado; carrito y datos se quedan). Nada se pinta con los
   * campos del 409, y una lectura pedida antes de él se descarta al llegar.
   */
  infoVieja: Signal<boolean>
  releerTrasCambio(): Promise<void>
  go(screen: Screen): void
  /** Detiene el sondeo de `/info` y de la carta (al quitar el elemento de la página). */
  dispose(): void
}

const POLL_MS = 60_000
// Una carta cargada pero sin un solo producto (la copia de caché de antes de abrir, o una categoría que abre más tarde).
// `null` (no cargó) no cuenta: eso lo resuelve «Reintentar».
// Una carta con sólo paquetes a la venta tampoco está vacía (la tienda ya tiene qué ofrecer).
const noProducts = (m: Menu | null) => !!m && !m.categories.some(c => c.products.length > 0) && !m.paquetes?.length
const asApiError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(String((e as Error)?.message ?? e), 0, undefined, undefined, true))

export function createOrderStore(
  slug: string,
  opts: {
    locale: 'es' | 'en'; trackingToken?: string | null; host?: EventTarget; paymentReturn?: PaymentReturn; channel?: 'QR' | 'LINK'
    abrir?: string | null
    salida?: Pick<SalidaDeLaTienda, 'codigo' | 'verTienda' | 'verSalida'> | null
  },
): OrderStore {
  const ambito = opts.salida ? ambitoDeSalida(slug, opts.salida.codigo) : slug
  const trackingToken = signal<string | null>(opts.trackingToken ?? null)
  const info = signal<StoreInfo | null>(null)
  const infoError = signal<ApiError | null>(null)
  const menu = signal<Menu | null>(null)
  const cart = signal<Cart>(opts.salida ? loadCart(ambito) : abrirCarrito(slug))
  const cambioAfuera = signal(0)
  // W1 (codex-r7 H1): crear la tienda ABRE la página de ese negocio (también si abre directo en el seguimiento), nunca al primer uso.
  abrirPagina(slug, 'pedidos', () => loadSession(slug))
  const screen = signal<Screen>(trackingToken.value ? 'tracking' : opts.abrir === 'cuenta' ? 'cuenta' : 'menu')
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false
  const infoVieja = signal(false)
  // Contador de lecturas de /info: una que salió antes de `vigenteDesde` (el último 409 MODALIDAD_CAMBIO) ya no cuenta al llegar.
  let lecturas = 0
  let vigenteDesde = 0

  /** El carrito guardado, como lo conoce esta pestaña. */
  let visto = JSON.stringify(cart.peek())
  const releerCarrito = () => {
    if (opts.salida) return false
    const { texto, lineas } = leerCarrito(slug)
    if (texto === visto) return false
    visto = texto
    cart.value = lineas
    cambioAfuera.value++
    return true
  }
  const unsubscribeCart = cart.subscribe(c => {
    if (opts.salida) return saveCart(ambito, c)
    const texto = JSON.stringify(c)
    // Si otra pestaña lo cambió y ésta no se había enterado (estaba dormida), vale lo guardado: no se pisa (y se le dice).
    if (texto === visto || releerCarrito()) return
    guardarCarrito(slug, c)
    visto = texto
  })
  const salida: SalidaDeLaTienda | null = opts.salida
    ? {
        ...opts.salida,
        oferta: signal<SalidaDisponible | null>(null),
        puerta: signal<Puerta | null>('CARGANDO'),
        poner(oferta) {
          vigenteDesde = lecturas + 1
          pintarSalida(oferta)
          void store.refreshInfo() // la carta de la hora nueva
        },
        releer() {
          vigenteDesde = lecturas + 1
          this.puerta.value = 'CARGANDO'
          pintarSalida(null)
          void leerSalida(this)
        },
      }
    : null
  /** Lo último de /info (se lee una vez: sólo pone la marca, la zona y el aviso de privacidad) y la hora que dice la carta que se ve. */
  let deInfo: StoreInfo | null = null
  let cartaDe: string | null = null
  const pintarSalida = (oferta: SalidaDisponible | null) => {
    salida!.oferta.value = oferta
    info.value = deInfo && infoParaSalida(deInfo, oferta)
    if (!cartaDe || !oferta?.permitido || cartaDe === oferta.salida) return
    // La carta de otra hora no se enseña: «Cargando…» hasta que llegue la suya, sin el error de una pregunta anterior. Se olvida también de
    // qué hora era: si la hora regresa antes de que llegue la nueva, hay que volver a pedirla. La ficha abierta se cierra: si no, volvería a
    // abrirse sola con la carta nueva y sin las opciones que ya había elegido.
    menu.value = null
    cartaDe = null
    infoError.value = null
    store.productId.value = null
  }
  /**
   * La tienda para una salida, en este orden: su cuenta; de quién es la reserva, a qué hora sale y si todavía puede; su WhatsApp probado (lo
   * último que se le pide: confirmarlo le cambia el número a esa cuenta); y la carta de esa hora. Un tropiezo de la red deja lo último que
   * se supo. `otraVez`: es la segunda de la misma vuelta.
   */
  async function leerSalida({ codigo, puerta, oferta }: SalidaDeLaTienda, otraVez = false): Promise<void> {
    const n = ++lecturas
    const leer = () => loadSession(slug)
    const s = sesionParaMandar(slug, 'pedidos', leer)
    if (n < vigenteDesde) return // ya no estaba guardada: al soltarla se preguntó otra vez
    if (!s) puerta.value = 'ENTRAR'
    const suya = trackingToken.value ? null : s // viendo su pedido ya no se pregunta
    // La primera carta va a la vez que la oferta: con red lenta se espera una sola vez. Sólo se enseña si la oferta dice que puede pedir, y si
    // no se supo (otra cuenta, un tropiezo), las preguntas siguientes ya no la adelantan: el límite de lecturas es de todo el WiFi del negocio.
    const aLaVez = suya?.phone && !cartaDe && (oferta.value?.permitido ?? puerta.value === 'CARGANDO') ? getMenu(slug, { codigo, token: suya.token }) : null
    aLaVez?.catch(() => {}) // si falla se dice abajo, cuando toque enseñarla
    const [i, o] = await Promise.allSettled([deInfo ?? getInfo(slug), suya && getSalida(slug, codigo, suya.token)])
    if (disposed || n < vigenteDesde) return
    vigenteDesde = n
    if (i.status === 'fulfilled') deInfo = i.value
    pintarSalida(o.status === 'fulfilled' && o.value ? o.value : oferta.value)
    let error: unknown = o.status === 'rejected' ? o.reason : i.status === 'rejected' ? i.reason : null
    const hoy = oferta.value
    if (suya && o.status === 'fulfilled') puerta.value = hoy?.permitido && !suya.phone ? 'TELEFONO' : null
    // Sin nada que vender también se vuelve a pedir, como en la tienda normal.
    if (!error && suya?.phone && hoy?.permitido && (cartaDe !== hoy.salida || noProducts(menu.value))) {
      try {
        const carta = await (aLaVez ?? getMenu(slug, { codigo, token: suya.token }))
        if (disposed || n < vigenteDesde) return
        const deCual = carta.salida ?? hoy.salida
        // La clase se movió entre la oferta y la carta: se piden otra vez las dos, una sola vez. Si tampoco coinciden, es una carta que no
        // cargó («Reintentar», y la siguiente vuelta la vuelve a pedir).
        if (deCual !== hoy.salida) {
          if (!otraVez) return leerSalida(salida!, true)
          throw new ApiError('', 0)
        }
        menu.value = carta
        cartaDe = deCual
      } catch (e) {
        if (disposed || n < vigenteDesde) return
        error = e
      }
    }
    let e = error ? asApiError(error) : null
    // Una reserva ajena y una que no existe dicen lo mismo; una liga mal copiada es un 400.
    const cual = !suya ? null : e?.code === 'SALIDA_NO_ENCONTRADA' || e?.status === 400 ? 'AJENA'
      : e?.code === 'CUSTOMER_AUTH_REQUIRED' && !suya.phone ? 'REENTRAR' : null
    if (cual) {
      puerta.value = cual
      e = null
    }
    if (suya && e?.status === 401) return soltarLaPagina(slug, 'pedidos', suya.token, leer) // y se pide entrar
    // Sólo la primera pregunta tapa la pantalla: si falla una de las siguientes, se queda lo que ya se veía.
    if (e && puerta.value === 'CARGANDO') puerta.value = 'FALLO'
    infoError.value = e
    if (!e) infoVieja.value = false
    schedule()
  }
  // Entró, salió o entró otra: lo de la sesión anterior ya no vale (ni lo que venga en camino).
  const dejarDeOir = salida && alCambiarLaPagina((s, afecta, misma) => {
    if (s === slug && !misma && afecta.includes('pedidos')) salida.releer()
  })
  // ¿Hay que preguntar otra vez? Con el seguimiento no (sondea lo suyo). Abierta tampoco, salvo con la carta sin productos. Si para su salida
  // ya no se puede, sí, aunque falte la ficha del negocio: la franja no lleva «Reintentar», y un lugar se puede liberar.
  // ponytail: una tienda abierta de verdad sin productos sondea /info + /menu cada 60 s mientras se vea la pestaña (la caché del servidor es de 60 s).
  const waiting = () => !disposed && !trackingToken.value
    && (info.value ? info.value.status !== 'OPEN' || noProducts(menu.value) : salida ? salida.oferta.value?.permitido === false : noCargo())
  // hz:24d26862:D3: sin red o con el SERVIDOR caído al abrir, la carta regresa sola; un 4xx (no existe, sin el plan) no cambia por insistir.
  const noCargo = () => !!infoError.value && (infoError.value.network || infoError.value.status >= 500)
  const otraVez = () => (info.value || salida ? store.refreshInfo() : store.load())
  // Volver a la pestaña con la tienda no abierta (o sin carta) pregunta en el acto: el comensal no espera hasta un minuto más.
  const onVisible = () => { if (document.visibilityState === 'visible' && waiting()) void otraVez() }
  document.addEventListener('visibilitychange', onVisible)
  // El carrito, al día: cuando otra pestaña lo cambia, al volver a ésta y si el navegador la regresa como estaba («atrás» desde el banco).
  const alCambiarElCarrito = (e: Event) => {
    if (e.type !== 'storage' || [carritoKey(slug), null].includes((e as StorageEvent).key)) releerCarrito()
  }
  document.addEventListener('visibilitychange', alCambiarElCarrito)
  window.addEventListener('storage', alCambiarElCarrito)
  window.addEventListener('pageshow', alCambiarElCarrito)

  // UN solo temporizador (el de /info también pide la carta cuando le toca): cada 60 s, pero sólo si la pestaña se ve (una oculta no gasta red).
  function schedule() {
    if (timer) clearTimeout(timer)
    timer = null
    // Con trackingToken no se sondea: el seguimiento (tarea 10) sondea su propio estado.
    if (!waiting()) return
    timer = setTimeout(() => {
      timer = null
      if (document.visibilityState === 'visible') void otraVez()
      else schedule()
    }, POLL_MS)
  }

  const store: OrderStore = {
    slug,
    ambito,
    salida,
    locale: opts.locale,
    host: opts.host ?? null,
    screen,
    info,
    infoError,
    menu,
    cart,
    releerCarrito,
    cambioAfuera,
    quote: signal<Quote | null>(null),
    productId: signal<string | null>(null),
    trackingToken,
    paymentReturn: opts.paymentReturn ?? null,
    channel: opts.channel ?? 'LINK',
    notice: signal<string | null>(null),
    abrir: opts.abrir ?? null,
    go: s => {
      screen.value = s
    },
    infoVieja,
    async releerTrasCambio() {
      infoVieja.value = true
      infoError.value = null // el error de un sondeo anterior no es el de esta relectura
      vigenteDesde = lecturas + 1
      await store.refreshInfo()
    },
    async refreshInfo() {
      if (salida) return leerSalida(salida)
      const n = ++lecturas
      try {
        const wasOpen = info.value?.status === 'OPEN'
        const leida = await getInfo(slug)
        if (n < vigenteDesde) return // pedida antes del cambio: ni su respuesta ni su error
        info.value = leida
        infoError.value = null
        infoVieja.value = false
        // Acaba de abrir: la carta que se cargó cerrada pudo venir vacía (categorías con horario que aún no empezaba).
        // Si no se puede recargar, sin carta y con el error: la pantalla ofrece «Reintentar» (nunca una carta vacía muda).
        // Abierta y con la carta aún sin productos (la copia de caché de antes de abrir) se vuelve a pedir en cada vuelta;
        // si ese sondeo falla se conserva la carta vacía con el aviso, para que el siguiente intento ocurra.
        if (info.value.status === 'OPEN' && !trackingToken.value && (!wasOpen || noProducts(menu.value))) {
          try {
            menu.value = await getMenu(slug)
          } catch (e) {
            if (!wasOpen) menu.value = null
            infoError.value = asApiError(e)
          }
        }
      } catch (e) {
        if (n < vigenteDesde) return
        infoError.value = asApiError(e)
      }
      schedule()
    },
    async load() {
      if (trackingToken.value) {
        // Seguimiento: sin menú, y si `/info` falla (plan vencido) el pedido se pinta igual.
        await store.refreshInfo()
        return
      }
      if (salida) {
        infoError.value = null // «Reintentar» la carta: «Cargando…» en lugar del error
        return leerSalida(salida)
      }
      const [i, m] = await Promise.allSettled([getInfo(slug), getMenu(slug)])
      if (i.status === 'fulfilled') {
        info.value = i.value
        infoError.value = null
      } else infoError.value = asApiError(i.reason)
      if (m.status === 'fulfilled') menu.value = m.value
      else if (i.status === 'fulfilled') infoError.value = asApiError(m.reason)
      schedule()
    },
    dispose() {
      disposed = true
      unsubscribeCart()
      dejarDeOir?.()
      document.removeEventListener('visibilitychange', onVisible)
      document.removeEventListener('visibilitychange', alCambiarElCarrito)
      window.removeEventListener('storage', alCambiarElCarrito)
      window.removeEventListener('pageshow', alCambiarElCarrito)
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
  // Lo que ya eligió en una ficha vive en ella: si una puerta la tapa, no vuelve a abrirse sola y sin eso.
  salida?.puerta.subscribe(p => { if (p) store.productId.value = null })
  return store
}

export const OrderStoreContext = createContext<OrderStore | null>(null)
