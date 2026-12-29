import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/booking'
import { venueInfo, isLoading, paquetePagadoEn } from '../state/booking'
import { PortalApp } from './PortalApp'

vi.mock('../api/booking', async importOriginal => ({ ...(await importOriginal<typeof import('../api/booking')>()), getVenueInfo: vi.fn() }))
// El portal adentro no es lo que se mide: basta saber que se pintó.
vi.mock('./CustomerPortal', () => ({ CustomerPortal: () => <p>portal listo</p> }))

const flushAll = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve() })
const MUCHA_GENTE = 'Hay mucha gente entrando en este momento. Espera unos segundos y vuelve a intentar.'

beforeEach(() => {
  venueInfo.value = null
  isLoading.value = false
  paquetePagadoEn.value = null
})
afterEach(() => cleanup())

// D10 (16-nov, Codex r13 #2 de asistencia verificada): si leer el negocio fallaba, el portal se quedaba girando para siempre (el
// error se tragaba). Con el tope de lecturas por red (WiFi del estudio), eso le pasaba a la alumna 21 del minuto.
describe('PortalApp: el negocio no se pudo leer', () => {
  it('429 ⇒ «Hay mucha gente entrando…» con Reintentar (no gira para siempre); al reintentar, abre', async () => {
    vi.mocked(api.getVenueInfo)
      .mockRejectedValueOnce(Object.assign(new Error('Too many requests'), { status: 429, data: {} }))
      .mockResolvedValueOnce({ slug: 'negocio-a', name: 'Negocio A', timezone: 'America/Mexico_City' } as any)
    render(<PortalApp venue="negocio-a" locale="es" theme="light" hostElement={document.body} />)
    await flushAll()
    expect(screen.getByText(MUCHA_GENTE)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' }))
    await flushAll()
    expect(api.getVenueInfo).toHaveBeenCalledTimes(2)
    expect(screen.getByText('portal listo')).toBeTruthy()
  })

  it('sin red ⇒ «Sin conexión…»; otro error ⇒ el genérico. Los dos con Reintentar', async () => {
    vi.mocked(api.getVenueInfo).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    render(<PortalApp venue="negocio-a" locale="es" theme="light" hostElement={document.body} />)
    await flushAll()
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    cleanup()
    vi.mocked(api.getVenueInfo).mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500, data: {} }))
    render(<PortalApp venue="negocio-a" locale="es" theme="light" hostElement={document.body} />)
    await flushAll()
    expect(screen.getByText('Algo salió mal. Por favor intenta de nuevo.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Intentar de Nuevo' })).toBeTruthy()
  })
})

// hz:8c06746c:D2: comprar en «Mi cuenta» volvía sin decir nada.
describe('PortalApp: vuelve de pagar un paquete', () => {
  const RECIBIDO = /Recibimos tu pago/
  const mindform = { slug: 'mindform', name: 'Mindform', timezone: 'America/Mexico_City' } as any
  const vuelve = async (compro: string | null, venue = 'mindform', guardada = true) => {
    if (compro && guardada) sessionStorage.setItem('avq:compraDe', JSON.stringify({ venue: compro, cliente: 'c1' }))
    window.history.replaceState({ delSitio: 1 }, '', `/cuenta?campaign=fall&avq_credits=success${compro ? `&avq_de=${compro}` : ''}#abajo`)
    const r = render(<PortalApp venue={venue} locale="es" theme="light" hostElement={document.body} />); await flushAll(); return r
  }
  beforeEach(() => { sessionStorage.clear(); vi.mocked(api.getVenueInfo).mockReset().mockResolvedValue(mindform) })
  afterEach(() => { window.history.replaceState({}, '', '/') })

  it('el aviso se queda hasta cerrarlo; la dirección queda limpia y lo que guardó el sitio, intacto', async () => {
    await vuelve('mindform')
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
    expect(window.location.search + window.location.hash).toBe('?campaign=fall#abajo')
    expect(window.history.state).toEqual({ delSitio: 1 })
    expect(sessionStorage.getItem('avq:compraDe')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar aviso' }))
    expect(screen.queryByText(RECIBIDO)).toBeNull()
  })

  it('si el negocio no carga, el aviso está junto al error y sigue al reintentar (codex r1 #1)', async () => {
    vi.mocked(api.getVenueInfo).mockReset().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(mindform)
    await vuelve('mindform')
    expect(screen.getByText('Sin conexión. Revisa tu internet y vuelve a intentar.')).toBeTruthy()
    expect(screen.getByText(RECIBIDO)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Intentar de Nuevo' })); await flushAll()
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
  })

  it('el navegador no dejó guardar la compra: sale igual, el negocio viene en la dirección (codex r3 #2)', async () => {
    await vuelve('mindform', 'mindform', false)
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
    expect(window.location.search).toBe('?campaign=fall')
  })

  it('la página general trae la ñ sin decodificar y la dirección de regreso, decodificada: es el mismo negocio, y sigue siéndolo si el sitio lo corrige (codex r4 #1, r5 #1)', async () => {
    const { rerender } = await vuelve('estudio-caña', 'estudio-ca%C3%B1a')
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
    rerender(<PortalApp venue="estudio-caña" locale="es" theme="light" hostElement={document.body} />); await flushAll()
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
    expect(paquetePagadoEn.value?.cliente).toBe('c1')
  })

  it('una dirección sin negocio: «Mi cuenta» no la da por suya (codex r1 #2)', async () => {
    await vuelve(null)
    expect(screen.queryByText(RECIBIDO)).toBeNull()
  })

  it('compró en otro negocio de la misma página: ésta lo lee y lo dice la del otro, cuando llegue (codex r1 #4, r2 #4)', async () => {
    await vuelve('otro')
    expect(screen.queryByText(RECIBIDO)).toBeNull()
    expect(paquetePagadoEn.value).toEqual({ venue: 'otro', cliente: 'c1' })
    expect(window.location.search).toBe('?campaign=fall')
  })

  it('el sitio le pone el negocio después de montarla: sale cuando ya sabe cuál es', async () => {
    const { rerender } = await vuelve('mindform', '')
    expect(screen.queryByText(RECIBIDO)).toBeNull()
    rerender(<PortalApp venue="mindform" locale="es" theme="light" hostElement={document.body} />); await flushAll()
    expect(screen.getAllByText(RECIBIDO)).toHaveLength(1)
  })
})
