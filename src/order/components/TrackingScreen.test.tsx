import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, getTracking: vi.fn(), resolveOrder: vi.fn(), cancelOrder: vi.fn(), abandonPayment: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn() }
})
import { ApiError, abandonPayment, cancelOrder, getTracking, resolveOrder } from '../api'
import { nav } from '../checkout'
import { TrackingScreen } from './TrackingScreen'
import { createOrderT } from '../i18n'
import { STORE_CSS } from './theme'
import { infoOf, makeStore, withStore } from './testKit'
import { saveLastOrder } from '../session'
import { abrirIntento, anotarPedido, cerrarIntento } from '../attempt'
import type { CreateOrderBody, GuardadoVista, OnlineOrderStatus, StoreInfo, Tracking, TrackingResponse } from '../types'

let visibility = 'visible'
beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear() // el abandono pendiente vive ahí (fix ronda 1)
  window.history.replaceState({}, '', '/') // el widget nunca escribe la URL (fix ronda 3): se revisa que siga igual
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.mocked(getTracking).mockReset()
  vi.mocked(cancelOrder).mockReset()
  vi.mocked(abandonPayment).mockReset()
})
afterEach(() => { cleanup(); vi.useRealTimers() })

const tr = (over: Partial<Tracking> = {}): Tracking => ({
  orderNumber: '42', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Flautas', venueSlug: 'a',
  items: [{ name: 'Flautas de pollo', quantity: 2, note: null, modifiers: [{ name: 'Crema', quantity: 1 }] }],
  total: 170, paid: false, estimatedReadyAt: null, acceptDeadlineAt: '2026-10-17T19:05:00Z', rejectReason: null,
  createdAt: '2026-10-17T19:00:00Z', canCancel: true, venueTimezone: 'America/Mexico_City',
  venueContact: { address: 'Calle 1, Coyoacán', phone: '555 123 4567' }, ...over,
})
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function show(t: Tracking | ApiError, locale: 'es' | 'en' = 'es') {
  if (t instanceof ApiError) vi.mocked(getTracking).mockRejectedValue(t)
  else vi.mocked(getTracking).mockResolvedValue(t)
  const s = makeStore(null, null, locale)
  s.trackingToken.value = 'T'.repeat(32)
  s.go('tracking')
  render(withStore(s, <TrackingScreen />))
  await flush()
  return s
}
const progress = () => screen.queryByRole('list', { name: 'Avance del pedido' })

describe('sondeo', () => {
  it('sondea cada 10 s, y para en un estado final', async () => {
    const s = await show(tr())
    expect(getTracking).toHaveBeenCalledTimes(1)
    expect(getTracking).toHaveBeenCalledWith(s.slug, 'T'.repeat(32))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'COMPLETED', canCancel: false }))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('heading', { name: 'Entregado' })).toBeTruthy()
    expect(screen.getByText('¡Gracias!')).toBeTruthy()
  })
  it('con la pestaña oculta no sondea; al volver a verse, refresca', async () => {
    await show(tr())
    visibility = 'hidden'
    await tick(40_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    visibility = 'visible'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(2)
  })
  it('un fallo de red conserva lo último y avisa', async () => {
    await show(tr())
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    expect(screen.getByText('Sin conexión; reintentando…')).toBeTruthy()
    expect(screen.getByText(/Esperando que el negocio acepte/)).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(tr())
    await tick(10_000)
    expect(screen.queryByText('Sin conexión; reintentando…')).toBeNull()
  })
  it('un 500 no es «Sin conexión»: «No pudimos actualizar tu pedido; reintentando…» y sigue sondeando', async () => {
    await show(new ApiError('x', 500))
    expect(screen.getByText('No pudimos actualizar tu pedido; reintentando…')).toBeTruthy()
    expect(screen.queryByText('Sin conexión; reintentando…')).toBeNull()
    vi.mocked(getTracking).mockResolvedValue(tr())
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockRejectedValue(new ApiError('x', 503))
    await tick(10_000)
    expect(screen.getByText('No pudimos actualizar tu pedido; reintentando…')).toBeTruthy()
    expect(screen.getByText(/Esperando que el negocio acepte/)).toBeTruthy()
  })
  it('404: «No encontramos ese pedido.» y no sigue sondeando', async () => {
    await show(new ApiError('x', 404))
    expect(screen.getByText('No encontramos ese pedido.')).toBeTruthy()
    await tick(30_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
  })
  it('«Sin conexión; reintentando…» y «No pudimos actualizar…» son avisos ámbar (sin red es un estado normal), nunca rojos', async () => {
    await show(tr())
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    expect(screen.getByText('Sin conexión; reintentando…').closest('.avq-o-notice')!.classList.contains('avq-o-notice--warn')).toBe(true)
    vi.mocked(getTracking).mockRejectedValue(new ApiError('x', 500))
    await tick(10_000)
    expect(screen.getByText('No pudimos actualizar tu pedido; reintentando…').closest('.avq-o-notice')!.classList.contains('avq-o-notice--warn')).toBe(true)
    expect(document.querySelector('.avq-o-notice--error')).toBeNull()
  })
})

describe('textos por estado', () => {
  // Estados en curso y entregado: titular nuevo, su línea de hora (o ninguna) y el paso actual.
  const positives: [string, OnlineOrderStatus, Partial<Tracking>, string, string | null, string][] = [
    ['PENDING_ACCEPTANCE', 'PENDING_ACCEPTANCE', {}, 'Esperando que el negocio acepte', 'Tiene hasta las 13:05 para aceptarlo.', 'Recibido'],
    ['ACCEPTED con hora', 'ACCEPTED', { estimatedReadyAt: '2026-10-17T19:30:00Z', canCancel: false }, 'Lo están preparando', 'Estará listo como a las 13:30.', 'Preparando'],
    ['ACCEPTED sin hora', 'ACCEPTED', { canCancel: false }, 'Lo están preparando', null, 'Preparando'],
    ['READY', 'READY', { canCancel: false }, '¡Listo para recoger!', 'Pasa al mostrador con tu folio.', 'Listo'],
    ['COMPLETED', 'COMPLETED', { canCancel: false }, 'Entregado', '¡Gracias!', 'Entregado'],
  ]
  for (const [label, status, over, head, sub, step] of positives)
    it(label, async () => {
      await show(tr({ status, ...over }))
      const title = screen.getByRole('heading', { name: head })
      expect(title.parentElement!.querySelector('p')?.textContent ?? null).toBe(sub)
      expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe(step)
    })
  // Rechazado, vencido y cancelado: la frase de hoy, literal.
  const cases: [OnlineOrderStatus, Partial<Tracking>, string][] = [
    ['REJECTED', { rejectReason: 'OUT_OF_ITEMS', canCancel: false }, 'El negocio no pudo aceptar tu pedido: Sin existencias. No se te cobró nada.'],
    ['EXPIRED', { canCancel: false }, 'El negocio no contestó a tiempo. No se te cobró nada.'],
    ['CANCELLED_BY_CUSTOMER', { canCancel: false }, 'Cancelaste tu pedido.'],
    ['CANCELLED_BY_STAFF', { canCancel: false }, 'El negocio canceló tu pedido.'],
  ]
  for (const [status, over, text] of cases)
    it(status, async () => {
      await show(tr({ status, ...over }))
      expect(screen.getByText(text)).toBeTruthy()
    })

  it('ACCEPTED con ETA: titular «Lo están preparando», «Estará listo como a las 14:35», paso «Preparando» con aria-current', async () => {
    await show(tr({ status: 'ACCEPTED', estimatedReadyAt: '2026-10-17T20:35:00Z', canCancel: false }))
    expect(screen.getByRole('heading', { name: 'Lo están preparando' })).toBeTruthy()
    expect(screen.getByText('Estará listo como a las 14:35.')).toBeTruthy()
    const list = progress()!
    expect(list.tagName).toBe('OL') // una secuencia real, en orden
    expect(list.getAttribute('role')).toBe('list') // Safari quita la semántica de lista con list-style:none
    const steps = within(list).getAllByRole('listitem')
    expect(steps.map(s => s.textContent)).toEqual(['Recibido', 'Preparando', 'Listo', 'Entregado'])
    expect(steps.map(s => s.getAttribute('aria-current'))).toEqual([null, 'step', null, null])
    // Las barras del avance (con el acento) llegan hasta el paso actual.
    expect(steps.map(s => s.classList.contains('avq-o-step--done'))).toEqual([true, true, false, false])
  })
  it('rechazado/vencido/cancelado: sin pasos; la frase de hoy literal', async () => {
    const finals: [OnlineOrderStatus, Partial<Tracking>, string][] = [
      ...cases,
      ['REJECTED', { rejectReason: null, canCancel: false }, 'El negocio no pudo aceptar tu pedido. No se te cobró nada.'],
    ]
    for (const [status, over, text] of finals) {
      await show(tr({ status, ...over }))
      expect(screen.getByRole('heading', { name: text })).toBeTruthy()
      expect(progress()).toBeNull()
      // El folio sigue (sirve si llaman al restaurante), pero no se dice que lo digan al recoger: no hay nada que recoger.
      expect(screen.getByText('42')).toBeTruthy()
      expect(screen.queryByText('Dilo en el mostrador al recoger.')).toBeNull()
      cleanup()
    }
  })
  it('un estado que la tienda no conoce: titular neutro, sin «Dilo…» ni «Pagas al recoger»; el folio y los renglones siguen, y sigue sondeando', async () => {
    await show(tr({ status: 'ON_HOLD' as OnlineOrderStatus }))
    expect(screen.getByRole('heading', { name: 'Revisando tu pedido…' })).toBeTruthy()
    expect(screen.queryByText('El negocio canceló tu pedido.')).toBeNull()
    expect(screen.queryByText('Dilo en el mostrador al recoger.')).toBeNull()
    expect(screen.queryByText(/Pagas al recoger/)).toBeNull()
    expect(progress()).toBeNull()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText(/2 × Flautas de pollo/)).toBeTruthy()
    expect(screen.getByText('Total').parentElement!.textContent).toContain('$170')
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
  })
  it('en inglés: titular, línea de hora, pasos y «Your order number»', async () => {
    await show(tr({ status: 'ACCEPTED', estimatedReadyAt: '2026-10-17T20:35:00Z', canCancel: false }), 'en')
    expect(screen.getByRole('heading', { name: "They're preparing it" })).toBeTruthy()
    expect(screen.getByText(/^Ready around 2:35\sPM\.$/)).toBeTruthy()
    const steps = within(screen.getByRole('list', { name: 'Order progress' })).getAllByRole('listitem')
    expect(steps.map(s => s.textContent)).toEqual(['Received', 'Preparing', 'Ready', 'Picked up'])
    expect(steps[1].getAttribute('aria-current')).toBe('step')
    expect(screen.getByText('Your order number')).toBeTruthy()
    expect(screen.getByText('Say it at the counter when you pick up.')).toBeTruthy()
    expect(screen.getByText('VAT included. Pay at pickup.')).toBeTruthy()
  })

  it('no depende de /info: sin info ni menú pinta el pedido completo', async () => {
    await show(tr({ status: 'ACCEPTED', estimatedReadyAt: '2026-10-17T19:30:00Z', canCancel: false }))
    expect(screen.getByRole('heading', { name: 'Lo están preparando' })).toBeTruthy()
    expect(screen.getByText('Tu folio')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText(/2 × Flautas de pollo/)).toBeTruthy()
    expect(screen.getByText(/Crema/)).toBeTruthy()
    expect(screen.getByText('Total').parentElement!.textContent).toContain('$170')
    expect(screen.getByText('IVA incluido. Pagas al recoger.')).toBeTruthy()
    expect(screen.getByText('Calle 1, Coyoacán')).toBeTruthy()
    expect(screen.getByText('555 123 4567')).toBeTruthy()
  })
  it('hz:a5bfc2b4:D1: en $0, mientras «Mi equipo» lo acepta: «No tienes que pagar nada», no «Pagas al recoger»', async () => {
    await show(tr({ status: 'PENDING_ACCEPTANCE', total: 0 }))
    expect(screen.getByText('No tienes que pagar nada')).toBeTruthy()
    expect(screen.queryByText(/Pagas al recoger/)).toBeNull()
    cleanup()
    await show(tr({ status: 'PENDING_ACCEPTANCE', total: 20 }))
    expect(screen.getByText('IVA incluido. Pagas al recoger.')).toBeTruthy()
    expect(screen.queryByText('No tienes que pagar nada')).toBeNull()
  })
  it('W12: cancelado, rechazado o vencido sin cobro no dice «Pagas al recoger»', async () => {
    for (const status of ['CANCELLED_BY_CUSTOMER', 'CANCELLED_BY_STAFF', 'REJECTED', 'EXPIRED'] as const) {
      await show(tr({ status, canCancel: false }))
      expect(screen.getByText('42')).toBeTruthy()
      expect(screen.queryByText(/Pagas al recoger/)).toBeNull()
      cleanup()
    }
  })
  it('pagado dice «Pagado»', async () => {
    await show(tr({ paid: true, status: 'READY', canCancel: false }))
    expect(screen.getByText('Pagado')).toBeTruthy()
  })
  it('sin venueTimezone cae a la de /info', async () => {
    vi.mocked(getTracking).mockResolvedValue(tr({ venueTimezone: undefined, acceptDeadlineAt: '2026-10-17T19:05:00Z' }))
    const s = makeStore({ venue: { slug: 'a', name: 'F', timezone: 'America/Tijuana', currency: 'MXN' } } as any, null)
    s.trackingToken.value = 'T'.repeat(32)
    render(withStore(s, <TrackingScreen />))
    await flush()
    expect(screen.getByText(/hasta las 12:05/)).toBeTruthy()
  })
})

describe('encabezado y ticket', () => {
  it('encabezado chico: las iniciales y el nombre del restaurante, sin depender de /info', async () => {
    await show(tr({ venueName: 'Flautas Coyoacán' }))
    const head = document.querySelector('header.avq-o-head') as HTMLElement
    expect(head.querySelector('.avq-o-mark--sm')!.textContent).toBe('FC')
    expect(within(head).getByText('Flautas Coyoacán')).toBeTruthy()
  })
  it('folio: «Tu folio» y el número en grande; «Dilo en el mostrador al recoger.»', async () => {
    await show(tr({ orderNumber: 'WM9YC' }))
    expect(screen.getByText('Tu folio')).toBeTruthy()
    const n = screen.getByText('WM9YC')
    expect(n.classList.contains('avq-o-ticket__n')).toBe(true) // el folio enorme (Bricolage 800 de 64 px: theme.test)
    expect(screen.getByText('Dilo en el mostrador al recoger.')).toBeTruthy()
    // Arriba el folio; luego la línea punteada con sus muescas; abajo los renglones y el total.
    const ticket = n.closest('.avq-o-ticket') as HTMLElement
    const tear = ticket.querySelector('.avq-o-ticket__tear')!
    expect(tear.getAttribute('aria-hidden')).toBe('true')
    expect(n.compareDocumentPosition(tear) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tear.compareDocumentPosition(within(ticket).getByText(/2 × Flautas de pollo/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tear.compareDocumentPosition(within(ticket).getByText('Total')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(ticket).getByText('IVA incluido. Pagas al recoger.')).toBeTruthy()
  })
  it('sin importe por renglón: cada renglón lleva cantidad, nombre, opciones y nota; abajo el total (spec §11.2)', async () => {
    await show(tr({
      items: [
        { name: 'Hamburguesa Clásica', quantity: 1, note: 'Sin cebolla', modifiers: [{ name: 'Mediano', quantity: 1 }, { name: 'Chipotle Mayo', quantity: 2 }] },
        { name: 'Coca-Cola 600ml', quantity: 2, note: null, modifiers: [] },
      ],
      total: 184,
    }))
    const rows = within(document.querySelector('.avq-o-ticket__lines') as HTMLElement).getAllByRole('listitem')
    expect(rows.map(r => r.textContent)).toEqual(['1 × Hamburguesa ClásicaMediano, Chipotle Mayo ×2Sin cebolla', '2 × Coca-Cola 600ml'])
    for (const r of rows) expect(r.textContent).not.toContain('$')
    expect(screen.getByText('Total').parentElement!.textContent).toBe('Total$184')
  })
})

describe('dónde recoger', () => {
  it('Cómo llegar: href https://www.google.com/maps/search/?api=1&query=<dirección codificada>, target _blank, rel noopener', async () => {
    await show(tr({ venueContact: { address: 'Av. Insurgentes Sur 1234, Col. Del Valle & Co #3', phone: '+52 (55) 1234-5678' } }))
    expect(screen.getByRole('heading', { name: 'Dónde recoger' })).toBeTruthy()
    const go = screen.getByRole('link', { name: 'Cómo llegar' })
    expect(go.getAttribute('href')).toBe('https://www.google.com/maps/search/?api=1&query=Av.%20Insurgentes%20Sur%201234%2C%20Col.%20Del%20Valle%20%26%20Co%20%233')
    expect(go.getAttribute('target')).toBe('_blank')
    expect(go.getAttribute('rel')).toBe('noopener noreferrer')
    expect(screen.getByRole('link', { name: 'Llamar' }).getAttribute('href')).toBe('tel:+525512345678')
  })
  it('sin dirección no hay «Cómo llegar»; sin teléfono no hay «Llamar»; sin ninguno no hay «Dónde recoger»', async () => {
    await show(tr({ venueContact: { address: null, phone: '555 123 4567' } }))
    expect(screen.queryByRole('link', { name: 'Cómo llegar' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Llamar' })).toBeTruthy()
    cleanup()
    await show(tr({ venueContact: { address: 'Calle 1, Coyoacán', phone: null } }))
    expect(screen.getByRole('link', { name: 'Cómo llegar' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Llamar' })).toBeNull()
    cleanup()
    await show(tr({ venueContact: undefined }))
    expect(screen.queryByRole('heading', { name: 'Dónde recoger' })).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})

describe('volver a la carta', () => {
  it('W7: «Pedir algo más» deja el seguimiento y va a la carta', async () => {
    const s = await show(tr({ status: 'ACCEPTED', canCancel: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
    expect(s.trackingToken.value).toBeNull()
    expect(s.screen.value).toBe('menu')
  })
  // Antes (M3) lo ofrecía aunque nunca cargara: así se podía pedir y pagar otra vez un pedido que quizá ya está pagado (hz:be9ff982:D1).
  it('si el seguimiento no ha cargado (falla el servidor), no ofrece «Pedir algo más»; con la primera lectura, sí', async () => {
    const s = await show(new ApiError('x', 500))
    expect(screen.getByText('No pudimos actualizar tu pedido; reintentando…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pedir algo más' })).toBeNull()
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'ACCEPTED', canCancel: false }))
    await tick(10_000)
    fireEvent.click(screen.getByRole('button', { name: 'Pedir algo más' }))
    expect(s.trackingToken.value).toBeNull()
    expect(s.screen.value).toBe('menu')
  })
  it('«Pedir algo más» es el botón secundario, no el del acento', async () => {
    await show(tr({ status: 'ACCEPTED', canCancel: false }))
    const more = screen.getByRole('button', { name: 'Pedir algo más' })
    expect(more.classList.contains('avq-o-btn--neutral')).toBe(true)
    expect(more.classList.contains('avq-o-btn--primary')).toBe(false)
  })
})

describe('cancelar', () => {
  it('sin canCancel no hay botón', async () => {
    await show(tr({ canCancel: false }))
    expect(screen.queryByRole('button', { name: 'Cancelar pedido' })).toBeNull()
  })
  it('pide confirmación, llama UNA vez y refresca', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ status: 'CANCELLED_BY_CUSTOMER' })
    await show(tr())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    expect(cancelOrder).not.toHaveBeenCalled()
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
    const yes = screen.getByRole('button', { name: 'Sí, cancelar' })
    fireEvent.click(yes); fireEvent.click(yes)
    await flush()
    expect(cancelOrder).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Cancelaste tu pedido.')).toBeTruthy()
  })
  it('409 ORDER_STATE_CHANGED: refresca y avisa', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 409, 'ORDER_STATE_CHANGED'))
    await show(tr())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'ACCEPTED', canCancel: false, estimatedReadyAt: '2026-10-17T19:30:00Z' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
    await flush()
    expect(screen.getByText('Tu pedido ya no se puede cancelar.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Lo están preparando' })).toBeTruthy()
  })
  // hz:ac771187:D4: la primera petición lo canceló y la conexión se cortó: el navegador la reenvió solo (409), o ella ve «Sin conexión».
  it('el intento falló pero sí se canceló: sólo «Cancelaste tu pedido.», sin el aviso del intento', async () => {
    for (const e of [new ApiError('x', 409, 'ORDER_STATE_CHANGED'), new ApiError('Sin conexión', 0, undefined, undefined, true), new ApiError('x', 503)]) {
      vi.mocked(cancelOrder).mockReset().mockRejectedValue(e)
      vi.mocked(getTracking).mockResolvedValue(tr())
      await show(tr())
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
      vi.mocked(getTracking).mockResolvedValue(tr({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
      fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
      await flush()
      expect(screen.getByText('Cancelaste tu pedido.')).toBeTruthy()
      expect(screen.queryByText(/ya no se puede cancelar|Sin conexión|No pudimos/), String(e.code ?? e.status)).toBeNull()
      cleanup()
    }
  })
  it('409 con la red lenta: sigue «Cancelando…» hasta saber cómo quedó; no lee de paso que ya no se puede', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 409, 'ORDER_STATE_CHANGED'))
    await show(tr())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    let llega!: (r: TrackingResponse) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise(ok => { llega = ok }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
    await flush()
    expect(screen.getByRole('button', { name: 'Cancelando…' })).toBeTruthy()
    expect(screen.queryByText(/ya no se puede cancelar/)).toBeNull()
    const cancelado = tr({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false })
    vi.mocked(getTracking).mockResolvedValue(cancelado)
    llega(cancelado)
    await flush()
    expect(screen.getByText('Cancelaste tu pedido.')).toBeTruthy()
    expect(screen.queryByText(/ya no se puede cancelar/)).toBeNull()
  })
  it('409 ORDER_HAS_PAYMENTS: llama al restaurante', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 409, 'ORDER_HAS_PAYMENTS'))
    await show(tr())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
    await flush()
    expect(screen.getByText('Este pedido ya tiene un pago; llama al negocio.')).toBeTruthy()
  })
  it('«Cancelar pedido» es un botón de texto discreto; su confirmación lleva dos botones y «No» la cierra sin cancelar', async () => {
    await show(tr())
    const cancel = screen.getByRole('button', { name: 'Cancelar pedido' })
    expect(cancel.classList.contains('avq-o-btn--quiet')).toBe(true)
    fireEvent.click(cancel)
    const ask = screen.getByRole('group', { name: '¿Cancelar tu pedido?' })
    const buttons = within(ask).getAllByRole('button')
    expect(buttons.map(b => b.textContent)).toEqual(['Sí, cancelar', 'No'])
    // La pantalla no tiene acción principal (§5.6): el color de la marca no «recomienda» cancelar, ni tampoco «No». Mismo peso.
    for (const b of buttons) {
      expect(b.classList.contains('avq-o-btn--neutral'), b.textContent!).toBe(true)
      expect(b.classList.contains('avq-o-btn--primary'), b.textContent!).toBe(false)
    }
    fireEvent.click(within(ask).getByRole('button', { name: 'No' }))
    expect(screen.getByRole('button', { name: 'Cancelar pedido' })).toBeTruthy()
    expect(cancelOrder).not.toHaveBeenCalled()
  })
  it('al abrir la confirmación el foco va a «No»; al cerrarla con «No» vuelve a «Cancelar pedido» (y al cargar no se mueve)', async () => {
    await show(tr())
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    await flush()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'No' }))
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await flush()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar pedido' }))
  })
  it('cancelar sin red: «Sin conexión…» en aviso ámbar, nunca rojo', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await show(tr())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
    await flush()
    const msg = screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')
    expect(msg.closest('.avq-o-notice')!.classList.contains('avq-o-notice--warn')).toBe(true)
  })
})

describe('foco tras un intento de cancelar', () => {
  const offline = () => new ApiError('Sin conexión', 0, undefined, undefined, true)
  /** Abre la confirmación y deja el foco en «Sí, cancelar» (como lo deja quien lo toca o lo alcanza con el teclado). */
  async function ask() {
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar pedido' }))
    await flush()
    const yes = screen.getByRole('button', { name: 'Sí, cancelar' })
    yes.focus()
    return yes
  }
  const cancelBtn = () => screen.getByRole('button', { name: 'Cancelar pedido' })

  it('se canceló: el botón se va y el foco pasa al titular del estado (tabindex -1, sin contorno), no se pierde', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ status: 'CANCELLED_BY_CUSTOMER' })
    await show(tr())
    const yes = await ask()
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
    fireEvent.click(yes)
    await flush()
    expect(screen.queryByRole('button', { name: 'Cancelar pedido' })).toBeNull()
    const title = screen.getByRole('heading', { name: 'Cancelaste tu pedido.' })
    expect(title.getAttribute('tabindex')).toBe('-1')
    expect(document.activeElement).toBe(title)
    expect(STORE_CSS).toMatch(/\.avq-o-root \.avq-o-title:focus\{outline:none\}/)
  })
  it('sin red, o con un 409 que deja el pedido cancelable: el aviso sale y, como el foco se perdió, vuelve a «Cancelar pedido»', async () => {
    for (const failure of [offline(), new ApiError('x', 409, 'ORDER_STATE_CHANGED')]) {
      vi.mocked(cancelOrder).mockRejectedValue(failure)
      await show(tr())
      const yes = await ask()
      // El refresco también falla (sin red) o trae el mismo pedido aún cancelable (409): el botón sigue en su lugar.
      if (failure.code) vi.mocked(getTracking).mockResolvedValue(tr())
      else vi.mocked(getTracking).mockRejectedValue(failure)
      fireEvent.click(yes)
      await flush()
      expect(screen.getByText(failure.code ? 'Tu pedido ya no se puede cancelar.' : 'Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
      expect(screen.queryByRole('group', { name: '¿Cancelar tu pedido?' })).toBeNull()
      expect(document.activeElement, failure.code ?? 'sin red').toBe(cancelBtn())
      cleanup()
    }
  })
  it('…y con la relectura en camino todavía no: no se sabe si «Cancelar pedido» seguirá', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(offline())
    await show(tr())
    const yes = await ask()
    let llega!: (r: TrackingResponse) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise(ok => { llega = ok }))
    fireEvent.click(yes)
    await flush()
    expect(document.activeElement).toBe(document.body)
    llega(tr())
    await flush()
    expect(document.activeElement).toBe(cancelBtn())
  })
  it('cerrar la confirmación con «No» devuelve el foco a «Cancelar pedido» (el intento no interviene)', async () => {
    await show(tr())
    await ask()
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await flush()
    expect(document.activeElement).toBe(cancelBtn())
    expect(cancelOrder).not.toHaveBeenCalled()
  })
  it('nunca jala el foco de otro lado: si durante el intento la persona pasó a otro elemento, ahí se queda (se cancele o no)', async () => {
    for (const cancels of [false, true]) {
      let settle!: () => void
      vi.mocked(cancelOrder).mockReturnValue(new Promise((resolve, reject) => { settle = () => (cancels ? resolve({ status: 'CANCELLED_BY_CUSTOMER' }) : reject(offline())) }))
      await show(tr())
      const yes = await ask()
      fireEvent.click(yes)
      await flush()
      const more = screen.getByRole('button', { name: 'Pedir algo más' })
      more.focus()
      if (cancels) vi.mocked(getTracking).mockResolvedValue(tr({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
      else vi.mocked(getTracking).mockRejectedValue(offline())
      settle()
      await flush()
      expect(screen.queryByRole('button', { name: 'Cancelar pedido' }) === null, 'el botón sigue sólo si no se canceló').toBe(cancels)
      expect(document.activeElement, cancels ? 'se canceló' : 'sin red').toBe(more)
      cleanup()
    }
  })
})

describe('fase 2: pagar con tarjeta', () => {
  /** Un pedido o borrador de tarjeta. */
  const card = (over: Partial<Tracking> = {}) => tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', canCancel: false, ...over })
  const draft = (over: Partial<Tracking> = {}) => card({ status: 'AWAITING_PAYMENT', orderNumber: '', cardStatus: null, ...over })
  const money = () => document.querySelector('.avq-o-total__tax')?.textContent ?? null
  const NOTHING = 'No se te cobró nada. Si viste un cargo, tu banco lo liberará en unos días.'
  const REFUND_DUE = 'Tu tarjeta se cobró; el negocio te la devolverá.'

  it('AWAITING_PAYMENT: «Confirmando tu pago…», sin avance ni folio, y sigue sondeando', async () => {
    await show(draft())
    expect(screen.getByRole('heading', { name: 'Confirmando tu pago…' })).toBeTruthy()
    expect(progress()).toBeNull()
    expect(screen.queryByText('Tu folio')).toBeNull()
    expect(document.querySelector('.avq-o-ticket__folio')).toBeNull()
    expect(screen.getByText(/Flautas de pollo/)).toBeTruthy() // los renglones sí
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
  })

  it('PAYMENT_NOT_COMPLETED: final, su texto y «Volver al menú» (lleva a la carta)', async () => {
    const s = await show(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
    expect(money()).toBeNull()
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Pedir algo más' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Volver al menú' }))
    expect(s.screen.value).toBe('menu')
    expect(s.trackingToken.value).toBeNull()
  })

  it('hz:a5bfc2b4:D1: se soltó porque el total cambió mientras pagaba: dice el nuevo (o que cambió) y qué hacer; nunca el texto del SERVIDOR', async () => {
    const precio = (total: number | null) => ({ motivo: 'PRICE_CHANGED', total, descartados: [], mensaje: 'TEXTO DEL SERVIDOR' })
    const linea = () => document.querySelector('.avq-o-track__intro p')?.textContent ?? null
    const suelto = { status: 'PAYMENT_NOT_COMPLETED' as const, cardStatus: 'RELEASED' as const }
    const CON = 'Mientras pagabas, el total cambió a $120. Vuelve a pedirlo si lo quieres así.'
    for (const [over, dice] of [
      [{ precioNuevo: precio(120) }, CON],
      [{ precioNuevo: precio(120), requiresAcceptance: false }, CON], // la tarjeta de «Nadie»
      [{ precioNuevo: precio(null) }, 'Mientras pagabas, el total de tu pedido cambió. Vuelve a pedirlo para ver el nuevo.'],
      [{}, null], // nada cambió, o un SERVIDOR que no lo manda
    ] as [Partial<Tracking>, string | null][]) {
      await show(draft({ ...suelto, ...over }))
      expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
      expect(linea()).toBe(dice)
      expect(document.body.textContent).not.toContain('TEXTO DEL SERVIDOR')
      cleanup()
    }
    // Todavía liberándose: la causa ya se dice; que no se cobró, todavía no.
    await show(draft({ ...suelto, cardStatus: 'RELEASING', precioNuevo: precio(120) }))
    expect(screen.getByRole('heading', { name: 'No se completó el pago.' })).toBeTruthy()
    expect([linea(), money()]).toEqual([CON, 'Estamos liberando tu tarjeta…'])
    const en = createOrderT('en')
    expect([en('tracking.totalChanged', { total: '$120' }), en('tracking.totalChangedUnknown')]).toEqual([
      'While you were paying, the total changed to $120. Order again if you still want it.',
      'While you were paying, your order total changed. Order again to see the new one.',
    ])
  })

  it('un borrador no completado pero COBRADO afuera: no dice «No se te cobró nada»; dice que el negocio la devolverá', async () => {
    await show(draft({ status: 'PAYMENT_NOT_COMPLETED', cardStatus: 'CAPTURED' }))
    expect(screen.getByRole('heading', { name: 'No se completó el pago.' })).toBeTruthy()
    expect(money()).toBe(REFUND_DUE)
    expect(document.body.textContent).not.toContain('No se te cobró nada')
  })

  it('las líneas del dinero con tarjeta (nunca «Pagas al recoger»)', async () => {
    const cases: [Partial<Tracking>, string][] = [
      [{ status: 'PENDING_ACCEPTANCE', cardStatus: 'AUTHORIZED' }, 'Tu tarjeta está apartada; se cobra cuando el negocio acepte.'],
      [{ status: 'ACCEPTED', cardStatus: 'CAPTURED', paid: true }, 'Tu pago se cobró.'],
      [{ status: 'READY', cardStatus: 'CAPTURED', paid: true }, 'Tu pago se cobró.'],
      [{ status: 'COMPLETED', cardStatus: 'CAPTURED', paid: true }, 'Tu pago se cobró.'],
      [{ status: 'REJECTED', cardStatus: 'CAPTURED', rejectReason: 'TOO_BUSY' }, REFUND_DUE],
      [{ status: 'EXPIRED', cardStatus: 'CAPTURED' }, REFUND_DUE],
      [{ status: 'CANCELLED_BY_STAFF', cardStatus: 'CAPTURED' }, REFUND_DUE],
      [{ status: 'REJECTED', cardStatus: 'RELEASED', rejectReason: 'OUT_OF_ITEMS' }, NOTHING],
      [{ status: 'EXPIRED', cardStatus: 'RELEASED' }, NOTHING],
      [{ status: 'CANCELLED_BY_CUSTOMER', cardStatus: 'RELEASED' }, NOTHING],
      [{ status: 'REJECTED', cardStatus: 'RELEASING', rejectReason: 'CLOSED' }, 'Estamos liberando tu tarjeta…'],
    ]
    for (const [over, text] of cases) {
      vi.mocked(getTracking).mockReset()
      await show(card(over))
      expect(money(), JSON.stringify(over)).toBe(text)
      expect(document.body.textContent).not.toContain('Pagas al recoger')
      cleanup()
    }
  })

  it('rechazado o vencido con tarjeta: el titular no promete «No se te cobró nada» (lo dice la línea del dinero)', async () => {
    await show(card({ status: 'REJECTED', rejectReason: 'OUT_OF_ITEMS', cardStatus: 'CAPTURED' }))
    expect(screen.getByRole('heading', { name: 'El negocio no pudo aceptar tu pedido: Sin existencias.' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('No se te cobró nada')
    cleanup()
    await show(card({ status: 'EXPIRED', cardStatus: 'CAPTURED' }))
    expect(screen.getByRole('heading', { name: 'El negocio no contestó a tiempo.' })).toBeTruthy()
    expect(document.body.textContent).not.toContain('No se te cobró nada')
  })

  it('rejectReason PAYMENT_FAILED: «No se pudo cobrar tu tarjeta.»', async () => {
    await show(card({ status: 'REJECTED', rejectReason: 'PAYMENT_FAILED', cardStatus: 'RELEASED' }))
    expect(screen.getByRole('heading', { name: 'No se pudo cobrar tu tarjeta.' })).toBeTruthy()
    expect(money()).toBe(NOTHING)
  })

  it('el sondeo NO se detiene en un final con el dinero en duda (REJECTED + RELEASING); para con RELEASED', async () => {
    await show(card({ status: 'REJECTED', rejectReason: 'CLOSED', cardStatus: 'RELEASING' }))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockResolvedValue(card({ status: 'REJECTED', rejectReason: 'CLOSED', cardStatus: 'RELEASED' }))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    expect(money()).toBe(NOTHING)
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
  })

  it('cancelado con la tarjeta apartada o confirmándose también sigue sondeando', async () => {
    for (const cardStatus of ['AUTHORIZED', 'CONFIRMING'] as const) {
      vi.mocked(getTracking).mockReset()
      await show(card({ status: 'CANCELLED_BY_CUSTOMER', cardStatus }))
      await tick(10_000)
      expect(getTracking, cardStatus).toHaveBeenCalledTimes(2)
      cleanup()
    }
  })

  it('en inglés', async () => {
    await show(draft(), 'en')
    expect(screen.getByRole('heading', { name: 'Confirming your payment…' })).toBeTruthy()
    cleanup()
    await show(card({ status: 'PENDING_ACCEPTANCE' }), 'en')
    expect(money()).toBe('Your card is on hold; it is charged when the business accepts.')
  })
})

describe('fase 2: de regreso de Stripe (?pago)', () => {
  const T = 'T'.repeat(32)
  const draft = (over: Partial<Tracking> = {}) =>
    tr({ paymentMode: 'CARD_ONLINE', status: 'AWAITING_PAYMENT', orderNumber: '', cardStatus: null, canCancel: false, ...over })
  function back(ret: 'returned' | 'cancelled' | null, locale: 'es' | 'en' = 'es') {
    const s = makeStore(null, null, locale)
    s.trackingToken.value = T
    s.paymentReturn = ret
    s.go('tracking')
    const view = render(withStore(s, <TrackingScreen />))
    return { s, view }
  }

  it('?pago=1: «Confirmando tu pago…» de inmediato, antes de que conteste el seguimiento', async () => {
    vi.mocked(getTracking).mockReturnValue(new Promise(() => {}))
    back('returned')
    await flush()
    expect(screen.getByText('Confirmando tu pago…')).toBeTruthy()
    expect(screen.queryByText('Cargando tu pedido…')).toBeNull()
    expect(abandonPayment).not.toHaveBeenCalled()
  })

  it('hz:be9ff982:D1: ?pago=1 y el servidor no contesta: «Confirmando tu pago…», que no pague otra vez, y sin «Pedir algo más» hasta tener una lectura; sin ?pago=1, igual', async () => {
    const LINEA = 'Si ya pagaste, no pagues otra vez: esta página se actualiza sola.'
    const dice = () => ({
      titular: document.querySelector('.avq-o-title')?.textContent, aviso: document.querySelector('.avq-o-notice')?.textContent,
      linea: !!screen.queryByText(LINEA), pedirMas: !!screen.queryByRole('button', { name: 'Pedir algo más' }),
    })
    for (const [falla, aviso] of [
      [new ApiError('Sin conexión', 0, undefined, undefined, true), 'Sin conexión; reintentando…'],
      [new ApiError('x', 500), 'No pudimos actualizar tu pedido; reintentando…'],
    ] as const) {
      vi.mocked(getTracking).mockRejectedValue(falla)
      back('returned')
      await flush()
      const espera = { titular: 'Confirmando tu pago…', aviso, linea: true, pedirMas: false }
      expect(dice()).toEqual(espera)
      expect(document.body.textContent).not.toMatch(/[Pp]agado|no se te cobró/i) // no se sabe
      await tick(10_000)
      expect(dice()).toEqual(espera)
      vi.mocked(getTracking).mockResolvedValue(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', orderNumber: '42' }))
      await tick(10_000)
      expect(dice()).toMatchObject({ aviso: undefined, linea: false, pedirMas: true })
      cleanup()
      // Recargó, y la dirección ya no trae `?pago=1`: no se sabe nada del pedido. Lo mismo, sin afirmar que se está confirmando un pago.
      vi.mocked(getTracking).mockRejectedValue(falla)
      back(null)
      await flush()
      expect(dice()).toEqual({ titular: undefined, aviso, linea: true, pedirMas: false })
      await tick(10_000)
      expect(dice()).toEqual({ titular: undefined, aviso, linea: true, pedirMas: false })
      vi.mocked(getTracking).mockResolvedValue(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', orderNumber: '42', canCancel: true }))
      await tick(10_000)
      expect(dice()).toMatchObject({ aviso: undefined, linea: false, pedirMas: true })
      expect(screen.getByRole('button', { name: 'Cancelar pedido' })).toBeTruthy()
      cleanup()
    }
    vi.mocked(getTracking).mockRejectedValue(new ApiError('x', 500))
    back('returned', 'en')
    await flush()
    expect(screen.getByRole('heading', { name: 'Confirming your payment…' })).toBeTruthy()
    expect(screen.getByText("If you already paid, don't pay again: this page updates by itself.")).toBeTruthy()
  })

  it('?pago=cancelado: «Cancelando el pago…» y abandon-payment UNA vez (nunca cancel); al confirmar, «No se completó el pago»', async () => {
    let answer!: (t: Tracking) => void
    vi.mocked(abandonPayment).mockReturnValue(new Promise(r => { answer = r }))
    vi.mocked(getTracking).mockResolvedValue(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    const { s, view } = back('cancelled')
    await flush()
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    expect(abandonPayment).toHaveBeenCalledWith(s.slug, T)
    expect(getTracking).not.toHaveBeenCalled() // el sondeo no le gana a la cancelación
    expect(cancelOrder).not.toHaveBeenCalled()
    // Se lee una sola vez: volver a pintar (o volver a esta pantalla) no cancela otra vez.
    expect(s.paymentReturn).toBeNull()
    view.rerender(withStore(s, <TrackingScreen />))
    await flush()
    answer(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    await flush()
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
    await tick(60_000)
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    expect(getTracking).not.toHaveBeenCalled() // final: no hace falta sondear
  })

  it('?pago=cancelado pero otra pestaña ya pagó: se muestra ese pedido y se sigue sondeando', async () => {
    vi.mocked(abandonPayment).mockResolvedValue(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', orderNumber: '42' }))
    vi.mocked(getTracking).mockResolvedValue(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', orderNumber: '42' }))
    back('cancelled')
    await flush()
    expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
    expect(screen.getByText('Tu tarjeta está apartada; se cobra cuando el negocio acepte.')).toBeTruthy()
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
  })

  it('?pago=cancelado sin red o con un 5xx: sigue «Cancelando el pago…» con «Reintentar»; nunca dice que se canceló', async () => {
    vi.mocked(abandonPayment).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
    back('cancelled')
    await flush()
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('No se completó')
    await tick(60_000)
    expect(getTracking).not.toHaveBeenCalled()
    vi.mocked(abandonPayment).mockRejectedValueOnce(new ApiError('x', 503))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    expect(screen.getByText('Algo falló de nuestro lado. Intenta de nuevo.')).toBeTruthy()
    vi.mocked(abandonPayment).mockResolvedValueOnce(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
  })
})

describe('fix ronda 1 (Codex r1): nunca «No se te cobró nada» con el dinero en duda; el abandono sobrevive a recargar', () => {
  const T = 'T'.repeat(32)
  const draft = (over: Partial<Tracking> = {}) =>
    tr({ paymentMode: 'CARD_ONLINE', status: 'AWAITING_PAYMENT', orderNumber: '', cardStatus: null, canCancel: false, ...over })
  const money = () => document.querySelector('.avq-o-total__tax')?.textContent ?? null
  const NOTHING = /No se te cobró nada/
  /** Una instancia NUEVA del seguimiento (como al recargar la pestaña): tienda nueva, sin `?pago`. */
  function mount(ret: 'cancelled' | null = null) {
    const s = makeStore(null, null)
    s.trackingToken.value = T
    s.paymentReturn = ret
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    return s
  }

  it('PAYMENT_NOT_COMPLETED + RELEASING y luego CAPTURED: nunca «No se te cobró nada»; el sondeo sigue mientras se libera', async () => {
    await show(draft({ status: 'PAYMENT_NOT_COMPLETED', cardStatus: 'RELEASING' }))
    expect(screen.getByRole('heading', { name: 'No se completó el pago.' })).toBeTruthy()
    expect(money()).toBe('Estamos liberando tu tarjeta…')
    expect(document.body.textContent).not.toMatch(NOTHING)
    vi.mocked(getTracking).mockResolvedValue(draft({ status: 'PAYMENT_NOT_COMPLETED', cardStatus: 'CAPTURED' }))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'No se completó el pago.' })).toBeTruthy()
    expect(money()).toBe('Tu tarjeta se cobró; el negocio te la devolverá.')
    expect(document.body.textContent).not.toMatch(NOTHING)
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(2) // cobrada: ya no está en duda
  })

  it('cerrado con la tarjeta apartada o confirmándose: titular sin promesa y «Estamos liberando tu tarjeta…» (nunca «se cobra al aceptar»)', async () => {
    const cases: Partial<Tracking>[] = [
      { status: 'PAYMENT_NOT_COMPLETED', orderNumber: '', cardStatus: 'AUTHORIZED' },
      { status: 'PAYMENT_NOT_COMPLETED', orderNumber: '', cardStatus: 'CONFIRMING' },
      { status: 'CANCELLED_BY_CUSTOMER', cardStatus: 'AUTHORIZED' },
      { status: 'REJECTED', rejectReason: 'CLOSED', cardStatus: 'CONFIRMING' },
      { status: 'EXPIRED', cardStatus: 'AUTHORIZED' },
    ]
    for (const over of cases) {
      vi.mocked(getTracking).mockReset()
      await show(tr({ paymentMode: 'CARD_ONLINE', canCancel: false, ...over }))
      expect(money(), JSON.stringify(over)).toBe('Estamos liberando tu tarjeta…')
      expect(document.body.textContent).not.toMatch(NOTHING)
      if (over.status === 'PAYMENT_NOT_COMPLETED') expect(screen.getByRole('heading', { name: 'No se completó el pago.' })).toBeTruthy()
      cleanup()
    }
  })

  it('el abandono pendiente se guarda ANTES de llamar; si falla y se recarga, la instancia nueva lo reintenta con «Cancelando el pago…»', async () => {
    let savedBeforeCall: string | null = null
    vi.mocked(abandonPayment).mockImplementationOnce(async () => {
      savedBeforeCall = JSON.stringify({ ...sessionStorage })
      throw new ApiError('HTTP 502', 502)
    })
    mount('cancelled')
    await flush()
    expect(savedBeforeCall).toContain(T)
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    cleanup()
    // Recarga: la URL ya no trae `?pago` y la tienda es nueva, pero la intención sigue guardada.
    vi.mocked(abandonPayment).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
    mount()
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(2)
    expect(abandonPayment).toHaveBeenLastCalledWith(expect.any(String), T)
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    expect(getTracking).not.toHaveBeenCalled()
    // El servidor contesta: se borra y la siguiente recarga ya no cancela.
    vi.mocked(abandonPayment).mockResolvedValueOnce(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
    cleanup()
    vi.mocked(getTracking).mockResolvedValue(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    mount()
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(3)
    expect(getTracking).toHaveBeenCalledTimes(1)
  })

  it('sin `?pago` (volvió con «atrás»): en AWAITING_PAYMENT, «Si ya pagaste, espera unos segundos.» y «Cancelar el pago» hace el mismo abandono', async () => {
    vi.mocked(getTracking).mockResolvedValue(draft())
    mount()
    await flush()
    expect(screen.getByRole('heading', { name: 'Confirmando tu pago…' })).toBeTruthy()
    expect(screen.getByText('Si ya pagaste, espera unos segundos.')).toBeTruthy()
    const btn = screen.getByRole('button', { name: 'Cancelar el pago' })
    expect(btn.classList.contains('avq-o-btn--primary')).toBe(false) // secundario
    let answer!: (t: Tracking) => void
    vi.mocked(abandonPayment).mockReturnValueOnce(new Promise(r => { answer = r }))
    fireEvent.click(btn)
    fireEvent.click(btn) // doble toque: una sola llamada
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    expect(abandonPayment).toHaveBeenCalledWith(expect.any(String), T)
    expect(cancelOrder).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    expect(JSON.stringify({ ...sessionStorage })).toContain(T)
    await tick(30_000)
    expect(getTracking).toHaveBeenCalledTimes(1) // mientras se cancela, el sondeo no corre
    answer(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
    await flush()
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(T)
  })

  describe('«Continuar al pago» (hz:16b4e757:D4)', () => {
    const URL_PAGO = 'https://checkout.stripe.com/c/pay/1'
    const existe = (over = {}) => ({ estado: 'EXISTE' as const, trackingToken: T, orderNumber: '', status: 'AWAITING_PAYMENT', checkoutUrl: URL_PAGO, ...over })
    const abre = async (ret: 'returned' | null = null, llave: string | undefined = 'k'.repeat(43)) => {
      vi.mocked(getTracking).mockResolvedValue(draft())
      vi.mocked(resolveOrder).mockReset()
      const s = makeStore(null, null)
      if (llave) anotarPedido(s.slug, { key: llave, startedAt: 0 }, T)
      s.trackingToken.value = T
      s.paymentReturn = ret
      s.go('tracking')
      render(withStore(s, <TrackingScreen />))
      await flush()
      return vi.spyOn(nav, 'assign').mockClear().mockImplementation(() => {})
    }
    const boton = () => screen.queryByRole('button', { name: 'Continuar al pago' }) as HTMLButtonElement | null

    it('el que mandó este navegador y falta pagar: lo dice, y al tocarlo abre su página (doble toque, una vez)', async () => {
      const irA = await abre()
      expect(screen.getByRole('heading', { name: 'Falta tu pago' })).toBeTruthy()
      expect(screen.getByText('Si ya pagaste, espera unos segundos.')).toBeTruthy()
      let contesta!: (r: ReturnType<typeof existe>) => void
      vi.mocked(resolveOrder).mockReturnValueOnce(new Promise(ok => { contesta = ok }))
      fireEvent.click(boton()!)
      fireEvent.click(boton()!)
      await flush()
      expect([boton()!.disabled, (screen.getByRole('button', { name: 'Cancelar el pago' }) as HTMLButtonElement).disabled]).toEqual([true, true])
      contesta(existe())
      await flush()
      expect(irA.mock.calls).toEqual([[URL_PAGO]])
      expect(resolveOrder).toHaveBeenCalledTimes(1)
      expect(boton()!.disabled).toBe(false) // si vuelve con «atrás», otra vez
    })

    it('r8: se fue mientras abría, regresó y lo canceló ⇒ la página que llega tarde no se abre', async () => {
      const irA = await abre()
      let contesta!: (r: ReturnType<typeof existe>) => void
      vi.mocked(resolveOrder).mockReturnValueOnce(new Promise(ok => { contesta = ok }))
      fireEvent.click(boton()!)
      await flush()
      cleanup()
      const s = makeStore(null, null)
      s.trackingToken.value = T
      s.go('tracking')
      render(withStore(s, <TrackingScreen />))
      await flush()
      contesta(existe())
      await flush()
      expect(irA).not.toHaveBeenCalled()
    })

    it('de regreso de pagar, o si este navegador no sabe su llave ⇒ «Confirmando tu pago…», sin ese botón', async () => {
      await abre('returned')
      expect([!!screen.getByRole('heading', { name: 'Confirmando tu pago…' }), boton()]).toEqual([true, null])
      cleanup()
      await abre(null, '')
      expect([!!screen.getByRole('heading', { name: 'Confirmando tu pago…' }), boton()]).toEqual([true, null])
      expect(screen.getByRole('button', { name: 'Cancelar el pago' })).toBeTruthy()
    })

    it('ya se pagó en otra pestaña ⇒ no abre el banco: enseña el pedido', async () => {
      const irA = await abre()
      vi.mocked(getTracking).mockResolvedValue(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', canCancel: false }))
      fireEvent.click(boton()!)
      await flush()
      expect([irA.mock.calls.length, boton(), vi.mocked(resolveOrder).mock.calls.length]).toEqual([0, null, 0])
      expect(screen.queryByText('No pudimos abrir tu pago. Intenta de nuevo en un momento.')).toBeNull()
    })

    it.each([
      ['su página ya no abre', () => vi.mocked(resolveOrder).mockResolvedValueOnce(existe({ checkoutUrl: '' })), 'No pudimos abrir tu pago. Intenta de nuevo en un momento.'],
      ['sin internet', () => vi.mocked(resolveOrder).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true)), 'Sin conexión'],
    ] as const)('%s ⇒ lo dice, y puede volver a intentar', async (_n, prepara, dice) => {
      const irA = await abre()
      prepara()
      fireEvent.click(boton()!)
      await flush()
      expect([irA.mock.calls.length, document.body.textContent!.includes(dice), boton()!.disabled]).toEqual([0, true, false])
      vi.mocked(resolveOrder).mockResolvedValueOnce(existe())
      fireEvent.click(boton()!)
      await flush()
      expect([irA.mock.calls.length, document.body.textContent!.includes(dice)]).toEqual([1, false])
    })
  })

  it('«Cancelar el pago» sólo en AWAITING_PAYMENT', async () => {
    await show(tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED' }))
    expect(screen.queryByRole('button', { name: 'Cancelar el pago' })).toBeNull()
    expect(screen.queryByText('Si ya pagaste, espera unos segundos.')).toBeNull()
  })
})

describe('fix ronda 2 y 3: el sondeo nunca se queda parado; la intención de cancelar vive sólo en sessionStorage, por pedido', () => {
  const T = 'T'.repeat(32)
  const draft = (over: Partial<Tracking> = {}) =>
    tr({ paymentMode: 'CARD_ONLINE', status: 'AWAITING_PAYMENT', orderNumber: '', cardStatus: null, canCancel: false, ...over })
  const order = () => tr({ paymentMode: 'CARD_ONLINE', cardStatus: 'AUTHORIZED', orderNumber: '42', canCancel: false })
  function mount(ret: 'cancelled' | null = null) {
    const s = makeStore(null, null)
    s.trackingToken.value = T
    s.paymentReturn = ret
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    return s
  }
  /** Lo que haría la página al recargar: `?pago=cancelado` en la URL ⇒ el atributo ⇒ la tienda arranca cancelando. */
  const fromUrl = () => (new URLSearchParams(window.location.search).get('pago') === 'cancelado' ? 'cancelled' : null)

  it('GET en vuelo + «Cancelar el pago» que devuelve el pedido: el sondeo se reprograma y llega un GET nuevo', async () => {
    vi.mocked(getTracking).mockResolvedValueOnce(draft())
    mount()
    await flush()
    let late!: (t: Tracking) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise(r => { late = r }))
    await tick(10_000) // el segundo GET sale y se queda en camino
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(abandonPayment).mockResolvedValueOnce(order())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar el pago' }))
    await flush()
    expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
    await tick(10_000) // el tick encuentra el GET viejo todavía en camino
    late(draft()) // llega la respuesta vieja: se descarta (no vuelve el borrador)
    await flush()
    expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(order())
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(4)
  })

  it('ronda 3 (a): el abandono de A con 404 borra su intención y no deja nada en la URL; crear B y recargar NO cancela B', async () => {
    const A = 'A'.repeat(32), B = 'B'.repeat(32)
    window.history.replaceState({}, '', `/flautas/pedido/${A}?app=order`) // la página ya quitó `?pago=cancelado` al entrar
    vi.mocked(abandonPayment).mockRejectedValueOnce(new ApiError('No encontrado', 404))
    const a = makeStore(null, null)
    a.trackingToken.value = A
    a.paymentReturn = 'cancelled'
    a.go('tracking')
    render(withStore(a, <TrackingScreen />))
    await flush()
    expect(screen.getByText('No encontramos ese pedido.')).toBeTruthy()
    expect(window.location.search).toBe('?app=order')
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(A)
    cleanup()
    // Recargar A tampoco reintenta (el 404 es definitivo).
    vi.mocked(getTracking).mockRejectedValue(new ApiError('No encontrado', 404))
    const again = makeStore(null, null)
    again.trackingToken.value = A
    again.go('tracking')
    render(withStore(again, <TrackingScreen />))
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    cleanup()
    // B: la página lo monta con lo que traiga la URL (la de B, como la deja `avoqado:pedido-creado`).
    window.history.replaceState({}, '', `/flautas/pedido/${B}${window.location.search}`)
    vi.mocked(getTracking).mockResolvedValue(draft())
    const b = makeStore(null, null)
    b.trackingToken.value = B
    b.paymentReturn = fromUrl()
    b.go('tracking')
    render(withStore(b, <TrackingScreen />))
    await flush()
    expect(abandonPayment).not.toHaveBeenCalledWith(expect.anything(), B)
    expect(screen.getByRole('heading', { name: 'Confirmando tu pago…' })).toBeTruthy()
  })

  it('ronda 3 (b): montado en una página ajena con `?pago=pendiente`, «Cancelar el pago» no toca su URL (ni al llamar ni con la respuesta)', async () => {
    window.history.replaceState({}, '', '/tienda-ajena?pago=pendiente&x=1')
    vi.mocked(getTracking).mockResolvedValue(draft())
    mount()
    await flush()
    let urlAtCall = ''
    vi.mocked(abandonPayment).mockImplementationOnce(async () => {
      urlAtCall = window.location.search
      return draft({ status: 'PAYMENT_NOT_COMPLETED' })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar el pago' }))
    await flush()
    expect(urlAtCall).toBe('?pago=pendiente&x=1')
    expect(window.location.pathname + window.location.search).toBe('/tienda-ajena?pago=pendiente&x=1')
    expect(screen.getByRole('heading', { name: 'No se completó el pago. No se te cobró nada.' })).toBeTruthy()
  })

  it('ronda 3: un 4xx definitivo (no 429) también borra la intención; sin red, 429 o 5xx se conserva y al montar se reintenta', async () => {
    for (const [err, keeps] of [
      [new ApiError('x', 400, 'VALIDATION'), false],
      [new ApiError('x', 409, 'X'), false],
      [new ApiError('HTTP 429', 429, 'RATE_LIMIT_EXCEEDED'), true],
      [new ApiError('x', 503), true],
      [new ApiError('Sin conexión', 0, undefined, undefined, true), true],
    ] as const) {
      sessionStorage.clear()
      vi.mocked(abandonPayment).mockReset()
      vi.mocked(abandonPayment).mockRejectedValueOnce(err)
      mount('cancelled')
      await flush()
      expect(JSON.stringify({ ...sessionStorage }).includes(T), `${err.status}`).toBe(keeps)
      cleanup()
      vi.mocked(abandonPayment).mockResolvedValueOnce(draft({ status: 'PAYMENT_NOT_COMPLETED' }))
      vi.mocked(getTracking).mockResolvedValue(draft())
      mount() // recarga sin `?pago`
      await flush()
      expect(abandonPayment, `${err.status}`).toHaveBeenCalledTimes(keeps ? 2 : 1)
      cleanup()
    }
  })

  it('ronda 3: sin almacenamiento, el abandono falla y se recarga ⇒ queda «Confirmando tu pago…» con «Cancelar el pago» (la salida aceptada)', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('lleno', 'QuotaExceededError') })
    vi.mocked(abandonPayment).mockRejectedValueOnce(new ApiError('HTTP 502', 502))
    mount('cancelled')
    await flush()
    expect(screen.getByRole('heading', { name: 'Cancelando el pago…' })).toBeTruthy()
    cleanup()
    vi.mocked(getTracking).mockResolvedValue(draft())
    mount()
    await flush()
    expect(abandonPayment).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('heading', { name: 'Confirmando tu pago…' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancelar el pago' })).toBeTruthy()
    vi.restoreAllMocks()
  })
})

// Tienda híbrida, etapa 1 (W3): el folio de «Nadie» (requiresAcceptance === false), pagado en caja.
describe('W3: seguimiento del folio', () => {
  const NOW = '2026-10-17T19:00:00Z' // 13:00 en CDMX
  const T32 = 'T'.repeat(32)
  const folio = (over: Partial<Tracking> = {}): Tracking => tr({
    orderNumber: 'W7K3P', requiresAcceptance: false, channel: 'QR', canCancel: true, total: 134,
    acceptDeadlineAt: '2026-10-17T19:30:00Z',
    items: [
      { name: 'Latte', quantity: 1, note: null, modifiers: [{ name: 'Leche de almendra', quantity: 1 }] },
      { name: 'Shake de proteína', quantity: 1, note: null, modifiers: [] },
    ],
    ...over,
  })
  async function showF(t: Tracking, locale: 'es' | 'en' = 'es', name: string | null = 'Ana') {
    vi.setSystemTime(new Date(NOW))
    localStorage.clear()
    vi.mocked(getTracking).mockResolvedValue(t)
    const s = makeStore(null, null, locale)
    if (name) saveLastOrder(s.slug, { trackingToken: T32, orderNumber: 'W7K3P', name })
    s.trackingToken.value = T32
    s.go('tracking')
    const r = render(withStore(s, <TrackingScreen />))
    await flush()
    return { s, r }
  }

  it('por pagar: «Pasa a pagar en caja», la hora, «Faltan 30 min», el folio en grande con el nombre, el total y el aviso de IVA', async () => {
    await showF(folio())
    expect(screen.getByRole('heading', { name: 'Pasa a pagar en caja' })).toBeTruthy()
    expect(screen.getByText('Se cancela solo a las 13:30 si no pasas a pagar.')).toBeTruthy()
    expect(screen.getByText('Faltan 30 min')).toBeTruthy()
    expect(screen.getByText('Tu folio')).toBeTruthy()
    const n = screen.getByText('W7K3P')
    expect(n.classList.contains('avq-o-ticket__n')).toBe(true)
    expect(screen.getByText('Ana').closest('.avq-o-ticket__folio')).toBeTruthy() // el nombre bajo el folio
    expect(screen.getByText('Enséñalo en caja o dile tu folio.')).toBeTruthy()
    expect(screen.getByText('Total').parentElement!.textContent).toContain('$134')
    expect(screen.getByText('Pagas en caja: tarjeta o efectivo. IVA incluido.')).toBeTruthy()
    expect(screen.getByText('Si cierras esta página, en caja te encuentran por tu nombre.')).toBeTruthy()
    expect(screen.queryByText(/Esperando que el negocio acepte/)).toBeNull()
    expect(screen.queryByText(/Dilo en el mostrador/)).toBeNull()
    expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Pedido')
    expect(Array.from(progress()!.querySelectorAll('li')).map(li => li.textContent)).toEqual(['Pedido', 'Pagado', 'Listo', 'Entregado'])
  })
  it('sin nombre guardado, no inventa uno', async () => {
    await showF(folio(), 'es', null)
    expect(document.querySelector('.avq-o-ticket__folio')!.textContent).toBe('Tu folioW7K3PEnséñalo en caja o dile tu folio.')
  })
  it('«Faltan N min» baja cada minuto y se pone ámbar con 5 o menos (nunca rojo)', async () => {
    await showF(folio())
    expect(document.querySelector('.avq-o-chip--warn')).toBeNull()
    await tick(26 * 60_000)
    expect(screen.getByText('Faltan 4 min')).toBeTruthy()
    const chip = screen.getByText('Faltan 4 min').closest('.avq-o-chip') as HTMLElement
    expect(chip.classList.contains('avq-o-chip--warn')).toBe(true)
    expect(document.querySelector('.avq-o-chip--error, .avq-o-notice--error')).toBeNull()
  })
  it('«Cancelar mi pedido» pregunta: «¿Cancelar tu pedido?» y «Tu folio W7K3P deja de servir en caja.»', async () => {
    await showF(folio())
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar mi pedido' }))
    expect(screen.getByText('¿Cancelar tu pedido?', { selector: 'p' })).toBeTruthy()
    expect(screen.getByText('Tu folio W7K3P deja de servir en caja.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sí, cancelar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'No' })).toBeTruthy()
  })
  it('pagado: «¡Pagado! Lo están preparando», pasos con «Pagado», «PAGADO» + folio + lo que pidió y el nombre', async () => {
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false, estimatedReadyAt: '2026-10-17T19:30:00Z' }))
    expect(screen.getByRole('heading', { name: '¡Pagado! Lo están preparando' })).toBeTruthy()
    expect(screen.getByText('Estará listo como a las 13:30. Enseña esta pantalla al recoger.')).toBeTruthy()
    expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Pagado')
    const card = document.querySelector('.avq-o-paid') as HTMLElement
    expect(card.textContent).toContain('PAGADO')
    expect(within(card).getByText('W7K3P').classList.contains('avq-o-paid__n')).toBe(true)
    expect(card.textContent).toContain('Latte · Shake de proteína')
    expect(card.textContent).toContain('Ana · pagado hoy')
    expect(screen.queryByRole('button', { name: /Cancelar/ })).toBeNull()
    expect(screen.queryByText(/Pagas en caja/)).toBeNull()
  })
  it('«En vivo · HH:MM:SS» avanza cada segundo (también con reducir movimiento: sólo el punto deja de latir)', async () => {
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    expect(screen.getByText('En vivo · 13:00:00')).toBeTruthy()
    await tick(3000)
    expect(screen.getByText('En vivo · 13:00:03')).toBeTruthy()
    const css = STORE_CSS
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*\.avq-o-live__dot/)
  })
  it('hz:be9ff982:D1: sin una lectura reciente no dice «En vivo» ni corre el reloj: el sello y «Leído a las…», hasta que vuelve', async () => {
    const pagado = folio({ status: 'ACCEPTED', paid: true, canCancel: false })
    const dice = () => [screen.queryByText('PAGADO') && 'PAGADO', document.querySelector('.avq-o-live')?.textContent, !!document.querySelector('.avq-o-live__dot')]
    await showF(pagado)
    await tick(10_000)
    expect(dice()).toEqual(['PAGADO', 'En vivo · 13:00:10', true])
    // Sin red, o el servidor falla: desde la primera lectura que no llega.
    for (const falla of [new ApiError('Sin conexión', 0, undefined, undefined, true), new ApiError('x', 500)]) {
      vi.mocked(getTracking).mockRejectedValue(falla)
      await tick(10_000)
      expect(dice()).toEqual(['PAGADO', 'Leído a las 13:00', false])
    }
    await tick(5 * 60_000)
    expect(dice()).toEqual(['PAGADO', 'Leído a las 13:00', false]) // la hora de la lectura, no la de ahora
    vi.mocked(getTracking).mockResolvedValue(pagado)
    await tick(10_000)
    expect(dice()).toEqual(['PAGADO', 'En vivo · 13:05:40', true])
    // La red ni falla ni contesta: tampoco es «En vivo» para siempre.
    vi.mocked(getTracking).mockReturnValue(new Promise(() => {}))
    await tick(25_000)
    expect(dice()[1]).toMatch(/^En vivo/) // una respuesta lenta no lo quita
    await tick(10_000)
    expect(dice()).toEqual(['PAGADO', 'Leído a las 13:05', false])
    cleanup()
    await showF(pagado, 'en')
    vi.mocked(getTracking).mockRejectedValue(new ApiError('x', 500))
    await tick(10_000)
    expect(document.querySelector('.avq-o-live')!.textContent).toBe('Last checked at 1:00 PM')
  })
  it('listo: «¡Listo para recoger!», «Pasa por él y enseña esta pantalla.» y la pestaña «¡Listo! · Flautas» (se restaura al salir)', async () => {
    document.title = 'Pedir'
    const { r } = await showF(folio({ status: 'READY', paid: true, canCancel: false }))
    expect(screen.getByRole('heading', { name: '¡Listo para recoger!' })).toBeTruthy()
    expect(screen.getByText('Pasa por él y enseña esta pantalla.')).toBeTruthy()
    expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Listo')
    expect(document.title).toBe('¡Listo! · Flautas')
    r.unmount()
    expect(document.title).toBe('Pedir')
  })
  it('entregado: «¡Gracias, Ana!», paso «Entregado» y deja de sondear', async () => {
    await showF(folio({ status: 'COMPLETED', paid: true, canCancel: false }))
    expect(screen.getByRole('heading', { name: 'Entregado' })).toBeTruthy()
    expect(screen.getByText('¡Gracias, Ana!')).toBeTruthy()
    expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Entregado')
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
  })
  it('vencido en «Nadie»: su texto, «¿Todavía lo quieres?», folio tachado y NUNCA «No se te cobró nada»', async () => {
    await showF(folio({ status: 'EXPIRED', canCancel: false }))
    expect(screen.getByRole('heading', { name: 'Se canceló tu pedido' })).toBeTruthy()
    expect(screen.getByText('Se canceló porque no se registró el pago a tiempo. Si ya pagaste en caja, no pasa nada: muéstrale tu folio a la cajera.')).toBeTruthy()
    expect(screen.getByText('¿Todavía lo quieres?')).toBeTruthy()
    expect(screen.getByText('Pídelo directo en caja.')).toBeTruthy()
    expect(screen.getByText('W7K3P').classList.contains('avq-o-ticket__n--void')).toBe(true)
    expect(document.body.textContent).not.toMatch(/No se te cobró nada/)
    expect(progress()).toBeNull()
  })
  it('vencido: sigue consultando 2 h después de su hora, y cambia a «PAGADO» si llega el dinero', async () => {
    await showF(folio({ status: 'EXPIRED', canCancel: false }))
    expect(getTracking).toHaveBeenCalledTimes(1)
    await tick(60 * 60_000) // 1 h después: sigue
    expect(screen.getByRole('heading', { name: 'Se canceló tu pedido' })).toBeTruthy() // sigue vivo y consultando
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    await tick(10_000)
    expect(screen.getByRole('heading', { name: '¡Pagado! Lo están preparando' })).toBeTruthy()
    expect(document.querySelector('.avq-o-paid')!.textContent).toContain('PAGADO')
    expect(document.body.textContent).not.toMatch(/Se canceló tu pedido/)
  })
  it('vencido: pasadas 2 h de su hora deja de consultar', async () => {
    await showF(folio({ status: 'EXPIRED', canCancel: false }))
    await tick(2 * 60 * 60_000 + 40 * 60_000) // 30 min de plazo + 2 h
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(10 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(n)
  })
  it('lo canceló el negocio: «Si tienes dudas, pregunta en caja.» y «Volver al menú»', async () => {
    await showF(folio({ status: 'CANCELLED_BY_STAFF', canCancel: false }))
    expect(screen.getByRole('heading', { name: 'El negocio canceló tu pedido' })).toBeTruthy()
    expect(screen.getByText('Si tienes dudas, pregunta en caja.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Volver al menú' })).toBeTruthy()
  })
  it('sin red: el folio sigue a la vista con «Sin conexión: te enseñamos lo último que supimos…», en ámbar, y sin cuenta regresiva', async () => {
    await showF(folio())
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    expect(screen.getByText(/Sin conexión: te enseñamos lo último que supimos/)).toBeTruthy()
    expect(screen.getByText('W7K3P')).toBeTruthy()
    expect(screen.getByText('Se cancela solo a las 13:30 si no pasas a pagar.')).toBeTruthy()
    expect(screen.queryByText(/^Faltan/)).toBeNull()
    expect(document.querySelector('.avq-o-notice--warn')).toBeTruthy()
    expect(document.querySelector('.avq-o-notice--error')).toBeNull()
  })
  it('sin red y pagado: el «PAGADO» sigue a la vista', async () => {
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    expect(screen.getByText(/lo último que supimos/)).toBeTruthy()
    expect(document.querySelector('.avq-o-paid')!.textContent).toContain('PAGADO')
  })
  it('en inglés', async () => {
    await showF(folio(), 'en')
    expect(screen.getByRole('heading', { name: 'Go pay at the counter' })).toBeTruthy()
    expect(screen.getByText('Your order number')).toBeTruthy()
    cleanup()
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false }), 'en')
    expect(screen.getByRole('heading', { name: 'Paid! They are preparing it' })).toBeTruthy()
    expect(document.querySelector('.avq-o-paid')!.textContent).toContain('PAID')
  })
  it('«Mi equipo» (requiresAcceptance true o ausente) no cambia', async () => {
    for (const requiresAcceptance of [true, undefined]) {
      await showF(tr({ requiresAcceptance }))
      expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
      expect(screen.getByText('Dilo en el mostrador al recoger.')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Cancelar pedido' })).toBeTruthy()
      expect(document.querySelector('.avq-o-paid')).toBeNull()
      cleanup()
    }
  })

  // ---- W3b ----
  it('R67: con paidAt y customerName dice «<Nombre> · pagado hoy a las HH:MM» (el nombre del servidor gana al guardado)', async () => {
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false, customerName: 'Ana María', paidAt: '2026-10-17T19:14:00Z' }))
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana María · pagado hoy a las 13:14')
  })
  it('R67: con paidAt y sin ningún nombre: «Pagado hoy a las HH:MM»; sin paidAt, el texto honesto de antes', async () => {
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false, paidAt: '2026-10-17T19:14:00Z' }), 'es', null)
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Pagado hoy a las 13:14')
    cleanup()
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana · pagado hoy')
  })
  it('R67: con unitPrice/total por renglón, el folio por pagar los muestra; sin ellos, no hay precios', async () => {
    const items = [
      { name: 'Latte', quantity: 2, note: null, modifiers: [], unitPrice: 65, total: 130 },
      { name: 'Shake', quantity: 1, note: null, modifiers: [], unitPrice: 69, total: 69 },
    ]
    await showF(folio({ items, total: 199 }))
    const rows = Array.from(document.querySelectorAll('.avq-o-ticket__lines > li'))
    expect(rows[0].textContent).toContain('$130')
    expect(rows[1].textContent).toContain('$69')
    cleanup()
    await showF(folio())
    expect(document.querySelector('.avq-o-ticket__price')).toBeNull()
  })
  it('pulido W10 (1c): el precio de cada producto va a la derecha del renglón, no debajo del nombre', async () => {
    const items = [{ name: 'Latte', quantity: 1, note: null, modifiers: [{ name: 'Leche de almendra', quantity: 1 }], unitPrice: 65, total: 65 }]
    await showF(folio({ items, total: 65 }))
    const li = document.querySelector('.avq-o-ticket__lines > li')!
    const precio = li.querySelector('.avq-o-ticket__price')!
    // El precio es hermano del bloque del nombre (la fila los reparte a los lados), no un renglón dentro del nombre.
    expect(precio.parentElement).toBe(li)
    expect(precio.textContent).toBe('$65')
    expect(li.textContent).toBe('1 × LatteLeche de almendra$65')
  })
  it('pulido W1: pagado en caja con el estado todavía en «por pagar» (paid: true): ni «Si cierras esta página…» ni «Pagas en caja…»', async () => {
    await showF(folio({ paid: true, canCancel: false, paidAt: '2026-10-17T19:05:00Z' }))
    expect(screen.getByRole('heading', { name: '¡Pagado! Lo están preparando' })).toBeTruthy()
    expect(screen.queryByText('Si cierras esta página, en caja te encuentran por tu nombre.')).toBeNull()
    expect(screen.queryByText('Pagas en caja: tarjeta o efectivo. IVA incluido.')).toBeNull()
    expect(screen.getByText('Pagado', { selector: '.avq-o-total__tax' })).toBeTruthy()
  })
  it('m3: pasada la hora límite no hay «Faltan 1 min» (se oculta el chip)', async () => {
    await showF(folio())
    await tick(30 * 60_000 + 5_000)
    expect(screen.queryByText(/^Faltan/)).toBeNull()
    expect(document.querySelector('.avq-o-chip')).toBeNull()
  })
  it('m3: el reloj de 1 s no corre al entregar ni en un cancelado; sí en un pagado sin entregar', async () => {
    const spy = vi.spyOn(globalThis, 'setInterval')
    const ticks = () => spy.mock.calls.filter(c => c[1] === 1000).length
    await showF(folio({ status: 'COMPLETED', paid: true, canCancel: false }))
    expect(screen.queryByText(/^En vivo/)).toBeNull()
    expect(ticks()).toBe(0)
    cleanup()
    await showF(folio({ status: 'CANCELLED_BY_STAFF', canCancel: false }))
    expect(ticks()).toBe(0)
    cleanup()
    await showF(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    expect(ticks()).toBe(1)
    spy.mockRestore()
  })
  it('W3c: un vencido ya pagado SIGUE consultando (el servidor lo revive) y sigue su avance hasta «¡Listo para recoger!»', async () => {
    await showF(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    expect(screen.getByRole('heading', { name: '¡Pagado! Lo están preparando' })).toBeTruthy()
    expect(screen.getByText(/^En vivo/)).toBeTruthy()
    await tick(3000)
    expect(screen.getByText('En vivo · 13:00:03')).toBeTruthy() // el reloj sigue corriendo
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'READY', paid: true, canCancel: false }))
    await tick(10_000)
    expect(screen.getByRole('heading', { name: '¡Listo para recoger!' })).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'COMPLETED', paid: true, canCancel: false }))
    await tick(10_000)
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(n) // sólo al entregar se detiene
  })

  // ---- Codex r1 (R79) ----
  it('#2: cancelado por el negocio sigue consultando 2 h y, si llega dinero (el servidor lo pasa a ACCEPTED), muestra «¡Pagado!»', async () => {
    await showF(folio({ status: 'CANCELLED_BY_STAFF', canCancel: false }))
    await tick(60 * 60_000)
    expect(screen.getByRole('heading', { name: 'El negocio canceló tu pedido' })).toBeTruthy()
    vi.mocked(getTracking).mockResolvedValue(folio({ status: 'ACCEPTED', paid: true, canCancel: false }))
    await tick(10_000)
    expect(screen.getByRole('heading', { name: '¡Pagado! Lo están preparando' })).toBeTruthy()
    expect(screen.getByText(/^En vivo/)).toBeTruthy()
  })
  it('#2: cancelado por la clienta también sigue; pasadas 2 h sin dinero deja de consultar', async () => {
    await showF(folio({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
    await tick(60 * 60_000)
    expect(vi.mocked(getTracking).mock.calls.length).toBeGreaterThan(1)
    await tick(2 * 60 * 60_000)
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(10 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(n)
  })
  it('#4: con abono sin pagar del todo: sin cuenta regresiva ni «Se cancela solo», dice «Ya pagaste $50 · Falta $84: págalo en caja»', async () => {
    await showF(folio({ amountPaid: 50, remaining: 84 }))
    expect(screen.getByRole('heading', { name: 'Pasa a pagar en caja' })).toBeTruthy()
    expect(screen.getByText('Ya pagaste $50 · Falta $84: págalo en caja')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Se cancela solo|Faltan \d+ min/)
    expect(document.querySelector('.avq-o-chip')).toBeNull()
    cleanup()
    await showF(folio({ amountPaid: 50, remaining: 84 }), 'en')
    expect(screen.getByText('You already paid $50 · $84 left: pay it at the counter')).toBeTruthy()
  })
  it('#4: sin los campos (o con abono 0) se comporta como hoy', async () => {
    await showF(folio({ amountPaid: 0, remaining: 134 }))
    expect(screen.getByText('Se cancela solo a las 13:30 si no pasas a pagar.')).toBeTruthy()
    expect(screen.getByText('Faltan 30 min')).toBeTruthy()
  })
  it('#7: pagado el mismo día ⇒ «pagado hoy a las»; pasada la medianoche del negocio ⇒ con la fecha (en la zona del negocio)', async () => {
    // 23:59 del 6 nov en CDMX = 05:59Z del 7. Ahora: 7 nov 13:00 CDMX.
    vi.setSystemTime(new Date('2026-11-07T19:00:00Z'))
    localStorage.clear()
    const mk = (paidAt: string, locale: 'es' | 'en') => {
      vi.mocked(getTracking).mockResolvedValue(folio({ status: 'ACCEPTED', paid: true, canCancel: false, paidAt }))
      const st = makeStore(null, null, locale)
      saveLastOrder(st.slug, { trackingToken: T32, orderNumber: 'W7K3P', name: 'Ana' })
      st.trackingToken.value = T32
      st.go('tracking')
      render(withStore(st, <TrackingScreen />))
    }
    mk('2026-11-07T17:14:00Z', 'es') // 11:14 de hoy
    await flush()
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana · pagado hoy a las 11:14')
    cleanup()
    mk('2026-11-07T05:59:00Z', 'es') // 23:59 de AYER en CDMX
    await flush()
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana · pagado el 6 nov a las 23:59')
    cleanup()
    mk('2026-11-07T05:59:00Z', 'en')
    await flush()
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana · paid on Nov 6 at 11:59 PM')
  })
  it('Wc1-m1: un cancelado que dice `paid` sigue consultando hasta las 24 h de su hora y luego deja de consultar', async () => {
    await showF(folio({ status: 'CANCELLED_BY_STAFF', paid: true, canCancel: false }))
    vi.setSystemTime(new Date('2026-10-18T10:00:00Z')) // ~15 h después: sigue
    await tick(10_000)
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(10_000)
    expect(vi.mocked(getTracking).mock.calls.length).toBeGreaterThan(n)
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z')) // > 24 h
    await tick(10_000)
    const m = vi.mocked(getTracking).mock.calls.length
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(m)
  })
  it('tope: un EXPIRED con `paid` que nadie revive deja de consultarse a las 24 h', async () => {
    await showF(folio({ status: 'EXPIRED', paid: true, canCancel: false }))
    vi.setSystemTime(new Date('2026-10-18T10:00:00Z')) // ~15 h: sigue
    await tick(10_000)
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(10_000)
    expect(vi.mocked(getTracking).mock.calls.length).toBeGreaterThan(n)
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z')) // > 24 h
    await tick(10_000)
    const m = vi.mocked(getTracking).mock.calls.length
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(m)
  })
  it('R85 #4: un EXPIRED pagado recibido a las 23 h, y luego lecturas que fallan hasta pasar las 24 h ⇒ ya no se agenda ninguna', async () => {
    await showF(folio({ status: 'EXPIRED', paid: true, canCancel: false })) // llega con la hora límite 13:30
    vi.setSystemTime(new Date('2026-10-18T12:30:00Z')) // 23 h después de la hora límite
    await tick(10_000)
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    vi.setSystemTime(new Date('2026-10-18T20:00:00Z')) // > 24 h, sin una sola respuesta buena desde entonces
    await tick(10_000)
    const n = vi.mocked(getTracking).mock.calls.length
    await tick(120_000)
    expect(getTracking).toHaveBeenCalledTimes(n)
  })
})

describe('W4: el seguimiento avisa a «Mi cuenta» cuando su folio cambia', () => {
  it('pagado entre dos lecturas ⇒ avoqado:folio-cambio con el negocio, el folio y su estado; sin cambio, nada', async () => {
    const oido = vi.fn()
    document.addEventListener('avoqado:folio-cambio', oido)
    const s = await show(tr())
    await tick(10_000) // misma respuesta: no hay cambio
    expect(oido).not.toHaveBeenCalled()
    vi.mocked(getTracking).mockResolvedValue(tr({ status: 'ACCEPTED', paid: true, canCancel: false }))
    await tick(10_000)
    expect(oido).toHaveBeenCalledTimes(1)
    expect(oido.mock.calls[0][0].detail).toMatchObject({ slug: s.slug, trackingToken: 'T'.repeat(32), status: 'ACCEPTED', paid: true })
    document.removeEventListener('avoqado:folio-cambio', oido)
  })
})

describe('hz:be9ff982:D1: el seguimiento también avisa a «Mi cuenta» cuando vence o cuando ella llega', () => {
  it('su estado y su «pagado» siguen iguales, pero ya no dice lo mismo', async () => {
    const al = (vencido?: boolean) => tr({
      status: 'ACCEPTED', paid: true, canCancel: false, paymentMode: 'CARD_ONLINE', requiresAcceptance: false, cardStatus: 'CAPTURED',
      ...(vencido === undefined ? {} : { alLlegar: { pagado: true, valeHasta: '2026-10-18T04:00:00Z', vencido } }),
    })
    const oido = vi.fn()
    document.addEventListener('avoqado:folio-cambio', oido)
    await show(al(false))
    await tick(10_000)
    expect(oido).not.toHaveBeenCalled()
    for (const [r, veces] of [[al(true), 1], [al(), 2]] as const) {
      vi.mocked(getTracking).mockResolvedValue(r)
      await tick(10_000)
      expect(oido).toHaveBeenCalledTimes(veces)
    }
    document.removeEventListener('avoqado:folio-cambio', oido)
  })

  it('y cuando cambia su devolución: en camino, hecha, cerrada o regresada por el banco', async () => {
    const d = (over: Partial<Tracking> = {}) =>
      tr({ status: 'ACCEPTED', paid: true, canCancel: false, paymentMode: 'CARD_ONLINE', requiresAcceptance: false, cardStatus: 'CAPTURED', ...over })
    const oido = vi.fn()
    document.addEventListener('avoqado:folio-cambio', oido)
    await show(d())
    const refundedAt = '2026-10-17T21:00:00Z'
    const pasos: [Partial<Tracking>, number][] = [
      [{ refund: { status: 'PENDING', medio: 'TARJETA' } }, 10_000], [{ refund: { status: 'DONE', medio: 'TARJETA' } }, 10_000],
      [{ refund: { status: 'DONE', medio: 'TARJETA' }, refundedAt }, 10_000], [{ refund: { status: 'REVERSED', medio: 'TARJETA' }, refundedAt }, 10 * 60_000],
    ]
    for (const [i, [over, ms]] of pasos.entries()) {
      vi.mocked(getTracking).mockResolvedValue(d(over))
      await tick(ms)
      expect(oido, JSON.stringify(over)).toHaveBeenCalledTimes(i + 1)
    }
    document.removeEventListener('avoqado:folio-cambio', oido)
  })
})

describe('W5: el seguimiento dice lo que ganó y lo que regresó (S14)', () => {
  const NOW = '2026-10-17T19:00:00Z'
  const T32 = 'T'.repeat(32)
  const folio = (over: Partial<Tracking> = {}): Tracking => tr({
    orderNumber: 'W7K3P', requiresAcceptance: false, channel: 'QR', canCancel: true, total: 69,
    acceptDeadlineAt: '2026-10-17T19:30:00Z',
    items: [
      { name: 'Latte', quantity: 1, note: null, modifiers: [], unitPrice: 65, total: 65 },
      { name: 'Shake de proteína', quantity: 1, note: null, modifiers: [], unitPrice: 69, total: 69 },
    ],
    ...over,
  })
  const pagado = (over: Partial<Tracking> = {}) => folio({ status: 'ACCEPTED', paid: true, canCancel: false, paidAt: '2026-10-17T19:14:00Z', ...over })
  async function showW(t: Tracking, locale: 'es' | 'en' = 'es') {
    vi.setSystemTime(new Date(NOW))
    localStorage.clear()
    vi.mocked(getTracking).mockResolvedValue(t)
    const s = makeStore(null, null, locale)
    saveLastOrder(s.slug, { trackingToken: T32, orderNumber: 'W7K3P', name: 'Ana' })
    s.trackingToken.value = T32
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    await flush()
    return s
  }
  const fila = (label: string) => screen.getByText(label).parentElement!.textContent

  it('pagado con un sello ⇒ «Sumaste 1 sello (7 de 10)», en verde', async () => {
    await showW(pagado({ lealtad: { sello: { ganados: 7, meta: 10 } } }))
    const t = screen.getByText('Sumaste 1 sello (7 de 10)')
    expect(t.closest('.avq-o-notice--ok')).toBeTruthy()
  })
  it('codex-w5w6-r1 #3: la cartilla de ese sello ya está llena ⇒ «Sumaste 1 sello (cartilla completa)»; nunca dice que ESTA compra la completó', async () => {
    // El SERVIDOR manda el contador de HOY de la cartilla donde cayó el sello: la compra 1 vista después de que la 10 la llenó dice 10/10.
    await showW(pagado({ lealtad: { sello: { ganados: 10, meta: 10 } } }))
    expect(screen.getByText('Sumaste 1 sello (cartilla completa)')).toBeTruthy()
    expect(screen.queryByText(/completaste/)).toBeNull()
    expect(screen.queryByText(/10 de 10/)).toBeNull()
  })
  it('con puntos ⇒ «Sumaste 42 puntos»; con sello y puntos, las dos', async () => {
    await showW(pagado({ lealtad: { puntos: 42 } }))
    expect(screen.getByText('Sumaste 42 puntos')).toBeTruthy()
    cleanup()
    await showW(pagado({ lealtad: { sello: { ganados: 3, meta: 8 }, puntos: 1 } }))
    expect(screen.getByText('Sumaste 1 sello (3 de 8)')).toBeTruthy()
    expect(screen.getByText('Sumaste 1 punto')).toBeTruthy()
  })
  it('sin lealtad (null o sin el campo) no dice nada: nunca «no sumaste»', async () => {
    await showW(pagado({ lealtad: null }))
    expect(screen.queryByText(/Sumaste/)).toBeNull()
    expect(screen.queryByText(/no sumaste/i)).toBeNull()
    cleanup()
    await showW(pagado())
    expect(screen.queryByText(/Sumaste/)).toBeNull()
  })
  it('beneficioRegresado ⇒ «Tus beneficios regresaron a tu cuenta» / «Úsalos en tu próximo pedido.» (1i·2)', async () => {
    await showW(folio({ status: 'EXPIRED', canCancel: false, beneficioRegresado: true, beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1 }))
    expect(screen.getByRole('heading', { name: 'Se canceló tu pedido' })).toBeTruthy()
    const t = screen.getByText('Tus beneficios regresaron a tu cuenta')
    expect(t.closest('.avq-o-notice--ok')!.textContent).toContain('Úsalos en tu próximo pedido.')
  })
  it('beneficioRegresado false no dice nada', async () => {
    await showW(folio({ beneficioRegresado: false, beneficios: [], beneficiosTotal: 0 }))
    expect(screen.queryByText(/regresaron a tu cuenta/)).toBeNull()
  })
  it('por pagar con beneficios: cada fila con −$X encima del total, y «Total a pagar» (1i)', async () => {
    await showW(folio({ beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1 }))
    expect(fila('Café gratis')).toBe('Café gratis−$65')
    expect(screen.getByText('Café gratis').parentElement!.classList.contains('avq-o-total__row--ben')).toBe(true)
    expect(fila('Total a pagar')).toBe('Total a pagar$69')
    const sum = document.querySelector('.avq-o-ticket__sum')!
    expect(sum.textContent!.indexOf('Café gratis')).toBeLessThan(sum.textContent!.indexOf('Total a pagar'))
    expect(screen.getByText('Pagas en caja: tarjeta o efectivo. IVA incluido.')).toBeTruthy()
  })
  it('pagado con beneficios: la fila y «Pagaste $69», sin el «Pagado» suelto (1j)', async () => {
    await showW(pagado({ beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1, lealtad: { sello: { ganados: 1, meta: 10 } } }))
    expect(fila('Café gratis')).toBe('Café gratis−$65')
    expect(fila('Pagaste')).toBe('Pagaste$69')
    expect(document.querySelector('.avq-o-ticket__sum')!.textContent).not.toContain('Pagado')
    expect(screen.getByText('Sumaste 1 sello (1 de 10)')).toBeTruthy()
  })
  it('más filas que las publicadas ⇒ «y 2 más» (nunca se recorta en silencio)', async () => {
    const diez = Array.from({ length: 10 }, (_, i) => ({ nombre: `Descuento ${i + 1}`, monto: 1 }))
    await showW(folio({ beneficios: diez, beneficiosTotal: 12 }))
    expect(screen.getByText('Descuento 10')).toBeTruthy()
    expect(screen.getByText('y 2 más')).toBeTruthy()
  })
  it('una fila sin nombre dice «Descuento»', async () => {
    await showW(folio({ beneficios: [{ nombre: '', monto: 5 }], beneficiosTotal: 1 }))
    expect(fila('Descuento')).toBe('Descuento−$5')
  })
  it('sin los campos nuevos, como hoy: «Total», «Pagado», ni filas ni avisos', async () => {
    await showW(pagado())
    expect(fila('Total')).toBe('Total$69')
    expect(document.querySelector('.avq-o-ticket__sum')!.textContent).toBe('Total$69Pagado')
    expect(document.querySelector('.avq-o-total__row--ben')).toBeNull()
    expect(screen.queryByText(/regresaron/)).toBeNull()
  })
  it('pedido de «Mi equipo» también: filas y «Sumaste», con «Total»', async () => {
    await showW(tr({ status: 'ACCEPTED', paid: true, canCancel: false, total: 105, beneficios: [{ nombre: 'Recompensas — 340 puntos', monto: 34 }], beneficiosTotal: 1, lealtad: { puntos: 10 } }))
    expect(fila('Recompensas — 340 puntos')).toBe('Recompensas — 340 puntos−$34')
    expect(fila('Total')).toBe('Total$105')
    expect(screen.getByText('Sumaste 10 puntos')).toBeTruthy()
  })
  it('sin red: se queda lo último que supo, con «Sumaste» y las filas', async () => {
    await showW(pagado({ beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1, lealtad: { sello: { ganados: 7, meta: 10 } } }))
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await tick(10_000)
    expect(screen.getByText('Sin conexión: te enseñamos lo último que supimos; se actualiza solo al volver.')).toBeTruthy()
    expect(screen.getByText('Sumaste 1 sello (7 de 10)')).toBeTruthy()
    expect(fila('Café gratis')).toBe('Café gratis−$65')
  })
  it('en inglés', async () => {
    await showW(pagado({ beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 12, lealtad: { sello: { ganados: 7, meta: 10 }, puntos: 42 } }), 'en')
    expect(screen.getByText('You earned 1 stamp (7 of 10)')).toBeTruthy()
    expect(screen.getByText('You earned 42 points')).toBeTruthy()
    expect(fila('You paid')).toBe('You paid$69')
    expect(screen.getByText('and 11 more')).toBeTruthy()
    cleanup()
    await showW(folio({ status: 'EXPIRED', canCancel: false, beneficioRegresado: true, beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1, lealtad: { sello: { ganados: 10, meta: 10 } } }), 'en')
    expect(screen.getByText('Your rewards went back to your account')).toBeTruthy()
    expect(screen.getByText('Use them on your next order.')).toBeTruthy()
    expect(screen.getByText('You earned 1 stamp (card complete)')).toBeTruthy()
    cleanup()
    await showW(folio({ beneficios: [{ nombre: 'Café gratis', monto: 65 }], beneficiosTotal: 1 }), 'en')
    expect(fila('Total to pay')).toBe('Total to pay$69')
  })
})

describe('D661: el seguimiento de un pedido pagado con tarjeta en «Nadie»', () => {
  beforeEach(() => { vi.setSystemTime(new Date('2026-10-17T19:05:00Z')) }) // 13:05 en CDMX, el día del pedido
  /** Un pedido de «Nadie» con tarjeta: por omisión, apartado y sin abrir. */
  const nc = (over: Partial<Tracking> = {}) =>
    tr({ paymentMode: 'CARD_ONLINE', requiresAcceptance: false, cardStatus: 'AUTHORIZED', canCancel: false, orderNumber: 'W7K3P', ...over })
  /** Cobrado: una caja lo abrió. */
  const cobrado = (over: Partial<Tracking> = {}) =>
    nc({ status: 'ACCEPTED', cardStatus: 'CAPTURED', paid: true, customerName: 'Ana', paidAt: '2026-10-17T19:03:00Z', ...over })
  const money = () => document.querySelector('.avq-o-total__tax')?.textContent ?? null
  const heading = () => document.querySelector('.avq-o-title')?.textContent ?? null
  const cancelBtn = () => screen.queryByRole('button', { name: /Cancelar/ })

  it('seguimiento AUTHORIZED: «Avisando a {{negocio}}… se te cobra cuando abra tu pedido» (el verbo de antes de pagar), sin botón de cancelar', async () => {
    for (const cardStatus of ['AUTHORIZED', 'CONFIRMING'] as const) {
      vi.mocked(getTracking).mockReset()
      await show(nc({ cardStatus }))
      expect(heading(), cardStatus).toBe('Avisando a Flautas… se te cobra cuando abra tu pedido.') // limpieza final (6): como antes de pagar
      expect(cancelBtn()).toBeNull()
      // Nada de «Mi equipo» ni del folio de caja: nadie lo acepta y no se paga en caja.
      expect(document.body.textContent).not.toMatch(/acept|Pasa a pagar|Enséñalo en caja|Pagas en caja|Faltan/)
      // Ronda 1 M6: ninguna caja lo ha recibido todavía, así que el ticket no habla del mostrador.
      expect(screen.queryByText('Dilo en el mostrador al recoger.'), cardStatus).toBeNull()
      expect(money()).toBeNull()
      expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Pedido')
      expect(screen.getByText('W7K3P')).toBeTruthy()
      await tick(10_000)
      expect(getTracking, cardStatus).toHaveBeenCalledTimes(2) // en curso: sigue consultando
      cleanup()
    }
  })

  it('CAPTURED + ACCEPTED: «Pagado», folio y «pasa por él»', async () => {
    await show(cobrado())
    expect(heading()).toBe('¡Pagado! Lo están preparando')
    expect(screen.getByText('Pasa por él con tu nombre o tu folio.')).toBeTruthy()
    expect(screen.getByText(/PAGADO/)).toBeTruthy()
    expect(screen.getByText('W7K3P')).toBeTruthy()
    expect(screen.getByText('Ana · pagado hoy a las 13:03')).toBeTruthy()
    expect(progress()!.querySelector('[aria-current="step"]')!.textContent).toBe('Pagado')
    expect(cancelBtn()).toBeNull()
    cleanup()
    await show(cobrado({ estimatedReadyAt: '2026-10-17T19:30:00Z' }))
    expect(screen.getByText('Estará listo como a las 13:30. Pasa por él con tu nombre o tu folio.')).toBeTruthy()
    cleanup()
    await show(cobrado({ status: 'READY' }))
    expect(heading()).toBe('¡Listo para recoger!')
    expect(screen.getByText('Pasa por él con tu nombre o tu folio.')).toBeTruthy()
    expect(document.title).toBe('¡Listo! · Flautas')
    cleanup()
    await show(cobrado({ status: 'COMPLETED' }))
    expect(heading()).toBe('Entregado')
    expect(screen.getByText('¡Gracias, Ana!')).toBeTruthy()
  })

  it('EXPIRED o REJECTED: «no pudo atender tu pedido. No se te cobró»', async () => {
    const LIBRE = 'Flautas no pudo atender tu pedido. No se te cobró.'
    for (const over of [
      { status: 'EXPIRED', cardStatus: 'RELEASED' },
      { status: 'REJECTED', rejectReason: 'PAYMENT_FAILED', cardStatus: 'RELEASED' },
      { status: 'REJECTED', rejectReason: 'PAYMENT_FAILED', cardStatus: null }, // la captura falló: sin cargo
    ] as Partial<Tracking>[]) {
      vi.mocked(getTracking).mockReset()
      await show(nc(over))
      expect(heading(), JSON.stringify(over)).toBe(LIBRE)
      expect(money()).toBe('Si viste un cargo, tu banco lo liberará en unos días.')
      expect(document.body.textContent).not.toMatch(/no contestó a tiempo|No se pudo cobrar tu tarjeta/)
      expect(cancelBtn()).toBeNull()
      await tick(60_000)
      expect(getTracking).toHaveBeenCalledTimes(1) // final y sin dinero en duda
      cleanup()
    }
    // Con el apartado todavía liberándose no se promete «No se te cobró» (la regla de siempre: el dinero en duda no se afirma).
    vi.mocked(getTracking).mockReset()
    await show(nc({ status: 'EXPIRED', cardStatus: 'RELEASING' }))
    expect(heading()).toBe('Flautas no pudo atender tu pedido.')
    expect(money()).toBe('Estamos liberando tu tarjeta…')
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
  })

  it('devuelto: dice si está pendiente, hecha o revertida y su medio real (tarjeta, saldo, efectivo, transferencia), según refund del servidor', async () => {
    const DEVUELTO = '2026-10-17T21:00:00Z'
    const REVERTIDA = 'Tu banco regresó la devolución: Flautas todavía te la debe.'
    const casos: [Partial<Tracking>, string, string | null][] = [
      [{ refund: { status: 'PENDING', medio: 'TARJETA' } }, 'Devolviendo tu pago…', 'Tu devolución va en camino a tu tarjeta.'],
      [{ status: 'COMPLETED', refundedAt: DEVUELTO, refund: { status: 'DONE', medio: 'TARJETA' } }, 'Devuelto', 'Te devolvieron tu pago a tu tarjeta.'],
      [{ status: 'COMPLETED', refundedAt: DEVUELTO, refund: { status: 'DONE', medio: 'SALDO' } }, 'Devuelto', 'Te devolvieron tu pago como saldo a favor en Flautas.'],
      [{ status: 'COMPLETED', refundedAt: DEVUELTO, refund: { status: 'DONE', medio: 'EFECTIVO' } }, 'Devuelto', 'Te devolvieron tu pago en efectivo.'],
      [{ status: 'COMPLETED', refundedAt: DEVUELTO, refund: { status: 'DONE', medio: 'TRANSFERENCIA' } }, 'Devuelto', 'Te devolvieron tu pago por transferencia.'],
      // Ronda 1 I1: el banco regresó la devolución: el titular nunca dice «Devuelto» (con o sin refundedAt), y la línea no lo repite.
      [{ status: 'COMPLETED', refundedAt: DEVUELTO, refund: { status: 'REVERSED', medio: 'TARJETA' } }, REVERTIDA, null],
      [{ refund: { status: 'REVERSED', medio: 'TARJETA' } }, REVERTIDA, null],
      // «Devuelto» es refundedAt: una devolución hecha sin el pedido cerrado todavía no lo dice.
      [{ refund: { status: 'DONE', medio: 'TARJETA' } }, 'Devolviendo tu pago…', 'Te devolvieron tu pago a tu tarjeta.'],
      // «No lo recogió» y luego se lo devolvieron: manda la devolución.
      [{ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z', refund: { status: 'PENDING', medio: 'TARJETA' } }, 'Devolviendo tu pago…', 'Tu devolución va en camino a tu tarjeta.'],
    ]
    for (const [over, head, line] of casos) {
      vi.mocked(getTracking).mockReset()
      await show(cobrado(over))
      expect(heading(), JSON.stringify(over)).toBe(head)
      expect(money(), JSON.stringify(over)).toBe(line)
      // Ya no es para recoger: sin el sello de pagado, sin avance y sin «pasa por él».
      expect(document.body.textContent).not.toMatch(/PAGADO|Pasa por él|¡Pagado!/)
      expect(progress()).toBeNull()
      cleanup()
    }
  })

  it('con una devolución pendiente el seguimiento sigue consultando, y al volver a la vista relee aunque el pedido esté en estado final', async () => {
    // Final (no lo recogió) con la devolución en camino: sigue consultando hasta que se hace.
    await show(cobrado({ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z', refund: { status: 'PENDING', medio: 'TARJETA' } }))
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockResolvedValue(
      cobrado({ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z', refundedAt: '2026-10-18T11:00:00Z', refund: { status: 'DONE', medio: 'TARJETA' } }),
    )
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    expect(heading()).toBe('Devuelto')
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(3) // hecha: deja el sondeo de cada 10 s…
    await tick(9 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(4) // …y, a la vista, relee a los 10 min (ronda 2 #3: el banco puede regresarla)
    // Vuelve a la pestaña: relee aunque el pedido ya sea final (el negocio pudo devolver después; luego se revirtió).
    vi.mocked(getTracking).mockResolvedValue(
      cobrado({ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z', refundedAt: '2026-10-18T11:00:00Z', refund: { status: 'REVERSED', medio: 'TARJETA' } }),
    )
    visibility = 'hidden'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    visibility = 'visible'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(5)
    expect(heading()).toBe('Tu banco regresó la devolución: Flautas todavía te la debe.')
    expect(money()).toBeNull()
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(5) // la relectura no reanuda el sondeo de cada 10 s
    cleanup()
    // Entregado (final) y luego el negocio empieza a devolver: al volver a la vista se entera y vuelve a consultar.
    vi.mocked(getTracking).mockReset()
    await show(cobrado({ status: 'COMPLETED' }))
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    vi.mocked(getTracking).mockResolvedValue(cobrado({ status: 'COMPLETED', refund: { status: 'PENDING', medio: 'TARJETA' } }))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(heading()).toBe('Devolviendo tu pago…')
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3) // pendiente: el sondeo se reanuda
  })

  it('ronda 1 M3: una devolución hecha con el pedido aún sin cerrar «Devuelto» sigue consultando hasta que llega refundedAt', async () => {
    // El cobro con tarjeta cierra «Devuelto» en otro paso (o en el barrido): mientras tanto no se deja de consultar.
    const NO_LO_RECOGIO = '2026-10-18T10:00:00Z'
    await show(cobrado({ status: 'COMPLETED', notPickedUpAt: NO_LO_RECOGIO, refund: { status: 'DONE', medio: 'TARJETA' } }))
    expect(heading()).toBe('Devolviendo tu pago…')
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockResolvedValue(
      cobrado({ status: 'COMPLETED', notPickedUpAt: NO_LO_RECOGIO, refundedAt: '2026-10-18T11:00:00Z', refund: { status: 'DONE', medio: 'TARJETA' } }),
    )
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
    expect(heading()).toBe('Devuelto')
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(3) // ya cerrado «Devuelto»: deja el sondeo de cada 10 s
  })

  it('ronda 1 M8: la devolución en camino deja de consultarse a las 2 h; al volver a la vista relee sin reanudar el sondeo', async () => {
    const NO_LO_RECOGIO = '2026-10-18T10:00:00Z'
    await show(cobrado({ status: 'COMPLETED', notPickedUpAt: NO_LO_RECOGIO, refund: { status: 'PENDING', medio: 'TARJETA' } }))
    await tick(2 * 60 * 60_000 - 20_000)
    const antes = vi.mocked(getTracking).mock.calls.length
    expect(antes).toBeGreaterThan(700) // casi 2 h, cada 10 s
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(antes + 1) // todavía dentro de las 2 h
    await tick(10 * 60_000)
    const tope = vi.mocked(getTracking).mock.calls.length
    expect(tope).toBeLessThanOrEqual(antes + 2) // pasadas las 2 h ya no consulta
    await tick(60 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(tope)
    // Al volver a la pestaña relee una vez (lo que pase después lo trae esa lectura) y no reanuda el sondeo de cada 10 s.
    visibility = 'hidden'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    visibility = 'visible'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(tope + 1)
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(tope + 1)
    // La relectura trae la devolución ya hecha y cerrada: «Devuelto».
    vi.mocked(getTracking).mockResolvedValue(
      cobrado({ status: 'COMPLETED', notPickedUpAt: NO_LO_RECOGIO, refundedAt: '2026-10-18T14:00:00Z', refund: { status: 'DONE', medio: 'TARJETA' } }),
    )
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(tope + 2)
    expect(heading()).toBe('Devuelto')
  })

  it('ronda 2 #3 (Ruling 56): «Devuelto» a la vista se relee cada 10 min y dice cuándo se verificó; si el banco la regresa, lo dice', async () => {
    const NO_LO_RECOGIO = '2026-10-18T10:00:00Z'
    const devuelto = (status: 'DONE' | 'REVERSED') =>
      cobrado({ status: 'COMPLETED', notPickedUpAt: NO_LO_RECOGIO, refundedAt: '2026-10-18T11:00:00Z', refund: { status, medio: 'TARJETA' } })
    await show(devuelto('DONE'))
    expect(heading()).toBe('Devuelto')
    // Bajo la línea del dinero, la hora del negocio de la última lectura buena (19:05 UTC = 13:05 en CDMX).
    expect(screen.getByText('Actualizado a las 13:05')).toBeTruthy()
    await tick(9 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    vi.mocked(getTracking).mockResolvedValue(devuelto('REVERSED'))
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(heading()).toBe('Tu banco regresó la devolución: Flautas todavía te la debe.')
    expect(screen.getByText('Actualizado a las 13:15')).toBeTruthy()
    // Hasta 24 h desde que esta vista vio «Devuelto»; después ya no (al volver a la vista relee, como siempre).
    await tick(24 * 60 * 60_000)
    const hasta = vi.mocked(getTracking).mock.calls.length
    expect(hasta).toBeGreaterThan(140) // cada 10 min durante 24 h
    await tick(2 * 60 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(hasta)
  })

  it('ronda 2 #3: con la pestaña oculta no relee; al volver a verse relee y sigue cada 10 min', async () => {
    await show(cobrado({ status: 'COMPLETED', refundedAt: '2026-10-18T11:00:00Z', refund: { status: 'DONE', medio: 'SALDO' } }))
    visibility = 'hidden'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await tick(60 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    visibility = 'visible'
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(2)
    await tick(10 * 60_000)
    expect(getTracking).toHaveBeenCalledTimes(3)
  })

  it('ronda 2 #3: «Actualizado a las HH:MM» sale en todo pedido con tarjeta ya final; en curso o en caja, no', async () => {
    for (const r of [
      nc({ status: 'EXPIRED', cardStatus: 'RELEASED' }), // «Nadie»
      tr({ paymentMode: 'CARD_ONLINE', status: 'CANCELLED_BY_STAFF', cardStatus: 'CAPTURED', canCancel: false }), // «Mi equipo»
    ]) {
      vi.mocked(getTracking).mockReset()
      await show(r)
      expect(screen.getByText('Actualizado a las 13:05'), r.status).toBeTruthy()
      cleanup()
    }
    for (const r of [nc(), cobrado(), tr({ status: 'COMPLETED', canCancel: false })]) {
      vi.mocked(getTracking).mockReset()
      await show(r)
      expect(screen.queryByText(/^Actualizado a las/), `${r.paymentMode} ${r.status}`).toBeNull()
      cleanup()
    }
  })

  it('ronda 2 #1: al ver resuelto el pago de su borrador, suelta la compra con tarjeta compartida entre pestañas', async () => {
    const cuerpo: CreateOrderBody = {
      items: [{ productId: 'p1', quantity: 1, modifiers: [] }], paymentMode: 'CARD_ONLINE', expectedTotal: '170.00', customer: { name: 'Ana' },
    }
    const abrir = async (r: Tracking) => {
      vi.mocked(getTracking).mockResolvedValue(r)
      const s = makeStore(null, null)
      const intento = abrirIntento(s.slug, cuerpo)!
      cerrarIntento(s.slug, intento, { trackingToken: 'T'.repeat(32) }) // su borrador espera el pago, con su página abierta
      s.trackingToken.value = 'T'.repeat(32)
      render(withStore(s, <TrackingScreen />))
      await flush()
      sessionStorage.clear() // otra pestaña
      return { slug: s.slug, key: intento.key }
    }
    // Todavía esperando el pago: la misma compra en otra pestaña sigue reusando su llave.
    const esperando = await abrir(tr({ status: 'AWAITING_PAYMENT', paymentMode: 'CARD_ONLINE', orderNumber: '' }))
    expect(abrirIntento(esperando.slug, cuerpo)!.key).toBe(esperando.key)
    cleanup()
    // Pagado: otra igual ya es una compra nueva.
    const pagado = await abrir(tr({ status: 'ACCEPTED', paymentMode: 'CARD_ONLINE', cardStatus: 'CAPTURED', paid: true }))
    expect(abrirIntento(pagado.slug, cuerpo)!.key).not.toBe(pagado.key)
  })

  it('COMPLETED con notPickedUpAt: «No lo recogiste»', async () => {
    await show(cobrado({ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z' }))
    expect(heading()).toBe('No lo recogiste')
    expect(screen.getByText('Si quieres que te devuelvan tu pago, habla con Flautas.')).toBeTruthy() // ronda 1 M7
    expect(money()).toBe('Tu pago se cobró.')
    expect(document.body.textContent).not.toMatch(/Entregado|¡Gracias|PAGADO|Pasa por él/)
    expect(progress()).toBeNull()
    expect(screen.getByText('W7K3P')).toBeTruthy()
  })

  it('pasada por familias (Ruling 87): «No lo recogiste» nunca contradice lo que leyó antes de pagar (el cobro se queda; nada de saldo a favor)', async () => {
    const leyo = createOrderT('es')('details.cardNadieNote', { negocio: 'Flautas' })
    expect(leyo).toContain('Si no lo recoges o cambias de opinión, no se te devuelve solo: lo decide Flautas.')
    expect(leyo).not.toMatch(/saldo a favor/)
    await show(cobrado({ status: 'COMPLETED', notPickedUpAt: '2026-10-18T10:00:00Z' }))
    expect(heading()).toBe('No lo recogiste')
    expect(money()).toBe('Tu pago se cobró.')
    expect(screen.getByText('Si quieres que te devuelvan tu pago, habla con Flautas.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/saldo a favor|No se te cobró|Te devolvieron|Devuelto/)
  })

  it('cancelar sólo si canCancel', async () => {
    await show(nc({ canCancel: false }))
    expect(cancelBtn()).toBeNull()
    cleanup()
    // El botón lo decide el SERVIDOR: si lo ofreciera, se pinta (y cancelar es el camino de siempre).
    await show(nc({ canCancel: true }))
    expect(screen.getByRole('button', { name: 'Cancelar pedido' })).toBeTruthy()
    cleanup()
    await show(cobrado({ canCancel: false }))
    expect(cancelBtn()).toBeNull()
  })

  it('«Mi equipo» conserva su prueba de devolución pendiente (TrackingScreen.test.tsx:504)', async () => {
    const REFUND_DUE = 'Tu tarjeta se cobró; el negocio te la devolverá.'
    const miEquipo = (over: Partial<Tracking> = {}) => tr({ paymentMode: 'CARD_ONLINE', canCancel: false, ...over })
    // La misma de la línea 504: cancelado por el negocio con la tarjeta cobrada. Aunque el servidor ya mande `refund`
    // (en «Mi equipo» una devolución parcial también llega como DONE), nada cambia y nunca dice «Devuelto».
    for (const refund of [undefined, { status: 'PENDING', medio: 'TARJETA' }, { status: 'DONE', medio: 'TARJETA' }] as Tracking['refund'][]) {
      for (const requiresAcceptance of [undefined, true]) {
        vi.mocked(getTracking).mockReset()
        await show(miEquipo({ status: 'CANCELLED_BY_STAFF', cardStatus: 'CAPTURED', requiresAcceptance, ...(refund ? { refund } : {}) }))
        expect(money(), JSON.stringify(refund)).toBe(REFUND_DUE)
        expect(heading()).toBe('El negocio canceló tu pedido.')
        expect(document.body.textContent).not.toMatch(/Devuelto|Devolviendo|Te devolvieron/)
        await tick(60_000)
        expect(getTracking).toHaveBeenCalledTimes(1) // «Mi equipo» final: deja de consultar como hoy
        cleanup()
      }
    }
    // Entregado con una devolución parcial: «Entregado» y «Tu pago se cobró.», como hoy.
    await show(miEquipo({ status: 'COMPLETED', cardStatus: 'CAPTURED', paid: true, refund: { status: 'DONE', medio: 'TARJETA' } }))
    expect(heading()).toBe('Entregado')
    expect(money()).toBe('Tu pago se cobró.')
  })

  it('en inglés', async () => {
    await show(nc(), 'en')
    expect(heading()).toBe("Notifying Flautas… you're charged when they open your order.")
    cleanup()
    await show(cobrado({ status: 'COMPLETED', refundedAt: '2026-10-17T21:00:00Z', refund: { status: 'DONE', medio: 'SALDO' } }), 'en')
    expect(heading()).toBe('Refunded')
    expect(money()).toBe('Your payment was refunded as store credit at Flautas.')
  })
})

describe('pedido guardado (pagar al llegar)', () => {
  const gv = (over: Partial<GuardadoVista> = {}): GuardadoVista => ({
    folio: 'W4K7', status: 'GUARDADO', valeHasta: '2026-12-05T20:00:00.000Z', abrimos: '2026-12-05T19:00:00.000Z', total: '84.00',
    lines: [{ name: 'Café de olla', quantity: 2, note: 'sin azúcar', modifiers: [{ name: 'Canela', quantity: 1 }] }], ...over,
  })
  // La zona del negocio es Tijuana (UTC-8): 20:00Z = 12:00 allá (en Ciudad de México serían las 14:00).
  const tijuana = infoOf({ venue: { slug: 'a', name: 'X', timezone: 'America/Tijuana', currency: 'MXN' } })
  const offline = () => new ApiError('Sin conexión', 0, undefined, undefined, true)
  async function showG(first: TrackingResponse, info: StoreInfo | null = tijuana, locale: 'es' | 'en' = 'es') {
    vi.setSystemTime(new Date('2026-12-05T13:00:00Z'))
    vi.mocked(getTracking).mockResolvedValue(first)
    const s = makeStore(info, null, locale)
    s.trackingToken.value = 'T'.repeat(32)
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    await flush()
    return s
  }
  const cancelBtn = () => screen.queryByRole('button', { name: 'Cancelar pedido' })

  // hz:a5bfc2b4:D1. La salida es a las 15:00Z = 7:00 en Tijuana; «hoy» son las 5:00 de allá.
  it('para la salida de una clase: a qué hora sale y que se paga antes; ni «todavía no se prepara» ni «vale hasta»', async () => {
    await showG({ guardado: gv({ abrimos: null, salida: { hora: '2026-12-05T15:00:00.000Z', clase: 'Lagree' } }) })
    expect(screen.getByText('Apuntado para tu salida de las 07:00')).toBeTruthy()
    expect(screen.getByText('Paga en la barra al llegar, antes de tu clase.')).toBeTruthy()
    expect(screen.queryByText(/Todavía no se prepara|ahí se prepara|Vale hasta/)).toBeNull()
    expect(cancelBtn()).toBeTruthy()
  })
  it('para la salida de mañana, con su día; sin la zona del negocio, sin hora; ya cancelado o vencido, como hoy', async () => {
    const salida = { hora: '2026-12-06T15:00:00.000Z', clase: 'Lagree' }
    await showG({ guardado: gv({ salida }) })
    expect(screen.getByText('Apuntado para tu salida de mañana a las 07:00')).toBeTruthy()
    cleanup()
    await showG({ guardado: gv({ salida }) }, null)
    expect(screen.getByText('Apuntado para tu salida')).toBeTruthy()
    cleanup()
    await showG({ guardado: gv({ salida, status: 'CANCELADO' }) })
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(screen.queryByText(/Apuntado|Paga en la barra/)).toBeNull()
  })
  it('hz:a5bfc2b4:D1: en $0 no le pide pagar: para su salida, que diga su folio; para cuando llegue, que no hay nada que pagar y que diga su folio', async () => {
    const salida = { hora: '2026-12-05T15:00:00.000Z', clase: 'Lagree' }
    await showG({ guardado: gv({ total: '0.00', abrimos: null, salida }) })
    expect(screen.getByText('Dile tu folio a la barra al llegar')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/Paga |a la caja/)
    cleanup()
    await showG({ guardado: gv({ total: '0.00' }) })
    expect(screen.getByText('No tienes que pagar nada')).toBeTruthy()
    expect(screen.getByText('Vale hasta hoy a las 12:00')).toBeTruthy()
    expect(screen.getByText('No tienes que pagar nada').nextElementSibling?.textContent).toBe('Dile tu folio a la caja al llegar: ahí se prepara.')
    expect(document.body.textContent).not.toMatch(/Paga /)
    cleanup()
    // Con algo que pagar, como siempre; cancelado, ya no le dice qué hacer.
    await showG({ guardado: gv() })
    expect(screen.getByText('Paga en caja cuando llegues: ahí se prepara.')).toBeTruthy()
    expect(screen.queryByText(/Dile tu folio/)).toBeNull()
    cleanup()
    await showG({ guardado: gv({ total: '0.00', status: 'CANCELADO' }) })
    expect(screen.queryByText(/Dile tu folio|No tienes que pagar/)).toBeNull()
    cleanup()
    await showG({ guardado: gv({ total: '0.00' }) }, tijuana, 'en')
    expect(screen.getByText("You don't have to pay anything").nextElementSibling?.textContent)
      .toBe("Tell the counter your order number when you arrive: that's when it gets prepared.")
  })
  it('hz:a5bfc2b4:D1: cancelado o vencido con `beneficioRegresado`, el mismo aviso del folio; sin el campo, nada', async () => {
    for (const status of ['CANCELADO', 'VENCIDO'] as const) {
      await showG({ guardado: gv({ status, beneficioRegresado: true }) })
      expect(screen.getByText('Tus beneficios regresaron a tu cuenta').closest('.avq-o-notice--ok')!.textContent, status).toContain('Úsalos en tu próximo pedido.')
      cleanup()
      await showG({ guardado: gv({ status }) })
      expect(screen.queryByText(/regresaron/), status).toBeNull()
      cleanup()
    }
    await showG({ guardado: gv({ status: 'CANCELADO', beneficioRegresado: true }) }, tijuana, 'en')
    expect(screen.getByText('Your rewards went back to your account')).toBeTruthy()
  })
  it('hz:a5bfc2b4:D1: al cancelarlo ella, el aviso sale con la respuesta, aunque la relectura falle', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ guardado: gv({ status: 'CANCELADO', beneficioRegresado: true }) })
    await showG({ guardado: gv() })
    expect(screen.queryByText(/regresaron/)).toBeNull()
    vi.mocked(getTracking).mockRejectedValue(offline())
    await confirmCancel()
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(screen.getByText('Tus beneficios regresaron a tu cuenta')).toBeTruthy()
  })
  async function confirmCancel(double = false) {
    fireEvent.click(cancelBtn()!)
    expect(screen.getByText('¿Cancelar tu pedido? No se ha cobrado nada.')).toBeTruthy()
    expect(cancelOrder).not.toHaveBeenCalled()
    const yes = screen.getByRole('button', { name: 'Sí, cancelar' })
    fireEvent.click(yes)
    if (double) fireEvent.click(yes)
    await flush()
  }

  it('(a) con /info: el folio grande, «Todavía no se prepara», «Vale hasta» y «Abrimos» en la hora del negocio', async () => {
    await showG({ guardado: gv() })
    expect(screen.getByText('W4K7')).toBeTruthy()
    expect(screen.getByText('Tu pedido W4K7')).toBeTruthy()
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(screen.getByText('Paga en caja cuando llegues: ahí se prepara.')).toBeTruthy()
    expect(screen.getByText('Vale hasta hoy a las 12:00')).toBeTruthy()
    expect(screen.getByText('Abrimos hoy a las 11:00')).toBeTruthy()
    expect(screen.getByText('2 × Café de olla')).toBeTruthy()
    expect(screen.getByText('Canela')).toBeTruthy()
    expect(screen.getByText('sin azúcar')).toBeTruthy()
    expect(screen.getByText('Total estimado $84')).toBeTruthy()
    expect(cancelBtn()).toBeTruthy()
    expect(progress()).toBeNull()
  })
  it('(a) sin /info: folio, estado y renglones, sin horas (nunca con la zona de Ciudad de México por respaldo)', async () => {
    await showG({ guardado: gv() }, null)
    expect(screen.getByText('W4K7')).toBeTruthy()
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(screen.getByText('2 × Café de olla')).toBeTruthy()
    expect(screen.queryByText(/Vale hasta/)).toBeNull()
    expect(screen.queryByText(/Abrimos/)).toBeNull()
  })
  it('Plan 2 r1 #5: una apertura que ya pasó no se anuncia (horario 20:00–02:00, visto a las 00:30 del día siguiente)', async () => {
    const cdmx = infoOf({ venue: { slug: 'a', name: 'X', timezone: 'America/Mexico_City', currency: 'MXN' } })
    // Pidió el lunes antes de abrir: abrimos lunes 20:00 (02:00Z del martes), vale hasta martes 02:00 (08:00Z); lo ve el martes 00:30.
    vi.setSystemTime(new Date('2026-12-08T06:30:00Z'))
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv({ abrimos: '2026-12-08T02:00:00.000Z', valeHasta: '2026-12-08T08:00:00.000Z' }) })
    const s = makeStore(cdmx, null)
    s.trackingToken.value = 'T'.repeat(32)
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    await flush()
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(screen.getByText('Vale hasta hoy a las 02:00')).toBeTruthy()
    expect(screen.queryByText(/Abrimos/)).toBeNull()
  })
  it('GUARDADO sondea cada 60 s y al volver a la pestaña', async () => {
    await showG({ guardado: gv() })
    await tick(59_000)
    expect(getTracking).toHaveBeenCalledTimes(1)
    await tick(1_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(3)
  })
  it('(b) una lectura que trae la respuesta de hoy (ya llegó): sale el vale y entra la pantalla del folio de hoy', async () => {
    await showG({ guardado: gv() })
    vi.mocked(getTracking).mockResolvedValue(tr({ orderNumber: 'W4K7', requiresAcceptance: false, acceptDeadlineAt: '2026-12-05T13:30:00Z' }))
    await tick(60_000)
    expect(screen.queryByText('Todavía no se prepara')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Pasa a pagar en caja' })).toBeTruthy()
    expect(screen.getByText('W4K7')).toBeTruthy()
  })
  it('(c) VENCIDO: su texto, sin «Cancelar pedido» y sin más lecturas', async () => {
    await showG({ guardado: gv({ status: 'VENCIDO' }) })
    expect(screen.getByText('Este pedido venció: no se preparó y no se cobró nada.')).toBeTruthy()
    expect(screen.queryByText('Todavía no se prepara')).toBeNull()
    expect(cancelBtn()).toBeNull()
    await tick(10 * 60_000)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(getTracking).toHaveBeenCalledTimes(1)
  })
  it('CANCELADO: su texto y sin «Cancelar pedido»', async () => {
    await showG({ guardado: gv({ status: 'CANCELADO' }) })
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(cancelBtn()).toBeNull()
  })
  it('(d) cancelar pide confirmación, manda UNA vez con doble toque; responde la cuenta cancelada y la relectura trae la de hoy', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ status: 'CANCELLED_BY_CUSTOMER' })
    await showG({ guardado: gv() })
    vi.mocked(getTracking).mockResolvedValue(tr({ orderNumber: 'W4K7', requiresAcceptance: false, status: 'CANCELLED_BY_CUSTOMER', canCancel: false }))
    await confirmCancel(true)
    expect(cancelOrder).toHaveBeenCalledTimes(1)
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'Cancelaste tu pedido.' })).toBeTruthy()
    expect(cancelBtn()).toBeNull()
  })
  it('(d) responde la cuenta cancelada y la relectura falla: «Cancelaste tu pedido.» y no vuelve «Cancelar pedido»', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ status: 'CANCELLED_BY_CUSTOMER' })
    await showG({ guardado: gv() })
    vi.mocked(getTracking).mockRejectedValue(offline())
    await confirmCancel()
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: 'Cancelaste tu pedido.' })).toBeTruthy()
    expect(cancelBtn()).toBeNull()
  })
  it('(d2) 409 ORDER_HAS_PAYMENTS: «llama al negocio» y se relee', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 409, 'ORDER_HAS_PAYMENTS'))
    await showG({ guardado: gv() })
    await confirmCancel()
    expect(screen.getByText('Este pedido ya tiene un pago; llama al negocio.')).toBeTruthy()
    expect(getTracking).toHaveBeenCalledTimes(2)
  })
  it('409 ORDER_STATE_CHANGED: su texto de hoy', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 409, 'ORDER_STATE_CHANGED'))
    await showG({ guardado: gv() })
    await confirmCancel()
    expect(screen.getByText('Tu pedido ya no se puede cancelar.')).toBeTruthy()
  })
  it('409 o sin red y la relectura lo trae igual: como siempre, con «Cancelar pedido»', async () => {
    for (const e of [new ApiError('x', 409, 'ORDER_STATE_CHANGED'), offline()]) {
      vi.mocked(cancelOrder).mockReset().mockRejectedValue(e)
      await showG({ guardado: gv() })
      await confirmCancel()
      expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
      expect(screen.queryByText('Estamos revisando si se canceló.')).toBeNull()
      expect(cancelBtn()).toBeTruthy()
      cleanup()
    }
  })
  it('sin red o con un 5xx y la relectura sí llega: ella dice cómo quedó, sin «Sin conexión…» ni «Intenta de nuevo»; lo que contestó el SERVIDOR se queda, salvo si la canceló ella', async () => {
    const folioCancelado = tr({ orderNumber: 'W4K7', requiresAcceptance: false, status: 'CANCELLED_BY_CUSTOMER', canCancel: false })
    for (const [queda, dice] of [
      [{ guardado: gv({ status: 'CANCELADO' }) }, 'Pedido cancelado. No se cobró nada.'],
      [{ guardado: gv() }, 'Todavía no se prepara'],
      [folioCancelado, 'Cancelaste tu pedido.'], // la cuenta nació mientras lo cancelaba
    ] as const) {
      for (const [e, aviso] of [[offline(), null], [new ApiError('x', 503), null], [new ApiError('x', 409, 'ORDER_STATE_CHANGED'), 'Tu pedido ya no se puede cancelar.']] as const) {
        vi.mocked(cancelOrder).mockReset().mockRejectedValue(e)
        await showG({ guardado: gv() })
        vi.mocked(getTracking).mockResolvedValue(queda)
        await confirmCancel()
        expect(screen.getByText(dice)).toBeTruthy()
        expect(screen.queryByText(/Sin conexión|No pudimos enviar tu pedido/), dice).toBeNull()
        // hz:ac771187:D4: «Cancelaste tu pedido.» no lleva debajo «ya no se puede cancelar».
        if (aviso && queda !== folioCancelado) expect(screen.getByText(aviso), dice).toBeTruthy()
        else expect(screen.queryByText(/ya no se puede cancelar/), dice).toBeNull()
        cleanup()
      }
    }
  })
  // hz:a5bfc2b4:D1: es la misma tarjeta que la de una salida; mientras hay duda no afirma lo que no sabe.
  it('se pierden la respuesta y la relectura: «Estamos revisando si se canceló.», desde que falla y con el foco en su titular', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(offline())
    await showG({ guardado: gv() })
    let falla!: (e: unknown) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise((_, no) => { falla = no }))
    const enDuda = () => {
      expect(screen.getByText('Estamos revisando si se canceló.').closest('[role=status]')).toBeTruthy()
      expect(screen.queryByText(/Todavía no se prepara|Paga en caja|Vale hasta|Abrimos/)).toBeNull()
      expect(screen.getByText('W4K7').className).not.toContain('--void')
      expect(cancelBtn()).toBeNull()
      expect(screen.queryByText(/Revisa tu internet/)).toBeNull()
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Tu pedido W4K7' }))
    }
    await confirmCancel()
    enDuda() // la relectura sigue en camino (red lenta)
    falla(offline())
    await flush()
    enDuda()
    await tick(10_000) // con la duda a la vista no espera el minuto de un guardado
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(cancelBtn()).toBeTruthy()
    expect(screen.queryByText(/Sin conexión/)).toBeNull()
  })
  describe('mientras se cancela no se lee', () => {
    const cuenta = (status: Tracking['status']) => tr({ orderNumber: 'W4K7', requiresAcceptance: false, status, canCancel: false })
    const YA_LLEGO = cuenta('PENDING_ACCEPTANCE') // la caja lo abrió: «Pasa a pagar en caja»
    const vale = (status: GuardadoVista['status']) => ({ guardado: gv({ status }) })
    const DUDA = 'Estamos revisando si se canceló.'
    const vuelve = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    /** Toca «Sí, cancelar» y se queda esperando. */
    async function cancelando() {
      let contesta!: (r: { status: string }) => void
      let falla!: (e: unknown) => void
      vi.mocked(cancelOrder).mockReset().mockReturnValue(new Promise((si, no) => { contesta = si as typeof contesta; falla = no }))
      await confirmCancel()
      return async (r: { status: string } | ApiError) => { if (r instanceof ApiError) falla(r); else contesta(r); await flush() }
    }
    const sigueCancelando = (como: string) => {
      expect(screen.getByRole('button', { name: 'Cancelando…' }), como).toBeTruthy()
      expect(screen.getByText('Todavía no se prepara'), como).toBeTruthy()
    }

    it('ni al volver a la pestaña; al terminar dice lo que contestó el SERVIDOR, o la duda, y vuelve a leer', async () => {
      const cancelada = { status: 'CANCELLED_BY_CUSTOMER' }
      for (const [nombre, mientras, termina, dice, queda, luego] of [
        ['«Ya llegó», y sí se canceló', YA_LLEGO, cancelada, 'Cancelaste tu pedido.', cuenta('CANCELLED_BY_CUSTOMER'), 'Cancelaste tu pedido.'],
        ['«Ya llegó», respuesta perdida', YA_LLEGO, offline(), DUDA, YA_LLEGO, 'Pasa a pagar en caja'],
        ['«Ya llegó», 409', YA_LLEGO, new ApiError('x', 409, 'ORDER_STATE_CHANGED'), DUDA, YA_LLEGO, 'Pasa a pagar en caja'],
        ['se canceló, respuesta perdida', vale('CANCELADO'), offline(), DUDA, vale('CANCELADO'), 'Pedido cancelado. No se cobró nada.'],
        ['venció, 503', vale('VENCIDO'), new ApiError('x', 503), DUDA, vale('VENCIDO'), 'Este pedido venció: no se preparó y no se cobró nada.'],
        ['sigue igual, respuesta perdida', vale('GUARDADO'), offline(), DUDA, vale('GUARDADO'), 'Todavía no se prepara'],
      ] as const) {
        vi.mocked(getTracking).mockClear()
        await showG(vale('GUARDADO'))
        const resuelve = await cancelando()
        vi.mocked(getTracking).mockResolvedValue(mientras)
        await tick(125_000)
        await vuelve()
        await flush()
        sigueCancelando(nombre)
        expect(getTracking, nombre).toHaveBeenCalledTimes(1)
        vi.mocked(getTracking).mockRejectedValue(offline())
        await resuelve(termina)
        expect(screen.getByText(dice), nombre).toBeTruthy()
        expect(screen.queryByText(/Pasa a pagar en caja|Todavía no se prepara/), nombre).toBeNull()
        expect(cancelBtn(), nombre).toBeNull()
        expect(getTracking, nombre).toHaveBeenCalledTimes(2)
        vi.mocked(getTracking).mockResolvedValue(queda)
        await tick(10_000)
        expect(screen.getByText(luego), nombre).toBeTruthy()
        expect(screen.queryByText(DUDA), nombre).toBeNull()
        expect(getTracking, nombre).toHaveBeenCalledTimes(3)
        cleanup()
      }
    })

    it('la que salió antes no se pinta, conteste a media cancelación o después; y la relectura no se pierde', async () => {
      for (const antes of [true, false]) {
        const como = antes ? 'a media cancelación' : 'después'
        vi.mocked(getTracking).mockClear()
        await showG(vale('GUARDADO'))
        let llega!: (r: TrackingResponse) => void
        vi.mocked(getTracking).mockReturnValueOnce(new Promise(ok => { llega = ok }))
        await tick(60_000)
        vi.mocked(getTracking).mockResolvedValue(vale('CANCELADO'))
        const resuelve = await cancelando()
        const vieja = async () => { llega(YA_LLEGO); await flush() }
        if (antes) { await vieja(); sigueCancelando(como) }
        await resuelve(offline())
        if (!antes) {
          expect(screen.getByText(DUDA), como).toBeTruthy()
          await vieja()
        }
        expect(screen.getByText('Pedido cancelado. No se cobró nada.'), como).toBeTruthy()
        expect(getTracking, como).toHaveBeenCalledTimes(3)
        cleanup()
      }
    })

    it('termina con la pestaña oculta: se lee al volver', async () => {
      await showG(vale('GUARDADO'))
      const resuelve = await cancelando()
      visibility = 'hidden'
      await resuelve(offline())
      expect(getTracking).toHaveBeenCalledTimes(1)
      expect(screen.getByText(DUDA)).toBeTruthy()
      vi.mocked(getTracking).mockResolvedValue(vale('CANCELADO'))
      visibility = 'visible'
      await vuelve()
      await flush()
      expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    })

    it('un pedido que no es guardado sigue leyendo, como siempre', async () => {
      await showG(tr())
      vi.mocked(cancelOrder).mockReset().mockReturnValue(new Promise(() => {}))
      fireEvent.click(cancelBtn()!)
      fireEvent.click(screen.getByRole('button', { name: 'Sí, cancelar' }))
      await tick(10_000)
      expect(getTracking).toHaveBeenCalledTimes(2)
    })
  })
  it('409 y se pierde la relectura: la duda, con lo que contestó el SERVIDOR', async () => {
    for (const [code, dice] of [
      ['ORDER_STATE_CHANGED', 'Tu pedido ya no se puede cancelar.'],
      ['ORDER_HAS_PAYMENTS', 'Este pedido ya tiene un pago; llama al negocio.'],
      ['ORDER_NOT_FOUND', 'No encontramos ese pedido.'],
    ] as const) {
      vi.mocked(cancelOrder).mockReset().mockRejectedValue(new ApiError('x', 409, code))
      await showG({ guardado: gv() })
      vi.mocked(getTracking).mockRejectedValue(offline())
      await confirmCancel()
      expect(screen.getByText('Estamos revisando si se canceló.'), code).toBeTruthy()
      expect(screen.getByText(dice), code).toBeTruthy()
      cleanup()
    }
  })
  it('cancelar falla con un 5xx y se pierde la relectura: la duda sola, y ese aviso no vuelve con la red', async () => {
    vi.mocked(cancelOrder).mockRejectedValue(new ApiError('x', 503))
    await showG({ guardado: gv() })
    let falla!: (e: unknown) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise((_, no) => { falla = no }))
    const sola = () => {
      expect(screen.getByText('Estamos revisando si se canceló.')).toBeTruthy()
      expect(screen.queryByText(/No pudimos enviar tu pedido/)).toBeNull()
    }
    await confirmCancel()
    sola() // la relectura sigue en camino (red lenta)
    falla(new ApiError('x', 503))
    await flush()
    sola()
    await tick(10_000)
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(screen.queryByText(/No pudimos enviar tu pedido/)).toBeNull()
  })
  it('(d4) responde el vale CANCELADO y la relectura falla por red: «Pedido cancelado…» y NO vuelve «Cancelar pedido»', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ guardado: gv({ status: 'CANCELADO' }) })
    await showG({ guardado: gv() })
    vi.mocked(getTracking).mockRejectedValue(offline())
    await confirmCancel()
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(cancelBtn()).toBeNull()
  })
  it('con /info pero sin zona del negocio: folio y estado, sin horas (nunca Ciudad de México por respaldo)', async () => {
    await showG({ guardado: gv() }, infoOf({ venue: { slug: 'a', name: 'X', timezone: null, currency: 'MXN' } }))
    expect(screen.getByText('W4K7')).toBeTruthy()
    expect(screen.getByText('Todavía no se prepara')).toBeTruthy()
    expect(screen.queryByText(/Vale hasta/)).toBeNull()
    expect(screen.queryByText(/Abrimos/)).toBeNull()
  })
  it('vale CANCELADO por el POST y la relectura falla: no queda «Sin conexión; reintentando…» pegado', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ guardado: gv({ status: 'CANCELADO' }) })
    await showG({ guardado: gv() })
    vi.mocked(getTracking).mockRejectedValue(offline())
    await confirmCancel()
    expect(getTracking).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(screen.queryByText('Sin conexión; reintentando…')).toBeNull()
    expect(screen.queryByText('No pudimos actualizar tu pedido; reintentando…')).toBeNull()
  })
  it('(d3) una lectura empezada antes de cancelar y contestada después (GUARDADO) se descarta', async () => {
    vi.mocked(cancelOrder).mockResolvedValue({ guardado: gv({ status: 'CANCELADO' }) })
    await showG({ guardado: gv() })
    let answer!: (r: TrackingResponse) => void
    vi.mocked(getTracking).mockReturnValueOnce(new Promise(r => { answer = r }))
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
    vi.mocked(getTracking).mockResolvedValue({ guardado: gv({ status: 'CANCELADO' }) })
    await confirmCancel()
    await act(async () => { answer({ guardado: gv() }) })
    await flush()
    expect(screen.getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    expect(cancelBtn()).toBeNull()
    // La relectura de después de cancelar sí se hace (cuando termina la vieja).
    expect(getTracking).toHaveBeenCalledTimes(3)
  })
  it('(e) un seguimiento de hoy sin `guardado` se pinta igual que antes', async () => {
    await showG(tr())
    expect(screen.getByRole('heading', { name: 'Esperando que el negocio acepte' })).toBeTruthy()
    expect(screen.queryByText('Todavía no se prepara')).toBeNull()
    expect(cancelBtn()).toBeTruthy()
  })
})

describe('paquete en el folio: el renglón del paquete dice «Paquete» (hz:433063d4:D18)', () => {
  it('en el folio, un renglón con esPaquete lleva «Paquete»; los demás no', async () => {
    await show(tr({
      requiresAcceptance: false,
      items: [
        { name: '10 clases', quantity: 1, note: null, modifiers: [], unitPrice: 1500, total: 1500, esPaquete: true },
        { name: 'Flautas de pollo', quantity: 2, note: null, modifiers: [], unitPrice: 85, total: 170 },
      ],
      total: 1670,
    }))
    const filas = Array.from(document.querySelectorAll('.avq-o-ticket__lines > li'))
    expect(within(filas[0] as HTMLElement).getByText('Paquete')).toBeTruthy()
    expect(within(filas[1] as HTMLElement).queryByText('Paquete')).toBeNull()
  })

  it('en inglés dice «Pack»', async () => {
    await show(tr({ requiresAcceptance: false, items: [{ name: '10 clases', quantity: 1, note: null, modifiers: [], esPaquete: true }] }), 'en')
    expect(screen.getByText('Pack')).toBeTruthy()
  })

  it('el vale de un pedido guardado también lo dice', async () => {
    vi.setSystemTime(new Date('2026-12-05T13:00:00Z'))
    vi.mocked(getTracking).mockResolvedValue({
      guardado: {
        folio: 'W4K7', status: 'GUARDADO', valeHasta: '2026-12-05T20:00:00.000Z', abrimos: null, total: '1500.00',
        lines: [{ name: '10 clases', quantity: 1, note: null, modifiers: [], esPaquete: true }],
      },
    })
    const s = makeStore(infoOf(), null)
    s.trackingToken.value = 'T'.repeat(32)
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    await flush()
    expect(screen.getByText('Paquete')).toBeTruthy()
  })
})

describe('paquete en el folio: pagado, dice dónde quedaron las sesiones (hz:433063d4:D18)', () => {
  const paquete = (over = {}) => ({ name: '10 clases', quantity: 1, note: null, modifiers: [], unitPrice: 1500, total: 1500, esPaquete: true, ...over })
  const shake = { name: 'Shake', quantity: 1, note: null, modifiers: [], unitPrice: 100, total: 100 }
  const pagado = (items: Tracking['items'], over: Partial<Tracking> = {}) =>
    tr({ requiresAcceptance: false, status: 'ACCEPTED', paid: true, canCancel: false, items, ...over })
  const aviso = () => screen.queryByText('Se agregaron tus sesiones a «Mi cuenta».')

  it('con todos sus paquetes entregados lo dice, también ya «Entregado» y con un producto de por medio; «Mi cuenta» lleva allá', async () => {
    for (const r of [
      pagado([paquete({ creditPackDelivered: true })]),
      pagado([paquete({ creditPackDelivered: true })], { status: 'COMPLETED' }),
      pagado([shake, paquete({ creditPackDelivered: true }), paquete({ name: 'Plan mensual', creditPackDelivered: true })]),
    ]) {
      const s = await show(r)
      expect(aviso(), r.status).toBeTruthy()
      await act(async () => { fireEvent.click(within(aviso()!.closest('.avq-o-notice') as HTMLElement).getByRole('button', { name: 'Mi cuenta' })) })
      expect(s.screen.value).toBe('cuenta')
      expect(s.trackingToken.value).toBeNull() // como «Pedir algo más»: al salir de «Mi cuenta» la tienda sigue normal
      cleanup()
    }
  })

  it.each([
    ['un SERVIDOR que no manda el campo', pagado([paquete()])],
    ['sin entregar o ya devuelto', pagado([paquete({ creditPackDelivered: false })])],
    ['uno de dos sin entregar', pagado([paquete({ creditPackDelivered: true }), paquete({ creditPackDelivered: false })])],
    ['sin paquetes', pagado([shake])],
    ['todavía sin pagar', tr({ requiresAcceptance: false, items: [paquete({ creditPackDelivered: true })] })],
    ['cancelado por el negocio', pagado([paquete({ creditPackDelivered: true })], { status: 'CANCELLED_BY_STAFF' })],
  ])('%s ⇒ la pantalla de hoy, sin el aviso', async (_caso, r) => {
    await show(r)
    expect(aviso()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mi cuenta' })).toBeNull()
  })

  it('en inglés', async () => {
    await show(pagado([paquete({ creditPackDelivered: true })]), 'en')
    expect(screen.getByText('Your sessions were added to “My account”.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'My account' })).toBeTruthy()
  })
})

describe('hz:be9ff982:D1: pagado con tarjeta con la caja apagada, se prepara cuando ella llegue', () => {
  beforeEach(() => { vi.setSystemTime(new Date('2026-12-04T18:00:00Z')) })
  // 00:30 del 5 en CDMX (la zona de estas pruebas, la del «teléfono»); en Tijuana, la del negocio, son las 22:30 del 4.
  const VALE = '2026-12-05T06:30:00.000Z'
  /** Lo que contesta el SERVIDOR mientras espera: cobrado, sin `paidAt`. */
  const al = (alLlegar: Partial<NonNullable<Tracking['alLlegar']>> = {}, over: Partial<Tracking> = {}) => {
    const pagado = alLlegar.pagado ?? true
    return tr({
      status: 'ACCEPTED', paymentMode: 'CARD_ONLINE', requiresAcceptance: false, orderNumber: 'W7K3P', cardStatus: pagado ? 'CAPTURED' : 'CONFIRMING',
      paid: pagado, amountPaid: pagado ? 170 : 0, remaining: pagado ? 0 : 170, customerName: 'Ana', paidAt: null, canCancel: false,
      venueTimezone: 'America/Tijuana', alLlegar: { pagado, valeHasta: VALE, vencido: false, ...alLlegar },
      ...(pagado && !alLlegar.vencido ? { enEspera: true as const } : {}), ...over,
    })
  }
  const heading = () => document.querySelector('.avq-o-title')?.textContent ?? null
  const detalle = () => document.querySelector('.avq-o-track__intro p')?.textContent ?? null
  const money = () => document.querySelector('.avq-o-total__tax')?.textContent ?? null
  const paso = () => progress()?.querySelector('[aria-current="step"]')?.textContent ?? null
  const texto = () => document.body.textContent ?? ''
  const cancelBtn = () => screen.queryByRole('button', { name: /Cancelar/ })
  const FALSO_ESPERANDO = /preparando|Pasa por él|Avisando|apartada|acept|por pagar|Falta|Pagas en caja|No se te cobró/i

  it('seguimiento con alLlegar.pagado: «Pagado · se prepara cuando llegues», su folio, hasta cuándo vale y a quién pedir la devolución', async () => {
    await show(al())
    expect(heading()).toBe('Pagado · se prepara cuando llegues')
    expect(detalle()).toBe('Enseña tu folio en caja. Vale hasta hoy a las 22:30. Si no puedes ir, pide tu devolución a Flautas al 555 123 4567.')
    expect(screen.getByText('W7K3P')).toBeTruthy()
    expect(screen.getByText(/PAGADO/)).toBeTruthy()
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana') // sin hora del pago no se dice que fue hoy
    expect(paso()).toBe('Pagado')
    expect(cancelBtn()).toBeNull()
    expect(texto()).not.toMatch(FALSO_ESPERANDO)
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2) // mientras espera, sigue leyendo
    // Llega y la cajera toca «Ya llegó»: el seguimiento de siempre.
    vi.mocked(getTracking).mockResolvedValue(al({}, { alLlegar: undefined, enEspera: undefined, estimatedReadyAt: '2026-12-04T18:30:00Z' }))
    await tick(10_000)
    expect(heading()).toBe('¡Pagado! Lo están preparando')
    cleanup()
    // Pagado la víspera: «Vale hasta» sigue en su día.
    vi.setSystemTime(new Date('2026-12-04T06:00:00Z'))
    await show(al())
    expect(detalle()).toContain('Vale hasta mañana a las 22:30.')
    cleanup()
    await show(al(), 'en')
    expect(heading()).toBe('Paid · prepared when you arrive')
  })

  it('el SERVIDOR no trae el teléfono: se toma el de la tienda, y sin ninguno sólo el negocio', async () => {
    const sinTelefono = al({}, { venueContact: { address: null, phone: null } })
    await show(sinTelefono)
    expect(detalle()).toContain('pide tu devolución a Flautas.')
    cleanup()
    vi.mocked(getTracking).mockResolvedValue(sinTelefono)
    const s = makeStore(infoOf({ contact: { address: null, phone: '55 1234 5678' } }), null)
    s.trackingToken.value = 'T'.repeat(32)
    s.go('tracking')
    render(withStore(s, <TrackingScreen />))
    await flush()
    expect(detalle()).toContain('pide tu devolución a Flautas al 55 1234 5678.')
  })

  it('confirmando: «Confirmando tu pago…», sin decir pagado, apartado ni por pagar, y sigue leyendo hasta saberlo', async () => {
    await show(al({ pagado: false }))
    expect(heading()).toBe('Confirmando tu pago…')
    expect(detalle()).toBe('Esta pantalla se actualiza sola.')
    expect(screen.getByText('W7K3P')).toBeTruthy()
    expect(money()).toBeNull()
    expect(paso()).toBe('Pedido')
    expect(texto()).not.toMatch(FALSO_ESPERANDO)
    expect(texto()).not.toMatch(/PAGADO|[Nn]o se completó|devolución/)
    vi.mocked(getTracking).mockResolvedValue(al())
    await tick(10_000)
    expect(heading()).toBe('Pagado · se prepara cuando llegues')
  })

  it('confirmando y ya venció: sigue «Confirmando tu pago…»', async () => {
    await show(al({ pagado: false, vencido: true }))
    expect(heading()).toBe('Confirmando tu pago…')
    expect(texto()).not.toMatch(/venció|devolución|no se completó/i)
    await tick(10_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
  })

  it('confirmando y el banco no cobró: dice que no se cobró, ofrece volver a pedir y deja de leer', async () => {
    await show(al({ pagado: false }))
    expect(heading()).toBe('Confirmando tu pago…')
    vi.mocked(getTracking).mockResolvedValue(al({ pagado: false }, {
      status: 'REJECTED', rejectReason: 'PAYMENT_FAILED', cardStatus: null, alLlegar: undefined, enEspera: undefined, amountPaid: 0,
    }))
    await tick(10_000)
    expect(texto()).not.toContain('Confirmando')
    expect(heading()).toContain('No se te cobró.')
    expect(progress()).toBeNull()
    expect(screen.getByRole('button', { name: 'Pedir algo más' })).toBeTruthy()
    await tick(60_000)
    expect(getTracking).toHaveBeenCalledTimes(2)
  })

  it('vencido: que ya no vale y a quién pedirle la devolución con su folio; sin avance ni sello de pagado', async () => {
    await show(al({ vencido: true }))
    expect(heading()).toBe('Tu pedido venció sin que lo recogieras')
    expect(detalle()).toBe('Pide tu devolución a Flautas al 555 123 4567 con tu folio.')
    expect(screen.getByText('W7K3P')).toBeTruthy()
    expect(money()).toBe('Tu pago se cobró.')
    expect(progress()).toBeNull()
    expect(cancelBtn()).toBeNull()
    expect(texto()).not.toMatch(FALSO_ESPERANDO)
    expect(texto()).not.toMatch(/PAGADO|Vale hasta/)
  })

  it('vence con la pantalla abierta: el texto cambia sin tocar nada, y la siguiente devolución también se ve', async () => {
    await show(al())
    vi.mocked(getTracking).mockResolvedValue(al({ vencido: true }))
    await tick(10_000)
    expect(heading()).toBe('Tu pedido venció sin que lo recogieras')
    vi.mocked(getTracking).mockResolvedValue(al({ vencido: true }, { refund: { status: 'PENDING', medio: 'TARJETA' } }))
    await tick(10_000)
    expect(heading()).toBe('Devolviendo tu pago…')
    expect(money()).toBe('Tu devolución va en camino a tu tarjeta.')
  })

  it('sin conexión y ya pasó su hora: ni «se prepara» ni «Vale hasta hoy»; hasta cuándo valía y con quién revisarlo, sin decir que venció', async () => {
    await show(al())
    vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    // A su hora (22:30 del 4 en Tijuana) y ya pasada la medianoche del negocio.
    for (const ahora of [VALE, '2026-12-05T08:00:00.000Z']) {
      vi.setSystemTime(new Date(ahora))
      await tick(10_000)
      expect(screen.getByText('Sin conexión; reintentando…')).toBeTruthy()
      expect(heading(), ahora).toBe('Pagado')
      expect(detalle()).toBe('Valía hasta el viernes 4 de diciembre a las 22:30. Si todavía no lo recoges, revísalo con Flautas al 555 123 4567 con tu folio.')
      expect(screen.getByText('W7K3P')).toBeTruthy()
      expect(screen.getByText(/PAGADO/)).toBeTruthy() // es cierto: se queda
      expect(paso()).toBe('Pagado')
      expect(texto()).not.toMatch(FALSO_ESPERANDO)
      expect(texto()).not.toMatch(/hoy|venció|devolución|cuando llegues/)
    }
    // Vuelve la conexión: manda lo que diga el SERVIDOR, también si para él todavía no vence (el reloj del teléfono puede ir adelantado).
    vi.mocked(getTracking).mockResolvedValue(al())
    await tick(10_000)
    expect(heading()).toBe('Pagado')
    vi.mocked(getTracking).mockResolvedValue(al({ vencido: true }))
    await tick(10_000)
    expect(heading()).toBe('Tu pedido venció sin que lo recogieras')
    cleanup()
    await show(al({ pagado: false }))
    expect(heading()).toBe('Confirmando tu pago…')
  })

  it('la misma compra en otra pestaña se reusa mientras el banco confirma; pagada o rechazada, otra igual ya es nueva', async () => {
    const cuerpo: CreateOrderBody = {
      items: [{ productId: 'p1', quantity: 1, modifiers: [] }], paymentMode: 'CARD_ONLINE', expectedTotal: '170.00', customer: { name: 'Ana' },
      modalidad: 'AL_LLEGAR', abrimosVisto: null, valeHastaVisto: VALE,
    }
    const abrir = async (r: Tracking) => {
      vi.mocked(getTracking).mockResolvedValue(r)
      const s = makeStore(null, null)
      const intento = abrirIntento(s.slug, cuerpo)!
      cerrarIntento(s.slug, intento, { trackingToken: 'T'.repeat(32) })
      const { key } = intento
      s.trackingToken.value = 'T'.repeat(32)
      render(withStore(s, <TrackingScreen />))
      await flush()
      return { slug: s.slug, key }
    }
    const confirmando = await abrir(al({ pagado: false }))
    expect(abrirIntento(confirmando.slug, cuerpo)!.key).toBe(confirmando.key)
    sessionStorage.clear()
    // «Pedir algo más» con otro carrito no se queda amarrado a ésa.
    expect(abrirIntento(confirmando.slug, { ...cuerpo, items: [{ productId: 'p1', quantity: 2, modifiers: [] }] })!.key).not.toBe(confirmando.key)
    for (const r of [al(), al({ pagado: false }, { status: 'REJECTED', rejectReason: 'PAYMENT_FAILED', cardStatus: null, alLlegar: undefined })]) {
      cleanup()
      sessionStorage.clear()
      const resuelto = await abrir(r)
      expect(abrirIntento(resuelto.slug, cuerpo)!.key, r.status).not.toBe(resuelto.key)
    }
  })

  it('con la devolución en camino o hecha dice la devolución, nunca «se prepara cuando llegues»', async () => {
    const DEVUELTO = '2026-12-04T19:00:00Z'
    const casos: [Partial<Tracking>, string][] = [
      [{ refund: { status: 'PENDING', medio: 'TARJETA' } }, 'Devolviendo tu pago…'],
      [{ refund: { status: 'DONE', medio: 'TARJETA' }, refundedAt: DEVUELTO }, 'Devuelto'],
      [{ status: 'COMPLETED', paid: false, alLlegar: undefined, enEspera: undefined, refund: { status: 'DONE', medio: 'TARJETA' }, refundedAt: DEVUELTO }, 'Devuelto'],
      [{ refund: { status: 'REVERSED', medio: 'TARJETA' } }, 'Tu banco regresó la devolución: Flautas todavía te la debe.'],
    ]
    for (const [over, titular] of casos) {
      vi.mocked(getTracking).mockReset()
      await show(al({}, over))
      expect(heading(), JSON.stringify(over)).toBe(titular)
      expect(progress()).toBeNull()
      expect(texto()).not.toMatch(/cuando llegues|Vale hasta|PAGADO|preparando/)
      cleanup()
    }
  })

  it('con enEspera y alLlegar gana alLlegar; con enEspera solo, «Pagado · todavía no se prepara»', async () => {
    await show(al({}, { enEspera: true }))
    expect(heading()).toBe('Pagado · se prepara cuando llegues')
    cleanup()
    await show(al({}, { enEspera: true, alLlegar: undefined }))
    expect(heading()).toBe('Pagado · todavía no se prepara')
    expect(detalle()).toBe('Enseña esta pantalla al recoger.')
    expect(document.querySelector('.avq-o-paid__who')!.textContent).toBe('Ana')
    expect(paso()).toBe('Pagado')
    expect(texto()).not.toMatch(FALSO_ESPERANDO)
    cleanup()
    // Listo o entregado ya no espera nada, diga lo que diga el campo.
    await show(al({}, { status: 'READY' }))
    expect(heading()).toBe('¡Listo para recoger!')
  })

  it('ninguno dice «Lo están preparando», tampoco sin conexión', async () => {
    for (const r of [al(), al({ pagado: false }), al({ pagado: false, vencido: true }), al({ vencido: true }), al({}, { alLlegar: undefined })]) {
      vi.mocked(getTracking).mockReset()
      await show(r)
      const antes = heading()
      vi.mocked(getTracking).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
      await tick(10_000)
      expect(screen.getByText('Sin conexión; reintentando…')).toBeTruthy()
      expect(heading()).toBe(antes)
      expect(texto()).not.toMatch(/preparando/i)
      cleanup()
    }
  })
})
