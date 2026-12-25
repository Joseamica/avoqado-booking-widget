import { useEffect, useState } from 'preact/hooks'
import type { WidgetProps } from '../types'

// hz:dfe25992:D19: el widget no pinta fondo (toma el del sitio), así que con «auto» la letra se elige por ESE fondo. Antes se elegía por
// el modo del aparato: en un sitio blanco, con el teléfono en oscuro, salían letras blancas sobre blanco.

/** Un color ya calculado por el navegador ⇒ [r, g, b, opacidad], de 0 a 1. De `lab()`, `oklch()` y parientes basta el gris de su misma luz. */
function leerColor(color: string): number[] {
  const m = /^([a-z]+)\((?:[a-z][\w-]* )?(.+)\)$/.exec(color)
  if (!m) return [0, 0, 0, 0]
  const [x, y, z, a = 1] = m[2].split(/[\s,/]+/).map(n => parseFloat(n) || 0)
  if (m[1].startsWith('rgb')) return [x / 255, y / 255, z / 255, a]
  if (m[1] === 'color') return [x, y, z, a]
  const luz = m[1].startsWith('ok') ? x ** 3 : ((x + 16) / 116) ** 3
  const gris = luz ** (1 / 2.2)
  return [gris, gris, gris, a]
}

/** Claro u oscuro según lo que se ve detrás de `host`: sube (cruzando shadow roots) sumando fondos hasta uno que tape. */
function temaDelFondo(host: HTMLElement): 'light' | 'dark' {
  const suma = [0, 0, 0]
  let falta = 1
  const sumar = (color: string) => {
    const [r, g, b, a] = leerColor(color)
    ;[r, g, b].forEach((c, i) => { suma[i] += falta * a * c })
    falta *= 1 - a
  }
  for (let e: any = host; e && falta > 0.01; e = e.assignedSlot ?? e.parentNode ?? e.host) {
    if (!(e instanceof Element)) continue
    const { backgroundColor, backgroundImage } = getComputedStyle(e)
    sumar(backgroundColor)
    // Una foto o un degradado sin color debajo no se puede leer: ahí, como antes, decide el modo del aparato.
    if (falta > 0.01 && backgroundImage && backgroundImage !== 'none')
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  // Nadie lo tapó: se ve la hoja del navegador (blanca, o casi negra si el sitio acepta el modo oscuro sin pintar fondo). La dice
  // `column-rule-color: Canvas` de shared-styles.
  sumar(getComputedStyle(host).columnRuleColor)
  sumar('rgb(255, 255, 255)')
  const [r, g, b] = suma.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  // 0.19: la luz en la que la letra oscura (#111827) y la clara (#f8fafc) se leen igual.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.19 ? 'dark' : 'light'
}

/** El tema con el que se pinta. `light` y `dark` no se tocan; «auto» sigue al fondo real mientras el widget esté pegado. */
export function useTema(tema: WidgetProps['theme'], host: HTMLElement): WidgetProps['theme'] {
  const [delFondo, setDelFondo] = useState(() => temaDelFondo(host))
  useEffect(() => {
    if (tema !== 'auto') return
    const mirar = () => setDelFondo(temaDelFondo(host))
    mirar()
    // ponytail: se revisa cada medio segundo. No hay evento de «cambió el fondo», y el sitio lo cambia de muchas formas: con el modo del
    // aparato, con un botón suyo, con una transición o al terminar de cargar.
    const id = setInterval(mirar, 500)
    return () => clearInterval(id)
  }, [tema, host])
  return tema === 'auto' ? delFondo : tema
}
