import type { OrderT } from '../i18n'
import type { PackContents } from '../types'
import { listaDeNombres, palabrasDelPaquete } from '../../lib/palabras'

/** Las opciones de un renglón en una línea («Mediano, Chipotle Mayo ×2»: la cantidad sólo si pasa de 1). El carrito y el seguimiento. */
export const optionsText = (modifiers: { name: string; quantity: number }[]): string =>
  modifiers.map(m => (m.quantity > 1 ? `${m.name} ×${m.quantity}` : m.name)).join(', ')

/** Lo que trae un paquete en una línea («10 sesiones · vigencia de 30 días»), de la cotización; '' si el SERVIDOR no lo manda. */
export function packContentsText(t: OrderT, c: PackContents | undefined, locale: string): string {
  if (!c) return ''
  const n = c.sessions
  const sesiones = n ? t(n === 1 ? 'cart.packContents.sessionsOne' : 'cart.packContents.sessions', { n }) : ''
  const trae = !c.unlimited ? sesiones : sesiones ? t('cart.packContents.mixed', { sesiones }) : t('cart.packContents.unlimited')
  const d = c.validityDays
  // hz:79185340:D6: con el interruptor los días empiezan en la primera clase: «30 días desde tu primera clase».
  const desdePrimera = c.startsOnFirstClass === true && !!d
  const clave = desdePrimera ? (d === 1 ? 'validityFromFirstOne' : 'validityFromFirst') : d === 1 ? 'validityOne' : 'validity'
  const vigencia = d === null ? t('cart.packContents.noExpiry') : t(`cart.packContents.${clave}`, { n: d, reserva: t(`cart.packContents.reserva.${palabrasDelPaquete(c.productTypes ?? []).reserva}`) })
  const para = c.goodFor ? t('cart.packContents.goodFor', { clases: listaDeNombres(c.goodFor, locale) }) : ''
  return [trae, para, vigencia].filter(Boolean).join(' · ')
}
