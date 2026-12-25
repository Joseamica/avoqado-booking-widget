// @vitest-environment node
// hz:dfe25992:D24: el programa escapado hace lo mismo que el original, y ya no depende del charset de la página que lo pega.
import { expect, it } from 'vitest'
import { soloAscii } from '../vite.config'

it('widget.js sale sin letras especiales y dice lo mismo: textos, plantillas, emojis y expresiones regulares', () => {
  const original = "return ['Reservación ñ 🎉', `Ubicación ${1}`, 'FLÁUTA'.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), /^s[áa]b/i.test('Sábado'), /^[🎉]$/u.test('🎉')]"
  const chunk = { type: 'chunk', code: original }
  ;(soloAscii.generateBundle as (o: unknown, b: unknown) => void)({}, { 'widget.js': chunk })
  expect(chunk.code).toMatch(/^[\x00-\x7f]+$/)
  expect(new Function(chunk.code)()).toEqual(['Reservación ñ 🎉', 'Ubicación 1', 'FLAUTA', true, true])
})
