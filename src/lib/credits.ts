/**
 * D679 · paquete «Ilimitado». Por dentro es un saldo de 99,999 con la marca `unlimited`; aquí vive lo que el widget enseña y
 * decide con él: cubre 1 lugar (es personal) y nunca se enseña su número.
 */
import type { TFunction } from '../i18n'

type Saldo = { unlimited?: boolean; remainingQuantity: number; expiresAt?: string | null }

/**
 * Un paquete que vence antes de que empiece el horario elegido (el SERVIDOR lo rechaza: `startsAt >= expiresAt`). Antes sólo el
 * Ilimitado; desde hz:cc60a312:D1 también un paquete normal.
 */
export function venceAntes(b: Saldo, startsAt?: string | null): boolean {
  return !!(b.expiresAt && startsAt && new Date(startsAt) >= new Date(b.expiresAt))
}

/**
 * ¿Este saldo paga `seats` lugares del horario que empieza en `startsAt`? Un Ilimitado sólo 1, y sólo si el horario empieza
 * antes de que venza; uno normal, si le alcanzan `seats × porLugar` créditos. El mismo orden que el SERVIDOR.
 */
export function cubreLugares(b: Saldo, seats: number, porLugar = 1, startsAt?: string | null): boolean {
  if (venceAntes(b, startsAt)) return false
  return b.unlimited ? seats <= 1 : b.remainingQuantity >= seats * porLugar
}

/**
 * ¿Un paquete EN VENTA, comprado ahora, seguiría vigente al empezar este horario? El SERVIDOR le pone de vencimiento la entrega +
 * `validityDays × 24 h` y no lo canjea si el horario empieza en o después (hz:cc60a312:D1, Codex código r4 #1).
 */
export function alcanzaLaClase(pack: { validityDays?: number | null }, startsAt: string, ahora = Date.now()): boolean {
  return !pack.validityDays || ahora + pack.validityDays * 24 * 60 * 60 * 1000 > Date.parse(startsAt)
}

/**
 * ¿Este saldo, con clases, no paga este horario por una razón que hay que decir? (vence antes, o es un Ilimitado y son 2+ lugares).
 * Un normal al que no le alcanza no cuenta, aunque además venza antes: ése tiene su propio «te faltan» (Codex código r3 #4).
 */
export function noLoPaga(b: Saldo, seats: number, startsAt?: string | null, porLugar = 1): boolean {
  if (b.remainingQuantity <= 0) return false
  if (b.unlimited) return venceAntes(b, startsAt) || seats > 1
  return venceAntes(b, startsAt) && b.remainingQuantity >= seats * porLugar
}

/** Sesiones que trae un paquete en venta; con un renglón Ilimitado, `'ilimitado'` (nunca 99,999). */
export function totalDeSesiones(items: { quantity: number; unlimited?: boolean }[]): number | 'ilimitado' {
  return items.some(i => i.unlimited) ? 'ilimitado' : items.reduce((sum, i) => sum + i.quantity, 0)
}

/** Créditos que le quedan, sólo de los saldos normales. */
export function saldoRestante(balances: Saldo[]): number {
  return balances.reduce((sum, b) => sum + (b.unlimited ? 0 : b.remainingQuantity), 0)
}

export function hayIlimitado(purchases: { itemBalances: { unlimited?: boolean }[] }[]): boolean {
  return purchases.some(p => p.itemBalances.some(b => b.unlimited))
}

const fecha = (t: TFunction, iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat(t('cuenta.intl'), { day: 'numeric', month: 'long', timeZone }).format(new Date(iso))

/** «Ilimitado · vence el 22 de diciembre» (fecha en la zona del negocio), o «Ilimitado» si no vence. */
export function venceEl(t: TFunction, expiresAt?: string | null, timeZone?: string): string {
  return expiresAt ? t('creditPacks.unlimitedUntil', { date: fecha(t, expiresAt, timeZone) }) : t('creditPacks.unlimited')
}

/** Por qué un paquete no paga esta reserva: vence antes del horario (normal o Ilimitado), o es un Ilimitado personal (1 lugar). */
export function avisoDelPaquete(t: TFunction, b: Saldo, startsAt?: string | null, timeZone?: string): string {
  if (!venceAntes(b, startsAt)) return t('creditPacks.unlimitedOneSeat')
  const date = fecha(t, b.expiresAt!, timeZone)
  return b.unlimited ? t('creditPacks.unlimitedExpiresBefore', { date }) : t('creditPacks.packExpiresBefore', { date })
}
