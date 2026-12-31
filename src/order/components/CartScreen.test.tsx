import { h, render as mount } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, resolveOrder: vi.fn(async () => ({ estado: 'CERRADO' })), quote: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn() }
})
import { ApiError, quote } from '../api'
import { checkoutOf, entroEnLaTienda, send } from '../checkout'
import { borrarSesion, fijarPagina, guardarSesion, leerSesion, paginaDe, soltarLaPagina } from '../../lib/sesionDeCliente'
import { setCustomerSession } from '../../state/booking'
import { loadSession } from '../session'
import { CartScreen } from './CartScreen'
import { OrderApp } from './OrderApp'
import { STORE_CSS } from './theme'
import { setQuantity } from '../cart'
import { infoOf, makeStore, menuOf, product, withStore } from './testKit'
import type { CartLine, ProductLine } from '../cart'
import type { Quote, QuoteItem, QuoteLine, StoreInfo } from '../types'

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  // Ni la implementación ni los "una vez" de una prueba (p. ej. la de la respuesta vieja) pasan a la siguiente, aunque la anterior falle.
  vi.mocked(quote).mockReset()
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
/** La cotización espera ~300 ms (debounce): se adelanta el reloj falso y se dejan correr las promesas. */
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(300) })

const flautas: CartLine = { lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [] }
const tacos: CartLine = { lineId: 'b', productId: 'p2', name: 'Tacos', unitPrice: 30, quantity: 1, note: 'Sin cebolla', modifiers: [] }
const qline = (productId: string, lineTotal: number): QuoteLine =>
  ({ productId, name: '', quantity: 1, unitPrice: lineTotal, modifiers: [], note: null, lineTotal })
const quoteOf = (total: number, over: Partial<Quote> = {}): Quote =>
  ({ ok: true, lines: [qline('p1', total)], subtotal: total, total, minOrderAmount: 0, issues: [], ...over })

async function show(cart: CartLine[], q: Quote | ApiError, info: StoreInfo = infoOf()) {
  const s = makeStore(info, menuOf())
  s.cart.value = cart
  if (q instanceof ApiError) vi.mocked(quote).mockRejectedValue(q)
  else vi.mocked(quote).mockResolvedValue(q)
  s.go('cart')
  render(withStore(s, <CartScreen />))
  await flush()
  return s
}
// «Continuar» lleva el total a la derecha cuando ya hay cotización («Continuar $180»): se busca por el principio del nombre.
const continueBtn = () => screen.getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement
const totalText = () => screen.getByText('Total').parentElement!.textContent
const rowOf = (name: string) => screen.getByRole('listitem', { name })
const qtyOf = (s: { cart: { value: CartLine[] } }, lineId: string) => s.cart.value.find(l => l.lineId === lineId)?.quantity
const flautas1: CartLine = { ...flautas, quantity: 1 }
const refresco: CartLine = { lineId: 'c', productId: 'p3', name: 'Refresco', unitPrice: 25, quantity: 1, note: null, modifiers: [] }
/** El bote de un renglón con cantidad 1: el «−» que lo quita. */
const trashOf = (name: string) => within(rowOf(name)).getByRole('button', { name: `Quitar ${name}` }) as HTMLButtonElement

describe('carrito cotizado por el servidor', () => {
  it('al entrar cotiza los renglones del carrito; el total que se muestra es el de la cotización, no la estimación', async () => {
    const s = await show([flautas], quoteOf(180))
    expect(quote).toHaveBeenCalledWith(s.slug, [{ productId: 'p1', quantity: 2, modifiers: [] }], {}) // sin sesión: sin token ni beneficios
    expect(totalText()).toContain('$180')
    expect(totalText()).not.toContain('$170')
    expect(s.quote.value?.total).toBe(180)
  })

  it('cada issue cuelga del renglón de su lineIndex; BELOW_MINIMUM va arriba del total', async () => {
    await show([flautas, tacos], quoteOf(170, {
      ok: false,
      minOrderAmount: 200,
      issues: [
        { code: 'PRODUCT_UNAVAILABLE', productId: 'p2', lineIndex: 1, message: 'Un platillo de tu pedido ya no está disponible.' },
        { code: 'BELOW_MINIMUM', message: 'El pedido mínimo es de $200.00.' },
      ],
    }))
    const tacosRow = rowOf('Tacos')
    const rowIssue = within(tacosRow).getByText('Un producto de tu pedido ya no está disponible.')
    expect(within(rowOf('Flautas')).queryByText('Un producto de tu pedido ya no está disponible.')).toBeNull()
    // El de un renglón es un <p role="alert" class="avq-o-issue"> dentro del <li> (radio 12); el del pedido entero, el mismo <p>
    // pero hijo directo de la pantalla, que es lo que la hoja de estilos usa para darle el radio de los avisos (16).
    expect(rowIssue.tagName).toBe('P')
    expect(rowIssue.classList.contains('avq-o-issue')).toBe(true)
    expect(rowIssue.getAttribute('role')).toBe('alert')
    expect(rowIssue.parentElement).toBe(tacosRow)
    // El monto sale de la cotización y con el formato de la tienda (no el texto del servidor).
    const minimum = screen.getByText('El pedido mínimo es de $200.')
    expect(minimum.tagName).toBe('P')
    expect(minimum.classList.contains('avq-o-issue')).toBe(true)
    expect(minimum.getAttribute('role')).toBe('alert')
    expect(minimum.parentElement!.classList.contains('avq-o-cart')).toBe(true)
    expect(tacosRow.contains(minimum)).toBe(false)
    expect(minimum.compareDocumentPosition(screen.getByText('Total')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // El renglón con problema no trae importe (el servidor lo omite de `lines`); nada se calcula con los precios del carrito.
    expect(tacosRow.textContent).not.toMatch(/\$\d/)
    expect(within(rowOf('Flautas')).getByText('$170')).toBeTruthy()
  })

  it('con quote.ok:false «Continuar» está deshabilitado; con ok:true lleva a tus datos', async () => {
    await show([flautas], quoteOf(170, { ok: false, issues: [{ code: 'BELOW_MINIMUM', message: 'El pedido mínimo es de $200.00.' }] }))
    expect(continueBtn().disabled).toBe(true)
    cleanup()
    const s = await show([flautas], quoteOf(170))
    expect(continueBtn().disabled).toBe(false)
    fireEvent.click(continueBtn())
    expect(s.screen.value).toBe('details')
  })

  it('«Continuar» lleva el total de la cotización y sigue deshabilitado sin cotización ok o con la tienda no abierta', async () => {
    // Antes de que llegue la cotización: sólo «Continuar», sin total, deshabilitado.
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(180))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    expect(continueBtn().textContent).toBe('Continuar')
    expect(continueBtn().disabled).toBe(true)
    // Con la cotización buena y la tienda abierta: lleva el total de la cotización (no la estimación de $170) y se habilita.
    await flush()
    expect(continueBtn().textContent).toBe('Continuar $180')
    expect(continueBtn().disabled).toBe(false)
    // Cotización sin ok: el total se ve, el botón sigue deshabilitado.
    cleanup()
    await show([flautas], quoteOf(170, { ok: false, issues: [{ code: 'BELOW_MINIMUM', message: 'El pedido mínimo es de $200.00.' }] }))
    expect(continueBtn().textContent).toBe('Continuar $170')
    expect(continueBtn().disabled).toBe(true)
    // Tienda no abierta: aunque la cotización sea buena, deshabilitado.
    cleanup()
    await show([flautas], quoteOf(170), infoOf({ status: 'CLOSED' }))
    expect(continueBtn().textContent).toBe('Continuar $170')
    expect(continueBtn().disabled).toBe(true)
  })

  it('M2: «Continuar» limpia el aviso «El precio cambió; revisa tu pedido.» (no reaparece en «Tus datos»)', async () => {
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(190))
    checkoutOf(s).feedback.value = { kind: 'error', message: 'El precio cambió; revisa tu pedido.', retryable: false }
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    fireEvent.click(continueBtn())
    expect(s.screen.value).toBe('details')
    expect(checkoutOf(s).feedback.value).toBeNull()
  })

  it('con la tienda no abierta «Continuar» está deshabilitado aunque la cotización sea buena', async () => {
    await show([flautas], quoteOf(170), infoOf({ status: 'CLOSED' }))
    expect(continueBtn().disabled).toBe(true)
  })

  it('CLOSED + «pedir al llegar» permitido deja tocar «Continuar»; sin alLlegar sigue deshabilitado', async () => {
    await show([flautas], quoteOf(170), infoOf({ status: 'CLOSED', alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() } }))
    expect(continueBtn().disabled).toBe(false)
  })

  it('W3: con la tienda DISABLED (p. ej. tras un 409 ORDERING_DISABLED) el carrito dice por qué y no deja continuar', async () => {
    await show([flautas], quoteOf(170), infoOf({ status: 'DISABLED', reason: 'NOT_ENABLED' }))
    expect(screen.getByText('Este negocio no recibe pedidos en línea por el momento.')).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
  })

  it('con la tienda no abierta el carrito se puede ver, editar y vaciar; sólo «Continuar» queda deshabilitado (spec §9.2)', async () => {
    const s = await show([flautas], quoteOf(170), infoOf({ status: 'PAUSED', reason: 'MANUAL_PAUSE' }))
    expect(screen.getByText('Pedidos en pausa')).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
    // Ver y editar: la nota, «Más», «Menos» y el bote funcionan como con la tienda abierta.
    const note = screen.getByLabelText('Nota para el negocio') as HTMLTextAreaElement
    expect(note.disabled).toBe(false)
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }))
    expect(qtyOf(s, 'a')).toBe(3)
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }))
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }))
    expect(qtyOf(s, 'a')).toBe(1)
    // Vaciar: el bote quita el último renglón y queda el carrito vacío.
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Quitar Flautas' }))
    expect(s.cart.value).toEqual([])
    expect(screen.getByText('Tu pedido está vacío.')).toBeTruthy()
    // Y «Agregar algo más» sigue llevando a la carta aunque la tienda no esté abierta.
    s.cart.value = [flautas]
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Agregar algo más' }))
    expect(s.screen.value).toBe('menu')
  })

  it('sin red al cotizar ⇒ «Sin conexión…», nada de total, «Continuar» deshabilitado y el carrito intacto; «Reintentar» cotiza otra vez', async () => {
    const s = await show([flautas], new ApiError('Sin conexión', 0, undefined, undefined, true))
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
    expect(s.cart.value).toEqual([flautas])
    // Sin red es un estado normal, no una falla: tarjeta ámbar con la nube tachada (como en la carta), no roja.
    const card = screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.').closest('.avq-o-notice') as HTMLElement
    expect(card.classList.contains('avq-o-notice--warn')).toBe(true)
    vi.mocked(quote).mockResolvedValue(quoteOf(170))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(quote).toHaveBeenCalledTimes(2)
    expect(continueBtn().disabled).toBe(false)
  })

  it('un fallo del servidor al cotizar se dice en rojo y también deja «Reintentar»', async () => {
    await show([flautas], new ApiError('boom', 500))
    const card = screen.getByText('Algo falló de nuestro lado. Intenta de nuevo.').closest('.avq-o-notice') as HTMLElement
    expect(card.classList.contains('avq-o-notice--error')).toBe(true)
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
  })

  it('cambiar la cantidad vuelve a cotizar; con 1 el «−» es el bote que quita el renglón y no queda un «Quitar» aparte', async () => {
    const s = await show([{ ...flautas, quantity: 1 }], quoteOf(85))
    expect(within(rowOf('Flautas')).queryByRole('button', { name: 'Menos Flautas' })).toBeNull()
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }))
    await flush()
    expect(vi.mocked(quote).mock.lastCall![1]).toEqual([{ productId: 'p1', quantity: 2, modifiers: [] }])
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }))
    await flush()
    expect(vi.mocked(quote).mock.lastCall![1]).toEqual([{ productId: 'p1', quantity: 1, modifiers: [] }])
    expect(screen.queryByRole('button', { name: 'Quitar' })).toBeNull()
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Quitar Flautas' }))
    expect(s.cart.value).toEqual([])
    expect(screen.getByText('Tu pedido está vacío.')).toBeTruthy()
  })

  it('con cantidad 1 el «−» es «Quitar {name}» y quita el renglón; con 2 baja a 1', async () => {
    const s = await show([flautas, tacos], quoteOf(200))
    // Con 2: el «−» es «Menos», baja a 1 (no quita) y entonces pasa a ser «Quitar Flautas».
    expect(within(rowOf('Flautas')).queryByRole('button', { name: 'Quitar Flautas' })).toBeNull()
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }))
    expect(qtyOf(s, 'a')).toBe(1)
    expect(within(rowOf('Flautas')).queryByRole('button', { name: 'Menos Flautas' })).toBeNull()
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'Quitar Flautas' })).toBeTruthy()
    // Con 1 (Tacos): el «−» ya es el bote, un ícono sin texto, y quita SÓLO ese renglón.
    const trash = within(rowOf('Tacos')).getByRole('button', { name: 'Quitar Tacos' })
    expect(trash.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
    expect(trash.textContent).toBe('')
    fireEvent.click(trash)
    expect(s.cart.value.map(l => l.lineId)).toEqual(['a'])
    expect(screen.queryByRole('listitem', { name: 'Tacos' })).toBeNull()
  })

  it('en 20 el «+» queda aria-disabled (no disabled: el foco no se pierde) y ignora el toque; en 19 vuelve a estar activo', async () => {
    const s = await show([{ ...flautas, quantity: 20 }], quoteOf(1700))
    const more = within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }) as HTMLButtonElement
    more.focus()
    expect(more.getAttribute('aria-disabled')).toBe('true')
    expect(more.disabled).toBe(false)
    fireEvent.click(more)
    expect(qtyOf(s, 'a')).toBe(20)
    expect(document.activeElement).toBe(more)
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }))
    expect(qtyOf(s, 'a')).toBe(19)
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }).getAttribute('aria-disabled')).toBeNull()
  })

  it('la cantidad de cada renglón es un grupo «Cantidad» con su valor, en el stepper de línea del carrito', async () => {
    await show([flautas], quoteOf(170))
    const group = within(rowOf('Flautas')).getByRole('group', { name: 'Cantidad' })
    expect(group.classList.contains('avq-o-stepper--line')).toBe(true)
    expect(group.textContent).toBe('2')
  })

  it('el total de cada renglón es el de la cotización, cuando llega: antes no se calcula con los precios del carrito ni de la carta', async () => {
    const s = makeStore(infoOf(), menuOf(product())) // la carta dice $85 por pieza
    s.cart.value = [flautas] // 2 × $85 = $170 con los precios del carrito
    vi.mocked(quote).mockResolvedValue(quoteOf(190, { lines: [qline('p1', 190)] })) // el servidor cobra $190
    s.go('cart')
    render(withStore(s, <CartScreen />))
    expect(rowOf('Flautas').textContent).not.toMatch(/\$\d/)
    await flush()
    expect(within(rowOf('Flautas')).getByText('$190')).toBeTruthy()
    expect(rowOf('Flautas').textContent).not.toMatch(/\$170|\$85/)
  })

  it('una respuesta vieja de la cotización no pisa a la nueva', async () => {
    let answerOld!: (q: Quote) => void
    vi.mocked(quote).mockReturnValueOnce(new Promise<Quote>(r => { answerOld = r }))
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [{ ...flautas, quantity: 1 }]
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush() // la primera cotización sale y queda esperando
    vi.mocked(quote).mockResolvedValueOnce(quoteOf(170))
    fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }))
    await flush() // la segunda sale y llega
    expect(s.quote.value?.total).toBe(170)
    await act(async () => { answerOld(quoteOf(85)) }) // la vieja llega tarde
    expect(s.quote.value?.total).toBe(170)
    expect(totalText()).toContain('$170')
  })

  it('tarjeta «Recoges en Avoqado Full» con la dirección y sus iniciales cuando no hay logo', async () => {
    await show([flautas], quoteOf(170), infoOf({
      venue: { slug: 'a', name: 'Avoqado Full', timezone: 'America/Mexico_City', currency: 'MXN' },
      contact: { address: 'Av. Insurgentes Sur 1234, Col. Del Valle', phone: null },
    }))
    const card = screen.getByText('Recoges en Avoqado Full').closest('.avq-o-pickup') as HTMLElement
    expect(within(card).getByText('Av. Insurgentes Sur 1234, Col. Del Valle')).toBeTruthy()
    expect(card.querySelector('.avq-o-mark')!.textContent).toBe('AF')
    expect(card.querySelector('img')).toBeNull()
  })

  it('la tarjeta con logo lo muestra; si la imagen falla, cae a las iniciales sin dejar hueco', async () => {
    await show([flautas], quoteOf(170), infoOf({
      venue: { slug: 'a', name: 'Avoqado Full', timezone: 'America/Mexico_City', currency: 'MXN' },
      brand: { logo: 'https://x/logo.png', logoFull: null, primaryColor: null, secondaryColor: null },
    }))
    const card = screen.getByText('Recoges en Avoqado Full').closest('.avq-o-pickup') as HTMLElement
    const img = card.querySelector('img') as HTMLImageElement
    expect(img.getAttribute('src')).toBe('https://x/logo.png')
    expect(img.getAttribute('alt')).toBe('')
    fireEvent.error(img)
    expect(card.querySelector('img')).toBeNull()
    expect(card.querySelector('.avq-o-mark')!.textContent).toBe('AF')
  })

  it('sin dirección la tarjeta sólo lleva el nombre; sin nombre ni dirección no hay tarjeta', async () => {
    await show([flautas], quoteOf(170), infoOf({ contact: { address: null, phone: null } }))
    const card = screen.getByText('Recoges en Flautas').closest('.avq-o-pickup') as HTMLElement
    expect(card.querySelector('.avq-o-pickup__addr')).toBeNull()
    cleanup()
    await show([flautas], quoteOf(170), infoOf({ venue: { slug: 'a', name: null, timezone: null, currency: 'MXN' }, contact: { address: null, phone: null } }))
    expect(document.querySelector('.avq-o-pickup')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Recoges en|cart\./)
  })

  it('«Agregar algo más» y la flecha de volver llevan a la carta; la flecha tiene su propia etiqueta «Volver a la carta»', async () => {
    const s = await show([flautas], quoteOf(170))
    fireEvent.click(screen.getByRole('button', { name: 'Agregar algo más' }))
    expect(s.screen.value).toBe('menu')
    s.go('cart')
    // «Ver la carta» es del carrito vacío: con renglones, la flecha se llama «Volver a la carta» (como en la maqueta).
    expect(screen.queryByRole('button', { name: 'Ver el menú' })).toBeNull()
    const back = screen.getByRole('button', { name: 'Volver al menú' })
    expect(back.classList.contains('avq-o-back')).toBe(true)
    expect(back.textContent).toBe('')
    fireEvent.click(back)
    expect(s.screen.value).toBe('menu')
  })

  it('el «−» y el «+» de cada renglón llevan el nombre del producto («Menos Flautas»), en español y en inglés; el bote ya lo llevaba', async () => {
    await show([flautas, tacos], quoteOf(200))
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' })).toBeTruthy()
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' })).toBeTruthy()
    expect(within(rowOf('Tacos')).getByRole('button', { name: 'Quitar Tacos' })).toBeTruthy()
    expect(within(rowOf('Tacos')).getByRole('button', { name: 'Más Tacos' })).toBeTruthy()
    // Ya no hay botones "Más" / "Menos" sueltos: cada uno dice de qué producto es.
    expect(screen.queryByRole('button', { name: 'Más' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Menos' })).toBeNull()
    cleanup()
    const s = makeStore(infoOf(), menuOf(), 'en')
    s.cart.value = [flautas, tacos]
    vi.mocked(quote).mockResolvedValue(quoteOf(200))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'Less Flautas' })).toBeTruthy()
    expect(within(rowOf('Flautas')).getByRole('button', { name: 'More Flautas' })).toBeTruthy()
    expect(within(rowOf('Tacos')).getByRole('button', { name: 'Remove Tacos' })).toBeTruthy()
    expect(within(rowOf('Tacos')).getByRole('button', { name: 'More Tacos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back to the menu' })).toBeTruthy()
  })

  it('carrito vacío: la misma flecha y el título «Tu pedido» de siempre, el mensaje centrado y «Ver la carta» (primario), que lleva a la carta (sin cotizar nada)', async () => {
    const s = await show([], quoteOf(0))
    const back = screen.getByRole('button', { name: 'Volver al menú' })
    const title = screen.getByRole('heading', { name: 'Tu pedido' })
    const message = screen.getByText('Tu pedido está vacío.')
    const goMenu = screen.getByRole('button', { name: 'Ver el menú' })
    // De arriba abajo, como el carrito con renglones: la flecha, el título, el mensaje y el botón.
    const order = [back, title, message, goMenu]
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING, String(i)).toBeTruthy()
    expect(back.classList.contains('avq-o-back')).toBe(true)
    expect(title.classList.contains('avq-o-title')).toBe(true)
    expect(title.getAttribute('tabindex')).toBe('-1')
    expect(message.getAttribute('role')).toBe('status')
    expect(message.parentElement!.className).toBe('avq-o-cart__empty') // el bloque centrado con aire (theme.test)
    expect(goMenu.parentElement).toBe(message.parentElement)
    expect(goMenu.classList.contains('avq-o-btn--primary')).toBe(true)
    expect(quote).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /^Continuar/ })).toBeNull()
    expect(screen.queryByText('Recoges en Flautas')).toBeNull() // sin la tarjeta de recolección: no hay nada que recoger
    // La flecha y el botón llevan a la carta.
    fireEvent.click(back)
    expect(s.screen.value).toBe('menu')
    s.go('cart')
    fireEvent.click(goMenu)
    expect(s.screen.value).toBe('menu')
  })

  it('texto fijo de pago y nota para el restaurante de hasta 300 caracteres', async () => {
    const s = await show([flautas], quoteOf(170))
    expect(screen.getByText('IVA incluido. Pagas al recoger.')).toBeTruthy()
    const note = screen.getByLabelText('Nota para el negocio') as HTMLTextAreaElement
    expect(note.maxLength).toBe(300)
    fireEvent.input(note, { target: { value: 'Paso a las 2' } })
    expect(checkoutOf(s).draft.value.note).toBe('Paso a las 2')
  })

  it('hz:a5bfc2b4:D1: con todo cubierto ($0) el total no dice «Pagas al recoger»', async () => {
    await show([flautas], quoteOf(0))
    expect(screen.getByText('IVA incluido')).toBeTruthy()
    expect(screen.queryByText('IVA incluido. Pagas al recoger.')).toBeNull()
  })

  it('fase 2: con tarjeta en línea el total no promete «Pagas al recoger» (lo elige en «Tus datos»)', async () => {
    await show([flautas], quoteOf(170), infoOf({ paymentModes: { payAtPickup: true, cardOnline: true } }))
    expect(screen.queryByText('IVA incluido. Pagas al recoger.')).toBeNull()
    expect(screen.getByText('IVA incluido')).toBeTruthy()
  })

  it('hz:be9ff982:D1: tampoco si la tarjeta se ofrece con la caja apagada', async () => {
    await show([flautas], quoteOf(170), infoOf({ requiresAcceptance: false, tarjetaAlLlegar: { valeHasta: new Date(Date.now() + 3_600_000).toISOString(), abrimos: null } }))
    expect(screen.queryByText('IVA incluido. Pagas al recoger.')).toBeNull()
    expect(screen.getByText('IVA incluido')).toBeTruthy()
  })

  it('W5: en inglés los motivos salen por código, con los valores de la respuesta; un código desconocido usa el message', async () => {
    const withGroup = product({
      modifierGroups: [{
        id: 'g1', name: 'Salsa', required: true, allowMultiple: true, minSelections: 2, maxSelections: 3,
        modifiers: [{ id: 'm1', name: 'Verde', price: 0 }],
      }],
    })
    const s = makeStore(infoOf(), menuOf(withGroup), 'en')
    s.cart.value = [flautas, tacos]
    vi.mocked(quote).mockResolvedValue(quoteOf(170, {
      ok: false,
      minOrderAmount: 100,
      issues: [
        { code: 'MODIFIER_GROUP_REQUIRED', productId: 'p1', groupId: 'g1', lineIndex: 0, message: 'En «Salsa» elige al menos 2 opciones.' },
        { code: 'MODIFIER_GROUP_MAX', productId: 'p1', groupId: 'g1', lineIndex: 0, message: 'En «Salsa» puedes elegir hasta 3.' },
        { code: 'PRODUCT_UNAVAILABLE', productId: 'p2', lineIndex: 1, message: 'Un platillo de tu pedido ya no está disponible.' },
        { code: 'QUANTITY_INVALID', productId: 'p2', lineIndex: 1, message: 'La cantidad debe ser un entero entre 1 y 20.' },
        { code: 'BELOW_MINIMUM', message: 'El pedido mínimo es de $100.00.' },
        { code: 'ALGO_NUEVO', message: 'Aviso nuevo del servidor.' } as any,
      ],
    }))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    const flautasRow = rowOf('Flautas')
    expect(within(flautasRow).getByText('In “Salsa” choose at least 2 options.')).toBeTruthy()
    expect(within(flautasRow).getByText('In “Salsa” you can choose up to 3.')).toBeTruthy()
    const tacosRow = rowOf('Tacos')
    expect(within(tacosRow).getByText('A product in your order is no longer available.')).toBeTruthy()
    expect(within(tacosRow).getByText('The quantity must be a whole number from 1 to 20.')).toBeTruthy()
    expect(screen.getByText('The minimum order is $100.')).toBeTruthy()
    expect(screen.getByText('Aviso nuevo del servidor.')).toBeTruthy()
    // Los textos nuevos de la pantalla también salen en inglés.
    expect(screen.getByText('Pickup at Flautas')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add something else' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back to the menu' })).toBeTruthy()
    expect(within(tacosRow).getByRole('button', { name: 'Remove Tacos' })).toBeTruthy()
    // «Continuar» también va en inglés y lleva el total de la cotización.
    expect((screen.getByRole('button', { name: /^Continue/ }) as HTMLButtonElement).textContent).toBe('Continue $170')
    expect(screen.getByText('VAT included. Pay at pickup.')).toBeTruthy()
    expect(screen.getByLabelText('Note for the business')).toBeTruthy()
    expect(screen.getByText('Total')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/elige|platillo|pedido mínimo|cart\./)
  })

  it('toques seguidos ⇒ UNA cotización nueva (~300 ms después del último): el límite es 60/min por IP', async () => {
    await show([{ ...flautas, quantity: 1 }], quoteOf(85))
    expect(quote).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 3; i++) {
      fireEvent.click(within(rowOf('Flautas')).getByRole('button', { name: 'Más Flautas' }))
      await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    }
    expect(quote).toHaveBeenCalledTimes(1)
    await flush()
    expect(quote).toHaveBeenCalledTimes(2)
    expect(vi.mocked(quote).mock.lastCall![1]).toEqual([{ productId: 'p1', quantity: 4, modifiers: [] }])
  })
})

describe('«Continuar» pegado abajo, dentro de la tienda', () => {
  it('va en un pie pegajoso (sticky, abajo 0, con el margen seguro) dentro de la raíz de la tienda; nunca position fixed', async () => {
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(170))
    s.go('cart')
    const { container } = render(withStore(s, <OrderApp />))
    await flush()
    const foot = continueBtn().closest('.avq-o-cartfoot') as HTMLElement
    expect(container.firstElementChild!.contains(foot)).toBe(true)
    expect(foot.parentElement!.classList.contains('avq-o-cart')).toBe(true)
    expect(getComputedStyle(foot).position).toBe('sticky')
    expect(getComputedStyle(foot).bottom).toMatch(/^0(px)?$/)
    expect(STORE_CSS).toMatch(/\.avq-o-cartfoot\{[^}]*padding:12px 16px calc\(24px \+ env\(safe-area-inset-bottom,0px\)\)/)
    // Es el último hijo de la pantalla: al final del desplazamiento descansa en el borde real de la tienda.
    expect(foot.parentElement!.lastElementChild).toBe(foot)
    expect(STORE_CSS).not.toMatch(/position:\s*fixed/)
    for (const el of Array.from(container.querySelectorAll('*'))) expect(getComputedStyle(el).position).not.toBe('fixed')
  })

  it('el acento de la tienda llega a «Continuar» (var(--avq-accent) dentro de la raíz de OrderApp)', async () => {
    const s = makeStore(infoOf({ brand: { logo: null, logoFull: null, primaryColor: '#14532D', secondaryColor: null } }), menuOf())
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(170))
    s.go('cart')
    const { container } = render(withStore(s, <OrderApp />))
    await flush()
    expect(continueBtn().classList.contains('avq-o-btn--primary')).toBe(true)
    const root = continueBtn().closest('.avq-o-root') as HTMLElement
    expect(root).toBe(container.firstElementChild)
    expect(root.style.getPropertyValue('--avq-accent')).toBe('#14532D')
    expect(STORE_CSS).toMatch(/\.avq-o-btn--primary\{background:var\(--avq-accent/)
  })
})

describe('al quitar un renglón con el bote', () => {
  // El foco cae en un elemento NEUTRO: el renglón mismo (<li tabindex="-1">, sin contorno), nunca en un botón. Un Enter mantenido repite
  // el clic sobre lo que tiene el foco: en el bote del siguiente renglón vaciaría el carrito renglón por renglón.

  it('el foco pasa al renglón que sube a su lugar (el siguiente), que es neutro: un <li> con tabindex -1, no un botón', async () => {
    const s = await show([flautas1, tacos, refresco], quoteOf(140))
    trashOf('Tacos').focus()
    fireEvent.click(trashOf('Tacos'))
    expect(s.cart.value.map(l => l.name)).toEqual(['Flautas', 'Refresco'])
    const focused = document.activeElement as HTMLElement
    expect(focused).toBe(rowOf('Refresco'))
    expect(focused.tagName).toBe('LI')
    expect(focused.getAttribute('tabindex')).toBe('-1')
    expect(focused.closest('button')).toBeNull()
    expect(focused.matches('button, a, input, textarea, select')).toBe(false)
  })

  it('si era el último, el foco pasa al renglón anterior (también neutro)', async () => {
    const s = await show([flautas1, tacos, refresco], quoteOf(140))
    fireEvent.click(trashOf('Refresco'))
    expect(s.cart.value.map(l => l.name)).toEqual(['Flautas', 'Tacos'])
    expect(document.activeElement).toBe(rowOf('Tacos'))
    expect(document.activeElement!.tagName).toBe('LI')
  })

  it('un Enter o un clic repetido sobre lo enfocado NO sigue vaciando el carrito: con tres renglones de 1, el bote del primero deja 2, no 1', async () => {
    const s = await show([flautas1, tacos, refresco], quoteOf(140))
    trashOf('Flautas').focus()
    fireEvent.click(trashOf('Flautas'))
    // Lo que hace un Enter mantenido: en CADA repetición, tecla repetida y un clic sobre lo que tiene el foco en ese momento.
    for (let i = 0; i < 3; i++) {
      const focused = document.activeElement as HTMLElement
      fireEvent.keyDown(focused, { key: 'Enter', repeat: i > 0 })
      fireEvent.click(focused)
    }
    fireEvent.keyUp(document.activeElement!, { key: 'Enter' })
    expect(s.cart.value.map(l => l.name)).toEqual(['Tacos', 'Refresco'])
    expect(s.screen.value).toBe('cart')
    expect(document.activeElement).toBe(rowOf('Tacos'))
  })

  it('todo renglón puede recibir el foco por programa (tabindex -1) pero ninguno entra en el orden del Tab', async () => {
    await show([flautas1, tacos, refresco], quoteOf(140))
    for (const name of ['Flautas', 'Tacos', 'Refresco']) expect(rowOf(name).getAttribute('tabindex'), name).toBe('-1')
  })

  it('si era el único, el carrito queda vacío y el foco va a «Ver la carta» (sin mover la página: preventScroll)', async () => {
    const s = await show([tacos], quoteOf(30))
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      fireEvent.click(trashOf('Tacos'))
      expect(s.cart.value).toEqual([])
      expect(screen.getByText('Tu pedido está vacío.')).toBeTruthy()
      const goMenu = screen.getByRole('button', { name: 'Ver el menú' })
      expect(document.activeElement).toBe(goMenu)
      expect(focus.mock.calls[focus.mock.contexts.lastIndexOf(goMenu)][0]).toEqual({ preventScroll: true })
      // El título y la flecha siguen ahí, y el foco no se fue a ninguno de los dos.
      expect(screen.getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Volver al menú' })).toBeTruthy()
    } finally {
      focus.mockRestore()
    }
  })

  it('bajar la cantidad (3 → 2) no mueve el foco: sigue en el mismo botón', async () => {
    const s = await show([{ ...flautas, quantity: 3 }, tacos], quoteOf(285))
    const less = within(rowOf('Flautas')).getByRole('button', { name: 'Menos Flautas' }) as HTMLButtonElement
    less.focus()
    fireEvent.click(less)
    expect(qtyOf(s, 'a')).toBe(2)
    expect(document.activeElement).toBe(less)
  })

  it('el foco llega sin mover la página (preventScroll); sólo se centra si el control queda arriba de la ventana o bajo el pie pegajoso', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    const at = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect
    // La ventana de jsdom mide 768; el pie, pegado abajo, empieza en 676. `where` es dónde queda el control que hereda el foco.
    const where = (top: number, bottom: number) =>
      rect.mockImplementation(function (this: HTMLElement) { return this.classList.contains('avq-o-cartfoot') ? at(676, 768) : at(top, bottom) })
    const removeTacos = async () => {
      await show([flautas1, tacos, refresco], quoteOf(140))
      scrollIntoView.mockClear()
      focus.mockClear()
      fireEvent.click(trashOf('Tacos'))
    }
    try {
      where(300, 344) // a la vista
      await removeTacos()
      expect(focus).toHaveBeenCalledWith({ preventScroll: true })
      expect(document.activeElement).toBe(rowOf('Refresco'))
      expect(scrollIntoView).not.toHaveBeenCalled()
      cleanup()
      where(-60, -16) // arriba de la ventana
      await removeTacos()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
      cleanup()
      where(700, 744) // dentro de la ventana, pero TAPADO por el pie (empieza en 676)
      await removeTacos()
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    } finally {
      focus.mockRestore()
      rect.mockRestore()
      delete (Element.prototype as any).scrollIntoView
    }
  })
})

describe('el logo que no cargó (nunca un hueco, ni se reintenta al cambiar de pantalla)', () => {
  it('se recuerda en toda la tienda: la cabecera compacta de los datos y la tarjeta del carrito nacen ya con las iniciales', async () => {
    const venue = { slug: 'a', name: 'Avoqado Full', timezone: 'America/Mexico_City', currency: 'MXN' }
    const brand = (logo: string) => ({ logo, logoFull: null, primaryColor: null, secondaryColor: null })
    const s = makeStore(infoOf({ venue, brand: brand('https://x/logo.png') }), menuOf())
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(170))
    const { container } = render(withStore(s, <OrderApp />))
    // La portada de la carta: el logo falla y cae a las iniciales.
    fireEvent.error(container.querySelector('.avq-o-hero .avq-o-mark img')!)
    expect(container.querySelector('.avq-o-hero .avq-o-mark')!.textContent).toBe('AF')
    // Los datos: la cabecera compacta ni siquiera vuelve a pedir la imagen.
    await act(async () => { s.go('details') })
    expect(container.querySelector('.avq-o-head img')).toBeNull()
    expect(container.querySelector('.avq-o-head .avq-o-mark--sm')!.textContent).toBe('AF')
    // El carrito: la tarjeta «Recoges en» tampoco.
    await act(async () => { s.go('cart') })
    await flush()
    expect(container.querySelector('.avq-o-pickup img')).toBeNull()
    expect(container.querySelector('.avq-o-pickup .avq-o-mark')!.textContent).toBe('AF')
    // Una liga NUEVA (otro /info) sí se intenta de nuevo.
    await act(async () => { s.info.value = infoOf({ venue, brand: brand('https://x/otro.png') }) })
    expect(container.querySelector('.avq-o-pickup img')!.getAttribute('src')).toBe('https://x/otro.png')
  })
})

describe('la cotización vieja nunca se pinta', () => {
  // El navegador pinta cuando se vacían las microtareas, antes de cualquier temporizador o cuadro de animación (aquí falsos: no
  // avanzan). Preact repinta en microtareas; lo que quede en el DOM en ese punto es lo que alcanzaría a verse.
  const untilPaint = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }

  it('tras quitar un renglón no se ve ni un cuadro con los importes viejos: ni el del renglón que queda ni «Continuar $viejo»', async () => {
    // $170 el primer renglón y $30 el segundo. Al quitar el primero, el que queda NO debe heredar los $170 (la cuenta por posición de
    // `lines` se desfasa) ni «Continuar $200». Hoy lo garantiza el almacén: checkout.ts anula la cotización EN EL MISMO LOTE del cambio
    // del carrito (store.cart.subscribe), antes de que la pantalla se repinte; esta prueba lo fija desde la pantalla.
    const s = await show([flautas1, tacos], quoteOf(200, { lines: [qline('p1', 170), qline('p2', 30)] }))
    expect(within(rowOf('Tacos')).getByText('$30')).toBeTruthy()
    expect(continueBtn().textContent).toBe('Continuar $200')
    trashOf('Flautas').click() // un toque "crudo", sin act: nada se vacía por nosotros
    await untilPaint()
    expect(s.cart.value.map(l => l.name)).toEqual(['Tacos'])
    expect(within(rowOf('Tacos')).queryByText(/\$/)).toBeNull()
    expect(document.body.textContent).not.toMatch(/\$170|\$200/)
    expect(continueBtn().textContent).toBe('Continuar')
    expect(continueBtn().disabled).toBe(true)
    expect(s.quote.value).toBeNull()
    // Cuando llega la cotización nueva, vuelve a pintarse con sus importes (se deja correr más de un debounce: el toque crudo no pasó
    // por act, y los efectos normales esperan sus temporizadores).
    vi.mocked(quote).mockResolvedValue(quoteOf(30, { lines: [qline('p2', 30)] }))
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(within(rowOf('Tacos')).getByText('$30')).toBeTruthy()
    expect(continueBtn().textContent).toBe('Continuar $30')
  })

  it('al entrar al carrito no se pinta ni un cuadro con la cotización que dejó la visita anterior: se reinicia antes de pintar', async () => {
    // La cotización vive en el almacén y sobrevive a salir del carrito; el efecto de la pantalla la reinicia y pide otra. Si ese
    // reinicio ocurre DESPUÉS de pintar, se ve un cuadro con «Continuar $999» que enseguida desaparece.
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [flautas1]
    s.quote.value = quoteOf(999, { lines: [qline('p1', 999)] })
    vi.mocked(quote).mockResolvedValue(quoteOf(85))
    s.go('cart')
    const host = document.createElement('div')
    document.body.appendChild(host)
    try {
      mount(withStore(s, <CartScreen />), host) // directo, sin act: los efectos "normales" esperan al siguiente cuadro
      await untilPaint()
      expect(host.textContent).not.toMatch(/\$999/)
      expect(host.textContent).toContain('Calculando el total…')
      expect(host.querySelector('.avq-o-cartfoot button')!.textContent).toBe('Continuar')
      expect(s.quote.value).toBeNull()
      // Y la cotización nueva llega y se pinta.
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(host.querySelector('.avq-o-cartfoot button')!.textContent).toBe('Continuar $85')
    } finally {
      mount(null, host)
      host.remove()
    }
  })
})

describe('W3: el carrito con sus beneficios', () => {
  const PHONE = '+525512345678'
  const unica = (token: string) => ({
    token, customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: PHONE },
    contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn: 1 }], guardadaEn: Date.now(),
  })
  const oferta = (over: Partial<NonNullable<Quote['oferta']>> = {}): NonNullable<Quote['oferta']> =>
    ({ premio: { id: 'pr1', etiqueta: 'Café gratis' }, puntos: null, cupon: false, ...over })
  /** Con la sesión de la página (abierta al pintar la tienda). */
  async function conSesion(responder: (opts: any) => Quote | Promise<Quote>, info: StoreInfo = infoOf()) {
    const s = makeStore(info, menuOf())
    guardarSesion(s.slug, unica('tok-A'))
    fijarPagina(s.slug, 'pedidos', loadSession(s.slug)) // la página abierta ya tenía esta sesión
    s.cart.value = [flautas]
    vi.mocked(quote).mockImplementation(async (_slug, _items, opts) => responder(opts ?? {}))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    return s
  }
  const optsOf = (i: number) => vi.mocked(quote).mock.calls[i][2] ?? {}

  it('r11 la pantalla no miente: si la tienda perdió su sesión (otra pestaña salió), deja de enseñar sus premios y lo dice con calma', async () => {
    const s = await conSesion(opts => quoteOf(170, opts.token ? { oferta: oferta() } : {}))
    expect(screen.getByText('¡Tienes café gratis! ¿Lo usas?')).toBeTruthy()
    await act(async () => { borrarSesion(s.slug) }) // salió en otra pestaña
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
    expect(vi.mocked(quote).mock.lastCall![2]?.token).toBeFalsy()
    expect(screen.queryByText('¡Tienes café gratis! ¿Lo usas?')).toBeNull()
    expect(screen.queryByText('Café gratis en tu pedido')).toBeNull()
    expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
    expect(document.querySelector('.avq-o-notice--error')).toBeNull()
  })

  it('r12 al pedir, su sesión ya no estaba (otra pestaña la cerró): el pedido sale sin ella y el carrito deja de enseñar los premios', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('sin red')))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const s = await conSesion(opts => quoteOf(170, opts.token ? { oferta: oferta() } : {}), infoOf({ requiresAcceptance: false }))
      expect(screen.getByText('¡Tienes café gratis! ¿Lo usas?')).toBeTruthy()
      await act(async () => { borrarSesion(s.slug) }) // otra pestaña cerró su sesión
      await act(async () => {
        await send(s, { items: [{ productId: 'p1', quantity: 2, modifiers: [] }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '170.00', customer: { name: 'Ana' } })
      })
      await flush()
      await flush()
      expect((fetchMock.mock.calls[0] as any)[1].headers.Authorization).toBeUndefined()
      expect(screen.queryByText('¡Tienes café gratis! ¿Lo usas?')).toBeNull()
      expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
      expect(vi.mocked(quote).mock.lastCall![2]?.token).toBeFalsy()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('r12 una cotización de la sesión vieja que llega tarde se descarta, aunque el carrito siga abierto', async () => {
    let llega!: (q: Quote) => void
    const s = await conSesion(opts => opts.token && !llega ? new Promise<Quote>(r => { llega = r }) : quoteOf(170))
    // Otra petición de la tienda recibió 401: la sesión se suelta mientras la cotización de Ana sigue en vuelo.
    await act(async () => { soltarLaPagina(s.slug, 'pedidos', 'tok-A', () => loadSession(s.slug)) })
    await flush()
    await act(async () => { llega(quoteOf(85, { oferta: oferta() })) })
    await flush()
    expect(screen.queryByText('¡Tienes café gratis! ¿Lo usas?')).toBeNull()
    expect(continueBtn().textContent).toBe('Continuar sin beneficios $170') // pulido W7: la sesión se soltó
  })

  it('codex-r8 H2 (A refinada): Bea entra en reservas mientras vuela la cotización de Ana; la tienda sigue con Ana y nunca manda con Bea', async () => {
    let llega!: (q: Quote) => void
    const s = await conSesion(opts => opts.token === 'tok-A' && !llega ? new Promise<Quote>(r => { llega = r }) : quoteOf(170))
    const bea = { token: 'tok-B', customer: { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: '+525599998888' },
      contactos: [{ tipo: 'PHONE' as const, valor: '+525599998888', metodo: 'WHATSAPP' as const, probadoEn: 2 }] }
    await act(async () => { setCustomerSession(s.slug, bea.token, bea.customer, null, bea.contactos) }) // entró Bea en reservas
    await act(async () => { llega(quoteOf(170, { oferta: oferta() })) })
    await flush()
    // La tienda montada no cambió de sesión: lo que pinta es de SU sesión (Ana); se entera de Bea al recargar.
    expect(paginaDe(s.slug, 'pedidos')?.token).toBe('tok-A')
    expect(paginaDe(s.slug, 'reservas')?.token).toBe('tok-B')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
    expect(vi.mocked(quote).mock.calls.map(c => c[2]?.token)).not.toContain('tok-B')
  })

  it('con sesión y premio: «¡Tienes café gratis! ¿Lo usas?»; «Sí» cotiza con el premio y enseña el desglose y «Quitar»', async () => {
    await conSesion(opts =>
      opts.beneficios?.premioId
        ? quoteOf(105, { subtotal: 170, oferta: oferta(), aplicados: [{ tipo: 'PREMIO', nombre: 'Café gratis', monto: 65 }] })
        : quoteOf(170, { oferta: oferta() }))
    expect(optsOf(0)).toMatchObject({ token: 'tok-A' })
    expect(screen.getByText('¡Tienes café gratis! ¿Lo usas?')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ token: 'tok-A', beneficios: { premioId: 'pr1' } })
    expect(screen.getByText('Café gratis en tu pedido')).toBeTruthy()
    expect(screen.getByText('Si no pasas a pagar a tiempo, regresa a tu cuenta.')).toBeTruthy()
    expect(screen.getByText('Café gratis (tu premio)').parentElement!.textContent).toBe('Café gratis (tu premio)−$65')
    expect(screen.getByText('Subtotal').parentElement!.textContent).toBe('Subtotal$170')
    expect(continueBtn().textContent).toBe('Continuar $105')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Quitar/ })) })
    await flush()
    expect(optsOf(2).beneficios ?? {}).toEqual({})
    expect(continueBtn().textContent).toBe('Continuar $170')
  })

  it('«Usar N puntos (−$X)» sólo si la oferta trae puntos; marcarla los manda', async () => {
    await conSesion(opts => quoteOf(opts.beneficios?.puntos ? 136 : 170, {
      oferta: oferta({ premio: null, puntos: { saldo: 340, minimo: 100, valorPorPunto: 0.1, maxPuntos: 340 } }),
      ...(opts.beneficios?.puntos ? { subtotal: 170, aplicados: [{ tipo: 'PUNTOS' as const, nombre: 'Puntos', monto: 34 }] } : {}),
    }))
    expect(screen.getByText('Más beneficios')).toBeTruthy()
    expect(screen.queryByText(/¿Lo usas\?/)).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Usar 340 puntos (−$34)' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { puntos: 340 } })
    expect(continueBtn().textContent).toBe('Continuar $136')
  })

  // W7-pulido W3: la casilla dice lo que de verdad se usa. La regla del SERVIDOR (`redeemPointsToOrderInTransaction`): el valor de los
  // puntos se topa a lo que queda tras los demás beneficios (subtotal − descuentos) y sólo se queman los puntos de ese monto.
  const ana500 = { saldo: 500, minimo: 100, valorPorPunto: 0.1, maxPuntos: 500 }
  const tras = [{ tipo: 'DESCUENTO' as const, nombre: 'Regalo $15', monto: 15 }, { tipo: 'PREMIO' as const, nombre: 'Café gratis', monto: 129 }]

  it('pulido W3: sin marcar, «Usar 150 puntos (−$15)» si sólo quedan $15 por pagar (no «500 puntos (−$50)»)', async () => {
    await conSesion(() => quoteOf(15, { subtotal: 159, oferta: oferta({ premio: null, puntos: ana500 }), aplicados: tras }))
    expect(screen.getByRole('checkbox', { name: 'Usar 150 puntos (−$15)' })).toBeTruthy()
    expect(screen.queryByText(/500 puntos/)).toBeNull()
  })

  it('pulido W3: marcada, el monto es el de la cotización y los puntos los de ese monto', async () => {
    await conSesion(opts => quoteOf(opts.beneficios?.puntos ? 0 : 15, {
      subtotal: 159, oferta: oferta({ premio: null, puntos: ana500 }),
      aplicados: opts.beneficios?.puntos ? [...tras, { tipo: 'PUNTOS' as const, nombre: 'Recompensas — 150 puntos', monto: 15 }] : tras,
    }))
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Usar 150 puntos (−$15)' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { puntos: 500 } }) // se piden todos: el SERVIDOR quema sólo los que usa
    expect((screen.getByRole('checkbox', { name: 'Usar 150 puntos (−$15)' }) as HTMLInputElement).checked).toBe(true)
  })

  it('pulido W3: con céntimos, los puntos se redondean hacia arriba como el SERVIDOR ($15.95 ⇒ 160 puntos)', async () => {
    await conSesion(() => quoteOf(15.95, { subtotal: 30.95, oferta: oferta({ premio: null, puntos: ana500 }), aplicados: [tras[0]] }))
    expect(screen.getByRole('checkbox', { name: 'Usar 160 puntos (−$15.95)' })).toBeTruthy()
  })

  it('codex-pulido-r1 #1: marcada, cuenta los puntos que ELIGIÓ (111), aunque la oferta nueva traiga más (210)', async () => {
    const pts = (max: number) => ({ saldo: max, minimo: 100, valorPorPunto: 0.01, maxPuntos: max })
    await conSesion(opts => opts.beneficios?.puntos
      ? quoteOf(168.89, { subtotal: 170, oferta: oferta({ premio: null, puntos: pts(210) }), aplicados: [{ tipo: 'PUNTOS' as const, nombre: 'Recompensas — 111 puntos', monto: 1.11 }] })
      : quoteOf(170, { subtotal: 170, oferta: oferta({ premio: null, puntos: pts(111) }) }))
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Usar 111 puntos (−$1.11)' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { puntos: 111 } })
    // El SERVIDOR quema 111 (no se topó: pidió 111 y valen $1.11); nunca «112».
    expect((screen.getByRole('checkbox', { name: 'Usar 111 puntos (−$1.11)' }) as HTMLInputElement).checked).toBe(true)
  })

  // W7 A1: el SERVIDOR manda `oferta.puntos.usables` (su regla del canje en su punto de la cadena): la casilla dice eso, no la copia.
  it('W7 A1: con `oferta.puntos.usables`, la casilla dice lo que usa el SERVIDOR (140 puntos, −$14), no la copia (150, −$15)', async () => {
    const conUsables = { ...ana500, usables: { puntos: 140, monto: 14 } }
    await conSesion(() => quoteOf(15, { subtotal: 159, oferta: oferta({ premio: null, puntos: conUsables }), aplicados: tras }))
    expect(screen.getByRole('checkbox', { name: 'Usar 140 puntos (−$14)' })).toBeTruthy()
    expect(screen.queryByText(/150 puntos/)).toBeNull()
  })

  it('W7 A1: marcada pidiendo `maxPuntos`, los puntos son los de `usables` y el monto el de lo APLICADO en la cotización', async () => {
    const conUsables = { ...ana500, usables: { puntos: 140, monto: 14 } }
    await conSesion(opts => quoteOf(opts.beneficios?.puntos ? 1.5 : 15, {
      subtotal: 159, oferta: oferta({ premio: null, puntos: conUsables }),
      aplicados: opts.beneficios?.puntos ? [...tras, { tipo: 'PUNTOS' as const, nombre: 'Recompensas — 140 puntos', monto: 13.5 }] : tras,
    }))
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Usar 140 puntos (−$14)' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { puntos: 500 } })
    expect((screen.getByRole('checkbox', { name: 'Usar 140 puntos (−$13.50)' }) as HTMLInputElement).checked).toBe(true)
  })

  it('W7 A1: marcada con otra oferta (eligió 111, la nueva trae 210 con `usables`): cuenta lo que ELIGIÓ con la copia, no `usables`', async () => {
    const pts = (max: number, usables?: { puntos: number; monto: number }) => ({ saldo: max, minimo: 100, valorPorPunto: 0.01, maxPuntos: max, ...(usables ? { usables } : {}) })
    await conSesion(opts => opts.beneficios?.puntos
      ? quoteOf(168.89, { subtotal: 170, oferta: oferta({ premio: null, puntos: pts(210, { puntos: 210, monto: 2.1 }) }), aplicados: [{ tipo: 'PUNTOS' as const, nombre: 'Recompensas — 111 puntos', monto: 1.11 }] })
      : quoteOf(170, { subtotal: 170, oferta: oferta({ premio: null, puntos: pts(111, { puntos: 111, monto: 1.11 }) }) }))
    await act(async () => { fireEvent.click(screen.getByRole('checkbox', { name: 'Usar 111 puntos (−$1.11)' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { puntos: 111 } })
    expect((screen.getByRole('checkbox', { name: 'Usar 111 puntos (−$1.11)' }) as HTMLInputElement).checked).toBe(true)
  })

  it('W7 A1: `usables` en $0 (ya no cabe) ⇒ no se ofrecen puntos', async () => {
    const sinLugar = { ...ana500, usables: { puntos: 0, monto: 0 } }
    await conSesion(() => quoteOf(0, { subtotal: 159, oferta: oferta({ premio: null, puntos: sinLugar }), aplicados: tras }))
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('pulido W3: si los demás beneficios ya cubren todo, no se ofrecen puntos', async () => {
    await conSesion(() => quoteOf(0, { subtotal: 144, oferta: oferta({ premio: null, puntos: ana500 }), aplicados: tras }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText('Más beneficios')).toBeNull()
  })

  it('pulido W7: con la sesión cerrada, el pie dice «Continuar sin beneficios» con el total (no un «Continuar» a secas)', async () => {
    let n = 0
    await conSesion(opts => {
      if (n++ === 0) return quoteOf(170, { oferta: oferta() })
      if (opts.token) throw new ApiError('Sesión vencida', 401, 'CUSTOMER_TOKEN_INVALID')
      return quoteOf(170)
    })
    expect(continueBtn().textContent).toBe('Continuar $170')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
    await flush()
    expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
    expect(continueBtn().textContent).toBe('Continuar sin beneficios $170')
  })

  it('sin puntos suficientes (sin oferta de puntos) no hay casilla; sin oferta de cupón no hay «Tengo un cupón»', async () => {
    await conSesion(() => quoteOf(170, { oferta: oferta({ premio: null }) }))
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByText('Tengo un cupón')).toBeNull()
    expect(screen.queryByText('Más beneficios')).toBeNull()
  })

  it('«Tengo un cupón» abre el campo; aplicarlo lo manda; si vuelve descartado se dice y no se cobra', async () => {
    await conSesion(opts => quoteOf(170, {
      oferta: oferta({ premio: null, cupon: true }),
      ...(opts.beneficios?.cupon ? { descartados: ['CUPON' as const] } : {}),
    }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Tengo un cupón' })) })
    fireEvent.input(screen.getByLabelText('Tu cupón'), { target: { value: ' BIENVENIDA ' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Aplicar' })) })
    await flush()
    expect(optsOf(1)).toMatchObject({ beneficios: { cupon: 'BIENVENIDA' } })
    expect(screen.getByText('Ese cupón no se puede usar en este pedido.')).toBeTruthy()
  })

  it('sin cuenta no dice nada de premios y cotiza sin sesión', async () => {
    const s = await show([flautas], quoteOf(170))
    expect(vi.mocked(quote).mock.calls[0][2]?.token).toBeFalsy()
    expect(screen.queryByText(/¿Lo usas\?/)).toBeNull()
    expect(screen.queryByText('Más beneficios')).toBeNull()
    expect(s.cart.value).toHaveLength(1)
  })

  it('beneficios sin calcular (mucha carga): dice que se calculan al pedir', async () => {
    await conSesion(() => quoteOf(170, { beneficios: { calculados: false } }))
    expect(screen.getByText('Tus beneficios se calculan al pedir.')).toBeTruthy()
  })

  it('(b) 401 al cotizar: suelta la sesión, vuelve a cotizar sin ella y lo dice con calma, con «Entrar otra vez»', async () => {
    let n = 0
    const s = await conSesion(opts => {
      if (n++ === 0) return quoteOf(170, { oferta: oferta() })
      if (opts.token) throw new ApiError('Sesión vencida', 401, 'CUSTOMER_TOKEN_INVALID')
      return quoteOf(170)
    })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
    await flush() // r12: perder la sesión vuelve a cotizar (otra espera de 300 ms)
    expect(vi.mocked(quote).mock.lastCall![2]?.token).toBeFalsy()
    expect(leerSesion(s.slug)).toBeNull()
    expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
    expect(screen.getByText('Entra otra vez para usar tus beneficios, o confirma el precio sin ellos.')).toBeTruthy()
    expect(document.querySelector('.avq-o-notice--error')).toBeNull()
    expect(continueBtn().textContent).toBe('Continuar sin beneficios $170')
    expect(s.cart.value).toHaveLength(1)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Entrar otra vez' })) })
    expect(s.screen.value).toBe('entrar')
  })

  it('paridad en inglés: el premio y el desglose', async () => {
    const s = makeStore(infoOf(), menuOf(), 'en')
    guardarSesion(s.slug, unica('tok-A'))
    fijarPagina(s.slug, 'pedidos', loadSession(s.slug))
    s.cart.value = [flautas]
    vi.mocked(quote).mockResolvedValue(quoteOf(170, { oferta: oferta() }))
    render(withStore(s, <CartScreen />))
    await flush()
    expect(screen.getByText('You have café gratis! Use it?')).toBeTruthy()
  })

  // W1 (hz:ca384958:D2): el premio es un producto concreto y la cuenta no lo trae. El SERVIDOR manda `oferta.premioPorCompletar` con el texto
  // ya armado en español; la tienda sólo lo dice (sin botón: no agrega nada sola ni lo pinta de error).
  describe('premio por completar', () => {
    const porCompletar = { premioId: 'pr1', nombre: 'Café gratis', faltante: 'Agrega Café para usar el premio' }
    const avisos = () => document.querySelectorAll('.avq-o-ben .avq-o-notice')

    it('con `premioPorCompletar` y sin `premio` aplicable: dice el `faltante` tal cual, en tono neutro y sin botón', async () => {
      await conSesion(() => quoteOf(170, { oferta: oferta({ premio: null, premioPorCompletar: porCompletar }) }))
      expect(screen.getByText('Agrega Café para usar el premio')).toBeTruthy()
      expect(avisos()).toHaveLength(1)
      expect(avisos()[0].classList.contains('avq-o-notice--neutral')).toBe(true)
      expect(document.querySelector('.avq-o-notice--error')).toBeNull()
      expect(avisos()[0].querySelector('button')).toBeNull()
      expect(screen.queryByText(/¿Lo usas\?/)).toBeNull()
    })

    it('con varias piezas, el `faltante` del SERVIDOR sale completo', async () => {
      await conSesion(() => quoteOf(170, { oferta: oferta({ premio: null, premioPorCompletar: { ...porCompletar, faltante: 'Agrega Café, Pan y Jugo para usar el premio' } }) }))
      expect(screen.getByText('Agrega Café, Pan y Jugo para usar el premio')).toBeTruthy()
    })

    it('sin el campo (un SERVIDOR viejo) la tienda queda como hoy: sin aviso', async () => {
      await conSesion(() => quoteOf(170, { oferta: oferta({ premio: null }) }))
      expect(avisos()).toHaveLength(0)
      expect(screen.queryByText(/para usar el premio/)).toBeNull()
    })

    it('con un `premio` aplicable no lo dice: sigue la pregunta de siempre', async () => {
      await conSesion(() => quoteOf(170, { oferta: oferta({ premioPorCompletar: porCompletar }) }))
      expect(screen.getByText('¡Tienes café gratis! ¿Lo usas?')).toBeTruthy()
      expect(screen.queryByText('Agrega Café para usar el premio')).toBeNull()
      expect(avisos()).toHaveLength(1)
    })

    // Ronda 1: la clienta ELIGIÓ el premio («Sí»), quitó su pieza y el SERVIDOR lo descarta. Un solo aviso, el correcto: si lo que falta es
    // la pieza de ESE mismo premio, sigue disponible y no se le dice «ya no está disponible».
    const malo = 'Tu premio ya no está disponible.'
    const nuevo = 'Agrega Café para usar el premio'
    /** Cotiza con el premio aplicable, ella dice «Sí», y la siguiente cotización llega con `despues` (el premio elegido, descartado). */
    async function eligioYLuegoLoDescartan(despues: Partial<NonNullable<Quote['oferta']>>) {
      await conSesion(opts => opts.beneficios?.premioId
        ? quoteOf(170, { oferta: oferta({ premio: null, ...despues }), descartados: ['PREMIO'] })
        : quoteOf(170, { oferta: oferta() }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
      await flush()
      expect(optsOf(1)).toMatchObject({ beneficios: { premioId: 'pr1' } })
    }

    it('Ronda 1: eligió el premio y le falta SU pieza (mismo id): sólo el aviso nuevo, sin «Tu premio ya no está disponible.»', async () => {
      await eligioYLuegoLoDescartan({ premioPorCompletar: porCompletar })
      expect(screen.getByText(nuevo)).toBeTruthy()
      expect(screen.queryByText(malo)).toBeNull()
    })

    it('Ronda 1: regresión, el aviso nuevo es de OTRO premio (otro id): «Tu premio ya no está disponible.» sigue saliendo', async () => {
      await eligioYLuegoLoDescartan({ premioPorCompletar: { ...porCompletar, premioId: 'pr2' } })
      expect(screen.getByText(malo)).toBeTruthy()
      // Los dos avisos hablan de premios distintos: el de lo que falta dice de cuál.
      expect(screen.getByText(nuevo).closest('.avq-o-notice')!.querySelector('.avq-o-notice__title')!.textContent).toBe('Café gratis')
    })

    it('Ronda 1: regresión, SERVIDOR viejo sin el campo: «Tu premio ya no está disponible.» sigue saliendo', async () => {
      await eligioYLuegoLoDescartan({})
      expect(screen.getByText(malo)).toBeTruthy()
      expect(screen.queryByText(nuevo)).toBeNull()
    })

    // hz:8095744c:D14 (Codex r1 #2): con dos premios, quitarle una pieza al que eligió no es perderlo.
    it('eligió el premio, le falta SU pieza y otro premio sí aplica: dice qué agregar, no «ya no está disponible»', async () => {
      await eligioYLuegoLoDescartan({ premio: { id: 'pr3', etiqueta: 'Pan gratis' }, premioPorCompletar: porCompletar })
      // Con otro premio a la vista dice de cuál habla.
      expect(screen.getByText(nuevo).closest('.avq-o-notice')!.querySelector('.avq-o-notice__title')!.textContent).toBe('Café gratis')
      expect(screen.queryByText(malo)).toBeNull()
      expect(screen.getByText('¡Tienes pan gratis! ¿Lo usas?')).toBeTruthy()
    })

    it('regresión: el que eligió ya no está y otro premio aplica: sigue «Tu premio ya no está disponible.», sin decir qué agregar para un tercero', async () => {
      await eligioYLuegoLoDescartan({ premio: { id: 'pr3', etiqueta: 'Pan gratis' }, premioPorCompletar: { ...porCompletar, premioId: 'pr2' } })
      expect(screen.getByText(malo)).toBeTruthy()
      expect(screen.queryByText(nuevo)).toBeNull()
    })

    it('en inglés no traduce el `faltante` (viene en español): dice «Add the item for your reward (…) to use it»', async () => {
      const s = makeStore(infoOf(), menuOf(), 'en')
      guardarSesion(s.slug, unica('tok-A'))
      fijarPagina(s.slug, 'pedidos', loadSession(s.slug))
      s.cart.value = [flautas]
      vi.mocked(quote).mockResolvedValue(quoteOf(170, { oferta: oferta({ premio: null, premioPorCompletar: porCompletar }) }))
      render(withStore(s, <CartScreen />))
      await flush()
      expect(screen.getByText('Add the item for your reward (Café gratis) to use it')).toBeTruthy()
      expect(screen.queryByText('Agrega Café para usar el premio')).toBeNull()
    })
  })
})

describe('D8: «Va en tu Latte» (lineIndex del premio)', () => {
  const PHONE = '+525512345678'
  const latte: CartLine = { lineId: 'l', productId: 'p-latte', name: 'Latte', unitPrice: 65, quantity: 1, note: null, modifiers: [] }
  const shake: CartLine = { lineId: 's', productId: 'p-shake', name: 'Shake de proteína', unitPrice: 69, quantity: 1, note: null, modifiers: [] }
  /** En el orden del carrito (la cotización respeta el orden de `items`). */
  let shakePrimero = false
  const lineas = (latteTotal = 65) => (shakePrimero ? [qline('p-shake', 69), qline('p-latte', latteTotal)] : [qline('p-latte', latteTotal), qline('p-shake', 69)])
  const premio = (lineIndex?: number) => ({ id: 'pr1', etiqueta: 'Café gratis', ...(lineIndex === undefined ? {} : { lineIndex }) })
  const ofertaCon = (lineIndex?: number): NonNullable<Quote['oferta']> => ({ premio: premio(lineIndex), puntos: null, cupon: false })
  async function conSesion(cart: CartLine[], responder: (opts: any) => Quote, locale: 'es' | 'en' = 'es') {
    shakePrimero = (cart[0] as ProductLine | undefined)?.productId === 'p-shake'
    const s = makeStore(infoOf(), menuOf(), locale)
    guardarSesion(s.slug, {
      token: 'tok-A', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: PHONE },
      contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn: 1 }], guardadaEn: Date.now(),
    })
    fijarPagina(s.slug, 'pedidos', loadSession(s.slug))
    s.cart.value = cart
    vi.mocked(quote).mockImplementation(async (_slug, _items, opts) => responder(opts ?? {}))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    return s
  }
  /** Sin elegir: la oferta dice dónde caería; elegido: el premio aplicado en su renglón. */
  const cotizador = (lineIndex: number | undefined, latteTotal = 65, monto = 65) => (opts: any) =>
    opts.beneficios?.premioId
      ? quoteOf(134 + (latteTotal - 65) - monto, {
          lines: lineas(latteTotal), subtotal: 134 + (latteTotal - 65), oferta: ofertaCon(lineIndex),
          aplicados: [{ tipo: 'PREMIO', nombre: 'Café gratis', monto, ...(lineIndex === undefined ? {} : { lineIndex }) }],
        })
      : quoteOf(134 + (latteTotal - 65), { lines: lineas(latteTotal), subtotal: 134 + (latteTotal - 65), oferta: ofertaCon(lineIndex) })
  const elegir = async () => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sí' })) })
    await flush()
  }

  it('la pregunta dice en qué producto va: «¡Tienes café gratis! ¿Lo usas?» / «Va en tu Latte.» (1h)', async () => {
    await conSesion([latte, shake], cotizador(0))
    const n = screen.getByText('Va en tu Latte.').closest('.avq-o-notice')!
    expect(n.querySelector('.avq-o-notice__title')!.textContent).toBe('¡Tienes café gratis! ¿Lo usas?')
  })

  it('elegido: «Café gratis en tu Latte» y el Latte con su precio tachado y «Gratis»; el Shake como siempre (1h·2)', async () => {
    await conSesion([shake, latte], cotizador(1))
    await elegir()
    expect(screen.getByText('Café gratis en tu Latte')).toBeTruthy()
    expect(screen.getByText('Si no pasas a pagar a tiempo, regresa a tu cuenta.')).toBeTruthy()
    const precioLatte = within(rowOf('Latte')).getByText('Gratis').closest('.avq-o-line__price')!
    expect(precioLatte.querySelector('s')!.textContent).toBe('$65')
    expect(within(rowOf('Shake de proteína')).queryByText('Gratis')).toBeNull()
    expect(within(rowOf('Shake de proteína')).getByText('$69')).toBeTruthy()
    expect(continueBtn().textContent).toBe('Continuar $69')
  })

  it('si el premio no cubre todo el renglón (dos Lattes), dice «en tu Latte» pero el renglón no dice «Gratis»', async () => {
    await conSesion([{ ...latte, quantity: 2 }, shake], cotizador(0, 130, 65))
    await elegir()
    expect(screen.getByText('Café gratis en tu Latte')).toBeTruthy()
    expect(within(rowOf('Latte')).queryByText('Gratis')).toBeNull()
    expect(within(rowOf('Latte')).getByText('$130')).toBeTruthy()
  })

  it('sin lineIndex, como hoy: sin «Va en tu…», «Café gratis en tu pedido» y sin «Gratis»', async () => {
    await conSesion([latte, shake], cotizador(undefined))
    expect(screen.getByText('¡Tienes café gratis! ¿Lo usas?')).toBeTruthy()
    expect(screen.queryByText(/Va en tu/)).toBeNull()
    await elegir()
    expect(screen.getByText('Café gratis en tu pedido')).toBeTruthy()
    expect(screen.queryByText('Gratis')).toBeNull()
  })

  it('un lineIndex que no es un renglón del carrito no inventa producto', async () => {
    await conSesion([latte, shake], cotizador(7))
    expect(screen.queryByText(/Va en tu/)).toBeNull()
    await elegir()
    expect(screen.getByText('Café gratis en tu pedido')).toBeTruthy()
    expect(screen.queryByText('Gratis')).toBeNull()
  })

  it('con un paquete de por medio, «Gratis» cae en el renglón del premio por su lineIndex (lineIdDelIndice) y no en el paquete', async () => {
    const paquete: CartLine = { kind: 'pack', lineId: 'pk', creditPackId: 'cp1', name: '10 clases', unitPrice: 1500, quantity: 1 }
    await conSesion([paquete, latte], () => quoteOf(1500, {
      lines: [{ ...qline('p-latte', 65), lineIndex: 1 }],
      packs: [{ lineIndex: 0, creditPackId: 'cp1', name: '10 clases', unitPrice: 1500, lineTotal: 1500 }],
      subtotal: 1565, oferta: ofertaCon(1),
      aplicados: [{ tipo: 'PREMIO', nombre: 'Café gratis', monto: 65, lineIndex: 1 }],
    }))
    expect(within(rowOf('Latte')).getByText('Gratis')).toBeTruthy()
    expect(within(rowOf('10 clases')).queryByText('Gratis')).toBeNull()
    expect(within(rowOf('10 clases')).getByText('$1,500')).toBeTruthy()
  })

  // hz:8095744c:D14: un premio de varias partes no nombra UN renglón (`lineIndex`): el SERVIDOR dice cuáles regala y cuánto de cada uno.
  describe('premio de varias partes (`renglones`)', () => {
    const agua: CartLine = { lineId: 'g', productId: 'p-agua', name: 'Agua', unitPrice: 25, quantity: 1, note: null, modifiers: [] }
    const combo = (renglones: { lineIndex: number; monto: number }[], latteTotal = 65) => (opts: any) => {
      const base = { lines: [qline('p-agua', 25), qline('p-latte', latteTotal), qline('p-shake', 69)], subtotal: 94 + latteTotal, oferta: { premio: { id: 'pr1', etiqueta: 'Latte + shake' }, puntos: null, cupon: false } }
      const monto = renglones.reduce((t, r) => t + r.monto, 0)
      return opts.beneficios?.premioId
        ? quoteOf(base.subtotal - monto, { ...base, aplicados: [{ tipo: 'PREMIO', nombre: 'Latte + shake', monto, renglones }] })
        : quoteOf(base.subtotal, base)
    }

    it('la pregunta no nombra un producto; elegido, «… en tu pedido» y cada pieza regalada dice «Gratis», la otra no', async () => {
      await conSesion([agua, latte, shake], combo([{ lineIndex: 1, monto: 65 }, { lineIndex: 2, monto: 69 }]))
      expect(screen.getByText('¡Tienes latte + shake! ¿Lo usas?')).toBeTruthy()
      expect(screen.queryByText(/Va en tu/)).toBeNull()
      await elegir()
      expect(screen.getByText('Latte + shake en tu pedido')).toBeTruthy()
      expect(within(rowOf('Latte')).getByText('Gratis')).toBeTruthy()
      expect(within(rowOf('Shake de proteína')).getByText('Gratis')).toBeTruthy()
      expect(within(rowOf('Agua')).queryByText('Gratis')).toBeNull()
      expect(continueBtn().textContent).toBe('Continuar $25')
    })

    it('una pieza que el premio cubre a medias (dos Lattes) no dice «Gratis»; la otra sí', async () => {
      await conSesion([agua, { ...latte, quantity: 2 }, shake], combo([{ lineIndex: 1, monto: 65 }, { lineIndex: 2, monto: 69 }], 130))
      await elegir()
      expect(within(rowOf('Latte')).queryByText('Gratis')).toBeNull()
      expect(within(rowOf('Shake de proteína')).getByText('Gratis')).toBeTruthy()
    })
  })

  it('en inglés', async () => {
    await conSesion([latte, shake], cotizador(0), 'en')
    expect(screen.getByText('It goes on your Latte.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Yes' })) })
    await flush()
    expect(screen.getByText('Café gratis on your Latte')).toBeTruthy()
    expect(within(rowOf('Latte')).getByText('Free')).toBeTruthy()
  })
})

describe('paquetes en el carrito', () => {
  const PHONE = '+525512345678'
  const paquete: CartLine = { kind: 'pack', lineId: 'pk', creditPackId: 'cp1', name: '10 clases', unitPrice: 1500, quantity: 1 }
  const packsQ = [{ lineIndex: 0, creditPackId: 'cp1', name: '10 clases', unitPrice: 1500, lineTotal: 1500 }]
  const conPaquete = (over: Partial<Quote> = {}) => quoteOf(1500, { lines: [], packs: packsQ, ...over })
  const nadie = { requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } }
  const issue = (code: string, message: string) => ({ code, lineIndex: 0, creditPackId: 'cp1', message }) as any
  const sesion = {
    token: 'tok-A', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: PHONE },
    contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn: 1 }],
  }

  it('con un paquete dice «Este pedido trae un paquete: se paga en la caja» y no ofrece pagar en línea ni «Al llegar»', async () => {
    await show([paquete], conPaquete(), infoOf(nadie))
    expect(screen.getByText('Este pedido trae un paquete: se paga en la caja.')).toBeTruthy()
    expect(screen.queryByText(/tarjeta/i)).toBeNull()
    expect(screen.queryByText(/al llegar/i)).toBeNull()
    expect(continueBtn().disabled).toBe(false)
  })

  it('sin paquete, el aviso no sale (el carrito de siempre no cambia)', async () => {
    await show([flautas], quoteOf(170), infoOf(nadie))
    expect(screen.queryByText(/trae un paquete/)).toBeNull()
  })

  it('el renglón del paquete no tiene cantidad, tiene «Quitar» y muestra el importe de quote.packs por lineIndex', async () => {
    const s = await show([flautas, paquete], conPaquete({
      lines: [{ ...qline('p1', 170), lineIndex: 0 }], packs: [{ ...packsQ[0], lineIndex: 1 }], total: 1670, subtotal: 1670,
    }))
    const fila = rowOf('10 clases')
    expect(within(fila).queryByRole('group')).toBeNull()
    expect(within(fila).queryByRole('button', { name: /Más|Menos/ })).toBeNull()
    expect(within(fila).getByText('$1,500')).toBeTruthy()
    expect(within(rowOf('Flautas')).getByText('$170')).toBeTruthy()
    await act(async () => { fireEvent.click(within(fila).getByRole('button', { name: /^Quitar/ })) })
    expect(s.cart.value.map(l => l.lineId)).toEqual(['a'])
  })

  it.each([
    ['es', { sessions: 10, unlimited: false, validityDays: 30 }, '10 sesiones · vigencia de 30 días'],
    ['es', { sessions: 1, unlimited: false, validityDays: 1 }, '1 sesión · vigencia de 1 día'],
    ['es', { sessions: 5, unlimited: false, validityDays: null }, '5 sesiones · sin expiración'],
    ['es', { sessions: null, unlimited: true, validityDays: 30 }, 'Sesiones ilimitadas · vigencia de 30 días'],
    ['es', { sessions: 5, unlimited: true, validityDays: 30 }, '5 sesiones y otras ilimitadas · vigencia de 30 días'],
    ['en', { sessions: 10, unlimited: false, validityDays: 30 }, '10 sessions · valid for 30 days'],
    ['en', { sessions: 1, unlimited: false, validityDays: 1 }, '1 session · valid for 1 day'],
    ['en', { sessions: null, unlimited: true, validityDays: null }, 'Unlimited sessions · no expiration'],
    ['en', { sessions: 1, unlimited: true, validityDays: 7 }, '1 session plus other unlimited ones · valid for 7 days'],
    // hz:cf6cbc51:D5: `goodFor` sólo viene en un paquete que sirve para varias clases.
    ['es', { sessions: 8, unlimited: false, validityDays: 30, goodFor: ['Hatha', 'Yin'] as string[] }, '8 sesiones · sirve para Hatha y Yin · vigencia de 30 días'],
    ['es', { sessions: null, unlimited: true, validityDays: 30, goodFor: ['Hatha', 'Iyengar'] as string[] }, 'Sesiones ilimitadas · sirve para Hatha e Iyengar · vigencia de 30 días'],
    ['en', { sessions: 8, unlimited: false, validityDays: 30, goodFor: ['Hatha', 'Vinyasa', 'Yin'] as string[] }, '8 sessions · good for Hatha, Vinyasa, and Yin · valid for 30 days'],
  ] as const)('B2 (%s): bajo el nombre del paquete dice lo que trae, según la cotización: %o', async (locale, packContents, texto) => {
    const s = makeStore(infoOf(nadie), menuOf(), locale)
    s.cart.value = [flautas, { ...paquete, name: 'Plan mensual' }]
    vi.mocked(quote).mockResolvedValue(conPaquete({ lines: [{ ...qline('p1', 170), lineIndex: 0 }], packs: [{ ...packsQ[0], lineIndex: 1, packVersion: 'v1', packContents }] }))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    expect(within(rowOf('Plan mensual')).getByText(texto)).toBeTruthy()
    expect(within(rowOf('Flautas')).queryByText(texto)).toBeNull()
  })

  it.each([
    // La forma real del SERVIDOR (`contenidoDelPaquete`): `startsOnFirstClass: true` sólo cuando está prendido; si no, no viene.
    // hz:05efe1a4:D2: con él vienen los tipos de lo que trae el paquete.
    ['es', { sessions: 10, unlimited: false, validityDays: 30, startsOnFirstClass: true, productTypes: ['CLASS'] as string[] }, '10 sesiones · 30 días desde tu primera clase'],
    ['es', { sessions: 1, unlimited: false, validityDays: 1, startsOnFirstClass: true, productTypes: ['CLASS'] as string[] }, '1 sesión · 1 día desde tu primera clase'],
    ['es', { sessions: null, unlimited: true, validityDays: 30, startsOnFirstClass: true, productTypes: ['CLASS'] as string[] }, 'Sesiones ilimitadas · 30 días desde tu primera clase'],
    ['en', { sessions: 10, unlimited: false, validityDays: 30, startsOnFirstClass: true, productTypes: ['CLASS'] as string[] }, '10 sessions · 30 days from your first class'],
    ['en', { sessions: 1, unlimited: false, validityDays: 1, startsOnFirstClass: true, productTypes: ['CLASS'] as string[] }, '1 session · 1 day from your first class'],
    ['es', { sessions: 10, unlimited: false, validityDays: 30, startsOnFirstClass: true, productTypes: ['APPOINTMENTS_SERVICE'] as string[] }, '10 sesiones · 30 días desde tu primera cita'],
    ['en', { sessions: 1, unlimited: false, validityDays: 1, startsOnFirstClass: true, productTypes: ['APPOINTMENTS_SERVICE'] as string[] }, '1 session · 1 day from your first appointment'],
    ['es', { sessions: 10, unlimited: false, validityDays: 30, startsOnFirstClass: true, productTypes: ['CLASS', 'APPOINTMENTS_SERVICE'] as string[] }, '10 sesiones · 30 días desde tu primera clase o cita'],
    ['es', { sessions: 10, unlimited: false, validityDays: 30 }, '10 sesiones · vigencia de 30 días'],
  ] as const)('hz:79185340:D6 (%s): con el interruptor la tienda dice «N días desde tu primera clase»; sin él, como hoy: %o', async (locale, packContents, texto) => {
    const s = makeStore(infoOf(nadie), menuOf(), locale)
    s.cart.value = [flautas, { ...paquete, name: 'Plan mensual' }]
    vi.mocked(quote).mockResolvedValue(conPaquete({ lines: [{ ...qline('p1', 170), lineIndex: 0 }], packs: [{ ...packsQ[0], lineIndex: 1, packVersion: 'v1', packContents }] }))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    expect(within(rowOf('Plan mensual')).getByText(texto)).toBeTruthy()
  })

  it('B2: sin `packContents` (un SERVIDOR viejo) el renglón sale como antes, y cotizar no manda la versión', async () => {
    await show([paquete], conPaquete(), infoOf(nadie))
    expect(rowOf('10 clases').querySelector('.avq-o-line__sub')).toBeNull()
    expect(vi.mocked(quote).mock.lastCall![1]).toEqual([{ creditPackId: 'cp1', quantity: 1 }])
  })

  it('PACK_UNAVAILABLE en el renglón: aviso «Este paquete ya no está a la venta.» con «Quitar», y no deja pedir', async () => {
    const s = await show([paquete], conPaquete({ ok: false, packs: [], issues: [issue('PACK_UNAVAILABLE', 'Este paquete ya no está a la venta.')] }))
    expect(within(rowOf('10 clases')).getByText('Este paquete ya no está a la venta.')).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
    await act(async () => { fireEvent.click(within(rowOf('10 clases')).getByRole('button', { name: /^Quitar/ })) })
    expect(s.cart.value).toEqual([])
  })

  it('T27a: con la tienda sólo en «Al llegar», dice que el paquete no se guarda para después, ofrece «Quitar paquete» y «Continuar» está apagado', async () => {
    const alLlegar = infoOf({ status: 'CLOSED', requiresAcceptance: false, alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() } })
    const s = await show([flautas, paquete], conPaquete({
      lines: [{ ...qline('p1', 170), lineIndex: 0 }], packs: [{ ...packsQ[0], lineIndex: 1 }], total: 1670, subtotal: 1670,
    }), alLlegar)
    expect(screen.getByText('Un pedido con paquete no se guarda para después: pídelo ahora y paga en la caja.')).toBeTruthy()
    expect(screen.queryByText('Este pedido trae un paquete: se paga en la caja.')).toBeNull()
    expect(continueBtn().disabled).toBe(true)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Quitar paquete' })) })
    expect(s.cart.value.map(l => l.lineId)).toEqual(['a'])
  })

  it('T27a: un 401 al cotizar con un paquete vuelve a cotizar sin sesión y deja UN solo «Entrar» (el aviso de la sesión), no dos', async () => {
    const s = makeStore(infoOf(nadie), menuOf())
    guardarSesion(s.slug, { ...sesion, guardadaEn: Date.now() })
    fijarPagina(s.slug, 'pedidos', loadSession(s.slug))
    s.cart.value = [paquete]
    vi.mocked(quote).mockImplementation(async (_slug, _items, opts) => {
      if (opts?.token) throw new ApiError('Sesión vencida', 401, 'CUSTOMER_TOKEN_INVALID')
      return conPaquete({ ok: false, packs: [], issues: [issue('PACK_NEEDS_SESSION', 'Para comprar un paquete, entra a tu cuenta.')] })
    })
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    await flush() // perder la sesión vuelve a cotizar (otra espera de 300 ms)
    expect(vi.mocked(quote).mock.lastCall![2]?.token).toBeFalsy()
    expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
    expect(within(rowOf('10 clases')).getByText('Para comprar un paquete, entra a tu cuenta.')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /^Entrar/ })).toHaveLength(1)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Entrar otra vez' })) })
    expect(s.screen.value).toBe('entrar')
  })

  it('en inglés, el aviso del renglón sale en inglés', async () => {
    const s = makeStore(infoOf(), menuOf(), 'en')
    s.cart.value = [paquete]
    vi.mocked(quote).mockResolvedValue(conPaquete({ ok: false, packs: [], issues: [issue('PACK_UNAVAILABLE', 'Este paquete ya no está a la venta.')] }))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    expect(within(rowOf('10 clases')).getByText('This pack is no longer for sale.')).toBeTruthy()
  })

  it('carrito guardado con paquete y la sesión ya vencida: PACK_NEEDS_SESSION en el renglón con «Entrar», que vuelve al mismo carrito ya cotizado con sesión', async () => {
    vi.mocked(quote).mockImplementation(async (_slug, _items, opts) =>
      opts?.token ? conPaquete() : conPaquete({ ok: false, packs: [], issues: [issue('PACK_NEEDS_SESSION', 'Para comprar un paquete, entra a tu cuenta.')] }))
    const s = makeStore(infoOf(nadie), menuOf())
    s.cart.value = [paquete]
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    expect(within(rowOf('10 clases')).getByText('Para comprar un paquete, entra a tu cuenta.')).toBeTruthy()
    expect(continueBtn().disabled).toBe(true)
    await act(async () => { fireEvent.click(within(rowOf('10 clases')).getByRole('button', { name: 'Entrar' })) })
    expect(s.screen.value).toBe('entrar')
    // Entra: la tienda adopta la sesión y vuelve al carrito (que se vuelve a montar y a cotizar).
    guardarSesion(s.slug, { ...sesion, guardadaEn: Date.now() }) // `EntrarConCuenta` la guarda antes de avisar a la tienda
    await act(async () => { entroEnLaTienda(s, sesion as any) })
    expect(s.screen.value).toBe('cart')
    expect(s.cart.value).toEqual([paquete])
    cleanup()
    render(withStore(s, <CartScreen />))
    await flush()
    expect(vi.mocked(quote).mock.calls[vi.mocked(quote).mock.calls.length - 1][2]).toMatchObject({ token: 'tok-A' })
    expect(screen.queryByText('Para comprar un paquete, entra a tu cuenta.')).toBeNull()
    expect(within(rowOf('10 clases')).getByText('$1,500')).toBeTruthy()
    expect(continueBtn().disabled).toBe(false)
  })
})

describe('hz:a5bfc2b4:D1: el carrito con su paquete', () => {
  const PHONE = '+525512345678'
  const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
  const de = (sub: string) => ({
    token: jwt(sub), customer: { id: sub, firstName: 'Ana', lastName: null, email: null, phone: PHONE },
    contactos: [{ tipo: 'PHONE' as const, valor: PHONE, metodo: 'WHATSAPP' as const, probadoEn: 1 }], guardadaEn: Date.now(),
  })
  const shake: ProductLine = { lineId: 's', productId: 'p-shake', name: 'Shake', unitPrice: 95, quantity: 1, note: null,
    modifiers: [{ modifierId: 'm1', name: 'Proteína', price: 20, quantity: 1 }] }
  /** El SERVIDOR de mentira: con sesión, cubre con `creditos` el shake ($95 + $20 de extra) que no venga «aparte»; sin ella, precio completo. */
  const servidor = (creditos: number) => async (_slug: string, items: QuoteItem[], opts: any = {}): Promise<Quote> => {
    const lines: QuoteLine[] = items.map((x, lineIndex) => {
      const base = { ...qline(x.productId!, 0), quantity: x.quantity, lineIndex }
      if (x.productId !== 'p-shake') return { ...base, lineTotal: 25 * x.quantity }
      const cubre = opts.token ? Math.min(creditos, x.quantity) : 0
      const unidades = x.aparte ? 0 : cubre
      return {
        ...base, lineTotal: 115 * x.quantity - 95 * unidades,
        ...(unidades ? { conPaquete: { unidades, quedan: creditos - unidades } } : {}),
        ...(x.aparte && cubre ? { podrias: cubre } : {}),
      }
    })
    const total = lines.reduce((s, l) => s + l.lineTotal, 0)
    return quoteOf(total, { lines, subtotal: total })
  }
  async function abrir(cart: CartLine[], creditos: number, { locale = 'es' as 'es' | 'en', sesion = true, info = infoOf() } = {}) {
    const s = makeStore(info, menuOf(), locale)
    if (sesion) {
      guardarSesion(s.slug, de('c1'))
      fijarPagina(s.slug, 'pedidos', loadSession(s.slug))
    }
    s.cart.value = cart
    vi.mocked(quote).mockImplementation(servidor(creditos) as any)
    s.go('cart')
    render(withStore(s, <CartScreen />))
    await flush()
    return s
  }
  const boton = (name: string) => screen.queryByRole('button', { name }) as HTMLButtonElement | null
  const precio = (name: string) => rowOf(name).querySelector('.avq-o-line__price')?.textContent
  const ultimos = () => vi.mocked(quote).mock.lastCall![1]

  it('cubierto entero: «Con tu paquete · te quedarán 9», el importe de la cotización y «Pagarlo aparte»; los demás renglones, como siempre', async () => {
    await abrir([shake, refresco], 10)
    const fila = rowOf('Shake')
    expect(within(fila).getByText('Con tu paquete · te quedarán 9')).toBeTruthy()
    expect(precio('Shake')).toBe('$20')
    const b = boton('Pagarlo aparte: Shake')!
    expect(b.textContent).toBe('Pagarlo aparte')
    expect(b.type).toBe('button')
    expect(fila.contains(b)).toBe(true)
    expect(precio('Refresco')).toBe('$25')
    expect(within(rowOf('Refresco')).queryByText(/paquete|aparte/)).toBeNull()
    expect(continueBtn().textContent).toBe('Continuar $45')
  })

  it('sin extras el renglón queda en $0', async () => {
    await abrir([{ ...shake, modifiers: [] }], 10)
    vi.mocked(quote).mockResolvedValue(quoteOf(0, { lines: [{ ...qline('p-shake', 0), lineIndex: 0, conPaquete: { unidades: 1, quedan: 9 } }] }))
    fireEvent.click(boton('Más Shake')!)
    await flush()
    expect(precio('Shake')).toBe('$0')
    expect(continueBtn().textContent).toBe('Continuar $0')
    expect(continueBtn().disabled).toBe(false)
  })

  it('sin nadie en caja y todo en $0: el aviso de arriba no habla de pagar, ni brinca al volver a cotizar; con algo que pagar, el de siempre', async () => {
    const info = infoOf({ status: 'OFFLINE', reason: 'NO_DEVICE', alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() } })
    const DE_HOY = /^Puedes pedir ahora y pagar al llegar\. Tu pedido se prepara cuando llegues a caja\. Vale hasta /
    const EN_CERO = /^Puedes pedir ahora\. Tu pedido se prepara cuando llegues a caja\. Vale hasta /
    const solo = (dice: RegExp, no: RegExp) => { expect(screen.getByText(dice)).toBeTruthy(); expect(screen.queryByText(no)).toBeNull() }
    const s = makeStore(info, menuOf())
    s.cart.value = [{ ...shake, modifiers: [] }]
    vi.mocked(quote).mockResolvedValue(quoteOf(0))
    s.go('cart')
    render(withStore(s, <CartScreen />))
    solo(DE_HOY, EN_CERO) // todavía sin cotización
    await flush()
    solo(EN_CERO, DE_HOY)
    fireEvent.click(boton('Más Shake')!)
    expect(s.quote.value).toBeNull()
    solo(EN_CERO, DE_HOY)
    vi.mocked(quote).mockResolvedValue(quoteOf(95))
    await flush()
    solo(DE_HOY, EN_CERO)
    cleanup()
    await abrir([shake], 10, { info }) // sólo los extras
    solo(DE_HOY, EN_CERO)
    cleanup()
    await show([{ kind: 'pack', lineId: 'pk', creditPackId: 'cp1', name: '10 clases', unitPrice: 0, quantity: 1 }], quoteOf(0), info)
    solo(DE_HOY, EN_CERO) // no hay nada que recoger
  })

  it('cubierto a medias: «1 con tu paquete · te quedarán 0»; y con uno, «te quedará 1»', async () => {
    await abrir([{ ...shake, quantity: 2 }], 1)
    expect(within(rowOf('Shake')).getByText('1 con tu paquete · te quedarán 0')).toBeTruthy()
    expect(precio('Shake')).toBe('$135')
    cleanup()
    await abrir([shake], 2)
    expect(within(rowOf('Shake')).getByText('Con tu paquete · te quedará 1')).toBeTruthy()
    cleanup()
    // Los dos singulares: una unidad cubierta de tres, y le queda uno.
    await abrir([{ ...shake, quantity: 3 }], 1)
    vi.mocked(quote).mockResolvedValue(quoteOf(250, { lines: [{ ...qline('p-shake', 250), quantity: 4, lineIndex: 0, conPaquete: { unidades: 2, quedan: 1 } }] }))
    fireEvent.click(boton('Más Shake')!)
    await flush()
    expect(within(rowOf('Shake')).getByText('2 con tu paquete · te quedará 1')).toBeTruthy()
  })

  it('«Pagarlo aparte» vuelve a cotizar con `aparte` y sale «Usar mi paquete» (sin nota); tocarlo lo regresa', async () => {
    const s = await abrir([shake], 10)
    fireEvent.click(boton('Pagarlo aparte: Shake')!)
    await flush()
    expect(ultimos()).toMatchObject([{ productId: 'p-shake', aparte: true }])
    expect(precio('Shake')).toBe('$115')
    expect(within(rowOf('Shake')).queryByText(/te quedar/)).toBeNull()
    expect(boton('Pagarlo aparte: Shake')).toBeNull()
    expect(boton('Usar mi paquete: Shake')!.textContent).toBe('Usar mi paquete')
    fireEvent.click(boton('Usar mi paquete: Shake')!)
    await flush()
    expect(ultimos()[0]).not.toHaveProperty('aparte')
    expect((s.cart.value[0] as ProductLine).aparte).toBeUndefined()
    expect(within(rowOf('Shake')).getByText('Con tu paquete · te quedarán 9')).toBeTruthy()
  })

  it('mientras se vuelve a cotizar el renglón no brinca: misma nota, mismo importe y el MISMO botón, con su foco y sin hacer caso a otro toque', async () => {
    const s = await abrir([shake, refresco], 10)
    const b = boton('Pagarlo aparte: Shake')!
    b.focus()
    fireEvent.click(b)
    expect(s.quote.value).toBeNull()
    expect(within(rowOf('Shake')).getByText('Con tu paquete · te quedarán 9')).toBeTruthy()
    expect(precio('Shake')).toBe('$20')
    expect(precio('Refresco')).toBeUndefined() // sin paquete, como siempre: espera su importe
    expect(b.isConnected).toBe(true)
    expect(b.getAttribute('aria-disabled')).toBe('true')
    expect(b.disabled).toBe(false)
    const antes = s.cart.value
    fireEvent.click(b) // un toque de más no lo regresa
    expect(s.cart.value).toBe(antes)
    await flush()
    // Es el mismo botón con el otro nombre: el foco del teclado no se pierde.
    expect(boton('Usar mi paquete: Shake')).toBe(b)
    expect(document.activeElement).toBe(b)
    expect(b.getAttribute('aria-disabled')).toBeNull()
  })

  it('si al cotizar otra vez el botón con el foco ya no está, el foco pasa a su renglón y se anuncia; sin el foco ahí, nada se mueve', async () => {
    const YA_NO = 'Tu paquete ya no cubre este producto.'
    const s = await abrir([refresco, shake], 1)
    vi.mocked(quote).mockImplementation(servidor(0) as any) // en otro lado gastó el último
    const b = boton('Pagarlo aparte: Shake')!
    b.focus()
    fireEvent.click(b)
    await flush()
    expect(b.isConnected).toBe(false)
    expect(document.activeElement).toBe(rowOf('Shake'))
    expect(within(rowOf('Shake')).getByText(YA_NO).getAttribute('role')).toBe('status')
    fireEvent.input(screen.getByLabelText('Nota para el negocio'), { target: { value: 'x' } }) // otro repintado no lo repite ni lo quita
    expect(screen.getAllByText(YA_NO)).toHaveLength(1)
    act(() => { s.cart.value = setQuantity(s.cart.value, 's', 2) }) // cambia el pedido: ya no viene al caso
    await flush()
    expect(screen.queryByText(YA_NO)).toBeNull()
    cleanup()
    await abrir([refresco, shake], 1)
    vi.mocked(quote).mockImplementation(servidor(0) as any)
    const nota = screen.getByLabelText('Nota para el negocio')
    fireEvent.click(boton('Pagarlo aparte: Shake')!)
    nota.focus()
    await flush()
    expect(boton('Pagarlo aparte: Shake')).toBeNull()
    expect(document.activeElement).toBe(nota)
    expect(screen.queryByText(YA_NO)).toBeNull()
  })

  it('si el botón se va porque se cerró su sesión, el foco pasa al renglón pero no se le echa la culpa a su paquete', async () => {
    const s = await abrir([shake], 1)
    boton('Pagarlo aparte: Shake')!.focus()
    await act(async () => { soltarLaPagina(s.slug, 'pedidos', jwt('c1'), () => loadSession(s.slug)) })
    await flush()
    expect(document.activeElement).toBe(rowOf('Shake'))
    expect(screen.queryByText(/ya no cubre/)).toBeNull()
  })

  it('al quitar el renglón de arriba, el de abajo conserva lo SUYO (por renglón, no por lugar)', async () => {
    await abrir([refresco, shake], 10)
    fireEvent.click(trashOf('Refresco'))
    expect(precio('Shake')).toBe('$20')
    expect(within(rowOf('Shake')).getByText('Con tu paquete · te quedarán 9')).toBeTruthy()
  })

  it('si cotizar falla no promete nada (ni nota ni importe), y el botón sigue ahí para volver a intentarlo', async () => {
    const s = await abrir([shake], 10)
    vi.mocked(quote).mockRejectedValueOnce(new ApiError('', 0, undefined, undefined, true))
    const b = boton('Pagarlo aparte: Shake')!
    b.focus()
    fireEvent.click(b)
    await flush()
    expect(screen.getByText(/Sin conexión/)).toBeTruthy()
    expect(precio('Shake')).toBeUndefined()
    expect(within(rowOf('Shake')).queryByText(/te quedar/)).toBeNull()
    expect(document.activeElement).toBe(b)
    fireEvent.click(b) // lo que ella pidió, otra vez
    await flush()
    expect((s.cart.value[0] as ProductLine).aparte).toBe(true)
    expect(precio('Shake')).toBe('$115')
  })

  it('la sesión que se cierra quita la línea y el botón, y enseña el precio completo', async () => {
    const s = await abrir([shake], 10)
    await act(async () => { soltarLaPagina(s.slug, 'pedidos', jwt('c1'), () => loadSession(s.slug)) })
    expect(within(rowOf('Shake')).queryByText(/paquete|aparte/i)).toBeNull() // ni mientras cotiza
    expect(precio('Shake')).toBeUndefined()
    await flush()
    expect(within(rowOf('Shake')).queryByText(/paquete|aparte/i)).toBeNull()
    expect(precio('Shake')).toBe('$115')
    expect(screen.getByText('Tu sesión se cerró')).toBeTruthy()
  })

  it('al volver a entrar al carrito no se pinta lo de la visita anterior: espera su cotización', async () => {
    const s = await abrir([shake], 10)
    cleanup()
    render(withStore(s, <CartScreen />))
    expect(within(rowOf('Shake')).queryByText(/te quedar/)).toBeNull()
    expect(precio('Shake')).toBeUndefined()
    await flush()
    expect(within(rowOf('Shake')).getByText('Con tu paquete · te quedarán 9')).toBeTruthy()
  })

  it('el premio que cae en ese renglón convive: la nota del paquete en su línea y «Gratis» en la del importe; un renglón en $0 no dice «Gratis»', async () => {
    const con = (unidades: number, quantity: number, lineTotal: number, monto: number) => quoteOf(lineTotal - monto, {
      lines: [{ ...qline('p-shake', lineTotal), quantity, lineIndex: 0, conPaquete: { unidades, quedan: 0 } }],
      subtotal: lineTotal, aplicados: [{ tipo: 'PREMIO', nombre: 'Shake gratis', monto, lineIndex: 0 }],
    })
    await abrir([{ ...shake, modifiers: [], quantity: 2 }], 1)
    vi.mocked(quote).mockResolvedValue(con(1, 3, 95, 95))
    fireEvent.click(boton('Más Shake')!)
    await flush()
    const nota = within(rowOf('Shake')).getByText('1 con tu paquete · te quedarán 0')
    expect(precio('Shake')).toBe('$95 Gratis')
    expect(nota.contains(within(rowOf('Shake')).getByText('Gratis'))).toBe(false)
    vi.mocked(quote).mockResolvedValue(con(4, 4, 0, 0))
    fireEvent.click(boton('Más Shake')!)
    expect(precio('Shake')).toBe('$95 Gratis') // tampoco brinca
    await flush()
    expect(precio('Shake')).toBe('$0')
  })

  it('en inglés sale traducido', async () => {
    await abrir([shake], 10, { locale: 'en' })
    expect(within(rowOf('Shake')).getByText('With your pack · 9 left')).toBeTruthy()
    expect(boton('Pay for it separately: Shake')!.textContent).toBe('Pay for it separately')
    fireEvent.click(boton('Pay for it separately: Shake')!)
    await flush()
    expect(boton('Use my pack: Shake')!.textContent).toBe('Use my pack')
    cleanup()
    await abrir([{ ...shake, quantity: 2 }], 1, { locale: 'en' })
    expect(within(rowOf('Shake')).getByText('1 with your pack · 0 left')).toBeTruthy()
  })

  it('sin sesión, o con un SERVIDOR que no lo manda, el renglón sale como siempre', async () => {
    await abrir([shake], 10, { sesion: false })
    expect(precio('Shake')).toBe('$115')
    expect(within(rowOf('Shake')).queryByText(/paquete|aparte/i)).toBeNull()
  })

  it('el botón mide lo de los demás (44 px) y su texto baja de renglón en un teléfono angosto', () => {
    expect(STORE_CSS).toMatch(/\.avq-o-btn--quiet\{min-height:44px/)
    expect(STORE_CSS).toMatch(/\.avq-o-line__info>\.avq-o-btn\{[^}]*text-align:left/)
    expect(STORE_CSS).not.toMatch(/\.avq-o-line__info>\.avq-o-btn\{[^}]*nowrap/)
  })
})
