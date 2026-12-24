import { hastaCuando } from './hours'
import type { SalidaDisponible } from './salida'
import type { SalidaDeLaTienda } from './store'
import type { CreateOrderBody, PaymentMode, StoreInfo } from './types'
import type { TFunction } from '../i18n'
import type { PagadoAlLlegar } from '../types'

/** Tienda no abierta y el SERVIDOR permite pedir para pagar al llegar. */
export const esAlLlegar = (info: StoreInfo | null): boolean => !!info && info.status !== 'OPEN' && info.alLlegar?.permitido === true

export const puedePedir = (info: StoreInfo | null): boolean => info?.status === 'OPEN' || esAlLlegar(info)

/** Nunca `'AHORA'`: un pedido de día lleva el mismo cuerpo (y la misma huella de llave) que antes. */
export const modalidadDe = (info: StoreInfo | null): 'AL_LLEGAR' | undefined => (esAlLlegar(info) ? 'AL_LLEGAR' : undefined)

/**
 * hz:be9ff982:D1: la tarjeta «al llegar» que se ofrece ahora, o `null`. Con la tienda abierta, sólo si no hay tarjeta de ahora; cerrada, una caja
 * prendida (`cardOnline`) no cambia nada.
 */
export const tarjetaAlLlegar = (info: StoreInfo | null): NonNullable<StoreInfo['tarjetaAlLlegar']> | null =>
  (info?.status === 'OPEN' ? !info.paymentModes?.cardOnline : esAlLlegar(info)) ? info?.tarjetaAlLlegar ?? null : null

/** Se puede pagar en línea: con la tarjeta de ahora o con la de «al llegar». */
export const pagaEnLinea = (info: StoreInfo | null): boolean =>
  !!tarjetaAlLlegar(info) || (!esAlLlegar(info) && !!info?.paymentModes?.cardOnline)

/** …y sólo así: no hay pago en caja («Nadie» siempre lo tiene). */
export const soloTarjeta = (info: StoreInfo | null): boolean =>
  pagaEnLinea(info) && info?.requiresAcceptance !== false && !info?.paymentModes?.payAtPickup

/** Depende del medio, no sólo de la tienda: abierta y sin caja que conteste, en caja es un pedido de ahora y con tarjeta es «al llegar». */
export function camposDeModalidad(
  info: StoreInfo | null, medio: PaymentMode = 'PAY_AT_PICKUP',
): Pick<CreateOrderBody, 'modalidad' | 'abrimosVisto' | 'valeHastaVisto'> {
  const al = medio === 'CARD_ONLINE' ? tarjetaAlLlegar(info) : esAlLlegar(info) ? info!.alLlegar : null
  return al?.valeHasta ? { modalidad: 'AL_LLEGAR', abrimosVisto: al.abrimos, valeHastaVisto: al.valeHasta } : {}
}

/**
 * hz:a5bfc2b4:D1: la tienda vista desde la salida de una clase es la de «al llegar», esté ahora abierta, cerrada o en pausa: la carta, el
 * carrito, los datos y el envío son los de ese camino. Si todavía se puede pedir lo dice `oferta`, nunca /info.
 */
export const infoParaSalida = (info: StoreInfo, oferta: SalidaDisponible | null): StoreInfo => ({
  ...info,
  status: 'CLOSED', reason: null, pausedUntil: null, closesAt: null, paymentModes: { payAtPickup: true }, tarjetaAlLlegar: null,
  alLlegar: oferta?.permitido ? { permitido: true, abrimos: null, valeHasta: oferta.cierre } : { permitido: false, abrimos: null, valeHasta: null },
})

/** Lo que manda un pedido para la salida: su reserva y la hora que la clienta VE en el toque (si ya es otra, el SERVIDOR no lo guarda). */
export function camposDeSalida({ codigo, oferta }: SalidaDeLaTienda): Pick<CreateOrderBody, 'modalidad' | 'salidaCodigo' | 'salidaVista'> {
  if (!oferta.value?.permitido) throw new Error('camposDeSalida sin una salida que se pueda pedir')
  return { modalidad: 'AL_LLEGAR', salidaCodigo: codigo, salidaVista: oferta.value.salida }
}

/** A quién le pide su devolución: «Flautas al 55 1234 5678», o sólo el negocio si no hay teléfono. */
export const aQuien = (t: TFunction, negocio: string, telefono?: string | null): string =>
  telefono ? t('alLlegar.quien', { negocio, telefono }) : negocio

/**
 * hz:be9ff982:D1: lo que se dice de un pedido que todavía no se prepara, IGUAL en su seguimiento (`titulo` y `detalle`) y en «Mi cuenta» (`linea`);
 * `null` si no espera nada. Manda `pagado`, nunca el estado de la tarjeta: sin confirmar no se dice pagado, vencido ni que no se cobró. «Venció» y
 * «pide tu devolución» sólo los dice el SERVIDOR (`vencido`): si aquí ya pasó la hora y él no lo ha dicho (sin red, o un teléfono adelantado), va
 * `PASO_LA_HORA`. Antes de llamarla, quien pinta ya vio que no hay devolución (gana siempre) ni es para la salida de una clase (tiene su hora).
 */
export function textoDeEspera(
  t: TFunction, { alLlegar: al, enEspera }: { alLlegar?: PagadoAlLlegar; enEspera?: true },
  { negocio, telefono, tz, locale, ahora }: { negocio: string; telefono?: string | null; tz: string; locale: 'es' | 'en'; ahora: Date },
) {
  const estado = al
    ? !al.pagado ? 'CONFIRMANDO' : al.vencido ? 'VENCIDO' : ahora.getTime() >= Date.parse(al.valeHasta) ? 'PASO_LA_HORA' : 'AL_LLEGAR'
    : enEspera ? 'SIN_HORA' : null
  if (!estado) return null
  const vars = { quien: aQuien(t, negocio, telefono), hasta: al ? hastaCuando(al.valeHasta, tz, locale, ahora) : '' }
  const dice = (k: string) => t(`alLlegar.espera.${estado}.${k}`, vars)
  return { estado, titulo: dice('titulo'), detalle: dice('detalle'), linea: dice('linea') } as const
}
