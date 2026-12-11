import { describe, expect, it } from 'vitest'
import { camposDeModalidad, modalidadDe, puedePedir } from './alLlegar'
import type { AlLlegarInfo, StoreInfo } from './types'

const store = (status: StoreInfo['status'], alLlegar?: AlLlegarInfo | null) =>
  ({ status, alLlegar } as unknown as StoreInfo)
const si: AlLlegarInfo = { permitido: true, abrimos: null, valeHasta: '2026-12-05T04:00:00.000Z' }
const no: AlLlegarInfo = { permitido: false, abrimos: null, valeHasta: null }

describe('pedir y pagar al llegar', () => {
  it('modalidadDe', () => {
    expect(modalidadDe(store('OPEN'))).toBeUndefined()
    expect(modalidadDe(store('OPEN', no))).toBeUndefined()
    expect(modalidadDe(store('OFFLINE', si))).toBe('AL_LLEGAR')
    expect(modalidadDe(store('OPEN', si))).toBeUndefined()
    expect(modalidadDe(null)).toBeUndefined()
  })
  it('puedePedir', () => {
    expect(puedePedir(store('OPEN'))).toBe(true)
    expect(puedePedir(store('CLOSED', si))).toBe(true)
    expect(puedePedir(store('CLOSED'))).toBe(false)
    expect(puedePedir(null)).toBe(false)
  })
  it('camposDeModalidad', () => {
    expect(camposDeModalidad(store('OFFLINE', si))).toEqual({ modalidad: 'AL_LLEGAR', abrimosVisto: null, valeHastaVisto: '2026-12-05T04:00:00.000Z' })
    expect(camposDeModalidad(store('OPEN', si))).toEqual({})
    expect(camposDeModalidad(store('CLOSED'))).toEqual({})
  })
})
