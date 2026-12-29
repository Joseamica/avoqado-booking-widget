// hz:a5bfc2b4:D1: un pedido que lleva algo de su cuenta (lo que cubre su paquete, su premio) sale con el WhatsApp de ESA cuenta. La tienda de
// verdad contra un SERVIDOR de mentira que decide como el real: de quién es la sesión, qué teléfono probó y qué cubre CADA cuenta (una nueva, nada).
import { act, fireEvent, within } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../widget'
import { borrarSesion, documentoNuevoParaPruebas, guardarSesion, leerSesion, registrarSalida, type ContactoProbado } from '../lib/sesionDeCliente'
import { infoOf, menuOf, product } from './components/testKit'
import { checkoutOf, nav } from './checkout'
import type { OrderStore } from './store'
import type { StoreInfo } from './types'

const SUYO = '+525510000001'
const OTRO = '+525510000002'
let N = 0
let SLUG = ''

interface Peticion { ruta: string; headers: Record<string, string>; body: any }
interface Cuenta { id: string; phone: string | null; contactos: ContactoProbado[]; v: number; clases: number }
let pedidas: Peticion[]
const a = (ruta: RegExp) => pedidas.filter(p => ruta.test(p.ruta))
const pedidos = () => a(/\/orders$/)

let info: StoreInfo
let cuentas: Cuenta[]
/** La sesión no probó ningún contacto (S6): sirve para lo demás, no para ligar un número. */
let sinProbar: boolean
const jwt = ({ id, v }: Pick<Cuenta, 'id' | 'v'>) => `x.${btoa(JSON.stringify({ sub: id, v }))}.y`
const whatsapp = (valor: string): ContactoProbado => ({ tipo: 'PHONE', valor, metodo: 'WHATSAPP', probadoEn: 1 })
const correo: ContactoProbado = { tipo: 'EMAIL', valor: 'ana@x.mx', metodo: 'EMAIL_CODE', probadoEn: 1 }
const probado = (c: Cuenta | undefined) => c?.contactos.find(x => x.tipo === 'PHONE')?.valor
const sesion = (c: Cuenta) => ({
  token: jwt(c), customer: { id: c.id, firstName: 'Ana', lastName: null, email: 'ana@x.mx', phone: c.phone }, contactos: [...c.contactos],
})

const bien = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
const mal = (status: number, code: string, details?: object) => ({ status, body: { success: false, code, error: code, message: code, details } })
const OFERTA = { premio: { id: 'pr1', etiqueta: 'Shake gratis' }, puntos: null, cupon: true }
/** `quote.service` + `cubrir`: el paquete y el premio son de la cuenta que pide; sin ella, o con otra, el precio de lista. */
function cotiza(c: Cuenta | undefined, body: any) {
  let clases = c?.clases ?? 0
  const lines = body.items.map((i: any, lineIndex: number) => {
    const unidades = i.aparte ? 0 : Math.min(clases, i.quantity)
    clases -= unidades
    return {
      productId: i.productId, name: 'Shake de fresa', quantity: i.quantity, unitPrice: 100, modifiers: [], note: null, lineIndex,
      lineTotal: 100 * (i.quantity - unidades), ...(unidades ? { conPaquete: { unidades, quedan: clases } } : {}),
      ...(i.aparte && clases ? { podrias: Math.min(clases, i.quantity) } : {}),
    }
  })
  const lista = lines.reduce((s: number, l: any) => s + l.lineTotal, 0)
  const total = lista - (c?.id === 'c1' && body.beneficios?.premioId ? Math.min(100, lista) : 0)
  return { ok: true, lines, subtotal: lista, total, minOrderAmount: 0, issues: [], ...(c?.id === 'c1' ? { oferta: OFERTA, ...(body.beneficios?.cupon ? { descartados: ['CUPON'] } : {}) } : {}) }
}
function crea(c: Cuenta | undefined, body: any) {
  const card = body.paymentMode === 'CARD_ONLINE'
  const pideTelefono = info.requiresAcceptance !== false || body.modalidad === 'AL_LLEGAR'
  const suyo = !!probado(c) && probado(c) === body.customer.phone
  if (pideTelefono && !card && !suyo) return mal(401, 'PHONE_VERIFICATION_REQUIRED')
  const clienta = pideTelefono && !suyo ? undefined : c // la tarjeta de «Mi equipo» con otro teléfono va sin ficha
  const quote = cotiza(clienta, body)
  if (!clienta && (body.beneficios || body.items.some((i: any) => i.conPaquete))) return mal(409, 'PRICE_CHANGED', { quote, motivo: 'SIN_SESION' })
  if (quote.total.toFixed(2) !== body.expectedTotal) return mal(409, 'PRICE_CHANGED', { quote })
  return bien({
    trackingToken: 'T'.repeat(32), orderId: 'o1', onlineOrderId: 'oo1', orderNumber: '7', total: body.expectedTotal, acceptDeadlineAt: '', replay: false,
    ...(card ? { status: 'AWAITING_PAYMENT', checkoutUrl: 'https://checkout.example/1' } : { status: 'PENDING_ACCEPTANCE' }),
  }, 201)
}
/** `entrarConContacto`: la ficha con ese teléfono; sin ella crea una vacía, o pregunta si así se lo piden. */
function entra({ phone, alNoEncontrar }: any) {
  let c = cuentas.find(x => x.phone === phone)
  if (!c && alNoEncontrar === 'PREGUNTAR') return { status: 200, body: { fichaNueva: true, pruebaPendiente: 'p' } }
  if (!c) cuentas.push(c = { id: 'nueva', phone, contactos: [], v: 1, clases: 0 })
  return { status: 200, body: sesion({ ...c, contactos: [whatsapp(phone)] }) }
}
function contesta({ ruta, headers, body }: Peticion) {
  const token = headers?.Authorization?.replace('Bearer ', '')
  const suya = token ? leerSesion(SLUG) : null
  const c = cuentas.find(x => jwt(x) === token)
  if (token && !c) return mal(401, 'CUSTOMER_TOKEN_INVALID')
  const conLoProbado = c && { ...c, contactos: suya?.token === token ? suya!.contactos : c.contactos }
  if (/ordering\/info$/.test(ruta)) return bien(info)
  if (/\/menu/.test(ruta)) return bien(menuOf(product({ id: 'p1', name: 'Shake de fresa', price: 100 })))
  if (/\/quote$/.test(ruta)) return bien(cotiza(body.usarPaquetes ? c : undefined, body))
  if (/\/orders$/.test(ruta)) return crea(conLoProbado, body)
  if (/\/orders\/resolve$/.test(ruta)) return bien({ estado: 'CERRADO' }) // ninguno de aquí se crea con la respuesta perdida
  if (/otp\/verify$/.test(ruta)) return entra(body)
  if (/customer\/phone\//.test(ruta)) {
    if (sinProbar) return mal(401, 'CUSTOMER_REAUTH_REQUIRED')
    if (cuentas.some(x => x !== c && x.phone === body.phone)) return mal(409, 'TELEFONO_DE_OTRA_FICHA')
    if (c!.phone === body.phone) return mal(400, 'CUSTOMER_PHONE_SAME')
    if (/request$/.test(ruta)) return { status: 200, body: { ok: true } }
    Object.assign(c!, { phone: body.phone, contactos: [...c!.contactos, whatsapp(body.phone)], v: c!.v + 1 }) // las sesiones de antes ya no valen
    return { status: 200, body: sesion(c!) }
  }
  if (/\/orders\//.test(ruta)) return mal(404, 'ORDER_NOT_FOUND')
  return { status: 200, body: { ok: true } }
}

beforeEach(() => {
  SLUG = `negocio-${++N}`
  localStorage.clear()
  sessionStorage.clear()
  documentoNuevoParaPruebas()
  vi.useFakeTimers()
  Element.prototype.scrollIntoView = vi.fn()
  vi.spyOn(nav, 'assign').mockImplementation(() => {})
  info = miEquipo()
  cuentas = [{ id: 'c1', phone: null, contactos: [correo], v: 1, clases: 1 }]
  pedidas = []
  sinProbar = false
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const p: Peticion = { ruta: String(url).replace(/^.*\/venues\/[^/]+/, ''), headers: init.headers as any, body: init.body ? JSON.parse(String(init.body)) : undefined }
    pedidas.push(p)
    const r = contesta(p)
    return { ok: r.status < 300, status: r.status, headers: new Headers(), json: async () => JSON.parse(JSON.stringify(r.body)) }
  }))
})
afterEach(async () => {
  await act(async () => { document.body.innerHTML = '' })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const de = (over: Partial<StoreInfo>) => infoOf({ venue: { slug: SLUG, name: 'Estudio', timezone: 'America/Mexico_City', currency: 'MXN' }, ...over })
const miEquipo = (over: Partial<StoreInfo> = {}) => de({ paymentModes: { payAtPickup: true, cardOnline: true }, ...over })
const nadie = () => de({ requiresAcceptance: false, paymentModes: { payAtPickup: true, cardOnline: true } })
/** «Nadie» con la caja apagada: se paga en caja al llegar. */
const apagada = () => de({
  requiresAcceptance: false, status: 'OFFLINE', alLlegar: { permitido: true, abrimos: null, valeHasta: new Date(Date.now() + 3_600_000).toISOString() },
})

const flush = async () => {
  for (let vez = 0; vez < 4; vez++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve() })
}
const pasan = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }); await flush() }
let el: HTMLElement
const store = () => (el as any).store as OrderStore
const ui = () => within(el.shadowRoot!.querySelector('.avq-o-root') as HTMLElement)
const toca = async (nombre: RegExp | string) => {
  await pasan(450) // la tienda ignora los toques de los primeros 400 ms de cada vista
  await act(async () => { fireEvent.click(ui().getByRole('button', { name: nombre })) })
  await flush()
}
const escribe = async (campo: HTMLElement, value: string) => { await act(async () => { fireEvent.input(campo, { target: { value } }) }); await flush() }
const campoTel = () => el.shadowRoot!.querySelector<HTMLInputElement>('input[type="tel"]')

/** Abre la tienda con `n` shakes y llega a su pedido, ya cotizado. */
async function alCarrito(conSesion = true, n = 1) {
  if (conSesion) guardarSesion(SLUG, { ...sesion(cuentas[0]), guardadaEn: Date.now() })
  el = document.createElement('avoqado-order')
  el.setAttribute('venue', SLUG)
  await act(async () => { document.body.appendChild(el) })
  await flush()
  await act(async () => { store().cart.value = [{ lineId: 'l1', productId: 'p1', name: 'Shake de fresa', unitPrice: 100, quantity: n, modifiers: [], note: null }] })
  await toca(/Ver pedido/)
  await pasan(350) // la cotización espera 300 ms
}
async function aTusDatos() {
  await toca(/^Continuar/)
  await pasan(450)
  await escribe(ui().getByLabelText('Nombre'), 'Ana López')
  await escribe(ui().getByLabelText('Correo (opcional)'), 'ana@x.mx')
  await act(async () => { fireEvent.click(ui().getByLabelText('Acepto el aviso de privacidad')) })
  await flush()
}
const confirmaSuWhatsapp = async (tel = '5510000001') => {
  await escribe(campoTel()!, tel)
  await toca('Enviar código')
  await escribe(ui().getAllByRole('textbox')[0], '123456')
}
const AVISO = 'Tu pedido va con tu WhatsApp, 55 1000 0001.'
const SE_PIDE = 'Al pedir te pedimos confirmar tu WhatsApp.'
const estaConfirmando = () => !!ui().queryByRole('heading', { name: 'Confirma tu WhatsApp' })
const nuncaSeCerro = () => {
  expect(ui().queryByText('Tu sesión se cerró')).toBeNull()
  expect(ui().queryByText(/ya no alcanza/)).toBeNull()
  expect(ui().queryByRole('heading', { name: 'Escribe tu código' })).toBeNull()
  expect(a(/auth\/otp/)).toEqual([]) // el código del pedido la metería a otra cuenta
}
/** Lo único que salió: con la sesión de su cuenta, su teléfono y lo suyo. */
const salioConLoSuyo = (cuerpo: object) => {
  expect(pedidos()).toHaveLength(1)
  expect(pedidos()[0].headers.Authorization).toBe(`Bearer ${jwt(cuentas[0])}`)
  expect(pedidos()[0].body).toMatchObject({ customer: { name: 'Ana López', phone: SUYO, email: 'ana@x.mx' }, ...cuerpo })
  expect(cuentas).toHaveLength(1)
}

describe('entró con su correo y su paquete cubre algo: confirma su WhatsApp y pide con SU cuenta', () => {
  it('«Mi equipo», con tarjeta', async () => {
    await alCarrito(true, 2)
    await aTusDatos()
    expect(ui().getByText(SE_PIDE)).toBeTruthy()
    expect(campoTel()).toBeNull()
    await toca('Confirmar pedido $100')
    expect(pedidos()).toEqual([])
    expect(estaConfirmando()).toBe(true)
    expect(ui().getByText('Es lo que falta para tu pedido. El número que confirmes queda en tu cuenta.')).toBeTruthy()
    expect(el.shadowRoot!.activeElement?.textContent).toBe('Confirma tu WhatsApp')
    await confirmaSuWhatsapp()
    // De regreso, todo como lo dejó y sin otra pregunta: sólo falta «Pedir».
    expect(ui().getByText(AVISO)).toBeTruthy()
    expect((ui().getByLabelText('Nombre') as HTMLInputElement).value).toBe('Ana López')
    expect((ui().getByLabelText('Correo (opcional)') as HTMLInputElement).value).toBe('ana@x.mx')
    expect((ui().getByLabelText('Acepto el aviso de privacidad') as HTMLInputElement).checked).toBe(true)
    expect(ui().queryByText(/Tu paquete cubre/)).toBeNull()
    expect(pedidos()).toEqual([])
    await toca('Confirmar pedido $100')
    nuncaSeCerro()
    salioConLoSuyo({ paymentMode: 'CARD_ONLINE', expectedTotal: '100.00', items: [{ quantity: 2, conPaquete: 1 }] })
    expect(nav.assign).toHaveBeenCalledWith('https://checkout.example/1')
  })

  it.each([
    ['pagando al recoger', 2, '100.00', () => miEquipo({ paymentModes: { payAtPickup: true } })],
    ['todo cubierto, $0', 1, '0.00', () => miEquipo()],
    ['«Nadie» con la caja apagada, pagando en caja', 2, '100.00', apagada],
  ])('%s', async (_, n, total, tienda) => {
    info = tienda()
    await alCarrito(true, n)
    await aTusDatos()
    const pedir = info.alLlegar ? 'Pedir y pagar al llegar' : /^Confirmar pedido/
    await toca(pedir)
    await confirmaSuWhatsapp()
    await toca(pedir)
    nuncaSeCerro()
    salioConLoSuyo({ paymentMode: 'PAY_AT_PICKUP', expectedTotal: total, items: [{ quantity: n, conPaquete: 1 }] })
  })

  it('la flecha regresa a «Tus datos» sin perder nada, y del código regresa al número', async () => {
    await alCarrito()
    await aTusDatos()
    await toca(/^Confirmar pedido/)
    await escribe(campoTel()!, '5510000001')
    await toca('Enviar código')
    await toca('Atrás')
    expect(estaConfirmando()).toBe(true)
    await toca('Volver a tu pedido')
    expect((ui().getByLabelText('Nombre') as HTMLInputElement).value).toBe('Ana López')
    expect(ui().getByRole('button', { name: /^Confirmar pedido \$0/ })).toBeTruthy()
    expect(ui().getByText(SE_PIDE)).toBeTruthy()
  })

  it('el número es de otra cuenta: se le dice qué hacer y sigue en la suya', async () => {
    cuentas.push({ id: 'c2', phone: OTRO, contactos: [], v: 1, clases: 0 })
    await alCarrito()
    await aTusDatos()
    await toca(/^Confirmar pedido/)
    await escribe(campoTel()!, '5510000002')
    await toca('Enviar código')
    expect(ui().getByRole('alert').textContent)
      .toBe('Ese WhatsApp ya está en otra cuenta de este negocio. Confirma con otro número, o pide en caja que junten tus dos cuentas.')
    expect(estaConfirmando()).toBe(true)
    expect(leerSesion(SLUG)?.customer.id).toBe('c1')
    expect(pedidos()).toEqual([])
  })

  it('su sesión ya no vale: al carrito, que lo dice y cotiza sin ella', async () => {
    await alCarrito(true, 2)
    await aTusDatos()
    await toca(/^Confirmar pedido/)
    cuentas[0].v++ // otra entrada suya la dejó sin valor
    await escribe(campoTel()!, '5510000001')
    await toca('Enviar código')
    await pasan(350)
    expect(store().screen.value).toBe('cart')
    expect(ui().getByText('Tu sesión se cerró')).toBeTruthy()
    expect(store().quote.value?.total).toBe(200)
  })

  it('el SERVIDOR pide entrar otra vez: a entrar, sin cerrarle su sesión, y la flecha la regresa', async () => {
    await alCarrito()
    await aTusDatos()
    await toca(/^Confirmar pedido/)
    sinProbar = true
    await escribe(campoTel()!, '5510000001')
    await toca('Enviar código')
    expect(store().screen.value).toBe('entrar')
    expect(leerSesion(SLUG)?.customer.id).toBe('c1')
    await toca('Volver a tu pedido')
    expect(estaConfirmando()).toBe(true)
  })

  it('la cerró en otra pestaña antes de «Pedir»: al carrito, no a un «Pedir» apagado; sin ella, vuelve el campo aunque hubiera elegido su premio', async () => {
    await alCarrito(true, 2)
    await toca('Sí')
    await pasan(350)
    await aTusDatos()
    borrarSesion(SLUG)
    registrarSalida(SLUG)
    await toca(/^Confirmar pedido/)
    await pasan(350)
    expect(store().screen.value).toBe('cart')
    expect(ui().getByText('Tu sesión se cerró')).toBeTruthy()
    expect(pedidos()).toEqual([])
    await toca(/^Continuar/)
    expect(campoTel()).toBeTruthy()
  })
})

describe('entró con su WhatsApp: sale el suyo, no se teclea otro', () => {
  beforeEach(() => { cuentas = [{ id: 'c1', phone: SUYO, contactos: [whatsapp(SUYO)], v: 1, clases: 1 }] })

  it.each([
    ['con tarjeta', 'CARD_ONLINE', () => miEquipo()],
    ['al recoger', 'PAY_AT_PICKUP', () => miEquipo({ paymentModes: { payAtPickup: true } })],
  ])('%s', async (_, paymentMode, tienda) => {
    info = tienda()
    await alCarrito(true, 2)
    await act(async () => { const { draft } = checkoutOf(store()); draft.value = { ...draft.value, national: '5510000002' } }) // había tecleado otro
    await aTusDatos()
    expect(ui().getByText(AVISO)).toBeTruthy()
    expect(campoTel()).toBeNull()
    await toca('Confirmar pedido $100')
    nuncaSeCerro()
    salioConLoSuyo({ paymentMode, expectedTotal: '100.00', items: [{ conPaquete: 1 }] })
  })

  it('su paquete se gastó en otro teléfono: el precio nuevo se confirma, sin pedirle a medias un número', async () => {
    info = miEquipo({ paymentModes: { payAtPickup: true } })
    await alCarrito(true, 2)
    await aTusDatos()
    cuentas[0].clases = 0
    await toca('Confirmar pedido $100')
    expect(ui().getByText('Tu paquete ya no alcanza para este pedido')).toBeTruthy()
    expect(campoTel()).toBeNull()
    expect(ui().queryByText('Escribe un teléfono válido.')).toBeNull()
    await toca('Confirmar $200')
    expect(pedidos()[1].body).toMatchObject({ expectedTotal: '200.00', customer: { phone: SUYO } })
  })
})

it('un premio elegido, sin paquete: también es de su cuenta', async () => {
  cuentas[0].clases = 0
  await alCarrito(true, 2)
  await toca('Sí')
  await pasan(350)
  await aTusDatos()
  expect(campoTel()).toBeNull()
  await toca('Confirmar pedido $100')
  await confirmaSuWhatsapp()
  await toca('Confirmar pedido $100')
  nuncaSeCerro()
  salioConLoSuyo({ expectedTotal: '100.00', beneficios: { premioId: 'pr1' } })
})

it('cerró su sesión en otra pestaña y toca «Confirmar» el precio que ve: el código la regresa a la MISMA cuenta y sale ese pedido, sin otra pregunta', async () => {
  cuentas = [{ id: 'c1', phone: SUYO, contactos: [whatsapp(SUYO)], v: 1, clases: 3 }]
  info = miEquipo({ paymentModes: { payAtPickup: true } })
  await alCarrito(true, 3)
  await aTusDatos()
  cuentas[0].clases = 1
  await toca('Confirmar pedido $0')
  borrarSesion(SLUG)
  registrarSalida(SLUG)
  await toca('Confirmar $200')
  expect(ui().getByRole('heading', { name: 'Escribe tu código' })).toBeTruthy()
  await escribe(ui().getAllByRole('textbox')[0], '123456')
  expect(pedidos()).toHaveLength(2)
  expect(pedidos()[1].body).toMatchObject({ expectedTotal: '200.00', items: [{ quantity: 3, conPaquete: 1 }], customer: { phone: SUYO } })
  expect(store().screen.value).toBe('tracking')
  expect(cuentas).toHaveLength(1)
})

describe('sin nada de su cuenta, como siempre', () => {
  it('«Pagarlo aparte»: vuelve el campo, con lo que había escrito, y el código de siempre', async () => {
    info = miEquipo({ paymentModes: { payAtPickup: true } })
    await alCarrito()
    await toca(/^Pagarlo aparte/)
    await pasan(350)
    await aTusDatos()
    await escribe(campoTel()!, '5510000001')
    await toca('Volver al pedido')
    await pasan(350)
    await toca(/^Usar mi paquete/)
    await pasan(350)
    await toca(/^Continuar/)
    expect(campoTel()).toBeNull()
    await toca('Volver al pedido')
    await pasan(350)
    await toca(/^Pagarlo aparte/)
    await pasan(350)
    await toca(/^Continuar/)
    expect(campoTel()!.value.replace(/\D/g, '')).toBe('5510000001')
    await toca('Confirmar pedido $100')
    expect(ui().getByRole('heading', { name: 'Escribe tu código' })).toBeTruthy()
  })

  it('un cupón que no se pudo usar no es de su cuenta: el campo, y con tarjeta sale sin confirmar nada', async () => {
    cuentas[0].clases = 0
    await alCarrito()
    await act(async () => { checkoutOf(store()).eleccion.value = { cupon: 'VENCIDO' } })
    await pasan(350)
    expect(store().quote.value?.descartados).toEqual(['CUPON'])
    await aTusDatos()
    expect(ui().queryByText(SE_PIDE)).toBeNull()
    await escribe(campoTel()!, '5510000001')
    await toca('Confirmar pedido $100')
    expect(estaConfirmando()).toBe(false)
    expect(pedidos()[0].body).toMatchObject({ paymentMode: 'CARD_ONLINE', customer: { phone: SUYO } })
    expect(pedidos()[0].body.beneficios).toBeUndefined()
  })

  it('sin sesión: el campo, y el código de siempre', async () => {
    info = miEquipo({ paymentModes: { payAtPickup: true } })
    await alCarrito(false)
    await aTusDatos()
    await escribe(campoTel()!, '5510000001')
    await toca('Confirmar pedido $100')
    expect(ui().getByRole('heading', { name: 'Escribe tu código' })).toBeTruthy()
  })

  it('«Nadie»: no se habla de su WhatsApp, y sale con su cuenta', async () => {
    info = nadie()
    await alCarrito(true, 2)
    await toca(/^Continuar/)
    await escribe(ui().getByLabelText('Nombre'), 'Ana López')
    expect(ui().queryByText(SE_PIDE)).toBeNull()
    await toca('Pedir $100')
    expect(pedidos()).toHaveLength(1)
    expect(pedidos()[0].body.customer).toEqual({ name: 'Ana López' })
  })
})

it('mientras se vuelve a cotizar no aparece el campo ni se pierde lo escrito', async () => {
  await alCarrito()
  await aTusDatos()
  const quote = store().quote.value
  await act(async () => { store().quote.value = null })
  expect(campoTel()).toBeNull()
  expect(ui().getByText(SE_PIDE)).toBeTruthy()
  await act(async () => { store().quote.value = quote })
  expect((ui().getByLabelText('Nombre') as HTMLInputElement).value).toBe('Ana López')
})

it('en inglés', async () => {
  guardarSesion(SLUG, { ...sesion(cuentas[0]), guardadaEn: Date.now() })
  el = document.createElement('avoqado-order')
  el.setAttribute('venue', SLUG)
  el.setAttribute('locale', 'en')
  await act(async () => { document.body.appendChild(el) })
  await flush()
  await act(async () => { store().cart.value = [{ lineId: 'l1', productId: 'p1', name: 'Shake de fresa', unitPrice: 100, quantity: 1, modifiers: [], note: null }] })
  await toca(/View order/)
  await pasan(350)
  await toca(/^Continue/)
  expect(ui().getByText("When you order, we'll ask you to confirm your WhatsApp.")).toBeTruthy()
  await act(async () => { store().go('whatsapp') })
  await flush()
  expect(ui().getByText("It's all that's missing for your order. The number you confirm stays on your account.")).toBeTruthy()
})
