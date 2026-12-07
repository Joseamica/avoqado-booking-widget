import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RescheduleFlow } from './RescheduleFlow'
import { createT } from '../i18n'
import * as api from '../api/booking'
import type { PublicReservationDetail, PublicSlot, PublicVenueInfo } from '../types'

vi.mock('../api/booking', () => ({ getAvailability: vi.fn(), rescheduleReservation: vi.fn() }))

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
/** Deja pasar `ms` del reloj de los reenvíos (sus pausas) y lo que esté pendiente. */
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
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined, expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) }, expect.any(Number))
  })

  it('tocar otra hora mientras se manda la primera no manda una segunda', async () => {
    vi.mocked(api.rescheduleReservation).mockReturnValue(new Promise(() => {}))
    const [a, b] = await abrirHorarios()
    fireEvent.click(a)
    fireEvent.click(b)
    await flush()
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(1)
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: undefined, expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.stringMatching(/^[A-Za-z0-9_-]{8,100}$/) }, expect.any(Number))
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
    vi.mocked(api.rescheduleReservation)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValue(
        Object.assign(new Error('x'), { status: 409, data: { code: 'CLASS_TIME_CHANGED', message: 'La clase cambió de hora.' } }),
      )
    const [a] = await abrirHorarios()
    vi.mocked(api.getAvailability).mockResolvedValue({ slots: [slot('cs-a', '2099-01-15T17:00:00Z')] } as any)
    fireEvent.click(a) // se pierde, se reenvía solo y el 409 relee los horarios
    await pasar(600)
    const movida = screen.getAllByRole('button').filter(b => /\d{1,2}:\d{2}/.test(b.textContent ?? ''))[0]
    fireEvent.click(movida)
    await flush()
    const envios = vi.mocked(api.rescheduleReservation).mock.calls.map(c => c[2])
    expect(envios).toHaveLength(3)
    expect(envios[2].expectedStartsAt).toBe('2099-01-15T17:00:00Z')
    expect(envios[2].changeKey).not.toBe(envios[0].changeKey)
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
  it('al cambiar, avisa que terminó (la gestión se vuelve a leer con la misma liga)', async () => {
    vi.mocked(api.rescheduleReservation).mockResolvedValue({ confirmationCode: 'RES-B', cancelSecret: 'sec-nuevo' } as any)
    const onSuccess = vi.fn()
    const [a] = await abrirHorarios(onSuccess)
    fireEvent.click(a)
    await flush()
    expect(onSuccess).toHaveBeenCalledWith()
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

  // Dirección A del founder (7-dic): una respuesta dudosa (sin respuesta, plazo vencido o 5xx) se reenvía SOLA, igual (mismo cuerpo,
  // misma llave), unos 10 s con «Aplicando cambio…». «Listo» sólo con la respuesta real del SERVIDOR.
  it('🔴 respuesta perdida una vez: se reenvía sola lo mismo y con el «listo» del SERVIDOR termina', async () => {
    vi.mocked(api.rescheduleReservation).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({} as any)
    const onSuccess = vi.fn()
    const onDudosa = vi.fn()
    const [a] = await abrirHorarios(onSuccess, vi.fn(), onDudosa)
    fireEvent.click(a)
    await flush()
    expect(screen.getByText('Aplicando cambio…')).toBeTruthy()
    await pasar(600)
    const [primero, segundo] = vi.mocked(api.rescheduleReservation).mock.calls
    expect(segundo.slice(0, 3)).toEqual(primero.slice(0, 3))
    expect(primero[3]).toBeLessThanOrEqual(7_000)
    expect(onSuccess).toHaveBeenCalled()
    expect(onDudosa).not.toHaveBeenCalled()
    expect(api.getAvailability).toHaveBeenCalledTimes(1)
  })

  it('🔴 sigue sin respuesta (o el SERVIDOR falla con 5xx): sale de «Aplicando cambio…» y la gestión relee y lo dice; nunca «listo»', async () => {
    vi.mocked(api.rescheduleReservation)
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))
      .mockRejectedValue(Object.assign(new Error('x'), { status: 503, data: { message: 'Servicio no disponible' } }))
    const onSuccess = vi.fn()
    const onDudosa = vi.fn()
    const [a] = await abrirHorarios(onSuccess, vi.fn(), onDudosa)
    fireEvent.click(a)
    await pasar(2_000)
    expect(api.rescheduleReservation).toHaveBeenCalledTimes(3)
    const envios = vi.mocked(api.rescheduleReservation).mock.calls.map(c => c[2])
    expect(envios[1]).toEqual(envios[0])
    expect(envios[2]).toEqual(envios[0])
    expect(onDudosa).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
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
    expect(api.rescheduleReservation).toHaveBeenCalledWith('studio-a', 'sec', { classSessionId: 'cs-a', spotIds: ['s1', 's3'], expectedConfirmationCode: 'RES-A', expectedStartsAt: '2099-01-15T16:00:00Z', changeKey: expect.any(String) }, expect.any(Number))
  })
})
