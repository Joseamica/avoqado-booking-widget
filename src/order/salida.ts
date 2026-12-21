// «Shake al salir de clase» (hz:a5bfc2b4:D1): ¿se le ofrece pedir algo para cuando termine su clase?
import { data, ordering, send } from './api'
import { storefront } from './events'
import { cuandoAbrimos } from './hours'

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

/** «de las 9:00», «de mañana a las 9:00», «del viernes a las 9:00» («at 9:00 AM»…): sigue a «tu salida», en la zona del negocio. */
export function cuandoSales(iso: string, timeZone: string, locale: 'es' | 'en', now: Date): string {
  const cuando = cuandoAbrimos(iso, timeZone, locale, now)
  return locale === 'es' ? `de ${cuando}`.replace('de hoy a las', 'de las').replace(/^de el /, 'del ') : cuando.replace(/^today /, '')
}
