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
  state.resetBooking(venue); state.venueInfo.value = null; state.step.value = 0; state.toastMessage.value = null; state.flowType.value = 'unified'
  vi.mocked(api.getVenueInfo).mockResolvedValue(venue); vi.mocked(api.getCreditPacks).mockResolvedValue([])
  vi.mocked(api.nuevoNumeroDeApartado).mockReturnValue('c' + '0'.repeat(24))
  vi.mocked(api.createHold).mockRejectedValue(contesto(404, 'x')); vi.mocked(api.cancelHold).mockResolvedValue(undefined)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('reservar una cita de cero', () => {
  const abre = async () => {
    const props: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
    render(<BookingFlow props={props} />); await flush()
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
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockRejectedValueOnce(sinRed()).mockResolvedValue({ ...base, products: [{ ...base.products[0], duration: 90 }] })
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
    // hz:341cde6e:D1: la duración que dijo el SERVIDOR no se pierde aunque ella salga del formulario antes de que la página se ponga al día.
    const atras = async () => { fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush() }
    const nuevo = { ...base, products: [{ ...base.products[0], duration: 90 }] }
    it('no se pudo soltar su hora y toca «Atrás»: al elegir otro día busca con la duración nueva', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockResolvedValue(nuevo)
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      await alFormulario(); await reserva()
      expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
      await atras(); await dia(9)
      expect(duraciones()[0]).toBe(60)
      expect(new Set(duraciones().slice(1))).toEqual(new Set([90]))
      expect(state.selectedProduct.value!.duration).toBe(90) // y el resumen también dice la nueva
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it.each(['al regresar', 'ya en otro día'] as const)('tocó «Atrás» antes de saber que cambió (%s): las horas a la vista son las de la duración nueva', async cuando => {
      let falla!: (e: Error) => void
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockResolvedValue(nuevo)
      vi.mocked(api.createHold).mockReset().mockImplementation(() => new Promise((_, no) => { falla = no }))
      await alFormulario()
      vi.mocked(api.getAvailability).mockImplementation(async (_, c) => c.duration === 90 ? lista(LAS_10) : lista())
      await atras(); if (cuando === 'ya en otro día') await dia(9)
      await act(async () => falla(CAMBIO)); await flush()
      expect(duraciones().slice(-1)).toEqual([90])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      expect(pagina()).not.toMatch(/No hay disponibilidad hasta|siguiente disponible/)
      expect(state.selectedProduct.value!.duration).toBe(90)
    })
    it('tocó «Atrás», ya eligió otro servicio y llega el aviso del anterior: no se le mueve nada', async () => {
      let falla!: (e: Error) => void
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base)
      vi.mocked(api.createHold).mockReset().mockImplementation(() => new Promise((_, no) => { falla = no }))
      await alFormulario(); await atras()
      const tinte = { ...base.products[0], id: 'tinte', name: 'Tinte', duration: 30 }
      await act(async () => { state.selectedProduct.value = tinte; state.selectedProducts.value = [tinte] }); await flush()
      const antes = vi.mocked(api.getAvailability).mock.calls.length
      await act(async () => falla(CAMBIO)); await flush()
      expect(state.toastMessage.value).toBeNull()
      expect(new Set(duraciones().slice(antes))).not.toContain(90)
      expect(state.selectedProduct.value!.id).toBe('tinte')
    })
    let tardio: { no: (e: Error) => void }[] = []
    const alFormularioCon2 = async () => { // dos servicios en la carta (1 servicios, 3 calendario, 4 formulario): se elige Corte, 8 de octubre, 10:00
      vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10)); await abre()
      await luego(() => { const corte = state.venueInfo.value!.products[0]; state.selectedProduct.value = corte; state.selectedProducts.value = [corte]; state.step.value = 3 })
      await dia(8); await elige10()
    }
    const alFormularioSinApartado = async () => { tardio = pendientes(vi.mocked(api.createHold)); await alFormulario() }
    // Lo que encontró la auditoría: un aviso o una recuperación de antes no le mueve nada a lo que ya hizo después.
    const cambio = (min?: number) => Object.assign(new Error('x'), { status: 409, data: { code: 'APPOINTMENT_WINDOW_CHANGED', message: 'x', details: min ? { expectedBaseDurationMin: min } : undefined } })
    const con = (duration: number) => ({ ...base, products: [{ ...base.products[0], duration }] })
    const pendientes = <T,>(fn: any) => { const v: { ok: (x: T) => void; no: (e: Error) => void }[] = []; fn.mockReset().mockImplementation(() => new Promise<T>((ok, no) => v.push({ ok, no }))); return v }
    const elige10 = async () => { fireEvent.click(screen.getByRole('button', { name: /10:00/ })); await flush() }
    const luego = async (f: () => void) => { await act(async () => f()); await flush() }
    const volver = async () => {
      const visible = vi.spyOn(document, 'visibilityState', 'get')
      visible.mockReturnValue('hidden'); document.dispatchEvent(new Event('visibilitychange'))
      vi.setSystemTime(Date.now() + 6 * 60_000)
      visible.mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange')); await flush(); visible.mockRestore()
    }
    it('dos avisos que llegan al revés: vale el del último intento', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockResolvedValue(con(30))
      const apartados = pendientes(vi.mocked(api.createHold))
      await alFormulario(); await atras(); await elige10()
      await luego(() => apartados[1].no(cambio(30)))
      await luego(() => apartados[0].no(cambio(45)))
      await dia(9)
      expect(duraciones().slice(-1)).toEqual([30])
      expect(state.selectedProduct.value!.duration).toBe(30)
    })
    it('ya eligió otra hora cuando llega el catálogo del aviso tardío: no la regresa al calendario', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormularioSinApartado()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(CAMBIO)); await dia(9); await elige10()
      const enElFormulario = state.step.value
      await luego(() => catalogos[0].ok(nuevo))
      expect(state.step.value).toBe(enElFormulario)
      expect(state.selectedSlot.value).toBeTruthy()
    })
    it('ya regresó a otro paso cuando llega el catálogo del aviso tardío: no la jala al calendario', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormularioSinApartado()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(CAMBIO))
      await luego(() => { state.step.value = 0 }); await luego(() => catalogos[0].ok(nuevo))
      expect(state.step.value).toBe(0)
    })
    it('un aviso sin minutos no borra la duración que ya se sabía si el catálogo no llega', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockResolvedValueOnce(nuevo).mockRejectedValue(sinRed())
      await alFormulario(); await reserva()
      expect(duraciones().slice(-1)).toEqual([90])
      vi.mocked(api.createReservation).mockRejectedValue(cambio())
      await elige10(); await reserva()
      await dia(9)
      expect(duraciones().slice(-1)).toEqual([90])
    })
    it('reintentó y toca «Atrás» mientras carga: el catálogo no se pide dos veces', async () => {
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormulario()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo))
      await reserva(); await reintenta(); await atras()
      expect(catalogos).toHaveLength(1)
      expect(duraciones().slice(-1)).toEqual([90])
    })
    it('dos toques en «Atrás» con el soltar colgado: el primero, al fallar, no le quita la hora nueva', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base)
      await alFormulario()
      const soltar = pendientes<void>(vi.mocked(api.cancelHold))
      await atras(); await atras()
      expect(soltar).toHaveLength(1)
      await luego(() => soltar[0].ok()); await elige10()
      expect(state.slotHoldToken.value).toBeTruthy()
      expect(pagina()).not.toContain('No pudimos liberar')
    })
    it('volvió a la pestaña y el catálogo pedido antes del aviso llega después: no regresa a la duración vieja', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormulario()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await volver()
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva()
      await luego(() => catalogos[1].ok(con(30)))
      await luego(() => catalogos[0].ok({ ...base, products: [{ ...base.products[0], name: 'Corte viejo' }] })); await dia(9)
      expect(duraciones().slice(-1)).toEqual([30])
      expect(state.selectedProduct.value!.duration).toBe(30)
    })
    const tinte15 = { ...base.products[0], id: 'tinte', name: 'Tinte', duration: 15 }
    const dos = (corte: number) => ({ ...base, products: [{ ...base.products[0], duration: corte }, tinte15] })
    it.each(['otra hora', 'otro servicio'] as const)('la reserva que mandó antes avisa cuando ya va en %s: no pisa lo nuevo', async que => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(60))
      await alFormularioCon2()
      const reservas = pendientes(vi.mocked(api.createReservation)); await reserva()
      await luego(() => { state.slotHoldToken.value = null; state.step.value = 3; if (que === 'otro servicio') { state.selectedProduct.value = tinte15; state.selectedProducts.value = [tinte15] } })
      if (que === 'otra hora') {
        const apartados = pendientes(vi.mocked(api.createHold)); vi.mocked(api.getVenueInfo).mockResolvedValue(dos(30))
        await luego(() => { state.selectedSlot.value = { ...LAS_10, startsAt: '2026-10-08T18:00:00Z', endsAt: '2026-10-08T19:00:00Z' }; state.step.value = 4 })
        await luego(() => apartados[0].no(cambio(30)))
      }
      const soltados = vi.mocked(api.cancelHold).mock.calls.length
      await luego(() => reservas[0].no(cambio(45))); await dia(9)
      expect(duraciones().slice(-1)).toEqual([que === 'otra hora' ? 30 : 15])
      expect(api.cancelHold).toHaveBeenCalledTimes(soltados)
    })
    it('regresó a servicios y agregó otro mientras llegaba el catálogo: suma con la duración nueva', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(cambio(30)))
      await luego(() => { state.step.value = 1; state.selectedProducts.value = [state.selectedProduct.value!, tinte15] })
      await luego(() => catalogos[0].ok(dos(30)))
      expect(state.step.value).toBe(1)
      expect(duraciones().slice(-1)).toEqual([45])
    })
    it('agregó otro que deja la misma suma de antes (60 = 30 + 30) y ya eligió día: busca 60, no 90', async () => {
      const carta = (corte: number) => ({ ...base, products: [{ ...base.products[0], duration: corte }, { ...tinte15, duration: 30 }] })
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(carta(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(cambio(30)))
      await luego(() => { state.step.value = 3; state.selectedProducts.value = [state.venueInfo.value!.products[0], state.venueInfo.value!.products[1]] }); await dia(9)
      expect(duraciones().slice(-1)).toEqual([60]) // sin esperar el catálogo
      await luego(() => catalogos[0].ok(carta(30)))
      expect(duraciones().slice(-1)).toEqual([60])
    })
    it('el aviso llega cuando ya agregó otro servicio: trae el catálogo callado y suma con la duración nueva', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras()
      await luego(() => { state.step.value = 1; state.selectedProducts.value = [state.selectedProduct.value!, tinte15] })
      vi.mocked(api.getVenueInfo).mockResolvedValue(dos(30))
      await luego(() => tardio[0].no(cambio(30)))
      expect(state.step.value).toBe(1)
      expect(duraciones().slice(-1)).toEqual([45])
      expect(state.selectedProducts.value.map(p => p.id)).toEqual(['corte', 'tinte'])
    })
    // Una sola duración (direccion.md): el resumen, la búsqueda y lo que se manda salen de `totalDuration`.
    const elegir = (...ids: string[]) => luego(() => { const ps = state.venueInfo.value!.products.filter(p => ids.includes(p.id)); state.selectedProduct.value = ps[0]; state.selectedProducts.value = ps })
    const llevaDosYLeAvisan = async (min: number) => { // Corte y Tinte, 8 de octubre, 10:00; el SERVIDOR sólo dice la suma y el catálogo ya no llega
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(dos(60)).mockRejectedValue(sinRed())
      tardio = pendientes(vi.mocked(api.createHold)); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10)); await abre()
      await elegir('corte', 'tinte'); await luego(() => { state.step.value = 3 }); await dia(8); await elige10()
      await luego(() => tardio[0].no(cambio(min)))
    }
    it('agregó otro servicio, llega el aviso y el catálogo falla: busca 45 (30 + 15), no 75', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(dos(60)).mockRejectedValue(sinRed())
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras()
      await elegir('corte', 'tinte')
      expect(duraciones().slice(-1)).toEqual([75])
      await luego(() => tardio[0].no(cambio(30)))
      expect(duraciones().slice(-1)).toEqual([45])
      expect(state.totalDuration.value).toBe(45)
    })
    it('lleva dos, el catálogo falla y elige otro día: el resumen dice los mismos 45 min que se buscan', async () => {
      await llevaDosYLeAvisan(45); await dia(9)
      expect(duraciones().slice(-1)).toEqual([45])
      expect(state.totalDuration.value).toBe(45)
      expect(pagina()).toContain('45 min')
    })
    it('quitó el servicio y lo volvió a agregar sin catálogo nuevo: sigue durando 30', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(dos(60)).mockRejectedValue(sinRed())
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2()
      await luego(() => tardio[0].no(cambio(30)))
      await elegir('tinte'); expect(state.totalDuration.value).toBe(15)
      await elegir('corte'); expect(state.totalDuration.value).toBe(30)
      expect(state.venueInfo.value!.products[0].duration).toBe(30) // la lista de servicios dice lo mismo
    })
    it('sólo se sabe la suma de dos y quitó uno: no adivina, trae el catálogo, y si no llega ofrece «Intentar de Nuevo»', async () => {
      await llevaDosYLeAvisan(45)
      const antes = duraciones().length
      await elegir('corte')
      expect(state.totalDuration.value).toBe(0) // el resumen no enseña ninguna
      expect(duraciones()).toHaveLength(antes)
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(30)); await reintenta()
      expect(new Set(duraciones().slice(antes))).toEqual(new Set([30]))
      expect(state.totalDuration.value).toBe(30)
    })
    it('reservó sabiendo sólo la suma: la confirmación no inventa a qué hora empieza el segundo servicio', async () => {
      await llevaDosYLeAvisan(45); await dia(9)
      vi.mocked(api.createHold).mockReset().mockResolvedValue({ holdId: 'c' + '0'.repeat(24), expiresAt: '2026-10-06T18:10:00Z', ttlSeconds: 600 } as any)
      await elige10()
      vi.mocked(api.createReservation).mockResolvedValue({ confirmationCode: 'QA1', cancelSecret: 's', startsAt: LAS_10.startsAt, endsAt: LAS_10.endsAt, status: 'CONFIRMED', depositRequired: false, depositAmount: null } as any)
      await reserva()
      expect(state.bookingResult.value).toBeTruthy()
      expect(pagina()).toContain('Tinte')
      expect(pagina()).toMatch(/Corte10:00/)
      expect(pagina()).not.toMatch(/Tinte\d/) // decía 11:00: 10:00 + los 60 de antes
    })
    // Ronda 5 de Codex.
    it('eligió otra hora de la lista vieja y llega el aviso: lo que se manda dura lo que dice el resumen', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockResolvedValue(con(30))
      await alFormularioSinApartado(); await atras(); await dia(9); await elige10()
      await luego(() => tardio[0].no(cambio(30)))
      expect(state.totalDuration.value).toBe(30)
      const r = reserva(); await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await r
      const pedido = vi.mocked(api.createReservation).mock.calls[0][1]
      expect([pedido.duration, pedido.endsAt]).toEqual([30, '2026-10-08T16:30:00.000Z'])
    })
    it('cambió la página a otro negocio y llega el aviso del anterior: no le trae su catálogo', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base); vi.mocked(api.getAvailability).mockResolvedValue(lista(LAS_10))
      tardio = pendientes(vi.mocked(api.createHold))
      const props: WidgetProps = { venue: 'studio-a', locale: 'es', theme: 'light', mode: 'inline', flowType: 'appointments', hostElement: document.createElement('div') }
      const { rerender } = render(<BookingFlow props={props} />); await flush(); await dia(8); await elige10()
      const b = { ...base, slug: 'studio-b', products: [{ ...base.products[0], id: 'unas', name: 'Uñas', duration: 45 }] }
      vi.mocked(api.getVenueInfo).mockReset().mockImplementation(async slug => (slug === 'studio-b' ? b : con(30)))
      rerender(<BookingFlow props={{ ...props, venue: 'studio-b' }} />); await flush()
      await luego(() => tardio[0].no(cambio(30)))
      expect(state.venueInfo.value!.slug).toBe('studio-b')
      expect(state.totalDuration.value).toBe(45)
    })
    it('quitó uno, eligió día y regresó a servicios mientras cargaba: una falla no se repite sola, y al volver ofrece «Intentar de Nuevo»', async () => {
      await llevaDosYLeAvisan(45)
      const catalogos = pendientes(vi.mocked(api.getVenueInfo))
      await elegir('corte'); await dia(9); await luego(() => { state.step.value = 1 })
      const pedidos = catalogos.length
      for (let i = 0; i < catalogos.length && i < 8; i++) await luego(() => catalogos[i].no(sinRed()))
      expect(catalogos).toHaveLength(pedidos)
      expect(state.step.value).toBe(1)
      await luego(() => { state.step.value = 3 })
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
    })
    const conGel = { ...dos(60), products: [{ ...dos(60).products[0], modifierGroups: [{ id: 'g', name: 'Extra', required: false, allowMultiple: true, modifiers: [{ id: 'gel', name: 'Gel', price: 0, durationMin: 20 }] }] }, tinte15] } as any
    it('tiene la ficha abierta con un complemento palomeado y llega el aviso: no se lo despalomea', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(conGel).mockRejectedValue(sinRed())
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras()
      await luego(() => { state.step.value = 1 }); fireEvent.click(screen.getAllByRole('button', { name: /^Corte/ })[0]); await flush()
      fireEvent.click(screen.getByLabelText(/Gel/)); await flush()
      await luego(() => tardio[0].no(cambio(30)))
      fireEvent.click(screen.getByRole('button', { name: 'Actualizar' })); await flush()
      expect(state.totalDuration.value).toBe(50)
    })
    it('quitó el servicio y abrió su ficha: al añadirlo entra con la duración que llegó mientras tanto', async () => {
      window.history.replaceState({}, '', '/pagina-del-negocio') // incrustado: la dirección no cambia con la ficha
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras()
      await luego(() => { state.step.value = 1; state.selectedProduct.value = null; state.selectedProducts.value = [] })
      fireEvent.click(screen.getAllByRole('button', { name: /^Corte/ })[0]); await flush()
      vi.mocked(api.getVenueInfo).mockResolvedValue(dos(30)); await luego(() => tardio[0].no(cambio(30)))
      expect(pagina()).toContain('30 min')
      fireEvent.click(screen.getByRole('button', { name: 'Añadir' })); await flush()
      expect(state.selectedProducts.value.map(p => p.duration)).toEqual([30])
      expect(state.totalDuration.value).toBe(30)
    })
    it('avisaron 30 del corte, siguió con el tinte y el catálogo de después trae 20: al volver al corte busca 20', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(dos(60)).mockRejectedValueOnce(sinRed()).mockResolvedValue(dos(20))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras(); await luego(() => tardio[0].no(cambio(30)))
      expect(state.totalDuration.value).toBe(30)
      await elegir('tinte'); await volver(); await elegir('corte')
      expect(state.totalDuration.value).toBe(20)
      expect(duraciones().slice(-1)).toEqual([20])
    })
    it('el servicio no tiene duración en el catálogo (el SERVIDOR usa la del negocio): sigue valiendo la del aviso', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue({ ...base, products: [{ ...base.products[0], duration: null }] } as any)
      await alFormulario(); await reserva()
      expect(state.totalDuration.value).toBe(90)
      expect(duraciones().slice(-1)).toEqual([90])
    })
    // Dónde va ella cuando llega el aviso × qué pasa con el catálogo. En todos: una sola duración, nada se repite solo y no se le mueve lo que hizo.
    const DONDE = {
      calendario: async () => {}, 'otro día': async () => { await dia(9) }, 'otra hora': async () => { await dia(9); await elige10() },
      servicios: async () => { await luego(() => { state.step.value = 1 }) }, 'servicios, agregó otro': async () => { await luego(() => { state.step.value = 1 }); await elegir('corte', 'tinte') },
      'agregó otro y ya eligió día': async () => { await elegir('corte', 'tinte'); await dia(9) }, 'cambió de servicio': async () => { await elegir('tinte'); await dia(9) },
      'cambió de servicio y ya eligió hora': async () => { await elegir('tinte'); await dia(9); await elige10() },
    }
    const ESPERADA: Record<string, number> = { 'servicios, agregó otro': 45, 'agregó otro y ya eligió día': 45, 'cambió de servicio': 15, 'cambió de servicio y ya eligió hora': 15 }
    it.each(Object.keys(DONDE).flatMap(d => (['llega', 'falla'] as const).map(c => [d, c] as const)))('va en «%s» y el catálogo %s: una sola duración', async (donde, catalogo) => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(dos(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2(); await atras(); await DONDE[donde as keyof typeof DONDE]()
      const paso = state.step.value, hora = state.selectedSlot.value?.startsAt, lleva = state.selectedProducts.value.map(p => p.id)
      const catalogos = pendientes(vi.mocked(api.getVenueInfo))
      await luego(() => tardio[0].no(cambio(30)))
      for (let i = 0; i < catalogos.length && i < 5; i++) await luego(() => (catalogo === 'llega' ? catalogos[i].ok(dos(30)) : catalogos[i].no(sinRed())))
      const debe = ESPERADA[donde] ?? 30
      expect(state.totalDuration.value).toBe(debe)
      expect(state.selectedProducts.value.map(p => p.id)).toEqual(lleva)
      expect(catalogos.length).toBeLessThanOrEqual(1)
      if (donde.includes('hora')) { expect(state.step.value).toBe(paso); expect(state.selectedSlot.value?.startsAt).toBe(hora) }
      if (donde.startsWith('servicios')) expect(state.step.value).toBe(paso)
      await luego(() => { state.selectedSlot.value = null; state.step.value = 3 }); if (screen.queryByRole('alert')) { vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(30)); await reintenta() }
      await dia(9); await dia(8)
      expect(duraciones().slice(-1)).toEqual([debe])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      expect(pagina()).toContain(`${debe} min`)
    })
    it('los complementos se suman una sola vez a la duración avisada', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(conGel).mockRejectedValue(sinRed())
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2()
      await luego(() => { state.selectedModifiers.value = [{ productId: 'corte', modifierId: 'gel', quantity: 1 }] as any })
      await luego(() => tardio[0].no(cambio(30))); await dia(9)
      expect(duraciones().slice(-1)).toEqual([50])
      expect(state.totalDuration.value).toBe(50)
    })
    it('regresó a servicios y el catálogo no llegó: al volver al calendario no dice «no hay» sin preguntar', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(dos(60))
      tardio = pendientes(vi.mocked(api.createHold)); await alFormularioCon2()
      const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(cambio(30))); await luego(() => { state.step.value = 1 })
      await luego(() => catalogos[0].no(sinRed())); await luego(() => { state.step.value = 3 })
      expect(duraciones().slice(-1)).toEqual([30])
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('dos toques en «Intentar de Nuevo»: un solo catálogo', async () => {
      vi.mocked(api.cancelHold).mockReset().mockRejectedValueOnce(sinRed()).mockResolvedValue(undefined)
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormulario(); const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await reserva()
      const otra = screen.getByRole('button', { name: 'Intentar de Nuevo' })
      await act(async () => { fireEvent.click(otra); fireEvent.click(otra) }); await flush()
      expect(catalogos).toHaveLength(1)
    })
    it('ya salieron las horas con la duración nueva y el catálogo falla: no se las borra', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormularioSinApartado(); const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await atras()
      await luego(() => tardio[0].no(CAMBIO)); await dia(9)
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      await luego(() => catalogos[0].no(sinRed()))
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(state.selectedProduct.value!.duration).toBe(90) // el resumen dice lo mismo que se va a reservar
    })
    it('el catálogo pedido antes del aviso llega cuando ya apartó otra hora: no se la suelta', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base)
      await alFormulario(); const catalogos = pendientes(vi.mocked(api.getVenueInfo)); await volver()
      vi.mocked(api.createHold).mockResolvedValue({ holdId: 'c' + '1'.repeat(24), expiresAt: '2026-10-06T19:10:00Z', ttlSeconds: 600 } as any)
      vi.mocked(api.createReservation).mockRejectedValue(cambio(30)); await reserva()
      await luego(() => catalogos[1].ok(con(30))); await elige10()
      expect(state.slotHoldToken.value).toBeTruthy()
      const soltados = vi.mocked(api.cancelHold).mock.calls.length
      await luego(() => catalogos[0].ok({ ...base, products: [{ ...base.products[0], name: 'Corte viejo' }] }))
      expect(api.cancelHold).toHaveBeenCalledTimes(soltados)
      expect(state.slotHoldToken.value).toBeTruthy()
    })
    it('se fue a «Clases» con el apartado en camino y llega el aviso: su clase se queda', async () => {
      vi.mocked(api.getClassSessionsRange).mockImplementation(() => new Promise(() => {}))
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(base)
      await alFormularioSinApartado()
      const yoga = { ...base.products[0], id: 'yoga', name: 'Yoga', price: 120, type: 'CLASS' }
      await luego(() => { state.flowType.value = 'classes'; state.selectedProduct.value = yoga; state.selectedProducts.value = [yoga]; state.selectedSlot.value = { ...LAS_10, classSessionId: 's1' } as any })
      await luego(() => tardio[0].no(CAMBIO))
      expect(state.selectedSlot.value).toBeTruthy()
      expect(api.getVenueInfo).toHaveBeenCalledTimes(1)
    })
    it('quitaron su servicio: al reintentar no busca horas de algo que ya no existe', async () => {
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockRejectedValueOnce(sinRed())
        .mockResolvedValue({ ...base, products: [{ ...base.products[0], id: 'tinte', name: 'Tinte', duration: 45 }] })
      await alFormulario(); await reserva(); await reintenta()
      const pedidas = vi.mocked(api.getAvailability).mock.calls.map(c => `${c[1].productId} ${c[1].duration}`)
      expect(pedidas[0]).toBe('corte 60')
      expect(new Set(pedidas.slice(1))).toEqual(new Set(['tinte 45'])) // queda un solo servicio: la página pasa a ése
    })
    const elApartadoLoDescubre = async (aviso: Error = CAMBIO) => {
      let llega!: (v: any) => void, falla!: (e: Error) => void
      vi.mocked(api.getVenueInfo).mockReset().mockResolvedValueOnce(base).mockImplementationOnce(() => new Promise((ok, no) => { llega = ok; falla = no }))
      vi.mocked(api.createHold).mockRejectedValue(aviso)
      await alFormulario()
      return { llega: (v: any) => act(async () => llega(v)).then(flush), falla: () => act(async () => falla(sinRed())).then(flush) }
    }
    it('el apartado lo descubre y el catálogo tarda: no manda la reserva vieja y al llegar salen las horas buenas', async () => {
      const catalogo = await elApartadoLoDescubre(); await reserva()
      await act(async () => { await vi.advanceTimersByTimeAsync(6_000) }); await flush()
      expect(api.createReservation).not.toHaveBeenCalled()
      await catalogo.llega(nuevo)
      expect(new Set(duraciones().slice(1))).toEqual(new Set([90]))
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
    })
    it('regresó mientras esperaba y el catálogo no llegó: una lista pedida antes no tapa el aviso con «no hay»', async () => {
      const catalogo = await elApartadoLoDescubre()
      let vieja!: (v: any) => void
      vi.mocked(api.getAvailability).mockImplementation(() => new Promise(ok => { vieja = ok }))
      fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
      await catalogo.falla()
      await act(async () => vieja(lista())); await flush()
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
    })
    it('el refresco que sale al soltar el apartado, ya con el aviso puesto, no lo borra', async () => {
      const catalogo = await elApartadoLoDescubre(cambio()) // sin minutos: con ellos, las horas que ya salieron son buenas (hz:341cde6e:D1)
      let suelto!: () => void
      vi.mocked(api.cancelHold).mockImplementation(() => new Promise(ok => { suelto = () => ok(undefined as any) }))
      vi.mocked(api.createHold).mockRejectedValue(CAMBIO)
      fireEvent.click(screen.getAllByRole('button', { name: /Atrás/ })[0]); await flush()
      await catalogo.falla()
      const antes = vi.mocked(api.getAvailability).mock.calls.length
      vi.mocked(api.getAvailability).mockResolvedValue(lista())
      await act(async () => { suelto?.() }); await flush()
      expect(api.getAvailability).toHaveBeenCalledTimes(antes)
      expect(screen.getByRole('alert').textContent).toContain(NO_LLEGO)
      expect(pagina()).not.toMatch(NO_HAY)
    })
    it.each(['falla', 'llega'] as const)('ya eligió otro servicio cuando el catálogo del anterior %s: no se le tocan sus horas', async como => {
      const catalogo = await elApartadoLoDescubre()
      const tinte = { ...base.products[0], id: 'tinte', name: 'Tinte', duration: 30 }
      await act(async () => { state.selectedProduct.value = tinte; state.selectedProducts.value = [tinte]; state.step.value = 2 }); await flush()
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      await (como === 'falla' ? catalogo.falla() : catalogo.llega(base))
      expect(screen.getByRole('button', { name: /10:00/ })).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(state.selectedProduct.value!.id).toBe('tinte')
    })
    it('ya se fue a «Clases» cuando llega el catálogo de la cita: no le cambia lo que eligió', async () => {
      const catalogo = await elApartadoLoDescubre()
      const yoga = { ...base.products[0], id: 'yoga', name: 'Yoga', price: 120, type: 'CLASS' }
      await act(async () => { state.flowType.value = 'classes'; state.selectedProduct.value = yoga; state.selectedProducts.value = [yoga] }); await flush()
      await catalogo.llega(base)
      expect(state.selectedProduct.value!.id).toBe('yoga')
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
