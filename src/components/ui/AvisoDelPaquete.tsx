import { h } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import type { TFunction } from '../../i18n'
import { paquetePagadoDe, paquetePagadoEn } from '../../state/booking'
import { Icono } from './Icono'

/**
 * hz:8c06746c:D2: volvió de pagar un paquete. Se queda a la vista hasta que lo cierre o reserve: el flotante duraba 4 s y después nada decía
 * que la compra quedó. Sólo afirma lo que se sabe (se recibió el pago); el saldo lo registra el SERVIDOR con el aviso del banco.
 */
/** El que se mantiene a la vista: con dos piezas de ese negocio en la página, sólo una mueve la pantalla. */
let elDeLaVista: Element | null = null
const seVe = (e: Element) => e.isConnected && e.getClientRects().length > 0

export function AvisoDelPaquete({ venue, t }: { venue: string; t: TFunction }) {
  const caja = useRef<HTMLDivElement>(null)
  const visible = !!paquetePagadoDe(venue)
  // Pegado más abajo en el sitio del negocio no se vería, y lo de arriba (otra pieza de Avoqado, fotos del sitio) lo empuja al cargar. En
  // cuanto ella toca o se mueve, la página es suya y ya no se mueve sola (codex r1 #8).
  useEffect(() => {
    const el = caja.current
    if (!visible || !el) return
    // Más abajo de lo que se ve, `nearest` lo dejaría en el borde de abajo, sin las reservas (igual que `verDesdeSuInicio`).
    const ver = () => {
      if (!seVe(el) || (elDeLaVista && elDeLaVista !== el && seVe(elDeLaVista))) return
      elDeLaVista = el
      el.scrollIntoView?.({ block: el.getBoundingClientRect().top > window.innerHeight ? 'start' : 'nearest' })
    }
    ver()
    const alCrecer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ver)
    alCrecer?.observe(document.body)
    const GESTOS = ['pointerdown', 'touchstart', 'wheel', 'keydown']
    const soltar = () => { alCrecer?.disconnect(); GESTOS.forEach(g => window.removeEventListener(g, soltar, true)) }
    GESTOS.forEach(g => window.addEventListener(g, soltar, { capture: true, passive: true }))
    return soltar
  }, [visible])

  if (!visible) return null
  return (
    <div ref={caja} role="status" class="avq-animate-in" style={{
      display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', padding: '4px 4px 4px 14px', borderRadius: '12px', scrollMargin: '80px 0 16px',
      background: 'var(--avq-success-bg)', border: '1px solid var(--avq-success-border)', color: 'var(--avq-success-fg)', fontSize: '14px', fontWeight: '500', lineHeight: 1.4,
    }}>
      <Icono nombre="check" size={20} />
      <span style={{ flex: 1, padding: '8px 0' }}>{t('creditPacks.pagoRecibido')}</span>
      <button type="button" aria-label={t('deposit.close')} onClick={() => { paquetePagadoEn.value = null }}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '44px', height: '44px', flex: 'none', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}>
        <Icono nombre="cerrar" size={18} />
      </button>
    </div>
  )
}
