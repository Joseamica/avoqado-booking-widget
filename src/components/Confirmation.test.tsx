import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicBookingResult, PublicCancellationPolicy, PublicReservationDetail, PublicVenueInfo } from '../types'
import { Confirmation, ConfirmacionDeClase } from './Confirmation'
import { ManageBooking } from './ManageBooking'
import { AppointmentConfirmation } from './AppointmentConfirmation'
import { DatePicker } from './DatePicker'
import { borrarSesion, guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import { entroAqui, selectedModifiers } from '../state/booking'

vi.mock('../api/booking', () => ({
  getReservation: vi.fn(), cancelReservation: vi.fn(), cancelHold: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleAppointment: vi.fn(),
}))

const t = createT('es')
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: 'Calle Uno 10', phone: null,
  timezone: 'America/Mexico_City', products: [],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
const texto = () => document.body.textContent ?? ''
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

type Props = Parameters<typeof ConfirmacionDeClase>[0]
// Jueves 8 de octubre de 2026, 15:00–15:50 en CDMX, con Fer en el lugar 3.
function pinta(extra: Partial<Props> = {}) {
  const props: Props = {
    clase: 'Lagree', startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z', timeZone: 'America/Mexico_City',
    coach: 'Fer Ruiz', lugares: ['3'], confirmationCode: 'OK-1', nombre: 'Ana', canje: null, pago: null, politica: null,
    negocio: 'Studio A', direccion: 'Calle Uno 10', puedeEscribir: true, conCuenta: true,
    onVerMisReservas: vi.fn(), onVerPaquetes: vi.fn(), onOtraClase: vi.fn(), onVerMiCuenta: vi.fn(), t,
    ...extra,
  }
  const r = render(<ConfirmacionDeClase {...props} />)
  return { ...r, props }
}
const saldo = (extra: Partial<NonNullable<NonNullable<Props['canje']>['saldo']>> = {}) => ({
  packName: 'Paquete de 5', remaining: 3, original: 5, unlimited: false, expiresAt: '2026-12-11T18:00:00Z', ...extra,
})

describe('«¡Tu lugar está apartado!» (Task 14)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')) })

  it('dice qué clase, cuándo, con quién y en qué lugar; «Lugar 3» sale tal como se le pasa, sin buscarlo en un mapa', () => {
    pinta()
    expect(screen.getByRole('heading', { name: '¡Tu lugar está apartado!' })).toBeTruthy()
    expect(screen.getByText('Te esperamos, Ana')).toBeTruthy()
    expect(screen.getByText('Lagree')).toBeTruthy()
    expect(screen.getByText('Jueves 8 de octubre · 15:00 – 15:50')).toBeTruthy()
    expect(screen.getByText('Fer Ruiz')).toBeTruthy()
    expect(screen.getByText('Coach')).toBeTruthy()
    expect(screen.getByText('Lugar 3')).toBeTruthy()
  })

  it('con 2 lugares: «Lugares 3, 4»', () => {
    pinta({ lugares: ['3', '4'] })
    expect(screen.getByText('Lugares 3, 4')).toBeTruthy()
  })

  it('sin coach ni lugares (clase sin mapa) no deja renglones vacíos', () => {
    pinta({ coach: null, lugares: [] })
    expect(screen.queryByText('Coach')).toBeNull()
    expect(texto()).not.toMatch(/Lugar/)
  })

  it('con paquete y el saldo del SERVIDOR: «Usaste 1 sesión · te quedan 3 de 5 (vencen el 11 dic)», con su paquete y su barra', () => {
    const { container } = pinta({ canje: { usadas: 1, saldo: saldo(), soloEstaClase: true } })
    expect(screen.getByText('Usaste 1 sesión · te quedan 3 de 5 (vencen el 11 dic)')).toBeTruthy()
    expect(screen.getByText('Tu paquete · Paquete de 5')).toBeTruthy()
    expect((container.querySelector('.avq-ls-barra i') as HTMLElement).style.width).toBe('60%')
  })

  it('con 2 lugares (`creditsUsed: 2`): «Usaste 2 sesiones · …»', () => {
    pinta({ lugares: ['3', '4'], canje: { usadas: 2, saldo: saldo({ remaining: 2 }), soloEstaClase: true } })
    expect(screen.getByText('Usaste 2 sesiones · te quedan 2 de 5 (vencen el 11 dic)')).toBeTruthy()
  })

  it('le queda una: «te queda 1 de 5 (vence el 11 dic)»; sin vencimiento, sin paréntesis', () => {
    pinta({ canje: { usadas: 1, saldo: saldo({ remaining: 1 }), soloEstaClase: true } })
    expect(screen.getByText('Usaste 1 sesión · te queda 1 de 5 (vence el 11 dic)')).toBeTruthy()
    cleanup()
    pinta({ canje: { usadas: 1, saldo: saldo({ expiresAt: null }), soloEstaClase: true } })
    expect(screen.getByText('Usaste 1 sesión · te quedan 3 de 5')).toBeTruthy()
  })

  it('al gastar la última: «Usaste tu última sesión de este paquete» y la invitación a ver paquetes', () => {
    const { props } = pinta({ canje: { usadas: 1, saldo: saldo({ remaining: 0 }), soloEstaClase: true } })
    expect(screen.getByText('Usaste tu última sesión de este paquete')).toBeTruthy()
    expect(texto()).not.toMatch(/te quedan|te queda/)
    fireEvent.click(screen.getByRole('button', { name: 'Ver paquetes' }))
    expect(props.onVerPaquetes).toHaveBeenCalledTimes(1)
    cleanup()
    pinta({ lugares: ['3', '4'], canje: { usadas: 2, saldo: saldo({ remaining: 0 }), soloEstaClase: true } })
    expect(screen.getByText('Usaste tus últimas 2 sesiones de este paquete')).toBeTruthy()
  })

  it('la última, sin paquetes que ofrecer: no hay botón «Ver paquetes»', () => {
    pinta({ canje: { usadas: 1, saldo: saldo({ remaining: 0 }), soloEstaClase: true }, onVerPaquetes: undefined })
    expect(screen.getByText('Usaste tu última sesión de este paquete')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ver paquetes' })).toBeNull()
  })

  it.each([
    [1, 'Usaste 1 sesión'],
    [2, 'Usaste 2 sesiones'],
  ])('SERVIDOR viejo (sin `creditBalance`), %i lugar(es): «%s», sin saldo', (usadas, linea) => {
    pinta({ canje: { usadas, saldo: null, soloEstaClase: true } })
    expect(screen.getByText(linea)).toBeTruthy()
    expect(texto()).not.toMatch(/te quedan|te queda|Tu paquete ·|vencen/)
  })

  it('un paquete que cubre varias clases habla de créditos', () => {
    pinta({ canje: { usadas: 1, saldo: saldo(), soloEstaClase: false } })
    expect(screen.getByText('Usaste 1 crédito · te quedan 3 de 5 (vencen el 11 dic)')).toBeTruthy()
    cleanup()
    pinta({ canje: { usadas: 1, saldo: saldo({ remaining: 0 }), soloEstaClase: false } })
    expect(screen.getByText('Usaste tu último crédito de este paquete')).toBeTruthy()
  })

  it.each([
    [1, 3, 'Usaste 1 clase · te quedan 3 de 5 (vencen el 11 dic)', 'You used 1 class · 3 of 5 left (expiring Dec 11)'],
    [2, 1, 'Usaste 2 clases · te queda 1 de 5 (vence el 11 dic)', 'You used 2 classes · 1 of 5 left (expiring Dec 11)'],
    [1, 0, 'Usaste tu última clase de este paquete', 'You used the last class of this package'],
    [2, 0, 'Usaste tus últimas 2 clases de este paquete', 'You used the last 2 classes of this package'],
  ])('hz:cf6cbc51:D5: un total para varias clases, usó %i y le quedan %i: «%s»', (usadas, remaining, es, en) => {
    const canje = { usadas, saldo: saldo({ remaining }), soloEstaClase: false, sonClases: true }
    pinta({ canje })
    expect(screen.getByText(es)).toBeTruthy()
    cleanup()
    pinta({ canje, t: createT('en') })
    expect(screen.getByText(en)).toBeTruthy()
  })

  it('Ilimitado: «Usaste tu Ilimitado», nunca sus números internos ni su barra', () => {
    const { container } = pinta({
      canje: { usadas: 1, saldo: saldo({ packName: 'Mensual Ilimitado', remaining: 99998, original: 99999, unlimited: true, expiresAt: '2026-12-20T18:00:00Z' }) },
    })
    expect(screen.getByText('Usaste tu Ilimitado (vence el 20 dic)')).toBeTruthy()
    expect(texto()).not.toMatch(/9999/)
    expect(container.querySelector('.avq-ls-barra')).toBeNull()
    cleanup()
    // Tras «sí quedó» no hay saldo del SERVIDOR: el pedido dice que fue con su Ilimitado.
    pinta({ canje: { usadas: 1, saldo: null, ilimitado: true } })
    expect(screen.getByText('Usaste tu Ilimitado')).toBeTruthy()
  })

  it('fix r1 #3: el pedido dice Ilimitado aunque el saldo del SERVIDOR no lo marque ⇒ nunca sus números', () => {
    const { container } = pinta({
      canje: { usadas: 1, saldo: saldo({ packName: 'Mensual Ilimitado', remaining: 99998, original: 99999, unlimited: false }), ilimitado: true },
    })
    expect(screen.getByText('Usaste tu Ilimitado (vence el 11 dic)')).toBeTruthy()
    expect(texto()).not.toMatch(/9999|Tu paquete ·/)
    expect(container.querySelector('.avq-ls-barra')).toBeNull()
  })

  it('«Ver o cambiar esta reserva» sólo con cuenta (la invitada ya tiene «Ver mi reserva»)', () => {
    const onVerEstaReserva = vi.fn()
    pinta({ onVerEstaReserva })
    fireEvent.click(screen.getByRole('button', { name: 'Ver o cambiar esta reserva' }))
    expect(onVerEstaReserva).toHaveBeenCalledTimes(1)
    cleanup()
    pinta({ onVerEstaReserva, conCuenta: false })
    expect(screen.queryByRole('button', { name: 'Ver o cambiar esta reserva' })).toBeNull()
  })

  it('con tarjeta o en el estudio lo dice; sin monto (precios apagados) no enseña cantidades', () => {
    pinta({ pago: { forma: 'tarjeta', monto: 325 } })
    expect(screen.getByText('Pagaste $325 con tarjeta')).toBeTruthy()
    cleanup()
    pinta({ pago: { forma: 'estudio', monto: 325 } })
    expect(screen.getByText('Pagas $325 en el estudio')).toBeTruthy()
    cleanup()
    pinta({ pago: { forma: 'estudio', monto: null } })
    expect(screen.getByText('Pagas en el estudio')).toBeTruthy()
    expect(texto()).not.toContain('$')
  })

  it('la línea de política, si la hay; sin política del SERVIDOR, ninguna', () => {
    pinta({ politica: 'Cancela gratis hasta el miércoles 7 a las 15:00 y la sesión regresa a tu paquete.' })
    expect(screen.getByText('Cancela gratis hasta el miércoles 7 a las 15:00 y la sesión regresa a tu paquete.')).toBeTruthy()
    cleanup()
    pinta({ politica: null })
    expect(texto()).not.toMatch(/[Cc]ancela/)
  })

  it('«Agregar a mi calendario» ofrece Google Calendar (con su clase y su hora) y el archivo para Apple u Outlook', async () => {
    vi.useRealTimers()
    const blobs: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:x' }, revokeObjectURL: () => {} }))
    const clic = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    pinta()
    const boton = screen.getByRole('button', { name: 'Agregar a mi calendario' })
    expect(boton.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(boton)
    expect(boton.getAttribute('aria-expanded')).toBe('true')
    const google = new URL((screen.getByRole('link', { name: 'Google Calendar' }) as HTMLAnchorElement).href)
    expect(google.searchParams.get('dates')).toBe('20261008T210000Z/20261008T215000Z')
    expect(google.searchParams.get('text')).toBe('Lagree · Studio A')
    expect(google.searchParams.get('location')).toBe('Calle Uno 10')
    fireEvent.click(screen.getByRole('button', { name: 'Apple u Outlook (.ics)' }))
    expect(blobs).toHaveLength(1)
    expect((clic.mock.contexts[0] as HTMLAnchorElement).download).toBe('reserva-OK-1.ics')
    const ics = await new Promise<string>(ok => {
      const r = new FileReader()
      r.onload = () => ok(String(r.result))
      r.readAsText(blobs[0])
    })
    expect(ics).toContain('DTSTART:20261008T210000Z')
    expect(ics).toContain('DTEND:20261008T215000Z')
    expect(ics).toContain('SUMMARY:Lagree · Studio A')
    expect(ics).toContain('UID:OK-1@avoqado.io')
    expect(ics).toContain('LOCATION:Calle Uno 10')
  })

  it('«Ver mis reservas» con cuenta; sin cuenta, «Ver mi reserva» (la de esta reserva)', () => {
    const { props } = pinta()
    fireEvent.click(screen.getByRole('button', { name: 'Ver mis reservas' }))
    expect(props.onVerMisReservas).toHaveBeenCalledTimes(1)
    cleanup()
    const sin = pinta({ conCuenta: false })
    expect(screen.queryByRole('button', { name: 'Ver mis reservas' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ver mi reserva' }))
    expect(sin.props.onVerMisReservas).toHaveBeenCalledTimes(1)
  })

  it('«¿Dudas? Escríbenos» sólo si el negocio recibe mensajes, y abre el chat', () => {
    const abrir = vi.fn()
    window.addEventListener('avoqado:open-chat', abrir)
    try {
      pinta()
      fireEvent.click(screen.getByRole('button', { name: '¿Dudas? Escríbenos' }))
      expect(abrir).toHaveBeenCalledTimes(1)
      cleanup()
      pinta({ puedeEscribir: false })
      expect(screen.queryByRole('button', { name: '¿Dudas? Escríbenos' })).toBeNull()
    } finally {
      window.removeEventListener('avoqado:open-chat', abrir)
    }
  })

  it('«Reservar otra clase» vuelve al horario', () => {
    const { props } = pinta()
    fireEvent.click(screen.getByRole('button', { name: 'Reservar otra clase' }))
    expect(props.onOtraClase).toHaveBeenCalledTimes(1)
  })

  it('si la cuenta del estudio ya no es la que reservó: «No pudimos confirmar tu reserva. Revisa «Mi cuenta»», sin un solo dato de la reserva', () => {
    const { props } = pinta({ cambioDeCuenta: true, canje: { usadas: 1, saldo: saldo() } })
    expect(screen.getByText('No pudimos confirmar tu reserva')).toBeTruthy()
    expect(screen.getByText('Revisa «Mi cuenta».')).toBeTruthy()
    expect(texto()).not.toMatch(/apartado|Lagree|Fer|Lugar|OK-1|Usaste|Ana/)
    fireEvent.click(screen.getByRole('button', { name: 'Ver mi cuenta' }))
    expect(props.onVerMiCuenta).toHaveBeenCalledTimes(1)
  })

  it('el código de la reserva queda a la vista, en chico', () => {
    pinta()
    expect(screen.getByText('OK-1')).toBeTruthy()
  })

  it('en inglés', () => {
    pinta({ t: createT('en'), canje: { usadas: 1, saldo: saldo(), soloEstaClase: true } })
    expect(screen.getByRole('heading', { name: 'Your spot is reserved!' })).toBeTruthy()
    expect(screen.getByText('Thursday, October 8 · 3:00 PM – 3:50 PM')).toBeTruthy()
    expect(screen.getByText('You used 1 session · 3 of 5 left (expiring Dec 11)')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'View my bookings' })).toBeTruthy()
  })

  it('celular (≤ 640 px): sin margen propio (28 px en total, W2); título de 28 px, texto de 17 px y botones de 56 px', () => {
    const { container } = pinta()
    const css = container.querySelector('style')?.textContent ?? ''
    const celular = css.slice(css.indexOf('@media (max-width: 640px)'))
    expect(celular).not.toMatch(/\.avq-listo \{[^}]*padding-inline/)
    expect(celular).toMatch(/\.avq-ls-titulo \{[^}]*font-size: 28px/)
    expect(celular).toMatch(/\.avq-ls-cuando[^{]*\{[^}]*font-size: 17px/)
    expect(celular).toMatch(/\.avq-ls-btn[^{]*\{[^}]*min-height: 56px/)
    // En la computadora: 26 px y 52 px.
    const compu = css.slice(0, css.indexOf('@media (max-width: 640px)'))
    expect(compu).toMatch(/\.avq-ls-titulo \{[^}]*font-size: 26px/)
    expect(compu).toMatch(/\.avq-ls-btn[^{]*\{[^}]*min-height: 52px/)
  })
})

describe('pedir para la salida, en «¡Tu lugar está apartado!» (hz:a5bfc2b4:D1)', () => {
  const cuenta = { slug: 'studio-a', token: 'tok-ana' }
  const OFERTA = { permitido: true, clase: 'Lagree', salida: '2026-10-08T21:50:00.000Z', cierre: '2026-10-08T22:20:00.000Z', libres: 4 }
  const responde = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z'))
    fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock)
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [], guardadaEn: Date.now(),
    })
    entroAqui('studio-a', leerSesion('studio-a')!)
  })
  afterEach(() => borrarSesion('studio-a'))

  it('mientras pregunta, la pantalla es la de hoy; al llegar, sale entre lo que gastó de su paquete y las acciones', async () => {
    let llega: (r: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise(ok => { llega = ok }))
    const canje = { usadas: 1, saldo: saldo(), soloEstaClase: true }
    const deHoy = pinta({ canje }).container.innerHTML
    cleanup()
    const { container } = pinta({ canje, cuenta }); await flush()
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/venues\/studio-a\/ordering\/salida\/OK-1$/)
    expect(container.innerHTML).toBe(deHoy)
    llega(responde(OFERTA)); await flush(); await flush()
    expect(screen.getByText('Lo tienes listo a tu salida, 15:50.')).toBeTruthy()
    const orden = [container.querySelector('.avq-ls-uso')!, screen.getByRole('link', { name: 'Pedir' }), container.querySelector('.avq-ls-acciones')!]
    expect(orden[0].compareDocumentPosition(orden[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(orden[1].compareDocumentPosition(orden[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // El mismo botón que los secundarios de esta pantalla (alto, letra y anillo de foco).
    fireEvent.click(screen.getByRole('button', { name: 'Agregar a mi calendario' }))
    expect(screen.getByRole('link', { name: 'Pedir' }).className).toBe(screen.getByRole('link', { name: 'Google Calendar' }).className)
  })

  it('si no se puede (404 de un SERVIDOR viejo), la pantalla queda igual que hoy', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }))
    const deHoy = pinta().container.innerHTML
    cleanup()
    const { container } = pinta({ cuenta }); await flush(); await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(container.innerHTML).toBe(deHoy)
  })

  it('si la cuenta ya no es la que reservó, ni pregunta ni enseña nada', async () => {
    pinta({ cuenta, cambioDeCuenta: true }); await flush()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('link', { name: 'Pedir' })).toBeNull()
  })
})

describe('al volver de Stripe (Task 14): «¡Tu lugar está apartado!» sólo con la reserva CONFIRMED y el depósito pagado', () => {
  const clase = (extra: Partial<PublicReservationDetail> = {}): PublicReservationDetail => ({
    confirmationCode: 'OK-9', status: 'CONFIRMED', startsAt: '2026-10-08T21:00:00Z', endsAt: '2026-10-08T21:50:00Z',
    duration: 50, partySize: 1, guestName: 'Ana', product: { id: 'class-a', name: 'Lagree', price: 325 }, assignedStaff: null,
    table: null, specialRequests: null, depositAmount: 325, depositStatus: 'PAID',
    className: 'Lagree', instructorName: 'Fer Ruiz', spotIds: ['3'],
    cancellation: { allowed: true, minHoursBeforeStart: 2, creditsUsed: 0, creditsRefundable: 0, refundPercent: 0, policyLabel: '' },
    ...extra,
  })
  const base = { venueSlug: 'studio-a', cancelSecret: 'sec-9', timezone: venue.timezone, venueInfo: venue, t, onBack: vi.fn() }
  const listo = vi.fn((r: PublicReservationDetail, verGestion: () => void) => (
    <div>
      <h1>apartado {r.className} · Lugar {r.spotIds?.join(', ')}</h1>
      <button type="button" onClick={verGestion}>gestionar</button>
    </div>
  ))
  beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); listo.mockClear() })

  it('CONFIRMED y pagada ⇒ la pantalla de «Listo», con los lugares guardados; «Ver mi reserva» deja ver «Gestionar»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(clase())
    render(<ManageBooking {...base} depositReturn confirmacionDeClase={listo} />); await flush()
    expect(screen.getByRole('heading', { name: 'apartado Lagree · Lugar 3' })).toBeTruthy()
    expect(screen.queryByText('Tu Reservación')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'gestionar' })); await flush()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
  })

  it.each([
    ['sigue pendiente', { status: 'PENDING', depositStatus: 'PENDING' }],
    ['falló o venció', { status: 'CANCELLED', depositStatus: 'EXPIRED' }],
    ['pagada, pero el estudio aún no la confirma', { status: 'PENDING', depositStatus: 'PAID' }],
    ['reembolsada', { status: 'CANCELLED', depositStatus: 'REFUNDED' }],
  ])('%s ⇒ «Gestionar» como hoy, con su aviso', async (_caso, extra) => {
    vi.mocked(api.getReservation).mockResolvedValue(clase(extra))
    render(<ManageBooking {...base} depositReturn confirmacionDeClase={listo} />); await flush()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(screen.getByRole('status')).toBeTruthy()
    expect(listo).not.toHaveBeenCalled()
  })

  it('mientras llega el aviso del banco espera en «Gestionar»; cuando se confirma, la pantalla de «Listo»', async () => {
    vi.mocked(api.getReservation)
      .mockResolvedValueOnce(clase({ status: 'PENDING', depositStatus: 'PENDING' }))
      .mockResolvedValue(clase())
    render(<ManageBooking {...base} depositReturn confirmacionDeClase={listo} />); await flush()
    expect(screen.getByText('Estamos confirmando el depósito')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(2500) }); await flush()
    expect(screen.getByRole('heading', { name: 'apartado Lagree · Lugar 3' })).toBeTruthy()
  })

  it('sin volver de Stripe (la liga del correo), una clase confirmada abre «Gestionar»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(clase())
    render(<ManageBooking {...base} confirmacionDeClase={listo} />); await flush()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(listo).not.toHaveBeenCalled()
  })

  it('una cita (sin `className`) se queda en «Gestionar»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue(clase({ className: undefined, instructorName: undefined, spotIds: undefined }))
    render(<ManageBooking {...base} depositReturn confirmacionDeClase={listo} />); await flush()
    expect(screen.getByText('Tu Reservación')).toBeTruthy()
    expect(listo).not.toHaveBeenCalled()
  })
})

describe('ninguna fecha con « De » (Task 14)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')) })
  const sinCapitalize = (el: Element) => expect(el.outerHTML).not.toMatch(/capitalize/)
  const reserva: PublicBookingResult = {
    confirmationCode: 'C-1', cancelSecret: 's-1', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    status: 'CONFIRMED', depositRequired: false, depositAmount: null,
  }

  it('Confirmation (la de siempre): sólo la primera letra en mayúscula', () => {
    const { container } = render(<Confirmation booking={reserva} venueInfo={venue} onManageBooking={vi.fn()} onNewBooking={vi.fn()} t={t} />)
    const fecha = [...container.querySelectorAll('p')].find(p => /octubre|October/.test(p.textContent ?? ''))!
    expect(fecha.textContent![0]).toBe(fecha.textContent![0].toLocaleUpperCase())
    expect(fecha.textContent).not.toMatch(/ De /)
    sinCapitalize(container)
  })

  // hz:3b3000c9:D1: decía «Pagás al llegar al estudio», escrito a mano, en cualquier giro y también en inglés.
  it.each([
    ['es', 'FITNESS', 'Pagas en el estudio'], ['es', 'SPA', 'Pagas al llegar'], ['en', 'SPA', 'You pay when you arrive'],
  ] as const)('Confirmation con saldo por pagar (%s, %s): «%s»', (idioma, giro, aviso) => {
    render(<Confirmation booking={{ ...reserva, owesAtVenue: true, depositAmount: 200 }} venueInfo={venue} onManageBooking={vi.fn()} onNewBooking={vi.fn()} t={createT(idioma, giro)} />)
    expect(screen.getByText(aviso)).toBeTruthy()
  })

  it('«Gestionar»: «Jueves, 8 de octubre de 2026»', async () => {
    vi.mocked(api.getReservation).mockResolvedValue({
      confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
      duration: 60, partySize: 1, guestName: 'Ana', product: null, assignedStaff: null, table: null,
      specialRequests: null, depositAmount: null, depositStatus: null,
    })
    const { container } = render(<ManageBooking venueSlug="studio-a" cancelSecret="x" timezone={venue.timezone} venueInfo={venue} t={t} onBack={vi.fn()} />)
    await flush()
    expect(screen.getByText('Jueves, 8 de octubre de 2026')).toBeTruthy()
    sinCapitalize(container)
  })

  it('confirmación de una cita: «Jueves 8 de oct»', () => {
    const { container } = render(
      <AppointmentConfirmation booking={reserva} venueInfo={venue} selectedProducts={[]} onReschedule={vi.fn()} onCancel={vi.fn()}
        onBookAgain={vi.fn()} locale="es" t={t} />,
    )
    const h2 = [...container.querySelectorAll('h2')].find(x => /oct/.test(x.textContent ?? ''))!
    expect(h2.textContent).toMatch(/^Jueves 8 de oct/)
    sinCapitalize(h2)
  })

  it('calendario de citas: el mes en el idioma del widget («Octubre de 2026»), sin `capitalize`', () => {
    const { container } = render(<DatePicker selectedDate={null} onSelect={vi.fn()} timezone={venue.timezone} t={t} />)
    expect(screen.getByText('Octubre de 2026')).toBeTruthy()
    sinCapitalize(container)
    cleanup()
    render(<DatePicker selectedDate={null} onSelect={vi.fn()} timezone={venue.timezone} t={createT('en')} />)
    expect(screen.getByText('October 2026')).toBeTruthy()
  })
})

// hz:dfe25992:D17: con 60 min + un complemento de 20 desde las 10:00, el segundo servicio decía 11:00.
it('confirmación de una cita: la hora del segundo servicio suma los minutos de los complementos del primero', () => {
  const extra = { id: 'm', name: 'Masaje', price: 0, durationMin: 20, active: true }
  const servicio = (id: string, name: string) => ({ id, name, price: 100, duration: 60, type: 'APPOINTMENTS_SERVICE', modifierGroups: [{
    id: `g-${id}`, name: 'Extras', description: null, required: false, allowMultiple: true, minSelections: 0, maxSelections: null, displayOrder: 0, modifiers: [extra],
  }] }) as any
  selectedModifiers.value = [{ productId: 'a', modifierId: 'm', quantity: 1 }]
  render(<AppointmentConfirmation venueInfo={venue} selectedProducts={[servicio('a', 'Corte'), servicio('b', 'Tinte')]} locale="es" t={t}
    booking={{ confirmationCode: 'C', cancelSecret: 's', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T18:20:00Z', status: 'CONFIRMED', depositRequired: false, depositAmount: null }}
    onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} />)
  selectedModifiers.value = []
  expect(texto()).toMatch(/Tinte11:20/)
})

// hz:cf6cbc51:D1: la confirmación de una cita enseña lo que guardó el SERVIDOR (`cobro`), no sólo el prepago que no se cobró.
describe('D1 · confirmación de la cita con el cobro del SERVIDOR', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')) })
  const base: PublicBookingResult = {
    confirmationCode: 'C-2', cancelSecret: 's-2', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    status: 'CONFIRMED', depositRequired: false, depositAmount: null,
  }
  const pinta = (booking: PublicBookingResult) => render(
    <AppointmentConfirmation booking={booking} venueInfo={venue} selectedProducts={[]} onReschedule={vi.fn()} onCancel={vi.fn()}
      onBookAgain={vi.fn()} locale="es" t={t} />,
  )

  it('sin Stripe, corte $250 + tratamiento $400: «$650 a pagar en la cita», no sólo los $400 del prepago', () => {
    const { container } = pinta({
      ...base, owesAtVenue: true, depositAmount: 400,
      cobro: { aPagarHoy: 0, aPagarEnLaCita: 650, total: 650, precioVariable: false, forma: 'EN_EL_LOCAL' },
    })
    expect(container.textContent).toContain('$650 a pagar en la cita')
    expect(container.textContent).not.toContain('$400 a pagar en la cita')
  })

  // D1 + D7 juntos: con el cobro del SERVIDOR manda el cobro; el total que calculó la página (D7) sólo es para un SERVIDOR viejo.
  it('con cobro de $650 y la página calculando $250: «$650 a pagar en la cita»; sin cobro, los $250 de la página', () => {
    const extra = { onReschedule: vi.fn(), onCancel: vi.fn(), onBookAgain: vi.fn(), locale: 'es' as const, t }
    const { container, unmount } = render(
      <AppointmentConfirmation booking={{ ...base, owesAtVenue: true, depositAmount: 400,
        cobro: { aPagarHoy: 0, aPagarEnLaCita: 650, total: 650, precioVariable: false, forma: 'EN_EL_LOCAL' } }}
        venueInfo={venue} selectedProducts={[]} aPagarEnLaCita={250} {...extra} />,
    )
    expect(container.textContent).toContain('$650 a pagar en la cita')
    unmount()
    const viejo = render(
      <AppointmentConfirmation booking={{ ...base, owesAtVenue: true, depositAmount: 400 }} venueInfo={venue} selectedProducts={[]}
        aPagarEnLaCita={250} {...extra} />,
    )
    expect(viejo.container.textContent).toContain('$250 a pagar en la cita')
    expect(viejo.container.textContent).not.toContain('$400')
  })

  it('r2 #3 · cita que se paga en el local y espera la aprobación del negocio: lo dice', () => {
    const { container } = pinta({
      ...base, status: 'PENDING', owesAtVenue: true, depositAmount: 400, checkoutUrl: null,
      cobro: { aPagarHoy: 0, aPagarEnLaCita: 650, total: 650, precioVariable: false, forma: 'EN_EL_LOCAL' },
    })
    expect(container.textContent).toContain('Solicitud recibida')
  })
})

// hz:dfe25992:D36: decía siempre «Puedes cancelar o reprogramar tu cita antes de que comience», aunque el negocio pidiera horas de aviso.
describe('la confirmación dice la política de cancelación de ESE negocio', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')) })
  const EN_3_DIAS = '2026-10-09T18:00:00Z' // viernes 9, 12:00 en CDMX y 11:00 en Tijuana
  const EN_3_HORAS = '2026-10-06T21:00:00Z'
  const politica = (extra: Partial<PublicCancellationPolicy> = {}): PublicCancellationPolicy => ({
    allowCustomerCancel: true, minHoursBeforeStart: 24, creditRefundMode: 'TIME_BASED', creditFreeRefundHoursBefore: 48, creditLateRefundPercent: 50, ...extra,
  })
  const pinta = (p: PublicCancellationPolicy | null | undefined, startsAt = EN_3_DIAS, o: { locale?: 'es' | 'en'; timezone?: string; booking?: Partial<PublicBookingResult> } = {}) => {
    const locale = o.locale ?? 'es'
    render(
      <AppointmentConfirmation
        booking={{ confirmationCode: 'C-4', cancelSecret: 's-4', startsAt, endsAt: startsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null, ...o.booking }}
        venueInfo={{ ...venue, timezone: o.timezone ?? venue.timezone, cancellationPolicy: p }} selectedProducts={[]}
        onReschedule={vi.fn()} onCancel={vi.fn()} onBookAgain={vi.fn()} locale={locale} t={createT(locale)} />,
    )
    // La tarjeta completa: el título y la regla, sin ninguna liga ni otra promesa.
    return screen.queryByRole('heading', { name: /Política de cancelación|Cancellation policy/ })?.closest('section') ?? null
  }

  it.each([
    ['24 h de aviso y faltan 3 días', politica(), EN_3_DIAS, {}, 'Puedes cancelar en línea hasta el jueves 8 a las 12:00.'],
    ['la hora es la del NEGOCIO', politica(), EN_3_DIAS, { timezone: 'America/Tijuana' }, 'Puedes cancelar en línea hasta el jueves 8 a las 11:00.'],
    ['24 h de aviso y es en 3 h', politica(), EN_3_HORAS, {}, 'Ya no se puede cancelar en línea. Si necesitas cancelar, contacta al negocio.'],
    ['sin horas de aviso', politica({ minHoursBeforeStart: null }), EN_3_DIAS, {}, 'Puedes cancelar en línea hasta el viernes 9 a las 12:00.'],
    ['cancelar en línea apagado', politica({ allowCustomerCancel: false }), EN_3_DIAS, {}, 'Para cancelar, contacta al negocio.'],
    // Pagada con paquete: aquí no se sabe si es un Ilimitado ni cuánto regresa de cada paquete; lo dice «Cancelar», con la cuenta del SERVIDOR.
    ['pagada con paquete: no promete la sesión', politica(), EN_3_DIAS, { booking: { creditRedeemed: true, creditsUsed: 2 } }, 'Puedes cancelar en línea hasta el jueves 8 a las 12:00.'],
  ])('%s', (_caso, p, startsAt, o, regla) => {
    const tarjeta = pinta(p, startsAt, o)!
    expect(tarjeta.textContent).toBe(`Política de cancelación${regla}`)
    expect(document.querySelector('a[href="#"]')).toBeNull()
  })

  it.each([
    ['24 h de aviso y faltan 3 días', politica(), EN_3_DIAS, 'You can cancel online until Thursday, Oct 8 at 12:00 PM.'],
    ['24 h de aviso y es en 3 h', politica(), EN_3_HORAS, 'Online cancellation is no longer available. If you need to cancel, contact the business.'],
    ['cancelar en línea apagado', politica({ allowCustomerCancel: false }), EN_3_DIAS, 'To cancel, contact the business.'],
  ])('en inglés: %s', (_caso, p, startsAt, regla) => {
    expect(pinta(p, startsAt, { locale: 'en' })!.textContent).toBe(`Cancellation policy${regla}`)
    expect(document.querySelector('a[href="#"]')).toBeNull()
  })

  // Los dos botones abren «Gestionar», donde salen apagados y sin decir por qué: mejor no ofrecerlos. El plazo es el mismo para los dos.
  it.each([
    ['a tiempo', politica(), EN_3_DIAS, ['Reprogramar', 'Cancelar', 'Reservar de nuevo']],
    ['pasado el plazo', politica(), EN_3_HORAS, ['Reservar de nuevo']],
    ['cancelar en línea apagado', politica({ allowCustomerCancel: false }), EN_3_DIAS, ['Reprogramar', 'Reservar de nuevo']],
    ['apagado y pasado el plazo', politica({ allowCustomerCancel: false }), EN_3_HORAS, ['Reservar de nuevo']],
    ['SERVIDOR sin política (viejo)', undefined, EN_3_HORAS, ['Reprogramar', 'Cancelar', 'Reservar de nuevo']],
  ])('los botones dicen lo mismo que la regla: %s', (_caso, p, startsAt, botones) => {
    pinta(p, startsAt)
    expect(screen.getAllByRole('button').map(b => b.textContent).filter(x => x !== 'Añadir al calendario')).toEqual(botones)
  })

  it.each([['no la manda (viejo)', undefined], ['la manda incompleta', null]])('si el SERVIDOR %s, no sale la tarjeta: no se inventa', (_caso, p) => {
    expect(pinta(p)).toBeNull()
    expect(texto()).toContain('Gracias por tu reserva')
    expect(texto()).not.toMatch(/antes de que comience|política/i)
  })
})

describe('la fecha sale en el idioma de la página, no en el del teléfono (hz:0ce0cab8:D3)', () => {
  it.each([['es', 'Jueves, 8 de octubre de 2026', /10:00 a\.\s?m\./], ['en', 'Thursday, October 8, 2026', /10:00\sAM/]] as const)('en %s', (locale, fecha, hora) => {
    render(<Confirmation booking={{ confirmationCode: 'C-1', cancelSecret: 's-1', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', status: 'CONFIRMED', depositRequired: false, depositAmount: null }} venueInfo={venue} onManageBooking={vi.fn()} onNewBooking={vi.fn()} t={createT(locale)} />)
    expect(screen.getByText(fecha)).toBeTruthy()
    expect(texto()).toMatch(hora)
  })
})

// hz:a71fa74a:D1: decía «Te llamaremos al <teléfono del NEGOCIO>»: la clienta leía un número que no era el suyo.
describe('la confirmación de la cita dice de quién es el teléfono', () => {
  const reserva: PublicBookingResult = {
    confirmationCode: 'C-3', cancelSecret: 's-3', startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z',
    status: 'CONFIRMED', depositRequired: false, depositAmount: null,
  }
  const pinta = (phone: string | null, locale: 'es' | 'en' = 'es') => render(
    <AppointmentConfirmation booking={reserva} venueInfo={{ ...venue, phone }} selectedProducts={[]} onReschedule={vi.fn()}
      onCancel={vi.fn()} onBookAgain={vi.fn()} locale={locale} t={createT(locale)} />,
  )

  it('es el del negocio, se puede tocar para llamar y no promete una llamada', () => {
    pinta('+52 55 1234 5678')
    expect(texto()).toContain('¿Dudas o cambios?Llama a Studio A: +52 55 1234 5678')
    expect(screen.getByRole('link', { name: '+52 55 1234 5678' }).getAttribute('href')).toBe('tel:+525512345678')
    expect(texto()).not.toMatch(/te llamaremos/i)
    cleanup()
    pinta('5512345678', 'en')
    expect(texto()).toContain('Questions or changes?Call Studio A: 5512345678')
    expect(texto()).not.toMatch(/we'll call you/i)
  })

  it('negocio sin teléfono: no sale el recuadro', () => {
    pinta(null)
    expect(texto()).not.toContain('¿Dudas o cambios?')
  })

  it('el evento del calendario sale en el idioma de la clienta', async () => {
    const blobs: Blob[] = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => { blobs.push(b); return 'blob:x' }, revokeObjectURL: () => {} }))
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    pinta(null)
    fireEvent.click(screen.getByRole('button', { name: 'Añadir al calendario' }))
    cleanup()
    render(<Confirmation booking={reserva} venueInfo={venue} onManageBooking={vi.fn()} onNewBooking={vi.fn()} t={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Descargar .ics' }))
    const abre = vi.spyOn(window, 'open').mockReturnValue(null)
    fireEvent.click(screen.getByRole('button', { name: 'Agregar a Google Calendar' }))
    const google = new URL(String(abre.mock.calls[0][0]))
    expect(google.searchParams.get('text')).toBe('Reserva en Studio A')
    expect(google.searchParams.get('details')).toBe('Código de confirmación: C-3')
    expect(blobs).toHaveLength(2)
    for (const b of blobs) {
      const ics = await new Promise<string>(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsText(b) })
      expect(ics).toContain('SUMMARY:Reserva en Studio A')
      expect(ics).toContain('DESCRIPTION:Código de confirmación: C-3')
    }
  })
})
