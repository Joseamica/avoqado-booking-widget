import { h } from 'preact'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreditSelector } from './CreditSelector'
import { createT } from '../i18n'
import type { CustomerCreditBalance } from '../types'

const VENCE = '2026-12-23T05:00:00Z' // 22-dic en CDMX

const conIlimitado = (extra: CustomerCreditBalance['purchases'] = []): CustomerCreditBalance => ({
  customer: { id: 'c1', firstName: 'Ana' },
  purchases: [
    {
      id: 'p1', creditPack: { name: 'Mensual Ilimitado' }, expiresAt: VENCE, status: 'ACTIVE',
      itemBalances: [{ id: 'b1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 99999, remainingQuantity: 99999, unlimited: true }],
    },
    ...extra,
  ],
})

const props = (seats: number, credits = conIlimitado()) => ({
  credits, productId: 'yoga', seats, onSelect: vi.fn(), onSkip: vi.fn(), onBuyMore: vi.fn(),
  timezone: 'America/Mexico_City', t: createT('es'),
})

afterEach(() => cleanup())

describe('hz:cc60a312:D1 (Codex código r3 #1) · «No usar crédito esta vez» con todos los paquetes sin servir', () => {
  const tarde = '2026-12-24T16:00:00Z' // después de que vence el Ilimitado
  it('sin exigir paquete se puede seguir sin él', () => {
    const p = props(1)
    render(<CreditSelector {...p} startsAt={tarde} />)
    fireEvent.click(screen.getByRole('button', { name: 'No usar crédito esta vez' }))
    expect(p.onSkip).toHaveBeenCalled()
  })
  it('Codex código r4 #2: 2 lugares con 1 crédito vigente (le falta cantidad, no fecha): no aparece, como en main', () => {
    const corto = {
      customer: { id: 'c1', firstName: 'Ana' },
      purchases: [{
        id: 'p2', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
        itemBalances: [{ id: 'b2', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 1 }],
      }],
    } as CustomerCreditBalance
    render(<CreditSelector {...props(2, corto)} />)
    expect(screen.queryByRole('button', { name: 'No usar crédito esta vez' })).toBeNull()
  })
  it('Codex código r5 #3: 2 lugares con 1 crédito que además vence antes: la fila dice «Insuficientes», como el encabezado', () => {
    const corto = {
      customer: { id: 'c1', firstName: 'Ana' },
      purchases: [{
        id: 'p2', creditPack: { name: 'Paquete 5' }, expiresAt: VENCE, status: 'ACTIVE',
        itemBalances: [{ id: 'b2', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 1 }],
      }],
    } as CustomerCreditBalance
    const { container } = render(<CreditSelector {...props(2, corto)} startsAt={tarde} />)
    expect(container.textContent).toContain('Insuficientes')
    expect(container.textContent).not.toContain('Vence antes')
  })
  it('si el servicio exige paquete, no aparece', () => {
    render(<CreditSelector {...props(1)} startsAt={tarde} required />)
    expect(screen.queryByRole('button', { name: 'No usar crédito esta vez' })).toBeNull()
  })
})

describe('D679 · CreditSelector con un Ilimitado', () => {
  it('sólo un Ilimitado y 2 lugares: encabezado y renglón sin 99999, deshabilitado con «Tu Ilimitado es personal…»', () => {
    const { container } = render(<CreditSelector {...props(2)} />)
    expect(screen.getByRole('status').textContent).toBe('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')
    const fila = screen.getByRole('button', { name: /Mensual Ilimitado/ }) as HTMLButtonElement
    expect(fila.disabled).toBe(true)
    expect(container.textContent).not.toMatch(/9999/)
    expect(container.textContent).not.toContain('Necesitas')
  })

  it('con 1 lugar lo deja elegir: «Ilimitado · vence el 22 de diciembre», sin «quedan 99998»', () => {
    const p = props(1)
    const { container } = render(<CreditSelector {...p} />)
    expect(screen.getByRole('status').textContent).toBe('Ilimitado · vence el 22 de diciembre')
    expect(screen.getByText('Ilimitado · vence el 22 de diciembre · a tu nombre')).toBeTruthy()
    expect(container.textContent).not.toMatch(/9999/)
    fireEvent.click(screen.getByRole('button', { name: /Mensual Ilimitado/ }))
    expect(p.onSelect).toHaveBeenCalledWith('b1', 'yoga')
  })

  it('con un paquete normal al lado, 2 lugares: el normal sí cubre y el Ilimitado queda «Sólo 1 lugar»', () => {
    const normal = {
      id: 'p2', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b2', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 3 }],
    }
    const { container } = render(<CreditSelector {...props(2, conIlimitado([normal]))} />)
    expect(screen.getByText(/^Te quedan 3 de 5/)).toBeTruthy()
    expect(screen.getByText('Sólo 1 lugar')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Paquete 5/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(container.textContent).not.toMatch(/9999/)
  })

  it('Codex r1 #2: la clase empieza después de que vence: deshabilitado con su fecha; un normal que sirve va primero', () => {
    const normal = {
      id: 'p2', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b2', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 5, remainingQuantity: 3 }],
    }
    const tarde = '2026-12-24T16:00:00Z'
    render(<CreditSelector {...props(1)} startsAt={tarde} />)
    expect(screen.getByRole('status').textContent).toBe('Tu Ilimitado vence el 22 de diciembre, antes de este horario.')
    expect((screen.getByRole('button', { name: /Mensual Ilimitado/ }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    const p = props(1, conIlimitado([normal]))
    render(<CreditSelector {...p} startsAt={tarde} />)
    const botones = screen.getAllByRole('button').filter(b => /Paquete 5|Mensual Ilimitado/.test(b.getAttribute('aria-label') ?? ''))
    expect(botones[0].getAttribute('aria-label')).toContain('Paquete 5')
    fireEvent.click(botones[0])
    expect(p.onSelect).toHaveBeenCalledWith('b2', 'yoga')
  })
})

// hz:79185340:D6 (revisión final, menor): un saldo normal al que SÍ le alcanza, pero que la regla del Ilimitado de su compra deja
// fuera (`noAntesDe`), no dice «Insuficientes»: dice lo mismo que el encabezado, también a quien usa lector de pantalla.
describe('hz:79185340:D6 · saldo normal que el Ilimitado de su compra deja fuera', () => {
  it('la fila y su aria-label dicen lo del encabezado, nunca «Insuficientes»', () => {
    const credits = {
      customer: { id: 'c1', firstName: 'Ana' },
      purchases: [{
        id: 'p3', creditPack: { name: 'Mensual mixto' }, status: 'ACTIVE',
        itemBalances: [{ id: 'b3', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS' }, originalQuantity: 8, remainingQuantity: 8, noAntesDe: '2027-01-12T06:00:00Z' }],
      }],
    } as CustomerCreditBalance
    const { container } = render(<CreditSelector {...props(1, credits)} startsAt="2027-01-05T17:00:00Z" />)
    const encabezado = screen.getByRole('status').textContent ?? ''
    expect(encabezado).toContain('tu Ilimitado cubre clases desde el 12 de enero')
    const fila = screen.getByRole('button', { name: /Mensual mixto/ })
    expect((fila as HTMLButtonElement).disabled).toBe(true)
    expect(fila.getAttribute('aria-label')).toBe(`${encabezado} — Mensual mixto`)
    expect(container.textContent).not.toContain('Insuficientes')
  })
})

describe('hz:cf6cbc51:D5 · un saldo que sirve para varias clases', () => {
  it('se ofrece también para una que no es la primera del paquete', () => {
    const compartido: CustomerCreditBalance = {
      customer: { id: 'c1', firstName: 'Ana' },
      purchases: [{
        id: 'p8', creditPack: { name: '8 en total' }, status: 'ACTIVE',
        itemBalances: [{
          id: 's', productId: 'barre', product: { id: 'barre', name: 'Barre', type: 'CLASS' }, originalQuantity: 8, remainingQuantity: 5,
          covers: [{ id: 'barre', name: 'Barre', type: 'CLASS' }, { id: 'yoga', name: 'Yoga', type: 'CLASS' }],
        }],
      }],
    }
    const p = props(1, compartido)
    render(<CreditSelector {...p} />)
    fireEvent.click(screen.getByRole('button', { name: /8 en total/ }))
    expect(p.onSelect).toHaveBeenCalledWith('s', 'yoga') // el servicio que se reserva, no la primera clase del saldo
  })
})

describe('hz:05efe1a4:D3 · «para esta clase» o «para esta cita», según lo que se reserva', () => {
  const con = (saldo: object) => ({
    customer: { id: 'c1', firstName: 'Ana' },
    purchases: [{
      id: 'p9', creditPack: { name: 'Paquete 5' }, status: 'ACTIVE',
      itemBalances: [{ id: 'b9', productId: 'yoga', originalQuantity: 5, remainingQuantity: 5, ...saldo }],
    }],
  }) as unknown as CustomerCreditBalance
  const encabezado = (saldo: object) => {
    render(<CreditSelector {...props(1, con(saldo))} />)
    return screen.getByRole('status').textContent
  }
  it('una clase lee lo mismo que hoy', () => {
    expect(encabezado({ product: { id: 'yoga', name: 'Yoga', type: 'CLASS' } })).toBe('Tienes créditos disponibles para esta clase')
  })
  it('una cita lee «para esta cita»', () => {
    expect(encabezado({ product: { id: 'yoga', name: 'Facial', type: 'APPOINTMENTS_SERVICE' } })).toBe('Tienes créditos disponibles para esta cita')
  })
  it('con un saldo que sirve para las dos, manda el servicio que se reserva', () => {
    expect(encabezado({
      productId: 'barre', product: { id: 'barre', name: 'Barre', type: 'CLASS' },
      covers: [{ id: 'barre', name: 'Barre', type: 'CLASS' }, { id: 'yoga', name: 'Facial', type: 'APPOINTMENTS_SERVICE' }],
    })).toBe('Tienes créditos disponibles para esta cita')
  })
})
