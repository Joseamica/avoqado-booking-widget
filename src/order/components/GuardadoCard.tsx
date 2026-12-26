import { h, type Ref } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { cuandoAbrimos } from '../hours'
import { createOrderT } from '../i18n'
import { formatMXN } from '../money'
import { cuandoSales } from '../salida'
import type { GuardadoVista } from '../types'
import { optionsText } from './lineOptions'
import { Notice } from './StoreStatusBanner'

/** Qué hace al llegar (la llave del texto), igual en su vale y en «Mi cuenta». hz:a5bfc2b4:D1: en $0 no hay nada que pagar. */
export const queHacerAlLlegar = (g: GuardadoVista) =>
  Number(g.total) === 0 ? (g.salida ? 'salida.sinPago' : 'details.nothingToPay') : g.salida ? 'salida.paga' : 'guardado.sub'

/**
 * El vale de un pedido guardado (pagar al llegar): todavía no es cuenta ni se prepara. El folio va en grande para dictarlo en caja.
 * «Vale hasta» y «Abrimos» sólo con la zona del negocio (`tz`); sin ella no se pintan horas (nunca la del aparato).
 * «Cancelar pedido» sólo mientras `GUARDADO`, con su confirmación en la misma pantalla.
 * Para la salida de una clase (`salida`, hz:a5bfc2b4:D1) dice a qué hora sale y que se paga antes de entrar, en lugar de «vale hasta».
 * `enDuda`: no se sabe si se canceló. Se queda el pedido (si no se canceló, lo necesita) sin afirmar que sigue en pie ni volver a cancelarlo.
 */
export function GuardadoCard({ guardado: g, tz, locale, onCancel, cancelando, enDuda, titleRef }: {
  guardado: GuardadoVista
  tz: string | null
  locale: 'es' | 'en'
  onCancel: () => void
  cancelando: boolean
  enDuda: boolean
  titleRef?: Ref<HTMLHeadingElement>
}) {
  const t = createOrderT(locale)
  const [asking, setAsking] = useState(false)
  const noBtn = useRef<HTMLButtonElement>(null)
  // Un intento de cancelar ya resuelto cierra la confirmación (si el vale sigue cancelable, vuelve el botón).
  useEffect(() => { if (!cancelando) setAsking(false) }, [cancelando])
  useEffect(() => { if (asking) noBtn.current?.focus() }, [asking])
  const vivo = g.status === 'GUARDADO'
  const deSalida = vivo ? g.salida : undefined
  const conHoras = vivo && !enDuda && !deSalida && tz
  const now = new Date()
  return (
    <>
      <div class="avq-o-track__intro" role="status">
        <h2 ref={titleRef} class="avq-o-title" tabIndex={-1}>{t('guardado.title', { folio: g.folio })}</h2>
        <p><strong>{enDuda ? t('guardado.enDuda') : deSalida
          ? t('salida.apuntado', { cuando: tz ? cuandoSales(deSalida.hora, tz, locale, now) : '' }).trim()
          : t(vivo ? 'guardado.state' : g.status === 'VENCIDO' ? 'guardado.vencido' : 'guardado.cancelado')}</strong></p>
        {vivo && <p>{t(enDuda ? 'guardado.enDudaSub' : queHacerAlLlegar(g))}</p>}
        {vivo && !enDuda && !deSalida && Number(g.total) === 0 && <p>{t('guardado.subSinPago')}</p>}
        {conHoras && <p>{t('guardado.valeHasta', { when: cuandoAbrimos(g.valeHasta, tz, locale, now) })}</p>}
        {/* Plan 2 r1 #5: una apertura que ya pasó (franja que cruza medianoche, visto de madrugada) no se anuncia. */}
        {conHoras && g.abrimos && Date.parse(g.abrimos) > now.getTime() && <p>{t('guardado.abrimos', { when: cuandoAbrimos(g.abrimos, tz, locale, now) })}</p>}
      </div>
      {g.beneficioRegresado && <Notice tone="ok" title={t('tracking.benefits.returned')} text={t('tracking.benefits.returnedHint')} />}
      <div class="avq-o-ticket">
        <div class="avq-o-ticket__folio">
          <span class="avq-o-ticket__label">{t('tracking.folioLabel')}</span>
          <span class={vivo ? 'avq-o-ticket__n avq-o-ticket__n--folio' : 'avq-o-ticket__n avq-o-ticket__n--folio avq-o-ticket__n--void'}>{g.folio}</span>
        </div>
        <div class="avq-o-ticket__tear" aria-hidden="true" />
        <div class="avq-o-ticket__body">
          <ul class="avq-o-ticket__lines" role="list">
            {g.lines.map((it, i) => {
              const options = optionsText(it.modifiers.filter((m): m is { name: string; quantity: number } => !!m.name))
              return (
                <li key={i}>
                  <span class="avq-o-ticket__item">
                    <span>{`${it.quantity} × ${it.name ?? '—'}`}</span>
                    {it.esPaquete && <span class="avq-o-ticket__sub">{t('tracking.pack')}</span>}
                    {options && <span class="avq-o-ticket__sub">{options}</span>}
                    {it.note && <span class="avq-o-ticket__sub">{it.note}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
          <div class="avq-o-ticket__sum">
            <p class="avq-o-total__row"><span>{t('guardado.total', { total: formatMXN(Number(g.total), locale) })}</span></p>
          </div>
        </div>
      </div>
      {vivo && !enDuda && (
        <div class="avq-o-track__cancel">
          {!asking && (
            <button type="button" class="avq-o-btn avq-o-btn--quiet" onClick={() => setAsking(true)}>{t('guardado.cancel')}</button>
          )}
          {asking && (
            <div role="group" aria-label={t('guardado.cancelConfirm')} class="avq-o-track__ask">
              <p>{t('guardado.cancelConfirm')}</p>
              <div>
                <button type="button" class="avq-o-btn avq-o-btn--neutral" disabled={cancelando} onClick={onCancel}>{cancelando ? t('tracking.cancelling') : t('tracking.cancelYes')}</button>
                <button ref={noBtn} type="button" class="avq-o-btn avq-o-btn--neutral" disabled={cancelando} onClick={() => setAsking(false)}>{t('tracking.cancelNo')}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  )
}
