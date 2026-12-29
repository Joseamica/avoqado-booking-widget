import { h } from 'preact'
import { render } from '@testing-library/preact'
import { expect, it, vi } from 'vitest'
import { createT } from '../i18n'
import { DatePicker } from './DatePicker'
import { DateTimePickerSquare } from './DateTimePickerSquare'
import { TimeSlotPicker } from './TimeSlotPicker'

// hz:dfe25992:D28: en el teléfono los números no caían bajo la letra de su día (en «Cambiar horario», a 360 px, más de una columna). El botón de ancho
// fijo no dejaba encoger su rejilla y la de las letras sí encogía. Aquí no hay pantalla que medir: se cuida que nada estire las columnas.
const comunes = { selectedDate: null, timezone: 'America/Mexico_City', t: createT('es') }
it.each([
  ['«Cambiar horario»', <DatePicker {...comunes} onSelect={vi.fn()} />],
  ['elegir día', <DateTimePickerSquare {...comunes} onSelectDate={vi.fn()} onSelectSlot={vi.fn()} slots={[]} selectedSlot={null} slotsLoading={false} locale="es" />],
])('%s: las letras y los números comparten columnas, y ningún día las estira', (_, calendario) => {
  const { container } = render(calendario)
  const rejillas = [...container.querySelectorAll('div')].filter(d => d.style.gridTemplateColumns)
  expect(rejillas.map(r => r.style.gridTemplateColumns)).toEqual(Array(2).fill('repeat(7, minmax(0, 1fr))'))
  expect(rejillas[1].style.columnGap).toBe(rejillas[0].style.columnGap)
  const dias = [...rejillas[1].querySelectorAll('button')]
  expect(dias.length).toBeGreaterThan(27)
  for (const dia of dias) expect(dia.style.width).toBe('100%')
})

it('«Cambiar horario»: la hora va al centro de su botón, no pegada arriba', () => {
  const { getByRole } = render(
    <TimeSlotPicker slots={[{ startsAt: '2099-01-05T19:00:00.000Z', endsAt: '2099-01-05T20:00:00.000Z', available: true }]} selectedSlot={null} onSelect={vi.fn()} timezone={comunes.timezone} t={comunes.t} />,
  )
  expect(getByRole('button', { name: '13:00' }).style.justifyContent).toBe('center')
})
