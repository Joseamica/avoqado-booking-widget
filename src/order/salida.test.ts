import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { API_BASE, ApiError } from './api'
import { getSalida, ligaDeSalida } from './salida'
import { abrirPagina, guardarSesion, leerSesion, paginaDe } from '../lib/sesionDeCliente'
import { loadSession } from './session'

const fetchMock = vi.fn()
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals() })

describe('la salida de una reserva (hz:a5bfc2b4:D1)', () => {
  it('pregunta por el código de la reserva con la sesión de la clienta y devuelve lo que dice el SERVIDOR', async () => {
    const data = { permitido: true, clase: 'Lagree', salida: '2026-10-08T15:00:00.000Z', cierre: '2026-10-08T15:30:00.000Z', libres: 4 }
    fetchMock.mockResolvedValue(json(200, { success: true, data }))
    expect(await getSalida('studio-a', 'OK 1/2', 'tok-ana')).toEqual(data)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`${API_BASE}/venues/studio-a/ordering/salida/OK%201%2F2`)
    expect(init.method).toBe('GET')
    expect(init.headers).toEqual({ Authorization: 'Bearer tok-ana' })
  })

  it('un 401 se dice como error, pero no le cierra la sesión a nadie: sólo era para ofrecer', async () => {
    guardarSesion('studio-a', {
      token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [], guardadaEn: Date.now(),
    })
    abrirPagina('studio-a', 'pedidos', () => loadSession('studio-a'))
    fetchMock.mockResolvedValue(json(401, { success: false, code: 'CUSTOMER_AUTH_REQUIRED', error: 'Entra a tu cuenta' }))
    await expect(getSalida('studio-a', 'OK-1', 'tok-ana')).rejects.toBeInstanceOf(ApiError)
    expect(leerSesion('studio-a')?.token).toBe('tok-ana')
    expect(paginaDe('studio-a', 'pedidos')?.token).toBe('tok-ana')
  })

  it('la liga abre la tienda del negocio con el código de la reserva', () => {
    expect(ligaDeSalida('studio-a', 'OK-1')).toBe('https://pedidos.avoqado.io/studio-a?salida=OK-1')
    expect(ligaDeSalida('studio a', 'OK 1&x')).toBe('https://pedidos.avoqado.io/studio%20a?salida=OK%201%26x')
  })
})
