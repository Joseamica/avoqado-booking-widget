import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import * as api from '../api/booking'
import { createT } from '../i18n'
import { reservaDe, textoSinEstrenar } from '../lib/credits'
import { palabrasDelPaquete } from '../lib/palabras'
import type { CompraDelKiosco } from '../types'
import { Icono } from './ui/Icono'
import { Spinner } from './ui/Spinner'

/**
 * Kiosco (D4 r4): la página del celular de la alumna tras pagar un paquete con el QR (`book.avoqado.io/<negocio>/compra`).
 * Sólo afirma lo que el SERVIDOR afirma: «Compra confirmada» si la compra existe, «Recibimos tu pago» si Stripe dice pagado y
 * aún no hay compra, y nunca «tu pago quedó» porque pasó el tiempo. Sólo español, como los demás carriles del kiosco.
 */
type Purchase = NonNullable<CompraDelKiosco['purchase']>
type Estado =
  | { fase: 'confirmando' }
  | { fase: 'pagada'; compra: Purchase }
  | { fase: 'enRevision'; ref: string; preguntando: boolean }
  | { fase: 'sinConfirmar' }
  | { fase: 'sinPago' }
  | { fase: 'noDisponible' }

const CADA_MS = 2_000
const TOPE_MS = 60_000

/**
 * Consulta cada 2 s hasta 60 s. `revisar()` empieza otra vuelta completa.
 * Codex r1 #9: el pago visto por Stripe (`PAID_EN_REVISION`) no se olvida en toda la página. Se sigue preguntando hasta que
 * llegue `PAID`, y lo que venga después (`OPEN`, `DESCONOCIDO`, sin red) ya no lo baja a «Todavía no vemos tu pago».
 */
function useCompra(venue: string, sesion: string | null): [Estado, () => void] {
  const [estado, setEstado] = useState<Estado>({ fase: sesion ? 'confirmando' : 'noDisponible' })
  const [vuelta, setVuelta] = useState(0)
  const referencia = useRef<string | null>(null)
  useEffect(() => {
    if (!sesion) return
    const enRevision = (preguntando: boolean): Estado => ({ fase: 'enRevision', ref: referencia.current!, preguntando })
    setEstado(referencia.current ? enRevision(true) : { fase: 'confirmando' })
    let viva = true
    let espera: ReturnType<typeof setTimeout> | undefined
    // Lo que se enseña si se acaba el tiempo: lo último que se supo. Sin respuesta, «no pudimos confirmar».
    // Codex r2 #20: «Todavía no vemos tu pago» sólo si la última consulta TERMINÓ en `OPEN`; una colgada o fallida después de
    // ella ya es «no sabemos».
    let ultimo: Estado = referencia.current ? enRevision(false) : { fase: 'sinConfirmar' }
    const terminar = (e: Estado) => {
      viva = false
      clearTimeout(espera)
      clearTimeout(tope)
      setEstado(e)
    }
    const tope = setTimeout(() => terminar(ultimo), TOPE_MS)
    const otraVez = () => { espera = setTimeout(consultar, CADA_MS) }
    async function consultar() {
      // Mientras esta consulta no conteste (sin red, un 429, un 5xx o colgada), es «no sabemos», nunca «no pagó».
      if (!referencia.current) ultimo = { fase: 'sinConfirmar' }
      let r: CompraDelKiosco
      try {
        r = await api.getPackPurchase(venue, sesion!)
      } catch (e) {
        if (!viva) return
        if ((e as { status?: number }).status === 404) return terminar({ fase: 'noDisponible' })
        return otraVez()
      }
      if (!viva) return
      if (r.status === 'PAID' && r.purchase) return terminar({ fase: 'pagada', compra: r.purchase })
      if (r.status === 'PAID_EN_REVISION') {
        // #13: la referencia es la del SERVIDOR (hermana de `status`); sólo si falta, los últimos 8 de la sesión en mayúsculas.
        referencia.current = r.ref || sesion!.slice(-8).toUpperCase()
        ultimo = enRevision(false)
        setEstado(enRevision(true))
      } else if (!referencia.current) {
        // Una sesión vencida en Stripe ya no se puede pagar: no hay que esperar más.
        if (r.status === 'EXPIRED') return terminar({ fase: 'sinPago' })
        ultimo = r.status === 'OPEN' ? { fase: 'sinPago' } : { fase: 'sinConfirmar' }
      }
      otraVez()
    }
    void consultar()
    return () => {
      viva = false
      clearTimeout(espera)
      clearTimeout(tope)
    }
  }, [venue, sesion, vuelta])
  return [estado, () => setVuelta(n => n + 1)]
}

const dinero = (centavos: number, moneda: string | null) => {
  try {
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency: moneda || 'MXN' }).format(centavos / 100)
  } catch {
    return `$${(centavos / 100).toFixed(2)}`
  }
}
/** «Hasta el 30 de diciembre de 2026»; sin estrenar (hz:79185340:D6), «Empieza en tu primera clase · 30 días»; si no, nada. */
function vigencia(c: Purchase): string | null {
  if (c.expiresAt) return `Hasta el ${fechaLarga(c.expiresAt, c.timeZone)}`
  return typeof c.daysFromFirstClass === 'number' ? textoSinEstrenar(createT('es'), c.daysFromFirstClass, c.productTypes) : null
}

/** #14: en la zona de la sucursal, como la D3; sin ella (o si no se reconoce), la de la Ciudad de México. */
function fechaLarga(iso: string, timeZone: string | null | undefined): string {
  const fmt = (zona: string) =>
    new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric', timeZone: zona }).format(new Date(iso))
  try {
    return fmt(timeZone || 'America/Mexico_City')
  } catch {
    return fmt('America/Mexico_City')
  }
}
const sonClases = (c: Purchase) => palabrasDelPaquete(c.productTypes ?? []).sonClases

/**
 * #15: el total lo calcula el SERVIDOR con todos los renglones; aquí no se suman. Sin `totalClasses` no se enseña el renglón.
 * «Créditos» si algo de lo que trae no es clase (hz:05efe1a4:D2).
 */
function clases(c: Purchase): [string, string | null] {
  const [fila, una, varias] = sonClases(c) ? ['Clases', 'clase', 'clases'] : ['Créditos', 'crédito', 'créditos']
  if (c.unlimited || c.items.some(i => i.unlimited)) return [fila, 'Ilimitado']
  return [fila, typeof c.totalClasses === 'number' ? `${c.totalClasses} ${c.totalClasses === 1 ? una : varias}` : null]
}

const TEXTOS: Record<Exclude<Estado['fase'], 'pagada' | 'enRevision'>, [string, string | null]> = {
  confirmando: ['Confirmando tu pago…', null],
  sinConfirmar: ['No pudimos confirmar todavía', 'Vuelve a revisar en un momento.'],
  // #20: nunca invita a pagar otra vez; un pago tardío llega a la misma compra.
  sinPago: ['Todavía no vemos tu pago', 'Si ya pagaste, vuelve a revisar en un momento.'],
  noDisponible: ['Este enlace ya no está disponible', null],
}

const estiloLiga = (principal: boolean) => ({
  display: 'flex', alignItems: 'center', justifyContent: 'center', height: '48px', borderRadius: 'var(--avq-btn-radius, 12px)',
  fontSize: '15px', fontWeight: '600', textDecoration: 'none',
  ...(principal
    ? { background: 'var(--avq-accent, #6366f1)', color: '#ffffff' }
    : { border: '1.5px solid var(--avq-border, #e8eaed)', color: 'var(--avq-fg, #111827)' }),
})

export function CompraConfirmada({ venue, sesion }: { venue: string; sesion: string | null }) {
  const [estado, revisar] = useCompra(venue, sesion)
  const negocio = `/${encodeURIComponent(venue)}`
  const [titulo, cuerpo] =
    estado.fase === 'pagada' ? ['Compra confirmada', estado.compra.venueName]
    : estado.fase === 'enRevision' ? ['Recibimos tu pago', `Tus clases se están registrando. Referencia ${estado.ref}`]
    : TEXTOS[estado.fase]
  const conRevisar = estado.fase === 'sinConfirmar' || estado.fase === 'sinPago' || (estado.fase === 'enRevision' && !estado.preguntando)

  return (
    <div data-avq-theme="light" class="avq-root">
      <div style={{ maxWidth: '440px', margin: '0 auto', padding: '32px 16px 48px', textAlign: 'center' }}>
        <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px', color: 'var(--avq-muted-fg, #6b7280)' }}>
          {estado.fase === 'confirmando' ? <Spinner size={40} />
            : estado.fase === 'pagada' ? (
              <span style={{ width: '64px', height: '64px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--avq-success-bg)', color: 'var(--avq-success-accent)' }}>
                <Icono nombre="check" size={32} />
              </span>
            )
            : <Icono nombre={estado.fase === 'enRevision' ? 'reloj' : 'alerta'} size={40} />}
        </div>
        <div role="status" aria-live="polite">
          <h1 style={{ fontSize: '22px', fontWeight: '700', margin: '0 0 6px', letterSpacing: '-0.01em', color: 'var(--avq-fg, #111827)' }}>{titulo}</h1>
          {cuerpo && <p style={{ fontSize: '15px', margin: 0, color: 'var(--avq-muted-fg, #6b7280)' }}>{cuerpo}</p>}
        </div>

        {estado.fase === 'pagada' && (
          <div style={{ marginTop: '24px', textAlign: 'left' }}>
            <dl style={{ margin: 0, borderRadius: '14px', border: '1px solid var(--avq-border, #e8eaed)', background: 'var(--avq-muted, #f8f9fb)', padding: '4px 16px' }}>
              {([
                ['Paquete', estado.compra.packName],
                clases(estado.compra),
                ['Vigencia', vigencia(estado.compra)],
                ['Folio', estado.compra.ref],
                ['Total', dinero(estado.compra.amountPaidCents, estado.compra.currency)],
              ] as [string, string | null][]).filter((fila): fila is [string, string] => !!fila[1]).map(([k, v], i) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '12px 0', borderTop: i ? '1px solid var(--avq-border, #e8eaed)' : 'none' }}>
                  <dt style={{ fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)' }}>{k}</dt>
                  <dd style={{ margin: 0, fontSize: '14px', fontWeight: '600', textAlign: 'right', color: 'var(--avq-fg, #111827)' }}>{v}</dd>
                </div>
              ))}
            </dl>
            {/* #33: no se afirma que el correo salió; el SERVIDOR no sabe si la alumna lo dio. */}
            <p style={{ fontSize: '13px', margin: '12px 0 0', color: 'var(--avq-muted-fg, #6b7280)' }}>Si diste tu correo al pagar, ahí también te llega el recibo.</p>
            <div style={{ display: 'grid', gap: '10px', marginTop: '24px' }}>
              {/* «Mi cuenta» de la página del negocio: pide su propia entrada (#30). */}
              <a href={`${negocio}#cuenta`} style={estiloLiga(true)}>{sonClases(estado.compra) ? 'Ver mis clases' : 'Ver mis créditos'}</a>
              <a href={negocio} style={estiloLiga(false)}>Reservar una {reservaDe(createT('es'), estado.compra.productTypes ?? [])}</a>
            </div>
          </div>
        )}

        {conRevisar && (
          <button
            type="button"
            onClick={revisar}
            style={{ ...estiloLiga(false), width: '100%', marginTop: '24px', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit' }}
          >
            Volver a revisar
          </button>
        )}
      </div>
    </div>
  )
}
