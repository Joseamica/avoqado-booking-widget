// hz:a71fa74a:D12: al tocar en el recuadro se abre la página del negocio. Con internet lento widget.js tarda unos segundos, y «Cargando…» se
// quitaba a los 600 ms: quedaba en blanco, sin decir nada. Corre el script en línea de cada página tal cual, sin que widget.js llegue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import hospedada from '../public/index.html?raw'
import pegada from '../public/embed.html?raw'

async function abre(pagina: string, ruta: string) {
  const cuerpo = /<body[^>]*>([\s\S]*?)<\/body>/.exec(pagina)![1]
  document.body.innerHTML = cuerpo.replace(/<script[\s\S]*?<\/script>/g, '')
  window.history.replaceState({}, '', ruta)
  new Function(/<script>([\s\S]*?)<\/script>/.exec(cuerpo)![1])()
  await vi.advanceTimersByTimeAsync(5000)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe.each([
  ['la página del negocio', hospedada, '/estudio-prueba/classes?clase=c1'],
  ['el recuadro', pegada, '/embed?venue=estudio-prueba'],
])('%s, mientras baja widget.js', (_, pagina, ruta) => {
  it('dice «Cargando», dentro del widget: al pintarse, él mismo lo tapa', async () => {
    await abre(pagina, ruta)
    const widget = document.querySelector('avoqado-booking')!
    expect(widget.textContent).toMatch(/^\s*Cargando/)
    widget.attachShadow({ mode: 'open' })
    expect(document.querySelectorAll('.loading')).toHaveLength(1) // ninguno afuera, a la vista
  })

  it('en inglés dice «Loading»', async () => {
    await abre(pagina, `${ruta}&locale=en`)
    expect(document.querySelector('avoqado-booking')!.textContent).toMatch(/^\s*Loading/)
  })
})
