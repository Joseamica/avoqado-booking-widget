import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { createT } from '../i18n'
import * as api from '../api/booking'
import { venueInfo, isLoading, paquetePagadoEn, showPortal } from '../state/booking'
import { volvioDePagarPaquete } from '../lib/depositReturn'
import { fallaDe } from '../state/miCuenta'
import { Button } from './ui/Button'
import { CustomerPortal } from './CustomerPortal'
import { AvisoDelPaquete } from './ui/AvisoDelPaquete'
import { Spinner } from './ui/Spinner'
import { Toast } from './ui/Toast'
import { useTema } from '../lib/temaDelFondo'
import { acentoLegible } from '../order/components/theme'

interface PortalAppProps {
  venue: string
  locale: 'en' | 'es'
  theme: 'light' | 'dark' | 'auto'
  accentColor?: string
  hostElement: HTMLElement
}

/**
 * Standalone portal component — renders login/register or account dashboard.
 * Used as <avoqado-portal venue="slug"> on any page.
 */
export function PortalApp({ venue, locale, theme: elegido, accentColor, hostElement }: PortalAppProps) {
  const theme = useTema(elegido, hostElement)
  const t = createT(locale)

  // D10 (16-nov): si leer el negocio falla, se DICE (sin red, mucha gente entrando o error) con «Reintentar». Antes el error se
  // tragaba y el portal se quedaba girando para siempre.
  const [falla, setFalla] = useState<ReturnType<typeof fallaDe> | null>(null)
  const [intento, setIntento] = useState(0)
  useEffect(() => {
    if (!venue) return
    // Only load venue info if not already loaded (shared signal with booking)
    if (venueInfo.value?.slug === venue) return
    isLoading.value = true
    setFalla(null)
    api.getVenueInfo(venue)
      .then(info => { venueInfo.value = info })
      .catch(err => setFalla(fallaDe(err)))
      .finally(() => { isLoading.value = false })
  }, [venue, intento])

  useEffect(() => { const pagado = volvioDePagarPaquete(venue, 'portal'); if (pagado) paquetePagadoEn.value = pagado }, [venue])
  // hz:8c06746c:D2: también mientras carga y junto al error: ya pagó.
  const avisoDelPago = <div class="mx-auto max-w-lg px-4"><AvisoDelPaquete venue={venue} t={t} /></div>

  const info = venueInfo.value

  // Resolve the effective accent: explicit prop wins, otherwise fall back to
  // the venue's brand color (Phase 7). Same pattern as BookingFlow. Result is
  // an inline style string the root element consumes via --avq-accent.
  const effectiveAccent = acentoLegible(accentColor ?? info?.primaryColor, theme === 'dark')
  const rootStyle = effectiveAccent ? `--avq-accent:${effectiveAccent}` : undefined

  if (falla && !isLoading.value && !info) {
    return (
      <div data-avq-theme={theme} style={rootStyle} class="avq-root">
        {avisoDelPago}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '32px 16px', textAlign: 'center' }}>
          <p role="alert" style={{ fontSize: '14px', margin: 0 }}>
            {falla === 'sinRed' ? t('entrar.sinRed') : falla === 'muchaGente' ? t('errors.muchaGente') : t('errors.generic')}
          </p>
          <Button fullWidth onClick={() => setIntento(n => n + 1)}>{t('actions.retry')}</Button>
        </div>
      </div>
    )
  }

  if (isLoading.value || !info) {
    return (
      <div data-avq-theme={theme} style={rootStyle} class="avq-root">
        {avisoDelPago}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px 0' }}>
          <Spinner size={24} />
        </div>
      </div>
    )
  }

  return (
    <div data-avq-theme={theme} style={rootStyle} class="avq-root">
      <div class="mx-auto max-w-lg px-4 py-6">
        <AvisoDelPaquete venue={venue} t={t} />
        <CustomerPortal
          venueSlug={venue}
          timezone={info.timezone}
          mesas={!!info.tableBooking}
          t={t}
          onBack={() => {
            // If there's a booking widget on the same page, navigate to it
            const bookingEl = document.querySelector('avoqado-booking')
            if (bookingEl) {
              bookingEl.scrollIntoView({ behavior: 'smooth' })
              showPortal.value = false
            }
          }}
          onManageBooking={(cancelSecret) => {
            // Try to navigate to booking widget on same page
            const bookingEl = document.querySelector('avoqado-booking') as any
            if (bookingEl) {
              bookingEl.scrollIntoView({ behavior: 'smooth' })
              // Dispatch event so the booking widget can handle it
              bookingEl.dispatchEvent(new CustomEvent('avoqado:manage', { detail: { cancelSecret } }))
            }
          }}
        />
      </div>
      <Toast />
    </div>
  )
}
