// hz:0e9fdf20:D1: el anticipo que pidió el personal se paga desde «Tu reservación» (la liga que llega por WhatsApp).
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManageBooking } from './ManageBooking'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({ getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(), payRequestedDeposit: vi.fn() }))

const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
/** Cita que agendó el personal, Confirmada, con su anticipo de $300 por pagar. */
function cita(cambios: Partial<PublicReservationDetail> = {}): PublicReservationDetail {
  return {
    confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null, specialRequests: null,
    depositAmount: '300' as unknown as number, // el SERVIDOR lo manda como texto
    depositStatus: 'PENDING', depositRequestedByStaff: true, depositPayable: { ok: true, motivo: null },
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
    ...cambios,
  }
}
const props = { venueSlug: 'studio-a', cancelSecret: 'local-a', timezone: venue.timezone, venueInfo: venue, t: createT('es'), onBack: vi.fn() }
const GUARDADA = 'avq:pendingReservation:studio-a'
const NO_SE_PUDO = 'No pudimos abrir el pago. Intenta de nuevo en un momento'
const pagar = () => screen.getByRole('button', { name: 'Pagar anticipo · $300' }) as HTMLButtonElement
const sinBoton = () => expect(screen.queryByRole('button', { name: /anticipo|Abriendo el pago/ })).toBeNull()
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
async function abrir(reserva: PublicReservationDetail = cita(), extra: object = {}) {
  vi.mocked(api.getReservation).mockResolvedValue(reserva)
  const vista = render(<ManageBooking {...props} {...extra} />); await flush()
  return vista
}

beforeEach(() => {
  vi.useFakeTimers(); vi.resetAllMocks(); sessionStorage.clear()
  window.history.replaceState({}, '', '/studio-a?manage=local-a')
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('pagar el anticipo', () => {
  it.each([
    ['es', 'Pagar anticipo · $300'], ['en', 'Pay deposit · MX$300'],
  ] as const)('se puede pagar (%s): una petición con las dos direcciones de regreso, guarda la cita y va a pagar', async (locale, nombre) => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir(cita(), { locale, t: createT(locale) })
    fireEvent.click(screen.getByRole('button', { name: nombre })); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(1)
    const [slug, secreto, body] = vi.mocked(api.payRequestedDeposit).mock.calls[0]
    expect([slug, secreto]).toEqual(['studio-a', 'local-a'])
    const ida = new URL(body.successUrl!).searchParams, atras = new URL(body.cancelUrl).searchParams
    expect([ida.get('avq_payment'), atras.get('avq_payment')]).toEqual(['success', 'cancelled'])
    expect([ida.get('manage'), atras.get('manage')]).toEqual(['local-a', 'local-a'])
    const ref = ida.get('avq_ref')
    expect(ref).toBe('OWN-A'); expect(atras.get('avq_ref')).toBe(ref) // fija por cita: el SERVIDOR repite la misma liga
    expect(JSON.parse(sessionStorage.getItem(GUARDADA)!)).toEqual({ venue: 'studio-a', cancelSecret: 'local-a', confirmationCode: 'OWN-A', ref, anticipo: true })
    expect(window.location.hash).toBe('#pago')
  })

  it('abierta desde «Mi cuenta» (sin ?manage= en la dirección): el secreto no viaja en las direcciones de regreso', async () => {
    window.history.replaceState({}, '', '/studio-a')
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    const body = vi.mocked(api.payRequestedDeposit).mock.calls[0][2]
    expect(body.successUrl! + body.cancelUrl).not.toContain('local-a')
  })

  it('hz:0f02ba7c:D11 · desde la ventana del botón «Reservar»: al pagar no manda dirección (el SERVIDOR la regresa a su cita)', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir(cita(), { enVentana: true })
    fireEvent.click(pagar()); await flush()
    const body = vi.mocked(api.payRequestedDeposit).mock.calls[0][2]
    expect(body.successUrl).toBeUndefined()
    expect(new URL(body.cancelUrl).searchParams.get('avq_payment')).toBe('cancelled')
  })

  it('con el almacenamiento del navegador bloqueado también va a pagar', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('blocked') })
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe('#pago')
  })

  it('dos toques seguidos con la respuesta retenida: una sola petición y todo apagado con «Abriendo el pago…»', async () => {
    const respuesta = deferred<{ checkoutUrl: string }>()
    vi.mocked(api.payRequestedDeposit).mockReturnValue(respuesta.promise)
    await abrir()
    const boton = pagar()
    fireEvent.click(boton); fireEvent.click(boton); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(1)
    expect((screen.getByRole('button', { name: 'Abriendo el pago…' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Cancelar Reservación' }) as HTMLButtonElement).disabled).toBe(true)
    respuesta.resolve({ checkoutUrl: '#pago' }); await flush()
    expect(window.location.hash).toBe('#pago')
    // Mientras el navegador sale hacia el pago, sigue apagado.
    expect((screen.getByRole('button', { name: 'Abriendo el pago…' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('regresa con «atrás» y el navegador enseña la página tal como la dejó: el botón vuelve a servir', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    await act(async () => { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })) }); await flush()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    fireEvent.click(pagar()); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(2)
  })

  it('el navegador no llegó a salir: a los 10 s el botón vuelve a servir', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush(); await advance(9_900)
    expect((screen.getByRole('button', { name: 'Abriendo el pago…' }) as HTMLButtonElement).disabled).toBe(true)
    await advance(200)
    fireEvent.click(pagar()); await flush()
    expect(api.payRequestedDeposit).toHaveBeenCalledTimes(2)
  })

  it('ya se había pagado (`paid`): no va a ningún lado, relee la cita y enseña lo que diga el SERVIDOR', async () => {
    vi.mocked(api.payRequestedDeposit).mockResolvedValue({ paid: true })
    await abrir()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ depositStatus: 'PAID', depositPayable: { ok: false, motivo: 'ALREADY_PAID' } }))
    fireEvent.click(pagar()); await flush()
    expect(window.location.hash).toBe(''); expect(sessionStorage.getItem(GUARDADA)).toBeNull()
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.getByText('OWN-A')).toBeTruthy(); sinBoton()
  })

  it('409 DEPOSIT_NOT_PAYABLE sin un aviso propio que lo explique: enseña el mensaje del SERVIDOR tal cual y relee la cita', async () => {
    const mensaje = 'Esta cita ya terminó: el anticipo no se puede pagar aquí.'
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(
      Object.assign(new Error(mensaje), { status: 409, data: { message: mensaje, code: 'DEPOSIT_NOT_PAYABLE', details: { motivo: 'ENDED' } } }))
    await abrir()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ depositPayable: { ok: false, motivo: 'ENDED' } }))
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe(mensaje)
    expect(api.getReservation).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('status')).toBeNull(); sinBoton()
  })

  it('409 en inglés: el mensaje del SERVIDOR viene en español, así que sale uno propio', async () => {
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(
      Object.assign(new Error('Esta cita no tiene un anticipo por pagar.'), { status: 409, data: { code: 'DEPOSIT_NOT_PAYABLE' } }))
    await abrir(cita(), { locale: 'en', t: createT('en') })
    fireEvent.click(screen.getByRole('button', { name: 'Pay deposit · MX$300' })); await flush()
    expect(screen.getByRole('alert').textContent).toBe('This deposit can no longer be paid here. Call the business.')
  })

  it.each([
    ['503', Object.assign(new Error('HTTP 503'), { status: 503, data: { code: 'DEPOSIT_LINK_UNAVAILABLE' } })],
    ['sin red', new TypeError('Failed to fetch')],
    ['429', Object.assign(new Error('Too many requests'), { status: 429 })],
  ])('%s: «No pudimos abrir el pago…» y el botón listo otra vez', async (_caso, error) => {
    vi.mocked(api.payRequestedDeposit).mockRejectedValueOnce(error).mockResolvedValue({ checkoutUrl: '#pago' })
    await abrir()
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe(NO_SE_PUDO)
    expect(window.location.hash).toBe('')
    fireEvent.click(pagar()); await flush()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(window.location.hash).toBe('#pago')
  })

  it('no contesta en 20 s: se corta y sale el mismo texto', async () => {
    vi.mocked(api.payRequestedDeposit).mockImplementation((_s, _c, _b, signal) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }))
    await abrir()
    fireEvent.click(pagar()); await advance(19_900)
    expect(screen.getByRole('button', { name: 'Abriendo el pago…' })).toBeTruthy()
    await advance(200)
    expect(screen.getByRole('alert').textContent).toBe(NO_SE_PUDO)
    expect(pagar().disabled).toBe(false)
  })

  it('cambió de cita mientras esperaba: no va a pagar la de antes', async () => {
    const respuesta = deferred<{ checkoutUrl: string }>()
    vi.mocked(api.payRequestedDeposit).mockReturnValue(respuesta.promise)
    const vista = await abrir()
    fireEvent.click(pagar()); await flush()
    vi.mocked(api.getReservation).mockResolvedValue(cita({ confirmationCode: 'OWN-B' }))
    vista.rerender(<ManageBooking {...props} cancelSecret="local-b" />); await flush()
    respuesta.resolve({ checkoutUrl: '#pago' }); await flush()
    expect(window.location.hash).toBe(''); expect(sessionStorage.getItem(GUARDADA)).toBeNull()
    expect(screen.getByText('OWN-B')).toBeTruthy()
    expect(pagar().disabled).toBe(false)
  })

  it.each([
    ['no se puede pagar', { depositPayable: { ok: false, motivo: 'HAS_BILL' } }],
    ['no lo pidió el personal', { depositRequestedByStaff: false }],
    ['un SERVIDOR anterior', { depositRequestedByStaff: undefined, depositPayable: undefined }],
  ])('sin botón: %s', async (_caso, cambios) => {
    await abrir(cita(cambios))
    expect(screen.getByText('OWN-A')).toBeTruthy(); sinBoton()
  })

  it('con el cuadro de cancelar abierto, mientras cancela y ya cancelada: sin botón, aunque la consulta siguiente falle', async () => {
    const respuesta = deferred<any>()
    vi.mocked(api.cancelReservation).mockReturnValue(respuesta.promise)
    await abrir()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush(); sinBoton()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Cancelación' })); await flush(); sinBoton()
    vi.mocked(api.getReservation).mockRejectedValue(new TypeError('offline'))
    // El SERVIDOR cierra como EXPIRED el anticipo que nadie abrió a pagar: canceló el cliente, no se le pasó ningún plazo.
    respuesta.resolve({ confirmationCode: 'OWN-A', status: 'CANCELLED', cancelledAt: '2026-10-07T16:00:00Z', depositStatus: 'EXPIRED' }); await flush()
    expect(screen.getByText('Cancelada')).toBeTruthy(); sinBoton()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('el aviso del anticipo dice la verdad', () => {
  const NO_SE_PAGA = (motivo: string) => ({ depositPayable: { ok: false, motivo } })
  const PAGADO = { depositStatus: 'PAID', ...NO_SE_PAGA('ALREADY_PAID') }
  const aviso = () => screen.queryByRole('status')?.textContent ?? null

  it.each([
    ['por pagar', {}, {}, 'Falta tu anticipo de $300. Se descuenta de tu cuenta.', 'Your MX$300 deposit is pending. It will be deducted from your bill.'],
    ['por pagar, la cita sin confirmar', { status: 'PENDING' }, {}, 'Falta tu anticipo de $300. Se descuenta de tu cuenta.', 'Your MX$300 deposit is pending. It will be deducted from your bill.'],
    ['volvió sin terminar', {}, { depositReturn: true, paymentUnfinished: true, paymentCancelled: true }, 'No se completó el pago. Puedes intentarlo otra vez.', 'The payment wasn’t completed. You can try again.'],
    ['volvió con «atrás» del navegador, la cita sin confirmar', { status: 'PENDING' }, { depositReturn: true, paymentUnfinished: true }, 'No se completó el pago. Puedes intentarlo otra vez.', 'The payment wasn’t completed. You can try again.'],
    ['volvió de pagar y aún no llega el aviso', {}, { depositReturn: true }, 'Estamos confirmando tu pago…', 'We\'re confirming your payment…'],
    ['pagado', PAGADO, {}, 'Ya pagaste tu anticipo de $300. Menciónalo al pagar el resto.', 'Your MX$300 deposit is paid. Mention it when you pay the rest.'],
    ['sin cobros en línea', NO_SE_PAGA('ONLINE_CHARGES_OFF'), {}, 'El negocio no está recibiendo pagos en línea por ahora. Puedes pagar al llegar.', 'Online payments are off right now. You can pay when you arrive.'],
    ['ya llegó', { status: 'CHECKED_IN', ...NO_SE_PAGA('ARRIVED') }, {}, 'Si falta algo, lo pagas en el negocio.', 'If anything is left, you’ll pay it there.'],
    ['ya tiene cuenta', NO_SE_PAGA('HAS_BILL'), {}, 'Si falta algo, lo pagas en el negocio.', 'If anything is left, you’ll pay it there.'],
    ['el importe ya no cabe', NO_SE_PAGA('ABOVE_TOTAL'), {}, 'El anticipo ya no coincide con tu cita. Pídele al negocio que lo corrija.', 'The deposit no longer matches your booking. Please ask the business to fix it.'],
    ['cancelada', { status: 'CANCELLED', ...NO_SE_PAGA('CANCELLED') }, {}, null, null],
    ['no asistió', { status: 'NO_SHOW', ...NO_SE_PAGA('NO_SHOW') }, {}, null, null],
    ['terminó', NO_SE_PAGA('ENDED'), {}, null, null],
    ['sin anticipo pedido', NO_SE_PAGA('NOT_REQUESTED'), {}, null, null],
    ['un motivo que esta página no conoce', NO_SE_PAGA('MOTIVO_NUEVO'), {}, null, null],
    ['un motivo que es nombre de JavaScript', NO_SE_PAGA('constructor'), {}, null, null],
    ['devuelto', { depositStatus: 'REFUNDED', ...NO_SE_PAGA('NOT_REQUESTED') }, {}, 'Te devolvimos tu anticipo.', 'Deposit refunded'],
    ['devolución en proceso', { ...PAGADO, refundStatus: 'PENDING' }, {}, 'La devolución de tu anticipo está en proceso.', 'Deposit refund in progress'],
    ['devolución rechazada', { ...PAGADO, refundStatus: 'FAILED' }, {}, 'No pudimos devolver tu anticipo; contacta al negocio', 'We could not refund your deposit; please contact the business'],
    ['reclamado a su banco', { ...PAGADO, depositStatus: 'DISPUTED' }, {}, 'Reclamaste este pago a tu banco.', 'You disputed this payment with your bank.'],
    ['se lo regresó su banco', { ...PAGADO, depositStatus: 'REFUNDED', refundStatus: null }, {}, 'Tu banco te regresó este pago.', 'Your bank returned this payment to you.'],
    ['retenido', { ...PAGADO, depositStatus: 'FORFEITED' }, {}, 'El negocio se quedó con tu anticipo.', 'The business kept your deposit.'],
    ['un estado que esta página no conoce', { ...PAGADO, depositStatus: 'NUEVO' }, {}, 'Aún no pudimos confirmar el estado del anticipo', 'We could not confirm the deposit status yet'],
    ['pagado y cancelada: ya no hay «resto»', { ...PAGADO, status: 'CANCELLED' }, {}, 'Pago recibido', 'Payment received'],
    ['pagado y no asistió', { ...PAGADO, status: 'NO_SHOW' }, {}, 'Pago recibido', 'Payment received'],
    ['pagado, cancelada y sin decidir', { ...PAGADO, status: 'CANCELLED', depositPendingDecision: true }, {}, 'El negocio todavía no decide qué pasa con tu anticipo.', 'The business hasn’t decided yet what happens with your deposit.'],
    ['pagado, no asistió y sin decidir', { ...PAGADO, status: 'NO_SHOW', depositPendingDecision: true }, {}, 'El negocio todavía no decide qué pasa con tu anticipo.', 'The business hasn’t decided yet what happens with your deposit.'],
    ['pagado y terminada', { ...PAGADO, status: 'COMPLETED' }, {}, 'Pago recibido', 'Payment received'],
  ] as const)('%s', async (_caso, cambios, regreso, es, en) => {
    for (const [locale, texto] of [['es', es], ['en', en]] as const) {
      const { container } = await abrir(cita(cambios), { ...regreso, locale, t: createT(locale) })
      expect(aviso()).toBe(texto)
      if (locale === 'es') expect(container.textContent).not.toMatch(/dep[oó]sito/i) // le dijimos «anticipo»: una sola palabra
      expect(container.textContent).not.toMatch(/se libera|Aún no se confirma|is released|not confirmed yet|MOTIVO_NUEVO/)
      expect(screen.getByText(createT(locale)(`status.${cita(cambios).status}`))).toBeTruthy()
      cleanup()
    }
  })

  const CLASE = { reschedule: { allowed: true, kind: 'class' as const, minHoursBeforeStart: 2, productId: 'p' } }
  // hz:0e9fdf20:D4: la misma frase que leyó al reservar; con el ajuste apagado también puede perderlo si no asiste.
  const CON_24 = ['Si cancelas con menos de 24 h o no asistes, el negocio puede quedarse con los $300.', 'If you cancel less than 24 h before or don’t show up, the business may keep your MX$300.'] as const
  // Ya pagado, sin cifra: el negocio pudo devolverle una parte desde su propio Stripe.
  const PAGADO_24 = [CON_24[0].replace('los $300', 'tu pago'), CON_24[1].replace('your MX$300', 'your payment')] as const
  const SI_NO_ASISTE = ['Si no asistes, el negocio puede quedarse con los $300.', 'If you don’t show up, the business may keep your MX$300.'] as const
  it.each([
    ['24 h', { depositForfeitHours: 24 }, ...CON_24],
    ['0 h', { depositForfeitHours: 0 }, ...SI_NO_ASISTE],
    ['el ajuste apagado', { depositForfeitHours: null }, ...SI_NO_ASISTE],
    ['el ajuste apagado, una clase', { depositForfeitHours: null, ...CLASE }, ...SI_NO_ASISTE],
    ['un SERVIDOR anterior no la manda', {}, null, null],
    ['sin botón de pagar', { depositForfeitHours: 24, ...NO_SE_PAGA('HAS_BILL') }, null, null],
    ['ya pagado', { depositForfeitHours: 24, ...PAGADO }, ...PAGADO_24],
    ['ya pagado, la cita sin confirmar', { depositForfeitHours: 24, ...PAGADO, status: 'PENDING' }, ...PAGADO_24],
  ])('política de devolución junto al botón: %s', async (_caso, cambios, es, en) => {
    for (const [locale, texto] of [['es', es], ['en', en]] as const) {
      const { container } = await abrir(cita(cambios), { locale, t: createT(locale) })
      if (texto) expect(screen.getByText(texto)).toBeTruthy()
      else expect(container.textContent).not.toMatch(/quedarse con|may keep/)
      cleanup()
    }
  })

  it('con el cuadro de cancelar abierto se va el botón de pagar, pero sigue leyendo qué puede perder', async () => {
    await abrir(cita({ depositForfeitHours: 24 }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush(); sinBoton()
    expect(screen.getByText(CON_24[0])).toBeTruthy()
  })

  it.each([
    ['clase, sin reservas en línea', CLASE, false, false],
    ['clase, con reservas en línea', CLASE, true, true],
    ['clase que además debe el anticipo, sin reservas en línea', { ...CLASE, reschedule: { ...CLASE.reschedule, allowed: false, reason: 'DEPOSIT_PENDING' } }, false, false],
    ['cita, sin reservas en línea', { reschedule: { ...CLASE.reschedule, kind: 'appointment' as const } }, false, true],
  ])('«Cambiar horario» en una %s', async (_caso, cambios, enLinea, boton) => {
    const vencido = { cancellation: { ...cita().cancellation!, creditsUsed: 1, creditsLostToExpiry: 1 } }
    await abrir(cita({ ...cambios, ...vencido }), { venueInfo: { ...venue, publicBooking: { ...venue.publicBooking, enabled: enLinea } } })
    expect(Boolean(screen.queryByRole('button', { name: 'Cambiar horario' }))).toBe(boton)
    expect(Boolean(screen.queryByText('Para cambiarla, llama al negocio'))).toBe(!boton)
    // El cuadro de cancelar ofrece el mismo cambio cuando el paquete ya venció.
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    expect(Boolean(screen.queryByRole('button', { name: 'Cambiar horario' }))).toBe(boton)
  })

  it('volvió sin terminar: el botón sigue ahí; «Estamos confirmando»: no hay botón, tampoco cuando se acaban las consultas', async () => {
    await abrir(cita(), { depositReturn: true, paymentUnfinished: true })
    expect(pagar().disabled).toBe(false)
    cleanup()
    await abrir(cita(), { depositReturn: true }); sinBoton()
    await advance(40_000); sinBoton()
    expect(aviso()).toBe('Estamos confirmando tu pago…')
  })

  it('volvió de pagar OTRA cita y abrió ésta desde «Mi cuenta»: ésta sigue por pagar', async () => {
    await abrir(cita(), { depositReturn: true, returnIsForAnother: true })
    expect(aviso()).toBe('Falta tu anticipo de $300. Se descuenta de tu cuenta.')
    expect(pagar().disabled).toBe(false)
  })

  // El negocio se lo quitó (o nunca lo tuvo): el SERVIDOR deja todo en null.
  const SIN_ANTICIPO = { depositStatus: null, depositAmount: null, depositRequestedByStaff: false, ...NO_SE_PAGA('NOT_REQUESTED') }
  it('volvió sin pagar y el negocio le quitó el anticipo: al recargar no se le habla de un pago', async () => {
    await abrir(cita(SIN_ANTICIPO), { depositReturn: true, paymentUnfinished: true })
    expect(screen.getByText('OWN-A')).toBeTruthy(); expect(aviso()).toBeNull()
  })

  it('volvió sin pagar, se lo quitaron y toca «Pagar»: lee por qué, y nada de un pago', async () => {
    const mensaje = 'Esta cita no tiene un anticipo por pagar.'
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(Object.assign(new Error(mensaje), { status: 409, data: { code: 'DEPOSIT_NOT_PAYABLE' } }))
    await abrir(cita(), { depositReturn: true, paymentUnfinished: true })
    vi.mocked(api.getReservation).mockResolvedValue(cita(SIN_ANTICIPO))
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe(mensaje); expect(aviso()).toBeNull()
  })

  it.each([
    ['', () => vi.mocked(api.getReservation).mockResolvedValue(cita(SIN_ANTICIPO))],
    [' (y falló releer la cita)', () => vi.mocked(api.getReservation).mockRejectedValue(new TypeError('offline'))],
  ])('no se podía pagar%s, el negocio lo vuelve a pedir y toca «Consultar de nuevo»: sólo «Falta tu anticipo», sin el aviso viejo', async (_caso, releer) => {
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(Object.assign(new Error('Esta cita no tiene un anticipo por pagar.'), { status: 409, data: { code: 'DEPOSIT_NOT_PAYABLE' } }))
    await abrir()
    releer()
    fireEvent.click(pagar()); await flush()
    expect(screen.getByRole('alert').textContent).toBe('Esta cita no tiene un anticipo por pagar.')
    vi.mocked(api.getReservation).mockResolvedValue(cita())
    fireEvent.click(screen.getByRole('button', { name: 'Consultar de nuevo' })); await flush()
    expect(aviso()).toBe('Falta tu anticipo de $300. Se descuenta de tu cuenta.')
    expect(pagar().disabled).toBe(false); expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['sin depósito', SIN_ANTICIPO, null],
    ['con su depósito en línea por pagar', { status: 'PENDING', depositRequestedByStaff: false }, 'Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
  ])('volvió de pagar OTRA cita y abrió desde «Mi cuenta» una %s: no hereda el aviso de ese pago', async (_caso, cambios, texto) => {
    await abrir(cita(cambios), { depositReturn: true, returnIsForAnother: true })
    expect(aviso()).toBe(texto)
  })

  it('clase recién pagada: «Tu reservación» con el aviso, no la pantalla de «tu lugar está apartado» (ya lo estaba)', async () => {
    await abrir(cita({ ...PAGADO, className: 'Lagree' }), { depositReturn: true, confirmacionDeClase: () => 'APARTADO' })
    expect(screen.queryByText('APARTADO')).toBeNull()
    expect(aviso()).toBe('Ya pagaste tu anticipo de $300. Menciónalo al pagar el resto.')
  })

  it.each([
    ['ya no recibe pagos en línea', NO_SE_PAGA('ONLINE_CHARGES_OFF'), 'El negocio no está recibiendo pagos en línea por ahora. Puedes pagar al llegar.', 'Online payments are off right now. You can pay when you arrive.'],
    ['ya registró su llegada', { status: 'CHECKED_IN', ...NO_SE_PAGA('ARRIVED') }, 'Si falta algo, lo pagas en el negocio.', 'If anything is left, you’ll pay it there.'],
    ['ya se pagó en otro lado', PAGADO, 'Ya pagaste tu anticipo de $300. Menciónalo al pagar el resto.', 'Your MX$300 deposit is paid. Mention it when you pay the rest.'],
  ] as const)('409 y al releer la página ya dice por qué (%s): sólo ese aviso', async (_caso, cambios, es, en) => {
    vi.mocked(api.payRequestedDeposit).mockRejectedValue(Object.assign(new Error('Mensaje del SERVIDOR'), { status: 409, data: { code: 'DEPOSIT_NOT_PAYABLE' } }))
    for (const [locale, texto] of [['es', es], ['en', en]] as const) {
      await abrir(cita(), { locale, t: createT(locale) })
      vi.mocked(api.getReservation).mockResolvedValue(cita(cambios))
      fireEvent.click(screen.getByRole('button', { name: /^(Pagar anticipo|Pay deposit)/ })); await flush()
      expect(aviso()).toBe(texto); expect(screen.queryByRole('alert')).toBeNull()
      cleanup()
    }
  })

  it('su cita cambió mientras cancelaba, con el anticipo pagado: ese aviso sí sale junto al del anticipo', async () => {
    vi.mocked(api.cancelReservation).mockRejectedValue(Object.assign(new Error('x'), { status: 409, data: { code: 'RESERVATION_CHANGED' } }))
    await abrir(cita(PAGADO))
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar Reservación' })); await flush()
    fireEvent.click(screen.getByRole('button', { name: createT('es')('manage.cancelConfirm') })); await flush()
    expect(screen.getByRole('alert').textContent).toBe(createT('es')('manage.reservationChangedGeneric'))
    expect(aviso()).toContain('Ya pagaste tu anticipo')
  })

  it('por pagar: lee la cita una vez; viniendo de pagar sigue consultando como hoy', async () => {
    await abrir(); await advance(40_000)
    expect(api.getReservation).toHaveBeenCalledTimes(1)
    cleanup(); vi.mocked(api.getReservation).mockClear()
    await abrir(cita(), { depositReturn: true }); await advance(40_000)
    expect(api.getReservation).toHaveBeenCalledTimes(12)
  })

  it.each([
    ['DEPOSIT_PENDING', null], ['DEPOSIT_REFUNDED', 'renglon'], ['OTRO_MOTIVO', 'renglon'], [undefined, 'renglon'], [null, 'renglon'],
  ])('clase que no se puede cambiar por %s → sale: %s', async (reason, sale) => {
    for (const [locale, texto] of [['es', 'Para cambiarla, llama al negocio'], ['en', 'To change it, call the business']] as const) {
      const t = createT(locale)
      const { container } = await abrir(cita({ ...PAGADO, reschedule: { allowed: false, minHoursBeforeStart: 2, productId: 'p', reason } }), { locale, t })
      expect(Boolean(screen.queryByText(texto))).toBe(sale === 'renglon')
      expect(screen.queryByRole('button', { name: t('manage.rescheduleButton') })).toBeNull()
      expect(container.textContent).not.toMatch(/DEPOSIT_|OTRO_MOTIVO|Falta tu anticipo/)
      cleanup()
    }
  })

  // Auditoría de pantallas #4 (hz:0e9fdf20:D4): lo que pagó al reservar también puede estar devuelto o ya haber empezado.
  it.each([
    ['clase devuelta', 'class', 'DEPOSIT_REFUNDED', { refundStatus: 'SUCCEEDED' }],
    ['clase que ya empezó', 'class', 'ALREADY_STARTED', {}],
    ['cita que ya empezó', 'appointment', 'ALREADY_STARTED', {}],
  ] as const)('%s, sin anticipo del personal: «Para cambiarla, llama al negocio», nunca el botón gris', async (_caso, kind, reason, cambios) => {
    for (const [locale, texto] of [['es', 'Para cambiarla, llama al negocio'], ['en', 'To change it, call the business']] as const) {
      const t = createT(locale)
      const { container } = await abrir(cita({
        ...PAGADO, depositRequestedByStaff: false, ...cambios, reschedule: { allowed: false, kind, minHoursBeforeStart: 2, productId: 'p', reason },
      }), { locale, t })
      expect(screen.getByText(texto)).toBeTruthy()
      expect(screen.queryByRole('button', { name: t('manage.rescheduleButton') })).toBeNull()
      expect(container.textContent).not.toMatch(/anticipo|DEPOSIT_|ALREADY_/i)
      cleanup()
    }
  })

  it.each([
    ['por pagar', {}, false], ['volvió de pagar y falta el aviso', {}, false], ['pagado', PAGADO, true],
    ['depósito en línea pendiente, como hoy', { depositRequestedByStaff: false }, true],
  ])('¿sale lo que se paga en la cita? · %s', async (caso, cambios, sale) => {
    await abrir(cita({ aPagarEnLaCita: 500, ...cambios }), { depositReturn: caso.startsWith('volvió') })
    expect(Boolean(screen.queryByText('Pagas $500 en la cita'))).toBe(sale)
  })

  // hz:0f02ba7c:D9: el motivo vale igual para lo que pagó al reservar, y ella no lo resuelve aquí.
  it('clase reservada en línea con el pago en disputa: «Para cambiarla, llama al negocio», nunca el botón gris', async () => {
    await abrir(cita({ depositStatus: 'DISPUTED', depositRequestedByStaff: false, reschedule: { ...CLASE.reschedule, allowed: false, reason: 'DEPOSIT_DISPUTED' } }))
    expect(aviso()).toBe('Reclamaste este pago a tu banco.')
    expect(screen.getByText('Para cambiarla, llama al negocio')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cambiar horario' })).toBeNull()
  })

  // Un SERVIDOR anterior no manda los campos; el de ahora manda `false` si no lo pidió el personal.
  describe.each([
    ['sin los campos nuevos', { depositRequestedByStaff: undefined, depositPayable: undefined }],
    ['en `false`', { depositRequestedByStaff: false, depositPayable: { ok: false, motivo: 'NOT_REQUESTED' } }],
  ])('%s, todo como hoy', (_nombre, sinAnticipo) => {
    it.each([
      [{ status: 'PENDING' }, {}, 'Esperando tu pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
      [{ status: 'PENDING' }, { depositReturn: true, paymentUnfinished: true, paymentCancelled: true }, 'No se completó el pago. Si no lo terminas, tu lugar se libera solo cuando venza el enlace de pago'],
      [{}, { depositReturn: true }, 'Estamos confirmando el depósito'],
      [{}, {}, 'Aún no se confirma'],
      [{ depositStatus: 'PAID' }, {}, 'Pago recibido'],
    ])('%j %j → «%s»', async (cambios, regreso, texto) => {
      await abrir(cita({ ...sinAnticipo, ...cambios, reschedule: { allowed: false, minHoursBeforeStart: 2, productId: 'p', reason: 'DEPOSIT_PENDING' } }), regreso)
      expect(aviso()).toBe(texto); sinBoton()
      // hz:0f02ba7c:D9: sin pagar no se cambia, y ya lo explica el aviso: ni el botón gris ni «llama al negocio».
      expect(screen.queryByRole('button', { name: 'Cambiar horario' })).toBeNull()
      expect(screen.queryByText('Para cambiarla, llama al negocio')).toBeNull()
      await advance(40_000)
      expect(api.getReservation).toHaveBeenCalledTimes('depositStatus' in cambios ? 1 : 12)
    })
  })
})
