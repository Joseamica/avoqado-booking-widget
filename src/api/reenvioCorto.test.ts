import { describe, expect, it, vi } from 'vitest'
import { conReenvioCorto, esRespuestaDudosa } from './reenvioCorto'

// hz:ea4f509b:D2 (dirección A del founder, 7-dic): una respuesta dudosa se reenvía igual un rato corto; una respuesta real manda.
const sinRespuesta = new TypeError('Failed to fetch')
const plazoVencido = new DOMException('The operation was aborted.', 'AbortError')
const caido = { status: 503 }
const rechazo = { status: 409, data: { code: 'CLASS_FULL' } }
const rapido = { totalMs: 2_000, plazoMs: 1_000, minimoMs: 100, pausaMs: 10 }

describe('esRespuestaDudosa', () => {
  it('sin respuesta, plazo vencido o un 5xx son dudosas; un 4xx es una respuesta real', () => {
    expect(esRespuestaDudosa(sinRespuesta)).toBe(true)
    expect(esRespuestaDudosa(plazoVencido)).toBe(true)
    expect(esRespuestaDudosa(caido)).toBe(true)
    expect(esRespuestaDudosa(rechazo)).toBe(false)
  })
})

describe('conReenvioCorto', () => {
  it('🔴 perdida una vez → la reenvía y devuelve lo que contesta el SERVIDOR', async () => {
    const enviar = vi.fn().mockRejectedValueOnce(sinRespuesta).mockResolvedValueOnce({ id: 'nueva' })
    await expect(conReenvioCorto(enviar, rapido)).resolves.toEqual({ id: 'nueva' })
    expect(enviar).toHaveBeenCalledTimes(2)
  })

  it('🔴 una respuesta real (4xx) no se reenvía', async () => {
    const enviar = vi.fn().mockRejectedValue(rechazo)
    await expect(conReenvioCorto(enviar, rapido)).rejects.toBe(rechazo)
    expect(enviar).toHaveBeenCalledTimes(1)
  })

  it('🔴 sigue dudosa → a lo más 3 envíos y lanza la última duda', async () => {
    const enviar = vi.fn().mockRejectedValue(caido)
    await expect(conReenvioCorto(enviar, rapido)).rejects.toBe(caido)
    expect(enviar).toHaveBeenCalledTimes(3)
  })

  it('🔴 cada envío lleva su plazo y nunca pasa del total', async () => {
    const plazos: number[] = []
    const enviar = vi.fn(async (plazo: number) => {
      plazos.push(plazo)
      await new Promise(r => setTimeout(r, 30))
      throw plazoVencido
    })
    await expect(conReenvioCorto(enviar, { totalMs: 200, plazoMs: 150, minimoMs: 100, pausaMs: 10 })).rejects.toBe(plazoVencido)
    expect(plazos[0]).toBe(150)
    expect(plazos.every(p => p <= 200)).toBe(true)
    expect(enviar.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('no empieza un envío que ya no alcanza', async () => {
    const enviar = vi.fn().mockRejectedValue(sinRespuesta)
    await expect(conReenvioCorto(enviar, { totalMs: 50, plazoMs: 50, minimoMs: 100, pausaMs: 10 })).rejects.toBe(sinRespuesta)
    expect(enviar).toHaveBeenCalledTimes(1)
  })
})
