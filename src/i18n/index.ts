import type enCatalog from './en.json'
import en from './en.json'
import es from './es.json'
import { textosDelGiro } from './giros'

type Catalog = typeof enCatalog

const catalogs: Record<'en' | 'es', Catalog> = { en, es }

export type TFunction = (key: string, vars?: Record<string, string | number>) => string

/**
 * hz:3b3000c9:D1: el giro del negocio de la página (`Venue.type`): fuera de un estudio de ejercicio, los textos de clases no dicen «coach»
 * ni «estudio». Lo pone `venueInfo` al cargar el negocio; uno por página, igual que el idioma de abajo.
 */
let giroDeLaPagina: string | undefined
export const fijarGiro = (giro: string | undefined) => { giroDeLaPagina = giro }

export function createT(locale: 'en' | 'es', giro = giroDeLaPagina): TFunction {
  const catalog = catalogs[locale] ?? catalogs.es
  const delGiro = textosDelGiro(locale, giro)
  return function t(key: string, vars?: Record<string, string | number>): string {
    const parts = key.split('.')
    let val: any = catalog
    for (const part of parts) {
      val = val?.[part]
    }
    val = delGiro[key] ?? val
    if (typeof val !== 'string') return key
    if (!vars) return val
    return Object.entries(vars).reduce(
      (s, [k, v]) => s.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v)),
      val,
    )
  }
}

/**
 * El idioma de la página, para el texto que nace sin una pantalla que traiga su `t` (el cliente HTTP). Lo pone cada elemento al pintarse.
 * ponytail: uno por página, como el resto del estado; con dos widgets en idiomas distintos manda el último que se pintó.
 */
let idioma: 'en' | 'es' = 'es'
export const fijarIdioma = (locale: 'en' | 'es') => { idioma = locale }
export const idiomaDeFechas = () => (idioma === 'en' ? 'en-US' : 'es-MX')
export const tDeLaPagina: TFunction = (key, vars) => createT(idioma)(key, vars)
