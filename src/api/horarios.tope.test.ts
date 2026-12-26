import { afterEach, expect, it, vi } from 'vitest'
import { getAvailability, getClassSessionsRange, getRescheduleAvailability, getVenueInfo } from './booking'

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

// hz:dfe25992:D32: con el servidor colgado, «Cargando horarios…» giraba para siempre. Son lecturas: cortarlas y repetirlas no duplica nada.
it.each([
  ['reservar de cero', () => getAvailability('m', { date: '2026-10-08' })],
  ['cambiar horario', () => getRescheduleAvailability('m', 'sec', { date: '2026-10-08' })],
  ['los datos del negocio', () => getVenueInfo('m')],
  ['horario de clases', () => getClassSessionsRange('m', { dateFrom: '2026-10-08' })],
])('%s: sin respuesta en 20 s se corta', async (_, pide) => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_ok, falla) => {
    init.signal?.addEventListener('abort', () => falla(new DOMException('x', 'AbortError')))
  })))
  const fin = vi.fn()
  pide().catch(fin)
  await vi.advanceTimersByTimeAsync(19_000)
  expect(fin).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1_500)
  expect(fin).toHaveBeenCalledTimes(1)
})
