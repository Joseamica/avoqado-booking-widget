// hz:dfe25992:D26: la tienda pegada en un recuadro (iframe) en el sitio del negocio. La página de pago no abre ahí dentro: tocar algo de la
// carta abre la página de la tienda ya en eso, y ahí se arma y se paga el pedido.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', async () => ({
  ...(await vi.importActual<typeof import('./api')>('./api')), getInfo: vi.fn(), getMenu: vi.fn(), getTracking: vi.fn(), quote: vi.fn(),
}))
import pagina from '../../public/index.html?raw'
import '../widget'
import { getInfo, getMenu } from './api'
import { OrderApp } from './components/OrderApp'
import { infoOf, makeStore, menuOf, product, withStore } from './components/testKit'
import type { StoreInfo } from './types'

const PAQUETE = {
  id: 'pk1', name: 'Paquete 8', description: null, price: 900, currency: 'MXN', validityDays: 30,
  items: [{ id: 'i1', quantity: 8, unlimited: false, product: { id: 'c1', name: 'Reformer', price: 250 } }],
} as any
const carta = () => ({ ...menuOf(product(), product({ id: 'p2', name: 'Agua', soldOut: true })), paquetes: [PAQUETE] })
const abrir = vi.fn()
const enUnIframe = () => vi.stubGlobal('self', {})
let hora = Date.parse('2026-12-25T18:00:00Z')

beforeEach(() => {
  sessionStorage.clear(); localStorage.clear(); document.body.innerHTML = ''
  vi.spyOn(Date, 'now').mockReturnValue((hora += 60_000)) // el candado del doble toque es de toda la página
  Element.prototype.scrollIntoView = vi.fn()
  abrir.mockReset().mockReturnValue({}); vi.stubGlobal('open', abrir)
  vi.mocked(getMenu).mockResolvedValue(carta())
  vi.mocked(getInfo).mockResolvedValue(infoOf())
})
afterEach(() => { cleanup(); document.body.innerHTML = ''; vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('dentro del recuadro', () => {
  const monta = (locale: 'es' | 'en' = 'es') => {
    const store = makeStore(infoOf(), carta(), locale)
    render(withStore(store, <OrderApp />))
    return store
  }

  it.each([
    ['un producto', /Flautas de pollo/, 'p1'],
    ['un agotado', 'Agua', 'p2'],
    ['un paquete', /Paquete 8/, 'pk1'],
    ['«Entrar»', 'Entrar', 'cuenta'],
  ])('tocar %s abre la página de la tienda ya en eso, y adentro no cambia nada', (_, nombre, que) => {
    enUnIframe()
    const store = monta()
    fireEvent.click(screen.getByRole('button', { name: nombre }))
    expect(abrir).toHaveBeenCalledOnce()
    expect(abrir).toHaveBeenCalledWith(`https://pedidos.avoqado.io/${store.slug}?abrir=${que}`, '_blank')
    expect([store.productId.value, store.screen.value, store.cart.value]).toEqual([null, 'menu', []])
  })

  it('en inglés, la página abre en inglés', () => {
    enUnIframe()
    const store = monta('en')
    fireEvent.click(screen.getByRole('button', { name: /Flautas de pollo/ }))
    expect(abrir).toHaveBeenCalledWith(`https://pedidos.avoqado.io/${store.slug}?abrir=p1&locale=en`, '_blank')
  })

  it('si el sitio no deja abrir nada, sigue adentro como siempre', () => {
    enUnIframe()
    abrir.mockReturnValue(null)
    vi.stubGlobal('top', { get location() { throw new DOMException('no', 'SecurityError') } })
    const store = monta()
    fireEvent.click(screen.getByRole('button', { name: /Flautas de pollo/ }))
    expect(store.productId.value).toBe('p1')
  })

  it('con el código directo en la página, o en la suya, no abre nada', () => {
    const store = monta()
    fireEvent.click(screen.getByRole('button', { name: /Flautas de pollo/ }))
    expect(abrir).not.toHaveBeenCalled()
    expect(store.productId.value).toBe('p1')
  })
})

describe('la página de la tienda, al llegar del recuadro', () => {
  const llega = async (url: string, info: StoreInfo = infoOf()) => {
    vi.mocked(getInfo).mockResolvedValue(info)
    document.body.innerHTML = '<header id="topnav"></header><button id="textus-fab"></button><main id="mount"></main><div id="footer"></div>'
    window.history.replaceState({}, '', url)
    new Function(/<script>([\s\S]*?)<\/script>/.exec(pagina)![1])()
    const el = document.querySelector('avoqado-order')!
    await waitFor(() => expect(el.shadowRoot!.textContent).toMatch(/Flautas/))
    return { el, titulo: () => el.shadowRoot!.querySelector('.avq-o-sheet__title')?.textContent, texto: () => el.shadowRoot!.textContent! }
  }

  it('abre la ficha del producto, y ni la barra ni el elemento lo recuerdan', async () => {
    const { el, titulo } = await llega('/flautas?app=order&abrir=p1&canal=qr')
    await waitFor(() => expect(titulo()).toBe('Flautas de pollo'))
    expect(location.search).toBe('?app=order&canal=qr')
    expect(el.hasAttribute('abrir')).toBe(false)
  })

  it('agrega el paquete y pide entrar, igual que tocarlo ahí', async () => {
    const { el } = await llega('/flautas2?app=order&abrir=pk1')
    await waitFor(() => expect(el.shadowRoot!.querySelector('.avq-o-entrar')).toBeTruthy())
    expect(sessionStorage.length + localStorage.length).toBeGreaterThan(0)
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).toContain('pk1')
  })

  it('«cuenta» abre la cuenta', async () => {
    const { el } = await llega('/flautas3?app=order&abrir=cuenta')
    expect(el.shadowRoot!.querySelector('.avq-o-entrar')).toBeTruthy()
  })

  it.each([
    ['ya no está en la carta', '/flautas4?app=order&abrir=otro', infoOf()],
    ['la tienda cerró', '/flautas5?app=order&abrir=p1', infoOf({ status: 'CLOSED' })],
  ])('si %s, se queda en la carta', async (_, url, info) => {
    const { titulo, texto } = await llega(url, info)
    await waitFor(() => expect(texto()).toContain('Antojitos'))
    expect(titulo()).toBeUndefined()
  })
})
