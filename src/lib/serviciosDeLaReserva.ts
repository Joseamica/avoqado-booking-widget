type ConServicios = { services?: { name: string }[]; product: { name: string } | null }

/** hz:3b3000c9:D2 (y D5, «Mi cuenta»): los nombres de lo reservado, en su orden. `product` es sólo el primero; un SERVIDOR anterior no manda `services`. */
export function serviciosDeLaReserva({ services, product }: ConServicios): string[] {
  if (services?.length) return services.map(s => s.name)
  return product ? [product.name] : []
}
