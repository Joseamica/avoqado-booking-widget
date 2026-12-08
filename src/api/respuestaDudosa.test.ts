import { describe, expect, it } from 'vitest'
import { esRespuestaDudosa } from './respuestaDudosa'

describe('esRespuestaDudosa', () => {
  it('🔴 sin respuesta, plazo vencido, un 5xx o un 429 son dudosas; un 4xx es la respuesta del SERVIDOR', () => {
    expect(esRespuestaDudosa(new TypeError('Failed to fetch'))).toBe(true)
    expect(esRespuestaDudosa(new DOMException('The operation was aborted.', 'AbortError'))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 503 }))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 429 }))).toBe(true)
    expect(esRespuestaDudosa(Object.assign(new Error('x'), { status: 409 }))).toBe(false)
  })
})
