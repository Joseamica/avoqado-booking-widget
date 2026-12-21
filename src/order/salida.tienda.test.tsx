// La tienda «para mi salida» (hz:a5bfc2b4:D1) de punta a punta: el elemento de verdad, con la barra del navegador, y un SERVIDOR de mentira en
// `fetch`. Se mira lo que ve la clienta, lo que se manda y lo que queda guardado.
import { act, fireEvent, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../widget'
import { documentoNuevoParaPruebas, fijarPagina, guardarSesion, leerSesion, soltarLaPagina } from '../lib/sesionDeCliente'
import { infoOf, menuOf, product } from './components/testKit'
import { submitOrder } from './checkout'
import { loadSession } from './session'
import type { OrderStore } from './store'

const NUEVE = '2026-11-11T15:00:00.000Z' // 9:00 en CDMX
const DIEZ = '2026-11-11T16:00:00.000Z'
const T = 'T'.repeat(32)
const TEL = '+525544422262'
/** Un negocio por prueba: el carrito también vive en la memoria del módulo. */
let N = 0
let SLUG = ''
let LLAVE_CARRITO = ''
let LLAVE_INTENTO = ''

const permitido = (over = {}) => ({ permitido: true, clase: 'Lagree', salida: NUEVE, cierre: '2026-11-12T03:00:00.000Z', libres: 6, ...over })
const no = (motivo: string, over = {}) => ({ permitido: false, motivo, ...over })
const bien = (data: unknown) => ({ status: 200, body: { success: true, data } })
const mal = (status: number, code: string, error = code, extra = {}) => ({ status, body: { success: false, code, error, ...extra } })
type Respuesta = { status: number; body: unknown } | 'sin red'
interface Peticion { ruta: string; method: string; headers: Record<string, string>; body: any }

/** Lo que contesta cada ruta; cada prueba cambia la suya. */
let server: Record<'info' | 'salida' | 'menu' | 'quote' | 'orders' | 'tracking' | 'cancel' | 'verify' | 'pideNumero' | 'confirmaNumero', (p: Peticion) => Respuesta | Promise<Respuesta>>
let pedidas: Peticion[]
const a = (ruta: RegExp) => pedidas.filter(p => ruta.test(p.ruta))
const SHAKE = product({ id: 'p1', name: 'Shake de fresa', price: 100 })

const jwt = (sub: string) => `x.${btoa(JSON.stringify({ sub, v: 1 }))}.y`
const cliente = (id = 'c1') => ({ id, firstName: 'Ana', lastName: null, email: 'ana@x.mx', phone: TEL })
const contacto = (tipo: 'PHONE' | 'EMAIL') => ({
  tipo, valor: tipo === 'PHONE' ? TEL : 'ana@x.mx', metodo: tipo === 'PHONE' ? 'WHATSAPP' as const : 'EMAIL_CODE' as const, probadoEn: 1,
})
const adentro = () => guardarSesion(SLUG, { token: jwt('c1'), customer: cliente(), contactos: [contacto('PHONE')], guardadaEn: Date.now() })
/** Entró con su correo; `phone`: el que ya tiene su ficha, sin probar. */
const adentroConCorreo = (phone: string | null) =>
  guardarSesion(SLUG, { token: jwt('c1'), customer: { ...cliente(), phone }, contactos: [contacto('EMAIL')], guardadaEn: Date.now() })

/** Cada `act` pinta al cerrar: lo que pide una pantalla nueva se contesta en el siguiente. */
const flush = async () => {
  for (let vez = 0; vez < 4; vez++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
}
const pasan = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }); await flush() }

let el: HTMLElement
async function abrir(ruta = `/${SLUG}?app=order&salida=OK-1`, attrs: Record<string, string> = {}) {
  window.history.replaceState({}, '', ruta)
  el = document.createElement('avoqado-order')
  el.setAttribute('venue', SLUG)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  await act(async () => { document.body.appendChild(el) })
  await flush()
}
/** Otra carga de la misma página en la misma pestaña: memoria nueva, mismo almacenamiento. */
async function recargar(ruta = window.location.pathname + window.location.search) {
  await act(async () => { document.body.innerHTML = '' })
  documentoNuevoParaPruebas()
  await abrir(ruta)
}
const store = () => (el as any).store as OrderStore
const ui = () => within(el.shadowRoot!.querySelector('.avq-o-root') as HTMLElement)
const texto = () => {
  const copia = el.shadowRoot!.querySelector('.avq-o-root')!.cloneNode(true) as HTMLElement
  copia.querySelectorAll('style').forEach(s => s.remove())
  return copia.textContent ?? ''
}
const toca = async (nombre: RegExp | string) => {
  await pasan(450) // la tienda ignora los toques de los primeros 400 ms de cada vista
  await act(async () => { fireEvent.click(ui().getByRole('button', { name: nombre })) })
  await flush()
}
const vuelveALaPestana = async () => {
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
  await flush()
}
const linea = { lineId: 'l1', productId: 'p1', name: 'Shake de fresa', unitPrice: 100, quantity: 1, modifiers: [], note: null }
const conCarrito = () => act(async () => { store().cart.value = [linea] })
/** De la carta con su shake a «Tus datos», con todo escrito. */
async function hastaTusDatos() {
  await conCarrito()
  await toca(/Ver pedido/)
  await pasan(350) // la cotización espera 300 ms
  await toca(/^Continuar/)
  await pasan(450)
  fireEvent.input(ui().getByLabelText('Nombre'), { target: { value: 'Ana López' } })
  fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
  await flush()
}
const escribeElCodigo = async () => {
  await act(async () => { fireEvent.input(ui().getAllByRole('textbox')[0], { target: { value: '123456' } }) })
  await flush()
}
const PEDIR = 'Pedir y pagar al llegar'
const boton = () => ui().getByRole('button', { name: PEDIR }) as HTMLButtonElement
const FRANJA = 'Para tu salida de las 09:00 · Lagree'
const guardado = (over = {}) => ({
  guardado: {
    folio: 'W4K7', status: 'GUARDADO', valeHasta: '2026-11-12T03:00:00.000Z', abrimos: null, total: '100.00',
    lines: [{ name: 'Shake de fresa', quantity: 1, note: null, modifiers: [] }], salida: { hora: NUEVE, clase: 'Lagree' }, ...over,
  },
})
const creado = { trackingToken: T, orderId: '', onlineOrderId: '', status: 'PENDING_ACCEPTANCE', orderNumber: 'W4K7', total: '100.00', acceptDeadlineAt: NUEVE, replay: false, guardado: { valeHasta: '2026-11-12T03:00:00.000Z', abrimos: null } }

beforeEach(() => {
  SLUG = `studio-${++N}`
  LLAVE_CARRITO = `avq_order_cart:${SLUG}:salida:OK-1`
  LLAVE_INTENTO = `avq_order_attempt:${SLUG}:salida:OK-1`
  localStorage.clear()
  sessionStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-11T13:00:00.000Z')) // 7:00 en CDMX
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
  Element.prototype.scrollIntoView = vi.fn()
  pedidas = []
  server = {
    // Cerrada ahora mismo, con tarjeta en línea: nada de eso cuenta para su salida.
    info: () => bien(infoOf({
      venue: { slug: SLUG, name: 'Studio A', timezone: 'America/Mexico_City', currency: 'MXN' },
      status: 'CLOSED', reason: 'OUTSIDE_HOURS', requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true },
    })),
    salida: () => bien(permitido()),
    menu: () => bien(menuOf(SHAKE)),
    quote: () => bien({ ok: true, lines: [{ productId: 'p1', name: 'Shake de fresa', quantity: 1, unitPrice: 100, modifiers: [], note: null, lineTotal: 100, lineIndex: 0 }], subtotal: 100, total: 100, minOrderAmount: 0, issues: [] }),
    orders: () => ({ status: 201, body: { success: true, data: creado } }),
    tracking: () => bien(guardado()),
    cancel: () => { server.tracking = () => bien(guardado({ status: 'CANCELADO' })); return bien(guardado({ status: 'CANCELADO' })) },
    verify: () => ({ status: 200, body: { token: jwt('c1'), customer: cliente(), contactos: [contacto('PHONE')] } }),
    pideNumero: () => ({ status: 200, body: { ok: true } }),
    confirmaNumero: () => ({ status: 200, body: { token: jwt('c1'), customer: cliente(), contactos: [contacto('EMAIL'), contacto('PHONE')] } }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const ruta = String(url).replace(/^.*\/venues\/[^/]+/, '')
    const p: Peticion = { ruta, method: init.method ?? 'GET', headers: init.headers as any, body: init.body ? JSON.parse(String(init.body)) : undefined }
    pedidas.push(p)
    const cual = /\/salida\//.test(ruta) ? 'salida' : /\/menu/.test(ruta) ? 'menu' : /\/quote$/.test(ruta) ? 'quote' : /\/orders$/.test(ruta) ? 'orders'
      : /\/cancel$/.test(ruta) ? 'cancel' : /customer\/phone\/request$/.test(ruta) ? 'pideNumero' : /customer\/phone\/verify$/.test(ruta) ? 'confirmaNumero'
      : /\/orders\//.test(ruta) ? 'tracking' : /ordering\/info$/.test(ruta) ? 'info' : /otp\/verify$/.test(ruta) ? 'verify' : null
    const r = cual ? await server[cual](p) : { status: 200, body: { ok: true } } // pedir el código
    if (r === 'sin red') throw new TypeError('Failed to fetch')
    return { ok: r.status < 300, status: r.status, headers: new Headers(), json: async () => JSON.parse(JSON.stringify(r.body)) }
  }))
})
afterEach(async () => {
  await act(async () => { document.body.innerHTML = '' })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.history.replaceState({}, '', '/')
})

describe('primero, su cuenta con su WhatsApp', () => {
  const escribeSuWhatsAppSinCodigo = async () => {
    fireEvent.input(el.shadowRoot!.querySelector('input[type="tel"]')!, { target: { value: '5544422262' } })
    await toca('Enviar código')
  }
  const escribeSuWhatsApp = async () => {
    await escribeSuWhatsAppSinCodigo()
    await escribeElCodigo()
  }
  const enFoco = () => el.shadowRoot!.activeElement?.textContent ?? null

  it('sin sesión: pide entrar antes de la carta, y al entrar está su carta con el carrito que ya traía', async () => {
    sessionStorage.setItem(LLAVE_CARRITO, JSON.stringify([linea]))
    await abrir()
    expect(ui().getByText('Para pedir algo para tu salida. Sin contraseña: te mandamos un código.')).toBeTruthy()
    expect(texto()).not.toMatch(/Cerrado|Shake de fresa|Ver pedido/)
    expect(enFoco()).toBeNull() // al cargar la página no se le quita a nadie
    expect(a(/salida|menu/)).toEqual([]) // sin cuenta no se pregunta por ninguna reserva
    await toca('Seguir con WhatsApp')
    await escribeSuWhatsApp()
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(texto()).toContain('Shake de fresa')
    expect(store().cart.value).toEqual([linea])
    expect(a(/salida\//)[0]).toMatchObject({ ruta: '/ordering/salida/OK-1', headers: { Authorization: `Bearer ${jwt('c1')}` } })
    expect(a(/menu/)[0]).toMatchObject({ ruta: '/ordering/menu?salida=OK-1', headers: { Authorization: `Bearer ${jwt('c1')}` } })
  })

  describe('entró con su correo: falta su WhatsApp, y se liga a SU cuenta', () => {
    const campo = () => el.shadowRoot!.querySelector<HTMLInputElement>('input[type="tel"]')!
    const deOtra = 'Ese WhatsApp ya está en otra cuenta de este negocio. Confirma con otro número.'
    const sigueEnLaSuya = () => {
      expect(leerSesion(SLUG)?.token).toBe(jwt('c1'))
      expect(ui().getByRole('heading', { name: 'Confirma tu WhatsApp' })).toBeTruthy()
      expect(a(/salida|menu/)).toEqual([])
    }

    it('su ficha no tiene número: lo agrega con su sesión, y sigue con su carrito', async () => {
      adentroConCorreo(null)
      sessionStorage.setItem(LLAVE_CARRITO, JSON.stringify([linea]))
      await abrir()
      expect(ui().getByRole('heading', { name: 'Confirma tu WhatsApp' })).toBeTruthy()
      expect(ui().getByText('Es lo que falta para pedir algo para tu salida. El número que confirmes queda en tu cuenta.')).toBeTruthy()
      expect(ui().getAllByRole('button').map(b => b.textContent)).not.toContain('Seguir con correo')
      expect(a(/salida|menu/)).toEqual([])
      await escribeSuWhatsApp()
      expect(a(/customer\/phone/).map(p => [p.ruta, p.body, p.headers.Authorization])).toEqual([
        ['/customer/phone/request', { phone: TEL }, `Bearer ${jwt('c1')}`],
        ['/customer/phone/verify', { phone: TEL, code: '123456' }, `Bearer ${jwt('c1')}`],
      ])
      expect(a(/auth/)).toEqual([]) // nunca entra otra vez: nada que la lleve a otra cuenta
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(store().cart.value).toEqual([linea])
    })

    it('su ficha ya lo tiene, sin probar: sale escrito y se prueba con el código de entrar', async () => {
      adentroConCorreo(TEL)
      server.pideNumero = () => ({ status: 400, body: { code: 'CUSTOMER_PHONE_SAME', message: 'Ese ya es tu número.' } })
      await abrir()
      expect(campo().value.replace(/\D/g, '')).toBe('5544422262')
      await toca('Enviar código')
      expect(a(/otp\/request/)[0].body).toEqual({ phone: TEL })
      await escribeElCodigo()
      expect(a(/otp\/verify/)[0].body).toMatchObject({ phone: TEL, code: '123456', alNoEncontrar: 'PREGUNTAR' })
      expect(a(/customer\/phone\/verify/)).toEqual([])
      expect(ui().getByText(FRANJA)).toBeTruthy()
    })

    it('…y si «Reenviar código» se queda sin red, el que ya le llegó sigue sirviendo', async () => {
      adentroConCorreo(TEL)
      server.pideNumero = () => ({ status: 400, body: { code: 'CUSTOMER_PHONE_SAME', message: 'x' } })
      await abrir()
      await toca('Enviar código')
      for (let i = 0; i < 31; i++) await pasan(1000)
      server.pideNumero = () => 'sin red'
      await toca('Reenviar código')
      await escribeElCodigo()
      expect(a(/customer\/phone\/verify/)).toEqual([])
      expect(ui().getByText(FRANJA)).toBeTruthy()
    })

    it('ese número es de otra cuenta: se le dice y sigue en la suya, venga de donde venga la respuesta', async () => {
      adentroConCorreo(null)
      server.pideNumero = () => ({ status: 409, body: { code: 'TELEFONO_DE_OTRA_FICHA', message: 'x' } })
      await abrir()
      await escribeSuWhatsAppSinCodigo()
      expect(ui().getByText(deOtra)).toBeTruthy()
      sigueEnLaSuya()

      server.pideNumero = () => ({ status: 200, body: { ok: true } })
      server.confirmaNumero = () => ({ status: 409, body: { code: 'TELEFONO_DE_OTRA_FICHA', message: 'x' } })
      await toca('Enviar código')
      await escribeElCodigo()
      expect(ui().getByText(deOtra)).toBeTruthy()
      sigueEnLaSuya()
    })

    it('el código de entrar contesta otra cuenta, o ninguna: no se adopta', async () => {
      adentroConCorreo(TEL)
      server.pideNumero = () => ({ status: 400, body: { code: 'CUSTOMER_PHONE_SAME', message: 'x' } })
      await abrir()
      for (const otra of [{ token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')] }, { fichaNueva: true, pruebaPendiente: 'p' }]) {
        server.verify = () => ({ status: 200, body: otra })
        await toca('Enviar código')
        await escribeElCodigo()
        expect(ui().getByText(deOtra)).toBeTruthy()
        sigueEnLaSuya()
      }
    })

    it('su sesión no probó ningún contacto (contraseña): entra otra vez', async () => {
      guardarSesion(SLUG, { token: jwt('c1'), customer: cliente(), contactos: [], guardadaEn: Date.now() })
      server.pideNumero = () => ({ status: 401, body: { code: 'CUSTOMER_REAUTH_REQUIRED', message: 'x' } })
      await abrir()
      await toca('Enviar código')
      expect(ui().getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
      await toca('Seguir con WhatsApp')
      await escribeSuWhatsApp()
      expect(ui().getByText(FRANJA)).toBeTruthy()
    })
  })

  it('su sesión vence a media compra: vuelve a pedir entrar y al entrar sigue donde iba, con su carrito', async () => {
    adentro()
    await abrir()
    await conCarrito()
    await toca(/Ver pedido/)
    server.quote = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
    server.salida = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
    await pasan(350)
    expect(ui().getByText('Para pedir algo para tu salida. Sin contraseña: te mandamos un código.')).toBeTruthy()
    expect(enFoco()).toBe('Entra a tu cuenta') // la pantalla que tenía el foco ya no está
    expect(leerSesion(SLUG)).toBeNull()
    expect(a(/quote/)).toHaveLength(1) // sin su cuenta no se cotiza
    server.salida = () => bien(permitido())
    server.quote = () => bien({ ok: true, lines: [], subtotal: 100, total: 100, minOrderAmount: 0, issues: [] })
    await toca('Seguir con WhatsApp')
    await escribeSuWhatsApp()
    await pasan(350)
    expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
    expect(store().cart.value).toEqual([linea])
  })

  it('…y si vence en «Tus datos», al entrar regresa a su carrito, que se cotiza otra vez con su sesión', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.salida = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
    await vuelveALaPestana()
    server.salida = () => bien(permitido())
    await toca('Seguir con WhatsApp')
    await escribeSuWhatsApp()
    await pasan(350)
    expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(store().cart.value).toEqual([linea])
  })

  it('quien no quiere entrar sale a la tienda normal, sin `?salida=` en la barra', async () => {
    await abrir()
    await toca('Ver la tienda')
    expect(window.location.search).toBe('?app=order')
    expect(texto()).toContain('Cerrado ahora') // la tienda de siempre, como está ahora
    expect(a(/menu/).map(p => p.ruta)).toEqual(['/ordering/menu'])
  })
})

describe('pedir para su salida', () => {
  it('la franja en la carta, el carrito y los datos; nunca «Cerrado», tarjeta ni teléfono; se manda su reserva y la hora que vio', async () => {
    adentro()
    await abrir()
    const enPantalla = () => {
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(ui().getByText('Paga en la barra al llegar, antes de tu clase.')).toBeTruthy()
      expect(texto()).not.toMatch(/Cerrad|Abiert|tarjeta|al recoger|caja/i)
    }
    enPantalla()
    await hastaTusDatos()
    enPantalla()
    expect(ui().queryByRole('radiogroup')).toBeNull()
    expect(ui().queryByLabelText('WhatsApp')).toBeNull() // ya está probado: cambiarlo aquí la metería a otra cuenta
    expect(a(/quote/).slice(-1)[0]).toMatchObject({ body: { salidaCodigo: 'OK-1' }, headers: { Authorization: `Bearer ${jwt('c1')}` } })

    let alSalir: any = null // lo que ya estaba guardado cuando salió la petición
    server.orders = () => { alSalir = JSON.parse(sessionStorage.getItem(LLAVE_INTENTO)!); return { status: 201, body: { success: true, data: creado } } }
    await toca(PEDIR)
    const [pedido, ...otros] = a(/orders$/)
    expect(otros).toEqual([])
    expect(pedido.body).toEqual({
      items: [{ productId: 'p1', quantity: 1, modifiers: [] }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '100.00',
      customer: { name: 'Ana López', phone: TEL }, channel: 'LINK', modalidad: 'AL_LLEGAR', salidaCodigo: 'OK-1', salidaVista: NUEVE,
    })
    expect(alSalir).toMatchObject({ key: pedido.headers['Idempotency-Key'], body: pedido.body })
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
    expect(store().cart.value).toEqual([])
    // El último pedido de la tienda (el que ella recuerda) no es éste: su cuenta lo trae.
    expect(localStorage.getItem(`avq_order_last:${SLUG}`)).toBeNull()
  })

  it('si cambió su número en «Mi cuenta», va el de ahora, sin pedirle otro código', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    const otro = { ...contacto('PHONE'), valor: '+525598765432' }
    guardarSesion(SLUG, { token: jwt('c1'), customer: { ...cliente(), phone: otro.valor }, contactos: [otro], guardadaEn: Date.now() })
    await act(async () => fijarPagina(SLUG, 'pedidos', loadSession(SLUG)))
    await flush()
    await toca(PEDIR)
    expect(a(/orders$/)[0].body.customer).toEqual({ name: 'Ana López', phone: otro.valor })
  })

  it('con la tienda abierta tampoco hay «para ahora» ni tarjeta', async () => {
    const info = server.info({} as Peticion) as any
    info.body.data.status = 'OPEN'
    server.info = () => info
    adentro()
    await abrir()
    expect(texto()).not.toMatch(/Abierto|tarjeta|30 min/i)
    await hastaTusDatos()
    expect(ui().queryByRole('radiogroup')).toBeNull()
    await toca(PEDIR)
    expect(a(/orders$/)[0].body).toMatchObject({ modalidad: 'AL_LLEGAR', paymentMode: 'PAY_AT_PICKUP', salidaCodigo: 'OK-1' })
  })

  it('en el carrito tampoco dice «Pagas al recoger»: se paga antes de su clase', async () => {
    adentro()
    await abrir()
    await conCarrito()
    await toca(/Ver pedido/)
    await pasan(350)
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(ui().getByText('IVA incluido')).toBeTruthy()
    expect(texto()).not.toContain('al recoger')
  })

  it('su clase es mañana: lo dice', async () => {
    server.salida = () => bien(permitido({ salida: '2026-11-12T15:00:00.000Z' }))
    adentro()
    await abrir()
    expect(ui().getByText('Para tu salida de mañana a las 09:00 · Lagree')).toBeTruthy()
  })

  it('en inglés', async () => {
    adentro()
    await abrir(undefined, { locale: 'en' })
    expect(ui().getByText('For when your class ends at 9:00 AM · Lagree')).toBeTruthy()
    expect(ui().getByText('Pay at the bar when you arrive, before your class.')).toBeTruthy()
  })

  it('«Pedir algo más» tras apuntarlo regresa a la tienda normal', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    await toca(PEDIR)
    await toca('Pedir algo más')
    expect(store().salida).toBeNull()
    expect(texto()).toContain('Cerrado ahora')
  })

  it('si lo cancela, el botón la regresa a pedir para esa salida', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    await toca(PEDIR)
    await toca('Cancelar pedido')
    await toca('Sí, cancelar')
    expect(ui().getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
    const antes = a(/salida\//).length
    await toca('Pedir algo más')
    expect(store().salida?.codigo).toBe('OK-1')
    expect(a(/salida\//).length).toBeGreaterThan(antes) // su lugar en la barra ya es otro: se pregunta
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(texto()).toContain('Shake de fresa')
  })

  it('al volver a la pestaña pregunta otra vez: la hora nueva, con la carta y la cotización de esa hora', async () => {
    adentro()
    await abrir()
    await conCarrito()
    await toca(/Ver pedido/)
    await pasan(350)
    const antes = { carta: a(/menu/).length, cotiza: a(/quote/).length }
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await vuelveALaPestana()
    await pasan(350)
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    expect(a(/menu/).length).toBe(antes.carta + 1)
    expect(a(/quote/).length).toBe(antes.cotiza + 1)
    // Sin cambio de hora no se vuelve a pedir la carta.
    await vuelveALaPestana()
    await pasan(350)
    expect(a(/menu/).length).toBe(antes.carta + 1)
  })

  it('al llegar al carrito también pregunta: lo que cotiza y confirma es la hora de ahora', async () => {
    adentro()
    await abrir()
    await conCarrito()
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await toca(/Ver pedido/)
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    server.salida = () => bien(no('TARDE'))
    await toca('Volver al menú')
    await toca(/Ver pedido/)
    await pasan(350)
    expect(ui().getByText('Ya no puedes pedir para esta salida.')).toBeTruthy()
    expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('lo que venía en camino de la sesión anterior no se pinta', async () => {
    adentro()
    let llega!: (r: Respuesta) => void
    server.salida = () => new Promise(ok => { llega = ok })
    await abrir()
    server.info = () => new Promise(() => {}) // lo de la sesión nueva todavía no llega
    await act(async () => soltarLaPagina(SLUG, 'pedidos', undefined, () => loadSession(SLUG)))
    llega(bien(permitido()))
    await flush()
    expect(store().salida!.oferta.value).toBeNull()
    expect(a(/menu/)).toEqual([])
    expect(ui().getByText('Para pedir algo para tu salida. Sin contraseña: te mandamos un código.')).toBeTruthy()
  })

  it('sin red al abrir: se dice y «Reintentar» trae todo; sin red después, se queda lo que ya se sabía', async () => {
    adentro()
    server.salida = () => 'sin red'
    await abrir()
    expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    expect(ui().getByRole('button', { name: 'Ver la tienda' })).toBeTruthy() // si no se compone, no se queda atorada
    server.salida = () => bien(permitido())
    await toca('Reintentar')
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(texto()).toContain('Shake de fresa')
    server.salida = () => 'sin red'
    await vuelveALaPestana()
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(ui().getByText('Sin conexión; reintentando…')).toBeTruthy()
  })
})

describe('la oferta cambia con la tienda abierta', () => {
  const alPedir = async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
  }
  const AVISO = 'Tu salida cambió: ahora es a las 10:00. Confirma otra vez.'

  it('en «Tus datos» se cierra: al carrito, que se queda, con la razón; nunca la pantalla de pagar en caja', async () => {
    for (const [oferta, dice, accion] of [
      [no('LLENO'), 'La barra ya está llena para tu salida. Puedes pedir directo ahí.', null],
      [no('TARDE'), 'Ya no puedes pedir para esta salida.', 'Ver la tienda'],
      [no('NO_SE_OFRECE'), 'Ya no puedes pedir para esta salida.', 'Ver la tienda'],
      [no('YA_PEDISTE', { trackingToken: T }), 'Ya pediste para esta salida.', 'Ver mi pedido'],
    ] as const) {
      server.salida = () => bien(permitido())
      await alPedir()
      server.salida = () => bien(oferta)
      await vuelveALaPestana()
      expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
      expect(ui().getByText(dice)).toBeTruthy()
      if (accion) expect(ui().getByRole('button', { name: accion })).toBeTruthy()
      expect(store().cart.value).toEqual([linea])
      await pasan(350)
      expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(true)
      await act(async () => { document.body.innerHTML = '' })
    }
    expect(a(/orders$/)).toEqual([])
  })

  it('cambió la hora y luego se cerró: queda sólo la razón, no «Confirma otra vez»', async () => {
    await alPedir()
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await vuelveALaPestana()
    server.salida = () => bien(no('LLENO'))
    await vuelveALaPestana()
    expect(ui().getByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toBeTruthy()
    expect(ui().queryByText(AVISO)).toBeNull()
  })

  it('…y si su pedido va en camino, lo espera ahí, sin volverse la de la tienda', async () => {
    await alPedir()
    let llega!: (r: Respuesta) => void
    server.orders = () => new Promise(ok => { llega = ok })
    await toca(PEDIR)
    server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T })) // es el suyo: ya se apuntó
    await vuelveALaPestana()
    expect(ui().getByRole('heading', { name: 'Tus datos' })).toBeTruthy()
    expect(texto()).not.toMatch(/caja|Pedir \$/)
    llega({ status: 201, body: { success: true, data: creado } })
    await flush()
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
  })

  it('en «Tus datos» cambia la hora: se le dice cuál es y tiene que tocar otra vez, sin que cuente un toque que ya venía', async () => {
    await alPedir()
    await pasan(450)
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await vuelveALaPestana()
    expect(ui().getByText(AVISO)).toBeTruthy()
    await act(async () => { fireEvent.click(boton()) })
    await flush()
    expect(a(/orders$/)).toEqual([])
    await toca(PEDIR)
    expect(a(/orders$/)[0].body).toMatchObject({ salidaVista: DIEZ })
  })

  it('con un pedido sin resolver, el cambio de hora no tapa «Reintentar»', async () => {
    await alPedir()
    server.orders = () => 'sin red'
    await toca(PEDIR)
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await vuelveALaPestana()
    expect(ui().queryByText(AVISO)).toBeNull()
    server.orders = () => ({ status: 200, body: { success: true, data: { ...creado, replay: true } } })
    await toca('Reintentar')
    const [primero, segundo] = a(/orders$/)
    expect(segundo.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
    expect(segundo.body).toEqual(primero.body)
  })

  it('en el carrito, el mismo aviso; en la carta basta la franja, y volver con la misma hora no avisa', async () => {
    adentro()
    await abrir()
    await conCarrito()
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await vuelveALaPestana()
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    expect(ui().queryByText(/Confirma otra vez/)).toBeNull()
    await toca(/Ver pedido/)
    expect(ui().queryByText(/Confirma otra vez/)).toBeNull()
    server.salida = () => bien(permitido({ salida: '2026-11-12T16:00:00.000Z' }))
    await vuelveALaPestana()
    expect(ui().getByText('Tu salida cambió: ahora es mañana a las 10:00. Confirma otra vez.')).toBeTruthy()
  })
})

describe('cuando ya no se puede', () => {
  /** El SERVIDOR rechaza el pedido porque la salida cambió desde que la tienda preguntó: de ahí en adelante contesta eso mismo. */
  const rechaza = (code: string, details: unknown) => {
    server.orders = () => {
      server.salida = () => bien(details)
      return mal(409, code, 'del servidor', { final: true, details })
    }
  }
  async function pedir() {
    adentro()
    await abrir()
    await hastaTusDatos()
    await toca(PEDIR)
  }

  it('SALIDA_CAMBIO: enseña la hora nueva y, sólo con otro toque, manda otro pedido con otra llave', async () => {
    rechaza('SALIDA_CAMBIO', permitido({ salida: DIEZ }))
    await pedir()
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    expect(ui().getByText('Tu salida cambió: ahora es a las 10:00. Confirma otra vez.')).toBeTruthy()
    expect(a(/orders$/).length).toBe(1)
    server.orders = () => ({ status: 201, body: { success: true, data: creado } })
    await toca(PEDIR)
    const [primero, segundo] = a(/orders$/)
    expect(segundo.body).toEqual({ ...primero.body, salidaVista: DIEZ })
    expect(segundo.headers['Idempotency-Key']).not.toBe(primero.headers['Idempotency-Key'])
  })

  it('SALIDA_CAMBIO tras confirmar su código: al carrito, que se cotiza a la hora nueva, y de ahí confirma', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => mal(401, 'PHONE_VERIFICATION_REQUIRED')
    await toca(PEDIR)
    rechaza('SALIDA_CAMBIO', permitido({ salida: DIEZ }))
    await escribeElCodigo()
    expect(ui().getByText('Tu salida cambió: ahora es a las 10:00. Confirma otra vez.')).toBeTruthy()
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    await pasan(350)
    server.orders = () => ({ status: 201, body: { success: true, data: creado } })
    await toca(/^Continuar/)
    await toca(PEDIR)
    expect(a(/orders$/).slice(-1)[0].body).toMatchObject({ salidaVista: DIEZ })
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
  })

  it('un doble toque en «Pedir» no contesta la hora nueva sin leerla', async () => {
    rechaza('SALIDA_CAMBIO', permitido({ salida: DIEZ }))
    await pedir()
    await act(async () => { fireEvent.click(boton()) }) // el segundo toque, ya con la hora nueva en pantalla
    await flush()
    expect(a(/orders$/).length).toBe(1)
    await toca(PEDIR)
    expect(a(/orders$/).length).toBe(2)
  })

  it('SALIDA_LLENA con lugares: dice cuántos quedan y puede quitar algo y volver a intentar', async () => {
    rechaza('SALIDA_LLENA', permitido({ libres: 2 }))
    await pedir()
    expect(ui().getByText('Ya sólo quedan 2 lugares para tu salida. Quita algo e inténtalo otra vez.')).toBeTruthy()
    expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
    expect(store().cart.value).toEqual([linea])
    await pasan(350)
    expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('SALIDA_LLENA sin lugares: sólo su texto; el carrito se queda y no se puede seguir', async () => {
    rechaza('SALIDA_LLENA', no('LLENO'))
    await pedir()
    expect(ui().getAllByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toHaveLength(1)
    expect(store().cart.value).toEqual([linea])
    expect(JSON.parse(sessionStorage.getItem(LLAVE_CARRITO)!)).toEqual([linea])
    await pasan(350)
    expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('SALIDA_YA_PEDISTE: su texto y «Ver mi pedido» abre su seguimiento', async () => {
    rechaza('SALIDA_YA_PEDISTE', no('YA_PEDISTE', { trackingToken: T, folio: 'W4K7' }))
    await pedir()
    expect(ui().getByText('Ya pediste para esta salida.')).toBeTruthy()
    await toca('Ver mi pedido')
    expect(a(/orders\//)[0].ruta).toBe(`/ordering/orders/${T}`)
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
  })

  it('SALIDA_NO_DISPONIBLE: su texto y «Ver la tienda»; lo que llevaba para la salida no se pierde ni pasa a la tienda', async () => {
    rechaza('SALIDA_NO_DISPONIBLE', no('TARDE'))
    await pedir()
    expect(ui().getByText('Ya no puedes pedir para esta salida.')).toBeTruthy()
    await toca('Ver la tienda')
    expect(window.location.search).toBe('?app=order')
    expect(store().cart.value).toEqual([])
    expect(JSON.parse(sessionStorage.getItem(LLAVE_CARRITO)!)).toEqual([linea])
  })

  it('al abrir ya no se puede: la razón, sin carta que no puede pedir', async () => {
    for (const [oferta, dice] of [
      [no('LLENO'), 'La barra ya está llena para tu salida. Puedes pedir directo ahí.'],
      [no('YA_PEDISTE', { trackingToken: T }), 'Ya pediste para esta salida.'],
      [no('BARRA_CERRADA'), 'Ya no puedes pedir para esta salida.'],
      [no('LEJOS'), 'Todavía no puedes pedir para esta salida. Vuelve desde 2 días antes de tu clase.'],
    ] as const) {
      server.salida = () => bien(oferta)
      adentro()
      await recargarLimpio()
      expect(ui().getByText(dice)).toBeTruthy()
      expect(texto()).not.toMatch(/Cerrado|Shake de fresa/)
    }
    expect(a(/menu/)).toEqual([])
  })
  const recargarLimpio = () => recargar(`/${SLUG}?app=order&salida=OK-1`)

  it('ya pidió: «Ver mi pedido» desde que abre, y viéndolo ya no se pregunta por la salida', async () => {
    server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
    adentro()
    await abrir()
    await toca('Ver mi pedido')
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(a(/salida\//)).toHaveLength(1)
  })

  it('la reserva no es de esta cuenta: la tienda normal con un aviso, y sin `?salida=` en la barra', async () => {
    server.salida = () => mal(404, 'SALIDA_NO_ENCONTRADA')
    adentro()
    await abrir()
    expect(ui().getByText('Esa reserva no es de esta cuenta. Aquí puedes pedir como siempre.')).toBeTruthy()
    expect(window.location.search).toBe('?app=order')
    expect(store().salida).toBeNull()
    expect(texto()).toContain('Shake de fresa') // la carta de siempre
    expect(a(/menu/).map(p => p.ruta)).toEqual(['/ordering/menu'])
  })

  it('…también si se sabe hasta el pedido (404 sin `final`): nada de eso suelta la llave', async () => {
    server.orders = () => mal(404, 'SALIDA_NO_ENCONTRADA')
    await pedir()
    expect(ui().getByText('Esa reserva no es de esta cuenta. Aquí puedes pedir como siempre.')).toBeTruthy()
    expect(sessionStorage.getItem(LLAVE_INTENTO)).not.toBeNull()
  })
})

describe('nunca dos pedidos', () => {
  it('se pierde la respuesta y recarga: conserva el modo y «Reintentar» manda la MISMA llave y el mismo cuerpo', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => 'sin red'
    await toca(PEDIR)
    expect(boton().disabled).toBe(true) // mientras no se sepa, sólo se puede reintentar ése
    await recargar()
    expect(ui().getByText(FRANJA)).toBeTruthy()
    server.orders = () => ({ status: 200, body: { success: true, data: { ...creado, replay: true } } })
    await toca('Reintentar')
    const [primero, segundo] = a(/orders$/)
    expect(segundo.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
    expect(segundo.body).toEqual(primero.body)
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(store().cart.value).toEqual([])
  })

  it('401 PHONE_VERIFICATION_REQUIRED: a su código, y al confirmarlo sale la MISMA llave', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => mal(401, 'PHONE_VERIFICATION_REQUIRED')
    await toca(PEDIR)
    expect(ui().getByRole('heading', { name: 'Escribe tu código' })).toBeTruthy()
    server.orders = () => ({ status: 201, body: { success: true, data: creado } })
    await escribeElCodigo()
    const [primero, segundo] = a(/orders$/)
    expect(segundo.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
    expect(segundo.body).toEqual(primero.body)
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
  })

  it('mientras se manda el de la salida, el de la tienda normal no toma su respuesta', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => new Promise(() => {}) // colgado
    await toca(PEDIR)
    void submitOrder(store(), a(/orders$/)[0].body)
    await flush()
    expect(a(/orders$/)).toHaveLength(1) // el mismo envío: no sale otra petición
    await act(async () => { store().salida!.verTienda() })
    await flush()
    const { modalidad, salidaCodigo, salidaVista, ...normal } = a(/orders$/)[0].body
    server.orders = () => mal(409, 'ORDERING_CLOSED')
    const r = await submitOrder(store(), normal)
    expect(r.kind).toBe('storeUnavailable')
    expect(a(/orders$/)).toHaveLength(2)
  })
})

describe('aparte de la tienda normal y de otra salida', () => {
  it('el carrito, el intento y el último pedido de cada una son suyos', async () => {
    const deLaTienda = { ...linea, lineId: 'n1', name: 'Café' }
    sessionStorage.setItem(`avq_order_cart:${SLUG}`, JSON.stringify([deLaTienda]))
    const ultimo = JSON.stringify({ trackingToken: 'N'.repeat(32), orderNumber: 'W1111', cliente: 'c1' })
    localStorage.setItem(`avq_order_last:${SLUG}`, ultimo)
    adentro()
    await abrir()
    expect(store().cart.value).toEqual([])
    expect(a(/orders\//)).toEqual([]) // el aviso de su pedido de la tienda no sale aquí
    await hastaTusDatos()
    server.orders = () => 'sin red'
    await toca(PEDIR)

    await recargar(`/${SLUG}?app=order&salida=OK-2`) // otra clase
    expect(store().cart.value).toEqual([])
    expect(texto()).not.toContain('Tu pedido anterior no se confirmó')

    await recargar(`/${SLUG}?app=order`) // la tienda de siempre
    expect(store().cart.value).toEqual([deLaTienda])
    expect(texto()).not.toContain('Tu pedido anterior no se confirmó')
    expect(localStorage.getItem(`avq_order_last:${SLUG}`)).toBe(ultimo)

    await recargar(`/${SLUG}?app=order&salida=OK-1`)
    expect(store().cart.value).toEqual([linea])
    expect(texto()).toContain('Tu pedido anterior no se confirmó')
  })

  it('«Cerrar sesión» se lleva el intento de la salida; su carrito no', async () => {
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => 'sin red'
    await toca(PEDIR)
    await act(async () => soltarLaPagina(SLUG, 'pedidos', undefined, () => loadSession(SLUG)))
    await flush()
    expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
    expect(ui().getByText('Para pedir algo para tu salida. Sin contraseña: te mandamos un código.')).toBeTruthy()
    expect(store().cart.value).toEqual([linea])
  })
})

describe('sin `?salida=`, la tienda de siempre', () => {
  it('las mismas llamadas y las mismas llaves; ninguna pregunta por una salida', async () => {
    adentro()
    await abrir(`/${SLUG}?app=order`)
    expect(pedidas.map(p => p.ruta).sort()).toEqual(['/ordering/info', '/ordering/menu'])
    expect(pedidas.every(p => !p.headers.Authorization)).toBe(true)
    expect(store().salida).toBeNull()
    await conCarrito()
    expect(Object.keys(sessionStorage).filter(k => k.startsWith('avq_order'))).toEqual([`avq_order_cart:${SLUG}`])
  })

  it('el seguimiento de un pedido no entra a este modo aunque la liga traiga `salida`', async () => {
    adentro()
    await abrir(`/${SLUG}/pedido/${T}?app=order&salida=OK-1`, { tracking: T })
    expect(store().salida).toBeNull()
    expect(a(/salida/)).toEqual([])
  })
})
