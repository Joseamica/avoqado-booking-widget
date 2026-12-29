import type { PublicReservationDetail } from '../types'

/** hz:3b3000c9:D2: los nombres de lo reservado, en su orden. `product` es sólo el primero; un SERVIDOR anterior no manda `services`. */
export function serviciosDeLaReserva({ services, product }: PublicReservationDetail): string[] {
  if (services?.length) return services.map(s => s.name)
  return product ? [product.name] : []
}
