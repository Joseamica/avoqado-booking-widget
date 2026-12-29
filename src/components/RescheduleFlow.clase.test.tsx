import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RescheduleFlow } from './RescheduleFlow'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicSlot, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({
  getAvailability: vi.fn(), rescheduleReservation: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), cancelHold: vi.fn(),
}))

const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null,
  timezone: 'America/Mexico_City', products: [{ id: 'p-yoga', name: 'Yoga', type: 'CLASS', duration: 60, layoutConfig: null } as any],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: false },
}
const reserva = {
  confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2099-01-14T16:00:00Z', endsAt: '2099-01-14T17:00:00Z', duration: 60,
  partySize: 1, guestName: 'Ana', product: { id: 'p-yoga', name: 'Yoga' }, assignedStaff: null, table: null, specialRequests: null,
  depositAmount: null, depositStatus: null, classSessionId: 'cs-actual', reschedule: { kind: 'class', productId: 'p-yoga' },
} as unknown as PublicReservationDetail
const slot = (id: string, startsAt: string) => ({ startsAt, endsAt: startsAt, available: true, classSessionId: id, capacity: 10, remaining: 10 }) as unknown as PublicSlot

async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
/** Deja pasar `ms` del reloj y lo que esté pendiente. */
async function pasar(ms: number) {
  for (let t = 0; t < ms; t += 100) {
    await act(async () => { await vi.advanceTimersByTimeAsync(100) })
    await flush()
  }
}
async function abrirHorarios(onSuccess = vi.fn(), onChanged = vi.fn(), onDudosa = vi.fn()) {
  render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} venueInfo={venue} t={createT('es')} onSuccess={onSuccess} onChanged={onChanged} onDudosa={onDudosa} onCancel={vi.fn()} />)
  const dia = screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && /^\d{1,2}$/.test((b.textContent ?? '').trim()))!
  fireEvent.click(dia)
  await flush()
  return screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.resetAllMocks()
  vi.mocked(api.getAvailability).mockResolvedValue({ slots: [slot('cs-a', '2099-01-15T16:00:00Z'), slot('cs-b', '2099-01-15T19:00:00Z')] } as any)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

// hz:ea4f509b:D2: sin mapa de lugares, el primer toque elegía la hora pero no la mandaba (leía la hora de antes); el segundo toque
// mandaba la PRIMERA. Ahora el toque manda la hora tocada, y una sola vez.
describe('Cambiar de horario una clase sin mapa', () => {
  it('el primer toque manda ESA clase', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({} as any)
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined, expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) })
  })

  it('tocar otra hora mientras se manda la primera no manda una segunda', async () => {
    vi.mocked(api.rescheduleReservation).mockReturnValue(new Promise(() => {}))
    const [a, b] = await abrirHorarios()
    fireEvent.click(a)
    fireEvent.click(b)
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined, expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) })
  })

  // Codex r1 #4: el negocio prendió el mapa con la página abierta; el servidor pide lugar y esta página no tiene el mapa.
  it('si el servidor pide lugar y esta página no tiene mapa, dice que recargue (no «elige un lugar» sin dónde)', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 400, data: { code: 'SPOT_SELECTION_REQUIRED', message: 'Elige 1 lugar en la nueva clase.' } }),
    )
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('Esta clase ahora tiene lugares. Recarga la página para elegir el tuyo.')
  })

  // hz:ea4f509b:D2 (dirección B): la respuesta se perdió y la clienta toca otra vez la MISMA hora: misma llave (el SERVIDOR contesta la
  // nueva que ya hizo). Otra hora es otro cambio: otra llave.
  it('🔴 tocar otra vez la misma hora tras un error manda la MISMA llave; otra hora, otra', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(Object.assign(new Error('x'), { status: 422, data: { message: 'No se pudo.' } }))
    const [a, b] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    fireEvent.click(screen.getAllByRole('button').find(x => x.textContent === a.textContent) ?? a)
    await flush()
    fireEvent.click(screen.getAllByRole('button').find(x => x.textContent === b.textContent) ?? b)
    await flush()
    const llaves = vi.mocked(api.rescheduleReservation).mock.calls.map(c => c[2].changeKey)
    expect(llaves).toHaveLength(3)
    expect(llaves[1]).toBe(llaves[0])
    expect(llaves[2]).not.toBe(llaves[0])
  })

  // Codex r9 #5: tras perder la respuesta el negocio movió esa clase de hora; tocarla a la hora nueva es OTRO cambio: otra llave (el
  // SERVIDOR contesta «La reserva cambió…» si el primero sí quedó, en vez de «listo» con la hora vieja).
  it('🔴 la misma clase a otra hora es otro cambio: otra llave', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 409, data: { code: 'CLASS_TIME_CHANGED', message: 'La clase cambió de hora.' } }),
    )
    const [a] = await abrirHorarios()
    vi.mocked(api.getAvailability).mockResolvedValue({ slots: [slot('cs-a', '2099-01-15T17:00:00Z')] } as any)
    fireEvent.click(a) // el 409 relee los horarios
    await pasar(600)
    const movida = screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))[0]
    fireEvent.click(movida)
    await flush()
    const envios = vi.mocked(api.rescheduleReservation).mock.calls.map(c => c[2])
    expect(envios).toHaveLength(2)
    expect(envios[1].expectedStartsAt).toBe('2099-01-15T17:00:00Z')
    expect(envios[1].changeKey).not.toBe(envios[0].changeKey)
  })

  // Esa llave ya se usó con otros datos: el siguiente toque va con otra.
  it('🔴 CHANGE_KEY_REUSED → el siguiente toque manda otra llave', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 409, data: { code: 'CHANGE_KEY_REUSED', message: 'Ese cambio ya se mandó con otros datos.' } }),
    )
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    fireEvent.click(screen.getAllByRole('button').find(x => x.textContent === a.textContent) ?? a)
    await flush()
    const llaves = vi.mocked(api.rescheduleReservation).mock.calls.map(c => c[2].changeKey)
    expect(llaves).toHaveLength(2)
    expect(llaves[1]).not.toBe(llaves[0])
  })

  // hz:ea4f509b:D2: cambiar de clase cancela esta reserva y crea otra; la misma liga ya abre la nueva, así que sólo se vuelve a leer.
  // hz:dfe25992:D31: y entrega lo que contestó el SERVIDOR, para enseñar la hora nueva sin esperar esa lectura.
  it('al cambiar, avisa que terminó con lo que contestó el SERVIDOR (la gestión se vuelve a leer con la misma liga)', async () => {
    const nueva = { confirmationCode: 'RES-B', cancelSecret: 'sec-nuevo' } as any
    vi.mocked(api.rescheduleReservation).mockResolvedValue(nueva)
    const onSuccess = vi.fn()
    const [a] = await abrirHorarios(onSuccess)
    fireEvent.click(a)
    await flush()
    expect(onSuccess).toHaveBeenCalledWith(nueva)
  })

  // hz:ea4f509b:D2 (dirección del founder, 7-dic): la página manda el código de la reserva que enseña; si ya cambió (otra pestaña,
  // recepción, otro cambio), el SERVIDOR contesta 409 sin tocar nada y la gestión avisa y vuelve a leer la vigente.
  it('si la reserva ya cambió (RESERVATION_CHANGED), se lo pasa a la gestión para avisar y releer, sin decir «listo»', async () => {
    const err = Object.assign(new Error('x'), {
      status: 409,
      data: { code: 'RESERVATION_CHANGED', message: 'La reserva cambió…', details: { confirmationCode: 'RES-C', status: 'CONFIRMED' } },
    })
    vi.mocked(api.rescheduleReservation).mockRejectedValue(err)
    const onSuccess = vi.fn()
    const onChanged = vi.fn()
    const [a] = await abrirHorarios(onSuccess, onChanged)
    fireEvent.click(a)
    await flush()
    expect(onChanged).toHaveBeenCalledWith(err)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // Codex r5 #6: el negocio movió la clase elegida mientras la página estaba abierta. El SERVIDOR no cambia nada y contesta
  // CLASS_TIME_CHANGED; la página lo dice y vuelve a leer los horarios para que la clienta elija viendo la hora de ahora.
  it('🔴 la clase elegida cambió de hora → lo dice, relee los horarios y deja elegir de nuevo', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 409, data: { code: 'CLASS_TIME_CHANGED', message: 'La clase cambió de hora: revisa el horario y vuelve a intentarlo.' } }),
    )
    const [a] = await abrirHorarios()
    expect(api.getAvailability).toHaveBeenCalledTimes(1)
    vi.mocked(api.getAvailability).mockResolvedValue({ slots: [slot('cs-a', '2099-01-15T17:00:00Z'), slot('cs-b', '2099-01-15T19:00:00Z')] } as any)
    fireEvent.click(a)
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('La clase cambió de hora: revisa el horario y vuelve a intentarlo.')
    expect(api.getAvailability).toHaveBeenCalledTimes(2)
    expect(screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? '')).length).toBe(2)
  })

  // hz:ea4f509b:D2 (r13): una respuesta dudosa (sin respuesta, plazo vencido, 5xx o 429) NO se reenvía sola: UN envío, sale de
  // «Aplicando cambio…» y la gestión relee y lo dice. Si la clienta lo repite y ya había quedado, el SERVIDOR lo frena.
  it.each([
    ['sin respuesta', new TypeError('Failed to fetch')],
    ['plazo vencido', new DOMException('The operation was aborted.', 'AbortError')],
    ['el SERVIDOR falla con 5xx', Object.assign(new Error('x'), { status: 503, data: { message: 'Servicio no disponible' } })],
    ['demasiadas peticiones (429)', Object.assign(new Error('x'), { status: 429, data: { message: 'Demasiadas solicitudes' } })],
  ])('🔴 %s: un solo envío, sale de «Aplicando cambio…» y la gestión relee y lo dice; nunca «listo»', async (_, error) => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(error)
    const onSuccess = vi.fn()
    const onDudosa = vi.fn()
    const [a] = await abrirHorarios(onSuccess, vi.fn(), onDudosa)
    fireEvent.click(a)
    await pasar(2_000)
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(onDudosa).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByText('Aplicando cambio…')).toBeNull()
  })

  it('🔴 el SERVIDOR contesta 409 (se llenó): lo dice y relee los horarios', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValue(
      Object.assign(new Error('x'), { status: 409, data: { code: 'CLASS_FULL', message: 'La clase ya está llena.' } }),
    )
    const [a] = await abrirHorarios()
    fireEvent.click(a)
    await flush()
    expect(screen.getByRole('alert').textContent).toBe('La clase ya está llena.')
    expect(api.getAvailability).toHaveBeenCalledTimes(2)
  })

  it('🔴 manda el folio que veía al abrir aunque la ficha cambie mientras', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({} as any)
    const view = render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} venueInfo={venue} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
    view.rerender(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={{ ...reserva, confirmationCode: 'RES-NUEVA' }} venueInfo={venue} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
    fireEvent.click(screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && /^\d{1,2}$/.test((b.textContent ?? '').trim()))!)
    await flush()
    fireEvent.click(screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))[0])
    await flush()
    expect(vi.mocked(api.rescheduleReservation).mock.calls[0][2]).toMatchObject({ expectedConfirmationCode: 'RES-A' })
  })
})

// hz:ea4f509b:D2 (Codex, auditoría de compatibilidad r2 #2): la reserva es para 2 y el servidor exige 2 lugares
// (SPOT_COUNT_MISMATCH). Con 1 elegido, «Continuar» no se deja tocar y dice cuántos faltan.
describe('Cambiar de horario una clase con mapa para 2 personas', () => {
  const layoutConfig = {
    iconType: 'bike', rows: 1, cols: 3, showInstructor: false,
    spots: [1, 2, 3].map(n => ({ id: `s${n}`, row: 0, col: n - 1, label: String(n), enabled: true })),
  }
  const venueConMapa = { ...venue, products: [{ ...venue.products![0], layoutConfig }] } as PublicVenueInfo
  const reservaDeDos = { ...reserva, partySize: 2 } as PublicReservationDetail

  async function abrirMapa() {
    render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reservaDeDos} venueInfo={venueConMapa} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
    const dia = screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && /^\d{1,2}$/.test((b.textContent ?? '').trim()))!
    fireEvent.click(dia)
    await flush()
    fireEvent.click(screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))[0])
    await flush()
  }
  const boton = () => screen.getAllByRole('button').find(b => /^(Elige|Continuar)/.test(b.textContent ?? ''))! as HTMLButtonElement

  it('sin lugares: el botón dice «Elige 2 lugares» y no se puede tocar', async () => {
    await abrirMapa()
    expect(boton().textContent).toBe('Elige 2 lugares')
    expect(boton().disabled).toBe(true)
  })

  it('con 1 de 2: dice «Elige 1 lugar más», no se puede tocar y no manda nada', async () => {
    await abrirMapa()
    fireEvent.click(screen.getByRole('button', { name: 'Lugar 1' }))
    expect(boton().textContent).toBe('Elige 1 lugar más')
    expect(boton().disabled).toBe(true)
    fireEvent.click(boton())
    await flush()
    expect(api.rescheduleReservation).not.toHaveBeenCalled()
  })

  it('con 2 de 2: «Continuar con los lugares 1 y 3» manda los dos', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({} as any)
    await abrirMapa()
    fireEvent.click(screen.getByRole('button', { name: 'Lugar 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lugar 3' }))
    expect(boton().textContent).toBe('Continuar con los lugares 1 y 3')
    expect(boton().disabled).toBe(false)
    fireEvent.click(boton())
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: ['s1', 's3'], expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.any(String) })
  })
})

it.each([['es', /mié,? 14 (de )?ene/], ['en', /Wed, Jan 14/]] as const)('el horario de ahora sale en el idioma de la página, no en el del teléfono: %s (hz:0ce0cab8:D3)', async (locale, fecha) => {
  render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} venueInfo={venue} t={createT(locale)} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
  await flush()
  expect(document.body.textContent).toMatch(fecha)
})

// hz:a71fa74a:D7: cerraba la ventana con el apartado en camino y nadie lo soltaba: esa hora quedaba ocupada 10 minutos.
it('cita: cierra «Reprogramar» con el apartado en camino ⇒ se suelta cuando llega', async () => {
  let llega!: (hold: any) => void
  vi.mocked(api.cancelHold).mockResolvedValue(undefined)
  vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ slots: [{ ...slot('', '2099-01-15T16:00:00Z'), classSessionId: undefined }] } as any)
  vi.mocked(api.createRescheduleHold).mockReturnValue(new Promise(ok => { llega = ok }))
  const cita = { ...reserva, classSessionId: null, reschedule: { kind: 'appointment', productId: 'p-yoga' } } as unknown as PublicReservationDetail
  const { unmount } = render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={cita} venueInfo={venue} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
  fireEvent.click(screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && /^\d{1,2}$/.test((b.textContent ?? '').trim()))!)
  await flush()
  fireEvent.click(screen.getAllByRole('button').find(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))!)
  await flush()
  expect(api.createRescheduleHold).toHaveBeenCalledTimes(1)
  unmount()
  expect(api.cancelHold).not.toHaveBeenCalled()
  llega({ holdId: 'hold-tarde', expiresAt: '2099-01-15T16:10:00Z' })
  await flush()
  expect(vi.mocked(api.cancelHold).mock.calls).toEqual([['studio-a', 'hold-tarde']])
})

// hz:bea1acdf:D3: se le vence el apartado de un día de febrero y el calendario volvía a enero, sin enseñar el día que había elegido.
it('cita: se vence el apartado ⇒ el calendario regresa al mes del día elegido', async () => {
  vi.setSystemTime(new Date('2027-01-11T18:00:00.000Z'))
  vi.mocked(api.cancelHold).mockResolvedValue(undefined)
  vi.mocked(api.getRescheduleAvailability).mockResolvedValue({ slots: [{ ...slot('', '2027-02-05T16:00:00Z'), classSessionId: undefined }] } as any)
  vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'hold-a', expiresAt: '2027-01-11T18:00:05.000Z' } as any)
  const cita = { ...reserva, classSessionId: null, reschedule: { kind: 'appointment', productId: 'p-yoga' } } as unknown as PublicReservationDetail
  render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={cita} venueInfo={venue} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
  fireEvent.click(screen.getByText('Enero de 2027').nextElementSibling!) // sin día elegido abre en el mes de hoy
  fireEvent.click(screen.getByRole('button', { name: '5' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: /10:00/ }))
  await pasar(6_000)
  expect(screen.getByText('Febrero de 2027')).toBeTruthy()
  expect(screen.getByRole('button', { name: '5' }).style.boxShadow).not.toBe('none')
})

// hz:7adb287b:D4: el estudio nunca tocó «Horario de reservas»: el de fábrica cierra el domingo, pero su clase del domingo sí se vende.
describe('el horario de fábrica no apaga días al cambiar de clase', () => {
  const dia = (enabled: boolean) => ({ enabled, ranges: enabled ? [{ open: '09:00', close: '22:00' }] : [] })
  const deFabrica = {
    monday: dia(true), tuesday: dia(true), wednesday: dia(true), thursday: dia(true), friday: dia(true), saturday: dia(true), sunday: dia(false),
  }
  const domingo = (operatingHoursSetByVenue?: boolean) => {
    vi.setSystemTime(new Date('2027-01-11T18:00:00.000Z')) // lunes 11
    render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} t={createT('es')} onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()}
      venueInfo={{ ...venue, operatingHours: deFabrica, operatingHoursSetByVenue }} />)
    return screen.getAllByRole('button').find(b => (b.textContent ?? '').trim() === '17') as HTMLButtonElement
  }

  it('🔴 de fábrica: el domingo se puede tocar', () => expect(domingo(false).disabled).toBe(false))
  it('cerrado por el dueño: sigue apagado', () => expect(domingo(true).disabled).toBe(true))
  it('SERVIDOR de antes, que no lo dice: como hoy', () => expect(domingo().disabled).toBe(true))
})
