// «Shake al salir de clase» (hz:a5bfc2b4:D1): ¿se le ofrece pedir algo para cuando termine su clase?
import { data, ordering, send } from './api'
import { storefront } from './events'
import { cuandoAbrimos } from './hours'
import type { TFunction } from '../i18n'
import type { SalidaDePedido } from '../types'

/** Lo que contesta `GET …/ordering/salida/:codigo`. `trackingToken` y `folio`, sólo con `YA_PEDISTE`: su propio pedido. */
export type SalidaDisponible =
  | { permitido: true; clase: string; /** ISO */ salida: string; /** ISO */ cierre: string; libres: number }
  | {
      permitido: false
      motivo: 'NO_ES_TUYA' | 'NO_SE_OFRECE' | 'TARDE' | 'LEJOS' | 'BARRA_CERRADA' | 'LLENO' | 'YA_PEDISTE'
      trackingToken?: string
      folio?: string
    }

/**
 * `codigo` = el `confirmationCode` de su reserva. Va sin `sesion` a propósito: sólo es para ofrecer, así que un 401 no le cierra la sesión
 * (con «¡Tu lugar está apartado!» a la vista, se la cambiaría por «No pudimos confirmar tu reserva»).
 */
export const getSalida = (slug: string, codigo: string, token: string) =>
  data(send<{ data: SalidaDisponible }>(`${ordering(slug)}/salida/${encodeURIComponent(codigo)}`, { headers: { Authorization: `Bearer ${token}` } }))

/** La tienda del negocio, para pedir para la salida de esa reserva. */
export const ligaDeSalida = (slug: string, codigo: string): string =>
  `${storefront()}/${encodeURIComponent(slug)}?salida=${encodeURIComponent(codigo)}`

/**
 * La tienda abierta con esa liga: el código de su reserva. Sólo en la página de la tienda (la misma regla de `public/index.html`): pegada en
 * el sitio de un negocio, `?salida=` puede ser de otra cosa.
 */
export function modoDeSalida(url: URL): string | null {
  const esLaTienda = url.hostname.startsWith('pedidos.')
    || (['localhost', '127.0.0.1'].includes(url.hostname) && url.searchParams.get('app') === 'order')
  return (esLaTienda && url.searchParams.get('salida')?.trim()) || null
}

/** Esta misma página en la carta de esa salida: sin el seguimiento del pedido (`/pedido/…`) y con lo demás como estaba (el idioma…). */
export function urlDeSalida(codigo: string): URL {
  const url = new URL(window.location.href)
  url.pathname = url.pathname.replace(/^(\/[^/]+)\/pedido\/.*$/, '$1')
  url.searchParams.set('salida', codigo)
  return url
}

// La hora con que llenó su carrito, guardada con él (`ambito`): si su clase cambia con la página cerrada o al recargar, también se le dice.
const horaKey = (ambito: string) => `avq_order_hora:${ambito}`
export function horaVista(ambito: string): string | null {
  try {
    return sessionStorage.getItem(horaKey(ambito))
  } catch {
    return null
  }
}
export function guardarHoraVista(ambito: string, iso: string): void {
  try {
    sessionStorage.setItem(horaKey(ambito), iso)
  } catch {
    /* sin almacenamiento tampoco hay carrito que sobreviva */
  }
}

/** «a las 9:00», «mañana a las 9:00», «el viernes a las 9:00» («at 9:00 AM»…), en la zona del negocio. */
export const aQueHora = (iso: string, timeZone: string, locale: 'es' | 'en', now: Date): string =>
  cuandoAbrimos(iso, timeZone, locale, now).replace(/^(hoy|today) /, '')

/** Lo mismo después de «tu salida»: «de las 9:00», «de mañana a las 9:00», «del viernes a las 9:00». */
export function cuandoSales(iso: string, timeZone: string, locale: 'es' | 'en', now: Date): string {
  const hora = aQueHora(iso, timeZone, locale, now)
  return locale === 'es' ? `de ${hora}`.replace(/^de a las /, 'de las ').replace(/^de el /, 'del ') : hora
}

/** Lo que lee mientras su pedido, ya pagado, espera: para cuándo lo tiene o, si hay un motivo, qué hacer. Con uno desconocido no se promete hora. */
export const lineaDeEspera = (t: TFunction, { hora, motivo }: SalidaDePedido, timeZone: string, locale: 'es' | 'en', now: Date): string =>
  motivo ? t(`salida.espera.${motivo === 'CLASE_CANCELADA' || motivo === 'BARRA_CERRADA' ? motivo : 'otro'}`)
    : t('salida.espera.listo', { cuando: aQueHora(hora, timeZone, locale, now) })
