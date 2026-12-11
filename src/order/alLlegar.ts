import type { CreateOrderBody, StoreInfo } from './types'

/** Tienda no abierta y el SERVIDOR permite pedir para pagar al llegar. */
export const esAlLlegar = (info: StoreInfo | null): boolean => !!info && info.status !== 'OPEN' && info.alLlegar?.permitido === true

export const puedePedir = (info: StoreInfo | null): boolean => info?.status === 'OPEN' || esAlLlegar(info)

/** Nunca `'AHORA'`: un pedido de día lleva el mismo cuerpo (y la misma huella de llave) que antes. */
export const modalidadDe = (info: StoreInfo | null): 'AL_LLEGAR' | undefined => (esAlLlegar(info) ? 'AL_LLEGAR' : undefined)

export function camposDeModalidad(info: StoreInfo | null): Pick<CreateOrderBody, 'modalidad' | 'abrimosVisto' | 'valeHastaVisto'> {
  const al = info?.alLlegar
  if (modalidadDe(info) !== 'AL_LLEGAR' || !al?.permitido) return {}
  return { modalidad: 'AL_LLEGAR', abrimosVisto: al.abrimos, valeHastaVisto: al.valeHasta }
}
