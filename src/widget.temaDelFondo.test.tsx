import { act } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import paginaDelRecuadro from '../public/embed.html?raw'

// hz:dfe25992:D19 — con «auto» la letra se elige por el fondo donde está pegado el widget, no por el modo del aparato.
const { pendingModule } = vi.hoisted(() => ({
  pendingModule: async (load: () => Promise<any>) =>
    Object.fromEntries(Object.entries(await load()).map(([k, v]) => [k, typeof v === 'function' && !/^[A-Z]/.test(k) ? vi.fn(() => new Promise(() => {})) : v])),
}))
vi.mock('./api/booking', () => pendingModule(() => vi.importActual('./api/booking')))
vi.mock('./api/venueChat', () => pendingModule(() => vi.importActual('./api/venueChat')))
import './widget'
import { acentoLegible } from './order/components/theme'

async function pegar(etiqueta: string, theme: string | null, donde: Node = document.body) {
  const el = document.createElement(etiqueta)
  el.setAttribute('venue', 'negocio-a')
  if (theme) el.setAttribute('theme', theme)
  await act(async () => { donde.appendChild(el) })
  return el
}
const temaDe = (el: Element) => el.shadowRoot!.querySelector('.avq-root')!.getAttribute('data-avq-theme')
/** Una caja dentro de otra, de afuera hacia adentro; regresa la de adentro. */
function cajas(...fondos: string[]) {
  let en: HTMLElement = document.body
  for (const f of fondos) {
    const d = document.createElement('div')
    d.style.background = f
    en.appendChild(d)
    en = d
  }
  return en
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(async () => {
  await act(async () => { document.body.innerHTML = '' })
  document.body.removeAttribute('style')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('theme="auto" sigue al fondo real', () => {
  it.each(['avoqado-booking', 'avoqado-portal', 'avoqado-book-button'])('%s: sitio blanco o sin fondo ⇒ claro; sitio negro ⇒ oscuro', async etiqueta => {
    expect(temaDe(await pegar(etiqueta, 'auto'))).toBe('light')
    document.body.innerHTML = ''
    document.body.style.background = '#fff'
    expect(temaDe(await pegar(etiqueta, 'auto'))).toBe('light')
    document.body.innerHTML = ''
    document.body.style.background = '#000'
    expect(temaDe(await pegar(etiqueta, 'auto'))).toBe('dark')
  })

  it.each(['avoqado-booking', 'avoqado-portal'])('%s con la marca negra: en un sitio negro sus letras y botones se aclaran; en uno blanco siguen negros', async etiqueta => {
    const acento = async (fondo: string) => {
      document.body.innerHTML = ''; document.body.style.background = fondo
      const el = await pegar(etiqueta, 'auto')
      await act(async () => { el.setAttribute('accent-color', '#000000') })
      return (el.shadowRoot!.querySelector('.avq-root') as HTMLElement).style.getPropertyValue('--avq-accent')
    }
    expect(await acento('#000')).toBe(acentoLegible('#000000', true))
    expect(await acento('#fff')).toBe('#000000')
  })

  it('y «Mi cuenta», «Reservar» y «HOY» van con la letra normal sólo en el sitio negro', async () => {
    const letra = async (fondo: string) => {
      document.body.innerHTML = ''; document.body.style.background = fondo
      const el = await pegar('avoqado-booking', 'auto')
      await act(async () => { el.setAttribute('accent-color', '#000000') })
      return (el.shadowRoot!.querySelector('.avq-root') as HTMLElement).style.getPropertyValue('--avq-accent-letra')
    }
    expect(await letra('#000')).toBe('var(--avq-fg)')
    expect(await letra('#fff')).toBe('')
  })

  it('manda la tarjeta donde está, no el fondo del sitio', async () => {
    document.body.style.background = '#000'
    expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('#fff', 'transparent')))).toBe('light')
    document.body.innerHTML = ''
    document.body.style.background = '#fff'
    expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('#1a2b3c', 'transparent')))).toBe('dark')
  })

  it('un velo casi transparente no cuenta como negro ni como blanco: se suma a lo que tiene debajo', async () => {
    document.body.style.background = '#fff'
    expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('rgba(0, 0, 0, 0.04)')))).toBe('light')
    document.body.innerHTML = ''
    document.body.style.background = '#000'
    expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('rgba(255, 255, 255, 0.08)')))).toBe('dark')
  })

  it('cruza shadow roots: el sitio lo metió dentro de otro componente', async () => {
    const afuera = cajas('#111')
    const sombra = afuera.attachShadow({ mode: 'open' })
    expect(temaDe(await pegar('avoqado-booking', 'auto', sombra))).toBe('dark')
  })

  it('entiende los colores que el navegador no regresa como rgb()', async () => {
    const caja = cajas('#fff')
    const real = window.getComputedStyle
    let color = ''
    vi.spyOn(window, 'getComputedStyle').mockImplementation((e, p) => (e === caja ? ({ backgroundColor: color } as CSSStyleDeclaration) : real(e, p)))
    const el = await pegar('avoqado-booking', 'auto', caja)
    for (const [c, tema] of [
      ['oklch(0.21 0.034 264.665)', 'dark'], ['oklch(0.985 0.002 247.839)', 'light'], ['oklab(0.21 -0.004 -0.03)', 'dark'],
      ['lab(8.1 0.2 -11.9)', 'dark'], ['lab(98.2 -0.2 -0.7)', 'light'],
      ['color(srgb 0.05 0.05 0.1)', 'dark'], ['color(display-p3 0.95 0.95 0.95)', 'light'], ['oklch(0.21 0.034 264.665 / 0.03)', 'light'],
    ]) {
      color = c
      await act(async () => { vi.advanceTimersByTime(1000) })
      expect([c, temaDe(el)]).toEqual([c, tema])
    }
  })

  it('sobre una foto o un degradado no se sabe si es clara: como antes, según el aparato', async () => {
    const aparato = (oscuro: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: oscuro && q.includes('dark'), addEventListener() {}, removeEventListener() {} }))
    for (const [oscuro, tema] of [[true, 'dark'], [false, 'light']] as const) {
      aparato(oscuro)
      expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('#fff', 'url(noche.jpg)', 'transparent')))).toBe(tema)
      document.body.innerHTML = ''
      // Con color debajo de la foto (o de una textura), o en una tarjeta encima, sí se sabe.
      expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('#000', '#fff url(papel.png)')))).toBe('light')
      document.body.innerHTML = ''
      expect(temaDe(await pegar('avoqado-booking', 'auto', cajas('url(noche.jpg)', '#fff')))).toBe('light')
      document.body.innerHTML = ''
    }
    vi.unstubAllGlobals()
  })

  it('si el sitio cambia su fondo ya pegado (el aparato pasó a oscuro, un botón del sitio), la letra lo sigue', async () => {
    document.body.style.background = '#fff'
    const el = await pegar('avoqado-booking', 'auto')
    expect(temaDe(el)).toBe('light')
    document.body.style.background = '#0b0b0b'
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(temaDe(el)).toBe('dark')
  })

  it('con el tema elegido (o sin tema: claro) el fondo no opina', async () => {
    document.body.style.background = '#000'
    expect(temaDe(await pegar('avoqado-booking', 'light'))).toBe('light')
    document.body.innerHTML = ''
    expect(temaDe(await pegar('avoqado-booking', null))).toBe('light')
    document.body.innerHTML = ''
    document.body.style.background = '#fff'
    expect(temaDe(await pegar('avoqado-booking', 'dark'))).toBe('dark')
  })
})

describe('embed.html: el fondo del recuadro sigue a `theme`', () => {
  // El script del <head> tal cual, sobre la hoja oscura tal cual: su `media` dice cuándo se pinta oscuro.
  const cuandoOscuro = (query: string) => {
    const pagina = new DOMParser().parseFromString(paginaDelRecuadro, 'text/html')
    const script = pagina.querySelector('head script')?.textContent ?? ''
    new Function('document', 'window', script)(pagina, { location: { search: query } })
    const hoja = pagina.querySelector('style#oscuro')
    expect(hoja?.textContent).toContain('--bg: #0f0f10')
    return hoja!.getAttribute('media')
  }
  it('«Oscuro» siempre; «Claro» o sin tema nunca; «Automático», según el aparato', () => {
    expect(cuandoOscuro('?venue=a&theme=dark')).toBe('all')
    expect(cuandoOscuro('?venue=a&theme=light')).toBe('not all')
    expect(cuandoOscuro('?venue=a')).toBe('not all')
    expect(cuandoOscuro('?venue=a&theme=auto')).toBe('(prefers-color-scheme: dark)')
  })
})
