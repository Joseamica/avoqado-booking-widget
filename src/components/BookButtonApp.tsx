import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import App from '../App'
import type { WidgetProps } from '../types'
import { createT } from '../i18n'
import { useTema } from '../lib/temaDelFondo'
import { tokenParaMandar } from '../state/booking'
import { quienEsta } from './useMisClases'

interface BookButtonAppProps {
  venue: string
  locale: 'en' | 'es'
  theme: 'light' | 'dark' | 'auto'
  accentColor?: string
  buttonText?: string
  serviceId?: string
  hostElement: HTMLElement
}

/** Por negocio, cómo abrir la ventana que se cerró sin saber cómo quedó su reserva: la reserva es una para toda la página, la toque donde la toque. */
const escondidas = new Map<string, () => boolean>()

/**
 * A button that opens a modal overlay with the full booking flow.
 * Used as <avoqado-book-button venue="slug"> on any page.
 */
export function BookButtonApp(props: BookButtonAppProps) {
  // hz:dfe25992:D21: si la cierra sin saber cómo quedó su reserva, se esconde en vez de quitarse. Su formulario es quien sabe qué mandó y a qué
  // pago la llevó: al abrirla otra vez, ella ve cómo quedó y no manda otra.
  const [ventana, setVentana] = useState<'cerrada' | 'escondida' | 'abierta'>('cerrada')
  const porSaber = useRef<() => string | null>(() => null), deQuien = useRef<string | null>(null), hoja = useRef<HTMLDivElement>(null)
  const [vez, setVez] = useState(0)
  const cerrar = () => {
    deQuien.current = porSaber.current()
    setVentana(deQuien.current === null ? 'cerrada' : 'escondida')
  }
  const abrir = () => {
    tokenParaMandar(props.venue) // si en otra pestaña salió o entró alguien más, la página suelta la cuenta de antes, con su nombre y su correo
    // Otra persona en el mismo aparato no ve la reserva de quien la cerró: empieza de cero.
    if (ventana === 'escondida' && deQuien.current !== quienEsta(props.venue)) setVez(v => v + 1)
    setVentana('abierta')
  }
  useEffect(() => {
    if (ventana === 'abierta' && hoja.current) hoja.current.scrollTop = 0 // lo que cambió mientras estaba escondida se lee desde arriba
    if (ventana !== 'escondida') return
    const abreEsta = () => {
      // Su botón está en un menú cerrado: ahí no se vería. Se quita, y el que tocó abre la suya de cero.
      if (props.hostElement.checkVisibility?.() === false) { setVentana('cerrada'); return false }
      abrir()
      return true
    }
    escondidas.set(props.venue, abreEsta)
    return () => { if (escondidas.get(props.venue) === abreEsta) escondidas.delete(props.venue) }
  }, [ventana, props.venue])
  const tema = useTema(props.theme, props.hostElement)
  const t = createT(props.locale)
  const text = props.buttonText || t('actions.open')

  const widgetProps: WidgetProps = {
    venue: props.venue,
    locale: props.locale,
    theme: tema,
    accentColor: props.accentColor,
    mode: 'inline',
    serviceId: props.serviceId,
    enVentana: true,
    porSaber,
    hostElement: props.hostElement,
  }

  return (
    <div data-avq-theme={tema} style={props.accentColor ? `--avq-accent:${props.accentColor}` : undefined} class="avq-root">
      {/* Trigger button */}
      <button
        type="button"
        onClick={() => { if (!escondidas.get(props.venue)?.()) abrir() }}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          padding: '12px 24px',
          borderRadius: 'var(--avq-btn-radius, 12px)',
          border: 'none',
          background: 'var(--avq-accent, #6366f1)',
          color: '#ffffff',
          fontSize: '15px',
          fontWeight: '600',
          cursor: 'pointer',
          transition: 'opacity 0.2s ease',
          fontFamily: 'inherit',
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.opacity = '0.9' }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.opacity = '1' }}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
        {text}
      </button>

      {/* Modal overlay */}
      {ventana !== 'cerrada' && (
        <div
          style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            display: ventana === 'abierta' ? 'flex' : 'none', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {/* Backdrop */}
          <div
            onClick={cerrar}
            style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(2px)' }}
          />

          {/* Modal content */}
          <div
            ref={hoja}
            class="avq-animate-scale"
            style={{
              position: 'relative', zIndex: 1,
              width: '100%', maxWidth: '480px', maxHeight: '90dvh',
              margin: '16px',
              borderRadius: '20px',
              background: 'var(--avq-bg, #ffffff)',
              boxShadow: '0 20px 60px rgba(0,0,0,0.15)',
              overflow: 'auto',
            }}
          >
            {/* Close button */}
            <button
              type="button"
              onClick={cerrar}
              style={{
                position: 'sticky', top: '12px', float: 'right',
                marginRight: '12px', marginTop: '12px',
                width: '32px', height: '32px', borderRadius: '50%',
                border: 'none', background: 'var(--avq-muted, #f8f9fb)',
                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                zIndex: 2,
              }}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-fg, #111827)" stroke-width="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>

            <App key={vez} {...widgetProps} />
          </div>
        </div>
      )}
    </div>
  )
}
