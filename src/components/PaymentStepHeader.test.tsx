import { h } from 'preact'
import { act, cleanup, render, screen } from '@testing-library/preact'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PaymentStepHeader } from './PaymentStepHeader'
import { slotHoldExpiresAt } from '../state/booking'

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-06T18:00:00Z')); slotHoldExpiresAt.value = null })
afterEach(() => { cleanup(); slotHoldExpiresAt.value = null; vi.useRealTimers() })

it('expires an already elapsed retention once without throwing or renewing it', async () => {
  const expired = Date.now() - 1000
  slotHoldExpiresAt.value = expired
  const onExpired = vi.fn()
  expect(() => render(<PaymentStepHeader locale="es" onExpired={onExpired} />)).not.toThrow()
  expect(onExpired).toHaveBeenCalledTimes(1)
  expect(slotHoldExpiresAt.value).toBe(expired)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  expect(onExpired).toHaveBeenCalledTimes(1)
})

it('uses the existing TTL and expires once at zero', async () => {
  slotHoldExpiresAt.value = Date.now() + 2000
  const onExpired = vi.fn()
  render(<PaymentStepHeader locale="es" kind="appointment" onExpired={onExpired} />)
  expect(screen.getByText('Tienes 0:02 min para confirmar')).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(screen.getByText('Tienes 0:00 min para confirmar')).toBeTruthy()
  expect(onExpired).toHaveBeenCalledTimes(1)
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(onExpired).toHaveBeenCalledTimes(1)
})


it('does not consume expiry on a fractional second before the authoritative timestamp', async () => {
  const expiry = Date.now() + 2500
  slotHoldExpiresAt.value = expiry
  const onExpired = vi.fn()
  render(<PaymentStepHeader locale="es" onExpired={onExpired} />)
  await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
  expect(onExpired).not.toHaveBeenCalled()
  expect(slotHoldExpiresAt.value).toBe(expiry)
  expect(screen.getByText('Tienes 0:01 min para confirmar')).toBeTruthy()
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(onExpired).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Tienes 0:00 min para confirmar')).toBeTruthy()
  expect(slotHoldExpiresAt.value).toBe(expiry)
  await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
  expect(onExpired).toHaveBeenCalledTimes(1)
})

it('Task 13: una clase no enseña el reloj (el SERVIDOR no aparta nada): ni reloj, ni apartado visual, ni vence', async () => {
  const onExpired = vi.fn()
  const { container } = render(<PaymentStepHeader locale="es" kind="class" onExpired={onExpired} />)
  expect(container.textContent).not.toMatch(/para confirmar|\d:\d\d/)
  expect(slotHoldExpiresAt.value).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(11 * 60 * 1000) })
  expect(onExpired).not.toHaveBeenCalled()
  expect(container.textContent).not.toMatch(/para confirmar/)
})

it('Task 13: en citas sigue igual (el reloj visual de 10:00 cuando no hay apartado)', () => {
  render(<PaymentStepHeader locale="es" kind="appointment" />)
  expect(screen.getByText('Tienes 10:00 min para confirmar')).toBeTruthy()
  expect(slotHoldExpiresAt.value).toBe(Date.now() + 10 * 60 * 1000)
})

// hz:dfe25992:D3 (founder, 24-dic): decía «Proceso de pago» en toda cita, aunque se pagara en el local, y la clienta creía que ya iba a pagar.
it.each([
  ['es', 0, 'Confirma tu cita'],
  ['es', 200, 'Proceso de pago'],
  ['en', 0, 'Confirm your appointment'],
  ['en', 200, 'Checkout'],
] as const)('el título dice lo que se hace ahí: %s, a pagar hoy %d → «%s»', (locale, aPagarHoy, titulo) => {
  render(<PaymentStepHeader locale={locale} aPagarHoy={aPagarHoy} />)
  expect(screen.getByRole('heading').textContent).toBe(titulo)
})

it('mientras llega la cotización el título espera en blanco (no dice uno y luego otro), y al volver a cotizar conserva el que tenía', () => {
  const titulo = () => screen.getByRole('heading', { hidden: true }).textContent!.trim()
  const { rerender } = render(<PaymentStepHeader locale="es" cotizando />)
  expect(titulo()).toBe('')
  rerender(<PaymentStepHeader locale="es" aPagarHoy={200} cotizando />)
  expect(titulo()).toBe('Proceso de pago')
  rerender(<PaymentStepHeader locale="es" cotizando />) // cambió las personas: se vuelve a cotizar
  expect(titulo()).toBe('Proceso de pago')
  rerender(<PaymentStepHeader locale="es" aPagarHoy={0} />)
  expect(titulo()).toBe('Confirma tu cita')
})

it('si la cotización no llegó (sin red), «Confirma tu cita»: no promete un cobro que no se conoce', () => {
  render(<PaymentStepHeader locale="es" />)
  expect(screen.getByRole('heading').textContent).toBe('Confirma tu cita')
})

it('el reloj dice lo que pasa de verdad (hay ese tiempo para confirmar), en inglés también', () => {
  render(<PaymentStepHeader locale="en" />)
  expect(screen.getByText('You have 10:00 min to confirm')).toBeTruthy()
})
