import type { TFunction } from '../i18n'
import { Button } from './ui/Button'

/** hz:dfe25992:D32: por qué no llegaron los horarios. Lo que contestó el SERVIDOR; sin respuesta, que revise su internet. */
export const porQueFallaron = (err: any, t: TFunction): string => err?.data?.message || t('errors.sinHorarios')

/** La lista de horas no llegó: no es «no hay horarios». */
export function HorasFallaron({ texto, onRetry, t }: { texto: string; onRetry: () => void; t: TFunction }) {
  return (
    <div role="alert">
      <p style={{ margin: '0 0 12px', fontSize: '14px', color: 'var(--avq-fg, #111827)' }}>{texto}</p>
      <Button variant="outline" onClick={onRetry}>{t('actions.retry')}</Button>
    </div>
  )
}
