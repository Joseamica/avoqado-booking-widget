/**
 * D679 · paquete «Ilimitado». Por dentro es un saldo de 99,999 con la marca `unlimited`; aquí vive lo que el widget enseña y
 * decide con él: cubre 1 lugar (es personal) y nunca se enseña su número.
 */
import type { TFunction } from '../i18n'
import { palabrasDelPaquete, tiposDe } from './palabras'

/** hz:58b8415a:D2: por qué el SERVIDOR dice que un saldo no paga la reserva. */
export type MotivoDelSaldo = 'VENCE_ANTES' | 'FALTAN' | 'PERSONAL' | 'YA_EN_LA_CLASE' | 'DEJA_FUERA'

type Saldo = {
  unlimited?: boolean
  remainingQuantity: number
  expiresAt?: string | null
  /** hz:79185340:D6: los saldos (Ilimitado o no) de una compra con Ilimitado desde la primera clase sólo pagan clases desde esta fecha (la calcula el SERVIDOR). */
  noAntesDe?: string | null
  /** hz:58b8415a:D2: el veredicto del SERVIDOR y la selección de la que es (lo estampa `getCustomerCredits`). */
  sirve?: boolean
  motivo?: MotivoDelSaldo
  paraHorario?: string | null
  paraLugares?: number
}

/**
 * hz:58b8415a:D2: el veredicto del SERVIDOR, sólo si es de ESTA selección (mismo horario y mismos lugares). Si no (servidor viejo,
 * respuesta de otro horario o de otras personas), `null` y se calcula aquí como antes. El servidor cobra 1 crédito por lugar.
 */
function delServidor(b: Saldo, seats: number, startsAt?: string | null, porLugar = 1): Saldo | null {
  // Con un «costo en créditos» distinto de 1 (hz:nube0000:nae68dc6) la página cuenta otra cosa: calcula aquí, como el resto (Codex r2 #1).
  if (porLugar !== 1) return null
  return typeof b.sirve === 'boolean' && !!startsAt && b.paraHorario === startsAt && b.paraLugares === seats ? b : null
}

/**
 * Un paquete que vence antes de que empiece el horario elegido (el SERVIDOR lo rechaza: `startsAt >= expiresAt`). Antes sólo el
 * Ilimitado; desde hz:cc60a312:D1 también un paquete normal.
 */
export function venceAntes(b: Saldo, startsAt?: string | null): boolean {
  return !!(b.expiresAt && startsAt && new Date(startsAt) >= new Date(b.expiresAt))
}

/**
 * hz:79185340:D6: un saldo de una compra con Ilimitado cuya vigencia empezó en una primera clase, que dejaría fuera esta clase: empieza antes de `noAntesDe`
 * (el SERVIDOR la rechaza con `CREDIT_UNLIMITED_LEAVES_OUT`). Se compara igual que `expiresAt`; la fecha nunca se calcula aquí.
 */
function dejaFuera(b: Saldo, startsAt?: string | null): boolean {
  return !!(b.noAntesDe && startsAt && new Date(startsAt) < new Date(b.noAntesDe))
}

/**
 * ¿Este saldo paga `seats` lugares del horario que empieza en `startsAt`? Un Ilimitado sólo 1, y sólo si el horario empieza
 * antes de que venza; uno normal, si le alcanzan `seats × porLugar` créditos. El mismo orden que el SERVIDOR.
 */
export function cubreLugares(b: Saldo, seats: number, porLugar = 1, startsAt?: string | null): boolean {
  const v = delServidor(b, seats, startsAt, porLugar)
  if (v) return v.sirve === true
  if (venceAntes(b, startsAt) || dejaFuera(b, startsAt)) return false
  return b.unlimited ? seats <= 1 : b.remainingQuantity >= seats * porLugar
}

/**
 * ¿Un paquete EN VENTA, comprado ahora, seguiría vigente al empezar este horario? El SERVIDOR le pone de vencimiento la entrega +
 * `validityDays × 24 h` y no lo canjea si el horario empieza en o después (hz:cc60a312:D1, Codex código r4 #1).
 */
export function alcanzaLaClase(
  pack: { validityDays?: number | null; validityStartsOnFirstClass?: boolean; llegaAlHorario?: boolean; paraHorario?: string | null },
  startsAt: string,
  ahora = Date.now(),
): boolean {
  // hz:58b8415a:D2: lo que dijo el SERVIDOR para este mismo horario manda.
  if (typeof pack.llegaAlHorario === 'boolean' && pack.paraHorario === startsAt) return pack.llegaAlHorario
  // hz:79185340:D6: sus días empiezan en la primera clase: no vence antes de ninguna clase que se compre con él.
  if (pack.validityStartsOnFirstClass) return true
  return !pack.validityDays || ahora + pack.validityDays * 24 * 60 * 60 * 1000 > Date.parse(startsAt)
}

/**
 * ¿Este saldo, con clases, no paga este horario por una razón que hay que decir? (vence antes, deja fuera otra clase del periodo, o
 * es un Ilimitado y son 2+ lugares).
 * Un normal al que no le alcanza no cuenta, aunque además venza antes: ése tiene su propio «te faltan» (Codex código r3 #4).
 */
export function noLoPaga(b: Saldo, seats: number, startsAt?: string | null, porLugar = 1): boolean {
  if (b.remainingQuantity <= 0) return false
  const v = delServidor(b, seats, startsAt, porLugar)
  if (v) return v.sirve === false && v.motivo !== 'FALTAN'
  if (b.unlimited) return venceAntes(b, startsAt) || dejaFuera(b, startsAt) || seats > 1
  // hz:79185340:D6 (Codex código r1 H2): el SERVIDOR frena con `noAntesDe` todos los saldos de la compra, también el normal.
  return (venceAntes(b, startsAt) || dejaFuera(b, startsAt)) && b.remainingQuantity >= seats * porLugar
}

/** hz:cf6cbc51:D5: ¿este renglón o saldo es para la clase? Si sirve para varias manda `covers`, que puede no traer su `productId`. */
export function cubreLaClase(x: { productId: string; covers?: { id: string }[] }, productId: string): boolean {
  return x.covers ? x.covers.some(c => c.id === productId) : x.productId === productId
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

/** hz:05efe1a4:D2: «clase», «cita» o «clase o cita», según lo que trae el paquete. */
export const reservaDe = (t: TFunction, tipos: Parameters<typeof palabrasDelPaquete>[0]): string =>
  t(`creditPacks.reserva.${palabrasDelPaquete(tipos).reserva}`)

/** hz:05efe1a4:D3: la misma palabra en plural: «clases», «citas» o «clases o citas». */
export const reservasDe = (t: TFunction, tipos: Parameters<typeof palabrasDelPaquete>[0]): string =>
  t(`creditPacks.reservas.${palabrasDelPaquete(tipos).reserva}`)

/** hz:05efe1a4:D2: los tipos de TODA una compra; `productTypes` cuenta también los saldos que esta respuesta no trae. */
export const tiposDeLaCompra = (c: { productTypes?: string[]; itemBalances: Parameters<typeof tiposDe>[0] }) =>
  c.productTypes ?? tiposDe(c.itemBalances)

/** hz:79185340:D6 · pantallas de venta: «30 días desde tu primera clase» con el interruptor; si no, «Válido por 30 días» o «Sin expiración» como hoy. */
export function textoDeVigencia(
  t: TFunction,
  pack: { validityDays?: number | null; validityStartsOnFirstClass?: boolean; items?: Parameters<typeof tiposDe>[0] },
): string {
  const days = pack.validityDays
  if (!days) return t('creditPacks.noExpiry')
  const desdePrimera = pack.validityStartsOnFirstClass === true
  const clave = desdePrimera ? (days === 1 ? 'validityFromFirstOne' : 'validityFromFirst') : days === 1 ? 'validityOne' : 'validity'
  return t(`creditPacks.${clave}`, { days, reserva: reservaDe(t, tiposDe(pack.items ?? [])) })
}

/** hz:79185340:D6 · pantallas de saldo de una compra sin estrenar (con días y sin fecha): «Empieza en tu primera clase · 30 días». */
export function textoSinEstrenar(t: TFunction, days: number, tipos: (string | null | undefined)[] = []): string {
  return t(days === 1 ? 'creditPacks.notStartedOne' : 'creditPacks.notStarted', { days, reserva: reservaDe(t, tipos) })
}

/**
 * «Ilimitado · vence el 22 de diciembre» (fecha en la zona del negocio), o «Ilimitado» si no vence. Una compra sin estrenar
 * (`diasDesdePrimera` y sin fecha, hz:79185340:D6) dice «Ilimitado · Empieza en tu primera clase · 30 días»; con fecha se pinta como siempre.
 */
export function venceEl(
  t: TFunction,
  expiresAt?: string | null,
  timeZone?: string,
  diasDesdePrimera?: number | null,
  tipos?: (string | null | undefined)[],
): string {
  if (expiresAt) return t('creditPacks.unlimitedUntil', { date: fecha(t, expiresAt, timeZone) })
  return typeof diasDesdePrimera === 'number'
    ? `${t('creditPacks.unlimited')} · ${textoSinEstrenar(t, diasDesdePrimera, tipos)}`
    : t('creditPacks.unlimited')
}

/** Por qué un paquete no paga esta reserva: vence antes del horario (normal o Ilimitado), o es un Ilimitado personal (1 lugar). */
export function avisoDelPaquete(t: TFunction, b: Saldo & Parameters<typeof tiposDe>[0][number], startsAt?: string | null, timeZone?: string): string {
  // hz:58b8415a:D2: si el SERVIDOR ya dijo por qué (para este horario), se dice eso.
  const motivo = b.sirve === false && b.paraHorario === startsAt ? b.motivo : undefined
  if (motivo === 'YA_EN_LA_CLASE') return t('creditPacks.unlimitedAlreadyInClass')
  if (motivo === 'PERSONAL') return t('creditPacks.unlimitedOneSeat')
  // hz:79185340:D6: el SERVIDOR (o la fecha `noAntesDe` del saldo) dice que su Ilimitado ya no cubre una clase tan temprana.
  if (b.noAntesDe && (motivo === 'DEJA_FUERA' || (motivo !== 'VENCE_ANTES' && !venceAntes(b, startsAt) && dejaFuera(b, startsAt)))) {
    return t('creditPacks.unlimitedLeavesOut', { date: fecha(t, b.noAntesDe, timeZone), reservas: reservasDe(t, tiposDe([b])) })
  }
  if (motivo !== 'VENCE_ANTES' && !venceAntes(b, startsAt)) return t('creditPacks.unlimitedOneSeat')
  const date = fecha(t, b.expiresAt!, timeZone)
  return b.unlimited ? t('creditPacks.unlimitedExpiresBefore', { date }) : t('creditPacks.packExpiresBefore', { date })
}

/**
 * hz:58b8415a:D2 (Codex r1 #6): ¿comprar este paquete deja reservar ESTE servicio, estas personas, este horario? Trae el servicio,
 * le alcanzan los lugares (un Ilimitado, 1) y sigue vigente al empezar. Lo del SERVIDOR para la misma selección manda.
 */
export function paqueteSirveParaLaReserva(
  pack: {
    validityDays?: number | null
    validityStartsOnFirstClass?: boolean
    items: { productId: string; covers?: { id: string }[]; quantity: number; unlimited?: boolean }[]
    llegaAlHorario?: boolean
    sirveParaLaReserva?: boolean
    paraHorario?: string | null
    paraLugares?: number
    paraProducto?: string
  },
  r: { productId: string; seats: number; startsAt?: string | null },
): boolean {
  if (typeof pack.sirveParaLaReserva === 'boolean' && pack.paraHorario === r.startsAt && pack.paraLugares === r.seats && pack.paraProducto === r.productId) {
    return pack.sirveParaLaReserva
  }
  const renglon = pack.items.find(i => cubreLaClase(i, r.productId))
  if (!renglon) return false
  if (renglon.unlimited ? r.seats > 1 : renglon.quantity < r.seats) return false
  return !r.startsAt || alcanzaLaClase(pack, r.startsAt)
}
