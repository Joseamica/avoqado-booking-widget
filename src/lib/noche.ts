/**
 * hz:dfe25992:D33: un negocio que cierra después de la medianoche. El turno es del día en que ABRE: la 1:00 a. m. del sábado es de la
 * noche del viernes. Las citas se eligen por esa noche (el servidor la da completa con `serviceDay`); las clases, por su fecha verdadera.
 */
import type { TFunction } from '../i18n'
import type { OperatingHours } from '../types'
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

/** Hasta qué minuto del día siguiente llega el turno que abre ese día de la semana; 0 si no pasa de la medianoche. */
function madrugadaDe(hours: OperatingHours, diaDeLaSemana: number): number {
  const dia = hours[DIAS[diaDeLaSemana]]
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
  if (!hours || hours[DIAS[dia.getDay()]]?.enabled) return false
  const esHoy = dia.toDateString() === new Date(`${ahora.dia}T00:00:00`).toDateString()
  const desde = esHoy ? ahora.minuto : porFechaVerdadera ? 0 : Infinity
  return madrugadaDe(hours, (dia.getDay() + 6) % 7) <= desde
}

/** «Sábado, 16 de enero · 01:00» → «… · noche del viernes» cuando esa hora es del turno que abrió el día anterior. */
export function conLaNoche(texto: string, iso: string, hours: OperatingHours | undefined, timeZone: string, t: TFunction): string {
  if (!hours) return texto
  try {
    const ayer = new Date(`${ymdEn(Date.parse(iso), timeZone)}T12:00:00Z`)
    ayer.setUTCDate(ayer.getUTCDate() - 1)
    if (madrugadaDe(hours, ayer.getUTCDay()) <= minutos(horaDelNegocio(iso, timeZone))) return texto
    const dia = new Intl.DateTimeFormat(t('cuenta.intl'), { weekday: 'long', timeZone: 'UTC' }).format(ayer)
    return `${texto} · ${t('time.nightOf', { dia })}`
  } catch {
    return texto // fecha o zona inválida: es un adorno
  }
}
