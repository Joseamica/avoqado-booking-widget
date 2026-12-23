// hz:05efe1a4:D4: con internet lento, la clienta toca «Mi cuenta» en la barra de book.avoqado.io antes de que el widget pueda oírla y
// el toque se perdía. Corre el script de la página tal cual y luego registra el widget, en el orden de la vida real.
import { act } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import paginaHospedada from '../public/index.html?raw'
import * as state from './state/booking'
import './App' // ya compilado: el `import('./widget')` de la primera prueba sólo registra el elemento

const { pendingModule } = vi.hoisted(() => ({
  pendingModule: async (load: () => Promise<any>) =>
    Object.fromEntries(Object.entries(await load()).map(([k, v]) => [k, typeof v === 'function' && !/^[A-Z]/.test(k) ? vi.fn(() => new Promise(() => {})) : v])),
}))
vi.mock('./api/booking', () => pendingModule(() => vi.importActual('./api/booking')))
vi.mock('./api/venueChat', () => pendingModule(() => vi.importActual('./api/venueChat')))

type Widget = HTMLElement & { showAccount(): void; showCreditPacks(): void; showManageBooking(secreto: string): void }
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
/** Lo que el widget le avisa a la barra de la página. */
const vistas: string[] = []
const anota = (e: Event) => { vistas.push((e as CustomEvent).detail.vista) }
const vista = () => vistas[vistas.length - 1]

/** El widget recién puesto en la página: `alMontar` corre antes de que BookingFlow oiga. */
async function montar(alMontar: (el: Widget) => void) {
  const el = document.createElement('avoqado-booking') as Widget
  el.setAttribute('venue', 'estudio'); el.setAttribute('flow-type', 'classes'); el.setAttribute('show-identity', 'true')
  await act(async () => { document.body.appendChild(el); alMontar(el) })
  await flush()
  return el
}

beforeEach(() => { vistas.length = 0; state.manageSecret.value = null; state.step.value = 0; document.addEventListener('avoqado:vista', anota) })
afterEach(async () => {
  document.removeEventListener('avoqado:vista', anota)
  await act(async () => { document.body.innerHTML = '' })
  vi.unstubAllGlobals()
})

describe('lo que se pide antes de que el widget oiga', () => {
  it('«Mi cuenta» de la barra antes de que llegue widget.js: abre la cuenta al llegar', async () => { // va primero: después el elemento ya está registrado
    const [, cuerpo] = /<body[^>]*>([\s\S]*?)<\/body>/.exec(paginaHospedada)!
    const [, guion] = /<script>([\s\S]*?)<\/script>/.exec(paginaHospedada)!
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    window.history.replaceState({}, '', '/estudio/classes')
    document.body.innerHTML = cuerpo.replace(/<script[\s\S]*?<\/script>/g, '')
    new Function(guion)()
    expect(customElements.get('avoqado-booking')).toBeUndefined()
    document.getElementById('bottombar-account')!.click()
    await act(async () => { await import('./widget') }); await flush()
    expect(vista()).toBe('cuenta')
    expect(document.getElementById('bottombar-account')!.classList.contains('is-active')).toBe(true)
  }, 30_000)

  it('cuenta el último: «Mi cuenta» y luego «Paquetes» abre «Paquetes», y al revés', async () => {
    await montar(el => { el.showAccount(); el.showCreditPacks() })
    expect(vista()).toBe('paquetes')
    await act(async () => { document.body.innerHTML = '' })
    await montar(el => { el.showCreditPacks(); el.showAccount() })
    expect(vista()).toBe('cuenta')
  })

  it('una reservación pedida antes de montar también se abre', async () => {
    await montar(el => el.showManageBooking('secreto-1'))
    expect(state.manageSecret.value).toBe('secreto-1')
  })

  it('se atiende una sola vez: cerrada la cuenta, cambiar un atributo o volver a montar no la reabre', async () => {
    const el = await montar(x => x.showAccount())
    expect(vista()).toBe('cuenta')
    await act(async () => { state.showPortal.value = false })
    await act(async () => { el.setAttribute('theme', 'dark'); el.setAttribute('venue', 'otro-estudio') }); await flush()
    expect(vista()).toBe('reserva')
    await act(async () => { document.body.innerHTML = '' })
    await montar(() => {})
    expect(vista()).toBe('reserva')
  })

  it('ya montado, se atiende en el momento; y quien nunca pide nada ve la reserva', async () => {
    const el = await montar(() => {})
    expect(vista()).toBe('reserva')
    await act(async () => { el.showAccount() })
    expect(vista()).toBe('cuenta')
  })
})
