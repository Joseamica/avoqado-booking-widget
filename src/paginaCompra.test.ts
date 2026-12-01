// La página de la compra del kiosco (book.avoqado.io/<negocio>/compra?s=<sesión de Stripe>). El id de la sesión es la llave de la
// compra y no puede quedarse en la barra. La quita el script del <head> (`avq-llave-de-compra`), antes de cualquier petición; el
// carril `compra` del script de abajo monta <avoqado-compra> (el elemento real de widget.ts). Esta prueba corre LOS DOS scripts
// tal cual, en el jsdom de vitest y con un `fetch` falso.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import paginaHospedada from '../public/index.html?raw'
import './widget'

type RespuestaFalsa = { ok: boolean; status: number; json: () => Promise<unknown> }
const fetchMock = vi.fn<(url: string) => Promise<RespuestaFalsa>>()
/** La barra de direcciones en el momento de cada petición. */
let barraAlPedir: string[] = []

const SIN_COMENTARIOS = paginaHospedada.replace(/<!--[\s\S]*?-->/g, '')
const ETIQUETA_DE_LA_LLAVE = '<script id="avq-llave-de-compra">'
function scriptDeLaLlave(): string {
  const m = /<script id="avq-llave-de-compra">([\s\S]*?)<\/script>/.exec(paginaHospedada)
  if (!m) throw new Error('no encontré el script de la llave en el <head> de public/index.html')
  return m[1]
}
function scriptDeLaPagina(): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(paginaHospedada)
  if (!m) throw new Error('no encontré el <script> en línea de public/index.html')
  return m[1]
}
/** Una carga de la página en la entrada actual del historial: memoria y cuerpo nuevos, el historial y la pestaña se quedan. */
function cargar() {
  document.body.innerHTML = '<nav id="topnav" hidden></nav><button id="textus-fab"></button><main id="mount"></main>'
  delete (window as { __avqLlaveDeCompra?: string }).__avqLlaveDeCompra
  new Function(scriptDeLaLlave())()
  new Function(scriptDeLaPagina())()
}
/** El orden de la página real: primero el <head>, luego el script del cuerpo. */
function abrir(url: string) {
  window.history.replaceState({}, '', url)
  cargar()
}
/** Lo que el regreso de Stripe hace en la misma pestaña: una entrada nueva del historial. */
function navegarA(url: string) {
  window.history.pushState(null, '', url)
  cargar()
}
const atras = () => new Promise<void>(resolve => {
  window.addEventListener('popstate', () => resolve(), { once: true })
  window.history.back()
})
const elemento = () => document.querySelector('avoqado-compra')
const ultimaPolitica = () => {
  const metas = document.head.querySelectorAll('meta[name="referrer"]')
  return metas[metas.length - 1]?.getAttribute('content')
}

beforeEach(() => {
  document.head.querySelectorAll('meta[name="referrer"]').forEach(m => m.remove())
  document.body.innerHTML = '<nav id="topnav" hidden></nav><button id="textus-fab"></button><main id="mount"></main>'
  sessionStorage.clear()
  delete (window as { __avqLlaveDeCompra?: string }).__avqLlaveDeCompra
  barraAlPedir = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => {
    barraAlPedir.push(window.location.href)
    return { ok: true, status: 200, json: async () => ({ status: 'OPEN' }) }
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  document.body.innerHTML = '' // desmonta el elemento: corta sus consultas
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('página de la compra del kiosco', () => {
  it('#12: en el HTML nada que pida algo (ícono, estilo, logotipo, script) va antes del script de la llave', () => {
    const head = /<head>([\s\S]*?)<\/head>/.exec(SIN_COMENTARIOS)![1]
    const inicio = head.indexOf(ETIQUETA_DE_LA_LLAVE)
    expect(inicio).toBeGreaterThan(-1)
    // Antes, sólo la codificación y la política de Referer de siempre (ninguna pide nada).
    expect(head.slice(0, inicio).match(/<[a-z][^>]*>/gi)).toEqual([
      '<meta charset="UTF-8">',
      '<meta name="referrer" content="strict-origin-when-cross-origin">',
    ])
    // Después, ninguna otra política de Referer que pise el `no-referrer` que pone el script.
    expect(head.slice(head.indexOf('</script>', inicio)).match(/<meta[^>]*name="referrer"/i)).toBeNull()
    // En todo el documento, la primera etiqueta que pide algo va después.
    const primeraPeticion = SIN_COMENTARIOS.search(/<(link|img|iframe|video|audio|source|object|embed)\b|<script[^>]*\bsrc=|url\(/i)
    expect(primeraPeticion).toBeGreaterThan(SIN_COMENTARIOS.indexOf(ETIQUETA_DE_LA_LLAVE))
  })

  it('el script del <head> guarda la llave, la quita de la barra y apaga el Referer; ninguna petición sale con ella', async () => {
    window.history.replaceState({ previo: 'x' }, '', '/un-estudio/compra?s=cs_test_llave123&utm_source=kiosco')
    new Function(scriptDeLaLlave())()
    expect(window.location.pathname + window.location.search).toBe('/un-estudio/compra?utm_source=kiosco')
    // #21: la llave vive en el estado de ESTA entrada del historial (sin pisar lo que ya tenía); la pestaña sólo la respalda.
    expect(window.history.state).toEqual({ previo: 'x', avqCompra: 'cs_test_llave123' })
    expect(sessionStorage.getItem('avq_compra:un-estudio:cs_test_llave123')).not.toBeNull()
    expect(ultimaPolitica()).toBe('no-referrer')
    expect(fetchMock).not.toHaveBeenCalled()

    new Function(scriptDeLaPagina())()
    expect(document.getElementById('textus-fab')!.style.display).toBe('none')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toContain('/venues/un-estudio/pack-purchase/cs_test_llave123')
    expect(barraAlPedir.every(h => !h.includes('cs_test'))).toBe(true)
    expect(elemento()!.shadowRoot!.textContent).toContain('Confirmando tu pago…')
  })

  it('con el almacenamiento bloqueado, la llave igual sale de la barra y sirve en esta carga', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('SecurityError') })
    abrir('/un-estudio/compra?s=cs_test_sin_almacen')
    expect(window.location.search).toBe('')
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_sin_almacen')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })

  it('#21: dos compras de la misma sucursal en la pestaña; «atrás» a la primera y recargar ⇒ la primera, no la segunda', async () => {
    abrir('/un-estudio/compra?s=cs_test_uno')
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_uno')
    navegarA('/un-estudio/compra?s=cs_test_dos')
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_dos')
    await atras()
    expect(window.location.search).toBe('') // las dos entradas tienen la misma dirección: sólo el estado las distingue
    // Las cargas anteriores también pidieron: sólo cuentan las peticiones de ESTA recarga (su orden de llegada no es fijo).
    const antesDeRecargar = fetchMock.mock.calls.length
    cargar() // recargar
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_uno')
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.slice(antesDeRecargar).some(c => String(c[0]).includes('/pack-purchase/cs_test_uno'))).toBe(true),
    )
    // Y hacia adelante, la segunda.
    await new Promise<void>(resolve => {
      window.addEventListener('popstate', () => resolve(), { once: true })
      window.history.forward()
    })
    cargar()
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_dos')
  })

  it('#21: el estado de la entrada manda sobre el respaldo de la pestaña', () => {
    sessionStorage.setItem('avq_compra:un-estudio:cs_test_otra', '1')
    window.history.replaceState({ avqCompra: 'cs_test_de_esta_entrada' }, '', '/un-estudio/compra')
    cargar()
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_de_esta_entrada')
  })

  it('#21: sin estado y con dos compras de la sucursal guardadas, no adivina cuál', async () => {
    sessionStorage.setItem('avq_compra:un-estudio:cs_test_uno', '1')
    sessionStorage.setItem('avq_compra:un-estudio:cs_test_dos', '1')
    abrir('/un-estudio/compra')
    expect(elemento()!.hasAttribute('sesion')).toBe(false)
    await vi.waitFor(() => expect(elemento()!.shadowRoot!.textContent).toContain('Este enlace ya no está disponible'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('al recargar sin estado en la entrada (ya sin ?s=) toma la llave del almacenamiento de la pestaña, también sin Referer', async () => {
    sessionStorage.setItem('avq_compra:un-estudio:cs_test_guardada', '1')
    abrir('/un-estudio/compra')
    expect(ultimaPolitica()).toBe('no-referrer')
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_guardada')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toContain('/pack-purchase/cs_test_guardada')
  })

  it('la llave de un negocio no sirve en la página de otro', async () => {
    sessionStorage.setItem('avq_compra:otro-estudio:cs_test_ajena', '1')
    abrir('/un-estudio/compra')
    expect(elemento()!.hasAttribute('sesion')).toBe(false)
    await vi.waitFor(() => expect(elemento()!.shadowRoot!.textContent).toContain('Este enlace ya no está disponible'))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('en otras rutas el script del <head> no toca nada', () => {
    window.history.replaceState({}, '', '/un-estudio/classes?s=algo-del-sitio')
    new Function(scriptDeLaLlave())()
    expect(window.location.search).toBe('?s=algo-del-sitio')
    expect(ultimaPolitica()).toBeUndefined()
    expect(sessionStorage.length).toBe(0)
  })
})
