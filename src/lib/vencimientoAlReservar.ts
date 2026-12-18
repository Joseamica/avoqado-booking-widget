/**
 * hz:79185340:D6 · «vigencia desde la primera clase»: la fecha en que vencerá el paquete si reserva ESTA clase.
 * Días `YYYY-MM-DD` en la zona del negocio (una clase a las 23:30 cuenta como ese día, no como el de UTC). El SERVIDOR es quien
 * fija la fecha al reservar; aquí sólo se avisa antes de confirmar, con la misma cuenta.
 */
import type { TFunction } from '../i18n'
import { ymdEn } from './fechas'

export type VencimientoAlReservar = { queda: string; antes: string | null }

/** `null` = compra normal (sin días desde la primera clase) o la fecha no cambia. */
export function vencimientoAlReservar(
  o: { vence: string | null; diasDesdePrimera?: number | null },
  startsAt: string,
  timeZone: string,
): VencimientoAlReservar | null {
  const dias = o.diasDesdePrimera
  if (typeof dias !== 'number') return null
  const [y, m, d] = ymdEn(Date.parse(startsAt), timeZone).split('-').map(Number)
  const queda = new Date(Date.UTC(y, m - 1, d + dias)).toISOString().slice(0, 10)
  if (!o.vence) return { queda, antes: null }
  const antes = ymdEn(Date.parse(o.vence), timeZone)
  return queda < antes ? { queda, antes } : null
}

// El día calendario es el mismo en cualquier zona: se formatea en UTC al mediodía para no correrlo.
const diaLargo = (t: TFunction, ymd: string): string => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Intl.DateTimeFormat(t('cuenta.intl'), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d, 12)))
}

/** «Tu paquete vencerá el 14 de febrero» o «… el 9 de febrero en lugar del 14 de febrero»; `null` si no hay nada que avisar. */
export function lineaDeVencimiento(
  t: TFunction,
  o: { vence: string | null; diasDesdePrimera?: number | null },
  startsAt: string | null | undefined,
  timeZone?: string,
): string | null {
  // Sin la zona del negocio (un componente suelto), la del navegador: igual que `Intl` sin `timeZone` en el resto de las fechas.
  const v = startsAt ? vencimientoAlReservar(o, startsAt, timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone) : null
  if (!v) return null
  return v.antes
    ? t('creditPacks.willExpireInstead', { date: diaLargo(t, v.queda), antes: diaLargo(t, v.antes) })
    : t('creditPacks.willExpire', { date: diaLargo(t, v.queda) })
}
