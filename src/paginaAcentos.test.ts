// hz:dfe25992:D23: un negocio con acento o ñ en su liga («café-tostado»). El navegador entrega la barra codificada
// («caf%C3%A9-tostado») y la página la pasaba así: las llamadas la codificaban otra vez («caf%25C3%25A9») y el SERVIDOR no
// encontraba el negocio. Corre los scripts de public/index.html tal cual, como paginaTarjeta.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pagina from '../public/index.html?raw'

const CODIFICADO = 'caf%C3%A9-%C3%B1and%C3%BA'
const NEGOCIO = 'café-ñandú'
const cuerpo = /<body[^>]*>([\s\S]*?)<\/body>/.exec(pagina)![1].replace(/<script[\s\S]*?<\/script>/g, '')
const llave = /<script id="avq-llave-de-compra">([\s\S]*?)<\/script>/.exec(pagina)![1]
const script = /<script>([\s\S]*?)<\/script>/.exec(pagina)![1]
const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => ({}) }))

async function abrir(url: string) {
  document.body.className = ''
  document.body.innerHTML = cuerpo
  window.history.replaceState(null, '', url)
  new Function(llave)()
  new Function(script)()
  for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0))
}
const venue = (etiqueta: string) => document.querySelector(etiqueta)!.getAttribute('venue')
const barra = () => window.location.pathname + window.location.search

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  delete (window as { __avqLlaveDeCompra?: string }).__avqLlaveDeCompra
  vi.unstubAllGlobals()
})

describe('un negocio con acento o ñ en su liga', () => {
  it('tienda: recibe el nombre legible y, al crear el pedido y al volver al menú, la barra conserva la liga del negocio', async () => {
    await abrir(`/${CODIFICADO}?app=order`)
    expect(venue('avoqado-order')).toBe(NEGOCIO)
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:pedido-creado', { detail: { trackingToken: 'T1' } }))
    expect(barra()).toBe(`/${CODIFICADO}/pedido/T1?app=order`)
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:menu-abierto')) // «Pedir algo más» (hz:16b4e757:D4)
    expect(barra()).toBe(`/${CODIFICADO}?app=order`)
  })

  it('reservas: el widget lo recibe legible, las ligas de la página sirven y elegir el mismo flujo no agrega una entrada', async () => {
    await abrir(`/${CODIFICADO}/classes`)
    expect(venue('avoqado-booking')).toBe(NEGOCIO)
    expect(document.getElementById('nav-venue-name')!.textContent).toBe('Café ñandú')
    expect((document.getElementById('nav-brand') as HTMLAnchorElement).pathname).toBe(`/${CODIFICADO}`)
    const largo = window.history.length
    const navegar = (flow: string) =>
      document.querySelector('avoqado-booking')!.dispatchEvent(new CustomEvent('avoqado:navigate', { detail: { flow } }))
    navegar('classes')
    expect(window.history.length).toBe(largo)
    navegar('appointments')
    expect(barra()).toBe(`/${CODIFICADO}/appointments`)
  })

  it('tarjeta de sellos y llegada con QR: la llamada lleva el nombre codificado una sola vez', async () => {
    await abrir(`/${CODIFICADO}/tarjeta`)
    localStorage.setItem(`avq_customer_token:${NEGOCIO}`, 'tok')
    await abrir(`/${CODIFICADO}/checkin/reto1#secret=abc`)
    const urls = fetchMock.mock.calls.map(c => c[0])
    expect(urls.some(u => u.includes(`/venues/${CODIFICADO}/stamp-card`))).toBe(true)
    expect(urls.some(u => u.includes(`/venues/${CODIFICADO}/customer/checkin/reto1`))).toBe(true)
    expect(urls.join(' ')).not.toContain('%25')
  })

  it('compra del kiosco: sin historial ni memoria, la encuentra en el respaldo de la pestaña', async () => {
    await abrir(`/${CODIFICADO}/compra?s=cs_1`)
    expect(venue('avoqado-compra')).toBe(NEGOCIO)
    delete (window as { __avqLlaveDeCompra?: string }).__avqLlaveDeCompra
    await abrir(`/${CODIFICADO}/compra`)
    expect(document.querySelector('avoqado-compra')!.getAttribute('sesion')).toBe('cs_1')
  })

  // El nombre va sin codificar en muchas rutas de src/api/booking.ts: uno que al decodificarse cambie la ruta se queda como venía.
  it.each(['a%2F..%2F..%2Fadmin', 'a%5C..%5Cb', '%252e%252e', 'a%3Fx', 'a%23x', '.%09.', '%3Cimg%3E', 'caf%E9'])(
    'un nombre que cambiaría la ruta, o mal codificado, no se decodifica: %s',
    async raro => {
      await abrir(`/${raro}?app=order`)
      expect(venue('avoqado-order')).toBe(raro)
    },
  )
})
