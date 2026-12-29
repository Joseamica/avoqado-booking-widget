import type { LayoutConfig } from '../types'

/**
 * Los lugares guardados en una reserva, con el número que la clienta ve en el mapa. Un id interno («r3c3») nunca se enseña: si el lugar ya
 * no está en el mapa se omite y, sin mapa, sólo pasa lo que ya es un número.
 */
export function numerosDeLugares(spotIds: string[], mapa?: LayoutConfig | null): string[] {
  return spotIds.flatMap(id => (mapa ? mapa.spots.find(s => s.id === id)?.label : /^\d+$/.test(id) && id) || [])
}
