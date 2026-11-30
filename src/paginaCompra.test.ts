// La página de la compra del kiosco (book.avoqado.io/<negocio>/compra?s=<sesión de Stripe>). El carril vive en el script en
// línea de public/index.html y monta <avoqado-compra> (el elemento real de widget.ts). Esta prueba corre ESE script tal cual, en
// el jsdom de vitest y con un `fetch` falso: el id de la sesión es la llave de la compra y no puede quedarse en la barra.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import paginaHospedada from '../public/index.html?raw'
import './widget'

type RespuestaFalsa = { ok: boolean; status: number; json: () => Promise<unknown> }
const fetchMock = vi.fn<(url: string) => Promise<RespuestaFalsa>>()
/** La barra de direcciones en el momento de cada petición. */
let barraAlPedir: string[] = []

function scriptDeLaPagina(): string {
  const m = /<script>([\s\S]*?)<\/script>/.exec(paginaHospedada)
  if (!m) throw new Error('no encontré el <script> en línea de public/index.html')
  return m[1]
}
const elemento = () => document.querySelector('avoqado-compra')

beforeEach(() => {
  document.head.querySelectorAll('meta[name="referrer"]').forEach(m => m.remove())
  document.body.innerHTML = '<nav id="topnav" hidden></nav><button id="textus-fab"></button><main id="mount"></main>'
  sessionStorage.clear()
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
})

describe('página de la compra del kiosco', () => {
  it('guarda la llave, la quita de la barra ANTES de la primera petición y apaga el Referer', async () => {
    window.history.replaceState({}, '', '/un-estudio/compra?s=cs_test_llave123&utm_source=kiosco')
    new Function(scriptDeLaPagina())()
    expect(window.location.pathname + window.location.search).toBe('/un-estudio/compra?utm_source=kiosco')
    expect(sessionStorage.getItem('avq_compra:un-estudio')).toBe('cs_test_llave123')
    const metas = document.head.querySelectorAll('meta[name="referrer"]')
    expect(metas[metas.length - 1].getAttribute('content')).toBe('no-referrer')
    expect(document.getElementById('textus-fab')!.style.display).toBe('none')

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toContain('/venues/un-estudio/pack-purchase/cs_test_llave123')
    expect(barraAlPedir.length).toBeGreaterThan(0)
    expect(barraAlPedir.every(h => !h.includes('cs_test'))).toBe(true)
    expect(elemento()!.shadowRoot!.textContent).toContain('Confirmando tu pago…')
  })

  it('al recargar (ya sin ?s=) toma la llave del almacenamiento de la pestaña', async () => {
    sessionStorage.setItem('avq_compra:un-estudio', 'cs_test_guardada')
    window.history.replaceState({}, '', '/un-estudio/compra')
    new Function(scriptDeLaPagina())()
    expect(elemento()!.getAttribute('sesion')).toBe('cs_test_guardada')
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toContain('/pack-purchase/cs_test_guardada')
  })

  it('la llave de un negocio no sirve en la página de otro', async () => {
    sessionStorage.setItem('avq_compra:otro-estudio', 'cs_test_ajena')
    window.history.replaceState({}, '', '/un-estudio/compra')
    new Function(scriptDeLaPagina())()
    expect(elemento()!.hasAttribute('sesion')).toBe(false)
    await vi.waitFor(() => expect(elemento()!.shadowRoot!.textContent).toContain('Este enlace ya no está disponible'))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
