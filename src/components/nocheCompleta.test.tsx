// @vitest-environment jsdom
/** hz:dfe25992:D33: un bar que cierra a las 2:00. La clienta elige el viernes y ve su noche completa, con la madrugada aparte. */
import { h } from 'preact'
import { act, cleanup, fireEvent, render } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import type { OperatingHours, PublicSlot } from '../types'
import { getAvailability, getRescheduleAvailability, getVenueInfo } from '../api/booking'
import { AppointmentSummarySidebar } from './AppointmentSummarySidebar'
import { formatHoursLabel } from './BookingFlow'
import { DatePicker } from './DatePicker'
import { DateTimePickerSquare } from './DateTimePickerSquare'
import { TimeSlotPicker } from './TimeSlotPicker'

const TZ = 'America/Mexico_City'
const cerrado = { enabled: false, ranges: [] }
const BAR: OperatingHours = {
  monday: cerrado, tuesday: cerrado, wednesday: cerrado, thursday: cerrado, saturday: cerrado, sunday: cerrado,
  friday: { enabled: true, ranges: [{ open: '18:00', close: '02:00' }] },
}
const slot = (startsAt: string): PublicSlot => ({ startsAt, endsAt: startsAt, available: true }) as PublicSlot
const NOCHE = ['2027-01-16T05:00:00.000Z', '2027-01-16T06:00:00.000Z', '2027-01-16T07:00:00.000Z'].map(slot)

const square = (over: Record<string, unknown> = {}) => render(
  <DateTimePickerSquare selectedDate="2027-01-15" onSelectDate={() => {}} selectedSlot={null} onSelectSlot={() => {}} slots={NOCHE}
    slotsLoading={false} timezone={TZ} operatingHours={BAR} locale="es" t={createT('es')} {...over} />,
)
const horas = (c: Element) => [...c.querySelectorAll('button')].map(b => b.textContent ?? '').filter(x => /^\d\d:\d\d$/.test(x))

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-01-11T18:00:00.000Z')) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('la noche que pasa de las 12', () => {
  it('reservar: 23:00 en «Noche» y la madrugada en su grupo, que dice que ya es sábado; nunca «24:00»', () => {
    const { container } = square()
    expect(horas(container)).toEqual(['23:00', '00:00', '01:00'])
    expect(container.textContent).toContain('Después de medianoche · ya es sábado 16')
  })

  it('cambiar horario: igual', () => {
    const { container } = render(<TimeSlotPicker slots={NOCHE} selectedSlot={null} onSelect={() => {}} timezone={TZ} diaElegido="2027-01-15" t={createT('es')} />)
    expect(horas(container)).toEqual(['23:00', '00:00', '01:00'])
    expect(container.textContent).toContain('Después de medianoche · ya es sábado 16')
  })

  it('un negocio que cierra de día no ve grupos nuevos', () => {
    const { container } = square({ slots: [slot('2027-01-15T18:00:00.000Z')] })
    expect(container.textContent).not.toMatch(/medianoche|Madrugada/)
  })

  it('a la 1:00 a. m. del sábado, «hoy» se puede tocar mientras siga la noche del viernes', () => {
    vi.setSystemTime(new Date('2027-01-16T07:00:00.000Z'))
    const elegir = vi.fn()
    const hoy = square({ onSelectDate: elegir }).getByLabelText('16 de enero de 2027') as HTMLButtonElement
    expect(hoy.disabled).toBe(false)
    fireEvent.click(hoy)
    expect(elegir).toHaveBeenCalledWith('2027-01-16')
  })

  // Codex código r2 #2: dejó el calendario abierto el viernes a las 23:59; antes el sábado seguía apagado hasta recargar la página.
  it('si la medianoche llega con la página abierta, «hoy» se prende solo', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2027-01-16T05:59:00.000Z'))
    const { container, getByLabelText } = square()
    const citas = () => (getByLabelText('16 de enero de 2027') as HTMLButtonElement).disabled
    expect(citas()).toBe(true)
    act(() => { vi.advanceTimersByTime(2 * 60_000) })
    expect(citas()).toBe(false)
    expect(container).toBeTruthy()
  })

  it('cambiar de clase: el sábado se puede tocar (las clases van por su fecha); en una cita no', () => {
    const boton = (clases: boolean) => {
      const { container } = render(<DatePicker selectedDate={null} onSelect={() => {}} timezone={TZ} operatingHours={BAR} porFechaVerdadera={clases} t={createT('es')} />)
      const b = [...container.querySelectorAll('button')].find(x => x.textContent === '16') as HTMLButtonElement
      cleanup()
      return b.disabled
    }
    expect(boton(true)).toBe(false)
    expect(boton(false)).toBe(true)
  })

  it('el resumen dice la fecha verdadera y de qué noche es', () => {
    const { container } = render(<AppointmentSummarySidebar products={[{ id: 'p1', name: 'Mesa', price: null, duration: 60 } as any]} totalPrice={null} totalDuration={0} selectedDate="2027-01-15"
      selectedSlot={NOCHE[2]} timezone={TZ} operatingHours={BAR} t={createT('es')} {...({} as any)} />)
    expect(container.textContent).toContain('Sábado, 16 de enero · 01:00 · noche del viernes')
  })

  it.each([
    ['2027-01-15T18:00:00.000Z', 'Cerrado · Abre a las 18:00'], // viernes 12:00
    ['2027-01-16T05:00:00.000Z', 'Abierto · Cierra a las 02:00'], // viernes 23:00
    ['2027-01-16T07:00:00.000Z', 'Abierto · Cierra a las 02:00'], // sábado 1:00
    ['2027-01-16T08:00:00.000Z', 'Cerrado · Abre el viernes a las 18:00'], // sábado 2:00
  ])('el rótulo del negocio a las %s: %s', (ahora, texto) => {
    vi.setSystemTime(new Date(ahora))
    expect(formatHoursLabel(BAR, TZ, 'es')).toBe(texto)
  })

  it.each([
    ['2027-01-15T18:00:00.000Z', 'Cerrado · Abre el sábado a las 20:00'], // viernes 12:00, cerrado por su fecha
    ['2027-01-17T03:00:00.000Z', 'Abierto · Cierra a las 01:00'], // sábado 21:00, abierto por su fecha
    ['2027-01-17T06:30:00.000Z', 'Abierto · Cierra a las 01:00'], // domingo 0:30, la noche de ese sábado
    ['2027-01-17T08:00:00.000Z', 'Cerrado · Abre el viernes a las 18:00'], // domingo 2:00: el otro viernes sigue igual
  ])('el rótulo con días de horario propio, a las %s: %s', (ahora, texto) => {
    vi.setSystemTime(new Date(ahora))
    const fechas = [{ date: '2027-01-15', enabled: false, ranges: [] }, { date: '2027-01-16', enabled: true, ranges: [{ open: '20:00', close: '01:00' }] }]
    expect(formatHoursLabel({ ...BAR, fechas }, TZ, 'es')).toBe(texto)
  })

  it('las fechas del SERVIDOR quedan pegadas al horario, y sin ellas no cambia nada', async () => {
    const responde = (cuerpo: object) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(cuerpo), { status: 200 })))
    const specialDates = [{ date: '2027-01-15', enabled: false, ranges: [] }]
    responde({ operatingHours: BAR, specialDates })
    expect((await getVenueInfo('bar')).operatingHours).toEqual({ ...BAR, fechas: specialDates })
    responde({ operatingHours: BAR })
    expect((await getVenueInfo('bar')).operatingHours).toEqual(BAR)
  })

  it('le pide al servidor la noche completa, al reservar y al cambiar', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify({ slots: [] }), { status: 200 }) }))
    await getAvailability('bar', { date: '2027-01-15' })
    await getRescheduleAvailability('bar', 'x', { date: '2027-01-15' })
    expect(urls).toHaveLength(2)
    for (const u of urls) expect(u).toContain('serviceDay=true')
  })
})
