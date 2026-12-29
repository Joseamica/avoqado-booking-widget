import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, resolveOrder: vi.fn(async () => ({ estado: 'CERRADO' })), createOrder: vi.fn(), requestOrderingOtp: vi.fn(), verifyOrderingOtp: vi.fn(), getInfo: vi.fn(), getMenu: vi.fn(), quote: vi.fn() }
})
import { ApiError, createOrder, quote, requestOrderingOtp, resolveOrder, verifyOrderingOtp } from '../api'
import { abrirIntento, autorizarIntento, beginAttempt, pendingAttempt } from '../attempt'
import { setAparte } from '../cart'
import { checkoutOf } from '../checkout'
import { loadSession } from '../session'
import { borrarSesion, fijarPagina, guardarSesion, leerSesion, paginaDe, registrarSalida, soltarLaPagina } from '../../lib/sesionDeCliente'
import { OtpScreen } from './OtpScreen'
import { infoOf, makeStore, menuOf, withStore } from './testKit'
import type { CreateOrderBody, Quote } from '../types'

beforeEach(() => {
  sessionStorage.clear()
  localStorage.clear()
  vi.useFakeTimers()
  // Un «una vez» que sobre de una prueba (p. ej. si falla antes de usarlo) no pasa a la siguiente: `clearMocks` no vacía esa cola.
  vi.mocked(requestOrderingOtp).mockReset()
  vi.mocked(requestOrderingOtp).mockResolvedValue(undefined)
  // hz:a5bfc2b4:D1: con el código verificado se vuelve a cotizar. Aquí, sin nada que cubrir.
  vi.mocked(quote).mockReset()
  vi.mocked(quote).mockResolvedValue({ ok: true, lines: [], subtotal: 170, total: 170, minOrderAmount: 0, issues: [] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })

const body: CreateOrderBody = {
  items: [{ productId: 'p1', quantity: 2, modifiers: [] }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '170.00',
  customer: { name: 'Ana', phone: '+525544422262' },
}
function show() {
  const s = makeStore(infoOf(), menuOf())
  s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [] }] // lo que dice `body`
  checkoutOf(s).lastBody.value = body
  s.go('otp')
  render(withStore(s, <OtpScreen />))
  return s
}
/** W2: la sesión única que responde el código (S7). */
const sesion = {
  token: 'tok-otp', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: '+525544422262' },
  contactos: [{ tipo: 'PHONE', valor: '+525544422262', metodo: 'WHATSAPP', probadoEn: 1 }], otraFicha: null,
}
const resend = () => screen.getByRole('button', { name: /Reenviar código/ }) as HTMLButtonElement

describe('código de WhatsApp', () => {
  it('al entrar pide el código para el teléfono del pedido; «Reenviar» se habilita a los 30 s', async () => {
    const s = show()
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1)
    expect(requestOrderingOtp).toHaveBeenCalledWith(s.slug, '+525544422262')
    expect(resend().disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(resend().disabled).toBe(false)
    fireEvent.click(resend())
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    expect(resend().disabled).toBe(true)
  })

  it('W9: salir («Cambiar número») y volver antes de 30 s no manda otro código; la cuenta sigue con lo que falta', async () => {
    const s = show()
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar número' }))
    expect(s.screen.value).toBe('details')
    cleanup()
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1)
    expect(resend().textContent).toBe('Reenviar código en 20 s')
    expect(resend().disabled).toBe(true)
    // Pasados los 30 s, volver a entrar sí lo pide (y otra tienda lleva su propia cuenta).
    cleanup()
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    cleanup()
    show()
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(3)
  })

  it('M1: tras verificar bien, si un 401 regresa a esta pantalla antes de 30 s, sí se pide un código nuevo', async () => {
    const s = show()
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    vi.mocked(createOrder).mockRejectedValue(new ApiError('Token inválido', 401, 'CUSTOMER_TOKEN_INVALID'))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1)
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    cleanup()
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
  })

  it('M1: si el envío del código falla por red, salir y volver lo pide otra vez (sin una cuenta regresiva muda)', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
    const s = show()
    await flush()
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    cleanup()
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeNull()
  })

  it('codex-r8 H3: un código que se verifica después de «Cerrar sesión» no guarda, no revive la sesión ni manda el pedido', async () => {
    const s = makeStore(infoOf(), menuOf())
    guardarSesion(s.slug, { ...sesion, token: 'tok-A', guardadaEn: Date.now() } as any)
    fijarPagina(s.slug, 'pedidos', loadSession(s.slug)) // la tienda abierta con A
    fijarPagina(s.slug, 'reservas', loadSession(s.slug)) // y el portal de al lado, abierto con la misma A
    checkoutOf(s).lastBody.value = body
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    await flush()
    let llega!: (v: unknown) => void
    vi.mocked(verifyOrderingOtp).mockImplementationOnce(() => new Promise(r => { llega = r }) as any)
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    await act(async () => { soltarLaPagina(s.slug, 'reservas', undefined, () => loadSession(s.slug)) }) // «Cerrar sesión» en el portal
    await act(async () => { llega(sesion) })
    await flush()
    expect(leerSesion(s.slug)).toBeNull()
    // A refinada: la tienda montada no cambia por el portal (se entera en su siguiente petición), pero la verificación tardía no la revive.
    expect(paginaDe(s.slug, 'pedidos')?.token).not.toBe('tok-otp')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('al completar el código verifica, guarda la sesión con ESE teléfono y manda el pedido', async () => {
    const s = show()
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    vi.mocked(createOrder).mockResolvedValue({
      orderId: 'o1', onlineOrderId: 'oo1', trackingToken: 'T'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '', replay: false,
    })
    await flush()
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(verifyOrderingOtp).toHaveBeenCalledWith(s.slug, '+525544422262', '123456')
    expect(loadSession(s.slug)).toMatchObject({ token: 'tok-otp', phone: '+525544422262' })
    expect(vi.mocked(createOrder).mock.calls[0][2].token).toBe('tok-otp')
    expect(s.screen.value).toBe('tracking')
  })

  it('un error del servidor se muestra con su message; un 429 en texto plano, con el texto por code', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(new ApiError('HTTP 429', 429, 'RATE_LIMIT_EXCEEDED'))
    show()
    await flush()
    expect(screen.getByText('Demasiados intentos. Espera un minuto.')).toBeTruthy()
    vi.mocked(verifyOrderingOtp).mockRejectedValue(new ApiError('Código incorrecto.', 400))
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '000000' } })
    await flush()
    expect(screen.getByText('Código incorrecto.')).toBeTruthy()
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('limpieza final (4): si la sesión cambia mientras va el pedido (salió en otro lado), deja esta pantalla con un aviso neutro y cierto', async () => {
    const s = show()
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    let responder!: (v: unknown) => void
    vi.mocked(createOrder).mockImplementationOnce(() => new Promise(r => { responder = r }) as any)
    await flush()
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(createOrder).toHaveBeenCalledTimes(1)
    await act(async () => { registrarSalida(s.slug); borrarSesion(s.slug) }) // «Cerrar sesión» en otra pestaña o en el portal de al lado
    await act(async () => {
      responder({
        orderId: 'o1', onlineOrderId: 'oo1', trackingToken: 'T'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
        total: '170.00', acceptDeadlineAt: '', replay: false,
      })
    })
    await flush()
    expect(s.screen.value).toBe('menu') // ni se queda en el código ni enseña el pedido (la respuesta ya no es de esta sesión)
    expect(s.notice.value).toBe('Tu sesión cambió mientras se mandaba tu pedido. Si llegó, lo ves en «Mi cuenta» al entrar.')
  })

  it('si tras verificar bien el pedido vuelve a pedir código, lo dice claro (no se queda callado en esta pantalla)', async () => {
    const s = show()
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    vi.mocked(createOrder).mockRejectedValue(new ApiError('Verifica tu teléfono', 401, 'PHONE_VERIFICATION_REQUIRED'))
    await flush()
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    // La pregunta del código vuelve a abrirse con el aviso.
    expect(s.screen.value).toBe('otp')
    expect(checkoutOf(s).feedback.value).toMatchObject({ kind: 'error', message: 'No pudimos usar tu verificación en este navegador. Revisa tu número o ábrelo fuera del modo privado.' })
    expect(screen.getByText('No pudimos usar tu verificación en este navegador. Revisa tu número o ábrelo fuera del modo privado.')).toBeTruthy()
  })

  it('Código: título «Escribe tu código» y OtpInput con look tienda (caja de 60px)', async () => {
    show()
    await flush()
    expect(screen.getByRole('heading', { name: 'Escribe tu código' })).toBeTruthy()
    expect(screen.getByText('Pedimos tu código por WhatsApp al 55 4442 2262. Si no te llega en un minuto, revisa el número o pide otro.')).toBeTruthy()
    expect(screen.getByText('Si no te llega, revisa que el número sea el de tu WhatsApp.')).toBeTruthy()
    const boxes = screen.getAllByRole('textbox') as HTMLInputElement[]
    expect(boxes).toHaveLength(6)
    // El aspecto «tienda» del campo compartido con reservas: cajas de 60 px, claras y con colores fijos.
    for (const b of boxes) expect([b.style.height, b.style.background, b.style.color]).toEqual(['60px', 'rgb(255, 255, 255)', 'rgb(0, 0, 0)'])
    // La ayuda va debajo del reenvío, como en la maqueta.
    expect(resend().compareDocumentPosition(screen.getByText('Si no te llega, revisa que el número sea el de tu WhatsApp.')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('al llegar, con el foco libre, el cursor ya está en la primera caja (con preventScroll) y lleva el borde de acento (el teclado no se promete: iOS no lo abre con un foco asíncrono)', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    try {
      show()
      await flush()
      const boxes = screen.getAllByRole('textbox') as HTMLInputElement[]
      expect(document.activeElement).toBe(boxes[0])
      expect(focus.mock.calls[focus.mock.contexts.lastIndexOf(boxes[0])][0]).toEqual({ preventScroll: true })
      // El borde de 2 px de acento (spec §5.5) es el de la caja activa; las demás conservan el borde de campo.
      expect(boxes[0].style.border).toBe('2px solid var(--avq-accent, #000)')
      expect(boxes.slice(1).map(b => b.style.border)).toEqual(Array(5).fill(boxes[1].style.border))
      expect(boxes[1].style.border).not.toBe(boxes[0].style.border)
      // Al escribir el primer dígito, el cursor y el borde pasan a la segunda.
      fireEvent.input(boxes[0], { target: { value: '4' } })
      expect(document.activeElement).toBe(boxes[1])
      expect(boxes[1].style.border).toBe('2px solid var(--avq-accent, #000)')
    } finally {
      focus.mockRestore()
    }
  })

  it('al llegar no le quita el foco a nadie: si la persona (o el sitio) ya está en otro elemento, ahí se queda', async () => {
    const elsewhere = document.body.appendChild(document.createElement('input'))
    elsewhere.focus()
    try {
      show()
      await flush()
      expect(document.activeElement).toBe(elsewhere)
    } finally {
      elsewhere.remove()
    }
  })

  it('tras un código equivocado las cajas se vacían y, si el foco se perdió, el cursor vuelve a la primera (sin mover la página); si la persona ya está en otro lado, no', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const boxes = () => within(screen.getByRole('group', { name: 'Escribe tu código' })).getAllByRole('textbox') as HTMLInputElement[]
    let fail!: (e: unknown) => void
    vi.mocked(verifyOrderingOtp).mockImplementation(() => new Promise((_, reject) => { fail = reject }))
    const wrong = async (meanwhile: () => void) => {
      fireEvent.input(boxes()[0], { target: { value: '000000' } })
      await flush()
      expect(boxes().every(b => b.disabled)).toBe(true) // verificando
      meanwhile()
      await act(async () => { fail(new ApiError('Código incorrecto.', 400)); await vi.advanceTimersByTimeAsync(0) })
      expect(screen.getByText('Código incorrecto.')).toBeTruthy()
      expect(boxes().map(b => b.value)).toEqual(['', '', '', '', '', ''])
      expect(boxes().some(b => b.disabled)).toBe(false)
    }
    const elsewhere = document.createElement('button')
    try {
      show()
      await flush()
      // La caja que se deshabilita pierde el foco: el navegador lo hace solo (en Android se cierra el teclado). jsdom no (y su blur() no
      // actúa sobre un campo deshabilitado): el foco se pierde a mano, pasándolo a un botón de paso que luego se quita.
      await wrong(() => {
        const stopover = document.body.appendChild(document.createElement('button'))
        stopover.focus()
        stopover.remove()
        expect(document.activeElement).toBe(document.body)
      })
      expect(document.activeElement).toBe(boxes()[0])
      expect(focus.mock.calls[focus.mock.contexts.lastIndexOf(boxes()[0])][0]).toEqual({ preventScroll: true })
      // Mientras se verificaba, la persona se fue a otro elemento: ahí se queda.
      document.body.appendChild(elsewhere)
      await wrong(() => elsewhere.focus())
      expect(document.activeElement).toBe(elsewhere)
    } finally {
      elsewhere.remove()
      focus.mockRestore()
      vi.mocked(verifyOrderingOtp).mockReset() // la verificación que nunca contesta no pasa a las demás pruebas
    }
  })

  it('las cajas forman un grupo con nombre y descripción (el titular y «Pedimos tu código…»): quien llega con un lector de pantalla a la primera caja sabe qué se pide', async () => {
    show()
    await flush()
    const group = screen.getByRole('group', { name: 'Escribe tu código' })
    expect(document.getElementById(group.getAttribute('aria-describedby')!)!.textContent).toBe('Pedimos tu código por WhatsApp al 55 4442 2262. Si no te llega en un minuto, revisa el número o pide otro.')
    expect(within(group).getAllByRole('textbox')).toHaveLength(6)
    expect(group.contains(document.activeElement)).toBe(true)
  })

  it('si pedir el código falla sin red (no salió nada), «Reenviar código» queda listo al instante; un fallo del servidor conserva la espera', async () => {
    vi.mocked(requestOrderingOtp)
      .mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
      .mockRejectedValueOnce(new ApiError('Algo falló', 500))
    show()
    await flush()
    expect(resend().disabled).toBe(false)
    expect(resend().textContent).toBe('Reenviar código')
    fireEvent.click(resend())
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    // Un fallo del servidor no dice que el código no salió: la espera de 30 s sigue.
    expect(resend().disabled).toBe(true)
    expect(resend().textContent).toBe('Reenviar código en 30 s')
  })

  it('sin red no es un error en rojo: al pedir o al verificar el código sale el aviso ámbar; los demás errores siguen en rojo', async () => {
    const OFFLINE = 'Sin conexión. Revisa tu internet y vuelve a intentar.'
    const offline = () => screen.getByText(OFFLINE).closest('[role=alert]') as HTMLElement
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
    show()
    await flush()
    expect(offline().className).toBe('avq-o-notice avq-o-notice--warn')
    expect(document.querySelector('.avq-o-issue')).toBeNull()
    // Al verificar, un error que ni siquiera es un ApiError, igual. Es una rama defensiva: api.ts convierte toda falla del fetch en
    // ApiError con network: true (el caso de arriba).
    vi.mocked(verifyOrderingOtp).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(offline().className).toBe('avq-o-notice avq-o-notice--warn')
    // Un código incorrecto sí es un error: rojo.
    vi.mocked(verifyOrderingOtp).mockRejectedValueOnce(new ApiError('Código incorrecto.', 400))
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '000000' } })
    await flush()
    expect(screen.getByText('Código incorrecto.').className).toBe('avq-o-issue')
    expect(screen.queryByText(OFFLINE)).toBeNull()
  })

  it('codex-r3 A2: sin red al verificar, el código escrito se queda (sólo un rechazo del servidor lo borra)', async () => {
    vi.mocked(verifyOrderingOtp).mockRejectedValueOnce(new ApiError('Sin conexión', 0, undefined, undefined, true))
    show()
    await flush()
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(screen.getAllByRole('textbox').map(c => (c as HTMLInputElement).value).join('')).toBe('123456')
    // Con la red de vuelta, «Reintentar» manda el mismo código; un rechazo del servidor sí lo borra.
    vi.mocked(verifyOrderingOtp).mockRejectedValueOnce(new ApiError('Código incorrecto.', 400))
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    await flush()
    expect(vi.mocked(verifyOrderingOtp)).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), '123456')
    expect(screen.getAllByRole('textbox').map(c => (c as HTMLInputElement).value).join('')).toBe('')
  })

  it('en inglés: «Enter your code» y «We requested your code on WhatsApp for …»', async () => {
    const s = makeStore(infoOf(), menuOf(), 'en')
    checkoutOf(s).lastBody.value = body
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(screen.getByRole('heading', { name: 'Enter your code' })).toBeTruthy()
    expect(screen.getByText("We requested your code on WhatsApp for 55 4442 2262. If it doesn't arrive within a minute, check the number or request another one.")).toBeTruthy()
    expect(screen.getByText("Didn't get it? Check that it's your WhatsApp number.")).toBeTruthy()
  })
})

describe('D17 en «Mi equipo»: el SERVIDOR no garantiza que el código salió ⇒ no se promete «Te lo mandamos»', () => {
  it('«Pedimos tu código por WhatsApp al 55 4442 2262. Si no te llega en un minuto, revisa el número o pide otro.»', async () => {
    show()
    await flush()
    expect(screen.getByText('Pedimos tu código por WhatsApp al 55 4442 2262. Si no te llega en un minuto, revisa el número o pide otro.')).toBeTruthy()
    expect(screen.queryByText(/Te lo mandamos/)).toBeNull()
  })
  it('el número que dice es el que se pidió y el que se verifica (no se edita en esta pantalla; «Cambiar número» sale de ella)', async () => {
    const s = show()
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledWith(s.slug, '+525544422262')
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    vi.mocked(createOrder).mockResolvedValue({
      orderId: 'o1', onlineOrderId: 'oo1', trackingToken: 'T'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '', replay: false,
    })
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
    expect(verifyOrderingOtp).toHaveBeenCalledWith(s.slug, '+525544422262', '123456')
  })
  it('en inglés', async () => {
    const s = makeStore(infoOf(), menuOf(), 'en')
    checkoutOf(s).lastBody.value = body
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(screen.getByText("We requested your code on WhatsApp for 55 4442 2262. If it doesn't arrive within a minute, check the number or request another one.")).toBeTruthy()
  })
})

describe('D17: el SERVIDOR dice que el código NO salió (503 OTP_SEND_FAILED)', () => {
  const noSalio = () => new ApiError('del servidor', 503, 'OTP_SEND_FAILED')
  it('lo dice, no muestra las cajas ni «Pedimos tu código…», y «Reenviar código» queda listo al instante', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(noSalio())
    show()
    await flush()
    expect(screen.getByText('No pudimos mandar el código por WhatsApp. Intenta en un momento.').className).toBe('avq-o-issue')
    expect(screen.queryByText(/^Pedimos tu código/)).toBeNull()
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(resend().disabled).toBe(false)
    expect(resend().textContent).toBe('Reenviar código')
    // Al salir sí: vuelven las cajas, el texto de siempre y la espera de 30 s.
    fireEvent.click(resend())
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/No pudimos mandar/)).toBeNull()
    expect(screen.getByText(/^Pedimos tu código por WhatsApp/)).toBeTruthy()
    expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0)
    expect(resend().disabled).toBe(true)
  })
  it('salir y volver tras un código que no salió lo pide otra vez (no hereda una espera)', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(noSalio())
    const s = show()
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar número' }))
    cleanup()
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
  })
  it('codex-r2 #1: si el «no salió» llega después de salir y volver, la pantalla nueva también lo dice (sin cajas ni espera)', async () => {
    let fallar: (e: unknown) => void = () => {}
    vi.mocked(requestOrderingOtp).mockImplementationOnce(() => new Promise((_ok, no) => { fallar = no }))
    const s = show()
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'Cambiar número' }))
    cleanup()
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1) // la pantalla nueva no pide otro: el primero sigue en vuelo
    await act(async () => { fallar(noSalio()); await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByText('No pudimos mandar el código por WhatsApp. Intenta en un momento.')).toBeTruthy()
    expect(screen.queryAllByRole('textbox')).toHaveLength(0)
    expect(resend().disabled).toBe(false)
    expect(resend().textContent).toBe('Reenviar código')
  })
  it('codex-r2 #2: dos toques a «Reenviar código» en el mismo turno mandan UNA petición', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(noSalio())
    show()
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(1)
    await act(async () => { fireEvent.click(resend()); fireEvent.click(resend()) })
    await flush()
    expect(requestOrderingOtp).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(/No pudimos mandar/)).toBeNull()
    expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0)
  })
  // codex-r3 (familia completa): cada teléfono guarda el número de su última petición; una respuesta sólo cuenta si sigue siendo la
  // última de SU teléfono. A y B cruzados, el mismo teléfono en dos pantallas y el éxito tardío.
  describe('respuestas cruzadas', () => {
    const A = '+525544422262'
    const B = '+525598765432'
    const NO_SALIO = 'No pudimos mandar el código por WhatsApp. Intenta en un momento.'
    let pendientes: Array<{ tel: string; ok: () => void; no: (e: unknown) => void }>
    beforeEach(() => {
      pendientes = []
      vi.mocked(requestOrderingOtp).mockImplementation(
        (_slug, tel) => new Promise<void>((ok, no) => { pendientes.push({ tel, ok: () => ok(), no }) }),
      )
    })
    const responder = async (i: number, r: 'ok' | 'no') => {
      await act(async () => {
        if (r === 'ok') pendientes[i].ok()
        else pendientes[i].no(noSalio())
        await vi.advanceTimersByTimeAsync(0)
      })
    }
    /** Pide para A, sale («Cambiar número»), cambia a `tel` y vuelve: la pantalla nueva pide para `tel`. */
    async function volverCon(tel: string, esperarMs = 0) {
      const s = show()
      await flush()
      fireEvent.click(screen.getByRole('button', { name: 'Cambiar número' }))
      cleanup()
      if (esperarMs) await act(async () => { await vi.advanceTimersByTimeAsync(esperarMs) })
      checkoutOf(s).lastBody.value = { ...body, customer: { ...body.customer, phone: tel } }
      render(withStore(s, <OtpScreen />))
      await flush()
      expect(pendientes.map(p => p.tel)).toEqual([A, tel])
    }
    const conAviso = () => {
      expect(screen.getByText(NO_SALIO)).toBeTruthy()
      expect(screen.queryAllByRole('textbox')).toHaveLength(0)
      expect(resend().disabled).toBe(false)
    }
    const sinAviso = () => {
      expect(screen.queryByText(NO_SALIO)).toBeNull()
      expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0)
    }

    it('1. B no salió y después A no salió: el aviso de B se queda', async () => {
      await volverCon(B)
      await responder(1, 'no')
      conAviso()
      await responder(0, 'no')
      conAviso()
    })
    it('2. A no salió y después B no salió: el aviso de B', async () => {
      await volverCon(B)
      await responder(0, 'no')
      sinAviso()
      await responder(1, 'no')
      conAviso()
    })
    it('3. B salió y después A no salió: B sigue con sus cajas, sin aviso', async () => {
      await volverCon(B)
      await responder(1, 'ok')
      await responder(0, 'no')
      sinAviso()
    })
    it('4. A no salió y después B salió: B con sus cajas, sin aviso', async () => {
      await volverCon(B)
      await responder(0, 'no')
      await responder(1, 'ok')
      sinAviso()
    })
    it('el mismo teléfono en dos pantallas: el fallo tardío de la petición VIEJA no pisa a la nueva que sí salió', async () => {
      await volverCon(A, 31_000)
      await responder(1, 'ok')
      await responder(0, 'no')
      sinAviso()
      expect(resend().disabled).toBe(true)
    })
    it('éxito tardío: la petición vieja que sí salió no borra el «no salió» de la nueva', async () => {
      await volverCon(A, 31_000)
      await responder(1, 'no')
      conAviso()
      await responder(0, 'ok')
      conAviso()
    })
  })
  it('en inglés', async () => {
    vi.mocked(requestOrderingOtp).mockRejectedValueOnce(noSalio())
    const s = makeStore(infoOf(), menuOf(), 'en')
    checkoutOf(s).lastBody.value = body
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    await flush()
    expect(screen.getByText("We couldn't send the code on WhatsApp. Try again in a moment.")).toBeTruthy()
  })
})

describe('hz:a5bfc2b4:D1: al verificar el código, lo que su paquete cubre no se le cobra', () => {
  const cotizada = (total: number, unidades: number): Quote => ({
    ok: true, subtotal: total, total, minOrderAmount: 0, issues: [],
    lines: [{ productId: 'p1', name: 'Flautas', quantity: 2, unitPrice: 85, modifiers: [], note: null, lineTotal: total, lineIndex: 0,
      ...(unidades ? { conPaquete: { unidades, quedan: 3 } } : {}) }],
  })
  /** «Mi equipo»: eligió, tocó «Pedir» sin sesión y está en el código. */
  function enElCodigo(enviado: CreateOrderBody = body) {
    vi.mocked(createOrder).mockReset()
    vi.mocked(createOrder).mockReturnValue(new Promise(() => {}))
    vi.mocked(verifyOrderingOtp).mockResolvedValue(sesion as any)
    const s = makeStore(infoOf(), menuOf())
    s.cart.value = [{ lineId: 'a', productId: 'p1', name: 'Flautas', unitPrice: 85, quantity: 2, note: null, modifiers: [] }]
    const c = checkoutOf(s)
    s.quote.value = cotizada(170, 0)
    c.lastBody.value = enviado
    s.go('otp')
    render(withStore(s, <OtpScreen />))
    return { s, c }
  }
  const escribir = async () => {
    await flush()
    fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: '123456' } })
    await flush()
  }

  it('cubre algo: «Verificando…» hasta tener el precio, y de regreso a «Tus datos» con el nuevo; el pedido no sale solo', async () => {
    const { s, c } = enElCodigo()
    let llega!: (q: Quote) => void
    vi.mocked(quote).mockReturnValueOnce(new Promise(ok => { llega = ok }))
    await escribir()
    expect(vi.mocked(quote).mock.calls[0][2]).toMatchObject({ token: 'tok-otp' })
    expect(screen.getByText('Verificando…')).toBeTruthy()
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).disabled).toBe(true)
    await act(async () => { llega(cotizada(85, 1)) })
    await flush()
    expect(createOrder).not.toHaveBeenCalled()
    expect(s.screen.value).toBe('details')
    expect(s.quote.value?.total).toBe(85)
    expect(c.feedback.value).toMatchObject({ kind: 'paqueteCubre', total: 85 })
  })

  it('no cubre nada: el pedido sale solo, con el mismo cuerpo', async () => {
    enElCodigo()
    await escribir()
    expect(createOrder).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createOrder).mock.calls[0][1]).toEqual(body)
  })

  it('no se pudo cotizar: al carrito; nunca sale con el precio completo', async () => {
    const { s } = enElCodigo()
    vi.mocked(quote).mockRejectedValue(new ApiError('Sin conexión', 0, undefined, undefined, true))
    await escribir()
    expect(s.screen.value).toBe('cart')
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('hz:16b4e757:D4: quedó otro sin respuesta: igual se cotiza con su sesión; aquél se averigua y, si no llegó, «Tus datos» lo dice para que lo confirme: nada sale solo', async () => {
    const { s } = enElCodigo()
    const previo = abrirIntento(s.slug, body)!
    await escribir()
    expect(quote).toHaveBeenCalledTimes(1)
    expect(resolveOrder).toHaveBeenCalledWith(s.slug, previo.key)
    expect([vi.mocked(createOrder).mock.calls.length, s.screen.value, s.cart.value.length]).toEqual([0, 'details', 1])
    expect([s.quote.value !== null, JSON.stringify(checkoutOf(s).feedback.value)]).toEqual([true, expect.stringContaining('Tu pedido no llegó')])
  })

  it('tocó «Cambiar número» mientras cotizaba: no sale solo, y «Tus datos» ya trae el precio con su paquete', async () => {
    for (const unidades of [1, 0]) {
      const { s } = enElCodigo()
      let llega!: (q: Quote) => void
      vi.mocked(quote).mockReturnValueOnce(new Promise(ok => { llega = ok }))
      await escribir()
      fireEvent.click(screen.getByRole('button', { name: 'Cambiar número' }))
      expect(s.quote.value).toBeNull() // ni un momento con el precio de antes
      await act(async () => { llega(cotizada(unidades ? 85 : 170, unidades)) })
      await flush()
      expect([s.screen.value, s.quote.value?.total]).toEqual(['details', unidades ? 85 : 170])
      expect(createOrder).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('verifica OTRA clienta (la sesión de la anterior, con algo «aparte», se cerró) y se crea: el carrito se vacía, no se pide dos veces', async () => {
    const aparte = { ...body, items: [{ ...body.items[0], aparte: true as const }] }
    const { s, c } = enElCodigo(aparte)
    s.cart.value = setAparte(s.cart.value, 'a', true)
    c.clienta = 'c1'
    vi.mocked(verifyOrderingOtp).mockResolvedValue({ ...sesion, token: `h.${btoa(JSON.stringify({ sub: 'c2' }))}.s` } as any)
    vi.mocked(createOrder).mockResolvedValue({
      orderId: 'o1', onlineOrderId: 'oo1', trackingToken: 'T'.repeat(32), status: 'PENDING_ACCEPTANCE', orderNumber: '7',
      total: '170.00', acceptDeadlineAt: '', replay: false,
    })
    await escribir()
    expect(vi.mocked(createOrder).mock.calls[0][1]).toEqual(aparte)
    expect(s.screen.value).toBe('tracking')
    expect(s.cart.value).toEqual([])
  })
})
