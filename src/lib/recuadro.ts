// hz:a71fa74a:D12: dentro de un recuadro (iframe) en el sitio de otro no se puede pagar (Stripe no abre ahí) ni guardar quién es la
// clienta. Por eso ahí sólo elige, y lo demás sigue en la página del negocio, en otra pestaña (como Square y OpenTable).

/**
 * La vista previa del panel también es un recuadro, pero enseña la página tal cual: no cuenta. Se pregunta por la página de arriba:
 * `referrer` deja de ser el panel en cuanto se toca una liga ahí dentro (sólo es el respaldo del navegador que no dice la de arriba).
 */
export const enRecuadro = () =>
  window.self !== window.top
  && !/^https:\/\/([\w-]+\.)*dashboard(v2)?\.avoqado\.io(\/|$)/.test(window.location.ancestorOrigins?.[0] ?? document.referrer)

let abiertaEn = 0

/**
 * Abre `ruta` de la página del negocio en otra pestaña o, si el sitio no deja, en la misma. Va dentro del toque: después, el navegador
 * ya no lo permite. `false`: no es un recuadro, o el sitio no deja ninguna de las dos; se sigue adentro, como siempre.
 */
export function abrirSuPagina(slug: string, ruta: string, locale: string, sitio = 'https://book.avoqado.io'): boolean {
  if (!enRecuadro()) return false
  if (Math.abs(Date.now() - abiertaEn) < 1000) return true // doble toque: una sola pestaña
  const url = new URL(`${sitio}/${slug}${ruta}`) // el slug tal cual: la página propia lo trae ya codificado («derm%C3%A9dica»)
  if (locale !== 'es') url.searchParams.set('locale', locale)
  try {
    if (!window.open(url.href, '_blank')) window.top!.location.href = url.href
  } catch {
    return false
  }
  abiertaEn = Date.now()
  return true
}
