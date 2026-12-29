import { fireEvent, render, screen } from '@testing-library/preact'
import { expect, it, vi } from 'vitest'

const vistos = vi.hoisted(() => [] as any[])
vi.mock('../App', () => ({ default: (p: any) => { vistos.push(p); return null } }))
import { BookButtonApp } from './BookButtonApp'

it('hz:0f02ba7c:D11 · la ventana del botón «Reservar» dice que es ventana: de eso sale a dónde se vuelve al pagar', () => {
  render(<BookButtonApp venue="studio-a" locale="es" theme="light" buttonText="Reservar" hostElement={document.createElement('div')} />)
  fireEvent.click(screen.getByRole('button', { name: 'Reservar' }))
  expect(vistos[vistos.length - 1]).toMatchObject({ venue: 'studio-a', enVentana: true })
})
