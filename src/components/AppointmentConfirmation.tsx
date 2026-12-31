import { h } from 'preact'
import type { PublicBookingResult, PublicVenueInfo, Product } from '../types'
import type { TFunction } from '../i18n'
import { selectedModifiers } from '../state/booking'
import { modifierDurationDelta } from '../lib/appointmentStaff'
import { precio } from '../lib/precio'
import { lineaDePolitica, limiteEnLinea } from '../lib/politica'
import { downloadIcs } from './Confirmation'
import { conLaNoche, horaDelNegocio } from '../lib/noche'

function formatPriceMXN(amount: number): string {
  return precio(amount) // diseño 18-nov: un solo formato (src/lib/precio.ts)
}

interface AppointmentConfirmationProps {
  /** hz:dfe25992:D21: «Mesa para 4 personas». Con ella, ningún texto dice «cita» y sólo se habla de pago si algo se debe al llegar. */
  mesa?: string
  booking: PublicBookingResult
  venueInfo: PublicVenueInfo
  selectedProducts: Product[]
  /**
   * hz:cf6cbc51:D7 — el total del servicio que el resumen previo enseñó como «A pagar en la cita» (`totalPrice`). Sin nada
   * cobrado en línea, eso es lo que la clienta paga al llegar; null si no se conoce (precio variable, sin productos).
   * hz:dfe25992:D9 — pagada con créditos, sólo los complementos; null si no se sabe: entonces no se dice nada.
   */
  aPagarEnLaCita?: number | null
  onReschedule: () => void
  onCancel: () => void
  onBookAgain: () => void
  locale: 'en' | 'es'
  t: TFunction
}

/**
 * Square-style confirmation page. Replaces the legacy Confirmation when the
 * customer is on the /appointments wizard. Renders 4 stacked cards: appointment
 * detail (with calendar export + reprogramar/cancelar/reservar de nuevo),
 * ¿dudas o cambios? (teléfono del negocio), pago (pill + body), and cancellation policy.
 */
export function AppointmentConfirmation({
  mesa,
  booking,
  venueInfo,
  selectedProducts,
  aPagarEnLaCita = null,
  onReschedule,
  onCancel,
  onBookAgain,
  locale,
  t,
}: AppointmentConfirmationProps) {
  const startDate = new Date(booking.startsAt)
  const endDate = new Date(booking.endsAt)

  // Sólo la primera letra en mayúscula: con `text-transform: capitalize` salía «Jueves, 8 De Oct» (Task 14).
  const fechaDeLaCita = startDate.toLocaleDateString(locale === 'en' ? 'en-US' : 'es-MX', {
    weekday: 'long', month: 'short', day: 'numeric', timeZone: venueInfo.timezone,
  })
  const dateHeading = fechaDeLaCita.charAt(0).toLocaleUpperCase() + fechaDeLaCita.slice(1)
  // De una mesa, sólo a qué hora llega: `endsAt` es el rato de la agenda, no lo que le dura la mesa (hz:dfe25992:D21).
  const horas = formatTime(startDate, venueInfo.timezone) + (mesa ? '' : `–${formatTime(endDate, venueInfo.timezone)}`)
  const timeRange = conLaNoche(horas, booking.startsAt, venueInfo.operatingHours, venueInfo.timezone, t)

  // Compute per-service timeslots from selectedProducts durations. When backend
  // multi-service support lands, we'll prefer server-supplied per-service start
  // times if they're returned. Until then this is a faithful client-side guess.
  const serviceTimes = (() => {
    const times: Array<{ product: Product; startsAt: Date }> = []
    let cursor = startDate.getTime()
    for (const product of selectedProducts) {
      times.push({ product, startsAt: new Date(cursor) })
      cursor += ((product.duration ?? 0) + modifierDurationDelta([product], selectedModifiers.value)) * 60 * 1000
    }
    return times
  })()

  // hz:99e19f75:D2: una cita gratis no se paga en ningún lado; sin esto le decíamos «Pagarás en la cita». Manda el total, no la
  // forma: `SIN_COBRO` también es una cita de paga que se cobra al llegar.
  const esGratis = booking.cobro?.total === 0 && !booking.cobro.precioVariable
  const isPayAtVenue = !esGratis && (booking.owesAtVenue || (!mesa && (booking.creditRedeemed ? !!aPagarEnLaCita : booking.depositAmount == null)))
  const hasVariablePrice = !booking.creditRedeemed && selectedProducts.some(p => p.price == null)
  // hz:cf6cbc51:D1: con el cobro del SERVIDOR, lo que se paga en la cita es TODO lo pendiente (servicios, personas y extras),
  // calculado allá. hz:cf6cbc51:D7: un SERVIDOR viejo no lo manda; entonces, sin nada cobrado en línea, es el total del servicio
  // (el MISMO número del resumen previo), nunca el anticipo configurado. Sin total (precio variable), sin monto.
  const owedAmountLabel = booking.cobro
    ? (booking.cobro.aPagarEnLaCita > 0 ? formatPriceMXN(booking.cobro.aPagarEnLaCita) : null)
    : isPayAtVenue && !hasVariablePrice && aPagarEnLaCita != null && aPagarEnLaCita > 0
      ? formatPriceMXN(aPagarEnLaCita)
      : null

  // autoConfirm=false venues land the booking in PENDING awaiting manual
  // approval (NOT a deposit/checkout-pending PENDING). Reflect that in the
  // heading so the customer doesn't think they're confirmed and show up.
  // hz:cf6cbc51:D1 (r2 #3): una cita que se paga en el local también puede esperar la aprobación del negocio.
  // hz:dfe25992:D21: una mesa sin liga de pago sólo queda pendiente por eso, aunque deba algo al llegar.
  const awaitingApproval =
    booking.status === 'PENDING' && !booking.checkoutUrl &&
    (booking.cobro ? booking.cobro.forma !== 'EN_LINEA' : !!mesa || (booking.depositAmount == null && !booking.owesAtVenue))

  // hz:dfe25992:D36: la regla real del negocio; sin política del SERVIDOR (viejo) no hay tarjeta. `estudio` = sólo hasta cuándo se cancela en
  // línea: si pagó con paquete, esta respuesta no dice si es un Ilimitado ni cuánto regresa de cada uno; eso lo enseña «Cancelar». De
  // «Reprogramar» no se dice nada: tiene su propio interruptor en el SERVIDOR y no llega aquí.
  const regla = venueInfo.cancellationPolicy
  const politica = lineaDePolitica(t, regla, {
    startsAt: booking.startsAt, timeZone: venueInfo.timezone, pagaCon: 'estudio', sesiones: 1, locale, ahora: Date.now(),
  })
  // «Gestionar» apaga esos dos botones pasado el plazo, sin decir por qué: aquí no se ofrecen. Sin política (SERVIDOR viejo), como siempre.
  const aTiempo = !regla || Date.now() < limiteEnLinea(regla, booking.startsAt)

  const tx = locale === 'en'
    ? {
      thanks: 'Thanks for your reservation',
      almost: "You're almost ready for your appointment.",
      pendingThanks: 'Request received',
      pendingAlmost: 'Your appointment is pending confirmation by the venue. We\'ll let you know once it\'s approved.',
      addCal: 'Add to calendar',
      reschedule: 'Reschedule',
      cancel: 'Cancel',
      bookAgain: 'Book again',
      contact: 'Questions or changes?',
      call: `Call ${venueInfo.name}: `,
      payment: 'Payment',
      payAtVenuePill: owedAmountLabel ? `${owedAmountLabel} due at venue` : 'Due at venue',
      payAtVenueBody: owedAmountLabel
        ? `You will pay ${owedAmountLabel} at the appointment.`
        : 'You will pay at the appointment.',
      variableNote: 'This appointment includes a service with variable pricing. The amount will be set at the venue.',
      policyTitle: 'Cancellation policy',
    }
    : {
      thanks: 'Gracias por tu reserva',
      almost: 'Falta poco para tu cita.',
      pendingThanks: 'Solicitud recibida',
      pendingAlmost: 'Tu cita está pendiente de confirmación por el negocio. Te avisaremos cuando la aprueben.',
      addCal: 'Añadir al calendario',
      reschedule: 'Reprogramar',
      cancel: 'Cancelar',
      bookAgain: 'Reservar de nuevo',
      contact: '¿Dudas o cambios?',
      call: `Llama a ${venueInfo.name}: `,
      payment: 'Pago',
      payAtVenuePill: owedAmountLabel ? `${owedAmountLabel} a pagar en la cita` : 'A pagar en la cita',
      payAtVenueBody: owedAmountLabel
        ? `Pagarás ${owedAmountLabel} en la cita.`
        : 'Pagarás en la cita.',
      variableNote: 'Esta cita incluye un servicio con un precio variable. El importe se determinará en la cita.',
      policyTitle: 'Política de cancelación',
    }
  if (mesa) {
    Object.assign(tx, locale === 'en'
      ? {
        almost: 'Your table is booked.',
        pendingAlmost: 'Your reservation is pending confirmation by the venue. We\'ll let you know once it\'s approved.',
        payAtVenuePill: owedAmountLabel ? `${owedAmountLabel} due on arrival` : 'Due on arrival',
        payAtVenueBody: owedAmountLabel ? `You will pay ${owedAmountLabel} on arrival.` : 'You will pay on arrival.',
        policyBody: 'You can cancel or reschedule your reservation before it starts.',
      }
      : {
        almost: 'Tu mesa está reservada.',
        pendingAlmost: 'Tu reserva está pendiente de confirmación por el negocio. Te avisaremos cuando la aprueben.',
        payAtVenuePill: owedAmountLabel ? `${owedAmountLabel} a pagar al llegar` : 'A pagar al llegar',
        payAtVenueBody: owedAmountLabel ? `Pagarás ${owedAmountLabel} al llegar.` : 'Pagarás al llegar.',
        policyBody: 'Puedes cancelar o reprogramar tu reserva antes de que comience.',
      })
  }

  return (
    <div style={{ maxWidth: '720px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }} class="avq-animate-in">
      {/* Heading */}
      <header>
        <h1 style={{
          margin: 0, fontSize: '26px', fontWeight: '700',
          color: 'var(--avq-fg, #111827)',
          letterSpacing: '-0.6px',
        }}>
          {awaitingApproval ? tx.pendingThanks : tx.thanks}
        </h1>
        <p style={{
          margin: '4px 0 0', fontSize: '14px',
          color: 'var(--avq-muted-fg, #6b7280)',
        }}>
          {awaitingApproval ? tx.pendingAlmost : tx.almost}
        </p>
      </header>

      {/* Card 1 — appointment detail */}
      <Card>
        <div style={{ padding: '20px 22px 4px' }}>
          <h2 style={{
            margin: '0 0 4px', fontSize: '17px', fontWeight: '700',
            color: 'var(--avq-fg, #111827)',
          }}>
            {dateHeading}
          </h2>
          <p style={{
            margin: 0, fontSize: '13px',
            color: 'var(--avq-muted-fg, #6b7280)',
            fontVariantNumeric: 'tabular-nums',
          }}>
            {timeRange}
          </p>
        </div>

        <div style={{ padding: '16px 22px 20px' }}>
          {mesa && <div style={{ fontSize: '15px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>{mesa}</div>}
          {serviceTimes.map((entry, idx) => (
            <div key={entry.product.id + idx} style={{
              display: 'flex', alignItems: 'flex-start', gap: '12px',
              paddingTop: idx === 0 ? 0 : '14px',
              position: 'relative',
            }}>
              <div style={{
                position: 'relative',
                width: '32px', height: '32px', borderRadius: '50%',
                background: 'color-mix(in srgb, var(--avq-accent, #2563eb) 14%, var(--avq-bg, #ffffff))',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0, color: 'var(--avq-accent, #2563eb)',
              }}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                  <circle cx="12" cy="7" r="4"/>
                </svg>
                {idx < serviceTimes.length - 1 && (
                  <span style={{
                    position: 'absolute',
                    top: '36px', left: '50%',
                    transform: 'translateX(-50%)',
                    width: '1px', height: '14px',
                    background: '#cbd5e1',
                  }} />
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: '15px', fontWeight: '600', color: 'var(--avq-fg, #111827)', lineHeight: 1.35 }}>
                  {entry.product.name}
                </div>
                <div style={{ fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px', fontVariantNumeric: 'tabular-nums' }}>
                  {formatTime(entry.startsAt, venueInfo.timezone)}
                  {' '}
                  {tzShortLabel(venueInfo.timezone)}
                </div>
                {/* Picked modifiers for this service. We read from selectedModifiers
                    signal — still populated post-booking until the customer hits
                    "Reservar de nuevo". Falls back gracefully when no modifiers. */}
                {(() => {
                  const groupsById = new Map<string, { id: string; name: string; price: number }>()
                  for (const g of entry.product.modifierGroups ?? []) {
                    for (const m of g.modifiers) groupsById.set(m.id, m)
                  }
                  const picked = selectedModifiers.value.filter(
                    s => s.productId === entry.product.id && groupsById.has(s.modifierId),
                  )
                  if (picked.length === 0) return null
                  return (
                    <ul style={{
                      listStyle: 'none', padding: 0,
                      margin: '6px 0 0',
                      display: 'flex', flexDirection: 'column', gap: '3px',
                    }}>
                      {picked.map(sel => {
                        const mod = groupsById.get(sel.modifierId)!
                        const lineTotal = mod.price * sel.quantity
                        return (
                          <li key={`${sel.productId}-${sel.modifierId}`} style={{
                            fontSize: '12.5px',
                            color: 'var(--avq-muted-fg, #6b7280)',
                            display: 'flex', justifyContent: 'space-between', gap: '8px',
                          }}>
                            <span>
                              {mod.name}{sel.quantity > 1 ? ` × ${sel.quantity}` : ''}
                            </span>
                            {lineTotal > 0 && (
                              <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                +{formatPriceMXN(lineTotal)}
                              </span>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  )
                })()}
              </div>
            </div>
          ))}
        </div>

        <div style={{ padding: '0 22px 20px' }}>
          <button
            type="button"
            onClick={() => downloadIcs(booking, venueInfo.name, t)}
            style={{
              width: '100%', padding: '14px',
              background: 'var(--avq-accent, #2563eb)', color: '#ffffff',
              border: 0, borderRadius: 'var(--avq-btn-radius, 12px)',
              fontSize: '15px', fontWeight: '600',
              cursor: 'pointer',
              fontFamily: 'inherit',
              marginBottom: '12px',
            }}
          >
            {tx.addCal}
          </button>

          <div style={{ display: 'flex', gap: '8px' }}>
            {aTiempo && <ActionButton icon={<ClockIcon />} label={tx.reschedule} onClick={onReschedule} />}
            {aTiempo && regla?.allowCustomerCancel !== false && <ActionButton icon={<XCircleIcon />} label={tx.cancel} onClick={onCancel} />}
            <ActionButton icon={<RepeatIcon />} label={tx.bookAgain} onClick={onBookAgain} />
          </div>
        </div>
      </Card>

      {/* Card 2 — ¿Dudas o cambios?: el teléfono es del NEGOCIO, no de la clienta (hz:a71fa74a:D1) */}
      {venueInfo.phone && (
        <Card>
          <div style={{ padding: '20px 22px' }}>
            <h3 style={{
              margin: '0 0 8px', fontSize: '15px', fontWeight: '700',
              color: 'var(--avq-fg, #111827)',
            }}>
              {tx.contact}
            </h3>
            <p style={{
              margin: 0, fontSize: '14px',
              color: 'var(--avq-fg, #111827)', lineHeight: 1.5,
            }}>
              {tx.call}
              <a href={`tel:${venueInfo.phone.replace(/[^\d+]/g, '')}`} style={{ color: 'inherit', whiteSpace: 'nowrap' }}>{venueInfo.phone}</a>
            </p>
          </div>
        </Card>
      )}

      {/* Card 3 — Pago */}
      {isPayAtVenue && (
        <Card>
          <div style={{ padding: '20px 22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '8px' }}>
              <h3 style={{
                margin: 0, fontSize: '15px', fontWeight: '700',
                color: 'var(--avq-fg, #111827)',
              }}>
                {tx.payment}
              </h3>
              <span style={{
                fontSize: '12px', fontWeight: '600',
                color: 'var(--avq-muted-fg, #6b7280)',
                background: '#f3f4f6',
                padding: '4px 10px', borderRadius: '999px',
              }}>
                {tx.payAtVenuePill}
              </span>
            </div>
            <p style={{
              margin: 0, fontSize: '14px',
              color: 'var(--avq-fg, #111827)', lineHeight: 1.5,
            }}>
              {tx.payAtVenueBody}
            </p>
            {hasVariablePrice && (
              <p style={{
                margin: '8px 0 0', fontSize: '12px', lineHeight: 1.5,
                color: 'var(--avq-muted-fg, #6b7280)',
              }}>
                {tx.variableNote}
              </p>
            )}
          </div>
        </Card>
      )}

      {/* Card 4 — Política de cancelación */}
      {politica && (
        <Card>
          <div style={{ padding: '20px 22px' }}>
            <h3 style={{
              margin: '0 0 8px', fontSize: '15px', fontWeight: '700',
              color: 'var(--avq-fg, #111827)',
            }}>
              {tx.policyTitle}
            </h3>
            <p style={{
              margin: 0, fontSize: '14px',
              color: 'var(--avq-fg, #111827)', lineHeight: 1.5,
            }}>
              {politica}
            </p>
          </div>
        </Card>
      )}
    </div>
  )
}

const formatTime = (date: Date, timezone: string) => horaDelNegocio(date, timezone)

function tzShortLabel(timezone: string): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortOffset' })
    const parts = fmt.formatToParts(new Date())
    return parts.find(p => p.type === 'timeZoneName')?.value ?? ''
  } catch {
    return ''
  }
}

function Card({ children }: { children: any }) {
  return (
    <section style={{
      border: '1px solid var(--avq-border, #e8eaed)',
      borderRadius: '14px',
      background: 'var(--avq-bg, #ffffff)',
      overflow: 'hidden',
    }}>
      {children}
    </section>
  )
}

function ActionButton({ icon, label, onClick }: { icon: any; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', gap: '4px',
        padding: '12px 8px',
        background: '#f3f4f6',
        color: 'var(--avq-fg, #111827)',
        border: 0, borderRadius: '12px',
        fontSize: '12px', fontWeight: '500',
        cursor: 'pointer',
        fontFamily: 'inherit',
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}

function ClockIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
    </svg>
  )
}
function XCircleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>
    </svg>
  )
}
function RepeatIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="17 1 21 5 17 9"/>
      <path d="M3 11V9a4 4 0 0 1 4-4h14"/>
      <polyline points="7 23 3 19 7 15"/>
      <path d="M21 13v2a4 4 0 0 1-4 4H3"/>
    </svg>
  )
}
