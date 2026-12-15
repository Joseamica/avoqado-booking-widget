import type { OrderT } from '../i18n'
import type { PackContents } from '../types'

/** Las opciones de un renglón en una línea («Mediano, Chipotle Mayo ×2»: la cantidad sólo si pasa de 1). El carrito y el seguimiento. */
export const optionsText = (modifiers: { name: string; quantity: number }[]): string =>
  modifiers.map(m => (m.quantity > 1 ? `${m.name} ×${m.quantity}` : m.name)).join(', ')

/** Lo que trae un paquete en una línea («10 sesiones · vigencia de 30 días»), de la cotización; '' si el SERVIDOR no lo manda. */
export function packContentsText(t: OrderT, c: PackContents | undefined): string {
  if (!c) return ''
  const n = c.sessions
  const sesiones = n ? t(n === 1 ? 'cart.packContents.sessionsOne' : 'cart.packContents.sessions', { n }) : ''
  const trae = !c.unlimited ? sesiones : sesiones ? t('cart.packContents.mixed', { sesiones }) : t('cart.packContents.unlimited')
  const d = c.validityDays
  const vigencia = d === null ? t('cart.packContents.noExpiry') : t(d === 1 ? 'cart.packContents.validityOne' : 'cart.packContents.validity', { n: d })
  return [trae, vigencia].filter(Boolean).join(' · ')
}
