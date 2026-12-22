import type { SalidaDisponible } from './salida'
import type { OrderStore, SalidaDeLaTienda } from './store'
import type { CreateOrderBody, StoreInfo } from './types'

/** Tienda no abierta y el SERVIDOR permite pedir para pagar al llegar. */
export const esAlLlegar = (info: StoreInfo | null): boolean => !!info && info.status !== 'OPEN' && info.alLlegar?.permitido === true

/**
 * «Nadie» confirma y se paga en caja ahora: «Tus datos» sólo pide nombre y nota. Al llegar o para una salida pide lo de «Mi equipo», y la nota va
 * en el carrito: las dos pantallas preguntan aquí, para que nunca falte ni salga dos veces.
 */
export const esNadie = ({ info: { value: info }, salida }: Pick<OrderStore, 'info' | 'salida'>): boolean =>
  info?.requiresAcceptance === false && !salida && !esAlLlegar(info)

export const puedePedir = (info: StoreInfo | null): boolean => info?.status === 'OPEN' || esAlLlegar(info)

/** Nunca `'AHORA'`: un pedido de día lleva el mismo cuerpo (y la misma huella de llave) que antes. */
export const modalidadDe = (info: StoreInfo | null): 'AL_LLEGAR' | undefined => (esAlLlegar(info) ? 'AL_LLEGAR' : undefined)

export function camposDeModalidad(info: StoreInfo | null): Pick<CreateOrderBody, 'modalidad' | 'abrimosVisto' | 'valeHastaVisto'> {
  const al = info?.alLlegar
  if (modalidadDe(info) !== 'AL_LLEGAR' || !al?.permitido) return {}
  return { modalidad: 'AL_LLEGAR', abrimosVisto: al.abrimos, valeHastaVisto: al.valeHasta }
}

/**
 * hz:a5bfc2b4:D1: la tienda vista desde la salida de una clase es la de «al llegar», esté ahora abierta, cerrada o en pausa: la carta, el
 * carrito, los datos y el envío son los de ese camino. Si todavía se puede pedir lo dice `oferta`, nunca /info.
 */
export const infoParaSalida = (info: StoreInfo, oferta: SalidaDisponible | null): StoreInfo => ({
  ...info,
  status: 'CLOSED', reason: null, pausedUntil: null, closesAt: null, paymentModes: { payAtPickup: true },
  alLlegar: oferta?.permitido ? { permitido: true, abrimos: null, valeHasta: oferta.cierre } : { permitido: false, abrimos: null, valeHasta: null },
})

/** Lo que manda un pedido para la salida: su reserva y la hora que la clienta VE en el toque (si ya es otra, el SERVIDOR no lo guarda). */
export function camposDeSalida({ codigo, oferta }: SalidaDeLaTienda): Pick<CreateOrderBody, 'modalidad' | 'salidaCodigo' | 'salidaVista'> {
  if (!oferta.value?.permitido) throw new Error('camposDeSalida sin una salida que se pueda pedir')
  return { modalidad: 'AL_LLEGAR', salidaCodigo: codigo, salidaVista: oferta.value.salida }
}
