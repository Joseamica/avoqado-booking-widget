import { useEffect, useRef, useState } from 'preact/hooks'
import { enElNegocio } from '../lib/noche'

/** Si la medianoche del negocio llega con la página abierta, vuelve a pintar y avisa una vez (hz:dfe25992:D33). Al abrir no avisa. */
export function useCambioDeDia(timeZone: string | undefined, alCambiar?: () => void): void {
  const [, pinta] = useState(0)
  const aviso = useRef(alCambiar)
  aviso.current = alCambiar
  useEffect(() => {
    if (!timeZone) return
    const hoy = () => enElNegocio(new Date(), timeZone).dia
    let dia = hoy()
    const id = setInterval(() => {
      const ahora = hoy()
      if (ahora === dia) return
      dia = ahora
      pinta(n => n + 1)
      aviso.current?.()
    }, 30_000)
    return () => clearInterval(id)
  }, [timeZone])
}
