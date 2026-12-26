import { signal } from '@preact/signals'
import * as api from '../api/booking'
import { leerSesion } from '../lib/sesionDeCliente'
import { activeVenueSlug, customerCredits, epocaDe, paquetePagadoDe, tokenParaMandar } from './booking'

/**
 * hz:8c06746c:D2 (founder, 26-dic: «A»): al volver de pagar un paquete, UN encargado por página pregunta si ya llegó. A la cita le deja el
 * saldo en `customerCredits`, igual que antes; a los horarios de clases les avisa subiendo este número, y cada uno relee lo suyo.
 */
export const saldoNuevo = signal(0)

let pedidoDe: object | null = null

/**
 * Empieza a preguntar por el paquete que se acaba de pagar en `venue`; llamarla otra vez con el mismo pago no hace nada. `sigue`: las reservas
 * que preguntaron siguen puestas. Si el sitio las cambió por otras, a la cita de ésas no se le toca el saldo que ya leyó (codex r11 #1).
 */
export function pedirSaldoNuevo(venue: string, sigue: () => boolean): void {
  const pago = paquetePagadoDe(venue)
  if (!pago || pago === pedidoDe) return
  pedidoDe = pago
  // El saldo es de la cuenta: sin sesión no se pregunta, y sólo si quien vuelve es quien compró (en otra pestaña pudo entrar otra persona
  // mientras pagaba). Quien entra después ya lee su saldo al entrar.
  const token = tokenParaMandar(venue)
  if (!token || !pago.cliente || pago.cliente !== leerSesion(venue)?.customer?.id) return
  const epoca = epocaDe(venue)
  const antes = customerCredits.value?.purchases?.length ?? 0
  // El aviso de Stripe puede llegar después que ella: hasta 5 veces, cada 1.5 s, y para en cuanto hay más compras (igual que antes).
  const preguntar = async (quedan: number) => {
    try {
      const saldo = await api.getCustomerCredits(venue, {}, token)
      if (epocaDe(venue) !== epoca || !tokenParaMandar(venue, token)) return // salió o entró otra cuenta
      if (saldo.purchases.length > antes || quedan <= 1) {
        if (sigue() && activeVenueSlug.value === venue) customerCredits.value = saldo // es de toda la página: sólo si manda este negocio
        saldoNuevo.value++
        return
      }
    } catch (err: any) {
      // codex-r5 E6: con un 401 (o si la sesión de la página cambió) se acaba: no sigue ni pasa a otra sesión.
      if (err?.status === 401 || err?.data?.code === 'CUSTOMER_SESSION_CHANGED') return
    }
    if (quedan > 1) setTimeout(() => void preguntar(quedan - 1), 1500)
  }
  void preguntar(5)
}
