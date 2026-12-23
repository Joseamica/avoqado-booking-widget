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
    ref: 'E5F6G7H8', firstName: 'Ana', packName: 'Premium 20', items: [{ name: 'Lagree', qty: 20 }], totalClasses: 20, productTypes: ['CLASS'],
    amountPaidCents: 590000, currency: 'MXN',
    // 03:00 UTC del 31 = 21:00 del 30 en la Ciudad de México.
    expiresAt: '2026-12-31T03:00:00Z', purchasedAt: '2026-11-30T18:00:00Z', venueName: 'Un estudio',
  },
}
const conCompra = (extra: Partial<NonNullable<CompraDelKiosco['purchase']>>): CompraDelKiosco =>
  ({ ...PAGADA, purchase: { ...PAGADA.purchase!, ...extra } })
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
/** Codex r2 #20: la página nunca invita a pagar otra vez ni a volver al kiosco. */
function sinInvitarAPagar() {
  expect(texto()).not.toMatch(/kiosco|intent|paga(r)? (otra|de nuevo)|vuelve a pagar/i)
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

  it.each([
    ['citas', ['APPOINTMENTS_SERVICE'], 'cita'],
    ['clases y citas', ['CLASS', 'APPOINTMENTS_SERVICE'], 'clase o cita'],
  ])('hz:05efe1a4:D2 · un paquete de %s cuenta créditos y no dice sólo «clase»', async (_caso, productTypes, palabra) => {
    consulta.mockResolvedValue(conCompra({ productTypes, expiresAt: null, daysFromFirstClass: 30 }))
    await abrir()
    expect(texto()).toContain('Créditos20 créditos')
    expect(texto()).toContain(`VigenciaEmpieza en tu primera ${palabra} · 30 días`)
    expect(screen.getByText('Ver mis créditos').getAttribute('href')).toBe('/un-estudio#cuenta')
    expect(screen.getByText(`Reservar una ${palabra}`).getAttribute('href')).toBe('/un-estudio')
    cleanup()
    consulta.mockResolvedValue(conCompra({ productTypes, unlimited: true, totalClasses: null }))
    await abrir()
    expect(texto()).toContain('CréditosIlimitado')
  })

  it('un paquete Ilimitado dice «Ilimitado», nunca su número por dentro', async () => {
    consulta.mockResolvedValue(conCompra({ items: [{ name: 'Lagree', qty: 99999 }], totalClasses: 99999, unlimited: true }))
    await abrir()
    expect(texto()).toContain('Ilimitado')
    expect(texto()).not.toContain('99999')
  })

  it.each([
    [['CLASS', 'APPOINTMENTS_SERVICE'], 8, false, 'Créditos8 créditos'],
    [['CLASS', 'APPOINTMENTS_SERVICE'], 1, false, 'Créditos1 crédito'],
    [['CLASS'], 8, false, 'Clases8 clases'],
    [['CLASS'], 1, false, 'Clases1 clase'],
    [['CLASS'], 99999, true, 'ClasesIlimitado'],
    [['CLASS', 'APPOINTMENTS_SERVICE'], 99999, true, 'CréditosIlimitado'],
  ])('hz:cf6cbc51:D5 y hz:05efe1a4:D2: un total para varias, con %j, %i, ¿ilimitado? %s: «%s»', async (productTypes, qty, unlimited, renglon) => {
    consulta.mockResolvedValue(conCompra({ items: [{ name: 'Hatha y Masaje', qty, unlimited }], totalClasses: qty, productTypes }))
    await abrir()
    expect(screen.getByText(/^(Clases|Créditos)$/).parentElement!.textContent).toBe(renglon)
  })

  it('#15: el total de clases es el del SERVIDOR, no la suma de los renglones que llegaron', async () => {
    const cincuenta = Array.from({ length: 50 }, (_, i) => ({ name: `Clase ${i}`, qty: 1 }))
    consulta.mockResolvedValue(conCompra({ items: cincuenta, totalClasses: 51 }))
    await abrir()
    expect(texto()).toContain('51 clases')
    cleanup()
    consulta.mockResolvedValue(conCompra({ items: cincuenta, totalClasses: undefined }))
    await abrir()
    expect(texto()).toContain('Premium 20')
    expect(texto()).not.toMatch(/Clases|50 clases/) // sin el total del SERVIDOR, no se adivina
  })

  it('#14: la vigencia sale en la zona de la sucursal; sin ella, en la Ciudad de México', async () => {
    // 06:30 UTC del 2 de diciembre = 22:30 del 1 en Tijuana y 00:30 del 2 en la Ciudad de México.
    consulta.mockResolvedValue(conCompra({ expiresAt: '2026-12-02T06:30:00Z', timeZone: 'America/Tijuana' }))
    await abrir()
    expect(texto()).toContain('Hasta el 1 de diciembre de 2026')
    cleanup()
    consulta.mockResolvedValue(conCompra({ expiresAt: '2026-12-02T06:30:00Z', timeZone: null }))
    await abrir()
    expect(texto()).toContain('Hasta el 2 de diciembre de 2026')
    cleanup()
    consulta.mockResolvedValue(conCompra({ expiresAt: '2026-12-02T06:30:00Z', timeZone: 'No/Existe' }))
    await abrir()
    expect(texto()).toContain('Hasta el 2 de diciembre de 2026') // una zona que no se reconoce no tumba la página
  })

  it('mientras no hay respuesta final pregunta cada 2 s y a los 60 s deja de preguntar', async () => {
    consulta.mockResolvedValue({ status: 'OPEN' })
    await abrir()
    expect(screen.getByRole('status').textContent).toContain('Confirmando tu pago…')
    await avanza(58_000)
    expect(texto()).toContain('Confirmando tu pago…')
    expect(consulta).toHaveBeenCalledTimes(30) // 0, 2, 4 … 58 s
    await avanza(2_000)
    expect(screen.getByRole('status').textContent).toBe('Todavía no vemos tu pagoSi ya pagaste, vuelve a revisar en un momento.')
    expect(screen.getByRole('button', { name: 'Volver a revisar' })).toBeTruthy()
    sinInvitarAPagar()
    await avanza(60_000)
    expect(consulta).toHaveBeenCalledTimes(30)
  })

  it('#20: OPEN y luego una consulta colgada al vencer ⇒ «No pudimos confirmar todavía», nunca el OPEN viejo', async () => {
    consulta.mockResolvedValueOnce({ status: 'OPEN' }).mockReturnValue(new Promise<CompraDelKiosco>(() => {}))
    await abrir()
    await avanza(60_000)
    expect(consulta).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('status').textContent).toContain('No pudimos confirmar todavía')
    expect(texto()).not.toContain('Todavía no vemos tu pago')
    expect(screen.getByRole('button', { name: 'Volver a revisar' })).toBeTruthy()
    sinInvitarAPagar()
  })

  it('#20: OPEN y después sólo consultas fallidas ⇒ «No pudimos confirmar todavía»; un OPEN después de la falla sí cuenta', async () => {
    consulta.mockResolvedValueOnce({ status: 'OPEN' }).mockRejectedValue(new TypeError('Failed to fetch'))
    await abrir()
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('No pudimos confirmar todavía')
    cleanup()
    consulta.mockReset()
    consulta.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ status: 'OPEN' })
    await abrir()
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('Todavía no vemos tu pago')
    sinInvitarAPagar()
  })

  it('#11: DESCONOCIDO, sin red o 429 durante 60 s ⇒ «No pudimos confirmar todavía» y «Volver a revisar», nunca «tu pago quedó»', async () => {
    consulta.mockResolvedValueOnce({ status: 'DESCONOCIDO' }).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValue(falla(429))
    await abrir()
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('No pudimos confirmar todavía')
    expect(screen.getByRole('button', { name: 'Volver a revisar' })).toBeTruthy()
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

  it('#9/#13: PAID_EN_REVISION dice «Recibimos tu pago» con la referencia del SERVIDOR y sigue preguntando hasta PAID', async () => {
    consulta.mockResolvedValueOnce({ status: 'PAID_EN_REVISION', ref: 'ZZZZ1234' }).mockResolvedValueOnce({ status: 'OPEN' }).mockResolvedValue(PAGADA)
    await abrir()
    expect(screen.getByRole('status').textContent).toBe('Recibimos tu pagoTus clases se están registrando. Referencia ZZZZ1234')
    expect(screen.queryByRole('button')).toBeNull() // todavía pregunta
    expect(texto()).not.toMatch(/intent|vuelve a pagar|kiosco/i)
    sinPromesas()
    await avanza(2_000) // OPEN después del pago: no lo baja
    expect(texto()).toContain('Recibimos tu pago')
    expect(texto()).not.toContain('Todavía no vemos tu pago')
    await avanza(2_000)
    expect(texto()).toContain('Compra confirmada')
  })

  it('#9: tras PAID_EN_REVISION, ni OPEN, ni DESCONOCIDO, ni el fin de los 60 s, ni otra vuelta dicen «Todavía no vemos tu pago»', async () => {
    consulta.mockResolvedValueOnce({ status: 'PAID_EN_REVISION', ref: 'ZZZZ1234' }).mockResolvedValueOnce({ status: 'DESCONOCIDO' })
      .mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ status: 'OPEN' })
    await abrir()
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('Recibimos tu pago')
    expect(consulta.mock.calls.length).toBe(30) // siguió preguntando los 60 s
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Volver a revisar' })) })
    await avanza(0)
    expect(screen.getByRole('status').textContent).toContain('Referencia ZZZZ1234')
    await avanza(60_000)
    expect(screen.getByRole('status').textContent).toContain('Recibimos tu pago')
    expect(texto()).not.toMatch(/Todavía no vemos tu pago|No pudimos confirmar/)
  })

  it('#13: sin `ref` del SERVIDOR, la referencia son los últimos 8 de la sesión en mayúsculas', async () => {
    consulta.mockResolvedValue({ status: 'PAID_EN_REVISION' })
    await abrir()
    expect(screen.getByRole('status').textContent).toContain('Referencia E5F6G7H8')
  })

  it('EXPIRED ya no se puede pagar: deja de preguntar y dice que no vemos el pago', async () => {
    consulta.mockResolvedValue({ status: 'EXPIRED' })
    await abrir()
    expect(texto()).toContain('Todavía no vemos tu pago')
    sinInvitarAPagar()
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

describe('hz:79185340:D6 · vigencia desde la primera clase en la compra del celular', () => {
  it('sin estrenar: «Vigencia · Empieza en tu primera clase · 30 días» (y 1 día), nunca «Hasta el …»', async () => {
    consulta.mockResolvedValue(conCompra({ expiresAt: null, daysFromFirstClass: 30 }))
    await abrir()
    expect(texto()).toContain('VigenciaEmpieza en tu primera clase · 30 días')
    expect(texto()).not.toContain('Hasta el')
    cleanup()
    consulta.mockResolvedValue(conCompra({ expiresAt: null, daysFromFirstClass: 1 }))
    await abrir()
    expect(texto()).toContain('Empieza en tu primera clase · 1 día')
  })
  it('con fecha (ya estrenada) o sin los días (SERVIDOR viejo): «Hasta el …» o sin fila, como hoy', async () => {
    consulta.mockResolvedValue(conCompra({ daysFromFirstClass: 30 }))
    await abrir()
    expect(texto()).toContain('Hasta el 30 de diciembre de 2026')
    expect(texto()).not.toContain('Empieza en tu primera clase')
    cleanup()
    consulta.mockResolvedValue(conCompra({ expiresAt: null }))
    await abrir()
    expect(texto()).not.toContain('Vigencia')
  })
})

