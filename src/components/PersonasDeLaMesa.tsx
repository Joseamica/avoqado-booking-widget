import { h } from 'preact'
import { serviciosDeLaReserva } from '../lib/serviciosDeLaReserva'
import type { PublicReservationDetail, PublicVenueInfo } from '../types'
import type { TFunction } from '../i18n'
import { Button } from './ui/Button'
import { Select } from './ui/Input'

/** Los textos de una reserva de MESA que dicen cuántas personas son («Mesa para 4 personas» / «Mesa para 1 persona»). */
export const dePersonas = (t: TFunction, llave: 'personas' | 'masDe' | 'mesaPara' | 'sinMesa' | 'paraCambiar', n: number, negocio = '') =>
  t(`mesa.${llave}${n === 1 ? '_one' : ''}`, { n, negocio })

/** Qué se reservó: sus servicios o su clase; sin ellos, en un negocio que recibe mesas en línea, «Mesa para 4 personas». */
export const queReservo = (r: PublicReservationDetail, v: PublicVenueInfo, t: TFunction): string[] => {
  const servicios = serviciosDeLaReserva(r)
  return servicios.length || !v.tableBooking || r.className ? servicios : [dePersonas(t, 'mesaPara', r.partySize)]
}

/** Lo que no se reserva en línea (un grupo más grande que toda mesa, o nada en este negocio): se dice, con cómo hablarle. */
export function LlamaAlNegocio({ texto, venueInfo, t }: { texto: string; venueInfo: PublicVenueInfo; t: TFunction }) {
  return (
    <div role="status" style={{ padding: '32px 0', textAlign: 'center' }}>
      <p style={{ margin: '0 0 16px', fontSize: '15px', color: 'var(--avq-fg, #111827)' }}>{texto}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' }}>
        {venueInfo.phone && (
          <a
            href={`tel:${venueInfo.phone.replace(/[^\d+]/g, '')}`}
            style={{
              display: 'inline-flex', alignItems: 'center', height: '46px', padding: '0 20px', borderRadius: 'var(--avq-btn-radius, 12px)',
              border: '1.5px solid var(--avq-border, #e8eaed)', fontSize: '14px', fontWeight: '600', color: 'var(--avq-fg, #111827)',
              textDecoration: 'none',
            }}
          >
            {venueInfo.phone}
          </a>
        )}
        {venueInfo.chat?.canMessage !== false && (
          <Button variant="outline" onClick={() => window.dispatchEvent(new CustomEvent('avoqado:open-chat'))}>{t('reservaClases.portada.escribenos')}</Button>
        )}
      </div>
    </div>
  )
}

/** hz:dfe25992:D21: «Reserva una mesa»: cuántas personas son, antes de las horas. `personas` = `maximo + 1` es «Más de N personas». */
export function PersonasDeLaMesa({ personas, maximo, onElegir, venueInfo, t }: {
  personas: number
  maximo: number
  onElegir: (personas: number) => void
  venueInfo: PublicVenueInfo
  t: TFunction
}) {
  return (
    <div style={{ maxWidth: '560px', margin: '0 auto 28px' }}>
      <h2 style={{ margin: '0 0 16px', fontSize: '20px', fontWeight: '700', letterSpacing: '-0.3px', color: 'var(--avq-fg, #111827)' }}>{t('mesa.titulo')}</h2>
      <label for="avq-personas" style={{ display: 'block', marginBottom: '8px', fontSize: '14px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
        {t('mesa.cuantas')}
      </label>
      <Select id="avq-personas" value={personas} onChange={onElegir}>
        {Array.from({ length: maximo }, (_, i) => <option key={i + 1} value={i + 1}>{dePersonas(t, 'personas', i + 1)}</option>)}
        <option value={maximo + 1}>{dePersonas(t, 'masDe', maximo)}</option>
      </Select>
      {personas > maximo && <LlamaAlNegocio texto={t('mesa.llama', { n: maximo, negocio: venueInfo.name })} venueInfo={venueInfo} t={t} />}
    </div>
  )
}
