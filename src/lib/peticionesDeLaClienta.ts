/**
 * hz:cf6cbc51:D7 — Lo que la clienta escribió en «Peticiones especiales», sin la nota interna que el SERVIDOR viejo le pegaba
 * al final para el negocio («[PAY-AT-VENUE] Cliente debe $X al llegar…», unida con « • »). El SERVIDOR ya no la escribe ahí,
 * pero las reservas que ya existen la traen. Si sólo queda la nota (o nada), devuelve null y no se pinta el bloque.
 */
export function peticionesDeLaClienta(texto: string | null | undefined): string | null {
  const limpio = (texto ?? '')
    .split(' • ')
    .filter(parte => !parte.trim().startsWith('[PAY-AT-VENUE]'))
    .join(' • ')
    .trim()
  return limpio || null
}
