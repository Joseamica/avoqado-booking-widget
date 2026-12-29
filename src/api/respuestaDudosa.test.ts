import { afterEach, describe, expect, it, vi } from 'vitest'
import { rescheduleAppointment } from './booking'
import { esRespuestaDudosa } from './respuestaDudosa'

describe('esRespuestaDudosa', () => {
  it('🔴 sin respuesta, plazo vencido, un 5xx o un 429 son dudosas; un 4xx es la respuesta del SERVIDOR', () => {
    expect(esRespuestaDudosa(new TypeError('Failed to fetch'))).toBe(true)
    expect(esRespuestaDudosa(new DOMException('The operation was aborted.', 'AbortError'))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 503 }))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 429 }))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 409 }))).toBe(false)
  })
})

describe('confirmar el cambio de una cita', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  // hz:dfe25992:D31 (Codex r2 #1 y #2): el tope de 15 s de la clase sirve porque allá el SERVIDOR deja de guardar a los 10 s; en citas no.
  it('no lleva tope: espera lo que tarde el SERVIDOR y se sabe que sí quedó', async () => {
    vi.useFakeTimers()
    const quedo = { confirmationCode: 'OWN-A', status: 'CONFIRMED', startsAt: '2026-10-09T22:00:00Z', endsAt: '2026-10-09T23:00:00Z' }
    const pedir = vi.fn((_url: string, _init: RequestInit) => new Promise(res => {
      setTimeout(() => res({ ok: true, status: 200, headers: new Headers(), json: async () => quedo }), 20_000)
    }))
    vi.stubGlobal('fetch', pedir)
    const fin = vi.fn()
    rescheduleAppointment('m', 'liga', { startsAt: quedo.startsAt, holdId: 'h1' }).then(fin, fin)
    await vi.advanceTimersByTimeAsync(20_500)
    expect(pedir.mock.calls[0][1].signal).toBeUndefined()
    expect(fin.mock.calls).toEqual([[quedo]])
  })
})
