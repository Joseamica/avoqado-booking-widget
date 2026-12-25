import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, getInfo: vi.fn(), getMenu: vi.fn(), getTracking: vi.fn() }
})
import { ApiError, getInfo, getMenu, getTracking, leerMenu } from '../api'
import { loadLastOrder, saveLastOrder } from '../session'
import { MenuScreen } from './MenuScreen'
import { OrderApp } from './OrderApp'
import { StoreStatusBanner } from './StoreStatusBanner'
import { STORE_CSS, TABS_H } from './theme'
import type { Menu, StoreInfo } from '../types'
import { infoOf, makeStore, menuOf, product, withStore } from './testKit'
import { checkoutOf, entroEnLaTienda } from '../checkout'
import { loadCart } from '../cart'

beforeEach(() => { sessionStorage.clear(); localStorage.clear() })
afterEach(cleanup)
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() })
const show = (store: ReturnType<typeof makeStore>) => render(withStore(store, <MenuScreen />))

describe('estado de la tienda', () => {
  it('hz:24d26862:D3: mientras llega la carta dice «Cargando…», no una página en blanco', () => {
    show(makeStore(null, null))
    expect(screen.getByRole('status').textContent).toBe('Cargando…')
  })
  it('DISABLED: sin carta', () => {
    show(makeStore(infoOf({ status: 'DISABLED' }), menuOf(product())))
    expect(screen.getByText('Este negocio no recibe pedidos en línea por el momento.')).toBeTruthy()
    expect(screen.queryByText('Flautas de pollo')).toBeNull()
  })
  it('CLOSED + «pedir al llegar» permitido: la carta se pinta abierta y se puede agregar', () => {
    const info = infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() } })
    show(makeStore(info, menuOf(product())))
    // Plan 2 r1 #8: CLOSED sin `abrimos` (la caja aún cobra) no dice «nadie en caja»; sólo el texto de «al llegar».
    expect(screen.queryByText('Ahorita no hay nadie en caja')).toBeNull()
    expect(screen.getByText(/^Puedes pedir ahora y pagar al llegar\./)).toBeTruthy()
    expect((screen.getByText('Flautas de pollo').closest('button') as HTMLButtonElement).disabled).toBe(false)
  })
  it('403 PLAN_REQUIRED: igual que DISABLED', () => {
    const s = makeStore(null, null)
    s.infoError.value = new ApiError('x', 403, 'PLAN_REQUIRED')
    show(s)
    expect(screen.getByText('Este negocio no recibe pedidos en línea por el momento.')).toBeTruthy()
  })
  it('CLOSED con horario de hoy, sin horario hoy y nocturno', () => {
    const day = (ranges: { open: string; close: string }[]) => ({ enabled: ranges.length > 0, ranges })
    const week = (d: ReturnType<typeof day>) => Object.fromEntries(['monday','tuesday','wednesday','thursday','friday','saturday','sunday'].map(k => [k, d])) as any
    const closed = (d: ReturnType<typeof day>) => makeStore(infoOf({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', hours: week(d) }), menuOf(product()))
    show(closed(day([{ open: '13:00', close: '17:00' }])))
    expect(screen.getByText('Cerrado ahora. Hoy: 13:00–17:00')).toBeTruthy()
    cleanup()
    show(closed(day([])))
    expect(screen.getByText('Cerrado ahora. Hoy no abre')).toBeTruthy()
    cleanup()
    show(closed(day([{ open: '22:00', close: '02:00' }])))
    expect(screen.getByText('Cerrado ahora. Hoy: 22:00–2:00 del día siguiente')).toBeTruthy()
  })
  it('PAUSED MANUAL_PAUSE / TOO_BUSY y OFFLINE', () => {
    show(makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE' }), menuOf(product())))
    expect(screen.getByText('Hoy no estamos recibiendo pedidos en línea.')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf({ status: 'PAUSED', reason: 'TOO_BUSY' }), menuOf(product())))
    expect(screen.getByText('Muchos pedidos en este momento. Intenta en unos minutos.')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf({ status: 'OFFLINE', reason: 'NO_DEVICE' }), menuOf(product())))
    expect(screen.getByText('El negocio no está conectado. Intenta en unos minutos.')).toBeTruthy()
  })
  it('W6: pausa con hora (pausedUntil) dice a qué hora vuelve, en la zona del negocio; sin hora, el texto de siempre', () => {
    const paused = (pausedUntil: string | null, locale: 'es' | 'en' = 'es') =>
      makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil }), menuOf(product()), locale)
    show(paused('2026-10-17T19:30:00Z'))
    expect(screen.getByText('En este momento no estamos recibiendo pedidos. Volvemos a recibirlos a las 13:30.')).toBeTruthy()
    cleanup()
    show(paused('2026-10-17T19:30:00Z', 'en'))
    expect(screen.getByText(/^We're not taking orders right now\. We'll be back at 1:30\sPM\.$/)).toBeTruthy()
    cleanup()
    show(paused(null))
    expect(screen.getByText('Hoy no estamos recibiendo pedidos en línea.')).toBeTruthy()
  })
  it('fase 2: PAUSED NO_PAYMENT_MODE (sin medio de pago vivo) dice su frase, sin «Volvemos a las…» aunque llegue una hora', () => {
    for (const pausedUntil of [null, '2026-10-17T19:30:00Z']) {
      render(withStore(makeStore(infoOf({ status: 'PAUSED', reason: 'NO_PAYMENT_MODE', pausedUntil }), menuOf(product())), <StoreStatusBanner />))
      expect(screen.getByText('Por ahora este negocio no está recibiendo pedidos en línea.')).toBeTruthy()
      expect(screen.queryByText(/Volvemos/)).toBeNull()
      cleanup()
    }
    render(withStore(makeStore(infoOf({ status: 'PAUSED', reason: 'NO_PAYMENT_MODE' }), menuOf(product()), 'en'), <StoreStatusBanner />))
    expect(screen.getByText('This business is not taking online orders for now.')).toBeTruthy()
  })
  it('con la tienda no abierta se ve la carta pero no se puede agregar', () => {
    const s = makeStore(infoOf({ status: 'CLOSED' }), menuOf(product()))
    show(s)
    const btn = screen.getByRole('button', { name: /Flautas de pollo/ }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(s.productId.value).toBeNull()
  })
})

describe('errores de carga', () => {
  it('404 VENUE_NOT_FOUND', () => {
    const s = makeStore(null, null); s.infoError.value = new ApiError('no', 404, 'VENUE_NOT_FOUND')
    show(s)
    expect(screen.getByText('No encontramos este negocio.')).toBeTruthy()
  })
  it('5xx: mensaje del servidor (o genérico) + Reintentar que llama a load()', async () => {
    vi.mocked(getInfo).mockResolvedValue(infoOf()); vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
    const s = makeStore(infoOf(), null); s.infoError.value = new ApiError('Servidor ocupado', 503)
    show(s)
    expect(screen.getByText('Servidor ocupado')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(getMenu).toHaveBeenCalled()
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
    cleanup()
    const g = makeStore(null, null); g.infoError.value = new ApiError('', 500)
    show(g)
    expect(screen.getByText('No pudimos cargar la tienda.')).toBeTruthy()
  })
  it('sin red', () => {
    const s = makeStore(null, null); s.infoError.value = new ApiError('Sin conexión', 0, undefined, undefined, true)
    show(s)
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })
  it('/info bien pero /menu falló: aviso con Reintentar, no el banner', () => {
    const s = makeStore(infoOf({ status: 'CLOSED' }), null); s.infoError.value = new ApiError('', 500)
    show(s)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    expect(screen.queryByText(/Cerrado ahora/)).toBeNull()
  })
})

describe('refresco fallido con la carta ya cargada', () => {
  it('la carta sigue visible con un aviso chico; sin carta, la pantalla de error', () => {
    const s = makeStore(infoOf({ status: 'CLOSED' }), menuOf(product()))
    s.infoError.value = new ApiError('Sin conexión', 0, undefined, undefined, true)
    show(s)
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
    expect(screen.getByText('Sin conexión; reintentando…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull()
    cleanup()
    const t = makeStore(infoOf(), menuOf(product())); t.infoError.value = new ApiError('Servidor ocupado', 503)
    show(t)
    expect(screen.getByText('Servidor ocupado')).toBeTruthy()
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
  })
  it('/info falló pero /menu cargó: pantalla de error con Reintentar (no en blanco)', async () => {
    vi.mocked(getInfo).mockResolvedValue(infoOf()); vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
    const s = makeStore(null, menuOf(product())); s.infoError.value = new ApiError('Servidor ocupado', 503)
    show(s)
    expect(screen.getByText('Servidor ocupado')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(getInfo).toHaveBeenCalled()
  })
  it('un 404 que no es VENUE_NOT_FOUND cae en el genérico con Reintentar', () => {
    const s = makeStore(null, null); s.infoError.value = new ApiError('', 404, 'OTRA')
    show(s)
    expect(screen.queryByText('No encontramos este negocio.')).toBeNull()
    expect(screen.getByText('No pudimos cargar la tienda.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
  })
  it('si el producto de la ficha ya no está en la carta recargada, se cierra', async () => {
    const s = makeStore(infoOf(), menuOf(product()))
    s.productId.value = 'p1'
    show(s)
    expect(screen.getByRole('region', { name: 'Flautas de pollo' })).toBeTruthy()
    await act(async () => { s.menu.value = menuOf(product({ id: 'p2', name: 'Agua' })) })
    expect(s.productId.value).toBeNull()
    expect(screen.queryByRole('region', { name: 'Flautas de pollo' })).toBeNull()
    expect(screen.getByText('Agua')).toBeTruthy()
  })
})

describe('carta', () => {
  it('sin categorías y truncada', () => {
    const empty = makeStore(infoOf(), { generatedAt: '', truncated: false, categories: [] })
    show(empty)
    expect(screen.getByText('Todavía no hay productos en línea.')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf(), { ...menuOf(product()), truncated: true }))
    expect(screen.getByText('Este menú es muy grande; algunos productos no se muestran aquí.')).toBeTruthy()
  })
  it('producto con nombre, descripción, precio e imagen si hay', () => {
    show(makeStore(infoOf(), menuOf(product({ imageUrl: 'https://x/y.png' }), product({ id: 'p2', name: 'Agua', description: null, price: 25.5 }))))
    expect(screen.getByText('Con crema')).toBeTruthy()
    expect(screen.getByText('$85')).toBeTruthy()
    expect(screen.getByText('$25.50')).toBeTruthy()
    expect(document.querySelectorAll('img').length).toBe(1)
  })
  it('buscar «flauta» sin acentos ni mayúsculas', () => {
    show(makeStore(infoOf(), menuOf(product(), product({ id: 'p2', name: 'FLÁUTA dorada' }), product({ id: 'p3', name: 'Agua' }))))
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'flauta' } })
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
    expect(screen.getByText('FLÁUTA dorada')).toBeTruthy()
    expect(screen.queryByText('Agua')).toBeNull()
  })
  it('abrir un producto abre su ficha; CartBar refleja el carrito', () => {
    const s = makeStore(infoOf(), menuOf(product()))
    s.cart.value = [{ lineId: 'l', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, modifiers: [], note: null }]
    show(s)
    expect(screen.getByRole('button', { name: 'Ver pedido: 2 productos, $170' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Flautas de pollo/ }))
    expect(s.productId.value).toBe('p1')
  })
})

describe('carta al estilo de las apps de comida: pestañas, filas y barra del carrito', () => {
  const scrollIntoView = vi.fn()
  beforeEach(() => { Element.prototype.scrollIntoView = scrollIntoView })
  afterEach(() => {
    delete (Element.prototype as any).scrollIntoView
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  // Antojitos (Flautas de pollo, Tostadas) y Bebidas (Agua).
  const twoCats = () => {
    const m = menuOf(product(), product({ id: 'p2', name: 'Tostadas', description: null, price: 60 }))
    m.categories.push({ id: 'c2', name: 'Bebidas', productCount: 1, products: [product({ id: 'p9', name: 'Agua', description: null, price: 25 })] })
    return m
  }
  const everyDay = (open: string, close: string) =>
    Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(k => [k, { enabled: true, ranges: [{ open, close }] }])) as any
  const line2 = { lineId: 'l', productId: 'p1', name: 'Flautas', unitPrice: 92, quantity: 2, modifiers: [], note: null }
  const withCart = (s: ReturnType<typeof makeStore>) => { s.cart.value = [line2]; return s }
  const tabsNav = () => screen.getByRole('navigation', { name: 'Categorías del menú' })
  const tabOf = (name: string) => within(tabsNav()).getByRole('link', { name }) as HTMLElement
  const sectionOf = (tab: HTMLElement) => document.getElementById(tab.getAttribute('href')!.slice(1)) as HTMLElement
  const bar = () => screen.getByRole('button', { name: /^Ver pedido/ }) as HTMLButtonElement
  // Un IntersectionObserver de mentira: la prueba decide qué secciones "entran" a la franja de lectura.
  const fakeObserver = () => {
    const made: any[] = []
    class FakeIO {
      targets: Element[] = []
      disconnected = false
      constructor(public cb: (entries: any[]) => void, public opts: any) { made.push(this) }
      observe(el: Element) { this.targets.push(el) }
      unobserve() {}
      disconnect() { this.disconnected = true }
      takeRecords() { return [] }
    }
    vi.stubGlobal('IntersectionObserver', FakeIO)
    return made
  }

  describe('pestañas', () => {
    it('las categorías son pestañas que llevan a su sección (scrollIntoView), no filtran', () => {
      show(makeStore(infoOf(), twoCats()))
      const tab = tabOf('Bebidas')
      const section = sectionOf(tab)
      expect(section.tagName).toBe('SECTION')
      expect(within(section).getByText('Agua')).toBeTruthy()
      const click = new MouseEvent('click', { bubbles: true, cancelable: true })
      fireEvent(tab, click)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(section)
      expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ block: 'start' })
      // No filtra: los productos de las demás categorías siguen en la página, y el navegador no cambia la dirección de la página.
      expect(screen.getByText('Flautas de pollo')).toBeTruthy()
      expect(screen.getByText('Tostadas')).toBeTruthy()
      expect(screen.getByText('Agua')).toBeTruthy()
      expect(click.defaultPrevented).toBe(true)
      // «Todo» ya no existe, y la tocada queda marcada.
      expect(screen.queryByRole('button', { name: 'Todo' })).toBeNull()
      expect(tab.getAttribute('aria-current')).toBe('true')
      expect(tabOf('Antojitos').hasAttribute('aria-current')).toBe(false)
    })
    it('con «reducir movimiento» el desplazamiento no es suave', () => {
      show(makeStore(infoOf(), twoCats()))
      fireEvent.click(tabOf('Bebidas'))
      expect(scrollIntoView.mock.calls[0][0]).toMatchObject({ behavior: 'smooth' })
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query }))
      fireEvent.click(tabOf('Antojitos'))
      expect(scrollIntoView.mock.calls[1][0]).toMatchObject({ behavior: 'auto', block: 'start' })
    })
    it('con búsqueda, las pestañas se ocultan y sólo quedan las coincidencias; al borrarla vuelven', () => {
      show(makeStore(infoOf(), twoCats()))
      const search = screen.getByRole('searchbox')
      fireEvent.input(search, { target: { value: 'agu' } })
      expect(screen.queryByRole('navigation')).toBeNull()
      expect(screen.getByText('Agua')).toBeTruthy()
      expect(screen.queryByText('Flautas de pollo')).toBeNull()
      expect(screen.queryByText('Tostadas')).toBeNull()
      // Una categoría sin coincidencias no deja ni su título.
      expect(screen.queryByRole('heading', { name: 'Antojitos' })).toBeNull()
      expect(screen.getByRole('heading', { name: 'Bebidas' })).toBeTruthy()
      fireEvent.input(search, { target: { value: '' } })
      expect(tabsNav()).toBeTruthy()
      expect(screen.getByText('Flautas de pollo')).toBeTruthy()
    })
    it('dos cartas en la misma página no repiten ids de sección, y cada pestaña lleva a una sección que existe', () => {
      render(withStore(makeStore(infoOf(), twoCats()), <MenuScreen />))
      render(withStore(makeStore(infoOf(), twoCats()), <MenuScreen />))
      const ids = [...document.querySelectorAll('section')].map(s => s.id)
      expect(ids).toHaveLength(4)
      expect(new Set(ids).size).toBe(4)
      for (const id of ids) expect(id).toMatch(/^[A-Za-z][\w-]*$/)
      const links = [...document.querySelectorAll('nav a')]
      expect(links).toHaveLength(4)
      for (const a of links) expect(document.querySelectorAll(a.getAttribute('href')!)).toHaveLength(1)
    })
    it('la pestaña activa sigue al scroll (IntersectionObserver) y el observador se apaga al desmontar', async () => {
      const made = fakeObserver()
      const { unmount } = show(makeStore(infoOf(), twoCats()))
      const io = made[made.length - 1]
      const [first, second] = io.targets as HTMLElement[]
      expect(io.targets.map((t: Element) => t.tagName)).toEqual(['SECTION', 'SECTION'])
      // La franja de lectura empieza bajo las pestañas: `-{alto}px` arriba.
      expect(io.opts.rootMargin).toMatch(new RegExp(`^-${TABS_H}px `))
      // Antes de que nadie se desplace, la primera.
      expect(tabOf('Antojitos').getAttribute('aria-current')).toBe('true')
      await act(async () => { io.cb([{ target: second, isIntersecting: true }]) })
      expect(tabOf('Bebidas').getAttribute('aria-current')).toBe('true')
      expect(tabOf('Antojitos').hasAttribute('aria-current')).toBe(false)
      // Con las dos en la franja (la frontera pasa por ella) manda la de más abajo; al salir ésta, vuelve la anterior.
      await act(async () => { io.cb([{ target: first, isIntersecting: true }]) })
      expect(tabOf('Bebidas').getAttribute('aria-current')).toBe('true')
      await act(async () => { io.cb([{ target: second, isIntersecting: false }]) })
      expect(tabOf('Antojitos').getAttribute('aria-current')).toBe('true')
      // Con una búsqueda no hay pestañas ni observador; al borrarla se vuelven a observar las secciones.
      fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'agu' } })
      expect(io.disconnected).toBe(true)
      expect(made).toHaveLength(1)
      fireEvent.input(screen.getByRole('searchbox'), { target: { value: '' } })
      expect(made).toHaveLength(2)
      expect(made[1].targets).toHaveLength(2)
      unmount()
      expect(made[1].disconnected).toBe(true)
    })
    it('al tocar una pestaña queda activa aunque el observador, en pleno desplazamiento, vea otra sección', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const made = fakeObserver()
      show(makeStore(infoOf(), twoCats()))
      const io = made[made.length - 1]
      const [first, second] = io.targets as HTMLElement[]
      await act(async () => { io.cb([{ target: first, isIntersecting: true }]) })
      fireEvent.click(tabOf('Bebidas'))
      await act(async () => { io.cb([{ target: second, isIntersecting: false }]) })
      expect(tabOf('Bebidas').getAttribute('aria-current')).toBe('true')
      // Terminado el desplazamiento, el observador vuelve a mandar.
      vi.advanceTimersByTime(1500)
      await act(async () => { io.cb([{ target: first, isIntersecting: true }]) })
      expect(tabOf('Antojitos').getAttribute('aria-current')).toBe('true')
    })
    it('si la pestaña activa queda fuera de la tira de pestañas, sólo la tira se desplaza para mostrarla', async () => {
      const made = fakeObserver()
      show(makeStore(infoOf(), twoCats()))
      const io = made[made.length - 1]
      const nav = tabsNav() as HTMLElement
      const tab = tabOf('Bebidas')
      Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 300 })
      Object.defineProperty(tab, 'offsetLeft', { configurable: true, value: 500 })
      Object.defineProperty(tab, 'offsetWidth', { configurable: true, value: 100 })
      await act(async () => { io.cb([{ target: io.targets[1], isIntersecting: true }]) })
      expect(nav.scrollLeft).toBe(484) // la pestaña a 16 px del borde, como el relleno de la tira
      expect(scrollIntoView).not.toHaveBeenCalled() // la página no se mueve
    })
  })

  describe('filas', () => {
    it('nombre, precio y descripción a la izquierda; con foto, <img> de 112 px con el «+» encima', () => {
      show(makeStore(infoOf(), menuOf(product({ imageUrl: 'https://x/y.png' }))))
      const row = screen.getByRole('button', { name: 'Agregar Flautas de pollo' })
      expect(row.querySelector('.avq-o-row__text')!.textContent).toBe('Flautas de pollo$85Con crema')
      const img = row.querySelector('img') as HTMLImageElement
      expect(img.getAttribute('src')).toBe('https://x/y.png')
      expect([img.getAttribute('width'), img.getAttribute('height'), img.getAttribute('alt')]).toEqual(['112', '112', ''])
      expect(img.closest('.avq-o-row__media')!.querySelector('.avq-o-row__add')).not.toBeNull()
      // La fila entera es el botón: el «+» es un adorno, no un segundo botón.
      expect(row.querySelector('button')).toBeNull()
      expect(screen.getAllByRole('button')).toHaveLength(1)
    })
    it('sin foto no hay <img> ni hueco, sólo el «+» a la derecha; una foto que no carga se trata igual', () => {
      const { container } = show(makeStore(infoOf(), menuOf(product(), product({ id: 'p2', name: 'Agua', imageUrl: 'https://x/rota.png' }))))
      const [plain, broken] = Array.from(container.querySelectorAll('.avq-o-row'))
      expect(plain.querySelector('img')).toBeNull()
      expect(plain.querySelector('.avq-o-row__media')).toBeNull()
      expect(plain.querySelector('.avq-o-row__add')).not.toBeNull()
      expect(broken.querySelector('.avq-o-row__media')).not.toBeNull()
      fireEvent.error(broken.querySelector('img')!)
      expect(broken.querySelector('img')).toBeNull()
      expect(broken.querySelector('.avq-o-row__media')).toBeNull()
      expect(broken.querySelector('.avq-o-row__add')).not.toBeNull()
    })
    it('Agotado: etiqueta en la fila, sin «+», y la fila sí abre la ficha', () => {
      const s = makeStore(infoOf(), menuOf(product({ soldOut: true })))
      show(s)
      const row = screen.getByRole('button', { name: /Flautas de pollo/ }) as HTMLButtonElement
      expect(within(row).getByText('Agotado')).toBeTruthy()
      expect(row.querySelector('.avq-o-row__add')).toBeNull()
      expect(row.disabled).toBe(false)
      fireEvent.click(row)
      expect(s.productId.value).toBe('p1')
    })
    it('con la tienda no abierta las filas se ven completas pero sin «+», sin atenuar y deshabilitadas', () => {
      const { container } = show(makeStore(infoOf({ status: 'CLOSED' }), menuOf(product({ imageUrl: 'https://x/y.png' }))))
      const row = container.querySelector('.avq-o-row') as HTMLButtonElement
      expect(row.disabled).toBe(true)
      expect(row.querySelector('.avq-o-row__add')).toBeNull()
      expect(row.querySelector('img')).not.toBeNull()
      expect(row.getAttribute('style') ?? '').not.toMatch(/opacity/)
    })
    it('el botón de la fila se llama «Agregar {nombre}» (es y en) y su precio y descripción van de descripción accesible', () => {
      show(makeStore(infoOf(), menuOf(product())))
      const row = screen.getByRole('button', { name: 'Agregar Flautas de pollo' })
      expect(document.getElementById(row.getAttribute('aria-describedby')!)!.textContent).toBe('$85Con crema')
      cleanup()
      show(makeStore(infoOf(), menuOf(product()), 'en'))
      expect(screen.getByRole('button', { name: 'Add Flautas de pollo' })).toBeTruthy()
    })
    it('una fila sin «+» (agotada, o con la tienda no abierta) se llama como el producto, no «Agregar»; «Agotado» va en su descripción accesible', () => {
      show(makeStore(infoOf(), menuOf(product({ soldOut: true }))))
      const sold = screen.getByRole('button', { name: 'Flautas de pollo' })
      expect(document.getElementById(sold.getAttribute('aria-describedby')!)!.textContent).toBe('$85Con cremaAgotado')
      cleanup()
      show(makeStore(infoOf({ status: 'CLOSED' }), menuOf(product())))
      expect(screen.getByRole('button', { name: 'Flautas de pollo' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Agregar/ })).toBeNull()
      cleanup()
      show(makeStore(infoOf({ status: 'PAUSED', reason: 'TOO_BUSY' }), menuOf(product()), 'en'))
      expect(screen.getByRole('button', { name: 'Flautas de pollo' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Add/ })).toBeNull()
    })
    it('una categoría de 120 caracteres sin espacios envuelve su título (overflow-wrap:anywhere); su pestaña no envuelve pero vive en una tira con scroll horizontal', () => {
      const m = menuOf(product())
      m.categories[0].name = 'Ñ'.repeat(120)
      const { container } = render(withStore(makeStore(infoOf(), m), <OrderApp />))
      expect(getComputedStyle(container.querySelector('.avq-o-section-title')!).overflowWrap).toBe('anywhere')
      expect(getComputedStyle(container.querySelector('.avq-o-tab')!).whiteSpace).toBe('nowrap')
      expect(getComputedStyle(container.querySelector('.avq-o-tabs')!).overflowX).toBe('auto')
    })
    it('una pestaña no pasa de 240 px: el nombre largo se corta con «…» al pintar, pero su texto y su nombre accesible siguen completos', () => {
      const name = 'Ñ'.repeat(120)
      const m = menuOf(product())
      m.categories[0].name = name
      render(withStore(makeStore(infoOf(), m), <OrderApp />))
      const tab = within(screen.getByRole('navigation', { name: 'Categorías del menú' })).getByRole('link', { name })
      expect(tab.textContent).toBe(name)
      expect(getComputedStyle(tab).maxWidth).toBe('240px')
      // `text-overflow` no actúa sobre un contenedor flex: el corte vive en el texto, un hijo de bloque que puede encogerse.
      const label = tab.querySelector('.avq-o-tab__label') as HTMLElement
      expect(label.textContent).toBe(name)
      const css = getComputedStyle(label)
      expect([css.overflow, css.textOverflow]).toEqual(['hidden', 'ellipsis'])
      expect(css.minWidth).toMatch(/^0(px)?$/)
    })
    it('un nombre de 120 caracteres sin espacios no desborda: la fila envuelve (overflow-wrap:anywhere, min-width:0) y el precio y el «+» siguen ahí', () => {
      const name = 'Á'.repeat(118) + '🌮🌮'
      const long = menuOf(product({ name, description: 'Sin'.repeat(80), imageUrl: 'https://x/y.png' }), product({ id: 'p2', name }))
      const { container } = render(withStore(makeStore(infoOf(), long), <OrderApp />))
      const rows = Array.from(container.querySelectorAll<HTMLElement>('.avq-o-row'))
      expect(rows).toHaveLength(2)
      for (const row of rows) {
        expect(getComputedStyle(row).overflowWrap).toBe('anywhere')
        expect(getComputedStyle(row).minWidth).toMatch(/^0(px)?$/)
        const text = row.querySelector<HTMLElement>('.avq-o-row__text')!
        expect(getComputedStyle(text).minWidth).toMatch(/^0(px)?$/)
        expect(text.textContent).toContain(name)
        expect(row.querySelector('.avq-o-row__price')!.textContent).toBe('$85')
        expect(row.querySelector('.avq-o-row__add')).not.toBeNull()
      }
    })
    it('al final de la carta: «Precios con IVA incluido.» y la línea discreta «Pedidos con Avoqado» (es y en)', () => {
      const { container } = show(makeStore(infoOf(), menuOf(product())))
      expect([...container.querySelectorAll('.avq-o-foot p')].map(p => p.textContent)).toEqual(['Precios con IVA incluido.', 'Pedidos con Avoqado'])
      cleanup()
      show(makeStore(infoOf(), menuOf(product()), 'en'))
      expect(screen.getByText('Prices include VAT.')).toBeTruthy()
      expect(screen.getByText('Ordering by Avoqado')).toBeTruthy()
    })
  })

  describe('barra del carrito', () => {
    it('aria-label «Ver pedido: 2 productos, $184», círculo con la cantidad, «Ver pedido» y el total; abre el carrito', () => {
      const s = withCart(makeStore(infoOf(), menuOf(product())))
      show(s)
      const b = screen.getByRole('button', { name: 'Ver pedido: 2 productos, $184' })
      expect(b.classList.contains('avq-o-bar--neutral')).toBe(false)
      expect(b.textContent).toBe('2Ver pedido$184')
      fireEvent.click(b)
      expect(s.screen.value).toBe('cart')
    })
    it('con un solo producto el aria-label va en singular; en inglés, «View order: 2 items, $184»', () => {
      const s = makeStore(infoOf(), menuOf(product()))
      s.cart.value = [{ ...line2, quantity: 1 }]
      show(s)
      expect(screen.getByRole('button', { name: 'Ver pedido: 1 producto, $92' })).toBeTruthy()
      cleanup()
      show(withCart(makeStore(infoOf(), menuOf(product()), 'en')))
      expect(screen.getByRole('button', { name: 'View order: 2 items, $184' }).textContent).toBe('2View order$184')
    })
    it('sin nada en el carrito no hay barra; con la ficha abierta tampoco (sólo el pie de la ficha); al cerrarla vuelve', async () => {
      const s = makeStore(infoOf(), menuOf(product()))
      show(s)
      expect(screen.queryByRole('button', { name: /^Ver pedido/ })).toBeNull()
      await act(async () => { s.cart.value = [line2] })
      expect(bar()).toBeTruthy()
      await act(async () => { s.productId.value = 'p1' })
      expect(screen.queryByRole('button', { name: /^Ver pedido/ })).toBeNull()
      await act(async () => { s.productId.value = null })
      expect(bar()).toBeTruthy()
    })
    it('tienda en pausa con carrito: barra neutra con «Puedes pedir desde las 15:37» y SÍ abre el carrito', () => {
      // 15:37 en CDMX (UTC-6) = 21:37Z.
      const s = withCart(makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil: '2026-10-19T21:37:00Z' }), menuOf(product())))
      show(s)
      const b = screen.getByRole('button', { name: 'Ver pedido: 2 productos, $184' }) as HTMLButtonElement
      expect(b.classList.contains('avq-o-bar--neutral')).toBe(true)
      expect(b.disabled).toBe(false)
      const note = within(b).getByText('Puedes pedir desde las 15:37')
      // El motivo lo lee el lector de pantalla como descripción del botón.
      expect(b.getAttribute('aria-describedby')).toBe(note.id)
      fireEvent.click(b)
      expect(s.screen.value).toBe('cart')
    })
    it('pausa con hora, en inglés: «You can order from 3:37 PM»', () => {
      show(withCart(makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil: '2026-10-19T21:37:00Z' }), menuOf(product()), 'en')))
      expect(within(screen.getByRole('button', { name: /^View order/ })).getByText(/^You can order from 3:37\sPM$/)).toBeTruthy()
    })
    it('cerrada: dice desde qué hora se puede pedir HOY; si ya no abre hoy (o no hay hora), la frase del estado', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const closed = (hours: any) => withCart(makeStore(infoOf({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', hours }), menuOf(product())))
      vi.setSystemTime(new Date('2026-10-19T14:00:00Z')) // lunes 08:00 en CDMX
      show(closed(everyDay('13:00', '17:00')))
      expect(within(bar()).getByText('Puedes pedir desde las 13:00')).toBeTruthy()
      expect(bar().classList.contains('avq-o-bar--neutral')).toBe(true)
      cleanup()
      vi.setSystemTime(new Date('2026-10-20T03:00:00Z')) // lunes 21:00: ya pasó la apertura de hoy
      show(closed(everyDay('13:00', '17:00')))
      expect(within(bar()).getByText('Cerrado ahora. Hoy: 13:00–17:00')).toBeTruthy()
      cleanup()
      show(closed(null)) // sin horario no hay hora que prometer
      expect(within(bar()).getByText('Cerrado ahora.')).toBeTruthy()
    })
    it('«Puedes pedir desde las…» se lee igual cerrada que en pausa: la hora de apertura pasa por el mismo formato (es y en)', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-10-19T14:00:00Z')) // lunes 08:00 en CDMX
      const note = () => document.querySelector('.avq-o-bar__note')!.textContent
      const seen: Record<string, string | null> = {}
      for (const locale of ['es', 'en'] as const) {
        // Cerrada, abre hoy a las 09:05; en pausa, vuelve a las 09:05 (15:05Z).
        show(withCart(makeStore(infoOf({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', hours: everyDay('09:05', '17:00') }), menuOf(product()), locale)))
        seen[locale] = note()
        cleanup()
        show(withCart(makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil: '2026-10-19T15:05:00Z' }), menuOf(product()), locale)))
        expect(seen[locale], locale).toBe(note())
        cleanup()
      }
      expect(seen.es).toBe('Puedes pedir desde las 09:05')
      expect(seen.en).toMatch(/^You can order from 9:05\sAM$/) // antes, «from 09:05» cerrada y «from 9:05 AM» en pausa
    })
    it('pausa sin hora, pausa por mucha demanda y restaurante desconectado: la frase del estado, y la barra sigue abriendo el carrito', () => {
      const cases: [Partial<StoreInfo>, string][] = [
        [{ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil: null }, 'Hoy no estamos recibiendo pedidos en línea.'],
        [{ status: 'PAUSED', reason: 'TOO_BUSY' }, 'Muchos pedidos en este momento. Intenta en unos minutos.'],
        [{ status: 'OFFLINE', reason: 'NO_DEVICE' }, 'El negocio no está conectado. Intenta en unos minutos.'],
      ]
      for (const [over, sentence] of cases) {
        const s = withCart(makeStore(infoOf(over), menuOf(product())))
        show(s)
        expect(within(bar()).getByText(sentence)).toBeTruthy()
        fireEvent.click(bar())
        expect(s.screen.value).toBe('cart')
        cleanup()
      }
    })
  })

  describe('lo que no cambia de lugar ni de forma', () => {
    it('el CSS de la carta: pestañas pegajosas y secciones con scroll-margin-top del mismo alto; la carta y la barra respetan el área segura', () => {
      const { container } = render(withStore(makeStore(infoOf(), twoCats()), <OrderApp />))
      const tabs = container.querySelector('.avq-o-tabs') as HTMLElement
      const section = container.querySelector('.avq-o-section') as HTMLElement
      expect(getComputedStyle(tabs).position).toBe('sticky')
      expect(getComputedStyle(tabs).height).toBe(`${TABS_H}px`)
      expect(getComputedStyle(section).getPropertyValue('scroll-margin-top')).toBe(`${TABS_H}px`)
      const rule = (sel: string) => STORE_CSS.match(new RegExp(`${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
      expect(rule('.avq-o-menu')).toMatch(/padding-bottom:\s*calc\([^;]*env\(safe-area-inset-bottom/)
      expect(rule('.avq-o-bar')).toMatch(/bottom:\s*calc\([^;]*env\(safe-area-inset-bottom/)
    })
    it('ni las pestañas ni la barra tapan el control con foco (WCAG 2.4.11): las filas y el campo de búsqueda (lo que recibe el foco) dejan margen arriba, y las filas también abajo', () => {
      const { container } = render(withStore(makeStore(infoOf(), twoCats()), <OrderApp />))
      const margin = (el: Element) => getComputedStyle(el).getPropertyValue('scroll-margin-top')
      expect(margin(container.querySelector('.avq-o-row')!)).toBe(`${TABS_H + 8}px`)
      // El margen va en el <input> (es el que se desplaza al enfocar), no en la <label> que lo envuelve; y el campo llena la píldora
      // para que su borde de arriba sea el de ella.
      const input = container.querySelector('.avq-o-search > input')!
      expect(margin(input)).toBe(`${TABS_H + 8}px`)
      expect(margin(container.querySelector('.avq-o-search')!)).toBe('')
      expect(getComputedStyle(input).alignSelf).toBe('stretch')
      expect(STORE_CSS).toMatch(/\.avq-o-row\{scroll-margin-bottom:calc\(\d+px \+ env\(safe-area-inset-bottom/)
    })
    it('los avisos de la carta (recortada, sin conexión, fallo de carga) usan las tarjetas de la tienda y «Reintentar» su botón', () => {
      const trunc = show(makeStore(infoOf(), { ...menuOf(product()), truncated: true }))
      expect(trunc.container.querySelector('.avq-o-notice')!.textContent).toBe('Este menú es muy grande; algunos productos no se muestran aquí.')
      cleanup()
      const failed = makeStore(null, null); failed.infoError.value = new ApiError('', 500)
      const f = show(failed)
      expect(f.container.querySelector('.avq-o-notice--error')!.textContent).toBe('No pudimos cargar la tienda.')
      expect(screen.getByRole('button', { name: 'Reintentar' }).className).toBe('avq-o-btn avq-o-btn--neutral')
      cleanup()
      const offline = makeStore(null, null); offline.infoError.value = new ApiError('Sin conexión', 0, undefined, undefined, true)
      expect(show(offline).container.querySelector('.avq-o-notice--warn')!.textContent).toBe('Sin conexión. Revisa tu internet y vuelve a intentar.')
      cleanup()
      const reconnecting = makeStore(infoOf(), menuOf(product())); reconnecting.infoError.value = new ApiError('Sin conexión', 0, undefined, undefined, true)
      expect(show(reconnecting).container.querySelector('.avq-o-notice--warn')!.textContent).toBe('Sin conexión; reintentando…')
    })
    it('carta vacía y sin resultados se dicen en una línea centrada; tienda apagada, en su tarjeta', () => {
      const empty = show(makeStore(infoOf(), { generatedAt: '', truncated: false, categories: [] }))
      expect(empty.container.querySelector('.avq-o-empty')!.textContent).toBe('Todavía no hay productos en línea.')
      cleanup()
      show(makeStore(infoOf(), menuOf(product())))
      fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
      expect(screen.getByText('No encontramos productos con esa búsqueda.').className).toBe('avq-o-empty')
      expect(document.querySelector('.avq-o-foot')).toBeNull() // sin renglones no hay nota de precios
      cleanup()
      const off = show(makeStore(infoOf({ status: 'DISABLED' }), menuOf(product())))
      expect(off.container.querySelector('.avq-o-notice')!.textContent).toBe('Este negocio no recibe pedidos en línea por el momento.')
    })
  })
})

describe('OrderApp', () => {
  it('pone --avq-accent desde la marca, con el atributo de respaldo, y muestra el aviso', () => {
    const s = makeStore(infoOf({ brand: { logo: null, logoFull: null, primaryColor: '#112233', secondaryColor: null } }), menuOf(product()))
    s.notice.value = 'Aviso de prueba'
    const { container } = render(withStore(s, <OrderApp accentColor="#abcdef" />))
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue('--avq-accent')).toBe('#112233')
    expect(screen.getByText('Aviso de prueba')).toBeTruthy()
    cleanup()
    // Sin marca, manda el atributo de respaldo; si no da 4.5:1 con texto blanco (#abcdef), el botón se queda en negro…
    const s2 = makeStore(infoOf(), menuOf(product()))
    const r = render(withStore(s2, <OrderApp accentColor="#abcdef" />))
    expect((r.container.firstElementChild as HTMLElement).style.getPropertyValue('--avq-accent')).toBe('#000000')
    cleanup()
    // …y uno legible (#1E3A8A) se respeta.
    const r2 = render(withStore(makeStore(infoOf(), menuOf(product())), <OrderApp accentColor="#1E3A8A" />))
    expect((r2.container.firstElementChild as HTMLElement).style.getPropertyValue('--avq-accent')).toBe('#1E3A8A')
  })
  it('W1: cabecera con el nombre y el logo del restaurante en la carta y los datos (el carrito lleva su tarjeta «Recoges en»); no en el seguimiento', async () => {
    vi.mocked(getTracking).mockResolvedValue({
      orderNumber: '7', status: 'ACCEPTED', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas Coyoacán', venueSlug: 'a', items: [],
      total: 0, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null, createdAt: '', canCancel: false,
    })
    const venue = { slug: 'a', name: 'Flautas Coyoacán', timezone: 'America/Mexico_City', currency: 'MXN' }
    const s = makeStore(infoOf({ venue, brand: { logo: 'https://x/logo.png', logoFull: 'https://x/full.png', primaryColor: null, secondaryColor: null } }), menuOf(product()))
    render(withStore(s, <OrderApp />))
    const header = () => screen.getByRole('banner')
    // En la carta es la portada completa (nombre como título y chips); en los datos, la cabecera compacta.
    expect(within(header()).getByRole('heading', { name: 'Flautas Coyoacán' })).toBeTruthy()
    expect(header().querySelector('img')!.getAttribute('src')).toBe('https://x/logo.png')
    // El carrito no lleva cabecera: su tarjeta «Recoges en {nombre}» ya trae el logo y el nombre (spec §5.3).
    await act(async () => { s.go('cart') })
    expect(screen.queryByRole('banner')).toBeNull()
    await act(async () => { s.go('details') })
    expect(header().textContent).toBe('Flautas Coyoacán')
    await act(async () => { s.trackingToken.value = 'T'.repeat(32); s.go('tracking') })
    await flush()
    // El seguimiento trae su propia cabecera chica (spec §5.6): una sola, sin la de OrderApp encima.
    expect(screen.getAllByRole('banner')).toHaveLength(1)
    expect(header().textContent).toBe('Flautas Coyoacán')
    cleanup()
    // Sólo el logo ancho: también sirve.
    render(withStore(makeStore(infoOf({ venue, brand: { logo: null, logoFull: 'https://x/full.png', primaryColor: null, secondaryColor: null } }), menuOf(product())), <OrderApp />))
    expect(header().querySelector('img')!.getAttribute('src')).toBe('https://x/full.png')
  })
})

describe('encabezado de la tienda: portada, logo, chips y avisos', () => {
  const venue = { slug: 'a', name: 'Avoqado Full', timezone: 'America/Mexico_City', currency: 'MXN' }
  const brand = (over: Partial<StoreInfo['brand']> = {}): StoreInfo['brand'] => ({ logo: null, logoFull: null, primaryColor: null, secondaryColor: null, ...over })
  const store = (over: Partial<StoreInfo> = {}, locale: 'es' | 'en' = 'es') => makeStore(infoOf({ venue, ...over }), menuOf(product()), locale)
  const app = (s: ReturnType<typeof makeStore>) => render(withStore(s, <OrderApp />))
  const header = () => screen.getByRole('banner')
  const everyDay = (open: string, close: string, ...more: [string, string][]) =>
    Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
      .map(k => [k, { enabled: true, ranges: [{ open, close }, ...more.map(([o, c]) => ({ open: o, close: c }))] }])) as any
  afterEach(() => { vi.useRealTimers() })

  it('portada: con brand.heroImageUrl hay <img> de portada; sin ella no hay hueco; si la imagen falla se quita', () => {
    const { container } = app(store({ brand: brand({ heroImageUrl: 'https://x/portada.jpg' }) }))
    const cover = () => container.querySelector('.avq-o-hero__img') as HTMLImageElement | null
    expect(cover()!.getAttribute('src')).toBe('https://x/portada.jpg')
    expect(header().classList.contains('avq-o-hero--cover')).toBe(true)
    // Una portada rota se trata como si no hubiera: se quita y el encabezado queda sin foto, sin hueco gris.
    fireEvent.error(cover()!)
    expect(cover()).toBeNull()
    expect(header().classList.contains('avq-o-hero--cover')).toBe(false)
    cleanup()
    for (const heroImageUrl of [undefined, null, '']) {
      const r = app(store({ brand: brand({ heroImageUrl }) }))
      expect(r.container.querySelector('.avq-o-hero__img')).toBeNull()
      expect(header().classList.contains('avq-o-hero--cover')).toBe(false)
      cleanup()
    }
  })
  it('una portada nueva (otra liga) se intenta aunque la anterior hubiera fallado', async () => {
    const s = store({ brand: brand({ heroImageUrl: 'https://x/rota.jpg' }) })
    const { container } = app(s)
    fireEvent.error(container.querySelector('.avq-o-hero__img')!)
    expect(container.querySelector('.avq-o-hero__img')).toBeNull()
    await act(async () => { s.info.value = infoOf({ venue, brand: brand({ heroImageUrl: 'https://x/buena.jpg' }) }) })
    expect(container.querySelector('.avq-o-hero__img')!.getAttribute('src')).toBe('https://x/buena.jpg')
  })
  it('logo: con logo, <img>; sin logo o con logo roto, iniciales «AF»', () => {
    const { container } = app(store({ brand: brand({ logo: 'https://x/logo.png' }) }))
    const img = () => container.querySelector('.avq-o-mark img') as HTMLImageElement | null
    expect(img()!.getAttribute('src')).toBe('https://x/logo.png')
    expect(screen.queryByText('AF')).toBeNull()
    fireEvent.error(img()!)
    expect(img()).toBeNull()
    expect(screen.getByText('AF')).toBeTruthy()
    cleanup()
    const none = app(store())
    expect(none.container.querySelector('.avq-o-mark img')).toBeNull()
    expect(screen.getByText('AF')).toBeTruthy()
  })
  it('las iniciales no se leen en voz alta antes del nombre (aria-hidden); el logo es una imagen sin texto alternativo', () => {
    const { container } = app(store())
    expect(container.querySelector('.avq-o-mark')!.getAttribute('aria-hidden')).toBe('true')
    cleanup()
    const withLogo = app(store({ brand: brand({ logo: 'https://x/logo.png' }) }))
    const mark = withLogo.container.querySelector('.avq-o-mark')!
    expect(mark.hasAttribute('aria-hidden')).toBe(false)
    expect(mark.querySelector('img')!.getAttribute('alt')).toBe('')
    // El nombre sí se lee: es el título de la página.
    expect(screen.getByRole('heading', { name: 'Avoqado Full' })).toBeTruthy()
    // Con el logo roto caen a las iniciales, y entonces se esconden.
    fireEvent.error(mark.querySelector('img')!)
    expect(withLogo.container.querySelector('.avq-o-mark')!.getAttribute('aria-hidden')).toBe('true')
  })
  it('el logo ancho (logoFull) también sirve, y sin nombre ni logo no hay encabezado', () => {
    const { container } = app(store({ brand: brand({ logoFull: 'https://x/full.png' }) }))
    expect(container.querySelector('.avq-o-mark img')!.getAttribute('src')).toBe('https://x/full.png')
    cleanup()
    app(makeStore(infoOf({ venue: { ...venue, name: null } }), menuOf(product())))
    expect(screen.queryByRole('banner')).toBeNull()
  })
  it.each([
    [{ payAtPickup: true, cardOnline: true }, 'Tarjeta o al recoger'],
    [{ payAtPickup: false, cardOnline: true }, 'Pagas con tarjeta'],
    [{ payAtPickup: true, cardOnline: false }, 'Pagas al recoger'],
    [{ payAtPickup: true }, 'Pagas al recoger'],
  ])('fase 2: el letrero de cómo se paga no promete de más: %j ⇒ «%s»', (paymentModes, texto) => {
    app(store({ hours: null, estimatedPrepMinutes: 0, paymentModes }))
    expect(screen.getByText(texto)).toBeTruthy()
  })

  it('chips: «Abierto hasta las 22:00», «Listo en ~20 min» si estimatedPrepMinutes=20 y «Pagas al recoger»', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T18:00:00Z')) // lunes 12:00 en CDMX
    app(store({ hours: everyDay('09:00', '22:00'), estimatedPrepMinutes: 20 }))
    expect(screen.getByText('Abierto hasta las 22:00')).toBeTruthy()
    expect(screen.getByText('Listo en ~20 min')).toBeTruthy()
    expect(screen.getByText('Pagas al recoger')).toBeTruthy()
    cleanup()
    // Sin horario, «Abierto» a secas; sin tiempo de preparación ni pago al recoger, esos chips no salen.
    app(store({ hours: null, estimatedPrepMinutes: 0, paymentModes: { payAtPickup: false } }))
    expect(screen.getByText('Abierto')).toBeTruthy()
    expect(screen.queryByText(/Abierto hasta/)).toBeNull()
    expect(screen.queryByText(/Listo en/)).toBeNull()
    expect(screen.queryByText('Pagas al recoger')).toBeNull()
    cleanup()
    // El servidor dice «abierto» pero el reloj cae fuera de las franjas: no se inventa una hora.
    vi.setSystemTime(new Date('2026-10-19T08:00:00Z')) // 02:00 en CDMX
    app(store({ hours: everyDay('09:00', '22:00') }))
    expect(screen.getByText('Abierto')).toBeTruthy()
  })
  it('chip con franjas seguidas: no anuncia el cierre de una franja si otra abre de inmediato', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T18:00:00Z')) // lunes 12:00 en CDMX
    app(store({ hours: everyDay('09:00', '14:00', ['14:00', '22:00']) }))
    expect(screen.getByText('Abierto hasta las 22:00')).toBeTruthy()
    cleanup()
    // Con un hueco sí: cierra a las 14:00.
    app(store({ hours: everyDay('09:00', '14:00', ['15:00', '22:00']) }))
    expect(screen.getByText('Abierto hasta las 14:00')).toBeTruthy()
  })
  it('chips en inglés', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-19T18:00:00Z'))
    app(store({ hours: everyDay('09:00', '22:00'), estimatedPrepMinutes: 15 }, 'en'))
    expect(screen.getByText('Open until 22:00')).toBeTruthy()
    expect(screen.getByText('Ready in ~15 min')).toBeTruthy()
    expect(screen.getByText('Pay at pickup')).toBeTruthy()
  })
  it('dirección: «Para recoger en Av. Insurgentes Sur 1234» sólo si contact.address', () => {
    app(store({ contact: { address: 'Av. Insurgentes Sur 1234', phone: null } }))
    expect(screen.getByText('Para recoger en Av. Insurgentes Sur 1234')).toBeTruthy()
    cleanup()
    app(store({ contact: { address: 'Av. Insurgentes Sur 1234', phone: null } }, 'en'))
    expect(screen.getByText('Pickup at Av. Insurgentes Sur 1234')).toBeTruthy()
    cleanup()
    app(store({ contact: { address: null, phone: '55 1234 5678' } }))
    expect(screen.queryByText(/Para recoger en/)).toBeNull()
    cleanup()
    app(store())
    expect(screen.queryByText(/Para recoger en/)).toBeNull()
  })
  it('aviso de pausa: título «Pedidos en pausa» + la frase de hoy literal, en otro elemento, y sin chips', () => {
    app(store({ status: 'PAUSED', reason: 'MANUAL_PAUSE', pausedUntil: '2026-10-17T19:30:00Z' }))
    const title = screen.getByText('Pedidos en pausa')
    const sentence = screen.getByText('En este momento no estamos recibiendo pedidos. Volvemos a recibirlos a las 13:30.')
    expect(title).not.toBe(sentence)
    expect(screen.getByRole('status').contains(title) && screen.getByRole('status').contains(sentence)).toBe(true)
    // El aviso reemplaza al chip de estado, y con la tienda cerrada a pedidos los otros chips no prometen nada.
    expect(screen.queryByText(/^Abierto/)).toBeNull()
    expect(screen.queryByText('Pagas al recoger')).toBeNull()
    expect(screen.queryByText(/Listo en/)).toBeNull()
  })
  it('PAUSED y DISABLED llevan título; CLOSED y OFFLINE no (su frase de hoy ya empieza con él); todos con ícono sin voz y la frase de hoy literal (es y en)', () => {
    // [estado, [título o null, frase] en español, [título o null, frase] en inglés]
    const cases: [Partial<StoreInfo>, [string | null, string], [string | null, string]][] = [
      [{ status: 'PAUSED', reason: 'MANUAL_PAUSE' }, ['Pedidos en pausa', 'Hoy no estamos recibiendo pedidos en línea.'], ['Orders paused', 'We are not taking online orders today.']],
      [{ status: 'PAUSED', reason: 'TOO_BUSY' }, ['Pedidos en pausa', 'Muchos pedidos en este momento. Intenta en unos minutos.'], ['Orders paused', 'Lots of orders right now. Try again in a few minutes.']],
      [{ status: 'DISABLED', reason: 'NOT_ENABLED' }, ['Pedidos en línea apagados', 'Este negocio no recibe pedidos en línea por el momento.'], ['Online ordering is off', 'This business is not taking online orders right now.']],
      [{ status: 'CLOSED', reason: 'OUTSIDE_HOURS' }, [null, 'Cerrado ahora.'], [null, 'Closed now.']],
      [{ status: 'OFFLINE', reason: 'NO_DEVICE' }, [null, 'El negocio no está conectado. Intenta en unos minutos.'], [null, 'The business is not connected. Try again in a few minutes.']],
    ]
    for (const [over, es, en] of cases) {
      for (const [locale, [title, sentence]] of [['es', es], ['en', en]] as const) {
        const label = `${over.status}/${over.reason}/${locale}`
        const { container } = render(withStore(store(over, locale), <StoreStatusBanner />))
        const notice = screen.getByRole('status')
        // Sin título no hay elemento de título; con él, exactamente su texto. La frase de hoy va siempre en su propio elemento.
        expect(notice.querySelector('.avq-o-notice__title')?.textContent ?? null, label).toBe(title)
        expect(notice.querySelector('.avq-o-notice__body > span:not(.avq-o-notice__title)')?.textContent, label).toBe(sentence)
        expect(container.querySelector('svg[aria-hidden="true"]'), `${label} ícono`).not.toBeNull()
        cleanup()
      }
    }
  })
  it('la tienda abierta no pinta aviso', () => {
    const { container } = render(withStore(store(), <StoreStatusBanner />))
    expect(container.querySelector('.avq-o-notice')).toBeNull()
  })
  it('portada completa sólo en la carta; datos y código llevan la cabecera compacta; el carrito, ninguna (su tarjeta «Recoges en» ya dice quién es); con la ficha abierta, ninguna', async () => {
    const s = store({ brand: brand({ logo: 'https://x/logo.png', heroImageUrl: 'https://x/portada.jpg' }), contact: { address: 'Av. Insurgentes Sur 1234', phone: null } })
    const { container } = app(s)
    expect(container.querySelector('.avq-o-hero__img')).not.toBeNull()
    expect(screen.getByRole('heading', { name: 'Avoqado Full' })).toBeTruthy()
    // La ficha de un producto ocupa el lugar de la tienda: sin encabezado encima.
    await act(async () => { s.productId.value = 'p1' })
    expect(screen.getByRole('region', { name: 'Flautas de pollo' })).toBeTruthy()
    expect(screen.queryByRole('banner')).toBeNull()
    await act(async () => { s.productId.value = null })
    expect(screen.getByRole('banner')).toBeTruthy()
    // El carrito no repite arriba el logo y el nombre que ya trae su tarjeta «Recoges en»: ni portada ni cabecera compacta.
    await act(async () => { s.go('cart') })
    expect(container.querySelector('.avq-o-hero__img')).toBeNull()
    expect(container.querySelector('.avq-o-head')).toBeNull()
    expect(screen.queryByRole('banner')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Avoqado Full' })).toBeNull()
    for (const sc of ['details', 'otp'] as const) {
      await act(async () => { s.go(sc) })
      expect(container.querySelector('.avq-o-hero__img'), sc).toBeNull()
      expect(screen.queryByText(/Para recoger en/), sc).toBeNull()
      expect(screen.queryByRole('heading', { name: 'Avoqado Full' }), sc).toBeNull()
      expect(header().textContent, sc).toBe('Avoqado Full')
      expect(header().querySelector('img')!.getAttribute('src'), sc).toBe('https://x/logo.png')
    }
    // Con el logo roto, la cabecera compacta también cae a las iniciales.
    await act(async () => { s.info.value = infoOf({ venue, brand: brand({ logo: 'https://x/logo.png' }) }) })
    fireEvent.error(header().querySelector('img')!)
    expect(header().querySelector('img')).toBeNull()
    expect(header().querySelector('.avq-o-mark--sm')!.textContent).toBe('AF')
    expect(header().querySelector('.avq-o-mark--sm')!.getAttribute('aria-hidden')).toBe('true')
  })
  it('el aviso global es neutro y «Cerrar» lo quita', () => {
    const s = store(); s.notice.value = 'Aviso de prueba'
    app(s)
    const text = screen.getByText('Aviso de prueba')
    expect(text.closest('.avq-o-notice--neutral')).not.toBeNull()
    expect(text.closest('[role="status"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(s.notice.value).toBeNull()
    expect(screen.queryByText('Aviso de prueba')).toBeNull()
  })
  it('«Tienes un pedido en curso · Ver» es un aviso neutro con su botón', async () => {
    vi.mocked(getTracking).mockResolvedValue({
      orderNumber: '7', status: 'ACCEPTED', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a', items: [], total: 0, paid: false,
      estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null, createdAt: '', canCancel: false,
    })
    const s = store()
    saveLastOrder(s.slug, { trackingToken: 'T'.repeat(32), orderNumber: '7' })
    app(s); await flush()
    const text = screen.getByText('Tienes un pedido en curso')
    expect(text.closest('.avq-o-notice--neutral')).not.toBeNull()
    expect(within(text.closest('[role="status"]') as HTMLElement).getByRole('button', { name: 'Ver' })).toBeTruthy()
  })
})

describe('pedido en curso (lo pinta OrderApp: se ve en TODAS las ramas)', () => {
  const trk = (status: string) => ({
    orderNumber: '7', status, paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a', items: [], total: 0, paid: false,
    estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null, createdAt: '', canCancel: false,
  }) as any
  const withLast = (s: ReturnType<typeof makeStore>) => saveLastOrder(s.slug, { trackingToken: 'T'.repeat(32), orderNumber: '7' })
  const app = (s: ReturnType<typeof makeStore>) => render(withStore(s, <OrderApp />))
  // Tras cambiar de pantalla, la tienda ignora los toques de 400 ms (OrderApp): el reloj de `performance` es falso y la prueba dice cuándo
  // pasó ese tiempo, el que tarda una persona en leer la pantalla nueva antes de tocarla.
  const readsTheScreen = () => act(() => { vi.advanceTimersByTime(400) })
  afterEach(() => { vi.useRealTimers() })
  it('no final: «Tienes un pedido en curso · Ver» lleva al seguimiento', async () => {
    const s = makeStore(infoOf(), menuOf(product())); withLast(s)
    vi.mocked(getTracking).mockResolvedValue(trk('ACCEPTED'))
    app(s); await flush()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
    expect(s.trackingToken.value).toBe('T'.repeat(32))
  })
  it('con el plan vencido (/info 403 PLAN_REQUIRED) igual se ve y lleva al seguimiento', async () => {
    const plan = new ApiError('x', 403, 'PLAN_REQUIRED')
    vi.mocked(getInfo).mockRejectedValue(plan); vi.mocked(getMenu).mockRejectedValue(plan)
    vi.mocked(getTracking).mockResolvedValue(trk('PENDING_ACCEPTANCE'))
    const s = makeStore(null, null); withLast(s)
    app(s); await flush()
    expect(screen.getByText('Este negocio no recibe pedidos en línea por el momento.')).toBeTruthy()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
    expect(s.trackingToken.value).toBe('T'.repeat(32))
  })
  it('W7: desde el seguimiento, «Pedir algo más» carga la carta y deja el aviso «Tienes un pedido en curso · Ver»', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    vi.mocked(getInfo).mockResolvedValue(infoOf()); vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
    vi.mocked(getTracking).mockResolvedValue(trk('ACCEPTED'))
    const s = makeStore(null, null); withLast(s)
    s.trackingToken.value = 'T'.repeat(32); s.go('tracking')
    app(s); await flush()
    expect(getMenu).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
    await flush()
    expect(getMenu).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
    await readsTheScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    expect(s.screen.value).toBe('tracking')
    expect(s.trackingToken.value).toBe('T'.repeat(32))
    s.dispose()
  })
  it('W7: si ese pedido ya terminó, al volver a la carta no queda el aviso', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    vi.mocked(getInfo).mockResolvedValue(infoOf()); vi.mocked(getMenu).mockResolvedValue(menuOf(product()))
    vi.mocked(getTracking).mockResolvedValue(trk('ACCEPTED'))
    const s = makeStore(infoOf(), menuOf(product())); withLast(s)
    app(s); await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Ver' }))
    await flush()
    vi.mocked(getTracking).mockResolvedValue(trk('CANCELLED_BY_STAFF'))
    await readsTheScreen()
    fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
    await flush()
    expect(s.screen.value).toBe('menu')
    expect(screen.queryByText('Tienes un pedido en curso')).toBeNull()
    expect(loadLastOrder(s.slug)).toBeNull()
  })
  it('fase 2: un borrador de tarjeta esperando el pago cuenta como pedido en curso; uno no completado, no', async () => {
    const s = makeStore(infoOf(), menuOf(product())); withLast(s)
    vi.mocked(getTracking).mockResolvedValue(trk('AWAITING_PAYMENT'))
    app(s); await flush()
    expect(screen.getByText('Tienes un pedido en curso')).toBeTruthy()
    expect(loadLastOrder(s.slug)).not.toBeNull()
    cleanup()
    const s2 = makeStore(infoOf(), menuOf(product())); withLast(s2)
    vi.mocked(getTracking).mockResolvedValue(trk('PAYMENT_NOT_COMPLETED'))
    app(s2); await flush()
    expect(screen.queryByText('Tienes un pedido en curso')).toBeNull()
    expect(loadLastOrder(s2.slug)).toBeNull()
  })
  it('final: se olvida sin aviso', async () => {
    const s = makeStore(infoOf(), menuOf(product())); withLast(s)
    vi.mocked(getTracking).mockResolvedValue(trk('COMPLETED'))
    app(s); await flush()
    expect(screen.queryByText('Tienes un pedido en curso')).toBeNull()
    expect(loadLastOrder(s.slug)).toBeNull()
  })
  it('404: se olvida y avisa «No encontramos ese pedido.»', async () => {
    const s = makeStore(infoOf(), menuOf(product())); withLast(s)
    vi.mocked(getTracking).mockRejectedValue(new ApiError('x', 404))
    app(s); await flush()
    expect(loadLastOrder(s.slug)).toBeNull()
    expect(s.notice.value).toBe('No encontramos ese pedido.')
    expect(screen.getByText('No encontramos ese pedido.')).toBeTruthy()
  })
})

describe('ficha de producto: foco y desplazamiento al abrir y al cerrar (spec §11.1 y §12.2)', () => {
  const scrollIntoView = vi.fn()
  beforeEach(() => { Element.prototype.scrollIntoView = scrollIntoView })
  afterEach(() => { delete (Element.prototype as any).scrollIntoView; vi.restoreAllMocks() })

  // Flautas de pollo (p1) y Tostadas (p2).
  const two = () => menuOf(product(), product({ id: 'p2', name: 'Tostadas', description: null, price: 60 }))
  const row = (name: string) => screen.getByRole('button', { name: `Agregar ${name}` }) as HTMLButtonElement
  const closeX = () => fireEvent.click(screen.getByRole('button', { name: 'Cerrar y volver al menú' }))
  // jsdom no maqueta: la prueba decide el `top` de cada elemento en la ventana (0 si no dice nada).
  const place = (topOf: (el: Element) => number | undefined) =>
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = topOf(this) ?? 0
      return { top, bottom: top + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })

  it('al abrir, el foco va al título del producto; Escape o la X cierran y el foco vuelve a la fila del mismo producto', () => {
    const s = makeStore(infoOf(), two())
    show(s)
    fireEvent.click(row('Tostadas'))
    const title = screen.getByRole('heading', { name: 'Tostadas' })
    expect(document.activeElement).toBe(title)
    expect(title.getAttribute('tabindex')).toBe('-1')
    // Escape dentro de la vista la cierra y no sigue de largo (no cierra también, por ejemplo, un <dialog> del sitio).
    const outside = vi.fn()
    document.addEventListener('keydown', outside)
    expect(fireEvent.keyDown(title, { key: 'Escape' })).toBe(false)
    document.removeEventListener('keydown', outside)
    expect(outside).not.toHaveBeenCalled()
    expect(s.productId.value).toBeNull()
    expect(document.activeElement).toBe(row('Tostadas'))
    expect(row('Tostadas').dataset.productId).toBe('p2')
    // Con la X.
    fireEvent.click(row('Flautas de pollo'))
    closeX()
    expect(document.activeElement).toBe(row('Flautas de pollo'))
    // Y con «Agregar».
    fireEvent.click(row('Tostadas'))
    fireEvent.click(screen.getByRole('button', { name: /^Agregar/ }))
    expect(s.cart.value).toHaveLength(1)
    expect(document.activeElement).toBe(row('Tostadas'))
  })
  it('si la fila ya no existe (la carta recargada ya no trae el producto), el foco va al buscador', async () => {
    const s = makeStore(infoOf(), two())
    show(s)
    fireEvent.click(row('Tostadas'))
    await act(async () => { s.menu.value = menuOf(product()) })
    expect(s.productId.value).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('searchbox'))
  })
  it('al abrir: foco al título con preventScroll; scrollIntoView SÓLO si la ficha empieza arriba de la ventana o el título queda abajo (getBoundingClientRect simulado), sobre la ficha y nunca sobre el host', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    let sheetTop = 0
    let titleTop = 120
    place(el => (el.matches('.avq-o-sheet') ? sheetTop : el.matches('.avq-o-sheet__title') ? titleTop : undefined))
    const host = document.body.appendChild(document.createElement('div'))
    render(withStore(makeStore(infoOf(), two()), <MenuScreen />), { container: host })
    const opened = () => {
      const title = screen.getByRole('heading', { name: 'Tostadas' })
      const i = focus.mock.contexts.lastIndexOf(title)
      expect(i).toBeGreaterThanOrEqual(0)
      expect(focus.mock.calls[i][0]).toEqual({ preventScroll: true })
      return screen.getByRole('region', { name: 'Tostadas' })
    }
    // A la vista: no se mueve nada.
    fireEvent.click(row('Tostadas'))
    opened()
    expect(scrollIntoView).not.toHaveBeenCalled()
    closeX()
    // La ficha empieza ARRIBA de la ventana aunque el título se vea (pasa tras un scroll corto, porque la portada se oculta
    // al abrir): la X y la foto quedarían fuera, así que sube SÓLO la ficha, a su inicio.
    sheetTop = -150
    titleTop = 100
    fireEvent.click(row('Tostadas'))
    const sheet = opened()
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView.mock.contexts[0]).toBe(sheet)
    expect(scrollIntoView.mock.calls[0][0]).toEqual({ block: 'start' })
    closeX()
    // El título queda ABAJO de la ventana: igual.
    sheetTop = innerHeight - 100
    titleTop = innerHeight + 10
    fireEvent.click(row('Tostadas'))
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
    expect(scrollIntoView.mock.contexts[1]).toBe(opened())
    expect(scrollIntoView.mock.contexts).not.toContain(host)
  })
  it('si la ficha la cierra el sistema (el producto desapareció) con el foco fuera de ella, no se mueve nada', async () => {
    const s = makeStore(infoOf(), two())
    show(s)
    fireEvent.click(row('Tostadas'))
    const elsewhere = document.body.appendChild(document.createElement('input'))
    elsewhere.focus()
    await act(async () => { s.menu.value = menuOf(product()) })
    expect(s.productId.value).toBeNull()
    expect(document.activeElement).toBe(elsewhere)
    expect(scrollIntoView).not.toHaveBeenCalled()
    elsewhere.remove()
  })
  it('dentro de la sombra de <avoqado-order> («¿el foco estaba en la ficha?» se lee en shadowRoot.activeElement): vuelve a la fila', () => {
    const host = document.body.appendChild(document.createElement('div'))
    const mount = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('div'))
    render(withStore(makeStore(infoOf(), two()), <MenuScreen />), { container: mount })
    const q = within(mount)
    fireEvent.click(q.getByRole('button', { name: 'Agregar Tostadas' }))
    // Desde el documento sólo se ve el host: document.activeElement no sirve para saber si el foco estaba en la ficha.
    expect(document.activeElement).toBe(host)
    fireEvent.click(q.getByRole('button', { name: 'Cerrar y volver al menú' }))
    expect(host.shadowRoot!.activeElement).toBe(q.getByRole('button', { name: 'Agregar Tostadas' }))
    host.remove()
  })
  it('si la fila ya no existe, el buscador sigue la regla de la fila (foco sin desplazar; se centra sólo si no está a la vista); sin buscador, nada', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    let searchTop = 100
    place(el => (el.matches('.avq-o-search > input') ? searchTop : undefined))
    const s = makeStore(infoOf(), two())
    show(s)
    const reopenAndDrop = async (menu: ReturnType<typeof menuOf>) => {
      await act(async () => { s.menu.value = two() })
      fireEvent.click(row('Tostadas'))
      await act(async () => { s.menu.value = menu })
    }
    // A la vista: foco sin desplazar.
    await reopenAndDrop(menuOf(product()))
    const search = screen.getByRole('searchbox')
    expect(document.activeElement).toBe(search)
    expect(focus.mock.calls[focus.mock.contexts.lastIndexOf(search)][0]).toEqual({ preventScroll: true })
    expect(scrollIntoView).not.toHaveBeenCalled()
    // Fuera de la vista: se centra el buscador, y nada más.
    searchTop = -300
    await reopenAndDrop(menuOf(product()))
    expect(scrollIntoView.mock.contexts).toEqual([screen.getByRole('searchbox')])
    expect(scrollIntoView.mock.calls[0][0]).toEqual({ block: 'center' })
    // Sin buscador (la carta recargada quedó vacía): no se hace nada.
    searchTop = 100
    scrollIntoView.mockClear()
    await reopenAndDrop({ generatedAt: '', truncated: false, categories: [] })
    expect(s.productId.value).toBeNull()
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.body)
  })
  it('al cerrar: foco a la fila con preventScroll; scrollIntoView({block:"center"}) sólo si la fila no está a la vista', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    let rowTop = 200
    place(el => ((el as HTMLElement).dataset?.productId === 'p2' ? rowTop : undefined))
    show(makeStore(infoOf(), two()))
    const closed = () => {
      const r = row('Tostadas')
      expect(document.activeElement).toBe(r)
      expect(focus.mock.calls[focus.mock.contexts.lastIndexOf(r)][0]).toEqual({ preventScroll: true })
      return r
    }
    // A la vista: el foco vuelve sin desplazar nada.
    fireEvent.click(row('Tostadas'))
    closeX()
    closed()
    expect(scrollIntoView).not.toHaveBeenCalled()
    // Fuera de la vista (abajo y arriba): se centra esa fila, y nada más.
    for (const top of [innerHeight + 300, -500]) {
      rowTop = top
      scrollIntoView.mockClear()
      fireEvent.click(row('Tostadas'))
      closeX()
      const r = closed()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(r)
      expect(scrollIntoView.mock.calls[0][0]).toEqual({ block: 'center' })
    }
    // Asomada a medias por abajo: tampoco está a la vista (su foco quedaría cortado).
    rowTop = innerHeight - 10
    scrollIntoView.mockClear()
    fireEvent.click(row('Tostadas'))
    closeX()
    expect(scrollIntoView.mock.contexts).toEqual([row('Tostadas')])
  })
  it('al cerrar, una fila que acaba debajo del borde de arriba de la barra del carrito (que vuelve al cerrar) no está a la vista: se centra', () => {
    const barTop = innerHeight - 82 // la barra pegajosa: 24 px del borde de abajo, 58 de alto
    let rowTop = 0
    place(el => (el.matches('.avq-o-bar') ? barTop : (el as HTMLElement).dataset?.productId === 'p2' ? rowTop : undefined))
    show(makeStore(infoOf(), two()))
    // «Agregar» cierra la ficha y aparece la barra: la fila (40 px) termina 18 px debajo del borde de arriba de la barra, con su
    // anillo de foco tapado aunque quede dentro de la ventana.
    rowTop = barTop - 22
    fireEvent.click(row('Tostadas'))
    fireEvent.click(screen.getByRole('button', { name: /^Agregar/ }))
    expect(document.activeElement).toBe(row('Tostadas'))
    expect(scrollIntoView.mock.contexts).toEqual([row('Tostadas')])
    expect(scrollIntoView.mock.calls[0][0]).toEqual({ block: 'center' })
    // Terminando justo en el borde de la barra sí se ve completa: no se mueve nada.
    rowTop = barTop - 40
    scrollIntoView.mockClear()
    fireEvent.click(row('Tostadas'))
    closeX()
    expect(document.activeElement).toBe(row('Tostadas'))
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})

describe('«Nadie»: avisos del menú', () => {
  const nadie = (over: Partial<StoreInfo> = {}) => makeStore(infoOf({ requiresAcceptance: false, ...over }), menuOf(product()))

  it('abierta: «Paga en caja para que lo preparen» con los 30 min; en «Mi equipo» no sale', () => {
    show(nadie())
    expect(screen.getByText('Paga en caja para que lo preparen')).toBeTruthy()
    expect(screen.getByText('Después de pedir tienes 30 min para pasar a pagar.')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf({ requiresAcceptance: true }), menuOf(product())))
    expect(screen.queryByText('Paga en caja para que lo preparen')).toBeNull()
  })

  it('ronda 1 M6: con la tarjeta en línea, el aviso dice que se paga en línea o en caja; sin ella, como hoy', () => {
    show(nadie({ paymentModes: { payAtPickup: true, cardOnline: true } }))
    expect(screen.getByText('Paga en línea con tarjeta o en caja para que lo preparen')).toBeTruthy()
    expect(screen.queryByText('Paga en caja para que lo preparen')).toBeNull()
    cleanup()
    show(nadie({ paymentModes: { payAtPickup: true, cardOnline: false } }))
    expect(screen.getByText('Paga en caja para que lo preparen')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf({ requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } }), menuOf(product()), 'en'))
    expect(screen.getByText('Pay online by card or at the counter so they prepare it')).toBeTruthy()
  })

  it('W8: con la tarjeta en línea, el texto dice cuándo se cobra la tarjeta y deja los 30 min para la caja; sin ella, como hoy', () => {
    show(nadie({ paymentModes: { payAtPickup: true, cardOnline: true } }))
    expect(screen.getByText('Con tarjeta, se cobra cuando el negocio abra tu pedido. En caja, tienes 30 min para pasar a pagar.')).toBeTruthy()
    expect(screen.queryByText('Después de pedir tienes 30 min para pasar a pagar.')).toBeNull()
    cleanup()
    show(nadie({ paymentModes: { payAtPickup: true, cardOnline: false } }))
    expect(screen.getByText('Después de pedir tienes 30 min para pasar a pagar.')).toBeTruthy()
    cleanup()
    show(makeStore(infoOf({ requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } }), menuOf(product()), 'en'))
    expect(screen.getByText("By card, you're charged when the business opens your order. At the counter, you have 30 min to come and pay.")).toBeTruthy()
    expect(screen.queryByText('After ordering you have 30 min to come and pay.')).toBeNull()
  })

  it('el chip dice «Pagas en caja» (D661: «En línea o en caja» con la tarjeta) en lugar del de pagar al recoger o tarjeta', () => {
    render(withStore(nadie(), <OrderApp />))
    expect(screen.getByText('Pagas en caja')).toBeTruthy()
    expect(screen.queryByText('Tarjeta o al recoger')).toBeNull()
    cleanup()
    render(withStore(nadie({ paymentModes: { payAtPickup: true, cardOnline: true } }), <OrderApp />))
    expect(screen.getByText('En línea o en caja')).toBeTruthy()
    expect(screen.queryByText('Tarjeta o al recoger')).toBeNull()
  })

  it('hz:be9ff982:D1: la tarjeta que se cobra ahora y se prepara al llegar también se anuncia, abierta sin caja que conteste o cerrada', () => {
    const tarjetaAlLlegar = { valeHasta: new Date(Date.now() + 3_600_000).toISOString(), abrimos: null }
    render(withStore(nadie({ paymentModes: { payAtPickup: true, cardOnline: false }, tarjetaAlLlegar }), <OrderApp />))
    expect(screen.getByText('En línea o en caja')).toBeTruthy()
    expect(screen.getByText('Paga en caja para que lo preparen')).toBeTruthy()
    expect(screen.getByText('Después de pedir tienes 30 min para pasar a pagar. Con tarjeta pagas ahora y se prepara cuando llegues.')).toBeTruthy()
    cleanup()
    const cerrada = { status: 'CLOSED' as const, alLlegar: { permitido: true as const, abrimos: null, valeHasta: tarjetaAlLlegar.valeHasta } }
    render(withStore(nadie({ ...cerrada, tarjetaAlLlegar }), <OrderApp />))
    expect(screen.getByText('En línea o en caja')).toBeTruthy()
    expect(screen.queryByText('Pagas al llegar')).toBeNull()
    cleanup()
    render(withStore(nadie(cerrada), <OrderApp />)) // sin la oferta, como hoy
    expect(screen.getByText('Pagas al llegar')).toBeTruthy()
  })

  it('sin aparato que cobre folios: chip «No está recibiendo pedidos ahora», «Pide directo en caja» y se puede ver el menú', () => {
    const s = nadie({ status: 'OFFLINE', reason: 'NO_DEVICE' })
    render(withStore(s, <OrderApp />))
    expect(screen.getByText('No está recibiendo pedidos ahora')).toBeTruthy()
    expect(screen.getByText('Pide directo en caja')).toBeTruthy()
    expect(screen.getByText('Puedes ver el menú, pero ahorita no se puede pedir por aquí.')).toBeTruthy()
    expect(screen.getByText('Flautas de pollo')).toBeTruthy()
  })

  it('último pedido (cerrada por R56 pero con cierre futuro) dice a qué hora cierran', () => {
    const closesAt = new Date(Date.now() + 5 * 60_000).toISOString()
    show(nadie({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', closesAt }))
    expect(screen.getByText(/^Ya no recibimos pedidos para pagar en caja hoy · cerramos a las \d{1,2}:\d{2}$/)).toBeTruthy()
  })

  describe('W5: aviso de cierre cercano', () => {
    const inMin = (m: number) => new Date(Date.now() + m * 60_000).toISOString()
    it('abierta y cierra en menos de 30 min: «Cerramos a las HH:MM» y su frase, junto al aviso de caja', () => {
      show(nadie({ closesAt: inMin(20) }))
      expect(screen.getByText(/^Cerramos a las \d{1,2}:\d{2}$/)).toBeTruthy()
      expect(screen.getByText('Si no pasas a pagar antes, tu pedido se cancela.')).toBeTruthy()
      expect(screen.getByText('Paga en caja para que lo preparen')).toBeTruthy()
    })
    it('a 30 min o más, o sin cierre, no sale', () => {
      show(nadie({ closesAt: inMin(31) }))
      expect(screen.queryByText(/^Cerramos a las/)).toBeNull()
      cleanup()
      show(nadie({ closesAt: null }))
      expect(screen.queryByText(/^Cerramos a las/)).toBeNull()
    })
    it('en los últimos 10 min manda sólo el mensaje de «ya no recibimos» (sin el aviso de cierre)', () => {
      show(nadie({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', closesAt: inMin(8) }))
      expect(screen.getByText(/^Ya no recibimos pedidos para pagar en caja hoy/)).toBeTruthy()
      expect(screen.queryByText(/^Cerramos a las/)).toBeNull()
    })
    it('«Mi equipo» no lo muestra', () => {
      show(makeStore(infoOf({ requiresAcceptance: true, closesAt: inMin(20) }), menuOf(product())))
      expect(screen.queryByText(/^Cerramos a las/)).toBeNull()
    })
    it('en inglés', () => {
      show(makeStore(infoOf({ requiresAcceptance: false, closesAt: inMin(20) }), menuOf(product()), 'en'))
      expect(screen.getByText(/^We close at \d{1,2}:\d{2}/)).toBeTruthy()
      expect(screen.getByText("If you don't come to pay before then, your order is cancelled.")).toBeTruthy()
    })
  })

  it('cerrada de verdad (sin cierre futuro) conserva el texto de siempre', () => {
    show(nadie({ status: 'CLOSED', reason: 'OUTSIDE_HOURS', closesAt: null }))
    expect(screen.getByText('Cerrado ahora.')).toBeTruthy()
  })
})

describe('paquetes en la carta', () => {
  // Como los manda el SERVIDOR: los precios en TEXTO (un Decimal en JSON). Entran a la tienda por `leerMenu`, como en `getMenu`.
  const clase = { id: 'pc', productId: 'pc', product: { id: 'pc', name: 'Clase', type: 'CLASS', price: '200' } }
  const pk = (id: string, name: string, price: string, quantity: number, unlimited = false) =>
    ({ id, name, price, currency: 'MXN', items: [{ ...clase, id: `i-${id}`, quantity, ...(unlimited ? { unlimited: true } : {}) }] })
  const paquetes = [pk('cpU', 'Ilimitado mensual', '2500', 99999, true), pk('cp10', '10 clases', '1500', 10), pk('cp1', 'Clase suelta', '200', 1)]
  const carta = (): Menu => leerMenu({ ...menuOf(product()), paquetes })
  const nadie = () => infoOf({ requiresAcceptance: false })
  const conPaquetes = (conSesion = false, menu: Menu = carta()) => {
    const s = makeStore(nadie(), menu)
    checkoutOf(s).conSesion.value = conSesion
    return s
  }
  const sesion = { token: 'tok-1', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '+525544422262' },
    contactos: [{ tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }] }

  it('«Paquetes» sale al final, con su pestaña y en el orden de ordenarPaquetes, sólo si la carta trae paquetes', () => {
    show(conPaquetes())
    const tabs = screen.getAllByRole('link').map(a => a.textContent)
    expect(tabs).toEqual(['Antojitos', 'Paquetes'])
    const titulos = screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)
    expect(titulos).toEqual(['Antojitos', 'Paquetes'])
    const filas = Array.from(document.querySelectorAll('.avq-o-section:last-of-type .avq-o-row__name')).map(n => n.textContent)
    expect(filas).toEqual(['Clase suelta', '10 clases', 'Ilimitado mensual'])
    expect(screen.getByText('$150 por sesión')).toBeTruthy()
    expect(screen.getAllByText(/por sesión/)).toHaveLength(1) // ni el de una sesión ni el ilimitado repiten el precio
    cleanup()
    show(conPaquetes(false, menuOf(product())))
    expect(screen.queryByText('Paquetes')).toBeNull()
    cleanup()
    show(conPaquetes(false, { ...menuOf(product()), paquetes: [] }))
    expect(screen.queryByText('Paquetes')).toBeNull()
  })

  it('hz:cf6cbc51:D5: el que sirve para varias clases dice para cuáles; los demás salen como siempre', () => {
    const yoga = pk('cpY', '8 de yoga', '1600', 8)
    const covers = ['Hatha', 'Yin'].map(name => ({ id: name, name, type: 'CLASS' }))
    const menu = leerMenu({ ...menuOf(product()), paquetes: [...paquetes, { ...yoga, items: yoga.items.map(i => ({ ...i, covers })) }] })
    show(conPaquetes(false, menu))
    expect(screen.getByRole('button', { name: 'Agregar 8 de yoga' }).textContent).toContain('Sirve para Hatha y Yin')
    expect(screen.getAllByText(/Sirve para/)).toHaveLength(1)
  })

  it('con sesión, «Agregar» pone el paquete en el carrito y se queda en la carta; un doble toque deja un solo renglón', () => {
    const s = conPaquetes(true)
    show(s)
    const agregar = screen.getByRole('button', { name: 'Agregar 10 clases' })
    fireEvent.click(agregar)
    fireEvent.click(agregar)
    expect(s.cart.value).toMatchObject([{ kind: 'pack', creditPackId: 'cp10', name: '10 clases', unitPrice: 1500, quantity: 1 }])
    expect(s.screen.value).toBe('menu')
    expect(screen.getByText('En tu pedido')).toBeTruthy()
  })

  it('B1: agregar el paquete y un producto y recargar la página: los dos siguen en el carrito, con su precio', () => {
    const s = conPaquetes(true)
    show(s)
    fireEvent.click(screen.getByRole('button', { name: 'Agregar 10 clases' }))
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Flautas de pollo' }))
    fireEvent.click(screen.getByRole('button', { name: /^Agregar \$85/ }))
    // La recarga: sólo queda lo de sessionStorage (la memoria del módulo es por negocio).
    sessionStorage.setItem('avq_order_cart:recargado-b1', sessionStorage.getItem(`avq_order_cart:${s.slug}`)!)
    expect(loadCart('recargado-b1')).toMatchObject([{ kind: 'pack', creditPackId: 'cp10', unitPrice: 1500 }, { productId: 'p1', unitPrice: 85 }])
  })

  it('T27a: con la tienda sólo en «Al llegar», «Agregar» del paquete está apagado y la tarjeta dice por qué; sin eso, nada cambia', () => {
    const alLlegar = infoOf({ status: 'CLOSED', requiresAcceptance: false, alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() } })
    const s = makeStore(alLlegar, carta())
    checkoutOf(s).conSesion.value = true
    show(s)
    const agregar = screen.getByRole('button', { name: 'Agregar 10 clases' }) as HTMLButtonElement
    expect(agregar.disabled).toBe(true)
    expect(screen.getByText('Un pedido con paquete no se guarda para después: pídelo ahora y paga en la caja.')).toBeTruthy()
    fireEvent.click(agregar)
    expect(s.cart.value).toEqual([])
    cleanup()
    show(conPaquetes(true)) // abierta: sin tarjeta y con el botón vivo
    expect((screen.getByRole('button', { name: 'Agregar 10 clases' }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByText(/no se guarda para después/)).toBeNull()
  })

  it('T27a: con 50 renglones, «Agregar» el paquete no lo agrega y dice lo mismo que la ficha; con el paquete ya en el carrito no estorba', () => {
    const s = conPaquetes(true)
    s.cart.value = Array.from({ length: 50 }, (_, i) => ({ lineId: `l${i}`, productId: `p${i}`, name: `P${i}`, unitPrice: 1, quantity: 1, modifiers: [], note: null }))
    show(s)
    fireEvent.click(screen.getByRole('button', { name: 'Agregar 10 clases' }))
    expect(s.cart.value).toHaveLength(50)
    expect(s.cart.value.some(l => l.kind === 'pack')).toBe(false)
    expect(s.notice.value).toBe('Tu pedido llegó al máximo de 50 productos distintos')
    expect(s.screen.value).toBe('menu')
  })

  it('«Agregar» sin sesión lleva a «Entrar» y al volver el paquete está en el carrito', () => {
    const s = conPaquetes(false)
    show(s)
    fireEvent.click(screen.getByRole('button', { name: 'Agregar 10 clases' }))
    expect(s.screen.value).toBe('entrar')
    expect(s.cart.value).toHaveLength(1)
    act(() => { entroEnLaTienda(s, sesion as any) })
    expect(s.screen.value).toBe('cart')
    expect(s.cart.value).toMatchObject([{ kind: 'pack', creditPackId: 'cp10' }])
  })

  it('con el paquete ya en el carrito, abrir la ficha de un producto y agregarlo → dos renglones y la barra dice 2', () => {
    const s = conPaquetes(true)
    show(s)
    fireEvent.click(screen.getByRole('button', { name: 'Agregar 10 clases' }))
    fireEvent.click(screen.getByRole('button', { name: 'Agregar Flautas de pollo' }))
    fireEvent.click(screen.getByRole('button', { name: /^Agregar \$85/ }))
    expect(s.cart.value).toHaveLength(2)
    expect(screen.getByRole('button', { name: /^Ver pedido: 2 productos/ })).toBeTruthy()
  })

  it('con la tienda no abierta, los paquetes no se pueden agregar', () => {
    const s = makeStore(infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE', requiresAcceptance: false }), carta())
    show(s)
    expect((screen.getByText('10 clases').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('una búsqueda también filtra los paquetes por nombre', () => {
    show(conPaquetes())
    fireEvent.input(screen.getByRole('searchbox'), { target: { value: 'ilimitado' } })
    expect(screen.getByText('Ilimitado mensual')).toBeTruthy()
    expect(screen.queryByText('10 clases')).toBeNull()
    expect(screen.queryByText('Flautas de pollo')).toBeNull()
  })
})
