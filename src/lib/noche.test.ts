import { describe, expect, it } from 'vitest'
import { createT } from '../i18n'
import type { OperatingHours } from '../types'
import { conLaNoche, diaCerrado, enElNegocio, mismoHorario, momentoDelDia, soloSusFechas } from './noche'

const TZ = 'America/Mexico_City'
const cerrado = { enabled: false, ranges: [] }
/** Un bar: viernes de 18:00 a 2:00 y lo demás cerrado. */
const BAR: OperatingHours = {
  monday: cerrado, tuesday: cerrado, wednesday: cerrado, thursday: cerrado, saturday: cerrado, sunday: cerrado,
  friday: { enabled: true, ranges: [{ open: '18:00', close: '02:00' }] },
}
// 2027-01-15 es viernes. México va en UTC-6.
const VIE_23 = '2027-01-16T05:00:00.000Z'
const SAB_00 = '2027-01-16T06:00:00.000Z'
const SAB_01 = '2027-01-16T07:00:00.000Z'
const SAB_02 = '2027-01-16T08:00:00.000Z'
const dia = (d: number) => new Date(2027, 0, d)

describe('momentoDelDia (hz:dfe25992:D33)', () => {
  it('de la noche del viernes, lo de después de las 12 va aparte: ya es sábado', () => {
    expect(momentoDelDia(VIE_23, TZ, '2027-01-15')).toBe('evening')
    expect(momentoDelDia(SAB_00, TZ, '2027-01-15')).toBe('late')
    expect(momentoDelDia(SAB_01, TZ, '2027-01-15')).toBe('late')
  })
  it('la 1:00 a. m. del día elegido es madrugada, no «Mañana»', () => {
    expect(momentoDelDia(SAB_01, TZ, '2027-01-16')).toBe('early')
    expect(momentoDelDia(SAB_00, TZ)).toBe('early')
  })
  it('lo de siempre no cambia', () => {
    expect(momentoDelDia('2027-01-15T12:00:00.000Z', TZ)).toBe('morning') // 6:00
    expect(momentoDelDia('2027-01-15T18:00:00.000Z', TZ)).toBe('afternoon') // 12:00
    expect(momentoDelDia('2027-01-16T00:00:00.000Z', TZ)).toBe('evening') // 18:00
  })
})

describe('diaCerrado', () => {
  const lunes = { dia: '2027-01-11', minuto: 12 * 60 }
  it('el viernes se puede tocar y el sábado no: su madrugada se elige desde el viernes', () => {
    expect(diaCerrado(BAR, dia(15), lunes)).toBe(false)
    expect(diaCerrado(BAR, dia(16), lunes)).toBe(true)
  })
  it('hoy sábado a la 1:00 sigue abierta la noche del viernes; a las 2:00 ya no', () => {
    expect(diaCerrado(BAR, dia(16), enElNegocio(SAB_01, TZ))).toBe(false)
    expect(diaCerrado(BAR, dia(16), enElNegocio(SAB_02, TZ))).toBe(true)
  })
  it('las clases van por su fecha verdadera: el sábado se puede tocar', () => {
    expect(diaCerrado(BAR, dia(16), lunes, true)).toBe(false)
    expect(diaCerrado(BAR, dia(17), lunes, true)).toBe(true)
  })
  it('quien cierra a la medianoche no abre el día siguiente, y sin horario todo se puede tocar', () => {
    const doce = { ...BAR, friday: { enabled: true, ranges: [{ open: '18:00', close: '00:00' }] } }
    expect(diaCerrado(doce, dia(16), lunes, true)).toBe(true)
    expect(diaCerrado(undefined, dia(16), lunes)).toBe(false)
  })
})

describe('un día con su propio horario (hz:nube0000:na2e9b25)', () => {
  const lunes = { dia: '2027-01-11', minuto: 12 * 60 }
  const con = (...fechas: NonNullable<OperatingHours['fechas']>): OperatingHours => ({ ...BAR, fechas })
  const noche = { enabled: true, ranges: [{ open: '20:00', close: '03:00' }] }
  it('le gana al de su día de la semana, cerrado o abierto, y no toca los demás viernes', () => {
    const hours = con({ date: '2027-01-15', ...cerrado }, { date: '2027-01-17', ...noche })
    expect([15, 16, 17, 18, 22].map(d => diaCerrado(hours, dia(d), lunes))).toEqual([true, true, false, true, false])
  })
  it('si el viernes cerró, su madrugada tampoco abre; si abrió el domingo, la suya sí', () => {
    const hours = con({ date: '2027-01-15', ...cerrado }, { date: '2027-01-17', ...noche })
    expect(diaCerrado(hours, dia(16), lunes, true)).toBe(true)
    expect(diaCerrado(hours, dia(18), lunes, true)).toBe(false)
    const t = createT('es')
    expect(conLaNoche('01:00', SAB_01, hours, TZ, t)).toBe('01:00')
    expect(conLaNoche('01:00', '2027-01-18T07:00:00.000Z', hours, TZ, t)).toContain('noche del domingo')
  })
  it('quien nunca puso su semana recibe todos los días, menos los que cerró', () => {
    const hours = soloSusFechas(con({ date: '2027-01-13', ...cerrado }))
    expect([13, 14, 16].map(d => diaCerrado(hours, dia(d), lunes, true))).toEqual([true, false, false])
    expect(soloSusFechas(BAR)).toBeUndefined()
  })
  it('🔴 que un día especial pase y deje de venir no es un cambio de horario: a la clienta no se le suelta su hora', () => {
    const enDias = (n: number) => ({ date: new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10), ...cerrado })
    expect(mismoHorario(con(enDias(-2)), BAR)).toBe(true)
    expect(mismoHorario(con(enDias(-2), enDias(3)), con(enDias(3)))).toBe(true)
    expect(mismoHorario(BAR, con(enDias(3)))).toBe(false)
    expect(mismoHorario(BAR, { ...BAR, saturday: noche })).toBe(false)
  })
})

describe('enElNegocio', () => {
  it('🔴 la hora del negocio no pasa por el reloj del teléfono: a las 2:15 de México en Tijuana ese día no existen', () => {
    expect(enElNegocio('2027-03-14T08:15:00.000Z', TZ)).toEqual({ dia: '2027-03-14', minuto: 135 })
  })
})

describe('conLaNoche', () => {
  const es = createT('es'), en = createT('en')
  it('dice de qué noche es la madrugada, y nada más a esas horas', () => {
    expect(conLaNoche('Sábado · 01:00', SAB_01, BAR, TZ, es)).toBe('Sábado · 01:00 · noche del viernes')
    expect(conLaNoche('Saturday · 01:00', SAB_01, BAR, TZ, en)).toBe('Saturday · 01:00 · Friday night')
    expect(conLaNoche('Viernes · 23:00', VIE_23, BAR, TZ, es)).toBe('Viernes · 23:00')
    expect(conLaNoche('Sábado · 02:00', SAB_02, BAR, TZ, es)).toBe('Sábado · 02:00')
    expect(conLaNoche('x', SAB_01, undefined, TZ, es)).toBe('x')
  })
})
