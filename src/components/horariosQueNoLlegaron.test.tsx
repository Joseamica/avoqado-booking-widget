// hz:dfe25992:D32: una lista de horas que NO llegó (sin internet, servidor caído) nunca se enseña como «no hay disponibilidad».
import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BookingFlow } from './BookingFlow'
import { ClassSessionList } from './ClassSessionList'
import { RescheduleFlow } from './RescheduleFlow'
import { createT } from '../i18n'
import * as api from '../api/booking'
import * as state from '../state/booking'
import type { PublicReservationDetail, PublicVenueInfo, WidgetProps } from '../types'

vi.mock('../api/booking', () => ({
  getVenueInfo: vi.fn(), getCreditPacks: vi.fn(), getReservation: vi.fn(), getAvailability: vi.fn(), getClassSessionsRange: vi.fn(),
  getRescheduleAvailability: vi.fn(), createRescheduleHold: vi.fn(), rescheduleReservation: vi.fn(),
  createReservation: vi.fn(), createHold: vi.fn(), cancelHold: vi.fn(), holdReleaseUrl: vi.fn(),
  nuevoNumeroDeApartado: vi.fn(() => 'c' + '0'.repeat(24)),
  cotizarCita: vi.fn(() => Promise.reject(new Error('sin cotizar'))),
  getCustomerCredits: vi.fn(), getCustomerPortal: vi.fn(), createPackCheckout: vi.fn(), getMisReservasDeClase: vi.fn(),
  esAndroid: () => false,
}))

vi.setConfig({ testTimeout: 20_000 }) // monta la página completa: con la máquina cargada pasa de los 5 s

const NO_LLEGO = 'No pudimos cargar los horarios. Revisa tu internet y vuelve a intentar.'
const sinRed = () => new TypeError('Failed to fetch')
const contesto = (status: number, message: string, code?: string) => Object.assign(new Error(message), { status, data: { message, code } })
const LAS_10 = { startsAt: '2026-10-08T16:00:00Z', endsAt: '2026-10-08T17:00:00Z', available: true }
const lista = (...slots: any[]) => ({ date: '2026-10-08', slots }) as any
const venue: PublicVenueInfo = {
  slug: 'studio-a', name: 'Studio A', type: 'SALON', logo: null, address: null, phone: null, timezone: 'America/Mexico_City', canCharge: false,
  products: [{ id: 'corte', name: 'Corte', price: 500, duration: 60, eventCapacity: null, type: 'APPOINTMENTS_SERVICE' } as any],
  publicBooking: { enabled: true, requireEmail: false, requirePhone: true },
}
async function flush() { for (let i = 0; i < 4; i++) await act(async () => { for (let j = 0; j < 8; j++) await Promise.resolve() }) }
const pagina = () => document.body.textContent ?? ''
const NO_HAY = /No hay (disponibilidad|horarios)|siguiente disponible/
const reintenta = async () => { fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush() }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')); vi.resetAllMocks()
  sessionStorage.clear(); localStorage.clear(); window.history.replaceState({}, '', '/studio-a/appointments')
  state.reservationSubmittingRef.current = false // la prueba anterior pudo dejar una en camino
  state.resetBooking(venue); state.venueInfo.value = null; state.step.value = 0; state.toastMessage.value = null; state.flowType.value = 'unified'
  vi.mocked(api.getVenueInfo).mockResolvedValue(venue); vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.nuevoNumeroDeApartado).mockReturnValue('c' + '0'.repeat(24))
  vi.mocked(api.createHold).mockRejectedValue(contesto(404, 'x')); vi.mocked(api.cancelHold).mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('reservar una cita de cero', () => {
  let alFlujo: (flowType: 'classes' | 'appointments') => Promise<void>
  const abre = async () => {
    const props: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
    const vista = render(<BookingFlow props={props} />); await flush()
    alFlujo = async flowType => { vista.rerender(<BookingFlow props={{ ...props, flowType }} />); await flush() }
  }
  const dia = async (n: number) => { fireEvent.click(screen.getByRole('button', { name: `${n} de octubre de 2026` })); await flush() }

  it('sin internet lo dice y deja reintentar; al volver la red salen las horas de ese día', async () => {
    vi.mocked(api.getAvailability).mockRejectedValueOnce(sinRed()).mockRejectedValueOnce(sinRed()).mockResolvedValue(lista(LAS_10))
    await abre(); await dia(8)
    expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
    expect(pagina()).not.toMatch(NO_HAY)
    await reintenta() // sigue sin red
    expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
    await reintenta()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(vi.mocked(api.getAvailability).mock.calls.map(c => c[1].date)).toEqual(['2026-10-08', '2026-10-08', '2026-10-08'])
  })

  // hz:dfe25992:D33 (Codex código r2 #2): el sábado ya elegido el viernes a las 23:59 no traía lo que queda de la noche del viernes.
  it('si la medianoche llega con el día siguiente elegido, sus horas se vuelven a pedir solas', async () => {
    vi.setSystemTime(new Date('2026-10-08T05:59:00Z')) // miércoles 7, 23:59
    const LA_1 = { ...LAS_10, startsAt: '2026-10-08T07:00:00Z', endsAt: '2026-10-08T08:00:00Z' }
    vi.mocked(api.getAvailability).mockResolvedValueOnce(lista(LAS_10)).mockResolvedValue(lista(LA_1, LAS_10))
    await abre(); await dia(8)
    expect(screen.queryByRole('button', { name: /01:00/ })).toBeNull()
    await act(async () => { vi.advanceTimersByTime(2 * 60_000) }); await flush()
    expect(screen.getByRole('button', { name: /01:00/ })).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(10 * 60_000) }); await flush()
    expect(api.getAvailability).toHaveBeenCalledTimes(2) // una sola vez, al cambiar el día
  })

  it('un día de verdad lleno sigue diciendo que no hay, sin «Intentar de Nuevo»', async () => {
    vi.mocked(api.getAvailability).mockResolvedValue(lista())
    await abre(); await dia(8)
    expect(pagina()).toMatch(NO_HAY)
    expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull()
  })

  it('falló un día y elige otro que sí llega: el aviso se va', async () => {
    vi.mocked(api.getAvailability).mockRejectedValueOnce(sinRed()).mockResolvedValue(lista({ ...LAS_10, startsAt: '2026-10-09T16:00:00Z' }))
    await abre(); await dia(8); await dia(9)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
  })

  it('si el SERVIDOR contestó por qué no, se lee su razón y no «revisa tu internet»', async () => {
    vi.mocked(api.getAvailability).mockRejectedValue(contesto(403, 'Este negocio no tiene reservas en línea.', 'PLAN_REQUIRED'))
    await abre(); await dia(8)
    expect(screen.getByRole('alert').textContent).toContain('Este negocio no tiene reservas en línea.')
    expect(pagina()).not.toMatch(NO_HAY)
    expect(pagina()).not.toContain(NO_LLEGO)
  })

  // Al regresar del formulario se piden los horarios y, al quedar suelto su apartado, otra vez «callado»: ésa releva a la primera.
  const regresaConApartado = async () => {
    vi.mocked(api.createHold).mockImplementation(() => new Promise(() => {})) // el apartado va en camino: al regresar se suelta aparte
    vi.mocked(api.getAvailability).mockResolvedValueOnce(lista(LAS_10))
    await abre(); await dia(8)
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
  }
  it('el refresco callado que falla no borra las horas que ya estaban a la vista', async () => {
    await regresaConApartado()
    vi.mocked(api.getAvailability).mockResolvedValueOnce(lista(LAS_10)).mockRejectedValue(sinRed())
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(api.getAvailability).toHaveBeenCalledTimes(3)
  })
  it('el refresco callado no alarga la espera ni tapa la lista que venía en camino', async () => {
    await regresaConApartado()
    let llega!: (v: any) => void
    vi.mocked(api.getAvailability).mockImplementationOnce(() => new Promise(ok => { llega = ok })).mockImplementation(() => new Promise(() => {})) // la callada nunca contesta
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    expect(api.getAvailability).toHaveBeenCalledTimes(3)
    await act(async () => llega(lista(LAS_10))); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(pagina()).not.toContain('Cargando horarios')
  })
  it('el refresco callado que llega primero gana: ni la falla ni la lista vieja de la otra lo pisan', async () => {
    await regresaConApartado()
    let falla!: (e: Error) => void
    vi.mocked(api.getAvailability).mockImplementationOnce(() => new Promise((_, no) => { falla = no })).mockResolvedValue(lista(LAS_10))
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    await act(async () => falla(sinRed())); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('el refresco callado que falla no tapa la razón que dio el SERVIDOR', async () => {
    await regresaConApartado()
    vi.mocked(api.getAvailability).mockRejectedValueOnce(contesto(403, 'Este negocio no tiene reservas en línea.', 'PLAN_REQUIRED')).mockRejectedValue(sinRed())
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    expect(api.getAvailability).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('alert').textContent).toContain('Este negocio no tiene reservas en línea.')
  })
  it('una razón vacía del SERVIDOR también es una falla', async () => {
    vi.mocked(api.getAvailability).mockRejectedValue(contesto(503, ''))
    await abre(); await dia(8)
    expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
    expect(pagina()).not.toMatch(NO_HAY)
  })
  it('el último día que se puede reservar, lleno, dice que no hay (no se queda en blanco)', async () => {
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, scheduling: { maxAdvanceDays: 2 } } as any)
    vi.mocked(api.getAvailability).mockResolvedValue(lista())
    await abre(); await dia(8)
    expect(pagina()).toContain('No hay horarios disponibles para esta fecha')
  })
  describe('el negocio cambió la duración mientras ella llenaba sus datos', () => {
    const base = { ...venue, appointmentWindowSemantics: 'base' } as any
    const CAMBIO = Object.assign(new Error('x'), { status: 409, data: { code: 'APPOINTMENT_WINDOW_CHANGED', message: 'x', details: { expectedBaseDurationMin: 90 } } })
    const con = (duration: number) => ({ ...base, products: [{ ...base.products[0], duration }] })
    const duraciones = () => vi.mocked(api.getAvailability).mock.calls.map(c => c[1].duration)
    const alFormulario = async () => {
      vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10))
      await abre(); await dia(8)
      fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    }
    const reserva = async () => {
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } })
      fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush()
    }
    beforeEach(() => {
      vi.mocked(api.createHold).mockResolvedValue({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 } as any)
      vi.mocked(api.createReservation).mockRejectedValue(CAMBIO)
    })
    it('y se fue el internet: lo dice, y «Intentar de Nuevo» trae el catálogo y las horas de la duración nueva', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockRejectedValueOnce(sinRed()).mockResolvedValue(con(90))
      await alFormulario(); await reserva()
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
      expect(duraciones()).toEqual([60])
      await reintenta(); await flush()
      expect(api.getVenueInfo).toHaveBeenCalledTimes(3)
      expect(duraciones()).toEqual([60, 90])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
    })
    it('quitaron su servicio: al reintentar no busca horas de algo que ya no existe', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockRejectedValueOnce(sinRed())
        .mockResolvedValue({ ...base, products: [{ ...base.products[0], id: 'tinte', name: 'Tinte', duration: 45 }] })
      await alFormulario(); await reserva(); await reintenta()
      const pedidas = vi.mocked(api.getAvailability).mock.calls.map(c => `${c[1].productId} ${c[1].duration}`)
      expect(pedidas[0]).toBe('corte 60')
      expect(new Set(pedidas.slice(1))).toEqual(new Set(['tinte 45'])) // queda un solo servicio: la página pasa a ése
    })
    const elApartadoLoDescubre = async () => {
      let llega!: (v: any) => void, falla!: (e: Error) => void
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockImplementationOnce(() => new Promise((ok, no) => { llega = ok; falla = no }))
      vi.mocked(api.createHold).mockRejectedValue(CAMBIO)
      await alFormulario()
      return { llega: (v: any) => act(async () => llega(v)).then(flush), falla: () => act(async () => falla(sinRed())).then(flush) }
    }
    it('el apartado lo descubre y el catálogo tarda: sale del formulario en ese momento, no manda nada y al llegar salen las horas buenas', async () => {
      const catalogo = await elApartadoLoDescubre()
      expect(screen.queryByLabelText(/Nombre/)).toBeNull()
      expect(state.toastMessage.value?.text).toMatch(/duración/)
      expect(pagina()).not.toMatch(NO_HAY)
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      await catalogo.llega(con(90))
      expect(duraciones()).toEqual([60, 90])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('ya se fue a «Clases» cuando llega el catálogo de la cita: no le cambia lo que eligió', async () => {
      const catalogo = await elApartadoLoDescubre()
      const yoga = { ...base.products[0], id: 'yoga', name: 'Yoga', price: 120, type: 'CLASS' }
      await luego(() => { state.flowType.value = 'classes'; state.selectedProduct.value = yoga; state.selectedProducts.value = [yoga] })
      await catalogo.llega(base)
      expect(state.selectedProduct.value!.id).toBe('yoga')
    })
    // hz:341cde6e:D1. El aviso dice que el catálogo de la página está viejo: mientras lo esté no se busca, no se aparta y no se manda; de ahí
    // sólo se sale con uno nuevo. `h10` termina a la duración que se pidió, como contesta el SERVIDOR.
    const luego = async (f: () => void) => { await act(async () => f()); await flush() }
    const cambio = (min?: number) => Object.assign(new Error('x'), { status: 409, data: { code: 'APPOINTMENT_WINDOW_CHANGED', message: 'x', details: min ? { expectedBaseDurationMin: min } : undefined } })
    const pendientes = <T,>(fn: any) => { const v: { ok: (x: T) => void; no: (e: Error) => void }[] = []; fn.mockReset().mockImplementation(() => new Promise<T>((ok, no) => v.push({ ok, no }))); return v }
    const servicio = (id: string, name: string, duration: number | null, extra = {}) => ({ ...base.products[0], id, name, duration, ...extra })
    const GEL = { modifierGroups: [{ id: 'g', name: 'Extra', required: false, allowMultiple: true, modifiers: [{ id: 'gel', name: 'Gel', price: 0, durationMin: 20 }] }] }
    const carta = (corte: number, extra = {}) => ({ ...base, products: [servicio('corte', 'Corte', corte, extra), servicio('tinte', 'Tinte', 15)] }) as any
    const h10 = (min: number) => ({ ...LAS_10, endsAt: new Date(Date.parse(LAS_10.startsAt) + min * 60_000).toISOString() })
    const elige10 = async () => { fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush() }
    const atras = async () => { fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush() }
    const elegir = (...ids: string[]) => luego(() => { const ps = state.venueInfo.value!.products.filter(p => ids.includes(p.id)); state.selectedProduct.value = ps[0] ?? null; state.selectedProducts.value = ps })
    const aServicios = () => luego(() => { state.step.value = 1 })
    const alCalendario = () => luego(() => { state.step.value = 3 })
    const ficha = async (nombre: RegExp) => { fireEvent.click(screen.getAllByRole('button', { name: nombre })[0]); await flush() }
    const reservaEsperando = async () => { const r = reserva(); await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await r }
    const mandado = () => { const p = vi.mocked(api.createReservation).mock.calls.slice(-1)[0][1]; return [p.duration, p.endsAt] }
    const volver = async () => {
      const visible = vi.spyOn(document, 'visibilityState', 'get')
      visible.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
      vi.setSystemTime(Date.now() + 6 * 60_000)
      visible.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); await flush(); visible.mockRestore()
    }
    /** Lleva `ids`, 8 de octubre, 10:00, ya en el formulario y con el apartado sin contestar. (1 servicios, 3 calendario, 4 formulario) */
    const enElFormulario = async (inicial: any = carta(60), ...ids: string[]) => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(inicial)
      vi.mocked(api.getAvailability).mockImplementation(async (_, c) => lista(h10(c.duration ?? 60)))
      const apartados = pendientes(vi.mocked(api.createHold))
      await abre(); await elegir(...(ids.length ? ids : ['corte'])); await alCalendario(); await dia(8); await elige10()
      return apartados
    }
    const apartaBien = () => vi.mocked(api.createHold).mockReset().mockResolvedValue({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z', ttlSeconds: 600 } as any)
    const guarda = () => vi.mocked(api.createReservation).mockReset().mockResolvedValue({ confirmationCode: 'QA1', cancelSecret: 's', startsAt: LAS_10.startsAt, endsAt: LAS_10.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any)
    /** Lo que se le promete al final, esté donde esté: elige hora, y el resumen, lo que se buscó y lo que se manda dicen lo mismo. */
    const terminaCon = async (min: number) => {
      await dia(9); await dia(8)
      expect(state.totalDuration.value).toBe(min)
      expect(duraciones().slice(-1)).toEqual([min])
      expect(pagina()).toContain(`${min} min`)
      apartaBien(); guarda(); await elige10(); await reserva()
      expect(mandado()).toEqual([min, h10(min).endsAt])
      expect(state.bookingResult.value).toBeTruthy()
    }

    // Dónde va ella cuando llega el aviso del apartado × qué pasa con el catálogo.
    const DONDE: Record<string, { va: () => Promise<void>; min: number; enServicios?: boolean }> = {
      'el formulario': { va: async () => {}, min: 30 },
      'el calendario': { va: atras, min: 30 },
      'otro día': { va: async () => { await atras(); await dia(9) }, min: 30 },
      'otra hora, en el formulario': { va: async () => { await atras(); await dia(9); await elige10() }, min: 30 },
      'los servicios': { va: async () => { await atras(); await aServicios() }, min: 30, enServicios: true },
      'los servicios, y agregó otro': { va: async () => { await atras(); await aServicios(); await elegir('corte', 'tinte') }, min: 45, enServicios: true },
      'el calendario, con otro agregado': { va: async () => { await atras(); await elegir('corte', 'tinte'); await dia(9) }, min: 45 },
      'el calendario, con otro servicio': { va: async () => { await atras(); await elegir('tinte'); await dia(9) }, min: 15 },
      'otra hora, con otro servicio': { va: async () => { await atras(); await elegir('tinte'); await dia(9); await elige10() }, min: 15 },
    }
    it.each(Object.keys(DONDE).flatMap(d => (['llega', 'falla'] as const).map(c => [d, c] as const)))('llega el aviso cuando va en %s y el catálogo %s: no se busca ni se manda con el viejo, y termina con la duración nueva', async (donde, como) => {
      const { va, min, enServicios } = DONDE[donde]
      const apartados = await enElFormulario(); await va()
      const lleva = state.selectedProducts.value.map(p => p.id), buscadas = duraciones().length, apartadas = apartados.length
      const catalogos = pendientes(vi.mocked(api.getVenueInfo))
      await luego(() => apartados[0].no(cambio(30)))
      expect(state.selectedSlot.value).toBeNull()
      if (!enServicios) { await dia(10); expect(pagina()).not.toMatch(NO_HAY); expect(pagina()).not.toMatch(/\d+ min/) }
      expect([duraciones().length, apartados.length, catalogos.length]).toEqual([buscadas, apartadas, 1])
      expect(api.createReservation).not.toHaveBeenCalled()
      if (como === 'falla') {
        await luego(() => catalogos[0].no(sinRed()))
        await act(async () => { await vi.advanceTimersByTimeAsync(60_000) }); await flush()
        expect([duraciones().length, catalogos.length]).toEqual([buscadas, 1]) // nada se repite solo
        if (enServicios) { expect(state.step.value).toBe(1); await alCalendario() }
        expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
        expect(pagina()).not.toMatch(NO_HAY)
        await reintenta(); expect(catalogos).toHaveLength(2)
      }
      await luego(() => catalogos[catalogos.length - 1].ok(carta(30)))
      expect(state.selectedProducts.value.map(p => p.id)).toEqual(lleva)
      if (enServicios && como === 'llega') { expect(state.step.value).toBe(1); await alCalendario() }
      expect(screen.queryByRole('alert')).toBeNull()
      await terminaCon(min)
      expect(catalogos).toHaveLength(como === 'llega' ? 1 : 2)
    })
    it('el aviso llega mientras su reserva espera el apartado (otra hora): no sale con la duración vieja', async () => {
      const apartados = await enElFormulario(); await atras(); await dia(9); await elige10()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
      await luego(() => apartados[0].no(cambio(30)))
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      expect(state.step.value).toBe(3)
      await terminaCon(30)
    })
    it('la reserva lo descubre y no se puede soltar su hora: no hay botón para mandar otra vez lo viejo, y termina bien', async () => {
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva()
      expect(screen.queryByRole('button', { name: 'Reserva cita' })).toBeNull()
      expect(pagina()).not.toContain('No pudimos liberar')
      expect(api.createReservation).toHaveBeenCalledTimes(1)
      await terminaCon(30)
      expect(vi.mocked(api.cancelHold).mock.calls.length).toBeGreaterThan(1) // se volvió a soltar antes del siguiente
    })
    it('el apartado lo descubre mientras escribe: lo que ya escribió sigue ahí al elegir la hora nueva', async () => {
      const apartados = await enElFormulario()
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); await flush()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30))); await elige10()
      expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    })
    it('el catálogo que pidió antes del aviso llega cuando ya apartó otra hora: no se la suelta', async () => {
      const apartados = await enElFormulario()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await volver()
      await luego(() => apartados[0].no(cambio(30))); await luego(() => catalogos[1].ok(carta(30)))
      apartaBien(); await elige10(); const soltados = vi.mocked(api.cancelHold).mock.calls.length
      await luego(() => catalogos[0].ok({ ...carta(60), products: [servicio('corte', 'Corte viejo', 60), servicio('tinte', 'Tinte', 15)] }))
      expect(api.cancelHold).toHaveBeenCalledTimes(soltados)
      expect(state.slotHoldToken.value).toBeTruthy()
    })
    it('la reserva lo descubre: lo que ya escribió sigue ahí al elegir la hora nueva', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva(); await elige10()
      expect((screen.getByLabelText(/Nombre/) as HTMLInputElement).value).toBe('Ana')
    })
    it('soltar su hora se queda colgado: las horas nuevas salen sin esperarlo', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      pendientes(vi.mocked(api.cancelHold)); vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva()
      expect(duraciones().slice(-1)).toEqual([30])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it.each(['otro negocio en la misma página', 'la página se cerró y abrió otra'] as const)('%s: el aviso del anterior no le trae su catálogo', async como => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10))
      const apartados = pendientes(vi.mocked(api.createHold))
      const props: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
      const b = { ...base, slug: 'studio-b', products: [servicio('unas', 'Uñas', 45)] }
      const { rerender, unmount } = render(<BookingFlow props={props} />); await flush(); await dia(8); await elige10()
      vi.mocked(api.getVenueInfo).mockReset().mockImplementation(async slug => (slug === 'studio-b' ? b : con(30)))
      if (como.startsWith('otro')) rerender(<BookingFlow props={{ ...props, venue: 'studio-b' }} />)
      else { await atras(); unmount(); render(<BookingFlow props={{ ...props, venue: 'studio-b' }} />) }
      await flush()
      await luego(() => apartados[0].no(cambio(30)))
      expect(state.venueInfo.value!.slug).toBe('studio-b')
      expect(state.selectedProduct.value?.id).not.toBe('corte')
      expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
      await dia(9)
      expect(duraciones().slice(-1)).toEqual([45])
      expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
    })
    it('quitó uno de dos y falla el catálogo: ninguna duración inventada, ni una hora elegida que se pueda mandar', async () => {
      const apartados = await enElFormulario(carta(60), 'corte', 'tinte'); await atras(); await elegir('corte'); await dia(9); await elige10()
      vi.mocked(api.getVenueInfo).mockReset().mockRejectedValue(sinRed())
      await luego(() => apartados[0].no(cambio(45)))
      expect(screen.queryByRole('button', { name: 'Reserva cita' })).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(/\d+ min/)
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await reintenta(); await terminaCon(30)
    })
    it('quitó uno, eligió día y el aviso era de la suma: un solo catálogo', async () => {
      const apartados = await enElFormulario(carta(60), 'corte', 'tinte'); await atras(); await elegir('corte'); await dia(9)
      const catalogos = pendientes(vi.mocked(api.getVenueInfo))
      await luego(() => apartados[0].no(cambio(45))); await dia(10); await luego(() => catalogos[0].ok(carta(30)))
      expect(catalogos).toHaveLength(1)
      expect(screen.queryByRole('alert')).toBeNull()
      await terminaCon(30)
    })
    it('tiene la ficha abierta con un complemento palomeado cuando llega el catálogo: no se lo despalomea', async () => {
      const apartados = await enElFormulario(carta(60, GEL)); await atras(); await aServicios(); await ficha(/^Corte/)
      fireEvent.click(screen.getByLabelText(/Gel/)); await flush()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30, GEL)); await luego(() => apartados[0].no(cambio(30)))
      expect((screen.getByLabelText(/Gel/) as HTMLInputElement).checked).toBe(true)
      fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })); await flush()
      expect(state.totalDuration.value).toBe(50)
    })
    it.each(['incrustado', 'página propia'] as const)('%s: quitó el servicio y tenía abierta su ficha: al añadirlo entra con la duración nueva', async donde => {
      if (donde === 'incrustado') window.history.replaceState({}, '', '/pagina-del-negocio') // la dirección no cambia con la ficha
      const apartados = await enElFormulario(); await atras(); await aServicios(); await elegir(); await ficha(/^Corte/)
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30)))
      expect(pagina()).toContain('30 min')
      fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
      expect(state.selectedProducts.value.map(p => p.duration)).toEqual([30])
    })
    it('quitaron el servicio de la ficha que tiene abierta: se cierra y no se puede añadir', async () => {
      const apartados = await enElFormulario(); await atras(); await aServicios(); await ficha(/^Corte/)
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...base, products: [servicio('tinte', 'Tinte', 15), servicio('unas', 'Uñas', 20)] })
      await luego(() => apartados[0].no(cambio(30)))
      expect(screen.queryByRole('button', { name: /Actualizar|Añadir/ })).toBeNull()
      expect(state.selectedProducts.value).toEqual([])
    })
    it('dos avisos que llegan al revés: el segundo es de antes del catálogo nuevo y ya no cuenta', async () => {
      const apartados = await enElFormulario(); await atras(); await elige10()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      await luego(() => apartados[1].no(cambio(30))); const pedidos = vi.mocked(api.getVenueInfo).mock.calls.length
      apartaBien(); await elige10()
      await luego(() => apartados[0].no(cambio(45)))
      expect(api.getVenueInfo).toHaveBeenCalledTimes(pedidos)
      expect(state.selectedSlot.value).toBeTruthy()
    })
    it('volvió a la pestaña y el catálogo que pidió antes del aviso llega después: no regresa a la duración vieja', async () => {
      const apartados = await enElFormulario()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await volver()
      await luego(() => apartados[0].no(cambio(30)))
      await luego(() => catalogos[1].ok(carta(30)))
      await luego(() => catalogos[0].ok({ ...carta(60), products: [servicio('corte', 'Corte viejo', 60), servicio('tinte', 'Tinte', 15)] }))
      await terminaCon(30)
    })
    it('el catálogo falló y vuelve a la pestaña: se pide otra vez y termina bien', async () => {
      const apartados = await enElFormulario()
      vi.mocked(api.getVenueInfo).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(carta(20))
      await luego(() => apartados[0].no(cambio(30))); await volver()
      await terminaCon(20)
    })
    it.each([['vacía', []], ['con horas de la duración de antes', [LAS_10]]])('una lista pedida antes del aviso, %s, no tapa «Intentar de Nuevo»', async (_, horas) => {
      const apartados = await enElFormulario()
      const listas = pendientes(vi.mocked(api.getAvailability)); await atras()
      vi.mocked(api.getVenueInfo).mockReset().mockRejectedValue(sinRed())
      await luego(() => apartados[0].no(cambio(30))); await luego(() => listas[0].ok(lista(...horas)))
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
    })
    it('su hora se suelta cuando el catálogo ya falló: el refresco no borra el aviso', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold)); vi.mocked(api.getVenueInfo).mockReset().mockRejectedValue(sinRed())
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva()
      const antes = [duraciones().length, vi.mocked(api.getVenueInfo).mock.calls.length]
      expect(vi.mocked(api.cancelHold).mock.calls[0][1]).toBe('c' + '1'.repeat(24))
      await luego(() => sueltas.forEach(x => x.ok()))
      expect([duraciones().length, vi.mocked(api.getVenueInfo).mock.calls.length]).toEqual(antes)
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
    })
    it('dos toques en «Intentar de Nuevo»: un solo catálogo', async () => {
      const apartados = await enElFormulario()
      vi.mocked(api.getVenueInfo).mockReset().mockRejectedValueOnce(sinRed()); await luego(() => apartados[0].no(cambio(30)))
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)), otra = screen.getByRole('button', { name: 'Intentar de Nuevo' })
      await act(async () => { fireEvent.click(otra); fireEvent.click(otra) }); await flush()
      expect(catalogos).toHaveLength(1)
    })
    it('se fue a «Clases» con el apartado en camino y llega el aviso: su clase se queda, y al volver a «Citas» se pide el catálogo', async () => {
      vi.mocked(api.getClassSessionsRange).mockImplementation(() => new Promise(() => {}))
      const apartados = await enElFormulario(), pedidos = vi.mocked(api.getVenueInfo).mock.calls.length
      const yoga = servicio('yoga', 'Yoga', 60, { type: 'CLASS' })
      await luego(() => { state.flowType.value = 'classes'; state.selectedProduct.value = yoga; state.selectedProducts.value = [yoga]; state.selectedSlot.value = { ...LAS_10, classSessionId: 's1' } as any })
      await luego(() => apartados[0].no(cambio(30)))
      expect(state.selectedSlot.value).toBeTruthy()
      expect(state.toastMessage.value).toBeNull()
      expect(api.getVenueInfo).toHaveBeenCalledTimes(pedidos)
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      await luego(() => { state.flowType.value = 'appointments'; state.selectedSlot.value = null; state.step.value = 3 })
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000) }) // los toques justo tras cambiar de pantalla se ignoran
      await elegir('corte'); await terminaCon(30)
    })
    it('perdió la respuesta de su reserva y el aviso era de un apartado anterior: el reintento es la misma cita, no otra', async () => {
      const apartados = await enElFormulario(); await atras(); await elegir('tinte'); apartaBien(); await dia(9); await elige10()
      const reservas = pendientes(vi.mocked(api.createReservation)); await reserva()
      const primera = vi.mocked(api.createReservation).mock.calls[0][1]
      await luego(() => apartados[0].no(cambio(30))); await luego(() => reservas[0].no(sinRed()))
      guarda(); fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ holdId: primera.holdId, startsAt: primera.startsAt, duration: 15 })
      expect(state.bookingResult.value).toBeTruthy()
    })
    /** Quitó «Corte», reservó «Tinte» y no supo si quedó: sigue en el formulario con su número. */
    const sinSaberSiQuedo = async () => {
      const apartados = await enElFormulario(); await atras(); await elegir('tinte'); apartaBien(); await dia(9); await elige10()
      vi.mocked(api.createReservation).mockReset().mockRejectedValueOnce(sinRed()); await reserva()
      return { apartados, primera: vi.mocked(api.createReservation).mock.calls[0][1] }
    }
    const reintentaLaMisma = async (primera: any) => {
      expect(state.selectedSlot.value).toBeTruthy()
      guarda(); fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ holdId: primera.holdId, startsAt: primera.startsAt, duration: 15 })
      expect(state.bookingResult.value).toBeTruthy()
    }
    it('no supo si su reserva quedó y DESPUÉS llega el aviso de un apartado anterior: no le quita la hora, y el reintento es la misma cita', async () => {
      const { apartados, primera } = await sinSaberSiQuedo(), sueltos = vi.mocked(api.cancelHold).mock.calls.length
      await luego(() => apartados[0].no(cambio(30)))
      expect(api.cancelHold).toHaveBeenCalledTimes(sueltos)
      expect(state.toastMessage.value?.text ?? '').not.toMatch(/duración/)
      await reintentaLaMisma(primera)
    })
    it('no supo si su reserva quedó, la manda otra vez y ahí llega el aviso del apartado anterior: sale la misma cita', async () => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(); await atras(); await elegir('tinte'); await dia(9); await elige10()
      await luego(() => apartados[1].no(sinRed()))
      vi.mocked(api.createReservation).mockReset().mockRejectedValue(sinRed()); await reservaEsperando()
      const primera = vi.mocked(api.createReservation).mock.calls[0][1]
      guarda(); fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
      expect(api.createReservation).not.toHaveBeenCalled() // espera a que se suelte el anterior
      await luego(() => apartados[0].no(cambio(30))); await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
      expect(vi.mocked(api.createReservation).mock.calls[0][1]).toMatchObject({ holdIdSinConfirmar: primera.holdIdSinConfirmar, startsAt: primera.startsAt, duration: 15 })
    })
    it.each([429, 401, 400])('no supo si quedó, el reintento contesta %i (no dice nada de la primera) y llega el aviso anterior: sigue siendo la misma cita', async status => {
      const { apartados, primera } = await sinSaberSiQuedo()
      vi.mocked(api.createReservation).mockReset().mockRejectedValue(contesto(status, 'x'))
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush()
      await luego(() => apartados[0].no(cambio(30)))
      await reintentaLaMisma(primera)
    })
    it.each(['su apartado sigue en camino', 'sólo falta soltar el de antes'])('su reserva espera (%s), y mientras vuelve a elegir hora: ésa ya no sale sola', async caso => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(), sueltas = pendientes<void>(vi.mocked(api.cancelHold)), reservas = pendientes<any>(vi.mocked(api.createReservation))
      await atras(); await elige10(); await luego(() => apartados[1].no(sinRed()))
      if (caso.startsWith('sólo')) for (let i = 0; i < 3; i++) await luego(() => { apartados[0].no(sinRed()); sueltas.forEach(x => x.no(sinRed())) })
      await atras(); await reserva()
      const suyo = vi.mocked(api.cancelHold).mock.calls.findIndex(c => c[1].endsWith('2')); expect(reservas).toHaveLength(0)
      await luego(() => sueltas[suyo].ok()); await elige10(); const suya = state.selectedSlot.value; expect(suya).toBeTruthy()
      await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(reservas).toHaveLength(0); expect(state.selectedSlot.value).toBe(suya)
      await reserva(); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush(); expect(reservas).toHaveLength(1) // la manda ella
    })
    it('su reserva espera a soltar el de antes y el sitio quita el formulario: ella ya tocó «Reserva cita», se manda igual (hz:dfe25992:D21)', async () => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(), sueltas = pendientes<void>(vi.mocked(api.cancelHold)), reservas = pendientes<any>(vi.mocked(api.createReservation))
      await atras(); await elige10(); await luego(() => apartados[1].no(sinRed()))
      for (let i = 0; i < 3; i++) await luego(() => { apartados[0].no(sinRed()); sueltas.forEach(x => x.no(sinRed())) })
      await reserva(); expect(reservas).toHaveLength(0); cleanup()
      await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush(); expect(reservas).toHaveLength(1)
    })
    it('no supo si su reserva quedó y vuelve a la pestaña con el catálogo cambiado: tampoco le suelta su hora', async () => {
      const { primera } = await sinSaberSiQuedo()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await volver()
      await reintentaLaMisma(primera)
    })
    it('no supo si quedó y el SERVIDOR contesta que la duración cambió: entonces sí, horas nuevas', async () => {
      await sinSaberSiQuedo()
      vi.mocked(api.getVenueInfo).mockResolvedValue({ ...base, products: [servicio('corte', 'Corte', 60), servicio('tinte', 'Tinte', 25)] })
      vi.mocked(api.createReservation).mockRejectedValue(cambio(25))
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush()
      expect(state.selectedSlot.value).toBeNull()
      expect(state.toastMessage.value?.text ?? '').toMatch(/duración/)
      await terminaCon(25)
    })
    /** Era la última hora del día y no se pudo soltar: mientras siga apartada, el SERVIDOR contesta que no queda ninguna. */
    const eraLaUltima = async (fallas: number) => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      let suelta = false, van = 0
      vi.mocked(api.cancelHold).mockReset().mockImplementation(async () => { if (van++ < fallas) throw sinRed(); suelta = true })
      vi.mocked(api.getAvailability).mockImplementation(async (_, c) => lista(...(suelta ? [h10(c.duration ?? 60)] : [])))
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva(); await flush()
    }
    it('era la última hora y no se pudo soltar a la primera: se suelta otra vez y sale, sin decir «no hay»', async () => {
      await eraLaUltima(1)
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('era la última hora y sigue sin poder soltarse: no dice «no hay», ofrece «Intentar de Nuevo» y con él sale', async () => {
      await eraLaUltima(2)
      expect(pagina()).not.toMatch(NO_HAY)
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      await reintenta(); await flush()
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('era la última hora, se soltó a la segunda y falla el refresco: tampoco dice «no hay»', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      vi.mocked(api.getAvailability).mockReset().mockResolvedValueOnce(lista()).mockRejectedValueOnce(sinRed()).mockResolvedValue(lista(h10(30)))
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva(); await flush()
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('se soltó con la lista ya en camino: la vacía es de antes de soltarla, así que pregunta otra vez', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      let suelta!: () => void
      vi.mocked(api.cancelHold).mockReset().mockImplementation(() => new Promise<void>(ok => { suelta = ok }))
      const listas = pendientes<any>(vi.mocked(api.getAvailability))
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva(); await flush()
      await luego(() => suelta()); expect(listas).toHaveLength(2)
      await luego(() => listas[1].no(sinRed())); await luego(() => listas[0].ok(lista()))
      expect(pagina()).not.toMatch(NO_HAY)
      await luego(() => listas[2].ok(lista(h10(30))))
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('dos apartados suyos: la consulta callada que salió entre soltar uno y el otro llega vacía al final, y no dice que no hay', async () => {
      const sueltas: (() => void)[] = []; let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      await enElFormulario(); vi.mocked(api.cancelHold).mockReset().mockImplementation(() => new Promise<void>(ok => { sueltas.push(ok) }))
      await atras(); await elige10(); await atras(); expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      const calladas = pendientes<any>(vi.mocked(api.getAvailability))
      await luego(() => sueltas.slice(0, -1).forEach(x => x())); const antes = calladas.length; expect(antes).toBeGreaterThan(0) // el otro sigue puesto
      const ordenes = sueltas.length; await luego(() => calladas[0].ok(lista())); expect(sueltas).toHaveLength(ordenes) // la callada no manda soltar
      await luego(() => sueltas[sueltas.length - 1]()); expect(calladas.length).toBeGreaterThan(antes)
      await luego(() => calladas.slice(antes).forEach(x => x.no(sinRed()))); await luego(() => calladas.slice(0, antes).forEach(x => x.ok(lista())))
      expect(screen.queryByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('su apartado se soltó pero su pedido sigue sin contestar, y no queda ninguna: no se pone a preguntar sin parar', async () => {
      await enElFormulario(); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); vi.mocked(api.getAvailability).mockClear().mockResolvedValue(lista())
      await atras(); await act(async () => { await vi.advanceTimersByTimeAsync(3_000) }); await flush()
      expect(vi.mocked(api.getAvailability).mock.calls.length).toBeLessThan(6); expect(vi.mocked(api.cancelHold).mock.calls.length).toBeLessThan(6)
    })
    it.each(['la segunda sí llega, y falla la consulta de después', 'la segunda no llega', 'la segunda no llegó y el SERVIDOR lo sigue contando'])('soltó dos veces el mismo apartado y sólo ha contestado la primera; %s: no dice que no hay', async caso => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(); await atras(); await elegir('tinte'); await dia(8); await elige10()
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()), listas = pendientes<any>(vi.mocked(api.getAvailability))
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30)))
      const delSuyo = () => vi.mocked(api.cancelHold).mock.calls.map((c, i) => (c[1].endsWith('2') ? i : -1)).filter(i => i >= 0)
      expect(delSuyo()).toHaveLength(1); expect(listas).toHaveLength(1)
      await luego(() => apartados[1].ok({ holdId: 'c' + '2'.padStart(24, '0'), expiresAt: '2026-10-06T19:10:00Z' })); expect(delSuyo()).toHaveLength(2)
      const [primera, segunda] = delSuyo()
      const cuenta = caso.endsWith('contando'); if (cuenta) await luego(() => sueltas.forEach((x, i) => { if (i !== primera && i !== segunda) x.ok() }))
      await luego(() => sueltas[primera].ok())
      if (!cuenta) await luego(() => listas.forEach(l => l.ok(lista()))) // el SERVIDOR todavía lo cuenta
      await luego(() => { if (caso.startsWith('la segunda sí')) sueltas[segunda].ok(); else sueltas[segunda].no(sinRed()) })
      for (let i = 0; i < 4; i++) await luego(() => { sueltas.forEach(x => x.no(sinRed())); listas.forEach(l => (cuenta ? l.ok(lista()) : l.no(sinRed()))) })
      expect(pagina()).not.toMatch(NO_HAY); expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
    })
    it('su pedido llegó al SERVIDOR después de soltarlo: dijo que no hay, contesta, lo suelta, y si falla esa consulta ofrece intentar de nuevo', async () => {
      const apartados = await enElFormulario(); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); await atras()
      vi.mocked(api.getAvailability).mockResolvedValue(lista()); await dia(9); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(pagina()).toMatch(NO_HAY); vi.mocked(api.getAvailability).mockRejectedValue(sinRed())
      await luego(() => apartados[0].ok({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      expect(pagina()).not.toMatch(NO_HAY); expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
    })
    it('el SERVIDOR crea su apartado después de soltarlo, dice que no hay, y se pierde la respuesta al soltarlo otra vez: ofrece intentar de nuevo', async () => {
      const apartados = await enElFormulario(); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); await atras()
      vi.mocked(api.getAvailability).mockResolvedValue(lista()); await dia(9); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(pagina()).toMatch(NO_HAY); vi.mocked(api.cancelHold).mockRejectedValue(sinRed())
      await luego(() => apartados[0].ok({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      expect(pagina()).not.toMatch(NO_HAY)
      vi.mocked(api.cancelHold).mockResolvedValue(undefined); vi.mocked(api.getAvailability).mockImplementation(async (_, c) => lista(h10(c.duration ?? 60)))
      fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flush(); await flush()
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('tocó «Atrás», tarda en contestar y mientras ya eligió y reservó otra vez, sin respuesta: el «Atrás» atrasado no se la quita', async () => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(); await atras(); await elige10(); await luego(() => apartados[1].ok({ holdId: 'c' + '2'.padStart(24, '0'), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()), reservas = pendientes<any>(vi.mocked(api.createReservation)); await atras()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30))); await elige10()
      await luego(() => apartados[apartados.length - 1].no(sinRed()))
      await reserva(); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush(); expect(reservas).toHaveLength(1)
      const suya = state.selectedSlot.value; expect(suya).toBeTruthy()
      await luego(() => reservas[0].no(sinRed())); await luego(() => sueltas.forEach(x => x.ok()))
      expect(state.selectedSlot.value).toBe(suya); await reserva(); await flush(); expect(reservas).toHaveLength(2)
      const numero = (i: number) => { const r = vi.mocked(api.createReservation).mock.calls[i][1] as any; return r.holdId ?? r.holdIdSinConfirmar }
      expect(numero(1)).toBe(numero(0)) // la misma cita, no otra
    })
    const conAtrasPendiente = async () => {
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = await enElFormulario(); await atras(); await elige10(); await luego(() => apartados[1].ok({ holdId: 'c' + '2'.padStart(24, '0'), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()); await atras()
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30))); expect(state.selectedSlot.value).toBeNull()
      return { apartados, sueltas }
    }
    describe('tocó «Atrás», tarda, y el aviso de duración ya la regresó al calendario', () => {
      it.each([['llega', true], ['falla', false]])('se fue a otra pantalla y ese «Atrás» %s: se queda donde está', async (_, llega) => {
        const { sueltas } = await conAtrasPendiente(); await luego(() => { state.step.value = 1 })
        await luego(() => sueltas.forEach(x => (llega ? x.ok() : x.no(sinRed())))); expect(state.step.value).toBe(1); expect(screen.queryByRole('alert')).toBeNull()
      })
      it('ese «Atrás» falla, elige otra hora y la deja vencer: regresa al calendario, no se queda en 0:00', async () => {
        const { apartados, sueltas } = await conAtrasPendiente(); await luego(() => sueltas.forEach(x => x.no(sinRed()))); await elige10()
        await luego(() => apartados[apartados.length - 1].ok({ holdId: 'c' + '3'.padStart(24, '0'), expiresAt: new Date(Date.now() + 60_000).toISOString() }))
        expect(state.selectedSlot.value).not.toBeNull(); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined)
        await act(async () => { await vi.advanceTimersByTimeAsync(63_000) }); await flush(); expect(state.selectedSlot.value).toBeNull(); expect(state.step.value).toBeLessThan(4)
      })
    })
    it('tocó «Atrás», tarda, y la página lo pasa a «Clases» con su liga: el «Atrás» no le cambia la pantalla', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()); await atras()
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [] } as any); await alFlujo('classes')
      const paso = state.step.value; await luego(() => sueltas.forEach(x => x.ok())); expect(state.step.value).toBe(paso); expect(state.flowType.value).toBe('classes')
    })
    describe('se perdió la respuesta de su reserva y se acaba el tiempo del reloj', () => {
      const enDudaYVence = async (antes = async () => {}) => {
        let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
        const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.padStart(24, '0'), expiresAt: new Date(Date.now() + 60_000).toISOString() }))
        await antes(); const reservas = pendientes<any>(vi.mocked(api.createReservation)); await reserva(); await luego(() => reservas[0].no(sinRed()))
        vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); await act(async () => { await vi.advanceTimersByTimeAsync(63_000) }); await flush()
        return reservas
      }
      it.each([['', false], [' (y antes falló su «Atrás»)', true]])('no le quita su hora%s: el reintento es la misma cita', async (_, conAtras) => {
        const reservas = await enDudaYVence(async () => { if (conAtras) { vi.mocked(api.cancelHold).mockReset().mockRejectedValue(sinRed()); await atras() } })
        expect(state.selectedSlot.value).not.toBeNull(); expect(api.cancelHold).not.toHaveBeenCalled(); expect(pagina()).not.toMatch(/Tienes .* min/)
        await reserva(); expect(reservas).toHaveLength(2)
        const [una, otra] = vi.mocked(api.createReservation).mock.calls.map(c => (c[1] as any).holdId); expect(otra).toBe(una)
      })
      const cuerpos = () => vi.mocked(api.createReservation).mock.calls.map(c => ({ ...(c[1] as any), successUrl: 0, cancelUrl: 0 }))
      const cerrado = () => (screen.getByLabelText(/Nombre/).closest('fieldset') as HTMLFieldSetElement | null)?.disabled ?? false
      it('en duda sus datos se quedan como los mandó: el reintento es idéntico, aunque cambien el nombre o las personas', async () => {
        const reservas = await enDudaYVence(); expect(cerrado()).toBe(true); expect(pagina()).toMatch(/No supimos si tu reserva quedó/)
        fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Bea' } }); fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: '2' } })
        fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); expect(reservas).toHaveLength(2)
        const [una, otra] = cuerpos(); expect(una.guestName).toBe('Ana'); expect(otra).toEqual(una)
      })
      it('sin apartado (429) y «personas» vacío: el reintento lleva el mismo número aunque el formulario se vuelva a armar', async () => {
        let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
        const apartados = await enElFormulario(); await luego(() => apartados[0].no(contesto(429, 'RATE_LIMIT_EXCEEDED')))
        const reservas = pendientes<any>(vi.mocked(api.createReservation)); fireEvent.input(screen.getByLabelText(/personas/i), { target: { value: '' } })
        await reserva(); await luego(() => reservas[0].no(sinRed()))
        await act(async () => { state.showPortal.value = true }); await flush(); await act(async () => { await vi.advanceTimersByTimeAsync(660_000) })
        await act(async () => { state.showPortal.value = false }); await flush()
        fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush(); await flush(); expect(reservas).toHaveLength(2)
        const [una, otra] = cuerpos(); expect(una.holdIdSinConfirmar).toBeTruthy(); expect(otra).toEqual(una)
      })
      it('un 429 o un 400 no aclaran si quedó: sus datos siguen cerrados, y «Atrás» sigue siendo la salida', async () => {
        const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
        const reservas = pendientes<any>(vi.mocked(api.createReservation)); await reserva(); await luego(() => reservas[0].no(sinRed())); expect(cerrado()).toBe(true)
        await reserva(); await luego(() => reservas[1].no(contesto(429, 'RATE_LIMIT_EXCEEDED'))); expect(cerrado()).toBe(true)
        await reserva(); await luego(() => reservas[2].no(contesto(400, 'x'))); expect(cerrado()).toBe(true)
        vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); await atras(); expect(state.step.value).toBeLessThan(4); await elige10(); expect(cerrado()).toBe(false)
      })
      it('sus datos se cierran desde que toca «Reserva cita», no hasta que falla: lo que ve es lo que se mandó', async () => {
        const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
        expect(cerrado()).toBe(false); const reservas = pendientes<any>(vi.mocked(api.createReservation)); await reserva(); expect(cerrado()).toBe(true)
        await luego(() => reservas[0].no(contesto(400, 'x'))); expect(cerrado()).toBe(false) // contestó que no: puede corregir
      })
      it('regresa con «Atrás» y elige la MISMA hora: es otra reserva, sin el aviso de la anterior ni datos cerrados', async () => {
        const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
        const reservas = pendientes<any>(vi.mocked(api.createReservation)), suya = state.selectedSlot.value; await reserva(); await luego(() => reservas[0].no(sinRed()))
        expect(pagina()).toMatch(/No supimos si tu reserva quedó/); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined)
        await atras(); expect(pagina()).not.toMatch(/No supimos/); await elige10(); await act(async () => { state.selectedSlot.value = suya }); await flush()
        expect(pagina()).not.toMatch(/No supimos/); expect(cerrado()).toBe(false)
      })
      it('el SERVIDOR dice que no quedó y que ya venció: entonces sí vuelve al calendario', async () => {
        const reservas = await enDudaYVence(); await reserva(); await luego(() => reservas[1].no(contesto(409, 'x')))
        expect(state.selectedSlot.value).toBeNull(); expect(state.step.value).toBeLessThan(4)
      })
    })
    it('falla su «Atrás» y luego contesta bien uno anterior: el «Intentar de Nuevo» de éste sigue ahí', async () => {
      const { apartados, sueltas } = await conAtrasPendiente(); await elige10()
      await luego(() => apartados[apartados.length - 1].ok({ holdId: 'c' + '3'.padStart(24, '0'), expiresAt: '2026-10-06T19:10:00Z' })); await atras()
      const suya = vi.mocked(api.cancelHold).mock.calls.map(c => c[1].endsWith('3')).lastIndexOf(true)
      await luego(() => sueltas[suya].no(sinRed())); expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
      await luego(() => sueltas.forEach((x, i) => { if (i !== suya) x.ok() })); expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
    })
    it('falla su «Atrás», toca «Intentar de Nuevo» y la página lo pasa a «Clases» con su liga: no le cambia la pantalla', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      vi.mocked(api.cancelHold).mockReset().mockRejectedValue(sinRed()); await atras(); const sueltas = pendientes<void>(vi.mocked(api.cancelHold)); await reintenta()
      vi.mocked(api.getClassSessionsRange).mockResolvedValue({ dateFrom: '2026-10-06', dateTo: '2026-11-05', slots: [] } as any); await alFlujo('classes')
      const paso = state.step.value; await luego(() => sueltas.forEach(x => x.ok())); expect(state.step.value).toBe(paso)
    })
    it('no se pudo soltar su hora al tocar «Atrás» y mejor la reserva: el aviso se va, y con su reserva en camino ya no se la puede quitar', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      vi.mocked(api.cancelHold).mockReset().mockRejectedValue(sinRed()); await atras(); expect(screen.getByRole('alert')).toBeTruthy()
      const reservas = pendientes<any>(vi.mocked(api.createReservation)); await reserva(); expect(reservas).toHaveLength(1)
      expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull()
    })
    it('tocó «Atrás» y, mientras se suelta su hora, toca «Reserva cita»: no manda la hora que ya soltó y llega al calendario', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()); await atras(); await reserva()
      expect(api.createReservation).not.toHaveBeenCalled(); await luego(() => sueltas.forEach(x => x.ok()))
      expect(state.step.value).toBeLessThan(4); expect(api.createReservation).not.toHaveBeenCalled()
    })
    it('el «Atrás» atrasado falla cuando ya eligió otra hora: ni aviso de que no se pudo soltar ni se le cambia el apartado', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()); await atras()
      state.slotHoldToken.value = 'c' + '2'.repeat(24); await luego(() => sueltas.forEach(x => x.no(sinRed())))
      expect(state.slotHoldToken.value).toBe('c' + '2'.repeat(24)); expect(screen.queryByRole('alert')).toBeNull()
    })
    it('falló una orden de soltarlo, pero la siguiente ya lo soltó, y ese día sí está lleno: dice que no hay, no que revise su internet', async () => {
      const apartados = await enElFormulario(), sueltas = pendientes<void>(vi.mocked(api.cancelHold).mockReset()); await atras()
      vi.mocked(api.getAvailability).mockResolvedValue(lista()); await dia(9); expect(sueltas.length).toBeGreaterThan(1)
      await luego(() => apartados[0].ok({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      await luego(() => sueltas.slice(1).forEach(x => x.ok())); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(pagina()).toMatch(NO_HAY); await luego(() => sueltas[0].no(sinRed())); expect(pagina()).toMatch(NO_HAY)
    })
    it('mientras se suelta su hora toca otro día y regresa al suyo: cuenta el último toque, no se queda en «no hay» sin preguntar', async () => {
      const apartados = await enElFormulario(); await luego(() => apartados[0].ok({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      const sueltas = pendientes<void>(vi.mocked(api.cancelHold)); await luego(() => { state.step.value = 3 })
      await dia(9); await dia(8); await luego(() => sueltas.forEach(x => x.ok()))
      expect(state.selectedDate.value).toBe('2026-10-08'); expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('su apartado se soltó aunque su pedido no conteste, y ese día sí está lleno: dice que no hay, no que revise su internet', async () => {
      await enElFormulario(); vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); await atras()
      vi.mocked(api.getAvailability).mockResolvedValue(lista()); await dia(9); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(pagina()).toMatch(NO_HAY); expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull()
    })
    it('ya soltó la suya y de verdad está lleno: dice que no hay, sin quedarse cargando', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      vi.mocked(api.getAvailability).mockResolvedValue(lista()); vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30))
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva(); await flush()
      expect(pagina()).toMatch(NO_HAY)
      expect(screen.queryByRole('alert')).toBeNull()
    })
    it.each(['cambió', 'se cerró y abrió otra'] as const)('mandó su reserva en un negocio y, mientras esperaba el apartado, la página %s: se manda, y el segundo empieza limpio cuando termina', async como => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10))
      pendientes(vi.mocked(api.createHold))
      const p: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
      const b = { ...base, slug: 'studio-b', products: [servicio('unas', 'Uñas', 45)] }
      const { rerender, unmount } = render(<BookingFlow key="studio-a" props={p} />); await flush(); await dia(8); await elige10()
      fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
      fireEvent.click(screen.getByRole('button', { name: 'Reserva cita' })); await flush()
      vi.mocked(api.getVenueInfo).mockReset().mockImplementation(async slug => (slug === 'studio-b' ? b : con(30)))
      if (como === 'cambió') rerender(<BookingFlow key="studio-b" props={{ ...p, venue: 'studio-b' }} />)
      else { unmount(); render(<BookingFlow key="studio-b" props={{ ...p, venue: 'studio-b' }} />) }
      guarda(); await flush(); expect(screen.queryByRole('button', { name: '8 de octubre de 2026' })).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
      expect(vi.mocked(api.createReservation).mock.calls.map(c => c[0])).toEqual(['studio-a'])
      await dia(8); await elige10()
      expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
      expect(state.bookingResult.value).toBeNull()
      expect(state.selectedProduct.value?.id).toBe('unas')
      expect(state.selectedSlot.value).toBeTruthy()
    })
    /** Va en B («Uñas») con su hora elegida mientras algo de A sigue en camino. */
    const reservaPorSoltar = async () => {
      vi.mocked(api.createHold).mockReset().mockRejectedValue(sinRed()); await elige10(); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush(); await reserva()
    }
    const pasaAB = async (antes: () => Promise<void>, aparta = true) => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(carta(60)); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10))
      const apartados = pendientes<any>(vi.mocked(api.createHold)), sueltos = pendientes<void>(vi.mocked(api.cancelHold))
      const p: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
      const b = { ...base, slug: 'studio-b', products: [servicio('unas', 'Uñas', 45)] }
      const { rerender } = render(<BookingFlow key="studio-a" props={p} />); await flush(); await elegir('corte'); await alCalendario(); await dia(8); await elige10()
      if (aparta) await luego(() => apartados[0].ok({ holdId: 'c' + '7'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' }))
      await antes(); vi.mocked(api.getAvailability).mockClear()
      const catalogo = pendientes<any>(vi.mocked(api.getVenueInfo))
      rerender(<BookingFlow key="studio-b" props={{ ...p, venue: 'studio-b' }} />); await flush()
      const vuelveA = async () => { rerender(<BookingFlow key="studio-a" props={p} />); await luego(() => catalogo[1].ok(carta(60))) }
      return { sueltos, apartados, vuelveA, abreB: () => luego(() => catalogo[0].ok(b)), enB: async () => {
        if (!state.selectedDate.value) await dia(8)
        if (!state.selectedSlot.value) await elige10()
        await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
        expect(api.createReservation).not.toHaveBeenCalled()
        expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
        expect(state.selectedProduct.value?.id).toBe('unas'); expect(state.selectedSlot.value).toBeTruthy()
        expect(screen.getByLabelText(/Nombre/)).toBeTruthy(); expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull()
        expect(new Set(vi.mocked(api.getAvailability).mock.calls.map(c => c[0]))).toEqual(new Set(['studio-b']))
      } }
    }
    it('tocó «Atrás» en A y abre B mientras se suelta su apartado: al soltarse no le mueve la pantalla a B', async () => {
      const { sueltos, abreB, enB } = await pasaAB(atras); await abreB()
      await luego(() => sueltos.forEach(s => s.ok())); await enB()
    })
    it('tocó «Atrás» en A, abre B, y falla soltar el de A: B no ofrece soltarlo', async () => {
      const { sueltos, abreB, enB } = await pasaAB(atras); await abreB(); await dia(8); await elige10()
      await luego(() => sueltos.forEach(s => s.no(sinRed()))); expect(state.toastMessage.value).toBeNull(); await enB()
    })
    it('cambió de hora en A y abre B: al soltarse el de A no busca horas de A', async () => {
      const { sueltos, abreB, enB } = await pasaAB(atras, false); await abreB(); await dia(8)
      await luego(() => sueltos.forEach(s => s.ok())); await enB()
    })
    it('su reserva en A sigue en camino y pasa a B: B empieza, y puede mandar la suya, cuando A termina', async () => {
      const reservas = pendientes<any>(vi.mocked(api.createReservation))
      const intenta = async () => {
        fireEvent.input(screen.getByLabelText(/Nombre/), { target: { value: 'Ana' } }); fireEvent.input(screen.getByLabelText(/Teléfono/), { target: { value: '5512345678' } })
        fireEvent.click(screen.getByRole('button', { name: /^(Reserva cita|Reservando)/ })); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      }
      const { abreB } = await pasaAB(reserva); await abreB()
      expect(screen.queryByRole('button', { name: '8 de octubre de 2026' })).toBeNull() // B espera a que A termine
      await luego(() => reservas[0].no(sinRed())); await dia(8); await elige10()
      await intenta(); expect(reservas).toHaveLength(2); expect(vi.mocked(api.createReservation).mock.calls[1][0]).toBe('studio-b')
    })
    it('su reserva en A sigue en camino, pasa a B y regresa a A antes de que conteste: no sale otra, y ve cómo quedó', async () => {
      const reservas = pendientes<any>(vi.mocked(api.createReservation)), { vuelveA } = await pasaAB(reserva); await vuelveA()
      await reserva().catch(() => {}); expect(reservas).toHaveLength(1)
      await luego(() => reservas[0].ok({ confirmationCode: 'QA1', cancelSecret: 's', startsAt: LAS_10.startsAt, endsAt: LAS_10.endsAt, status: 'CONFIRMED' }))
      expect(pagina()).toMatch(/Gracias por tu reserva/)
    })
    it('mandó en A, pasa a B y B le cambia la duración: se trae el catálogo de B, no se queda con el de antes', async () => {
      const reservas = pendientes<any>(vi.mocked(api.createReservation)), { apartados, abreB } = await pasaAB(reserva); await abreB()
      await luego(() => reservas[0].no(sinRed())); await dia(8); await elige10()
      const catalogos = pendientes<any>(vi.mocked(api.getVenueInfo)); await luego(() => apartados[apartados.length - 1].no(cambio(30)))
      expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
      await luego(() => catalogos[0].ok({ ...base, slug: 'studio-b', products: [servicio('unas', 'Uñas', 30)] }))
      expect(state.selectedProduct.value?.duration).toBe(30); expect(state.selectedSlot.value).toBeNull()
    })
    it('no se pudo soltar su apartado de A y ya va en B, que ese día sí está lleno: B sigue diciendo que no hay', async () => {
      const { sueltos, abreB } = await pasaAB(atras, false); expect(sueltos).toHaveLength(1)
      vi.mocked(api.cancelHold).mockReset().mockResolvedValue(undefined); vi.mocked(api.getAvailability).mockResolvedValue(lista())
      await abreB(); await dia(8); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush(); expect(pagina()).toMatch(NO_HAY)
      await luego(() => sueltos[0].no(sinRed())); expect(pagina()).toMatch(NO_HAY)
    })
    it('su reserva en A esperaba a soltar otro apartado y ya pasó a B, que sigue cargando: se manda una vez, a A', async () => {
      const { sueltos } = await pasaAB(async () => { await atras(); await reservaPorSoltar() }, false)
      await luego(() => sueltos.forEach(s => s.ok())); await act(async () => { await vi.advanceTimersByTimeAsync(7_000) }); await flush()
      expect(vi.mocked(api.createReservation).mock.calls.map(c => c[0])).toEqual(['studio-a'])
    })
    it('la reserva de A falla mientras carga B: sigue cargando, sin botones de A que tocar', async () => {
      const reservas = pendientes<any>(vi.mocked(api.createReservation))
      const { abreB, enB } = await pasaAB(reserva); expect(screen.queryByLabelText(/Nombre/)).toBeNull(); await luego(() => reservas[0].no(sinRed()))
      expect(screen.queryByRole('button', { name: /Atrás/ })).toBeNull(); vi.mocked(api.createReservation).mockClear(); await abreB(); await enB()
    })
    it.each(['bien', 'mal'])('el apartado de A contesta (%s) cuando ya abrió B: no le mueve la pantalla, y si quedó se suelta en A', async como => {
      const { apartados, abreB, enB } = await pasaAB(async () => {}, false)
      expect(api.createHold).toHaveBeenCalledTimes(1) // mientras carga B no aparta ahí lo que eligió en A
      if (como === 'bien') { await luego(() => apartados[0].ok({ holdId: 'c' + '7'.repeat(24), expiresAt: '2026-10-06T19:10:00Z' })); expect(vi.mocked(api.cancelHold).mock.calls).toContainEqual(['studio-a', 'c' + '7'.repeat(24)]) }
      await abreB(); if (como === 'mal') await luego(() => apartados.forEach(a => a.no(contesto(409, 'x'))))
      expect(screen.getByRole('button', { name: '8 de octubre de 2026' })).toBeTruthy(); await enB()
    })
    it('la reserva de A contesta que esa hora ya no está cuando la página ya es la de B: B no se entera', async () => {
      const reservas = pendientes<any>(vi.mocked(api.createReservation))
      const { abreB, enB } = await pasaAB(reserva); await abreB()
      await luego(() => reservas[0].no(contesto(409, 'x'))); vi.mocked(api.createReservation).mockClear()
      expect(state.toastMessage.value).toBeNull(); await enB()
    })
    it('no se pudo soltar en A y abre B: el «Intentar de Nuevo» de A no sale en B', async () => {
      const { abreB, enB } = await pasaAB(async () => { vi.mocked(api.cancelHold).mockReset().mockRejectedValue(sinRed()); await atras() })
      await abreB()
      expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull(); await enB()
    })
    it('mandó su reserva en A, esperaba a que se soltara el apartado anterior y abre B: se manda, y a B no le llega nada de A', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(carta(60)); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10, { ...LAS_10, startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z' }))
      let n = 0; vi.mocked(api.nuevoNumeroDeApartado).mockImplementation(() => 'c' + String(++n).padStart(24, '0'))
      const apartados = pendientes<any>(vi.mocked(api.createHold)); vi.mocked(api.cancelHold).mockReset().mockRejectedValue(sinRed())
      const p: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
      const { rerender } = render(<BookingFlow key="studio-a" props={p} />); await flush(); await elegir('corte'); await alCalendario(); await dia(8); await elige10(); await atras()
      fireEvent.click(screen.getByRole('button', { name: /12:00/ })); await flush(); await luego(() => apartados[0].no(sinRed())); await luego(() => apartados[1].no(sinRed()))
      pendientes(vi.mocked(api.cancelHold)) // ahora soltarlo se cuelga: la reserva espera ahí
      guarda(); await reserva(); expect(api.cancelHold).toHaveBeenCalledTimes(1)
      vi.mocked(api.getVenueInfo).mockReset().mockImplementation(async slug => (slug === 'studio-b' ? { ...base, slug: 'studio-b', products: [servicio('unas', 'Uñas', 45)] } : con(30)))
      rerender(<BookingFlow key="studio-b" props={{ ...p, venue: 'studio-b' }} />); await flush()
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush(); await dia(8); await elige10()
      expect(vi.mocked(api.createReservation).mock.calls.map(c => c[0])).toEqual(['studio-a'])
      expect(vi.mocked(api.getVenueInfo).mock.calls.map(c => c[0])).toEqual(['studio-b'])
      expect(state.selectedProduct.value?.id).toBe('unas'); expect(state.selectedSlot.value).toBeTruthy()
    })
    it('sólo cambió la duración: el aviso que se queda es el de la duración; si cambió algo más, dice que revise', async () => {
      const apartados = await enElFormulario(); vi.mocked(api.getVenueInfo).mockResolvedValue(carta(30)); await luego(() => apartados[0].no(cambio(30)))
      expect(state.toastMessage.value?.text).toMatch(/La duración cambió/)
      vi.mocked(api.getVenueInfo).mockResolvedValue(carta(20, { price: 999 })); await elige10(); await luego(() => apartados[1].no(cambio(20)))
      expect(state.toastMessage.value?.text).toMatch(/servicios o complementos cambiaron/)
    })
    it('dos toques en «Atrás» con el soltar colgado: el primero, al fallar, no le quita la hora nueva', async () => {
      await enElFormulario(); await atras(); apartaBien(); await elige10()
      const soltar = pendientes<void>(vi.mocked(api.cancelHold)); await atras(); await atras()
      expect(soltar).toHaveLength(1)
      await luego(() => soltar[0].ok()); await elige10()
      expect(state.slotHoldToken.value).toBeTruthy()
      expect(pagina()).not.toContain('No pudimos liberar')
    })
  })
  it('volver a la pestaña con el catálogo cambiado no repite la consulta que ya viene (serían otros 20 s de «Cargando…»)', async () => {
    let falla!: (e: Error) => void
    vi.mocked(api.getAvailability).mockImplementationOnce(() => new Promise((_, no) => { falla = no })).mockImplementation(() => new Promise(() => {}))
    await abre(); await dia(8)
    const visible = vi.spyOn(document, 'visibilityState', 'get')
    vi.mocked(api.getVenueInfo).mockResolvedValue({ ...venue, products: [{ ...venue.products[0], name: 'Corte y peinado' }] } as any)
    visible.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
    vi.setSystemTime(Date.now() + 6 * 60_000)
    visible.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); await flush()
    visible.mockRestore()
    expect(state.venueInfo.value!.products[0].name).toBe('Corte y peinado')
    expect(api.getAvailability).toHaveBeenCalledTimes(1)
    await act(async () => falla(sinRed())); await flush()
    expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
  })
  it('el refresco callado que falla no corta la consulta que venía en camino: sus horas salen', async () => {
    await regresaConApartado()
    let llega!: (v: any) => void
    vi.mocked(api.getAvailability).mockImplementationOnce(() => new Promise(ok => { llega = ok })).mockRejectedValue(sinRed())
    fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
    expect(api.getAvailability).toHaveBeenCalledTimes(3)
    expect(pagina()).not.toMatch(NO_HAY)
    await act(async () => llega(lista(LAS_10))); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
  })
})

describe('«Cambiar horario»', () => {
  const abre = async (kind: 'class' | 'appointment') => {
    const reserva = {
      confirmationCode: 'RES-A', status: 'CONFIRMED', startsAt: '2026-10-07T16:00:00Z', endsAt: '2026-10-07T17:00:00Z', duration: 60, partySize: 1,
      guestName: 'Ana', product: { id: 'corte', name: 'Corte' }, classSessionId: kind === 'class' ? 'cs-1' : undefined, reschedule: { kind, productId: 'corte' },
    } as unknown as PublicReservationDetail
    render(<RescheduleFlow venueSlug="studio-a" cancelSecret="sec" reservation={reserva} venueInfo={venue} t={createT('es')}
      onSuccess={vi.fn()} onChanged={vi.fn()} onDudosa={vi.fn()} onCancel={vi.fn()} />)
    fireEvent.click(screen.getAllByRole('button').find(b => !(b as HTMLButtonElement).disabled && (b.textContent ?? '').trim() === '8')!)
    await flush()
  }
  it.each([
    ['class', () => vi.mocked(api.getAvailability)],
    ['appointment', () => vi.mocked(api.getRescheduleAvailability)],
  ] as const)('%s: sin internet lo dice; «Intentar de Nuevo» trae las horas', async (kind, consulta) => {
    consulta().mockRejectedValueOnce(sinRed()).mockResolvedValue(lista({ ...LAS_10, classSessionId: kind === 'class' ? 'cs-2' : undefined, capacity: 10, remaining: 10 }))
    await abre(kind)
    expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
    expect(pagina()).not.toMatch(NO_HAY)
    await reintenta()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(consulta()).toHaveBeenCalledTimes(2)
  })
  // Codex código r3 y r4 (hz:dfe25992:D33): nada vuelve a pedir solo la lista que ya sirve; si esa consulta fallaba, la borraba.
  it('cita: ni la medianoche ni un apartado vencido borran las horas del día elegido', async () => {
    vi.setSystemTime(new Date('2026-10-08T05:59:00Z')) // miércoles 7, 23:59
    vi.mocked(api.getRescheduleAvailability).mockResolvedValueOnce(lista(LAS_10)).mockRejectedValue(new Error('sin red'))
    vi.mocked(api.createRescheduleHold).mockResolvedValue({ holdId: 'h1', expiresAt: '2026-10-08T06:11:00Z' } as any)
    await abre('appointment')
    await act(async () => { vi.advanceTimersByTime(2 * 60_000) }); await flush()
    fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush()
    await act(async () => { vi.advanceTimersByTime(11 * 60_000) }); await flush()
    expect(pagina()).toContain('Se agotó el tiempo para confirmar')
    fireEvent.click(screen.getAllByRole('button').find(b => (b.textContent ?? '').trim() === '8')!); await flush()
    expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    expect(api.getRescheduleAvailability).toHaveBeenCalledTimes(1)
  })
  it.each(['class', 'appointment'] as const)('%s: un día lleno sigue diciendo que no hay', async kind => {
    vi.mocked(api.getAvailability).mockResolvedValue(lista()); vi.mocked(api.getRescheduleAvailability).mockResolvedValue(lista())
    await abre(kind)
    expect(pagina()).toContain('No hay horarios disponibles para esta fecha')
    expect(screen.queryByRole('button', { name: 'Intentar de Nuevo' })).toBeNull()
  })
})

it('el horario de clases que no carga dice por qué, no «Error»', async () => {
  vi.mocked(api.getClassSessionsRange).mockRejectedValueOnce(sinRed()).mockResolvedValue({ slots: [] } as any)
  render(<ClassSessionList venueSlug="studio-a" timezone="America/Mexico_City" onSelect={vi.fn()} products={[]} t={createT('es')} />)
  await flush()
  expect(pagina()).toContain(NO_LLEGO)
  await reintenta()
  expect(pagina()).toContain('Aún no hay clases programadas')
})
