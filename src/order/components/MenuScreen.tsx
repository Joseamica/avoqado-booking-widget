import { h } from 'preact'
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { esAlLlegar, puedePedir, tarjetaAlLlegar } from '../alLlegar'
import { OrderStoreContext, type OrderStore } from '../store'
import { addPack, esPack, MAX_LINES } from '../cart'
import { checkoutOf } from '../checkout'
import { abrirEnSuPagina } from '../events'
import { ordenarPaquetes, precioPorSesion } from '../../lib/paquetes'
import { listaDeNombres } from '../../lib/palabras'
import { createOrderT } from '../i18n'
import { formatMXN, toCents } from '../money'
import { formatTime } from '../hours'
import type { CreditPackPublic } from '../../types'
import type { Menu, StoreInfo } from '../types'
import { ClosingSoonNotice, Notice, StoreStatusBanner, VerLaTienda } from './StoreStatusBanner'
import { ProductSheet } from './ProductSheet'
import { CartBar } from './CartBar'
import { TABS_H } from './theme'
import { Plus } from './icons'

/** Sin acentos ni mayúsculas, para buscar «flauta» y encontrar «FLÁUTA». */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Un prefijo por carta montada: los ids de sus secciones no se repiten aunque haya dos tiendas en la misma página. */
let lists = 0

/** Quien pidió «reducir movimiento» no recibe un desplazamiento suave. */
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const Magnifier = () => (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
)

const tienePaquete = (store: OrderStore, id: string) => store.cart.value.some(l => esPack(l) && l.creditPackId === id)

function agregarPaquete(store: OrderStore, p: CreditPackPublic) {
  // El mismo tope y el mismo texto que la ficha del producto (un paquete ya agregado no cuenta: no suma otro renglón).
  if (!tienePaquete(store, p.id) && store.cart.value.length >= MAX_LINES) { store.notice.value = createOrderT(store.locale)('sheet.maxLines'); return }
  store.cart.value = addPack(store.cart.value, { creditPackId: p.id, name: p.name, unitPrice: p.price })
  if (!checkoutOf(store).conSesion.value) store.go('entrar')
}

/**
 * Buscador, pestañas de categorías (pegajosas; llevan a su sección en lugar de filtrar), secciones con sus filas y la nota del final.
 * Vive aparte de `MenuScreen` para que sus ganchos se monten y se apaguen justo cuando la lista se pinta; la búsqueda se queda en
 * `MenuScreen` y así sobrevive a abrir y cerrar la ficha de un producto.
 */
function MenuList({ menu, open, query, onQuery }: { menu: Menu; open: boolean; query: string; onQuery: (q: string) => void }) {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const [uid] = useState(() => `avq-o-m${++lists}`)
  const [activeId, setActiveId] = useState<string | null>(null)
  // Ligas de fotos que no cargaron: la fila se pinta como si no tuviera foto (sin hueco gris). Por LIGA, así una nueva se intenta.
  const [broken, setBroken] = useState<Record<string, boolean>>({})
  const root = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLElement>(null)
  const lockedUntil = useRef(0)

  const q = fold(query.trim())
  const cats = menu.categories
    .map(c => ({ ...c, products: c.products.filter(p => !q || fold(p.name).includes(q)) }))
    .filter(c => c.products.length > 0)
  // «Paquetes» (paquete en el folio): al final, con su pestaña, en el orden de siempre (por sesiones) y filtrados por la misma búsqueda.
  const packs = ordenarPaquetes(menu.paquetes ?? []).filter(p => !q || fold(p.name).includes(q))
  // Un pedido con paquete no se guarda para después: con la tienda sólo en «Al llegar», el paquete no se agrega (y la fila dice por qué).
  const alLlegar = esAlLlegar(store.info.value)
  const packOpen = open && !alLlegar
  const ids = [...cats.map((_, i) => `${uid}-${i}`), ...(packs.length ? [`${uid}-packs`] : [])]
  const active = activeId && ids.includes(activeId) ? activeId : ids[0]

  // La sección activa es la última que toca la franja de lectura (de debajo de las pestañas al 40 % de la ventana): se vuelve la
  // siguiente cuando su título sube a esa franja. Sin IntersectionObserver (jsdom, navegadores muy viejos) se queda la primera.
  useEffect(() => {
    const el = root.current
    if (!el || q || typeof IntersectionObserver === 'undefined') return
    const sections = Array.from(el.querySelectorAll<HTMLElement>('.avq-o-section'))
    const inBand = new Set<Element>()
    const io = new IntersectionObserver(
      entries => {
        for (const e of entries) {
          if (e.isIntersecting) inBand.add(e.target)
          else inBand.delete(e.target)
        }
        const current = sections.filter(s => inBand.has(s)).pop()
        // Mientras dura el desplazamiento de una pestaña tocada, el observador no la desactiva a medio camino.
        if (current && Date.now() >= lockedUntil.current) setActiveId(current.id)
      },
      { rootMargin: `-${TABS_H}px 0px -60% 0px` },
    )
    sections.forEach(s => io.observe(s))
    return () => io.disconnect()
  }, [menu, !!q])

  // Si la pestaña activa queda fuera de la tira, se desplaza SÓLO la tira (nunca la página) para mostrarla.
  useEffect(() => {
    const bar = strip.current
    const tab = bar?.querySelector<HTMLElement>('[aria-current]')
    if (bar && tab && (tab.offsetLeft < bar.scrollLeft || tab.offsetLeft + tab.offsetWidth > bar.scrollLeft + bar.clientWidth)) bar.scrollLeft = tab.offsetLeft - 16
  }, [active])

  // La pestaña es un enlace `#id`, pero dentro de una sombra el navegador no navega a un id: se desplaza a mano, sin tocar la dirección.
  const go = (e: Event, id: string) => {
    e.preventDefault()
    lockedUntil.current = Date.now() + 1000
    setActiveId(id)
    root.current?.querySelector<HTMLElement>(`#${id}`)?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' })
  }

  return (
    <div ref={root}>
      <label class="avq-o-search">
        <Magnifier />
        <input type="search" role="searchbox" aria-label={t('menu.search')} placeholder={t('menu.search')} value={query}
          onInput={(e: any) => onQuery(e.currentTarget.value)} />
      </label>
      {/* Con una búsqueda las pestañas sobran: sólo quedan las coincidencias. */}
      {!q && (
        <nav ref={strip} class="avq-o-tabs" aria-label={t('menu.categories')}>
          {ids.map((id, i) => (
            <a key={id} class="avq-o-tab" href={`#${id}`} aria-current={id === active ? 'true' : undefined} onClick={e => go(e, id)}>
              <span class="avq-o-tab__label">{cats[i]?.name ?? t('menu.packs')}</span>
            </a>
          ))}
        </nav>
      )}
      {ids.length === 0 && <p role="status" class="avq-o-empty">{t('menu.noResults')}</p>}
      {cats.map((c, i) => (
        <section key={c.id} id={ids[i]} class="avq-o-section">
          <h2 class="avq-o-section-title">{c.name}</h2>
          {c.products.map((p, j) => {
            const infoId = `${ids[i]}-${j}`
            const photo = p.imageUrl && !broken[p.imageUrl] ? p.imageUrl : null
            // El «+» invita a agregar: con la tienda no abierta o el producto agotado no hay nada que agregar.
            const plus = open && !p.soldOut
            return (
              // Toda la fila es el botón que abre la ficha (también un agotado); el «+» es un adorno, no un segundo botón. Su precio,
              // descripción y «Agotado» se leen como descripción. Sólo la fila que invita a agregar (la del «+») se llama «Agregar»:
              // una agotada o con la tienda no abierta se llama como el producto.
              <button key={p.id} type="button" class={photo ? 'avq-o-row' : 'avq-o-row avq-o-row--bare'} disabled={!open} data-product-id={p.id}
                aria-label={plus ? t('menu.addAria', { name: p.name }) : p.name} aria-describedby={infoId}
                onClick={() => { if (open && !abrirEnSuPagina(store, p.id)) store.productId.value = p.id }}>
                <span class="avq-o-row__text">
                  <span class="avq-o-row__name">{p.name}</span>
                  <span class="avq-o-row__info" id={infoId}>
                    <span class="avq-o-row__price">{formatMXN(p.price, store.locale)}</span>
                    {p.description && <span class="avq-o-row__desc">{p.description}</span>}
                    {p.soldOut && <span class="avq-o-row__tag">{t('menu.soldOut')}</span>}
                  </span>
                </span>
                {photo ? (
                  <span class="avq-o-row__media">
                    <img class="avq-o-row__img" src={photo} alt="" width={112} height={112} loading="lazy"
                      onError={() => setBroken(b => ({ ...b, [photo]: true }))} />
                    {plus && <span class="avq-o-row__add" aria-hidden="true"><Plus /></span>}
                  </span>
                ) : (
                  plus && <span class="avq-o-row__add" aria-hidden="true"><Plus /></span>
                )}
              </button>
            )
          })}
        </section>
      ))}
      {packs.length > 0 && (
        <section id={`${uid}-packs`} class="avq-o-section">
          <h2 class="avq-o-section-title">{t('menu.packs')}</h2>
          {alLlegar && <Notice tone="neutral" text={t('cart.issues.PACK_NOT_FOR_LATER')} />}
          {packs.map(p => {
            const infoId = `${uid}-packs-${p.id}`
            const porSesion = precioPorSesion(p)
            const enCarrito = tienePaquete(store, p.id)
            return (
              // Como un producto sin foto: toda la fila es el botón. Agrega directo (no tiene ficha: ni opciones ni cantidad). Sin sesión,
              // el paquete queda en el carrito y se va a «Entrar»; al entrar se vuelve al carrito, que ya lo trae (`entroEnLaTienda`).
              <button key={p.id} type="button" class="avq-o-row avq-o-row--bare" disabled={!packOpen} aria-label={t('menu.addAria', { name: p.name })} aria-describedby={infoId}
                onClick={() => { if (packOpen && !abrirEnSuPagina(store, p.id)) agregarPaquete(store, p) }}>
                <span class="avq-o-row__text">
                  <span class="avq-o-row__name">{p.name}</span>
                  <span class="avq-o-row__info" id={infoId}>
                    <span class="avq-o-row__price">{formatMXN(p.price, store.locale)}</span>
                    {porSesion !== null && toCents(porSesion) !== toCents(p.price) && (
                      <span class="avq-o-row__desc">{t('menu.packPerSession', { precio: formatMXN(porSesion, store.locale) })}</span>
                    )}
                    {/* hz:cf6cbc51:D5: la lista completa, es lo que compra: sin el tope de dos renglones de `__desc`. */}
                    {p.items.map(i => i.covers && (
                      <span key={i.id} class="avq-o-line__sub">{t('menu.packGoodFor', { clases: listaDeNombres(i.covers.map(c => c.name), store.locale) })}</span>
                    ))}
                    {p.description && <span class="avq-o-row__desc">{p.description}</span>}
                    {enCarrito && <span class="avq-o-row__tag">{t('menu.packInCart')}</span>}
                  </span>
                </span>
                {packOpen && <span class="avq-o-row__add" aria-hidden="true"><Plus /></span>}
              </button>
            )
          })}
        </section>
      )}
      {ids.length > 0 && (
        <div class="avq-o-foot">
          <p>{t('menu.pricesNote')}</p>
          <p>{t('menu.poweredBy')}</p>
        </div>
      )}
    </div>
  )
}

export function MenuScreen() {
  const store = useContext(OrderStoreContext)!
  const t = createOrderT(store.locale)
  const [query, setQuery] = useState('')
  const info = store.info.value
  const err = store.infoError.value
  const menu = store.menu.value

  const pid = store.productId.value
  const stale = !!pid && !!menu && !menu.categories.some(c => c.products.some(p => p.id === pid))
  // La carta se recargó y el producto de la ficha ya no está: de vuelta a la carta.
  useEffect(() => { if (stale) store.productId.value = null }, [stale])

  // hz:dfe25992:D26: viene del sitio del negocio con algo ya tocado: se hace lo mismo que ese toque, en cuanto hay carta. Lo que ya no está, o
  // con la tienda no abierta, se queda en la carta, que lo dice.
  useLayoutEffect(() => {
    if (!store.abrir || !menu || !info) return
    const id = store.abrir
    store.abrir = null
    if (!puedePedir(info)) return
    if (menu.categories.some(c => c.products.some(p => p.id === id))) store.productId.value = id
    const paquete = esAlLlegar(info) ? undefined : menu.paquetes?.find(p => p.id === id)
    if (paquete) agregarPaquete(store, paquete)
  }, [menu, info])

  // Al cerrar la ficha (X, Escape, «Agregar» o porque el producto ya no está), y SÓLO si el foco estaba dentro de ella, el foco
  // vuelve a la fila de ESE producto (si ya no existe, al buscador; sin buscador, nada) sin mover la página; sólo si no está a la
  // vista se centra (spec §12.2 y §12.3). «A la vista» acaba en el borde de arriba de la barra del carrito, que vuelve al cerrar y
  // tapa lo que queda debajo (como el pie del carrito en CartScreen). Si la cerró el sistema con la persona en otra parte de la
  // página, no se mueve nada. Antes de pintar: sin salto.
  const menuEl = useRef<HTMLDivElement>(null)
  const shown = useRef<string | null>(null)
  const sheetHadFocus = useRef(false)
  useLayoutEffect(() => {
    const closed = shown.current
    shown.current = pid
    if (pid || !closed || !sheetHadFocus.current) return
    sheetHadFocus.current = false
    const rows = Array.from(menuEl.current?.querySelectorAll<HTMLButtonElement>('[data-product-id]') ?? [])
    const target = rows.find(b => b.dataset.productId === closed && !b.disabled) ?? menuEl.current?.querySelector<HTMLElement>('.avq-o-search > input')
    if (!target) return
    target.focus({ preventScroll: true })
    const r = target.getBoundingClientRect()
    const bar = menuEl.current?.querySelector('.avq-o-bar')
    if (r.top < 0 || r.bottom > Math.min(innerHeight, bar?.getBoundingClientRect().top ?? innerHeight)) target.scrollIntoView({ block: 'center' })
  }, [pid])

  const retry = () => (
    <button type="button" class="avq-o-btn avq-o-btn--neutral" style={{ margin: '0 16px' }} onClick={() => void store.load()}>{t('common.retry')}</button>
  )
  // Sin red es un estado normal («Sin conexión»), no una falla: tarjeta ámbar con la nube tachada; cualquier otro fallo, roja.
  const problem = (text: string) => <Notice tone={err?.network ? 'warn' : 'error'} icon={err?.network ? 'cloudOff' : 'alert'} text={text} />

  // hz:a5bfc2b4:D1: si para su salida ya no se puede, la franja (y «Ver mi pedido») sale siempre: ningún error de la tienda la tapa.
  const cerrada = store.salida?.oferta.value?.permitido === false
  if (cerrada && !(info && menu)) return <StoreStatusBanner />
  if (!cerrada && err?.status === 403 && err.code === 'PLAN_REQUIRED') return <Notice tone="neutral" icon="lock" text={t('store.disabled')} />
  if (!cerrada && err?.status === 404 && err.code === 'VENUE_NOT_FOUND') return <Notice tone="error" icon="alert" text={t('store.notFound')} />
  // Con la carta ya cargada, un refresco fallido no la reemplaza: sólo un aviso chico.
  if (err && (!menu || !info))
    return (
      <div>
        {problem(err.network ? t('common.offline') : err.message || t('store.loadFailed'))}
        {retry()}
        {/* hz:a5bfc2b4:D1: si preguntar por su salida no se compone, la tienda normal no depende de eso. */}
        {store.salida && <VerLaTienda salida={store.salida} />}
      </div>
    )
  if (info?.status === 'DISABLED') return <Notice tone="neutral" icon="lock" text={t('store.disabled')} />
  // Para una salida (hz:a5bfc2b4:D1) la franja sale en cuanto se sabe; la carta viene en camino.
  if (!info || !menu)
    return (
      <div>
        {store.salida && info && <StoreStatusBanner />}
        <p role="status" class="avq-o-empty">{t('common.loading')}</p>
      </div>
    )

  const product = pid ? menu.categories.flatMap(c => c.products).find(p => p.id === pid) : undefined

  return (
    // Con la ficha abierta la carta no deja el relleno de la barra: el pie pegajoso de la ficha descansa en el borde real de la tienda.
    <div ref={menuEl} class={product ? 'avq-o-menu avq-o-menu--sheet' : 'avq-o-menu'}>
      {err && problem(err.network ? t('store.reconnecting') : err.message || t('store.reconnecting'))}
      <StoreStatusBanner />
      {/* «Nadie»: antes de pedir la clienta ya sabe las dos reglas: se paga en caja y tiene 30 min (FOLIO_TIMEOUT_MINUTES del servidor).
          D661 (ronda 1 M6): con la tarjeta en línea, también se puede pagar al pedir; W8: y el texto dice cuándo se cobra la tarjeta
          (los 30 min son sólo de la caja). */}
      {info.status === 'OPEN' && info.requiresAcceptance === false && (
        <Notice tone="neutral" title={t(info.paymentModes?.cardOnline ? 'store.cardOrCounterNoticeTitle' : 'store.counterNoticeTitle')}
          text={t(info.paymentModes?.cardOnline ? 'store.cardOrCounterNoticeText' : tarjetaAlLlegar(info) ? 'store.counterNoticeTextConTarjeta' : 'store.counterNoticeText')} />
      )}
      <ClosingSoonNotice />
      {menu.truncated && <Notice tone="neutral" text={t('menu.truncated')} />}
      {menu.categories.length === 0 && !menu.paquetes?.length ? <p role="status" class="avq-o-empty">{t('menu.empty')}</p> : product ? (
        <ProductSheet key={product.id} product={product} onLeave={had => { sheetHadFocus.current = had }} />
      ) : (
        <MenuList menu={menu} open={puedePedir(info)} query={query} onQuery={setQuery} />
      )}
      <CartBar />
    </div>
  )
}
