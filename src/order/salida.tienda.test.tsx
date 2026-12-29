// La tienda «para mi salida» (hz:a5bfc2b4:D1) de punta a punta: el elemento de verdad, con la barra del navegador, y un SERVIDOR de mentira en
// `fetch`. Se mira lo que ve la clienta, lo que se manda y lo que queda guardado.
import { act, fireEvent, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import pagina from '../../public/index.html?raw'
import '../widget'
import { borrarSesion, documentoNuevoParaPruebas, fijarPagina, guardarSesion, leerSesion, registrarSalida, soltarLaPagina } from '../lib/sesionDeCliente'
import { infoOf, menuOf, product } from './components/testKit'
import { toQuoteItems } from './cart'
import { checkoutOf, nav, salioEnLaTienda, send, submitOrder } from './checkout'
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
let server: Record<'info' | 'salida' | 'menu' | 'quote' | 'orders' | 'desenlace' | 'tracking' | 'cancel' | 'verify' | 'pideNumero' | 'confirmaNumero' | 'cuenta', (p: Peticion) => Respuesta | Promise<Respuesta>>
let pedidas: Peticion[]
const a = (ruta: RegExp) => pedidas.filter(p => ruta.test(p.ruta))
const SHAKE = product({ id: 'p1', name: 'Shake de fresa', price: 100 })

const jwt = (sub: string, v = 1) => `x.${btoa(JSON.stringify({ sub, v }))}.y`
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
/** Con la página hospedada de verdad (el script de `public/index.html`): es ella la que cambia la barra al crear el pedido. */
async function abrirLaPagina(ruta = window.location.pathname + window.location.search) {
  await act(async () => { document.body.innerHTML = '<main id="mount"></main>' })
  documentoNuevoParaPruebas()
  window.history.replaceState({}, '', ruta)
  await act(async () => { new Function(/<script>([\s\S]*?)<\/script>/.exec(pagina)![1])() })
  el = document.querySelector('avoqado-order') as HTMLElement
  await flush()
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
const escribeSuWhatsAppSinCodigo = async () => {
  fireEvent.input(el.shadowRoot!.querySelector('input[type="tel"]')!, { target: { value: '5544422262' } })
  await toca('Enviar código')
}
const escribeSuWhatsApp = async () => {
  await escribeSuWhatsAppSinCodigo()
  await escribeElCodigo()
}
const PEDIR = 'Pedir y pagar al llegar'
const boton = () => ui().getByRole('button', { name: PEDIR }) as HTMLButtonElement
const FRANJA = 'Para tu salida de las 09:00 · Lagree'
const AVISO = 'Tu salida cambió: ahora es a las 10:00. Confirma tu pedido para esa hora.'
/** Lo que se le avisa del envío, en el orden en que se ve. */
const avisos = () => ui().queryAllByRole('alert').map(n => n.querySelector('.avq-o-notice__body')!.textContent)
/** Su clase se mueve y la tienda se entera (un sondeo, o volver a la pestaña). */
const cambiaA = async (salida: string) => {
  server.salida = () => bien(permitido({ salida }))
  await vuelveALaPestana()
}
const guardado = (over = {}) => ({
  guardado: {
    folio: 'W4K7', status: 'GUARDADO', valeHasta: '2026-11-12T03:00:00.000Z', abrimos: null, total: '100.00',
    lines: [{ name: 'Shake de fresa', quantity: 1, note: null, modifiers: [] }], salida: { hora: NUEVE, clase: 'Lagree' }, ...over,
  },
})
/** El mismo pedido, ya cobrándose en la barra. */
const folio = (over = {}) => ({
  orderNumber: 'W1111', status: 'PENDING_ACCEPTANCE', paymentMode: 'PAY_AT_PICKUP', venueName: 'Studio A', venueSlug: SLUG, items: [], total: 100, paid: false,
  estimatedReadyAt: null, acceptDeadlineAt: NUEVE, rejectReason: null, createdAt: NUEVE, canCancel: false, requiresAcceptance: false, ...over,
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
    desenlace: () => bien({ estado: 'CERRADO' }),
    // Cerrada ahora mismo, con tarjeta en línea: nada de eso cuenta para su salida.
    info: () => bien(infoOf({
      venue: { slug: SLUG, name: 'Studio A', timezone: 'America/Mexico_City', currency: 'MXN' },
      status: 'CLOSED', reason: 'OUTSIDE_HOURS', requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true },
    })),
    salida: () => bien(permitido()),
    // La de una salida dice de qué hora es: la de su oferta de ese momento.
    menu: p => bien({ ...menuOf(SHAKE), salida: /salida=/.test(p.ruta) ? (server.salida(p) as any).body?.data?.salida : undefined }),
    quote: () => bien({ ok: true, lines: [{ productId: 'p1', name: 'Shake de fresa', quantity: 1, unitPrice: 100, modifiers: [], note: null, lineTotal: 100, lineIndex: 0 }], subtotal: 100, total: 100, minOrderAmount: 0, issues: [] }),
    orders: () => ({ status: 201, body: { success: true, data: creado } }),
    tracking: () => bien(guardado()),
    cancel: () => { server.tracking = () => bien(guardado({ status: 'CANCELADO' })); return bien(guardado({ status: 'CANCELADO' })) },
    verify: () => ({ status: 200, body: { token: jwt('c1'), customer: cliente(), contactos: [contacto('PHONE')] } }),
    pideNumero: () => ({ status: 200, body: { ok: true } }),
    confirmaNumero: () => ({ status: 200, body: { token: jwt('c1'), customer: cliente(), contactos: [contacto('EMAIL'), contacto('PHONE')] } }),
    cuenta: () => 'sin red',
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const ruta = String(url).replace(/^.*\/venues\/[^/]+/, '')
    const p: Peticion = { ruta, method: init.method ?? 'GET', headers: init.headers as any, body: init.body ? JSON.parse(String(init.body)) : undefined }
    pedidas.push(p)
    const cual = /\/salida\//.test(ruta) ? 'salida' : /\/menu/.test(ruta) ? 'menu' : /\/quote$/.test(ruta) ? 'quote' : /\/orders$/.test(ruta) ? 'orders'
      : /\/orders\/resolve$/.test(ruta) ? 'desenlace'
      : /\/cancel$/.test(ruta) ? 'cancel' : /customer\/phone\/request$/.test(ruta) ? 'pideNumero' : /customer\/phone\/verify$/.test(ruta) ? 'confirmaNumero'
      : /\/orders\//.test(ruta) ? 'tracking' : /ordering\/info$/.test(ruta) ? 'info' : /otp\/verify$/.test(ruta) ? 'verify'
      : /customer\/portal$/.test(ruta) ? 'cuenta' : null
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
      expect(a(/menu/)).toEqual([])
    }

    it('su ficha no tiene número: lo agrega con su sesión, y sigue con su carrito', async () => {
      adentroConCorreo(null)
      sessionStorage.setItem(LLAVE_CARRITO, JSON.stringify([linea]))
      await abrir()
      expect(ui().getByRole('heading', { name: 'Confirma tu WhatsApp' })).toBeTruthy()
      expect(ui().getByText('Es lo que falta para pedir algo para tu salida. El número que confirmes queda en tu cuenta.')).toBeTruthy()
      expect(ui().getAllByRole('button').map(b => b.textContent)).not.toContain('Seguir con correo')
      expect(enFoco()).toBeNull() // al cargar la página no se le quita a nadie
      // Primero, de quién es la reserva; la carta, hasta que confirme.
      expect(a(/salida|menu/).map(p => [p.ruta, p.headers.Authorization])).toEqual([['/ordering/salida/OK-1', `Bearer ${jwt('c1')}`]])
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

    describe('mientras contesta que ese número ya era el suyo, algo cambia en otra pestaña', () => {
      const conRespuestaTardia = async (enLaOtra: () => unknown, vuelve = false) => {
        adentroConCorreo(TEL)
        let llega!: (r: Respuesta) => void
        server.pideNumero = () => new Promise(ok => { llega = ok })
        await abrir()
        await toca('Enviar código')
        enLaOtra()
        if (vuelve) await vuelveALaPestana()
        llega({ status: 400, body: { code: 'CUSTOMER_PHONE_SAME', message: 'x' } })
        await flush()
      }

      it('cerró sesión, o entró otra cuenta: no sale ningún código y se le pide entrar', async () => {
        const salio = () => { borrarSesion(SLUG); registrarSalida(SLUG) }
        const entroOtra = () => guardarSesion(SLUG, { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')], guardadaEn: Date.now() })
        for (const [enLaOtra, queda] of [[salio, undefined], [entroOtra, 'c2']] as const) for (const vuelve of [false, true]) {
          await conRespuestaTardia(enLaOtra, vuelve)
          expect(a(/customer\/phone\/request/)).toHaveLength(1)
          expect(a(/otp\/request/)).toEqual([])
          expect(ui().getByText('Para pedir algo para tu salida. Sin contraseña: te mandamos un código.')).toBeTruthy()
          expect(leerSesion(SLUG)?.customer.id).toBe(queda) // la de la otra cuenta no se toca
          await act(async () => { document.body.innerHTML = '' })
          documentoNuevoParaPruebas()
          localStorage.clear()
          pedidas = []
        }
      })

      it('su sesión sólo se renovó: el código sale y con él sigue', async () => {
        await conRespuestaTardia(() => guardarSesion(SLUG, { ...leerSesion(SLUG)!, token: `${jwt('c1')}-renovada` }))
        expect(a(/otp\/request/).map(p => p.body)).toEqual([{ phone: TEL }])
        await escribeElCodigo()
        expect(ui().getByText(FRANJA)).toBeTruthy()
      })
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

    it('de la primera puerta a ésta, el foco va a su título', async () => {
      server.verify = () => ({ status: 200, body: { token: jwt('c1'), customer: { ...cliente(), phone: null }, contactos: [contacto('EMAIL')] } })
      await abrir()
      await toca('Seguir con correo')
      fireEvent.input(el.shadowRoot!.querySelector('input[type="email"]')!, { target: { value: 'ana@x.mx' } })
      await toca('Enviar código')
      await escribeElCodigo()
      expect(enFoco()).toBe('Confirma tu WhatsApp')
    })

    it('si ya no puede pedir para esa salida, se le dice sin pedirle ningún número', async () => {
      adentroConCorreo(null)
      server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
      await abrir()
      expect(ui().getByRole('button', { name: 'Ver mi pedido' })).toBeTruthy()
      expect(ui().queryByRole('heading', { name: 'Confirma tu WhatsApp' })).toBeNull()
    })
  })

  describe('la reserva es de otra cuenta suya, y aquí tiene abierta la de su correo', () => {
    const TITULO = 'Esa reserva no es de esta cuenta'
    const abrirConLaOtra = async () => {
      sessionStorage.setItem(LLAVE_CARRITO, JSON.stringify([linea]))
      adentroConCorreo(null)
      server.salida = p => (p.headers.Authorization === `Bearer ${jwt('c1')}` ? mal(404, 'SALIDA_NO_ENCONTRADA') : bien(permitido()))
      await abrir()
    }

    it('se le dice antes de pedirle un número: a esa cuenta no se le liga ni se le cambia nada', async () => {
      await abrirConLaOtra()
      expect(ui().getByRole('heading', { name: TITULO })).toBeTruthy()
      expect(ui().getByText('Si reservaste con otra, entra con ella.')).toBeTruthy()
      expect(ui().queryByRole('heading', { name: 'Confirma tu WhatsApp' })).toBeNull()
      expect(a(/customer\/phone|auth|menu/)).toEqual([])
      expect(leerSesion(SLUG)?.token).toBe(jwt('c1'))
      await toca('Ver la tienda')
      expect(window.location.search).toBe('?app=order')
    })

    it('«Entrar con otra cuenta» cierra ésta, y al entrar con la suya sigue con su carrito', async () => {
      await abrirConLaOtra()
      await toca('Entrar con otra cuenta')
      expect(leerSesion(SLUG)).toBeNull()
      expect(ui().getByRole('heading', { name: 'Entra a tu cuenta' })).toBeTruthy()
      expect(enFoco()).toBe('Entra a tu cuenta')
      server.verify = () => ({ status: 200, body: { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')] } })
      await toca('Seguir con WhatsApp')
      await escribeSuWhatsApp()
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(store().cart.value).toEqual([linea])
      expect(a(/customer\/phone/)).toEqual([])
    })
  })

  describe('entró con contraseña: su sesión no probó ningún contacto', () => {
    const PORQUE = 'Entraste con contraseña: para pedir algo para tu salida, entra otra vez con un código.'
    const conContrasena = () => {
      guardarSesion(SLUG, { token: jwt('c1'), customer: cliente(), contactos: [], guardadaEn: Date.now() })
      server.salida = p => (p.headers.Authorization === `Bearer ${jwt('c1')}` && !leerSesion(SLUG)?.contactos.length
        ? mal(401, 'CUSTOMER_AUTH_REQUIRED') : bien(permitido()))
    }

    it('se le dice por qué se le pide otra vez; su sesión no se cierra, y al entrar está su carta', async () => {
      conContrasena()
      await abrir()
      expect(ui().getByText(PORQUE)).toBeTruthy()
      expect(leerSesion(SLUG)?.token).toBe(jwt('c1'))
      await toca('Seguir con WhatsApp')
      await escribeSuWhatsApp()
      expect(ui().getByText(FRANJA)).toBeTruthy()
    })

    it('ninguna entrada de este modo le ofrece una cuenta nueva: la reserva ya es de una', async () => {
      for (const conCuenta of [true, false]) {
        if (conCuenta) conContrasena()
        else localStorage.clear()
        await recargar(`/${SLUG}?app=order&salida=OK-1`)
        server.verify = () => ({ status: 200, body: { fichaNueva: true, pruebaPendiente: 'p' } })
        await toca('Seguir con WhatsApp')
        await escribeSuWhatsApp()
        expect(ui().getByText(/^No encontramos una cuenta con el 55 4442 2262\./)).toBeTruthy()
        expect(ui().queryByRole('button', { name: 'No, es mi primera vez' })).toBeNull()
        await toca('Seguir')
        expect(ui().getByRole('button', { name: 'Seguir con correo' })).toBeTruthy()
      }
    })

    it('si se sabe hasta confirmar su número, igual: con su porqué, el foco en el título y sin que cuente un segundo toque', async () => {
      adentroConCorreo(TEL)
      server.pideNumero = () => ({ status: 401, body: { code: 'CUSTOMER_REAUTH_REQUIRED', message: 'x' } })
      await abrir()
      await toca('Enviar código')
      expect(ui().getByText(PORQUE)).toBeTruthy()
      expect(enFoco()).toBe('Entra a tu cuenta')
      await act(async () => { fireEvent.click(ui().getByRole('button', { name: 'Seguir con WhatsApp' })) }) // el segundo toque de un doble toque
      await flush()
      expect(ui().getByRole('button', { name: 'Seguir con WhatsApp' })).toBeTruthy()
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

  it('…y si vence con una ficha a medio llenar, al entrar está la carta: la ficha no vuelve sin lo que eligió', async () => {
    adentro()
    await abrir()
    await toca(/Shake de fresa/)
    fireEvent.input(ui().getByLabelText('Indicaciones para el negocio'), { target: { value: 'Sin azúcar' } })
    server.salida = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
    await vuelveALaPestana()
    server.salida = () => bien(permitido())
    await toca('Seguir con WhatsApp')
    await escribeSuWhatsApp()
    expect(ui().getByText(FRANJA)).toBeTruthy()
    expect(ui().getByRole('button', { name: /Shake de fresa/ })).toBeTruthy()
    expect(ui().queryByLabelText('Indicaciones para el negocio')).toBeNull()
  })

  it('…la tape la pantalla que la tape', async () => {
    adentro()
    await abrir()
    for (const puerta of ['CARGANDO', 'FALLO', 'ENTRAR', 'REENTRAR', 'AJENA', 'TELEFONO'] as const) {
      await act(async () => { store().productId.value = 'p1' })
      expect(ui().getByLabelText('Indicaciones para el negocio'), puerta).toBeTruthy()
      await act(async () => { store().salida!.puerta.value = puerta })
      await act(async () => { store().salida!.puerta.value = null })
      expect(ui().queryByLabelText('Indicaciones para el negocio'), puerta).toBeNull()
    }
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

  describe('mientras se sabe de quién es la reserva (red lenta)', () => {
    /** La siguiente pregunta por la salida se queda esperando hasta que la prueba la contesta. */
    const detenida = () => {
      let llega!: (r: Respuesta) => void
      const respuesta = new Promise<Respuesta>(ok => { llega = ok })
      server.salida = () => respuesta
      return async (r: Respuesta) => { server.salida = () => r; llega(r); await flush() }
    }
    const cargando = () => ui().queryByText('Cargando…')
    const nadaMas = () => {
      expect(cargando()?.getAttribute('role')).toBe('status')
      expect(el.shadowRoot!.querySelector('.avq-o-head')).toBeTruthy() // la cabecera chica
      expect(el.shadowRoot!.querySelector('.avq-o-hero')).toBeNull()
      expect(texto()).toBe('SAStudio ACargando…')
    }
    /** Su sesión vence con el carrito a la vista. */
    const venceEnElCarrito = async () => {
      adentro()
      await abrir()
      await conCarrito()
      await toca(/Ver pedido/)
      server.salida = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
      await vuelveALaPestana()
    }

    it('entra con su correo por primera vez: «Cargando…», y de ahí a confirmar su WhatsApp', async () => {
      sessionStorage.setItem(LLAVE_CARRITO, JSON.stringify([linea]))
      server.verify = () => ({ status: 200, body: { token: jwt('c1'), customer: { ...cliente(), phone: null }, contactos: [contacto('EMAIL')] } })
      const contesta = detenida()
      await abrir()
      await toca('Seguir con correo')
      fireEvent.input(el.shadowRoot!.querySelector('input[type="email"]')!, { target: { value: 'ana@x.mx' } })
      await toca('Enviar código')
      await escribeElCodigo()
      nadaMas()
      const anunciado = cargando()
      await pasan(5000)
      expect(cargando()).toBe(anunciado) // el mismo renglón: un lector de pantalla lo dice una vez
      expect(enFoco()).toBeNull()
      await contesta(bien(permitido()))
      expect(cargando()).toBeNull()
      expect(enFoco()).toBe('Confirma tu WhatsApp')
      expect(store().cart.value).toEqual([linea])
    })

    it('entra a media compra con una cuenta que no es la dueña: ni el carrito ni la carta asoman antes de decírselo', async () => {
      await venceEnElCarrito()
      const contesta = detenida()
      server.verify = () => ({ status: 200, body: { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')] } })
      await toca('Seguir con WhatsApp')
      await escribeSuWhatsApp()
      nadaMas()
      await contesta(mal(404, 'SALIDA_NO_ENCONTRADA'))
      expect(enFoco()).toBe('Esa reserva no es de esta cuenta')
      expect(store().screen.value).toBe('cart')
      expect(store().cart.value).toEqual([linea])
    })

    it('la pregunta falla a media compra: el error ahí mismo, y «Reintentar» la regresa a su carrito', async () => {
      for (const [falla, dice] of [
        ['sin red', 'Sin conexión. Revisa tu internet y vuelve a intentar.'],
        [mal(503, 'PLAN_CHECK_FAILED'), 'Algo falló de nuestro lado. Intenta de nuevo.'],
      ] as const) {
        await venceEnElCarrito()
        const contesta = detenida()
        await toca('Seguir con WhatsApp')
        await escribeSuWhatsApp()
        await contesta(falla)
        expect(ui().getByText(dice)).toBeTruthy()
        expect(enFoco()).toBe('No pudimos revisar tu salida')
        expect(ui().getByRole('button', { name: 'Ver la tienda' })).toBeTruthy()
        expect(ui().queryByRole('button', { name: /^Continuar/ })).toBeNull()

        const otraVez = detenida()
        await vuelveALaPestana()
        expect(ui().getByText(dice)).toBeTruthy() // preguntar solo no lo tapa…
        await toca('Reintentar')
        nadaMas() // …pero su toque sí se nota
        await otraVez(bien(permitido()))
        expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
        expect(enFoco()).toBe('Tu pedido')
        await pasan(350)
        expect((ui().getByRole('button', { name: /^Continuar/ }) as HTMLButtonElement).disabled).toBe(false)
        expect(store().cart.value).toEqual([linea])
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    })

    it('al abrir con su sesión también, sin mover el foco; ya con la carta, las preguntas siguientes no la tapan', async () => {
      adentro()
      const contesta = detenida()
      await abrir()
      expect(cargando()).toBeTruthy()
      await contesta(bien(permitido()))
      expect(texto()).toContain('Shake de fresa')
      expect(enFoco()).toBeNull()
      const segunda = detenida()
      await vuelveALaPestana()
      expect(texto()).toContain('Shake de fresa')
      expect(ui().getByText(FRANJA)).toBeTruthy()
      await segunda(bien(permitido()))
      detenida()
      await pasan(61_000)
      expect(texto()).toContain('Shake de fresa')
    })

    it('lo que ya se le dijo de su cuenta tampoco se tapa al volver a preguntar, ni si esa pregunta falla', async () => {
      adentro()
      server.salida = () => mal(404, 'SALIDA_NO_ENCONTRADA')
      await abrir()
      const contesta = detenida()
      await vuelveALaPestana()
      expect(ui().getByRole('heading', { name: 'Esa reserva no es de esta cuenta' })).toBeTruthy()
      await contesta('sin red')
      expect(ui().getByRole('heading', { name: 'Esa reserva no es de esta cuenta' })).toBeTruthy()
    })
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
      customer: { name: 'Ana López', phone: TEL, email: 'ana@x.mx' }, channel: 'LINK', modalidad: 'AL_LLEGAR', salidaCodigo: 'OK-1', salidaVista: NUEVE,
    })
    expect(alSalir).toMatchObject({ key: pedido.headers['Idempotency-Key'], body: pedido.body })
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
    expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
    expect(store().cart.value).toEqual([])
    // El último pedido de la tienda (el que ella recuerda) no es éste: su cuenta lo trae.
    expect(localStorage.getItem(`avq_order_last:${SLUG}`)).toBeNull()
  })

  it('la nota para el negocio se escribe en el carrito, no en «Tus datos», y sale con el pedido', async () => {
    adentro()
    await abrir()
    await conCarrito()
    await toca(/Ver pedido/)
    fireEvent.input(ui().getByLabelText('Nota para el negocio'), { target: { value: 'Sin azúcar' } })
    await pasan(350)
    await toca(/^Continuar/)
    await pasan(450)
    expect(ui().queryByLabelText(/Nota para el negocio/)).toBeNull()
    fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
    await flush()
    await toca(PEDIR)
    expect(a(/orders$/).map(p => p.body.note)).toEqual(['Sin azúcar'])
  })

  describe('«Tus datos» ya trae los de su cuenta', () => {
    const nombre = () => (ui().getByLabelText('Nombre') as HTMLInputElement).value
    const correo = () => (ui().getByLabelText('Correo (opcional)') as HTMLInputElement).value
    const escribe = (campo: string, value: string) => act(async () => { fireEvent.input(ui().getByLabelText(campo), { target: { value } }) })
    const aTusDatos = async () => {
      if (store().screen.value === 'menu') await toca(/Ver pedido/)
      await pasan(350)
      await toca(/^Continuar/)
      await pasan(450)
    }
    const deCuenta = (sub: string, over: object) =>
      guardarSesion(SLUG, { token: jwt(sub), customer: { ...cliente(sub), ...over }, contactos: [contacto('PHONE')], guardadaEn: Date.now() })

    it('nombre, apellido y correo; sólo falta la casilla', async () => {
      deCuenta('c1', { firstName: 'Ana Lucía', lastName: 'Reyes' })
      await abrir()
      await conCarrito()
      await aTusDatos()
      expect([nombre(), correo()]).toEqual(['Ana Lucía Reyes', 'ana@x.mx'])
      expect(boton().disabled).toBe(true)
      expect(ui().getByText('Acepta el aviso de privacidad para continuar.')).toBeTruthy()
      fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
      await flush()
      await toca(PEDIR)
      expect(a(/orders$/)[0].body.customer).toEqual({ name: 'Ana Lucía Reyes', phone: TEL, email: 'ana@x.mx' })
    })

    it('lo que su cuenta no trae se queda vacío', async () => {
      deCuenta('c1', { firstName: null, lastName: null, email: null })
      await abrir()
      await conCarrito()
      await aTusDatos()
      expect([nombre(), correo()]).toEqual(['', ''])
      expect(ui().getByText('Escribe tu nombre (de 2 a 80 caracteres).')).toBeTruthy()
    })

    it('lo que ella cambia o borra se queda así al ir al carrito y volver', async () => {
      adentro()
      await abrir()
      await conCarrito()
      await aTusDatos()
      await escribe('Nombre', 'Lucía')
      await escribe('Correo (opcional)', '')
      await toca('Volver al pedido')
      await aTusDatos()
      expect([nombre(), correo()]).toEqual(['Lucía', ''])
    })

    it('si entra otra cuenta, son los de ella: nada de la anterior, haya salido, vencido su sesión o cambiado en otra pestaña', async () => {
      const deBea = { token: jwt('c2'), customer: { ...cliente('c2'), firstName: 'Bea', email: null }, contactos: [contacto('PHONE')] }
      for (const como of ['salió', 'venció', 'otra pestaña']) {
        server.salida = () => bien(permitido())
        adentro()
        await abrir()
        await conCarrito()
        await aTusDatos()
        await escribe('Nombre', 'Ana la de antes')
        if (como === 'otra pestaña') {
          guardarSesion(SLUG, { ...deBea, guardadaEn: Date.now() })
          fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
          await flush()
          await toca(PEDIR) // con lo de Ana a la vista no sale nada: su sesión ya no es la guardada
        } else {
          server.salida = () => (como === 'salió' ? mal(404, 'SALIDA_NO_ENCONTRADA') : mal(401, 'CUSTOMER_TOKEN_INVALID'))
          await vuelveALaPestana()
          if (como === 'salió') await toca('Entrar con otra cuenta')
        }
        server.salida = () => bien(permitido())
        server.verify = () => ({ status: 200, body: deBea })
        await toca('Seguir con WhatsApp')
        fireEvent.input(el.shadowRoot!.querySelector('input[type="tel"]')!, { target: { value: '5544422262' } })
        await toca('Enviar código')
        await escribeElCodigo()
        await aTusDatos()
        expect([nombre(), correo()], como).toEqual(['Bea', ''])
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
      expect(a(/orders$/)).toEqual([])
    })
  })

  describe('la oferta y la carta se piden a la vez (red lenta)', () => {
    const detenidas = () => {
      const llega: Record<string, (r: Respuesta) => void> = {}
      for (const ruta of ['salida', 'menu'] as const) {
        const respuesta = new Promise<Respuesta>(ok => { llega[ruta] = ok })
        server[ruta] = () => respuesta
      }
      return async (ruta: 'salida' | 'menu', r: Respuesta) => { llega[ruta](r); await flush() }
    }
    const conLaCarta = () => bien(menuOf(SHAKE))
    beforeEach(() => { adentro() })

    it('espera una sola vez; si la oferta llega antes, «Cargando…» debajo de la franja', async () => {
      const contesta = detenidas()
      await abrir()
      expect(a(/salida\/|menu/)).toHaveLength(2)
      await contesta('salida', bien(permitido()))
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(ui().getByText('Cargando…').getAttribute('role')).toBe('status')
      await contesta('menu', conLaCarta())
      expect(ui().queryByText('Cargando…')).toBeNull()
      expect(texto()).toContain('Shake de fresa')
      expect(a(/salida\/|menu/)).toHaveLength(2)
    })

    it('si la carta llega antes, no se enseña hasta saber que puede pedir; y si no puede, nunca', async () => {
      for (const [oferta, dice] of [
        [bien(permitido()), FRANJA],
        [bien(no('LLENO')), 'La barra ya está llena para tu salida. Puedes pedir directo ahí.'],
        [mal(404, 'SALIDA_NO_ENCONTRADA'), 'Esa reserva no es de esta cuenta'],
      ] as const) {
        const contesta = detenidas()
        await abrir()
        await contesta('menu', oferta.status === 404 ? oferta : conLaCarta())
        expect(texto()).toBe('Cargando…')
        await contesta('salida', oferta)
        expect(ui().getByText(dice)).toBeTruthy()
        expect(texto().includes('Shake de fresa')).toBe(dice === FRANJA)
        expect(ui().queryByText('Cargando…')).toBeNull()
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    })

    it('si la carta falla: el error con «Reintentar», que se nota al tocarlo', async () => {
      const contesta = detenidas()
      await abrir()
      await contesta('menu', 'sin red')
      await contesta('salida', bien(permitido()))
      expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
      expect(ui().getByRole('button', { name: 'Ver la tienda' })).toBeTruthy()
      const otraVez = detenidas()
      await toca('Reintentar')
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(ui().getByText('Cargando…')).toBeTruthy()
      await otraVez('salida', bien(permitido()))
      await otraVez('menu', conLaCarta())
      expect(texto()).toContain('Shake de fresa')
    })

    it('con la reserva de otra cuenta, o si la oferta falla, las preguntas siguientes no vuelven a pedir la carta', async () => {
      for (const oferta of [mal(404, 'SALIDA_NO_ENCONTRADA'), mal(500, 'X')]) {
        server.salida = () => oferta
        server.menu = () => oferta
        await abrir()
        pedidas = []
        await vuelveALaPestana()
        await vuelveALaPestana()
        expect([a(/salida\//).length, a(/menu/).length]).toEqual([2, 0])
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    })

    it('si sólo falló la ficha del negocio, «Reintentar» dice «Cargando…»: nunca una página vacía', async () => {
      const laFicha = server.info
      server.info = () => mal(429, 'RATE_LIMITED')
      await abrir()
      let llega!: (r: Respuesta) => void
      server.info = () => new Promise<Respuesta>(ok => { llega = ok })
      await toca('Reintentar')
      expect(ui().getByText('Cargando…').getAttribute('role')).toBe('status')
      llega(await laFicha({} as Peticion))
      await flush()
      expect(texto()).toContain('Shake de fresa')
    })
  })

  describe('la carta es de la hora que dice la franja', () => {
    const DE_LAS_9 = product({ id: 'p9', name: 'Avena de las 9', price: 80 })
    const carta = (salida: string, ...productos: (typeof SHAKE)[]) => bien({ ...menuOf(...productos), salida })
    const pedidasDeCadaUna = () => [a(/salida\//).length, a(/menu/).length]
    beforeEach(() => { adentro() })

    it('la clase se movió entre una y otra: se piden otra vez las dos, y la de antes nunca se enseña', async () => {
      server.salida = () => bien(permitido({ salida: DIEZ }))
      let llega!: (r: Respuesta) => void
      const cartas = [carta(NUEVE, DE_LAS_9), new Promise<Respuesta>(ok => { llega = ok })]
      server.menu = () => cartas.shift()!
      await abrir()
      expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
      expect(texto()).not.toContain('Avena de las 9')
      expect(ui().getByText('Cargando…')).toBeTruthy()
      llega(carta(DIEZ, SHAKE))
      await flush()
      expect(texto()).toContain('Shake de fresa')
      expect(pedidasDeCadaUna()).toEqual([2, 2])
      expect(avisos()).toEqual([])
    })

    it('al revés, la oferta era la de antes: quedan la franja y la carta de ahora, y se le avisa', async () => {
      const ofertas = [NUEVE]
      server.salida = () => bien(permitido({ salida: ofertas.shift() ?? DIEZ }))
      server.menu = () => carta(DIEZ, SHAKE)
      await abrir()
      expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
      expect(texto()).toContain('Shake de fresa')
      expect(avisos()).toEqual([AVISO])
      expect(pedidasDeCadaUna()).toEqual([2, 2])
    })

    it('un SERVIDOR que nunca coincide: dos cartas por vuelta y «Reintentar»; la de otra hora nunca se enseña', async () => {
      server.menu = () => carta(DIEZ, SHAKE)
      await abrir()
      for (const cuantas of [2, 4]) {
        expect(texto()).not.toContain('Shake de fresa')
        expect(ui().getByText('No pudimos cargar la tienda.')).toBeTruthy()
        expect(ui().getByRole('button', { name: 'Reintentar' })).toBeTruthy()
        expect(pedidasDeCadaUna()).toEqual([cuantas, cuantas])
        await pasan(61_000)
      }
      server.menu = () => carta(NUEVE, SHAKE)
      await pasan(61_000)
      expect(texto()).toContain('Shake de fresa')
    })

    describe('cambia la hora con la carta de antes a la vista: ya no se puede agregar de ella', () => {
      const cargando = () => {
        expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
        expect(texto()).not.toMatch(/Avena|Shake|Agregar|Reintentar/)
        expect(ui().getByText('Cargando…')).toBeTruthy()
        expect(avisos()).toEqual([AVISO])
        expect(store().cart.value).toEqual([linea])
      }
      const conLaDeLas9 = async () => {
        server.menu = () => carta(NUEVE, DE_LAS_9, SHAKE)
        await abrir()
        await conCarrito()
        expect(texto()).toContain('Avena de las 9')
      }

      it('mientras llega la nueva: la franja y «Cargando…», también tras un tropiezo o con una ficha abierta, que no vuelve sin lo que eligió', async () => {
        await conLaDeLas9()
        await toca(/Shake de fresa/)
        const enSuFicha = { name: /^Agregar \$/ }
        expect(ui().getByRole('button', enSuFicha)).toBeTruthy()
        server.salida = () => 'sin red'
        await vuelveALaPestana()
        expect(ui().getByText('Sin conexión; reintentando…')).toBeTruthy()
        let llega!: (r: Respuesta) => void
        server.menu = () => new Promise(ok => { llega = ok })
        await cambiaA(DIEZ)
        cargando()
        llega(carta(DIEZ, SHAKE))
        await flush()
        expect(texto()).toContain('Shake de fresa')
        expect(ui().queryByRole('button', enSuFicha)).toBeNull()
        expect(ui().getByRole('button', { name: /Ver pedido/ })).toBeTruthy()
      })

      it('si la nueva falla: «Reintentar», que no parpadea en cada vuelta; llega al tocarlo o sola', async () => {
        for (const llega of [() => toca('Reintentar'), () => pasan(61_000)]) {
          server.salida = () => bien(permitido())
          await conLaDeLas9()
          server.menu = () => 'sin red'
          await cambiaA(DIEZ)
          const conReintentar = () => {
            expect(texto()).not.toMatch(/Avena|Agregar|Cargando/)
            expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
            expect(ui().getByRole('button', { name: 'Reintentar' })).toBeTruthy()
            expect(store().cart.value).toEqual([linea])
          }
          conReintentar()
          let contesta!: (r: Respuesta) => void
          server.menu = () => new Promise(ok => { contesta = ok })
          await pasan(61_000)
          conReintentar()
          contesta('sin red')
          await flush()
          server.menu = () => carta(DIEZ, SHAKE)
          await llega()
          expect(texto()).toContain('Shake de fresa')
          await act(async () => { document.body.innerHTML = '' })
          documentoNuevoParaPruebas()
          sessionStorage.clear()
        }
      })

      it('la nueva falla y la hora regresa a la de antes: sale su carta, no «Cargando…» para siempre', async () => {
        await conLaDeLas9()
        server.menu = () => 'sin red'
        await cambiaA(DIEZ)
        server.menu = () => carta(NUEVE, DE_LAS_9)
        await cambiaA(NUEVE)
        expect(ui().getByText(FRANJA)).toBeTruthy()
        expect(texto()).toContain('Avena de las 9')
      })

      it('lo supo al pedir (SALIDA_CAMBIO): de «Tus datos» a su carrito y a la carta, igual', async () => {
        await conLaDeLas9()
        await hastaTusDatos()
        server.orders = () => {
          server.salida = () => bien(permitido({ salida: DIEZ }))
          return mal(409, 'SALIDA_CAMBIO', 'x', { final: true, details: permitido({ salida: DIEZ }) })
        }
        let llega!: (r: Respuesta) => void
        server.menu = () => new Promise(ok => { llega = ok })
        await toca(PEDIR)
        await toca('Volver al pedido')
        await toca('Volver al menú')
        cargando()
        llega(carta(DIEZ, SHAKE))
        await flush()
        expect(texto()).toContain('Shake de fresa')
      })
    })

    it('una carta sin nada que vender se vuelve a pedir en cada vuelta; con productos, ya no', async () => {
      server.menu = () => carta(NUEVE)
      await abrir()
      expect(texto()).not.toContain('Shake de fresa')
      server.menu = () => carta(NUEVE, SHAKE)
      await pasan(61_000)
      expect(texto()).toContain('Shake de fresa')
      await pasan(61_000)
      expect(pedidasDeCadaUna()).toEqual([3, 2])
    })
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
    expect(a(/orders$/)[0].body.customer).toEqual({ name: 'Ana López', phone: otro.valor, email: 'ana@x.mx' })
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

  it('todo cubierto ($0): del carrito al seguimiento nunca le pide pagar; que le diga su folio a la barra', async () => {
    const SIN_PAGO = 'Dile tu folio a la barra al llegar'
    server.quote = () => bien({ ok: true, lines: [{ productId: 'p1', name: 'Shake de fresa', quantity: 1, unitPrice: 0, modifiers: [], note: null, lineTotal: 0, lineIndex: 0, conPaquete: { unidades: 1, quedan: 9 } }], subtotal: 0, total: 0, minOrderAmount: 0, issues: [] })
    server.orders = () => ({ status: 201, body: { success: true, data: { ...creado, total: '0.00' } } })
    server.tracking = () => bien(guardado({ total: '0.00' }))
    adentro()
    await abrir()
    expect(ui().getByText('Paga en la barra al llegar, antes de tu clase.')).toBeTruthy() // en la carta todavía no se sabe qué va a pedir
    await conCarrito()
    await toca(/Ver pedido/)
    await pasan(350)
    expect(ui().getByText(SIN_PAGO)).toBeTruthy()
    expect(texto().replace('Pagarlo aparte', '')).not.toMatch(/pag[aou]/i)
    // Vuelve a cotizar: la franja no brinca a «Paga…» y de regreso.
    await toca(/^Más/)
    expect(ui().getByText(SIN_PAGO)).toBeTruthy()
    await pasan(350)
    await toca(/^Continuar/)
    await pasan(450)
    fireEvent.input(ui().getByLabelText('Nombre'), { target: { value: 'Ana López' } })
    fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
    await flush()
    expect(ui().getByText(SIN_PAGO)).toBeTruthy()
    expect(ui().getByText('No tienes que pagar nada')).toBeTruthy()
    expect(texto().replace('No tienes que pagar nada', '')).not.toMatch(/pag[aou]/i)
    await toca(/^Confirmar pedido/)
    expect(a(/orders$/)[0].body).toMatchObject({ modalidad: 'AL_LLEGAR', paymentMode: 'PAY_AT_PICKUP', expectedTotal: '0.00' })
    expect(ui().getByText(SIN_PAGO)).toBeTruthy()
    expect(texto()).not.toMatch(/pag[aou]/i)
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
    await cambiaA(DIEZ)
    expect(avisos()).toEqual(['Your class time changed: it now ends at 10:00 AM. Confirm your order for that time.'])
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

  it('su seguimiento dice la hora aunque falle la información de la tienda, y en la zona del negocio', async () => {
    server.info = () => mal(429, 'RATE_LIMITED')
    for (const [venueTimezone, dice] of [
      ['America/Mexico_City', 'Apuntado para tu salida de las 09:00'],
      ['America/Tijuana', 'Apuntado para tu salida de las 07:00'],
      [undefined, 'Apuntado para tu salida'], // un SERVIDOR que no la manda: sin hora, nunca la de otra zona
    ] as const) {
      server.tracking = () => bien(guardado({ venueTimezone }))
      await abrir(`/${SLUG}/pedido/${T}?app=order`, { tracking: T })
      expect(ui().getByText(dice)).toBeTruthy()
      await act(async () => { document.body.innerHTML = '' })
      documentoNuevoParaPruebas()
    }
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

  describe('la barra del navegador, con la página de verdad', () => {
    const barra = () => [window.location.pathname, Object.fromEntries(new URLSearchParams(window.location.search))]
    const enSuSalida = () => expect(barra()).toEqual([`/${SLUG}`, { app: 'order', locale: 'es', salida: 'OK-1' }])
    const pideYCancela = async () => {
      adentro()
      await abrirLaPagina(`/${SLUG}?app=order&salida=OK-1&locale=es`)
      await hastaTusDatos()
      await toca(PEDIR)
      expect(barra()).toEqual([`/${SLUG}/pedido/${T}`, { app: 'order', locale: 'es' }])
      await toca('Cancelar pedido')
      await toca('Sí, cancelar')
      await toca('Pedir algo más')
    }

    it('canceló y va a pedir otro: vuelve a la liga de su salida', async () => {
      await pideYCancela()
      expect(ui().getByText(FRANJA)).toBeTruthy()
      enSuSalida()
    })

    it('…y si se pierde la respuesta del segundo y recarga, sigue en su salida con «Reintentar» del SEGUNDO', async () => {
      await pideYCancela()
      await conCarrito()
      await toca(/Ver pedido/)
      await pasan(350)
      await toca(/^Continuar/)
      server.orders = () => 'sin red'
      await toca(PEDIR)
      await abrirLaPagina()
      enSuSalida()
      expect(ui().getByText(FRANJA)).toBeTruthy()
      await toca('Reintentar')
      const llaves = a(/orders$/).map(p => p.headers['Idempotency-Key'])
      expect(llaves).toHaveLength(3)
      expect(llaves[2]).toBe(llaves[1])
      expect(llaves[1]).not.toBe(llaves[0])
    })

    // La liga del seguimiento no trae el código de su reserva (se comparte, y con él se hace el check-in): lo recuerda este navegador.
    describe('el seguimiento abierto aparte (recargó, u otra pestaña): si lo canceló, «Pedir algo más» la regresa a su salida', () => {
      const salida = { hora: NUEVE, clase: 'Lagree' }
      beforeEach(() => { vi.spyOn(nav, 'assign').mockImplementation(() => {}) })
      afterEach(() => { vi.mocked(nav.assign).mockRestore() })
      const pide = async () => {
        adentro()
        await abrirLaPagina(`/${SLUG}?app=order&salida=OK-1&locale=es`)
        await hastaTusDatos()
        await toca(PEDIR)
      }
      const recargaElSeguimiento = async () => {
        await abrirLaPagina()
        expect(barra()).toEqual([`/${SLUG}/pedido/${T}`, { app: 'order', locale: 'es' }])
        expect(store().salida).toBeNull()
      }
      const cancela = async () => {
        await toca('Cancelar pedido')
        await toca('Sí, cancelar')
      }
      const aSuSalida = () => expect(vi.mocked(nav.assign).mock.calls).toEqual([[`${window.location.origin}/${SLUG}?app=order&locale=es&salida=OK-1`]])
      const enLaTiendaNormal = () => {
        expect(nav.assign).not.toHaveBeenCalled()
        expect(store().salida).toBeNull()
        expect(store().screen.value).toBe('menu')
        expect(texto()).toMatch(/Cerrado/)
      }
      /** Sin el atajo: sus clases, que las trae el SERVIDOR, y qué hacer ahí. */
      const aMiCuenta = () => {
        expect(nav.assign).not.toHaveBeenCalled()
        expect(store().screen.value).toBe('cuenta')
        expect(store().trackingToken.value).toBeNull()
        expect(ui().getByText('Para pedir otra vez, busca tu clase y toca «Pedir».')).toBeTruthy()
      }
      /** Sin ninguna lectura no se sabe si ya lo pagó: no se le ofrece pedir otro (hz:be9ff982:D1). */
      const sinPedirMas = () => {
        expect(ui().getByText('Si ya pagaste, no pagues otra vez: esta página se actualiza sola.')).toBeTruthy()
        expect(ui().queryByRole('button', { name: 'Pedir algo más' })).toBeNull()
      }
      const OTRO = 'O'.repeat(32)
      /** Con su salida de las 9 abierta, abre desde «Mi cuenta» su pedido para la clase de las 10. */
      const abreElDeOtraClase = async (lee: Respuesta = bien(guardado({ folio: 'X9Z1', salida: { hora: DIEZ, clase: 'Yoga' } }))) => {
        adentro()
        server.cuenta = () => ({ status: 200, body: {
          customer: cliente(), credits: { purchases: [] },
          reservations: { past: [], upcoming: [{
            confirmationCode: 'OK-2', cancelSecret: 's-2', startsAt: NUEVE, endsAt: DIEZ, status: 'CONFIRMED', product: { name: 'Yoga' },
          }] },
          apuntados: [{ trackingToken: OTRO, folio: 'X9Z1', total: 100, salida: { hora: DIEZ, clase: 'Yoga' } }],
        } })
        server.tracking = () => lee
        await abrirLaPagina(`/${SLUG}?app=order&salida=OK-1&locale=es`)
        await conCarrito()
        await toca('Mi cuenta')
        await toca(/^X9Z1/)
        expect(store().trackingToken.value).toBe(OTRO)
      }

      it('recarga, lo cancela y va a pedir otro: su carta, y el nuevo sale para esa salida', async () => {
        await pide()
        await recargaElSeguimiento()
        await cancela()
        await toca('Pedir algo más')
        aSuSalida()
        const { pathname, search } = new URL(vi.mocked(nav.assign).mock.calls[0][0])
        await abrirLaPagina(pathname + search)
        expect(ui().getByText(FRANJA)).toBeTruthy()
        await hastaTusDatos()
        await toca(PEDIR)
        expect(a(/orders$/)).toHaveLength(2)
        expect(a(/orders$/)[1].body).toMatchObject({ modalidad: 'AL_LLEGAR', salidaCodigo: 'OK-1', salidaVista: NUEVE })
      })

      it('ya venía cancelado al cargar, apuntado o ya cobrándose; o la cuenta nació mientras lo cancelaba', async () => {
        await pide()
        // Esa cuenta contesta sólo `{status}`, y la relectura puede fallar.
        server.cancel = () => { server.tracking = () => 'sin red'; return bien({ status: 'CANCELLED_BY_CUSTOMER' }) }
        for (const cancelado of [guardado({ status: 'CANCELADO' }), folio({ status: 'CANCELLED_BY_CUSTOMER', salida }), null]) {
          server.tracking = () => bien(cancelado ?? guardado())
          await recargaElSeguimiento()
          if (!cancelado) await cancela()
          await toca('Pedir algo más')
          aSuSalida()
          vi.mocked(nav.assign).mockClear()
        }
      })

      it('ya se está cobrando y lo cancela: lo que contestó el SERVIDOR se ve aunque falle la lectura siguiente', async () => {
        const cobrandose = (over = {}) => bien(folio({ canCancel: true, salida, ...over }))
        const loCancela = async (contesta: Respuesta, luego: Respuesta) => {
          server.cancel = () => { server.tracking = () => luego; return contesta }
          await toca('Cancelar mi pedido')
          await toca('Sí, cancelar')
        }
        await pide()
        // Con su hora de pagar ya muy pasada no se vuelve a leer: el «Sin conexión…» se quedaría para siempre. Si no, se sigue leyendo y se quita solo.
        for (const [falla, acceptDeadlineAt, avisa] of [
          ['sin red', NUEVE, /Sin conexión: te enseñamos/], [mal(503, 'X'), NUEVE, /No pudimos actualizar/],
          ['sin red', '2026-11-11T10:00:00.000Z', null], [mal(503, 'X'), '2026-11-11T10:00:00.000Z', null],
        ] as const) {
          server.tracking = () => cobrandose({ acceptDeadlineAt })
          await recargaElSeguimiento()
          expect(texto()).toContain('Pasa a pagar en caja')
          await loCancela(bien({ status: 'CANCELLED_BY_CUSTOMER' }), falla)
          for (const ms of [0, 125_000]) {
            await pasan(ms)
            expect(texto()).toContain('Cancelaste tu pedido.')
            expect(texto()).not.toMatch(/Pasa a pagar|Se cancela solo/)
            if (avisa) expect(texto()).toMatch(avisa)
            else expect(texto()).not.toMatch(/Sin conexión|No pudimos/)
            expect(ui().queryByRole('button', { name: 'Cancelar mi pedido' })).toBeNull()
          }
          server.tracking = () => cobrandose({ acceptDeadlineAt, status: 'CANCELLED_BY_CUSTOMER', canCancel: false })
          await pasan(10_000)
          expect(texto()).toContain('Cancelaste tu pedido.')
          expect(texto()).not.toMatch(/Sin conexión|No pudimos/)
          await toca('Pedir algo más')
          aSuSalida()
          vi.mocked(nav.assign).mockClear()
        }
        // Sin respuesta no se sabe: como siempre, hasta la siguiente lectura buena.
        server.tracking = () => cobrandose()
        await recargaElSeguimiento()
        await loCancela('sin red', 'sin red')
        expect(texto()).toContain('Pasa a pagar en caja')
        expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
        server.tracking = () => cobrandose({ status: 'CANCELLED_BY_CUSTOMER', canCancel: false })
        await pasan(10_000)
        expect(texto()).toContain('Cancelaste tu pedido.')
        // Uno de la tienda normal: igual (hz:16b4e757:D4).
        server.tracking = () => cobrandose({ salida: undefined })
        await recargaElSeguimiento()
        await loCancela(bien({ status: 'CANCELLED_BY_CUSTOMER' }), 'sin red')
        expect(texto()).toContain('Cancelaste tu pedido.')
        expect(texto()).not.toContain('Pasa a pagar en caja')
        server.tracking = () => bien(folio({ status: 'REJECTED', paymentMode: 'CARD_ONLINE', cardStatus: 'RELEASED' }))
        await recargaElSeguimiento()
        server.tracking = () => 'sin red'
        await vuelveALaPestana()
        expect(ui().getByText('Sin conexión; reintentando…')).toBeTruthy()
      })

      it('lo abre desde «Mi cuenta» en la tienda normal: también', async () => {
        await pide()
        server.tracking = () => bien(guardado({ status: 'CANCELADO' }))
        await abrirLaPagina(`/${SLUG}?app=order&locale=es`)
        await act(async () => { store().trackingToken.value = T; store().go('tracking') })
        await flush()
        await toca('Pedir algo más')
        aSuSalida()
      })

      it('la respuesta llegó cuando su sesión ya se había cerrado en otra pestaña: también lo recuerda', async () => {
        adentro()
        await abrirLaPagina(`/${SLUG}?app=order&salida=OK-1&locale=es`)
        await hastaTusDatos()
        let llega!: (r: Respuesta) => void
        server.orders = () => new Promise(ok => { llega = ok })
        await toca(PEDIR)
        await act(async () => soltarLaPagina(SLUG, 'pedidos', undefined, () => loadSession(SLUG)))
        llega({ status: 201, body: { success: true, data: creado } })
        await flush()
        server.tracking = () => bien(guardado({ status: 'CANCELADO' }))
        await abrirLaPagina(`/${SLUG}/pedido/${T}?app=order&locale=es`)
        await toca('Pedir algo más')
        aSuSalida()
      })

      it('se perdió la respuesta, o pidió en otro celular: desde que lo ve en su salida («Ver mi pedido») también lo recuerda', async () => {
        adentro()
        server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
        await abrirLaPagina(`/${SLUG}?app=order&salida=OK-1&locale=es`)
        await toca('Ver mi pedido')
        enSuSalida() // verlo no cambia la barra: recargar aquí la deja en su salida
        server.tracking = () => bien(guardado({ status: 'CANCELADO' }))
        await abrirLaPagina(`/${SLUG}/pedido/${T}?app=order&locale=es`) // más tarde, por la liga de su pedido
        await toca('Pedir algo más')
        aSuSalida()
      })

      it('desde su salida abre en «Mi cuenta» el de otra clase: de ése no guarda nada', async () => {
        await abreElDeOtraClase()
        expect(store().screen.value).toBe('tracking')
        expect(localStorage.getItem(`avq_order_salidas:${SLUG}`)).toBeNull()
      })

      it('sigue vivo: lo demás es de la tienda normal', async () => {
        await pide()
        await recargaElSeguimiento()
        await toca('Pedir algo más')
        enLaTiendaNormal()
      })

      it('en otro navegador: «Mi cuenta», y le dice qué hacer ahí', async () => {
        await pide()
        localStorage.clear()
        adentro()
        await recargaElSeguimiento()
        await cancela()
        await toca('Pedir algo más')
        aMiCuenta()
      })

      it('su clase ya no está en pie (el seguimiento llega sin su salida): también a su salida, que le dice por qué no', async () => {
        await pide()
        server.tracking = () => bien(guardado({ status: 'CANCELADO', salida: undefined }))
        await recargaElSeguimiento()
        await toca('Pedir algo más')
        aSuSalida()
      })

      describe('con la salida de otra clase abierta', () => {
        it('cancela el de las 10: a la salida de las 10, nunca a la carta de las 9', async () => {
          localStorage.setItem(`avq_order_salidas:${SLUG}`, JSON.stringify([{ trackingToken: OTRO, codigo: 'OK-2' }]))
          await abreElDeOtraClase()
          await cancela()
          await toca('Pedir algo más')
          expect(vi.mocked(nav.assign).mock.calls).toEqual([[`${window.location.origin}/${SLUG}?app=order&salida=OK-2&locale=es`]])
          expect(store().screen.value).toBe('tracking')
        })

        it('…sin el atajo, a «Mi cuenta», con esa clase y su «Pedir»; la de las 9 sigue abierta, con su carrito', async () => {
          await abreElDeOtraClase()
          await cancela()
          await toca('Pedir algo más')
          aMiCuenta()
          expect(ui().getByRole('link', { name: 'Pedir' }).getAttribute('href')).toMatch(/\?salida=OK-2$/)
          enSuSalida()
          await toca('Volver al menú')
          expect(ui().getByText(FRANJA)).toBeTruthy()
          expect(store().cart.value).toEqual([linea])
        })

        it('ni la primera lectura llega: espera; si ya no existe, a la suya; sin el atajo no se sabe cuál es, y va a «Mi cuenta», nunca a la carta de las 9', async () => {
          for (const falla of ['sin red', mal(503, 'X'), mal(404, 'ORDER_NOT_FOUND')] as const) for (const conAtajo of [true, false]) {
            if (conAtajo) localStorage.setItem(`avq_order_salidas:${SLUG}`, JSON.stringify([{ trackingToken: OTRO, codigo: 'OK-2' }]))
            await abreElDeOtraClase(falla)
            if (falla === 'sin red' || falla.status !== 404) {
              sinPedirMas()
              server.tracking = () => mal(404, 'ORDER_NOT_FOUND')
              await pasan(10_000)
            }
            await toca('Pedir algo más')
            if (conAtajo) {
              expect(vi.mocked(nav.assign).mock.calls).toEqual([[`${window.location.origin}/${SLUG}?app=order&salida=OK-2&locale=es`]])
              expect(store().screen.value).toBe('tracking')
            } else {
              aMiCuenta()
              enSuSalida()
            }
            vi.mocked(nav.assign).mockClear()
            localStorage.clear()
            sessionStorage.clear()
          }
        })

        it('en la tienda normal: si la primera lectura no llega, espera; en cuanto llega, al menú', async () => {
          for (const falla of ['sin red', mal(503, 'X')] as const) {
            server.tracking = () => falla
            await abrirLaPagina(`/${SLUG}/pedido/${OTRO}?app=order&locale=es`)
            sinPedirMas()
            server.tracking = () => bien(folio())
            await pasan(10_000)
            await toca('Pedir algo más')
            enLaTiendaNormal()
            expect(store().notice.value).toBeNull()
          }
        })

        it('uno normal, también cancelado: sigue en la carta de las 9', async () => {
          await abreElDeOtraClase()
          server.tracking = () => bien(folio({ status: 'CANCELLED_BY_CUSTOMER' }))
          await pasan(60_000)
          expect(ui().getByText('Cancelaste tu pedido.')).toBeTruthy()
          await toca('Pedir algo más')
          expect(nav.assign).not.toHaveBeenCalled()
          expect(store().screen.value).toBe('menu')
          expect(ui().getByText(FRANJA)).toBeTruthy()
        })
      })

      describe('no se sabe si se canceló', () => {
        const masBoton = () => ui().getByRole('button', { name: 'Pedir algo más' }) as HTMLButtonElement

        it('mientras dice «Cancelando…», no se toca', async () => {
          await pide()
          let llega!: (r: Respuesta) => void
          server.cancel = () => new Promise(ok => { llega = ok })
          expect(masBoton().disabled).toBe(false)
          await cancela()
          expect(ui().getByRole('button', { name: 'Cancelando…' })).toBeTruthy()
          expect(masBoton().disabled).toBe(true)
          llega(bien(guardado({ status: 'CANCELADO' })))
          await flush()
          expect(masBoton().disabled).toBe(false)
        })

        it('se perdió la respuesta, falló el SERVIDOR o ya había cambiado: a su salida; sin el atajo, a «Mi cuenta»', async () => {
          for (const falla of ['sin red', mal(500, 'X'), mal(409, 'ORDER_STATE_CHANGED')] as const) for (const conAtajo of [true, false]) {
            server.tracking = () => bien(guardado())
            await pide()
            if (!conAtajo) localStorage.removeItem(`avq_order_salidas:${SLUG}`)
            await recargaElSeguimiento()
            server.cancel = () => { server.tracking = () => 'sin red'; return falla }
            await cancela()
            await toca('Pedir algo más')
            if (conAtajo) aSuSalida()
            else aMiCuenta()
            vi.mocked(nav.assign).mockClear()
            localStorage.clear()
            sessionStorage.clear()
          }
        })

        it('…hasta que su seguimiento se vuelve a leer: si sigue vivo, lo demás es de la tienda normal', async () => {
          await pide()
          server.cancel = () => { server.tracking = () => 'sin red'; return 'sin red' }
          await cancela()
          server.tracking = () => bien(guardado())
          await pasan(60_000)
          await toca('Pedir algo más')
          enLaTiendaNormal()
        })

        it('…y una lectura que salió antes de cancelar no cuenta', async () => {
          await pide()
          await recargaElSeguimiento()
          let llega!: (r: Respuesta) => void
          server.tracking = () => new Promise(ok => { llega = ok })
          await pasan(60_000)
          server.cancel = () => 'sin red'
          await cancela()
          server.tracking = () => 'sin red'
          llega(bien(guardado()))
          await flush()
          await toca('Pedir algo más')
          aSuSalida()
        })

        it('lo canceló en otro celular y esta pestaña vuelve sin red: una lectura que falla no dice que sigue vivo', async () => {
          await pide()
          for (const falla of ['sin red', mal(503, 'X')] as const) {
            server.tracking = () => bien(guardado())
            await recargaElSeguimiento()
            server.tracking = () => falla
            await vuelveALaPestana()
            await toca('Pedir algo más')
            aSuSalida()
            vi.mocked(nav.assign).mockClear()
          }
        })

        it('se perdió la respuesta y la relectura: lo dice, sin afirmar que sigue apuntado, hasta la siguiente lectura buena', async () => {
          for (const acaba of ['CANCELADO', 'GUARDADO'] as const) {
            server.tracking = () => bien(guardado())
            await pide()
            expect(texto()).toMatch(/Apuntado para tu salida/)
            server.cancel = () => { server.tracking = () => 'sin red'; return 'sin red' }
            await cancela()
            const dice = ui().getAllByRole('status').find(x => /Estamos revisando si se canceló\./.test(x.textContent!))!
            expect(dice.textContent).toBe('Tu pedido W4K7Estamos revisando si se canceló.Se actualiza solo en cuanto haya conexión.')
            expect(texto()).toContain('1 × Shake de fresa') // si no se canceló, los necesita
            expect(texto()).toContain('Total estimado $100')
            expect(texto()).not.toMatch(/Apuntado|Paga en la barra/)
            expect(ui().queryByRole('button', { name: 'Cancelar pedido' })).toBeNull()
            expect(ui().getByText('Sin conexión; reintentando…')).toBeTruthy()
            expect(texto()).not.toContain('Revisa tu internet')
            server.tracking = () => bien(guardado({ status: acaba }))
            await pasan(10_000)
            expect(texto()).not.toMatch(/Estamos revisando|Se actualiza solo|Sin conexión/)
            if (acaba === 'CANCELADO') expect(ui().getByText('Pedido cancelado. No se cobró nada.')).toBeTruthy()
            else expect(texto()).toMatch(/Apuntado para tu salida.*Paga en la barra/)
            expect(!!ui().queryByRole('button', { name: 'Cancelar pedido' }), acaba).toBe(acaba === 'GUARDADO')
            localStorage.clear()
            sessionStorage.clear()
          }
        })

        it('vence mientras lo cancela, y se pierden la respuesta y la relectura: no se sabe, y va a su salida', async () => {
          await pide()
          await recargaElSeguimiento()
          let falla!: (r: Respuesta) => void
          server.cancel = () => new Promise(ok => { falla = ok })
          await cancela()
          server.tracking = () => bien(guardado({ status: 'VENCIDO' }))
          await pasan(60_000)
          server.tracking = () => 'sin red'
          falla('sin red')
          await flush()
          expect(texto()).toMatch(/Estamos revisando si se canceló/)
          await toca('Pedir algo más')
          aSuSalida()
        })

        it('ni la primera lectura del seguimiento llega: espera; en cuanto dice que se canceló, a su salida', async () => {
          await pide()
          server.tracking = () => 'sin red'
          await recargaElSeguimiento()
          sinPedirMas()
          server.tracking = () => bien(guardado({ status: 'CANCELADO' }))
          await pasan(10_000)
          await toca('Pedir algo más')
          aSuSalida()
        })

        it('el SERVIDOR ya no lo encuentra (404), al abrirlo o después de haberlo visto: a su salida', async () => {
          await pide()
          for (const visto of [false, true]) {
            server.tracking = () => (visto ? bien(guardado()) : mal(404, 'ORDER_NOT_FOUND'))
            await recargaElSeguimiento()
            server.tracking = () => mal(404, 'ORDER_NOT_FOUND')
            await pasan(60_000)
            expect(texto()).not.toContain('W4K7')
            await toca('Pedir algo más')
            aSuSalida()
            vi.mocked(nav.assign).mockClear()
          }
        })
      })
    })
  })

  it('desde «Mi cuenta» abre otro pedido y «Pedir algo más» la regresa a su salida, con su carrito; con uno de una salida, a la tienda normal', async () => {
    const abreElPedido = async (respuesta: unknown) => {
      server.tracking = () => bien(respuesta)
      await act(async () => { store().trackingToken.value = T; store().go('tracking') }) // lo que hace «Mi cuenta» al tocar un pedido
      await flush()
      await toca('Pedir algo más')
    }
    adentro()
    await abrir()
    await conCarrito()
    for (const otro of [folio(), guardado({ salida: undefined })]) {
      await abreElPedido(otro)
      expect(store().salida?.codigo).toBe('OK-1')
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(store().cart.value).toEqual([linea])
      expect(window.location.search).toBe('?app=order&salida=OK-1')
    }
    await abreElPedido(folio({ salida: { hora: NUEVE, clase: 'Lagree' } })) // el suyo, ya cobrándose en la barra
    expect(store().salida).toBeNull()
    expect(window.location.search).toBe('?app=order')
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
    expect(store().menu.value).toBeNull()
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
  const ONCE = '2026-11-11T17:00:00.000Z'
  const cambioElPrecio = () =>
    mal(409, 'PRICE_CHANGED', 'x', { final: true, details: { quote: { ok: true, lines: [], subtotal: 120, total: 120, minOrderAmount: 0, issues: [] } } })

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

  it('cambió la hora y luego se cerró: queda sólo la razón; si vuelve a poderse, el aviso también', async () => {
    await alPedir()
    await cambiaA(DIEZ)
    server.salida = () => bien(no('LLENO'))
    await vuelveALaPestana()
    expect(ui().getByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toBeTruthy()
    expect(avisos()).toEqual([])
    await cambiaA(DIEZ)
    expect(avisos()).toEqual([AVISO])
  })

  it('si vuelve a cambiar, el aviso sigue y dice la última hora', async () => {
    adentro()
    await abrir()
    await conCarrito()
    await toca(/Ver pedido/)
    await cambiaA(DIEZ)
    await toca('Volver al menú')
    expect(avisos()).toEqual([AVISO])
    await cambiaA(ONCE)
    expect(ui().getByText('Para tu salida de las 11:00 · Lagree')).toBeTruthy()
    expect(avisos()).toEqual(['Tu salida cambió: ahora es a las 11:00. Confirma tu pedido para esa hora.'])
  })

  it('cambia con la carta abierta y el carrito vacío: sale en cada pantalla, también junto al botón, hasta que pide con la hora nueva', async () => {
    adentro()
    await abrir()
    await cambiaA(DIEZ)
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    expect(avisos()).toEqual([AVISO])
    await conCarrito()
    expect(avisos()).toEqual([AVISO])
    await toca(/Ver pedido/)
    expect(avisos()).toEqual([AVISO])
    await toca('Volver al menú')
    await hastaTusDatos()
    expect(avisos()).toEqual([AVISO])
    expect(boton().closest('.avq-o-confirm')!.textContent).toContain(AVISO)
    await toca(PEDIR)
    expect(a(/orders$/)[0].body).toMatchObject({ salidaVista: DIEZ })
    await toca('Cancelar pedido')
    await toca('Sí, cancelar')
    await toca('Pedir algo más')
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    expect(avisos()).toEqual([])
  })

  it('sigue ahí si su sesión vence y vuelve a entrar, con su WhatsApp o con su correo; «Cerrar sesión» se lo lleva', async () => {
    const { verify } = server
    const entra = async (con: string) => {
      server.salida = () => bien(permitido({ salida: DIEZ }))
      server.verify = con !== 'correo' ? verify
        : () => ({ status: 200, body: { token: jwt('c1'), customer: { ...cliente(), phone: null }, contactos: [contacto('EMAIL')] } })
      if (con === 'correo') {
        await toca('Seguir con correo')
        fireEvent.input(el.shadowRoot!.querySelector('input[type="email"]')!, { target: { value: 'ana@x.mx' } })
        await toca('Enviar código')
        await escribeElCodigo()
      } else await toca('Seguir con WhatsApp')
      await escribeSuWhatsApp()
      expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
    }
    for (const con of ['WhatsApp', 'correo', 'Cerrar sesión']) {
      server.salida = () => bien(permitido())
      adentro()
      await abrir()
      await conCarrito()
      await toca(/Ver pedido/)
      await cambiaA(DIEZ)
      if (con === 'Cerrar sesión') await act(async () => salioEnLaTienda(store()))
      else {
        server.salida = () => mal(401, 'CUSTOMER_AUTH_REQUIRED')
        await vuelveALaPestana()
      }
      await entra(con)
      expect(avisos(), con).toEqual(con === 'Cerrar sesión' ? [] : [AVISO])
      await act(async () => { document.body.innerHTML = '' })
      documentoNuevoParaPruebas()
    }
  })

  it('la pregunta que se hizo con la hora de antes se va; la que llega después sale con el aviso, que va primero', async () => {
    await alPedir()
    server.orders = cambioElPrecio
    await toca(PEDIR)
    expect(avisos()).toEqual([expect.stringMatching(/^El precio cambió/)])
    await cambiaA(DIEZ)
    expect(avisos()).toEqual([AVISO])

    let llega!: (r: Respuesta) => void
    server.orders = () => new Promise(ok => { llega = ok })
    await toca(PEDIR)
    await cambiaA(ONCE)
    expect(avisos()).toEqual([]) // mientras se manda, nada
    llega(cambioElPrecio())
    await flush()
    expect(avisos()).toEqual([expect.stringMatching(/^Tu salida cambió: ahora es a las 11:00/), expect.stringMatching(/^El precio cambió/)])
  })

  it('«El precio cambió» no se puede confirmar con la oferta cerrada, se haya cerrado antes o después de saberlo', async () => {
    for (const antes of [true, false]) {
      server.salida = () => bien(permitido())
      await alPedir()
      if (antes) {
        let llega!: (r: Respuesta) => void
        server.orders = () => new Promise(ok => { llega = ok })
        await toca(PEDIR)
        server.salida = () => bien(no('LLENO'))
        await vuelveALaPestana()
        llega(cambioElPrecio())
        await flush()
      } else {
        server.orders = cambioElPrecio
        await toca(PEDIR)
        expect(ui().getByRole('button', { name: 'Confirmar' })).toBeTruthy()
        server.salida = () => bien(no('LLENO'))
        await vuelveALaPestana()
      }
      expect(ui().getByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toBeTruthy()
      expect(ui().queryByRole('button', { name: 'Confirmar' })).toBeNull()
      expect(store().cart.value).toEqual([linea])
      await act(async () => { document.body.innerHTML = '' })
    }
    expect(a(/orders$/)).toHaveLength(2)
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
    for (const hora of [DIEZ, ONCE]) { // y otra vez si vuelve a cambiar
      await pasan(450)
      await cambiaA(hora)
      expect(avisos()).toHaveLength(1)
      await act(async () => { fireEvent.click(boton()) })
      await flush()
      expect(a(/orders$/)).toEqual([])
    }
    await toca(PEDIR)
    expect(a(/orders$/)[0].body).toMatchObject({ salidaVista: ONCE })
  })

  it('con un pedido sin resolver, el cambio de hora no tapa «Reintentar»', async () => {
    await alPedir()
    server.orders = () => 'sin red'
    await toca(PEDIR)
    await cambiaA(DIEZ)
    expect(ui().queryByText(AVISO)).toBeNull()
    server.orders = () => ({ status: 200, body: { success: true, data: { ...creado, replay: true } } })
    await toca('Reintentar')
    const [primero, segundo] = a(/orders$/)
    expect(segundo.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
    expect(segundo.body).toEqual(primero.body)
  })

  it('…y si ése se resuelve sin crearse, el aviso sale, y luego lo que dijo el SERVIDOR', async () => {
    await alPedir()
    server.orders = () => 'sin red'
    await toca(PEDIR)
    await cambiaA(DIEZ)
    server.orders = () => mal(409, 'TOO_MANY_UNPAID_FOLIOS', 'x', { final: true })
    await toca('Reintentar')
    expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
    expect(avisos()).toEqual([AVISO, 'Hay muchos pedidos esperando pago. Pide directo en caja.'])
  })

  it('volver con la misma hora no avisa; si ahora es mañana, lo dice', async () => {
    adentro()
    await abrir()
    await vuelveALaPestana()
    expect(avisos()).toEqual([])
    await cambiaA('2026-11-12T16:00:00.000Z')
    expect(avisos()).toEqual(['Tu salida cambió: ahora es mañana a las 10:00. Confirma tu pedido para esa hora.'])
  })

  // La hora con que llenó su carrito se guarda con él, y sólo cambia cuando pide.
  describe('…o cambió con la página cerrada: se compara con la hora con que llenó su carrito', () => {
    const recargaALas = async (salida: string, ruta?: string) => {
      server.salida = () => bien(permitido({ salida }))
      await recargar(ruta)
    }
    const conSuCarrito = async () => {
      adentro()
      await abrir()
      expect(avisos()).toEqual([]) // la primera vez no hay con qué comparar
      await conCarrito()
    }

    it('al volver, el aviso con la hora de ahora y su carrito; recargar no lo quita, pedir con esa hora sí', async () => {
      await conSuCarrito()
      for (const vez of ['al volver', 'recargó con el aviso a la vista']) {
        await recargaALas(DIEZ)
        expect(avisos(), vez).toEqual([AVISO])
        expect(store().cart.value).toEqual([linea])
      }
      await hastaTusDatos()
      expect(avisos()).toEqual([AVISO])
      await toca(PEDIR)
      expect(a(/orders$/).map(p => p.body.salidaVista)).toEqual([DIEZ])
      await recargaALas(DIEZ)
      expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
      expect(avisos()).toEqual([])
    })

    it('el SERVIDOR contestó SALIDA_CAMBIO y recarga: sigue ahí', async () => {
      await alPedir()
      server.orders = () => {
        server.salida = () => bien(permitido({ salida: DIEZ }))
        return mal(409, 'SALIDA_CAMBIO', 'x', { final: true, details: permitido({ salida: DIEZ }) })
      }
      await toca(PEDIR)
      expect(avisos()).toEqual([AVISO])
      await recargaALas(DIEZ)
      expect(avisos()).toEqual([AVISO])
      expect(store().cart.value).toEqual([linea])
    })

    it('con la misma hora, nada; y otra de sus salidas no hereda la de ésta', async () => {
      await conSuCarrito()
      await recargaALas(NUEVE)
      expect(avisos()).toEqual([])
      await recargaALas(DIEZ, `/${SLUG}?app=order&salida=OK-2`)
      expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
      expect(avisos()).toEqual([])
    })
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
    expect(ui().getByText(AVISO)).toBeTruthy()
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
    expect(ui().getByText(AVISO)).toBeTruthy()
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    await pasan(350)
    server.orders = () => ({ status: 201, body: { success: true, data: creado } })
    await toca(/^Continuar/)
    await toca(PEDIR)
    expect(a(/orders$/).slice(-1)[0].body).toMatchObject({ salidaVista: DIEZ })
    expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
  })

  it('SALIDA_CAMBIO al reintentar tras recargar, con la hora nueva ya en la franja: también se le dice', async () => {
    server.orders = () => 'sin red'
    await pedir()
    server.salida = () => bien(permitido({ salida: DIEZ }))
    await recargar()
    expect(ui().getByText('Para tu salida de las 10:00 · Lagree')).toBeTruthy()
    rechaza('SALIDA_CAMBIO', permitido({ salida: DIEZ }))
    await toca('Reintentar')
    expect(avisos()).toEqual([AVISO])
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

  describe('…y la información de la tienda falla: la franja sale igual', () => {
    const LLENA = 'La barra ya está llena para tu salida. Puedes pedir directo ahí.'
    beforeEach(() => { adentro() })

    it('ya pidió: «Ver mi pedido», y abre su seguimiento', async () => {
      server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
      for (const falla of [mal(403, 'PLAN_REQUIRED'), mal(429, 'RATE_LIMITED'), 'sin red'] as const) {
        server.info = () => falla
        await recargarLimpio()
        expect(ui().getByText('Ya pediste para esta salida.')).toBeTruthy()
        expect(ui().queryByRole('button', { name: 'Reintentar' })).toBeNull()
        await toca('Ver mi pedido')
        expect(texto()).toContain('W4K7')
      }
    })

    it('se llenó: su texto, y sigue preguntando: con lugar otra vez, su carta', async () => {
      const laFicha = server.info
      server.info = () => mal(429, 'RATE_LIMITED')
      server.salida = () => bien(no('LLENO'))
      await abrir()
      expect(ui().getByText(LLENA)).toBeTruthy()
      server.info = laFicha
      server.salida = () => bien(permitido())
      await pasan(61_000)
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(texto()).toContain('Shake de fresa')
    })

    it('se supo con la tienda bien, y después falla lo que sea: se queda, haya visto la carta o no', async () => {
      for (const oferta of [no('LLENO'), permitido()]) {
        server.salida = () => bien(oferta)
        await recargarLimpio()
        server.salida = () => bien(no('LLENO'))
        await vuelveALaPestana()
        for (const falla of [mal(403, 'PLAN_REQUIRED'), mal(404, 'VENUE_NOT_FOUND'), 'sin red'] as const) {
          server.salida = () => falla
          await vuelveALaPestana()
          expect(ui().getByText(LLENA)).toBeTruthy()
        }
      }
    })
  })

  const esAjena = () => {
    expect(ui().getByRole('heading', { name: 'Esa reserva no es de esta cuenta' })).toBeTruthy()
    expect(ui().getByRole('button', { name: 'Entrar con otra cuenta' })).toBeTruthy()
    expect(ui().getByRole('button', { name: 'Ver la tienda' })).toBeTruthy()
    expect(texto()).not.toMatch(/Tu pedido|Tus datos|Shake de fresa/)
  }

  it('la reserva no es de esta cuenta, con su WhatsApp ya probado: el mismo trato, y «Ver la tienda» quita `?salida=`', async () => {
    adentro()
    for (const respuesta of [mal(404, 'SALIDA_NO_ENCONTRADA'), mal(400, 'VALIDATION_ERROR')]) {
      server.salida = () => respuesta // una liga mal copiada (400) dice lo mismo
      await recargarLimpio()
      esAjena()
      expect(window.location.search).toBe('?app=order&salida=OK-1') // recargar conserva el modo
    }
    await toca('Ver la tienda')
    expect(window.location.search).toBe('?app=order')
    expect(store().salida).toBeNull()
    expect(texto()).toContain('Shake de fresa') // la carta de siempre
  })

  it('…y si se sabe hasta el pedido (404 sin `final`), también tras el código: la llave no se suelta, y con la cuenta dueña sigue en su carrito', async () => {
    for (const conCodigo of [false, true]) {
      server.salida = () => bien(permitido())
      server.orders = () => mal(404, 'SALIDA_NO_ENCONTRADA')
      if (conCodigo) {
        server.orders = () => mal(401, 'PHONE_VERIFICATION_REQUIRED')
        await pedir()
        server.orders = () => mal(404, 'SALIDA_NO_ENCONTRADA')
        await escribeElCodigo()
      } else await pedir()
      esAjena()
      expect(sessionStorage.getItem(LLAVE_INTENTO)).not.toBeNull()
      await toca('Entrar con otra cuenta')
      server.verify = () => ({ status: 200, body: { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')] } })
      await toca('Seguir con WhatsApp')
      fireEvent.input(el.shadowRoot!.querySelector('input[type="tel"]')!, { target: { value: '5544422262' } })
      await toca('Enviar código')
      await escribeElCodigo()
      expect(ui().getByText(FRANJA)).toBeTruthy()
      expect(ui().getByRole('heading', { name: 'Tu pedido' })).toBeTruthy()
      expect(store().cart.value).toEqual([linea])
      await act(async () => { document.body.innerHTML = '' })
      documentoNuevoParaPruebas()
      server.verify = () => ({ status: 200, body: { token: jwt('c1'), customer: cliente(), contactos: [contacto('PHONE')] } })
    }
  })
})

describe('nunca dos pedidos', () => {
  const pideSinRed = async () => {
    pedidas = []
    sessionStorage.clear()
    adentro()
    await abrir()
    await hastaTusDatos()
    server.orders = () => 'sin red'
    await toca(PEDIR)
  }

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

  // Mientras la oferta diga que sí, «Reintentar» se queda: la primera prueba de este grupo.
  describe('quedó sin respuesta y el SERVIDOR ya dice que para esa salida no se puede: el intento se suelta', () => {
    const yaPediste = () => { server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T })) }
    const sinIntento = () => {
      expect(texto()).not.toMatch(/Reintentar|no se confirmó|Sin conexión/)
      expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
      expect(localStorage.getItem(`avq_card_attempt:${SLUG}`)).toBeNull() // el compartido entre pestañas
    }
    const soloVerMiPedido = () => {
      expect(ui().getByText('Ya pediste para esta salida.')).toBeTruthy()
      expect(ui().getByRole('button', { name: 'Ver mi pedido' })).toBeTruthy()
      sinIntento()
    }
    /** De su carrito, que se quedó, a pedir lo mismo: es otro pedido, con otra llave. */
    const pideLoMismo = async () => {
      server.orders = () => ({ status: 201, body: { success: true, data: creado } })
      await pasan(350)
      await toca(/^Continuar/)
      await toca(PEDIR)
      expect(a(/orders$/)).toHaveLength(2)
      const [primero, segundo] = a(/orders$/)
      expect(segundo.body).toEqual(primero.body)
      expect(segundo.headers['Idempotency-Key']).not.toBe(primero.headers['Idempotency-Key'])
    }

    it('ya había pedido: sólo «Ver mi pedido», al recargar o sin recargar', async () => {
      for (const seEntera of [() => recargar(), () => pasan(61_000)]) {
        server.salida = () => bien(permitido())
        await pideSinRed()
        expect(ui().getByRole('button', { name: 'Reintentar' })).toBeTruthy()
        yaPediste()
        await seEntera()
        soloVerMiPedido()
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    })

    it('se supo con el envío en camino: espera su respuesta, y si se pierde, igual', async () => {
      adentro()
      await abrir()
      await hastaTusDatos()
      let llega!: (r: Respuesta) => void
      server.orders = () => new Promise(ok => { llega = ok })
      await toca(PEDIR)
      yaPediste()
      await vuelveALaPestana()
      expect(sessionStorage.getItem(LLAVE_INTENTO)).not.toBeNull()
      server.salida = () => 'sin red' // y volver a preguntar tampoco se puede: vale lo que ya se sabía
      llega('sin red')
      await flush()
      soloVerMiPedido()
    })

    it('lo ve, lo cancela y pide lo mismo: otra llave, nunca la del cancelado', async () => {
      await pideSinRed()
      yaPediste()
      await vuelveALaPestana()
      await toca('Ver mi pedido')
      await toca('Cancelar pedido')
      await toca('Sí, cancelar')
      server.salida = () => bien(permitido())
      await toca('Pedir algo más')
      await toca(/Ver pedido/)
      await pideLoMismo()
    })

    it('se llenó: sólo su texto; si se libera un lugar y pide lo mismo, otra llave', async () => {
      await pideSinRed()
      server.salida = () => bien(no('LLENO'))
      await vuelveALaPestana()
      expect(ui().getByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toBeTruthy()
      sinIntento()
      server.salida = () => bien(permitido())
      await vuelveALaPestana()
      await pideLoMismo()
    })
  })

  it('en otra pestaña lo cancela y arma lo mismo: otra llave (con la primera, el SERVIDOR le contestaría el cancelado)', async () => {
    await pideSinRed()
    await act(async () => { document.body.innerHTML = '' })
    documentoNuevoParaPruebas()
    sessionStorage.clear() // la otra pestaña
    server.orders = () => ({ status: 201, body: { success: true, data: creado } })
    await abrir()
    await hastaTusDatos()
    await toca(PEDIR)
    const [primero, segundo] = a(/orders$/)
    expect(segundo.body).toEqual(primero.body)
    expect(segundo.headers['Idempotency-Key']).not.toBe(primero.headers['Idempotency-Key'])
  })

  describe('quedó sin respuesta y ella cambia lo que mandaría: «Pedir» manda lo que ve, con otra llave', () => {
    const reintentar = () => ui().queryByRole('button', { name: 'Reintentar' })
    const alCarrito = () => toca('Volver al pedido')
    const aTusDatos = async () => {
      await pasan(350)
      if (store().screen.value === 'cart') await toca(/^Continuar/)
    }
    const escribe = async (campo: string, value: string) => {
      const donde = ui().getByLabelText(campo) as HTMLInputElement
      expect(donde.readOnly, campo).toBe(false)
      fireEvent.input(donde, { target: { value } })
      await flush()
    }
    const PREMIO = { premio: { id: 'pr1', etiqueta: 'Café gratis' }, puntos: null, cupon: false }
    const cambios: Record<string, [cambia: () => Promise<void>, sale: object]> = {
      'otra cantidad': [
        async () => { await alCarrito(); await toca('Más Shake de fresa') },
        { items: [expect.objectContaining({ productId: 'p1', quantity: 2 })] },
      ],
      'otro producto en su lugar': [
        async () => {
          await alCarrito()
          await toca('Quitar Shake de fresa')
          await act(async () => { store().cart.value = [{ ...linea, lineId: 'l2', note: 'Sin azúcar' }] })
          if (store().screen.value !== 'cart') await toca(/Ver pedido/)
        },
        { items: [expect.objectContaining({ productId: 'p1', quantity: 1, note: 'Sin azúcar' })] },
      ],
      'una nota, que se escribe en el carrito': [
        async () => { await alCarrito(); await escribe('Nota para el negocio', 'Sin azúcar') },
        { note: 'Sin azúcar' },
      ],
      'su nombre': [() => escribe('Nombre', 'Ana Lopez'), { customer: { name: 'Ana Lopez', phone: TEL, email: 'ana@x.mx' } }],
      'su correo': [() => escribe('Correo (opcional)', 'otra@x.mx'), { customer: { name: 'Ana López', phone: TEL, email: 'otra@x.mx' } }],
      'un beneficio': [async () => { await alCarrito(); await pasan(350); await toca('Sí') }, { beneficios: { premioId: 'pr1' } }],
    }
    const abreConTodo = async () => {
      pedidas = []
      sessionStorage.clear()
      const { quote } = server
      server.quote = p => { const r: any = quote(p); r.body.data.oferta = PREMIO; return r }
      adentro()
      await abrir()
      await hastaTusDatos()
    }
    const saleLoNuevo = async (sale: object, como: string) => {
      expect(reintentar(), como).toBeNull()
      expect(texto(), como).not.toContain('no se confirmó')
      expect(sessionStorage.getItem(LLAVE_INTENTO), como).toBeNull()
      server.orders = () => ({ status: 201, body: { success: true, data: creado } })
      await aTusDatos()
      expect(boton().disabled, como).toBe(false)
      await toca(PEDIR)
      const [primero, segundo] = a(/orders$/)
      expect(segundo.body, como).toEqual({ ...primero.body, ...sale })
      expect(segundo.headers['Idempotency-Key'], como).not.toBe(primero.headers['Idempotency-Key'])
      expect(ui().getByText('Apuntado para tu salida de las 09:00'), como).toBeTruthy()
    }
    const otraVez = async () => {
      await act(async () => { document.body.innerHTML = '' })
      documentoNuevoParaPruebas()
    }

    it('un producto, la nota, su nombre, su correo o un beneficio', async () => {
      const { quote } = server
      for (const [como, [cambia, sale]] of Object.entries(cambios)) {
        Object.assign(server, { quote, orders: () => 'sin red' })
        await abreConTodo()
        await toca(PEDIR)
        expect(reintentar(), como).toBeTruthy()
        expect(boton().disabled, como).toBe(true)
        await cambia()
        // Lo que falló se queda dicho (un cambio en el carrito sí se lo lleva, como siempre).
        if (store().screen.value === 'details') expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.'), como).toBeTruthy()
        await saleLoNuevo(sale, como)
        await otraVez()
      }
    })

    it('…también si lo cambia con el envío en camino y su respuesta se pierde: se le dice, y pide lo nuevo', async () => {
      const { quote } = server
      for (const [como, [cambia, sale]] of Object.entries(cambios)) {
        let llega!: (r: Respuesta) => void
        Object.assign(server, { quote, orders: () => new Promise(ok => { llega = ok }) })
        await abreConTodo()
        await toca(PEDIR)
        await cambia()
        expect(sessionStorage.getItem(LLAVE_INTENTO), como).not.toBeNull() // en camino no se suelta: manda su respuesta
        llega('sin red')
        await flush()
        expect(ui().getByText('Sin conexión. Revisa tu internet y vuelve a intentar.'), como).toBeTruthy()
        await saleLoNuevo(sale, como)
        await otraVez()
      }
    })

    const subeElPrecio = (details = {}) => {
      const { quote } = server
      server.orders = () => {
        server.quote = p => { const r: any = quote(p); Object.assign(r.body.data, { subtotal: 120, total: 120 }); return r }
        return mal(409, 'PRICE_CHANGED', 'x', { final: true, details: { quote: { ok: true, lines: [], subtotal: 120, total: 120, minOrderAmount: 0, issues: [] }, ...details } })
      }
    }
    const confirmar = () => ui().queryByRole('button', { name: 'Confirmar' })

    it('…y con «El precio cambió» a la vista: la pregunta se va, y «Pedir» manda lo que ve con el total nuevo', async () => {
      const { quote } = server
      for (const [como, [cambia, sale]] of Object.entries(cambios)) {
        server.quote = quote
        await abreConTodo()
        subeElPrecio()
        await toca(PEDIR)
        expect(confirmar(), como).toBeTruthy()
        await cambia()
        expect(confirmar(), como).toBeNull()
        await saleLoNuevo({ ...sale, expectedTotal: '120.00' }, como)
        await otraVez()
      }
    })

    it('…pero que el SERVIDOR le quite un beneficio no es cosa suya: la pregunta se queda, y «Confirmar» lo manda sin él', async () => {
      await abreConTodo()
      await act(async () => { checkoutOf(store()).eleccion.value = { premioId: 'pr1' } })
      subeElPrecio({ descartados: ['PREMIO'] })
      await toca(PEDIR)
      server.orders = () => ({ status: 201, body: { success: true, data: creado } })
      await toca('Confirmar $120')
      const [primero, segundo] = a(/orders$/)
      expect(primero.body.beneficios).toEqual({ premioId: 'pr1' })
      expect(segundo.body.beneficios).toBeUndefined()
    })

    it('recarga con uno que llevaba nota y cambia sólo su nombre: sale con su nota', async () => {
      await abreConTodo()
      await alCarrito()
      await escribe('Nota para el negocio', 'Sin azúcar')
      await aTusDatos()
      server.orders = () => 'sin red'
      await toca(PEDIR)
      await recargar()
      await toca(/Ver pedido/)
      expect((ui().getByLabelText('Nota para el negocio') as HTMLTextAreaElement).value).toBe('Sin azúcar')
      await aTusDatos()
      await escribe('Nombre', 'Ana Lopez')
      await pasan(450)
      fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
      await saleLoNuevo({ customer: expect.objectContaining({ name: 'Ana Lopez' }) }, 'recargó')
      expect(a(/orders$/)[1].body.note).toBe('Sin azúcar')
    })

    describe('…y recarga con el envío todavía en camino', () => {
      let llega!: (r: Respuesta) => void
      /** Pide 2, cambia (o no) su carrito con el envío en camino, y recarga. */
      const pideDosYRecarga = async (cambia?: () => Promise<void>) => {
        server.orders = () => new Promise(ok => { llega = ok })
        await abreConTodo()
        await cambios['otra cantidad'][0]()
        await aTusDatos()
        await toca(PEDIR)
        expect(a(/orders$/)[0].body.items).toEqual([expect.objectContaining({ quantity: 2 })])
        await cambia?.()
        await recargar()
      }
      const quitaUno = async () => { await alCarrito(); await toca('Menos Shake de fresa') }
      const quitaTodo = async () => { await quitaUno(); await toca('Quitar Shake de fresa') }
      const elAnteriorSePierde = async () => { llega('sin red'); await flush() }

      it('quitó uno, o lo quitó y lo agregó con otra indicación: sale lo que ve, con otra llave', async () => {
        const { quote } = server
        const quita: Record<string, [() => Promise<void>, object]> = {
          'quitó uno': [quitaUno, { items: [{ productId: 'p1', quantity: 1, modifiers: [] }] }],
          'otra indicación': [
            async () => { await quitaTodo(); await act(async () => { store().cart.value = [{ ...linea, lineId: 'l2', quantity: 2, note: 'Sin azúcar' }] }) },
            { items: [{ productId: 'p1', quantity: 2, modifiers: [], note: 'Sin azúcar' }] },
          ],
        }
        for (const [como, [cambia, sale]] of Object.entries(quita)) {
          server.quote = quote
          await pideDosYRecarga(cambia)
          expect(reintentar(), como).toBeNull()
          expect(sessionStorage.getItem(LLAVE_INTENTO), como).toBeNull()
          await elAnteriorSePierde()
          await toca(/Ver pedido/)
          await aTusDatos()
          await pasan(450)
          fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad'))
          await saleLoNuevo({ ...sale, customer: expect.objectContaining({ phone: TEL }) }, como)
          await otraVez()
        }
      })

      it('vació el carrito: ya no hay nada que reintentar', async () => {
        await pideDosYRecarga(quitaTodo)
        expect(store().cart.value).toEqual([])
        expect(reintentar()).toBeNull()
        expect(texto()).not.toContain('no se confirmó')
        expect(sessionStorage.getItem(LLAVE_INTENTO)).toBeNull()
      })

      it('no cambió nada: «Reintentar» sigue, con la MISMA llave y el mismo cuerpo, las veces que falle', async () => {
        await pideDosYRecarga()
        await elAnteriorSePierde()
        server.orders = () => 'sin red'
        await toca('Reintentar')
        await toca('Reintentar')
        const [primero, ...otros] = a(/orders$/)
        expect(otros).toHaveLength(2)
        for (const otro of otros) {
          expect(otro.body).toEqual(primero.body)
          expect(otro.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
        }
        expect(reintentar()).toBeTruthy()
      })
    })

    it('…y si la respuesta sí llega, ése es su pedido', async () => {
      let llega!: (r: Respuesta) => void
      server.orders = () => new Promise(ok => { llega = ok })
      await abreConTodo()
      await toca(PEDIR)
      await escribe('Nombre', 'Ana Lopez')
      llega({ status: 201, body: { success: true, data: creado } })
      await flush()
      expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
      expect(a(/orders$/)).toHaveLength(1)
    })

    it('el anterior sí había llegado: el SERVIDOR lo dice, y sólo queda «Ver mi pedido»', async () => {
      await pideSinRed()
      await escribe('Nombre', 'Ana Lopez')
      server.orders = () => mal(409, 'SALIDA_YA_PEDISTE', 'x', { final: true, details: no('YA_PEDISTE', { trackingToken: T }) })
      server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
      await toca(PEDIR)
      expect(ui().getByText('Ya pediste para esta salida.')).toBeTruthy()
      expect(ui().getByRole('button', { name: 'Ver mi pedido' })).toBeTruthy()
      expect(reintentar()).toBeNull()
      expect(store().cart.value).toEqual([linea])
    })

    it('recarga y «Tus datos» se llena con los de su cuenta: eso no lo cambió ella, «Reintentar» sigue con el mismo', async () => {
      await pideSinRed()
      await recargar()
      await toca(/Ver pedido/)
      await pasan(350)
      await toca(/^Continuar/)
      expect((ui().getByLabelText('Nombre') as HTMLInputElement).value).toBe('Ana')
      server.orders = () => ({ status: 200, body: { success: true, data: { ...creado, replay: true } } })
      await toca('Reintentar')
      const [primero, segundo] = a(/orders$/)
      expect(segundo.body).toEqual(primero.body)
      expect(segundo.headers['Idempotency-Key']).toBe(primero.headers['Idempotency-Key'])
    })

    it('en la tienda normal no hay «Reintentar» (hz:16b4e757:D4): se averigua cómo terminó y «Pedir» manda otro, con lo que ve', async () => {
      const cuerpo = { paymentMode: 'PAY_AT_PICKUP' as const, expectedTotal: '100.00', customer: { name: 'Ana López' } }
      for (const modo of [{}, { modalidad: 'AL_LLEGAR' as const }]) {
        pedidas = []
        sessionStorage.clear()
        localStorage.removeItem(`avq_order_attempt:${SLUG}`) // el del modo anterior, hecho con estos mismos renglones
        adentro()
        await abrir(`/${SLUG}?app=order`)
        await conCarrito()
        server.orders = () => 'sin red'
        const suyo = { ...cuerpo, items: toQuoteItems(store().cart.value), ...modo, ...(modo.modalidad ? { customer: { name: 'Ana López', phone: TEL } } : {}) }
        await act(async () => { await send(store(), suyo) })
        await flush()
        expect(texto()).toContain('Tu pedido no llegó; confírmalo otra vez.')
        expect(ui().queryByRole('button', { name: 'Reintentar' })).toBeNull()
        server.orders = () => ({ status: 201, body: { success: true, data: creado } })
        await act(async () => { await send(store(), { ...suyo, note: 'Sin azúcar' }) })
        const [primero, segundo, ...mas] = a(/orders$/)
        expect(mas).toEqual([])
        expect(segundo.body.note).toBe('Sin azúcar')
        expect(segundo.headers['Idempotency-Key']).not.toBe(primero.headers['Idempotency-Key'])
        expect(a(/resolve$/).map(p => p.headers['Idempotency-Key'])).toEqual([primero.headers['Idempotency-Key']])
        await otraVez()
      }
    })
  })

  // La tienda normal sí reenvía lo guardado (W3-r3, a propósito): `checkout.test.ts`, «un reintento reenvía LA MISMA petición».
  describe('su sesión se cerró en otra pestaña y su pedido quedó sin respuesta: sin su sesión no sale nada', () => {
    const PUERTA = 'Para pedir algo para tu salida. Sin contraseña: te mandamos un código.'
    /** Las otras pestañas sólo cambian lo guardado: ésta no se entera hasta que lo lee. */
    const cierraEnOtraPestana = () => { borrarSesion(SLUG); registrarSalida(SLUG) }
    const entraOtraEnOtraPestana = () => guardarSesion(SLUG, { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')], guardadaEn: Date.now() })
    /** Por donde se llegue, es la misma puerta. */
    const llegaALaPuerta = { 'al reintentar': () => toca('Reintentar'), 'al volver a la pestaña': vuelveALaPestana, 'al recargar': () => recargar() }
    const cadaPuerta = async (sigue: (como: string) => Promise<void>) => {
      for (const [como, llega] of Object.entries(llegaALaPuerta)) {
        await pideSinRed()
        cierraEnOtraPestana()
        await llega()
        expect(ui().getByText(PUERTA), como).toBeTruthy()
        await sigue(como)
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    }

    it('«Reintentar» no manda el pedido ni un código: le pide entrar, también si en la otra pestaña entró otra cuenta', async () => {
      for (const enLaOtraPestana of [cierraEnOtraPestana, entraOtraEnOtraPestana]) {
        await pideSinRed()
        enLaOtraPestana()
        await toca('Reintentar')
        expect(a(/orders$/)).toHaveLength(1)
        expect(a(/request$/)).toEqual([]) // quien toca puede ser otra: el código le llegaría a la anterior
        expect(ui().getByText(PUERTA)).toBeTruthy()
        await act(async () => { document.body.innerHTML = '' })
        documentoNuevoParaPruebas()
      }
    })

    it('…y «Confirmar» el precio nuevo, sin nada pendiente, tampoco', async () => {
      adentro()
      await abrir()
      await hastaTusDatos()
      server.orders = () => mal(409, 'PRICE_CHANGED', 'x', { final: true, details: { quote: { ok: true, lines: [], subtotal: 120, total: 120, minOrderAmount: 0, issues: [] } } })
      await toca(PEDIR)
      cierraEnOtraPestana()
      await toca('Confirmar')
      expect(a(/orders$/)).toHaveLength(1)
      expect(a(/request$/)).toEqual([])
      expect(ui().getByText(PUERTA)).toBeTruthy()
    })

    it('entra ella: «Reintentar» manda la MISMA llave y el mismo cuerpo, con la sesión nueva', async () => {
      server.verify = () => ({ status: 200, body: { token: jwt('c1', 2), customer: cliente(), contactos: [contacto('PHONE')] } })
      await cadaPuerta(async como => {
        await toca('Seguir con WhatsApp')
        await escribeSuWhatsApp()
        server.orders = () => ({ status: 200, body: { success: true, data: { ...creado, replay: true } } })
        await toca('Reintentar')
        const [primero, segundo] = a(/orders$/)
        expect(segundo.body, como).toEqual(primero.body)
        expect(segundo.headers['Idempotency-Key'], como).toBe(primero.headers['Idempotency-Key'])
        expect(segundo.headers.Authorization, como).toBe(`Bearer ${jwt('c1', 2)}`)
        expect(ui().getByText('Apuntado para tu salida de las 09:00')).toBeTruthy()
      })
    })

    it('entra otra cuenta: ya no hay «Reintentar» ni queda guardado lo de la anterior', async () => {
      server.verify = () => ({ status: 200, body: { token: jwt('c2'), customer: cliente('c2'), contactos: [contacto('PHONE')] } })
      await cadaPuerta(async como => {
        await toca('Seguir con WhatsApp')
        await escribeSuWhatsApp()
        expect(ui().getByText(FRANJA)).toBeTruthy()
        expect(ui().queryByRole('button', { name: 'Reintentar' }), como).toBeNull()
        expect(sessionStorage.getItem(LLAVE_INTENTO), como).toBeNull()
        expect(a(/orders$/), como).toHaveLength(1)
      })
    })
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
    store().cart.value = [linea] // el mismo, en la tienda normal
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

// La barra ya lo cobró y se prepara solo, unos minutos antes de que termine su clase. `sale` sólo viene mientras espera.
describe('ya lo pagó y espera la hora de su salida', () => {
  const SALE = '2026-11-11T14:45:00.000Z' // cuándo empieza la barra: a ella nunca se le dice
  const salida = (over = {}) => ({ hora: NUEVE, clase: 'Lagree', sale: SALE, ...over })
  const enEspera = (suSalida = {}, over = {}) => folio({ status: 'ACCEPTED', paid: true, salida: salida(suSalida), ...over })
  const suelto = (over = {}) => folio({ status: 'ACCEPTED', paid: true, salida: { hora: NUEVE, clase: 'Lagree' }, ...over })
  /** En la caja le pusieron a su cuenta el nombre de otra ficha: el SERVIDOR calla su clase y sólo dice que espera. */
  const sinSuClase = (over = {}) => folio({ status: 'ACCEPTED', paid: true, enEspera: true, ...over })
  const RECOGE = 'Enseña esta pantalla al recoger.'

  describe('el seguimiento', () => {
    const titular = () => [...el.shadowRoot!.querySelector('.avq-o-track__intro')!.children].map(n => n.textContent)
    const lee = async (data: unknown, attrs: Record<string, string> = {}) => {
      server.tracking = () => bien(data)
      await abrir(`/${SLUG}/pedido/${T}?app=order`, { tracking: T, ...attrs })
    }
    const otraVez = async () => { await act(async () => { document.body.innerHTML = '' }); documentoNuevoParaPruebas() }

    // Entre que la barra lo cobra y se acepta, llega con su estado de antes. `estimatedReadyAt` va puesto: quien lo calla es la espera, no el dato.
    it.each(['ACCEPTED', 'PENDING_ACCEPTANCE'])('%s: ya está pagado y para cuándo lo tiene: ni «lo están preparando», ni en cuánto, ni la hora de la barra', async status => {
      await lee(enEspera({}, { status, estimatedReadyAt: '2026-11-11T14:50:00.000Z' }))
      expect(titular()).toEqual(['Pagado · lo tienes listo a las 09:00', RECOGE])
      expect(texto()).not.toMatch(/preparando|como a las|08:45|08:50/)
    })

    it.each([
      ['mañana', '2026-11-12T15:00:00.000Z', 'Pagado · lo tienes listo mañana a las 09:00'],
      ['otro día', '2026-11-13T15:00:00.000Z', 'Pagado · lo tienes listo el viernes a las 09:00'],
    ])('su clase es %s: con el día', async (_cuando, hora, dice) => {
      await lee(enEspera({ hora }))
      expect(titular()).toEqual([dice, RECOGE])
    })

    it.each([
      ['se canceló su clase', 'CLASE_CANCELADA', 'Tu clase se canceló. Si prefieres tu dinero, pídelo en la barra.'],
      ['su clase termina con la barra cerrada', 'BARRA_CERRADA', 'Tu clase termina con la barra ya cerrada. Pide en la barra que lo preparen antes o que te regresen tu dinero.'],
      ['un motivo que esta versión no conoce', 'UNO_NUEVO', RECOGE],
    ])('%s: se le dice qué hacer, y ninguna hora', async (_caso, motivo, dice) => {
      await lee(enEspera({ motivo }))
      expect(titular()).toEqual(['Pagado', dice])
      expect(texto()).not.toMatch(/lo tienes listo|preparando|09:00/i)
    })

    it('en inglés', async () => {
      await lee(enEspera(), { locale: 'en' })
      expect(titular()).toEqual(['Paid · ready at 9:00 AM', 'Show this screen when you pick it up.'])
      await otraVez()
      await lee(enEspera({ hora: '2026-11-12T15:00:00.000Z' }), { locale: 'en' })
      expect(titular()[0]).toBe('Paid · ready tomorrow at 9:00 AM')
      await otraVez()
      await lee(enEspera({ motivo: 'CLASE_CANCELADA' }), { locale: 'en' })
      expect(titular()).toEqual(['Paid', "Your class was cancelled. If you'd rather have your money back, ask at the bar."])
      await otraVez()
      await lee(sinSuClase(), { locale: 'en' })
      expect(titular()).toEqual(['Paid · not being prepared yet', 'Show this screen when you pick it up.'])
    })

    it.each([
      ['ACCEPTED', undefined],
      ['PENDING_ACCEPTANCE', undefined],
      ['ACCEPTED', { hora: NUEVE, clase: 'Lagree' }],
    ])('%s con `enEspera` y sin `sale` (su salida: %j): todavía no se prepara, y ninguna hora', async (status, suSalida) => {
      await lee(sinSuClase({ status, salida: suSalida, estimatedReadyAt: '2026-11-11T14:50:00.000Z' }))
      expect(titular()).toEqual(['Pagado · todavía no se prepara', RECOGE])
      expect(texto()).not.toMatch(/preparando|lo tienes listo|como a las|08:50|09:00/i)
    })

    it('con `sale`, `enEspera` no cambia una letra', async () => {
      await lee(enEspera({}, { enEspera: true }))
      expect(titular()).toEqual(['Pagado · lo tienes listo a las 09:00', RECOGE])
      await otraVez()
      await lee(enEspera({ motivo: 'CLASE_CANCELADA' }, { enEspera: true }))
      expect(titular()).toEqual(['Pagado', 'Tu clase se canceló. Si prefieres tu dinero, pídelo en la barra.'])
    })

    it('le cambian el nombre a su cuenta mientras espera: ya no se le dice para cuándo; y al soltarse, lo de siempre sin recargar', async () => {
      await lee(enEspera({}, { enEspera: true }))
      server.tracking = () => bien(sinSuClase())
      await pasan(10_000)
      expect(titular()).toEqual(['Pagado · todavía no se prepara', RECOGE])
      server.tracking = () => bien(sinSuClase({ enEspera: undefined }))
      await pasan(10_000)
      expect(titular()).toEqual(['¡Pagado! Lo están preparando', RECOGE])
    })

    it('en la zona del negocio, y al pasar SU medianoche «mañana» ya es hoy', async () => {
      vi.setSystemTime(new Date('2026-11-12T07:59:30.000Z')) // 23:59:30 en Tijuana; en CDMX ya es el día 12
      await lee(enEspera({ hora: '2026-11-12T08:30:00.000Z' }, { venueTimezone: 'America/Tijuana' }))
      expect(titular()[0]).toBe('Pagado · lo tienes listo mañana a las 00:30')
      await pasan(31_000)
      expect(titular()[0]).toBe('Pagado · lo tienes listo a las 00:30')
    })

    it('sigue leyendo mientras espera: su clase se mueve, se cancela; y al soltarse, lo de siempre sin recargar', async () => {
      await lee(enEspera())
      const lecturas = () => a(/\/orders\//).length
      expect(lecturas()).toBe(1)
      await pasan(10_000)
      expect(lecturas()).toBe(2)
      server.tracking = () => bien(enEspera({ hora: DIEZ }))
      await pasan(10_000)
      expect(titular()[0]).toBe('Pagado · lo tienes listo a las 10:00')
      server.tracking = () => bien(enEspera({ motivo: 'CLASE_CANCELADA' }))
      await pasan(10_000)
      expect(titular()[0]).toBe('Pagado')
      server.tracking = () => bien(suelto())
      await pasan(10_000)
      expect(titular()).toEqual(['¡Pagado! Lo están preparando', RECOGE])
      expect(lecturas()).toBe(5)
      server.tracking = () => bien(suelto({ estimatedReadyAt: NUEVE }))
      await pasan(10_000)
      expect(titular()).toEqual(['¡Pagado! Lo están preparando', `Estará listo como a las 09:00. ${RECOGE}`])
      server.tracking = () => bien(suelto({ status: 'READY' }))
      await pasan(10_000)
      expect(titular()).toEqual(['¡Listo para recoger!', 'Pasa por él y enseña esta pantalla.'])
    })

    it('lo demás del folio pagado se queda igual: el sello, los pasos en «Pagado» y la hora en vivo', async () => {
      const lodemas = async (data: unknown) => {
        await lee(data)
        const copia = el.shadowRoot!.querySelector('.avq-o-track')!.cloneNode(true) as HTMLElement
        copia.querySelector('.avq-o-track__intro')!.remove()
        await otraVez()
        return copia.innerHTML
      }
      const deSiempre = await lodemas(suelto({ salida: undefined }))
      expect(deSiempre).toMatch(/aria-current="step"[^>]*>Pagado<.*PAGADO.*En vivo · 07:00:00/)
      for (const motivo of [undefined, 'CLASE_CANCELADA', 'BARRA_CERRADA', 'UNO_NUEVO']) expect(await lodemas(enEspera({ motivo }))).toBe(deSiempre)
      expect(await lodemas(sinSuClase())).toBe(deSiempre)
    })

    it('sin `sale` ni `enEspera` no espera, traiga lo que traiga su salida: lo de siempre', async () => {
      for (const data of [suelto(), suelto({ salida: undefined }), suelto({ salida: { hora: NUEVE, clase: 'Lagree', motivo: 'BARRA_CERRADA' } })]) {
        await lee(data)
        expect(titular()).toEqual(['¡Pagado! Lo están preparando', RECOGE])
        await otraVez()
      }
      await lee(folio({ salida: { hora: NUEVE, clase: 'Lagree' } })) // todavía no lo paga
      expect(titular()[0]).toBe('Pasa a pagar en caja')
    })

    // La barra le regresó el dinero antes de prepararlo: el SERVIDOR lo cierra `COMPLETED` con `refundedAt`. Nunca le dieron nada.
    it.each([true, false])('se lo devuelven mientras espera (`paid: %s`): «Devuelto», sin sello, sin «¡Gracias!» y sin pasos', async paid => {
      await lee(enEspera())
      server.tracking = () => bien(suelto({ status: 'COMPLETED', paid, refundedAt: '2026-11-11T13:00:08.000Z', customerName: 'Ana' }))
      await pasan(10_000)
      expect(titular()).toEqual(['Devuelto'])
      expect(texto()).not.toMatch(/pagado|entregado|gracias/i)
    })

    it.each([null, undefined])('entregado y sin devolución (`refundedAt: %s`): lo de siempre', async refundedAt => {
      await lee(suelto({ status: 'COMPLETED', refundedAt, customerName: 'Ana' }))
      expect(titular()).toEqual(['Entregado', '¡Gracias, Ana!'])
      expect(texto()).toMatch(/PagadoListoEntregado.*PAGADO/)
    })
  })

  describe('«Mi cuenta» en la tienda', () => {
    const enSuCuenta = (over = {}) => {
      server.cuenta = () => ({ status: 200, body: {
        customer: cliente(), credits: { purchases: [] }, reservations: { past: [], upcoming: [] },
        pedidos: {
          items: [{ folio: 'W1111', estado: 'ACCEPTED', pagado: true, total: 100, trackingToken: T, creadoEl: '2026-11-11T12:55:00.000Z', salida: salida(), ...over }],
          total: 1, nextCursor: null,
        },
      } })
    }
    const deHoy = () => [...ui().getByText('Tu pedido de hoy').parentElement!.children].slice(1).map(n => n.textContent)
    const renglon = () => [...ui().getByRole('button', { name: /^W1111/ }).querySelectorAll('b, small, span span')].map(n => n.textContent)
    const LISTO = 'Lo tienes listo a las 09:00'

    // Su pedido no queda como «último pedido» de este aparato (`checkout.ts`). Si un día queda, «Tu pedido de hoy» saldría de ahí
    // (`pedidoDeHoy`) y diría «preparando»: ese camino y el aviso de la carta tendrían que saber que espera.
    it('lo pide, lo paga y recarga: en la carta no hay aviso, ni en la de su salida ni en la de siempre, y su cuenta dice para cuándo lo tiene', async () => {
      adentro()
      await abrir()
      await hastaTusDatos()
      await toca(PEDIR)
      server.tracking = () => bien(enEspera())
      server.salida = () => bien(no('YA_PEDISTE', { trackingToken: T }))
      enSuCuenta()
      for (const ruta of [`/${SLUG}?app=order&salida=OK-1`, `/${SLUG}?app=order`]) {
        pedidas = []
        await recargar(ruta)
        await pasan(31_000) // cada 30 s la tienda vuelve a leer el «último pedido»
        expect(a(/\/orders\//)).toEqual([])
        expect(ui().queryByRole('button', { name: 'Ver' })).toBeNull()
        expect(texto()).not.toMatch(/W1111|está pagado|pedido en curso/)
        await toca('Mi cuenta')
        expect(deHoy()).toEqual(['W1111 · pagado', LISTO])
        expect(renglon()).toEqual(['W1111 · $100.00', '11 nov', LISTO, 'PAGADO'])
      }
    })

    it('la lee otra vez al volver a la pestaña: al soltarse, lo de siempre sin recargar', async () => {
      adentro()
      enSuCuenta()
      await abrir(`/${SLUG}?app=order`)
      await toca('Mi cuenta')
      expect(deHoy()).toEqual(['W1111 · pagado', LISTO])
      enSuCuenta({ salida: { hora: NUEVE, clase: 'Lagree' } })
      await vuelveALaPestana()
      expect(deHoy()).toEqual(['W1111 · preparando', 'Pagado: enseña tu folio al recoger.'])
      expect(renglon()).toEqual(['W1111 · $100.00', '11 nov', 'Preparando', 'PAGADO'])
    })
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
    expect(Object.keys(sessionStorage).filter(k => k.startsWith('avq_order'))).toEqual([])
    expect(Object.keys(localStorage).filter(k => k.startsWith('avq_order'))).toEqual([`avq_order_cart:${SLUG}`])
  })

  it('su pedido no recuerda ninguna salida', async () => {
    adentro()
    await abrir(`/${SLUG}?app=order`)
    await conCarrito()
    const r = await submitOrder(store(), {
      items: toQuoteItems(store().cart.value), paymentMode: 'PAY_AT_PICKUP', expectedTotal: '100.00', customer: { name: 'Ana López' }, modalidad: 'AL_LLEGAR',
    })
    expect(r.kind).toBe('created')
    expect(Object.keys(localStorage).filter(k => k.includes('salida'))).toEqual([])
  })

  it('la nota, donde siempre: con «Nadie» no sale en el carrito, y al recargar nace vacía (quien sigue puede ser otra)', async () => {
    const { info } = server
    server.info = p => { const r: any = info(p); Object.assign(r.body.data, { status: 'OPEN', reason: null, paymentModes: { payAtPickup: true } }); return r }
    adentro()
    await abrir(`/${SLUG}?app=order`)
    await conCarrito()
    server.orders = () => 'sin red'
    await act(async () => {
      await send(store(), { items: [{ productId: 'p1', quantity: 1 }], paymentMode: 'PAY_AT_PICKUP', expectedTotal: '100.00', customer: { name: 'Ana López' }, note: 'Para Ana' })
    })
    await recargar()
    const nota = () => ui().queryByLabelText(/^Nota para el negocio/) as HTMLTextAreaElement | null
    await toca(/Ver pedido/)
    expect(nota()).toBeNull()
    await pasan(350)
    await toca(/^Continuar/)
    expect(nota()!.value).toBe('')
  })

  // hz:a5bfc2b4:D1: lo de un pedido no pasa a otro en el seguimiento.
  it('ve su pedido anterior y lo cancela mientras otro va en camino: al llegar el nuevo no la saca de ahí, y perder la respuesta de cancelar no toca al nuevo', async () => {
    const B = 'B'.repeat(32)
    localStorage.setItem(`avq_order_last:${SLUG}`, JSON.stringify({ trackingToken: T, orderNumber: 'W4K7', cliente: 'c1' }))
    server.tracking = p => bien(guardado({ salida: undefined, folio: p.ruta.includes(B) ? 'B222' : 'W4K7' }))
    adentro()
    await abrir(`/${SLUG}?app=order`)
    let llega!: (r: Respuesta) => void
    let falla!: (r: Respuesta) => void
    server.orders = () => new Promise(ok => { llega = ok })
    server.cancel = () => new Promise(ok => { falla = ok })
    await conCarrito()
    await toca('Ver')
    void send(store(), { items: toQuoteItems(store().cart.value), paymentMode: 'PAY_AT_PICKUP', expectedTotal: '100.00', customer: { name: 'Ana López' } })
    await toca('Cancelar pedido')
    await toca('Sí, cancelar')
    llega({ status: 201, body: { success: true, data: { ...creado, trackingToken: B, orderNumber: 'B222' } } })
    await flush()
    expect(ui().getByRole('heading', { name: 'Tu pedido W4K7' })).toBeTruthy()
    server.tracking = () => 'sin red'
    falla('sin red')
    await flush()
    expect(texto()).toMatch(/Estamos revisando/)
    expect(a(/cancel$/).map(p => p.ruta.includes(T))).toEqual([true])
    expect(JSON.parse(localStorage.getItem(`avq_order_last:${SLUG}`)!)).toMatchObject({ trackingToken: B, orderNumber: 'B222' })
    expect(localStorage.getItem(`avq_order_last:${SLUG}`)).not.toContain('cancelado')
  })

  it('el seguimiento de un pedido no entra a este modo aunque la liga traiga `salida`', async () => {
    adentro()
    await abrir(`/${SLUG}/pedido/${T}?app=order&salida=OK-1`, { tracking: T })
    expect(store().salida).toBeNull()
    expect(a(/salida/)).toEqual([])
  })
})
