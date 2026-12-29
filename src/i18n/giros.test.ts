import { describe, expect, it } from 'vitest'
import { createT } from './index'
import es from './es.json'
import en from './en.json'

const llaves = (o: any, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? llaves(v, `${p}${k}.`) : [`${p}${k}`]))
const variables = (texto: string) => (texto.match(/\{\{\w+\}\}/g) ?? []).sort()
const IDIOMAS = [['es', es], ['en', en]] as const

// hz:3b3000c9:D1: un taller en una estética decía «Coach», «Pagas en el estudio» y «lesión, embarazo…».
describe('los textos según el giro del negocio', () => {
  it.each(IDIOMAS)('fuera de un estudio de ejercicio ningún texto habla como estudio (%s)', (idioma, catalogo) => {
    const t = createT(idioma, 'SPA')
    const deEstudio = /\bcoach|\bestudios?\b|\bstudio|lesi[oó]n|embarazo|injur|pregnan/i
    expect(llaves(catalogo).filter(k => deEstudio.test(t(k).replace(/\{\{\w+\}\}/g, '')))).toEqual([])
  })

  it.each(IDIOMAS)('un estudio de ejercicio, o un negocio cuyo giro no se sabe, lee lo de siempre (%s)', (idioma, catalogo) => {
    for (const giro of ['FITNESS', 'FITNESS_STUDIO', undefined]) {
      const t = createT(idioma, giro)
      for (const k of llaves(catalogo)) expect(t(k)).toBe(k.split('.').reduce((o: any, p) => o[p], catalogo))
    }
  })

  it.each(IDIOMAS)('cada texto cambiado existe y conserva sus datos (%s)', (idioma, catalogo) => {
    const t = createT(idioma, 'RESTAURANT')
    for (const k of llaves(catalogo)) expect(variables(t(k)), k).toEqual(variables(createT(idioma)(k)))
  })

  it('lo que lee quien reserva un taller en una estética', () => {
    const t = createT('es', 'SPA')
    expect(t('reservaClases.confirmar.coach')).toBe('Instructor')
    expect(t('reservaClases.confirmar.enElEstudio')).toBe('Pagas al llegar')
    expect(t('reservaClases.listo.enElEstudio', { monto: '$850' })).toBe('Pagas $850 al llegar')
    expect(t('reservaClases.confirmar.nota')).toBe('Algo que debamos saber (alergias, accesibilidad…)')
    expect(t('reservaClases.claseSuelta', { precio: '$850' })).toBe('$850 · por persona')
    expect(t('classList.title')).toBe('Próximas clases y talleres')
  })
})
