import { h } from 'preact'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import { borrarSesion, guardarSesion, leerSesion, paginaDe } from '../lib/sesionDeCliente'
import * as state from '../state/booking'
import { PedirParaLaSalida } from './PedirParaLaSalida'

const ANA = { token: 'tok-ana', customer: { id: 'c1', firstName: 'Ana', lastName: null, email: null, phone: null }, contactos: [] }
const BEA = { token: 'tok-bea', customer: { id: 'c2', firstName: 'Bea', lastName: null, email: null, phone: null }, contactos: [] }
/** Su clase termina a las 9:00 en CDMX; en español esta página escribe «09:00» (`horaDeLaClase`), como en el boleto. */
const LIBRE = { permitido: true, clase: 'Lagree', salida: '2026-10-08T15:00:00.000Z', cierre: '2026-10-08T15:30:00.000Z', libres: 4 }
const fetchMock = vi.fn()
const si = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
const no = (status: number, code?: string) => new Response(JSON.stringify({ success: false, code, error: 'x' }), { status })

const entra = (s = ANA) => {
  guardarSesion('studio-a', { ...s, guardadaEn: Date.now() })
  state.entroAqui('studio-a', leerSesion('studio-a')!)
}
const pinta = (extra: Partial<Parameters<typeof PedirParaLaSalida>[0]> = {}, locale: 'es' | 'en' = 'es') =>
  render(<PedirParaLaSalida slug="studio-a" codigo="OK-1" token="tok-ana" timeZone="America/Mexico_City" t={createT(locale)} {...extra} />)
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise(r => setTimeout(r, 0)) })
const vuelveALaPestana = async () => { act(() => { document.dispatchEvent(new Event('visibilitychange')) }); await flush() }

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  entra()
})
afterEach(() => { cleanup(); borrarSesion('studio-a'); vi.unstubAllGlobals() })

describe('PedirParaLaSalida (hz:a5bfc2b4:D1)', () => {
  it('se puede pedir: «¿Algo para cuando salgas?», la hora de su salida y la liga a la tienda con su reserva', async () => {
    fetchMock.mockResolvedValue(si(LIBRE))
    pinta(); await flush()
    expect(screen.getByText('¿Algo para cuando salgas?')).toBeTruthy()
    expect(screen.getByText('Lo tienes listo a tu salida, 09:00.')).toBeTruthy()
    const pedir = screen.getByRole('link', { name: 'Pedir' })
    expect(pedir.getAttribute('href')).toBe('https://pedidos.avoqado.io/studio-a?salida=OK-1')
    // La confirmación no se vuelve a abrir: la tienda va en otra pestaña.
    expect(pedir.getAttribute('target')).toBe('_blank')
    // Trae los estilos del botón consigo: «Mi cuenta» no tiene los de la confirmación.
    const css = [...document.querySelectorAll('style')].map(s => s.textContent).join('\n')
    expect(css).toMatch(/\.avq-ls-btn \{[^}]*min-height: 52px/)
    expect(css).toMatch(/@media \(max-width: 640px\) \{[^@]*\.avq-ls-btn--sec \{[^}]*min-height: 54px/)
    expect(css).toMatch(/\.avq-ls-btn:focus-visible \{[^}]*outline: 2px solid/)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/venues\/studio-a\/ordering\/salida\/OK-1$/)
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer tok-ana' })
  })

  it('en inglés', async () => {
    fetchMock.mockResolvedValue(si(LIBRE))
    pinta({}, 'en'); await flush()
    expect(screen.getByText('Want something for after class?')).toBeTruthy()
    expect(screen.getByText("It'll be ready when your class ends, 9:00 AM.")).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Order' })).toBeTruthy()
  })

  it('la barra está llena: lo dice, sin liga', async () => {
    fetchMock.mockResolvedValue(si({ permitido: false, motivo: 'LLENO' }))
    pinta(); await flush()
    expect(screen.getByText('La barra ya está llena para tu salida. Puedes pedir directo ahí.')).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('ya pidió: lo dice y «Ver mi pedido» abre su seguimiento', async () => {
    fetchMock.mockResolvedValue(si({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'tt-1', folio: 'W8G2D' }))
    pinta(); await flush()
    expect(screen.getByText('Ya pediste para esta salida.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Ver mi pedido' }).getAttribute('href')).toBe('https://pedidos.avoqado.io/studio-a/pedido/tt-1')
    expect(screen.queryByText('¿Algo para cuando salgas?')).toBeNull()
  })

  it.each([
    ['NO_ES_TUYA', () => si({ permitido: false, motivo: 'NO_ES_TUYA' })],
    ['NO_SE_OFRECE', () => si({ permitido: false, motivo: 'NO_SE_OFRECE' })],
    ['TARDE', () => si({ permitido: false, motivo: 'TARDE' })],
    ['LEJOS', () => si({ permitido: false, motivo: 'LEJOS' })],
    ['BARRA_CERRADA', () => si({ permitido: false, motivo: 'BARRA_CERRADA' })],
    ['un motivo que esta página no conoce', () => si({ permitido: false, motivo: 'OTRO' })],
    ['404 de un SERVIDOR que no conoce la ruta', () => no(404)],
    ['404 de una reserva que no es suya', () => no(404, 'SALIDA_NO_ENCONTRADA')],
    ['401', () => no(401, 'CUSTOMER_AUTH_REQUIRED')],
    ['429', () => no(429)],
    ['503', () => no(503)],
    ['sin red', () => { throw new TypeError('Failed to fetch') }],
  ])('%s: no pinta nada y su sesión sigue', async (_caso, responde) => {
    fetchMock.mockImplementation(async () => responde())
    const r = pinta(); await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r.container.innerHTML).toBe('')
    expect(paginaDe('studio-a', 'reservas')?.token).toBe('tok-ana')
  })

  it('sin cuenta no pregunta; mientras carga no pinta nada', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const invitada = pinta({ token: null }); await flush()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(invitada.container.innerHTML).toBe('')
    cleanup()
    const cargando = pinta(); await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(cargando.container.innerHTML).toBe('')
  })

  it('entró otra cuenta en otra pestaña: al volver desaparece, sin mandar nada con ninguna de las dos', async () => {
    fetchMock.mockResolvedValue(si({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'tt-1', folio: 'W8G2D' }))
    const r = pinta(); await flush()
    expect(screen.getByText('Ya pediste para esta salida.')).toBeTruthy()
    guardarSesion('studio-a', { ...BEA, guardadaEn: Date.now() })
    await vuelveALaPestana()
    expect(r.container.innerHTML).toBe('')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('cambió la cuenta en esta página: lo de Ana se va al momento, y una respuesta suya que llega tarde no se pinta', async () => {
    fetchMock.mockResolvedValueOnce(si(LIBRE))
    const r = pinta(); await flush()
    expect(screen.getByRole('link', { name: 'Pedir' })).toBeTruthy()
    let tarde: (x: Response) => void = () => {}
    fetchMock.mockImplementationOnce(() => new Promise(ok => { tarde = ok })).mockResolvedValue(no(404, 'SALIDA_NO_ENCONTRADA'))
    await vuelveALaPestana() // Ana relee; no contesta todavía
    const deBea = <PedirParaLaSalida slug="studio-a" codigo="OK-1" token="tok-bea" timeZone="America/Mexico_City" t={createT('es')} />
    act(() => { entra(BEA); r.rerender(deBea) })
    expect(r.container.innerHTML).toBe('')
    await act(async () => { tarde(si(LIBRE)) }); await flush()
    expect(r.container.innerHTML).toBe('')
  })

  it('cerró sesión: desaparece', async () => {
    fetchMock.mockResolvedValue(si(LIBRE))
    const r = pinta(); await flush()
    act(() => {
      state.clearCustomerSession('studio-a')
      r.rerender(<PedirParaLaSalida slug="studio-a" codigo="OK-1" token={null} timeZone="America/Mexico_City" t={createT('es')} />)
    })
    expect(r.container.innerHTML).toBe('')
  })

  it('al volver de la tienda (ya pidió en la otra pestaña) lo dice', async () => {
    fetchMock.mockResolvedValueOnce(si(LIBRE)).mockResolvedValueOnce(si({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'tt-1', folio: 'W8G2D' }))
    pinta(); await flush()
    await vuelveALaPestana()
    expect(screen.queryByRole('link', { name: 'Pedir' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ver mi pedido' })).toBeTruthy()
  })

  it.each([
    ['sin red', () => { throw new TypeError('Failed to fetch') }, true],
    ['429', () => no(429), true],
    ['503', () => no(503), true],
    ['401', () => no(401, 'CUSTOMER_AUTH_REQUIRED'), false],
    ['404', () => no(404, 'SALIDA_NO_ENCONTRADA'), false],
  ])('al volver a la pestaña contesta %s: ¿se queda lo último bueno? %#', async (_caso, responde, seQueda) => {
    fetchMock.mockResolvedValueOnce(si(LIBRE)).mockImplementation(async () => responde())
    const r = pinta(); await flush()
    await vuelveALaPestana()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    if (seQueda) expect(screen.getByRole('link', { name: 'Pedir' })).toBeTruthy()
    else expect(r.container.innerHTML).toBe('')
  })

  it('la segunda pregunta falla sin red y después llega la primera: se pinta', async () => {
    let primera: (x: Response) => void = () => {}
    fetchMock.mockImplementationOnce(() => new Promise(ok => { primera = ok })).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    pinta(); await flush()
    await vuelveALaPestana()
    await act(async () => { primera(si(LIBRE)) }); await flush()
    expect(screen.getByRole('link', { name: 'Pedir' })).toBeTruthy()
  })

  it('la primera respuesta llega después de la segunda: manda la última que se pidió', async () => {
    let primera: (x: Response) => void = () => {}
    fetchMock.mockImplementationOnce(() => new Promise(ok => { primera = ok }))
      .mockResolvedValueOnce(si({ permitido: false, motivo: 'YA_PEDISTE', trackingToken: 'tt-1', folio: 'W8G2D' }))
    pinta(); await flush()
    await vuelveALaPestana()
    await act(async () => { primera(si(LIBRE)) }); await flush()
    expect(screen.queryByRole('link', { name: 'Pedir' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ver mi pedido' })).toBeTruthy()
  })

  it('el SERVIDOR renovó su sesión: es la misma clienta, no parpadea ni vuelve a preguntar', async () => {
    fetchMock.mockResolvedValue(si(LIBRE))
    const r = pinta(); await flush()
    act(() => {
      guardarSesion('studio-a', { ...ANA, token: 'tok-ana-2', guardadaEn: Date.now() })
      state.adoptarRenovacion('studio-a', 'tok-ana')
      r.rerender(<PedirParaLaSalida slug="studio-a" codigo="OK-1" token="tok-ana-2" timeZone="America/Mexico_City" t={createT('es')} />)
    })
    expect(screen.getByRole('link', { name: 'Pedir' })).toBeTruthy()
    await flush()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
