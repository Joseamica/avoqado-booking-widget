import { h } from 'preact'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api/booking'
import type { CompraDelKiosco } from '../types'
import { CompraConfirmada } from './CompraConfirmada'

// Kiosco D4 r4: la página del celular tras pagar un paquete con el QR. Sólo afirma lo que afirma el SERVIDOR.
vi.mock('../api/booking', () => ({ getPackPurchase: vi.fn() }))
const consulta = vi.mocked(api.getPackPurchase)

const SESION = 'cs_test_a1b2c3d4e5f6g7h8'
const PAGADA: CompraDelKiosco = {
  status: 'PAID',
  purchase: {
    ref: 'E5F6G7H8', firstName: 'Ana', packName: 'Premium 20', items: [{ name: 'Lagree', qty: 20 }],
    amountPaidCents: 590000, currency: 'MXN',
    // 03:00 UTC del 31 = 21:00 del 30 en la Ciudad de México.
    expiresAt: '2026-12-31T03:00:00Z', purchasedAt: '2026-11-30T18:00:00Z', venueName: 'Un estudio',
  },
}
const falla = (status?: number) => Object.assign(new Error('x'), status ? { status } : {})
const texto = () => document.body.textContent ?? ''
const avanza = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function abrir(sesion: string | null = SESION) {
  render(<CompraConfirmada venue="un-estudio" sesion={sesion} />)
  await avanza(0)
}
/** Nunca se afirma que el pago quedó por tiempo, ni que el correo salió. */
function sinPromesas() {
  expect(texto()).not.toMatch(/quedó|minutos|te mandamos|te enviamos/i)
}

beforeEach(() => { vi.useFakeTimers(); consulta.mockReset() })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('compra del kiosco en el celular', () => {
  it('PAID: tarjeta con paquete, clases, vigencia en CDMX, folio y total con su moneda; sin afirmar el correo', async () => {
    consulta.mockResolvedValue(PAGADA)
    await abrir()
    expect(consulta).toHaveBeenCalledWith('un-estudio', SESION)
    expect(screen.getByRole('heading').textContent).toBe('Compra confirmada')
    for (const s of ['Un estudio', 'Premium 20', '20 clases', 'Hasta el 30 de diciembre de 2026', 'E5F6G7H8', '$5,900.00']) {
      expect(texto()).toContain(s)
    }
    expect(texto()).toContain('Si diste tu correo al pagar, ahí también te llega el recibo.')
    sinPromesas()
    expect(screen.getByText('Ver mis clases').getAttribute('href')).toBe('/un-estudio#cuenta')
    expect(screen.getByText('Reservar una clase').getAttribute('href')).toBe('/un-estudio')
    await avanza(10_000)
    expect(consulta).toHaveBeenCalledTimes(1) // confirmada: ya no pregunta
  })

  it('un paquete Ilimitado dice «Ilimitado», nunca su número por dentro', async () => {
    consulta.mockResolvedValue({ ...PAGADA, purchase: { ...PAGADA.purchase!, items: [{ name: 'Lagree', qty: 99999, unlimited: true }] } })
    await abrir()
    expect(texto()).toContain('Ilimitado')
    expect(texto()).not.toContain('99999')
  })

  it('mientras no hay respuesta final pregunta cada 2 s y a los 60 s deja de preguntar', async () => {
    consulta.mockResolvedValue({ status: 'OPEN' })
    await abrir()
    expect(screen.getByRole('status').textContent).toContain('Confirmando tu pago…')
    await avanza(58_000)
    expect(texto()).toContain('Confirmando tu pago…')
    expect(consulta).toHaveBeenCalledTimes(30) // 0, 2, 4 … 58 s
    await avanza(2_000)
    expect(texto()).toContain('Todavía no vemos tu pago')
    expect(texto()).toContain('Si ya pagaste, vuelve a revisar en un momento; si no, vuelve a intentarlo en el kiosco.')
    await avanza(60_000)
    expect(consulta).toHaveBeenCalledTimes(30)
  })

  it('DESCONOCIDO, sin red o 429 durante 60 s ⇒ «No pudimos confirmar todavía», nunca «tu pago quedó»', async () => {
    consulta.mockResolvedValueOnce({ status: 'DESCONOCIDO' }).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValue(falla(429))
    await abrir()
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('No pudimos confirmar todavía')
    expect(texto()).not.toContain('Compra confirmada')
    sinPromesas()
  })

  it('un 429 no es final: si después llega PAID, se confirma', async () => {
    consulta.mockRejectedValueOnce(falla(429)).mockResolvedValue(PAGADA)
    await abrir()
    expect(texto()).toContain('Confirmando tu pago…')
    await avanza(2_000)
    expect(texto()).toContain('Compra confirmada')
  })

  it('«Volver a revisar» pregunta otra vuelta completa', async () => {
    consulta.mockResolvedValue({ status: 'DESCONOCIDO' })
    await abrir()
    await avanza(60_000)
    const antes = consulta.mock.calls.length
    consulta.mockResolvedValue(PAGADA)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Volver a revisar' })) })
    await avanza(0)
    expect(consulta.mock.calls.length).toBe(antes + 1)
    expect(texto()).toContain('Compra confirmada')
  })

  it('PAID_EN_REVISION: «Recibimos tu pago; sigue en revisión» con su referencia; no promete minutos ni invita a pagar otra vez', async () => {
    consulta.mockResolvedValue({ status: 'PAID_EN_REVISION' })
    await abrir()
    expect(screen.getByRole('status').textContent).toBe('Recibimos tu pago; sigue en revisión.Referencia e5f6g7h8')
    expect(texto()).not.toMatch(/intent|vuelve a pagar|kiosco/i)
    sinPromesas()
    await avanza(10_000)
    expect(consulta).toHaveBeenCalledTimes(1)
  })

  it('EXPIRED ya no se puede pagar: deja de preguntar y dice que no vemos el pago', async () => {
    consulta.mockResolvedValue({ status: 'EXPIRED' })
    await abrir()
    expect(texto()).toContain('Todavía no vemos tu pago')
    await avanza(10_000)
    expect(consulta).toHaveBeenCalledTimes(1)
  })

  it('404 ⇒ «Este enlace ya no está disponible» y no insiste', async () => {
    consulta.mockRejectedValue(falla(404))
    await abrir()
    expect(screen.getByRole('status').textContent).toBe('Este enlace ya no está disponible')
    await avanza(10_000)
    expect(consulta).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('sin la llave (otro celular, almacenamiento borrado) no pregunta nada', async () => {
    await abrir(null)
    expect(texto()).toContain('Este enlace ya no está disponible')
    expect(consulta).not.toHaveBeenCalled()
  })
})
