/**
 * hz:dfe25992:D33: un negocio que cierra después de la medianoche. El turno es del día en que ABRE: la 1:00 a. m. del sábado es de la
 * noche del viernes. Las citas se eligen por esa noche (el servidor la da completa con `serviceDay`); las clases, por su fecha verdadera.
 */
import { format } from 'date-fns'
import type { TFunction } from '../i18n'
import type { DayHours, OperatingHours } from '../types'
import { ymdEn } from './fechas'

const DIAS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** «23:05» en la zona del negocio; la medianoche es «00:00» (con `hour12: false` salía «24:00»). */
export const horaDelNegocio = (cuando: string | Date, timeZone: string) =>
  new Date(cuando).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })

/** Fecha y minuto del día en el negocio. Nunca con un `Date` del teléfono: la noche que su zona adelanta el reloj, le falta una hora. */
export const enElNegocio = (cuando: string | Date, timeZone: string) => ({
  dia: ymdEn(new Date(cuando).getTime(), timeZone),
  minuto: minutos(horaDelNegocio(cuando, timeZone)),
})

/** El mismo día en el calendario, `n` días después («2027-01-16», -1 → «2027-01-15»). */
export function otroDia(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const diaDeLaSemana = (ymd: string) => DIAS[new Date(`${ymd}T12:00:00Z`).getUTCDay()]

/** El horario de esa fecha: el suyo si el dueño se lo puso (hz:nube0000:na2e9b25); si no, el de su día de la semana. */
export const horarioDelDia = (hours: OperatingHours, ymd: string): DayHours | undefined =>
  hours.fechas?.find(f => f.date === ymd) ?? hours[diaDeLaSemana(ymd)]

/** ¿El dueño no ha cambiado su horario entre las dos lecturas? Un día con su propio horario que ya pasó y dejó de venir no es un cambio. */
export function mismoHorario(antes: OperatingHours | undefined, ahora: OperatingHours | undefined): boolean {
  const ayer = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  const loQueViene = (h?: OperatingHours) => JSON.stringify({ ...h, fechas: h?.fechas?.filter(f => f.date >= ayer) ?? [] })
  return loQueViene(antes) === loQueViene(ahora)
}

/** La semana con ayer, hoy y mañana como de verdad abren, para las cuentas de «Abierto · Cierra a las…». */
export const semanaDeHoy = (hours: OperatingHours, hoy: string): OperatingHours =>
  Object.fromEntries([-1, 0, 1].map(n => otroDia(hoy, n)).map(ymd => [diaDeLaSemana(ymd), horarioDelDia(hours, ymd)]))

/** Quien nunca puso su horario de la semana recibe todos los días (`operatingHoursSetByVenue`), menos los que cerró por fecha. */
export const soloSusFechas = (hours: OperatingHours | undefined): OperatingHours | undefined =>
  hours?.fechas && { ...Object.fromEntries(DIAS.map(d => [d, { enabled: true, ranges: [] }])), fechas: hours.fechas }

/** Hasta qué minuto del día siguiente llega el turno que abre en esa fecha; 0 si no pasa de la medianoche. */
function madrugadaDe(hours: OperatingHours, ymd: string): number {
  const dia = horarioDelDia(hours, ymd)
  return Math.max(0, ...(dia?.enabled ? dia.ranges ?? [] : []).filter(r => r.close < r.open).map(r => minutos(r.close)))
}

export type Momento = 'early' | 'morning' | 'afternoon' | 'evening' | 'late'

/** En qué grupo va una hora. `late` = ya es el día siguiente del elegido: sale al final, después de «Noche». */
export function momentoDelDia(iso: string, timeZone: string, diaElegido?: string | null): Momento {
  if (diaElegido && ymdEn(Date.parse(iso), timeZone) > diaElegido) return 'late'
  const hora = Number(horaDelNegocio(iso, timeZone).slice(0, 2))
  return hora < 5 ? 'early' : hora < 12 ? 'morning' : hora < 18 ? 'afternoon' : 'evening'
}

/** «Después de medianoche · ya es sábado 16» («After midnight · it's now Saturday 16»). */
export function tituloDeMadrugada(iso: string, timeZone: string, t: TFunction): string {
  const parte = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(t('cuenta.intl'), { ...o, timeZone }).format(new Date(iso))
  return t('time.late', { dia: `${parte({ weekday: 'long' })} ${parte({ day: 'numeric' })}` })
}

/**
 * ¿Ese día va apagado en el calendario? Un día sin turno propio se puede tocar si la noche de ayer llega a él: en las citas, sólo hoy y
 * mientras siga abierta; en las clases (`porFechaVerdadera`), siempre.
 */
export function diaCerrado(
  hours: OperatingHours | undefined,
  dia: Date,
  ahora: ReturnType<typeof enElNegocio>,
  porFechaVerdadera = false,
): boolean {
  const ymd = format(dia, 'yyyy-MM-dd')
  if (!hours || horarioDelDia(hours, ymd)?.enabled) return false
  const desde = ymd === ahora.dia ? ahora.minuto : porFechaVerdadera ? 0 : Infinity
  return madrugadaDe(hours, otroDia(ymd, -1)) <= desde
}

/** «Sábado, 16 de enero · 01:00» → «… · noche del viernes» cuando esa hora es del turno que abrió el día anterior. */
export function conLaNoche(texto: string, iso: string, hours: OperatingHours | undefined, timeZone: string, t: TFunction): string {
  if (!hours) return texto
  try {
    const ayer = otroDia(ymdEn(Date.parse(iso), timeZone), -1)
    if (madrugadaDe(hours, ayer) <= minutos(horaDelNegocio(iso, timeZone))) return texto
    const dia = new Intl.DateTimeFormat(t('cuenta.intl'), { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${ayer}T12:00:00Z`))
    return `${texto} · ${t('time.nightOf', { dia })}`
  } catch {
    return texto // fecha o zona inválida: es un adorno
  }
}
