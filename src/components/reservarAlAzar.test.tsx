// hz:341cde6e:D1. Reservar una cita AL AZAR contra un SERVIDOR de mentira que aparta, guarda y reconoce por número como el de verdad: toques,
// respuestas que se pierden, se atrasan o llegan en otro orden, el negocio que cambia la duración y la página que cambia de negocio. No prueba
// un recorrido: prueba, en todos, lo que nunca puede pasar. Una falla dice su semilla: `AZAR=<semilla> npx vitest run src/components/reservarAlAzar.test.tsx`
// la repite; `AZAR=1-3000` corre muchas.
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, expect, it, vi } from 'vitest'
import { BookingFlow } from './BookingFlow'
import * as api from '../api/booking'
import * as state from '../state/booking'
import { guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import type { WidgetProps } from '../types'

vi.mock('../api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(), getAvailability: vi.fn(), getClassSessionsRange: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleReservation: vi.fn(),
  createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(), holdReleaseUrl: vi.fn(() => ''), nuevoNumeroDeApartado: vi.fn(),
  cotizarCita: vi.fn(() => Promise.reject(new Error('sin cotizar'))),
  getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(), createPackCheckout: vi.fn(), getMisReservasDeClase: vi.fn(), esAndroid: () => false,
}))
vi.setConfig({ testTimeout: 1_800_000 })

const [de, a] = (((globalThis as any).process?.env?.AZAR as string | undefined) ?? '1-40').split('-').map(Number)
const semillas = Array.from({ length: (a || de) - de + 1 }, (_, i) => de + i)
const falla = (status: number, code?: string) => Object.assign(new Error('x'), { status, data: { code, message: 'x' } })
const min = (n: number) => n * 60_000
const NO_HAY = /No hay (disponibilidad|horarios)|siguiente disponible/
/** 8 de octubre: 10:00 y 12:00. El 9 sólo 10:00, y cierra a los 40 minutos. */
const ABRE: Record<string, [string, number][]> = {
  '2026-10-08': [['2026-10-08T16:00:00.000Z', 90], ['2026-10-08T18:00:00.000Z', 90]], '2026-10-09': [['2026-10-09T16:00:00.000Z', 40]],
}

function azar(semilla: number) { // mulberry32
  let s = semilla * 2654435761
  const n = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { n, uno: <T,>(xs: T[]) => xs[Math.floor(n() * xs.length)] }
}

async function corre(semilla: number) {
  const { n, uno } = azar(semilla), pasos: string[] = []
  // Al puro azar casi nunca se juntan los casos más delicados: cuatro de cada cinco veces arranca ya en uno.
  const arranque = uno(['suelto', 'en duda', 'última hora', 'carrera', 'atrás']), laUltima = arranque === 'última hora' || arranque === 'carrera'
  const dura: Record<string, number> = { corte: laUltima ? 30 : 60, tinte: 30, unas: 45 }, cupo = laUltima ? 1 : uno([1, 1, 5])
  const apartados = new Map<string, { slug: string; startsAt: string; vence: number }>(), citas: { numero: string; slug: string; startsAt: string }[] = []
  const camino: { que: string; llega: () => boolean; contesta: (como: 'bien' | 'perdida' | 'no llegó' | 'tope') => void }[] = []
  const slugs = { a: ['corte', 'tinte'], b: ['unas'] } as Record<string, string[]>
  const conCorreo = n() < 0.5, conSesion = n() < 0.5 // en A tiene cuenta, con un paquete que paga el corte
  let toco: unknown = null // la hora que tenía cuando tocó «Reserva cita»; si después toca otra cosa o sale del formulario, ese toque ya no reserva
  let entro = conSesion, otroNegocio = '', enviando = 0, cerrada = 0, aperturas = 0
  let negocio = 'a', numero = 0, enDuda: unknown = null, dejo: unknown = null, buena = false
  const mal = (que: string): never => { throw new Error(`semilla ${semilla} · ${que}\n${pasos.join(' → ')}`) }
  const flush = async () => { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }

  /** Una petición: el SERVIDOR la atiende al llegar o al contestar; la respuesta llega, se pierde, o la petición nunca llegó. */
  const pide = <T,>(que: string, atiende: () => T) => new Promise<T>((ok, no) => {
    let r: { v?: T; e?: unknown } | undefined
    const ya = () => { if (!r) try { r = { v: structuredClone(atiende()) } } catch (e) { r = { e } } return r }
    if (n() < 0.5) ya()
    const contesta = (como: string) => {
      if (como === 'tope' && !r) return no(falla(429, 'RATE_LIMIT_EXCEEDED'))
      if (como === 'no llegó' && !r) return no(new TypeError('Failed to fetch'))
      const x = ya()
      if (como !== 'bien') return no(new TypeError('Failed to fetch'))
      if ('e' in x) no(x.e as Error); else ok(x.v as T)
    }
    if (buena) contesta('bien'); else camino.push({ que, contesta, llega: () => !r && !!ya() })
  })
  const conCita = (slug: string, startsAt: string) => citas.filter(c => c.slug === slug && c.startsAt === startsAt).length
  const libre = (slug: string, startsAt: string, suyo?: string) =>
    [...apartados].filter(([id, x]) => id !== suyo && x.vence > Date.now() && x.slug === slug && x.startsAt === startsAt).length + conCita(slug, startsAt) < cupo
  const total = (ids: string[]) => ids.reduce((t, id) => t + dura[id], 0)
  const exige = (slug: string, ids: string[], startsAt: string, endsAt: string, suyo?: string) => {
    if (Date.parse(endsAt) - Date.parse(startsAt) !== min(total(ids))) throw falla(409, 'APPOINTMENT_WINDOW_CHANGED')
    if (!libre(slug, startsAt, suyo)) throw falla(409, 'SLOT_TAKEN')
  }
  const info = (slug: string) => ({
    slug, name: slug, type: 'SALON', logo: null, address: null, phone: null, timezone: 'America/Mexico_City', canCharge: false, appointmentWindowSemantics: 'base',
    products: slugs[slug].map(id => ({ id, name: id, price: 500, duration: dura[id], eventCapacity: null, type: 'APPOINTMENTS_SERVICE' })),
    publicBooking: { enabled: true, requireEmail: false, requirePhone: true },
  }) as any

  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')); vi.resetAllMocks()
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/a/appointments')
  state.resetBooking(info('a')); state.venueInfo.value = null; state.step.value = 0; state.toastMessage.value = null; state.flowType.value = 'unified'
  vi.mocked(api.cotizarCita).mockRejectedValue(new Error('sin cotizar')); vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.getCustomerPortal).mockReturnValue(new Promise(() => {})); state.showPortal.value = false; state.customerCredits.value = null; state.clearCustomerSession('a')
  const entra = () => {
    guardarSesion('a', { token: 'tok', customer: { id: 'c1', firstName: null, lastName: null, email: conCorreo ? 'ella@ejemplo.mx' : null, phone: null }, contactos: [], guardadaEn: Date.now() })
    state.bindCustomerSessionToVenue('a'); state.entroAqui('a', leerSesion('a')!)
  }
  if (conSesion) entra()
  vi.mocked(api.getCustomerCredits).mockImplementation(() => pide('paquetes', () => ({ customer: { id: 'c1' }, purchases: [{
    id: 'p1', creditPack: { name: 'Cinco' }, status: 'ACTIVE', expiresAt: null,
    itemBalances: [{ id: 'b1', productId: 'corte', product: { id: 'corte', name: 'corte', type: 'APPOINTMENTS_SERVICE' }, originalQuantity: 5, remainingQuantity: 3 }],
  }] }) as any))
  vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++numero).padStart(24, '0'))
  vi.mocked(api.getVenueInfo).mockImplementation(slug => {
    if (slug !== negocio) mal(`pidió el catálogo de ${slug} estando en ${negocio}`)
    return pide(`catálogo ${slug}`, () => info(slug))
  })
  vi.mocked(api.getAvailability).mockImplementation((slug, c: any) => {
    if (slug !== negocio) mal(`buscó horas de ${slug} estando en ${negocio}`)
    return pide(`horas ${c.date.slice(-2)} de ${c.duration}`, () => ({
      date: c.date, slots: ABRE[c.date].filter(([s, cabe]) => c.duration <= cabe && libre(slug, s)).map(([s]) => ({ startsAt: s, endsAt: new Date(Date.parse(s) + min(c.duration)).toISOString(), available: true })),
    }) as any)
  })
  vi.mocked(api.createHold).mockImplementation((slug, x: any) => pide(`aparta ${x.holdId.slice(-2)}`, () => {
    if (!x.productIds.every((id: string) => slugs[slug].includes(id))) otroNegocio = `apartó ${x.productIds} en ${slug}`
    exige(slug, x.productIds, x.startsAt, x.endsAt); const vence = Date.now() + (n() < 0.3 ? 15_000 : 86_400_000)
    apartados.set(x.holdId, { slug, startsAt: x.startsAt, vence })
    return { holdId: x.holdId, expiresAt: new Date(vence).toISOString(), ttlSeconds: 600 } as any
  }))
  vi.mocked(api.cancelHold).mockImplementation((_, id) => pide(`suelta ${id.slice(-2)}`, () => { apartados.delete(id) }))
  const intentos = new Map<string, string>()
  vi.mocked(api.createReservation).mockImplementation((slug, x: any) => {
    const suyo = x.holdId ?? x.holdIdSinConfirmar, slot = state.selectedSlot.value
    if (slug !== negocio || !x.productIds.every((id: string) => slugs[slug].includes(id))) otroNegocio = `mandó ${x.productIds} a ${slug} estando en ${negocio}`
    if (enviando) otroNegocio = 'mandó dos reservas a la vez'
    const seVe = (campo: RegExp) => (screen.queryByLabelText(campo) as HTMLInputElement | null)?.value
    if (seVe(/Nombre/) !== undefined && (seVe(/Nombre/) !== x.guestName || (seVe(/personas/i) || '1') !== String(x.partySize ?? 1))) otroNegocio = `ve ${seVe(/Nombre/)} ${seVe(/personas/i)} y mandó ${x.guestName} ${x.partySize}`
    if (seVe(/Correo/) !== undefined && seVe(/Correo/) !== (x.guestEmail ?? '')) otroNegocio = `ve el correo «${seVe(/Correo/)}» y mandó «${x.guestEmail ?? ''}»`
    if (/Reservando como .*ella@ejemplo/.test(document.body.textContent ?? '') && x.guestEmail !== 'ella@ejemplo.mx') otroNegocio = 'dice «Reservando como ella@…» y mandó otro correo'
    if (toco !== slot) otroNegocio = 'reservó sola, sin su toque'
    const persona = `${x.guestName} ${x.partySize} ${x.creditItemBalanceId ?? 'sin paquete'}`; if (enDuda && enDuda === slot && intentos.get(suyo) !== persona) otroNegocio = `en duda, mandó otro número u otros datos: ${persona}` // `mal` aquí se lo tragaría la página
    intentos.set(suyo, persona)
    enviando++; const pagina = cerrada, apertura = aperturas, contesto = () => { if (pagina === cerrada) enviando-- }
    const r = pide(`reserva ${suyo.slice(-2)}`, () => {
      const ya = citas.find(c => c.numero === suyo)
      if (!ya) {
        if (x.holdId && !((apartados.get(x.holdId)?.vence ?? 0) > Date.now())) throw falla(409, 'SLOT_HOLD_INVALID')
        exige(slug, x.productIds, x.startsAt, x.endsAt, suyo); apartados.delete(suyo)
        citas.push({ numero: suyo, slug, startsAt: x.startsAt })
      }
      return { confirmationCode: 'QA1', cancelSecret: 's', startsAt: x.startsAt, endsAt: x.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any
    })
    // Sin respuesta no se sabe si quedó. Lo aclara una respuesta del SERVIDOR sobre ESE número; «mucho movimiento» no aclara nada.
    r.then(() => { contesto(); enDuda = null }, e => { contesto(); if (apertura !== aperturas) return; // salió a otro negocio: aunque regrese, empieza de cero
      if (!e.status) enDuda = slot === dejo ? null : slot; else if (e.status === 409) enDuda = null })
    return r
  })

  const boton = (nombre: RegExp | string) => screen.queryAllByRole('button', { name: nombre }).find(b => !(b as HTMLButtonElement).disabled)
  const toca = async (nombre: RegExp | string, como = String(nombre)) => { const b = boton(nombre); if (b) { pasos.push(como); if (!/RESERVA|Intentar|paga/.test(como)) toco = null; fireEvent.click(b); await flush() } return !!b }
  const props = (venue: string): { props: WidgetProps } => ({ props: { venue, locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') } })
  const pagina = () => document.body.textContent ?? ''
  /** Al abrir B, hasta que llega su catálogo sigue a la vista lo de A: eso ya era así y no se manda nada. */
  const yaAbrio = () => state.venueInfo.value?.slug === negocio && (!state.isLoading.value || !!boton(/^(Atrás|Reserva)/) || /Reservando\.\.\./.test(pagina()))
  /** Un campo cerrado no se deja escribir, igual que en el navegador. */
  const escribe = async (cambiaSusDatos = true) => {
    const pon = (campo: RegExp, value: string) => { const x = screen.queryByLabelText(campo) as HTMLInputElement | null; if (x && !x.closest('fieldset')?.disabled) fireEvent.input(x, { target: { value } }) }
    if (cambiaSusDatos) pon(/personas/i, uno(['1', '2', '']))
    pon(/Nombre/, uno(['Ana', 'Bea'])); pon(/Teléfono/, '5512345678'); await flush()
  }
  const reserva = async (cambiaSusDatos = true) => {
    const segunda = !screen.queryByLabelText(/Nombre/) && uno([/^Usar (\d )?crédito/, /^No usar crédito/, /^Pagar sin/].filter(x => boton(x))) // ese toque también es suyo
    if (segunda) { toco = state.selectedSlot.value; return toca(segunda, `paga ${segunda} (segunda pantalla)`) }
    const nombre = screen.queryByLabelText(/Nombre/)
    if (!nombre) return false
    await escribe(cambiaSusDatos)
    if (!/No supimos/.test(pagina())) await toca(uno([/^Pagar con créditos/, /^Pagar (al|sin)/]), 'paga')
    if (boton('Reserva cita')) toco = state.selectedSlot.value
    return toca('Reserva cita', 'RESERVA')
  }
  /** Va a «Mi cuenta» y regresa; mientras, puede contestar algo. */
  const miCuenta = async () => {
    if (!yaAbrio() || /Reservando\.\.\./.test(pagina())) return
    pasos.push('MI CUENTA'); if (screen.queryByLabelText(/Nombre/)) toco = null
    await act(async () => { state.showPortal.value = true }); await flush(); if (n() < 0.5) await contesta(uno(['bien', 'perdida']))
    if (!entro && negocio === 'a' && n() < 0.6) { entro = true; pasos.push('ENTRA A SU CUENTA'); await act(async () => { entra() }); await flush() }
    pasos.push('regresa'); await act(async () => { state.showPortal.value = false }); await flush()
  }
  const elige = async (id: string) => {
    if (!yaAbrio() || state.step.value !== 1 || slugs[negocio].length === 1) return // con un solo servicio el paso 1 ya es el calendario
    toco = null; pasos.push(`elige ${id}`); const p = state.venueInfo.value!.products.filter(x => x.id === id)
    await act(async () => { state.selectedProduct.value = p[0]; state.selectedProducts.value = p; state.step.value = 3 }); await flush()
  }
  /** Contesta algo y ella no tocó nada: si no supo si su cita quedó, su hora sigue ahí (o el reintento sería otra cita); y si está en servicios, ahí se queda. */
  const sinTocar = async (pasa: () => unknown) => {
    const ella = enDuda, enServicios = yaAbrio() && slugs[negocio].length > 1 && state.step.value === 1; await act(async () => { await pasa() }); await flush()
    if (enServicios && state.step.value !== 1 && !state.bookingResult.value) mal('una respuesta la sacó de servicios')
    if (ella && enDuda === ella && !state.bookingResult.value && state.selectedSlot.value !== ella) mal('le quitó la hora de una cita que quizá quedó')
  }
  const contesta = async (azar: 'bien' | 'perdida' | 'no llegó' | 'tope') => {
    if (!camino.length) return
    const j = Math.floor(n() * camino.length)
    if (!buena && n() < 0.25 && camino[j].llega()) { pasos.push(`[${camino[j].que}: llegó, sin contestar]`); return }
    const [c] = camino.splice(j, 1)
    const como = c.que.startsWith('catálogo') && !yaAbrio() ? 'bien' : azar // si no abre, la página de hoy no ofrece reintentar
    pasos.push(`[${c.que}: ${como}]`); await sinTocar(() => c.contesta(como))
  }
  const pasa = async (s: number) => { pasos.push(`${s} s`); await sinTocar(async () => { await vi.advanceTimersByTimeAsync(s * 1000) }) }
  /** Vuelve la red: todo lo pendiente contesta (en cualquier orden) y, si la página ofrece «Intentar de Nuevo», lo toca. */
  const seCalma = async () => {
    buena = true
    for (let i = 0; i < 12; i++) {
      while (camino.length) await contesta('bien')
      await pasa(6)
      if (!camino.length) { const deja = state.selectedSlot.value; if (await toca('Intentar de Nuevo')) { enDuda = null; dejo = deja } else return }
    }
    mal('no se calma: vuelve a fallar con buena red')
  }
  const revisa = () => {
    const p = pagina()
    if (/Cargando horarios/.test(p) || (negocio === 'a' && /Reservando\.\.\./.test(p))) mal('se quedó cargando')
    if (!NO_HAY.test(p) || !state.selectedDate.value || boton(/^(10|12):00/)) return
    if (cambiaDeNegocio >= 0) return // puede ser lo que apartó antes de cambiar de negocio: hasta que venza, «no hay» es lo que dice el SERVIDOR
    const ids = state.selectedProducts.value.map(x => x.id)
    if (state.totalDuration.value === total(ids) && ABRE[state.selectedDate.value].some(([s, cabe]) => total(ids) <= cabe && conCita(negocio, s) < cupo)) mal('dice «no hay» y sí hay')
  }

  let vista = render(<BookingFlow {...props('a')} />); await flush()
  while (camino.length) await contesta('bien')
  /** Contesta lo que va en camino de ese tipo (lo último que salió). */
  const llega = async (que: RegExp, como: 'bien' | 'perdida' | 'no llegó' | 'tope') => {
    const j = camino.map(c => que.test(c.que)).lastIndexOf(true); if (j < 0) return
    const [c] = camino.splice(j, 1); pasos.push(`[${c.que}: ${como}]`); await sinTocar(() => c.contesta(como))
  }
  await elige('corte'); await toca(laUltima ? '9 de octubre de 2026' : '8 de octubre de 2026')
  while (camino.length) await contesta('bien')
  await toca(/^10:00/, '10:00')
  if (arranque === 'carrera') { // dos apartados suyos para la única hora, y el SERVIDOR los crea, los suelta y contesta en cualquier orden
    dura.corte = 20; pasos.push('EL NEGOCIO PONE corte EN 20')
    await toca(/Atrás/, 'Atrás'); await act(async () => { state.step.value = 1 }); await flush(); await elige('tinte'); await toca('9 de octubre de 2026')
    for (let i = 0; i < 6 && !boton(/^10:00/); i++) await llega(/^(horas|suelta)/, 'bien')
    await toca(/^10:00/, 'hora'); if (n() < 0.8) { await llega(/^aparta .*1$/, 'bien'); if (n() < 0.5) await llega(/^catálogo/, 'bien') }
    for (let i = 0; i < 16; i++) await contesta(uno(['bien', 'bien', 'perdida', 'no llegó']))
  } else if (arranque === 'atrás') { // dos «Atrás», el segundo sin contestar cuando ya eligió otra vez
    await toca(/Atrás/, 'Atrás'); await llega(/^horas/, 'bien'); await toca(/^10:00/, 'hora'); if (n() < 0.8) await llega(/^aparta/, 'bien')
    if (n() < 0.8) { dura.corte = uno([20, 30, 45]); pasos.push(`EL NEGOCIO PONE corte EN ${dura.corte}`) }
    await toca(uno([/Atrás/, /Atrás/, '9 de octubre de 2026']), 'Atrás'); if (n() < 0.3) await reserva()
    if (n() < 0.8) { await llega(/^aparta .*1$/, 'bien'); await llega(/^catálogo/, 'bien'); await llega(/^horas/, 'bien') }
    if (n() < 0.3 && state.step.value === 3 && !state.selectedSlot.value) {
      for (let i = 0; i < 3 && (state.step.value as number) !== 1; i++) await toca(/Atrás/, 'Atrás')
      for (let i = 0; i < 3; i++) await llega(/^suelta/, uno(['bien', 'bien', 'no llegó']))
      await elige(uno(['corte', 'tinte'])); await toca('8 de octubre de 2026'); await llega(/^horas/, 'bien')
    }
    await toca(uno([/^10:00/, /^12:00/]), 'hora'); if (n() < 0.5) await llega(/^aparta/, uno(['bien', 'perdida', 'no llegó']))
    await reserva(); await pasa(6); await llega(/^reserva/, uno(['perdida', 'no llegó']))
    for (let i = 0; i < 6; i++) await contesta(uno(['bien', 'bien', 'perdida', 'no llegó']))
  } else if (arranque === 'última hora') {
    await llega(/^aparta/, 'bien'); dura.corte = 20; pasos.push('EL NEGOCIO PONE corte EN 20')
    await reserva(); await llega(/^reserva/, 'bien'); if (n() < 0.5) await llega(/^suelta/, uno(['bien', 'no llegó'])); await llega(/^catálogo/, 'bien')
  } else if (arranque === 'en duda' || n() < 0.6) { // la mitad delicada: un apartado viejo sigue en camino y ella ya va en otra hora o en otro servicio
    const id = uno(['corte', 'corte', 'tinte']); if (n() < 0.7) { dura[id] = uno([20, 30, 45]); pasos.push(`EL NEGOCIO PONE ${id} EN ${dura[id]}`) }
    await toca(/Atrás/, 'Atrás')
    if (n() < 0.5) { await act(async () => { state.step.value = 1 }); await flush(); await elige('tinte'); await toca('8 de octubre de 2026') }
    for (let i = 0; i < 6 && !boton(/^(10|12):00/); i++) { const j = camino.findIndex(c => /^(horas|catálogo|suelta)/.test(c.que)); if (j < 0) break; camino.push(...camino.splice(j, 1)); const c = camino.pop()!; pasos.push(`[${c.que}: bien]`); await act(async () => c.contesta('bien')); await flush() }
    await toca(uno([/^10:00/, /^12:00/]), 'hora')
    if (arranque === 'en duda') { await reserva(); await pasa(6); await llega(/^reserva/, uno(['perdida', 'no llegó'])); if (n() < 0.5) { await reserva(); await pasa(6); await llega(/^reserva/, 'tope') } }
  }
  const cambiaDeNegocio = n() < 0.3 ? 2 + Math.floor(n() * 16) : -1, regresa = n() < 0.5 ? cambiaDeNegocio + 1 + Math.floor(n() * 6) : -1
  let termino = arranque === 'carrera' && n() < 0.8
  for (let i = 0; i < 26 && !termino; i++) {
    const ella = enDuda, antes = state.selectedSlot.value
    let tocoElla = true
    if (cambiaDeNegocio >= 0 && (i === cambiaDeNegocio || i === regresa)) {
      if (n() < 0.5 && yaAbrio() && state.selectedSlot.value) { await reserva(); await pasa(6) } // con su reserva en camino
      while (camino.some(c => c.que.startsWith('catálogo'))) await llega(/^catálogo/, 'bien') // que un catálogo atrasado no pise al de ahora lo arregla otro cambio
      negocio = negocio === 'a' ? 'b' : 'a'; aperturas++; enDuda = null; pasos.push(`ABRE EL NEGOCIO ${negocio.toUpperCase()}`)
      if (n() < 0.7) vista.rerender(<BookingFlow {...props(negocio)} />)
      else { vista.unmount(); cerrada++; enviando = 0; vista = render(<BookingFlow {...props(negocio)} />) }
      await flush()
    } else {
      const x = n()
      if (x < 0.5) { tocoElla = false; await contesta(uno(['bien', 'bien', 'bien', 'bien', 'perdida', 'no llegó', 'tope'])) }
      else if (x < 0.56) { tocoElla = false; const id = uno(slugs[negocio]); dura[id] = uno([20, 30, 45, 60]); pasos.push(`EL NEGOCIO PONE ${id} EN ${dura[id]}`) }
      else if (x < 0.6) { tocoElla = false; await pasa(uno([1, 6, 16])) }
      else if (x < 0.64) { tocoElla = false; if (yaAbrio()) await escribe() }
      else if (x < 0.67) { tocoElla = false; await miCuenta() }
      else if (x < 0.8) { if (state.selectedSlot.value) { tocoElla = false; await reserva() } else tocoElla = false }
      else if (x < 0.84) await toca(/Atrás/, 'Atrás')
      else if (x < 0.9) await toca(uno(['8 de octubre de 2026', '9 de octubre de 2026']))
      else if (x < 0.96) (await toca(/^(10|12):00/, 'hora'))
      else if (x < 0.98) await toca('Intentar de Nuevo')
      else await elige(uno(slugs[negocio]))
    }
    if (tocoElla) { enDuda = null; dejo = antes } // se movió ella: si vuelve a elegir, es otra cita
    if (state.bookingResult.value) termino = true
    // No supo si su cita quedó y ella no tocó nada: su hora sigue ahí, o el reintento sería otra cita.
    else if (!tocoElla && ella && enDuda === ella && antes === ella && state.selectedSlot.value !== ella) mal('le quitó la hora de una cita que quizá quedó')
    if (otroNegocio) mal(otroNegocio)
    if (yaAbrio() && state.selectedProducts.value.some(p => !slugs[negocio].includes(p.id))) mal(`en ${negocio} trae ${state.selectedProducts.value.map(p => p.id)}`)
  }
  const listo = yaAbrio(), elegidos = state.selectedProducts.value.map(p => p.id).join(), slot = state.selectedSlot.value, duda = enDuda
  await seCalma()
  if (listo && state.selectedProducts.value.map(p => p.id).join() !== elegidos) mal('le cambió lo que había elegido')
  if (duda && slot === duda && enDuda === duda && state.selectedSlot.value !== slot && !state.bookingResult.value) mal('al calmarse le quitó la hora de una cita que quizá quedó')
  if (!state.bookingResult.value) revisa()
  // Con buena red siempre puede terminar: a lo más se entera de un cambio de duración y vuelve a elegir.
  for (let i = 0; i < 8 && !state.bookingResult.value; i++) {
    if (i === 4 && cambiaDeNegocio >= 0) apartados.clear() // lo que apartó antes de cambiar no lo suelta nadie (ya era así): vence solo en el SERVIDOR
    await pasa(1)
    if (!(await reserva(false))) {
      if (state.step.value === 1) await elige(slugs[negocio][0])
      if (!(await toca(/^(10|12):00/, 'hora'))) { await toca(i % 2 ? '9 de octubre de 2026' : '8 de octubre de 2026'); await toca(/^(10|12):00/, 'hora') }
    }
    await seCalma()
  }
  const elegido = state.selectedProducts.value.length ? state.selectedProducts.value.map(p => p.id) : [slugs[negocio][0]]
  const cabe = Object.values(ABRE).flat().some(([s, c]) => total(elegido) <= c && conCita(negocio, s) < cupo)
  if (!state.bookingResult.value && cabe) mal('con buena red no pudo terminar')
  if (otroNegocio) mal(otroNegocio)
}

afterEach(() => { cleanup(); vi.useRealTimers() })
it(`reservar al azar, semillas ${de} a ${a || de}: ninguna rompe lo prometido`, async () => {
  const malas: string[] = []
  for (const s of semillas) {
    try { await corre(s) } catch (e: any) { malas.push(e.message.slice(0, 1500)) }
    cleanup(); vi.useRealTimers()
  }
  expect(malas.slice(0, 12).join('\n\n'), `${malas.length} de ${semillas.length}`).toBe('')
})
