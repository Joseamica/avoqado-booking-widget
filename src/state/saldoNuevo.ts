import { signal } from '@preact/signals'
import * as api from '../api/booking'
import { leerSesion } from '../lib/sesionDeCliente'
import { epocaDe, paquetePagadoDe, tokenParaMandar } from './booking'

/**
 * hz:8c06746c:D2 (founder, 26-dic: «A»): al volver de pagar un paquete, UN encargado por página pregunta si ya llegó y sólo avisa: sube este
 * número. Cada quien relee lo suyo (el horario, sus clases; la cita, su saldo filtrado por servicio). Antes cada horario preguntaba y escribía
 * el mismo dato, y una respuesta atrasada pisaba la de otro (codex r3 a r7).
 */
export const saldoNuevo = signal(0)

const INTENTOS = 5
let pedidoDe: object | null = null

/** Empieza a preguntar por el paquete que se acaba de pagar en `venue`; llamarla otra vez con el mismo pago no hace nada. */
export function pedirSaldoNuevo(venue: string): void {
  const pago = paquetePagadoDe(venue)
  if (!pago || pago === pedidoDe) return
  // El saldo es de la cuenta: sin sesión no se pregunta, y sólo si quien vuelve es quien compró (en otra pestaña pudo entrar otra persona
  // mientras pagaba). Si la sesión llega después, se pregunta entonces.
  const token = tokenParaMandar(venue)
  if (!token || !pago.cliente || pago.cliente !== leerSesion(venue)?.customer?.id) return
  pedidoDe = pago
  const epoca = epocaDe(venue)
  let antes = '[]' // sin compras todavía no hay nada que avisar
  const preguntar = async (quedan: number) => {
    try {
      const ahora = JSON.stringify((await api.getCustomerCredits(venue, {}, token)).purchases)
      if (epocaDe(venue) !== epoca || !tokenParaMandar(venue, token)) return // salió o entró otra cuenta
      if (ahora !== antes) saldoNuevo.value++
      antes = ahora
    } catch (err: any) {
      // codex-r5 E6: con un 401 (o si la sesión de la página cambió) se acaba: no sigue ni pasa a otra sesión.
      if (err?.status === 401 || err?.data?.code === 'CUSTOMER_SESSION_CHANGED') return
    }
    // Siempre los 5: que haya compras no dice que ya llegó ésta (pudo traer otras de antes).
    if (quedan > 1) setTimeout(() => void preguntar(quedan - 1), 1500)
  }
  void preguntar(INTENTOS)
}
