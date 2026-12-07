/**
 * hz:ea4f509b:D2 (r13): sin respuesta, con el plazo vencido, un 5xx o un 429, no se sabe si el cambio quedó. La página no lo deduce ni
 * lo reenvía sola (como Square): la gestión relee la reserva y lo dice. Si la clienta lo repite y ya había quedado, el SERVIDOR lo frena.
 * Un 4xx (salvo el 429) sí es la respuesta del SERVIDOR y manda.
 */
export function esRespuestaDudosa(error: unknown): boolean {
  const status = (error as { status?: number } | undefined)?.status
  return !status || status >= 500 || status === 429
}
