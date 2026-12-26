// @vitest-environment node
// hz:dfe25992:D24: el programa escapado hace lo mismo que el original, y ya no depende del charset de la página que lo pega.
import { expect, it } from 'vitest'
import { soloAscii } from '../vite.config'
import { venueDe } from './shared-styles'

it('widget.js sale sin letras especiales y dice lo mismo: textos, plantillas, emojis y expresiones regulares', () => {
  const original = "return ['Reservación ñ 🎉', `Ubicación ${1}`, 'FLÁUTA'.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), /^s[áa]b/i.test('Sábado'), /^[🎉]$/u.test('🎉')]"
  const chunk = { type: 'chunk', code: original }
  ;(soloAscii.generateBundle as (o: unknown, b: unknown) => void)({}, { 'widget.js': chunk })
  expect(chunk.code).toMatch(/^[\x00-\x7f]+$/)
  expect(new Function(chunk.code)()).toEqual(['Reservación ñ 🎉', 'Ubicación 1', 'FLAUTA', true, true])
})

it('el nombre del negocio se lee bien aunque el sitio esté en utf-8 y no lo diga; uno bien leído no cambia', () => {
  const lee = (venue: string) => venueDe({ getAttribute: () => venue } as unknown as HTMLElement)
  for (const n of ['dermédica', 'lunaría-ñandú', 'josé-ángel-ómnibus', 'pingüino', 'taqueria-1', '']) {
    expect(lee(unescape(encodeURIComponent(n)))).toBe(n)
    expect(lee(n)).toBe(n)
  }
  expect(lee('derm%C3%A9dica')).toBe('derm%C3%A9dica')
})
