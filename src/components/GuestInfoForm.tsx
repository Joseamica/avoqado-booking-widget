import { h } from 'preact'
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { z } from 'zod'
import type { PublicVenueInfo, PublicSlot } from '../types'
import type { TFunction } from '../i18n'
import { Input, Textarea } from './ui/Input'
import { Button } from './ui/Button'
import { Spinner } from './ui/Spinner'

export interface GuestFormData {
  guestPhone: string
  guestName: string
  guestEmail?: string
  partySize?: number
  specialRequests?: string
}

export interface LoggedInCustomer {
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
}

interface GuestInfoFormProps {
  venueInfo: PublicVenueInfo
  selectedSlot?: PublicSlot | null
  selectedSpotCount?: number
  onSubmit: (data: GuestFormData) => void
  isSubmitting: boolean
  t: TFunction
  loggedInCustomer?: LoggedInCustomer | null
  /** When true, the inline "Confirmar Reservación" button is suppressed.
   *  Use with `registerSubmit` so the parent (Square /appointments sidebar)
   *  can drive submission from outside the form. */
  hideSubmitButton?: boolean
  /** Receives a stable submit fn the parent can call to validate + submit
   *  the form without rendering the button inside it. The fn always sees
   *  the latest field state thanks to a ref pointer kept in sync each render. */
  registerSubmit?: (fn: (() => void) | null) => void
  registerDraft?: (read: (() => GuestFormData) | null) => void
  /** When true, the party-size field is omitted from the rendered form and
   *  fixed at 1 in the payload. Used by /classes (one spot per booking) and
   *  any future flow where party size doesn't apply. */
  hidePartySize?: boolean
  /** hz:dfe25992:D21: las de una MESA ya las dijo arriba del calendario: van en lo que manda (y en su borrador) sin volver a preguntarlas. */
  personasDeLaMesa?: number
  /** Restores customer-entered data after a recoverable scheduling conflict
   *  sends the wizard back to availability. */
  initialData?: GuestFormData | null
  /** D679: avisa las personas que lleva el formulario (el pago con créditos de una cita sin mapa cuenta personas). */
  onPartySizeChange?: (n: number) => void
  /**
   * Task 13: en clases la nota no va aquí sino en «Confirma tu reserva» («Agregar una nota para tu coach» → «Algo que tu coach deba
   * saber (lesión, embarazo…)»), que la manda en `specialRequests`. Con esto el formulario no pinta su «Peticiones especiales».
   */
  sinPeticiones?: boolean
}

/** Sólo números y un «+» al principio (lada): las letras no entran (founder, 28-nov). */
export const soloTelefono = (v: string) => v.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '')
// Vacío no es «corto»: eso lo dice «requerido».
const DIEZ_DIGITOS = (v: string) => v === '' || v.replace(/\D/g, '').length >= 10

/** El campo de cada error; `querySelector` da el primero en el orden de la pantalla. */
const CAMPO: Record<string, string> = {
  guestPhone: '#avq-phone', guestName: '#avq-name', guestEmail: '#avq-email', partySize: '#avq-party', specialRequests: '#avq-requests',
}

function createSchema(requireEmail: boolean, requirePhone: boolean) {
  return z.object({
    guestPhone: requirePhone
      ? z.string().min(1).refine(DIEZ_DIGITOS, { params: { corto: true } })
      : z.string().refine(DIEZ_DIGITOS, { params: { corto: true } }).optional(),
    guestName: z.string().min(1),
    guestEmail: requireEmail
      ? z.string().min(1).email()
      : z.string().email().optional().or(z.literal('')),
    partySize: z.coerce.number().min(1).max(100).optional(),
    specialRequests: z.string().max(2000).optional(),
  })
}

export function GuestInfoForm({ venueInfo, selectedSlot, selectedSpotCount, onSubmit, isSubmitting, t, loggedInCustomer, hideSubmitButton, registerSubmit, registerDraft, hidePartySize, personasDeLaMesa, initialData, onPartySizeChange, sinPeticiones }: GuestInfoFormProps) {
  const [phone, setPhone] = useState(initialData?.guestPhone ?? '')
  const [name, setName] = useState(initialData?.guestName ?? '')
  const [email, setEmail] = useState(initialData?.guestEmail ?? '')
  // Default 1, NOT 2. The previous default came from restaurant reservation
  // patterns where party size is the norm. For appointments services
  // (Iyashi, manicure, etc.) booking is 1:1 — defaulting to 2 caused
  // logged-in customers paying with credits to silently redeem TWO credits
  // per single-service appointment. Caught in QA: Carla redeemed 2 credits
  // from her Iyashi pack for one session.
  // hz:0e9fdf20:D4: escondido (clases) es uno: las personas de una cita que no salió apartaban y cobraban de más sin verse.
  const [partySize, setPartySize] = useState(String(personasDeLaMesa ?? ((!hidePartySize && initialData?.partySize) || 1)))
  const [requests, setRequests] = useState(initialData?.specialRequests ?? '')
  useEffect(() => { onPartySizeChange?.(Number(partySize) || 1) }, [partySize])
  const [errors, setErrors] = useState<Record<string, string>>({})

  // Stable submit fn the parent (sidebar Reserva-cita button) can call. We
  // keep the latest handleSubmit in a ref so the exposed function always
  // closes over fresh state, but the function identity itself is stable.
  const submitRef = useRef<(() => void) | null>(null)
  const draftRef = useRef<GuestFormData>({ guestPhone: '', guestName: '' })
  // Con su cuenta abierta, el teléfono y el correo de la cuenta no se editan aquí: se manda el que se ve, no uno escrito antes de entrar.
  draftRef.current = {
    guestPhone: loggedInCustomer?.phone || phone,
    guestName: name,
    guestEmail: loggedInCustomer?.email || email || undefined,
    partySize: partySize ? Number(partySize) : undefined,
    specialRequests: requests || undefined,
  }

  // Pre-fill from logged-in customer
  useEffect(() => {
    if (loggedInCustomer) {
      if (loggedInCustomer.phone && !phone) setPhone(loggedInCustomer.phone)
      if (loggedInCustomer.firstName && !name) {
        const fullName = [loggedInCustomer.firstName, loggedInCustomer.lastName].filter(Boolean).join(' ')
        setName(fullName)
      }
      if (loggedInCustomer.email && !email) setEmail(loggedInCustomer.email)
    }
  }, [loggedInCustomer])

  // hz:a71fa74a:D9: en el celular el botón va abajo y los campos quedan arriba de lo que se ve. Al centro, donde no lo tapan el
  // encabezado ni los botones fijos; y en el mismo toque, que es cuando iOS deja abrir el teclado. El foco va sin `preventScroll`: dentro
  // de un iframe de otro sitio, en Safari sólo el foco de un campo mueve la página de afuera (medido en WebKit, 24-dic).
  const form = useRef<HTMLFormElement>(null)
  function senalarFaltantes(errs: Record<string, string>) {
    setErrors(errs)
    const campo = form.current?.querySelector<HTMLElement>(Object.keys(errs).map(e => CAMPO[e]).join())
    campo?.scrollIntoView?.({ block: 'center', behavior: 'instant' })
    campo?.focus()
  }

  function handleSubmit(e: Event) {
    e.preventDefault()
    if (isSubmitting) return
    const schema = createSchema(
      venueInfo.publicBooking.requireEmail,
      venueInfo.publicBooking.requirePhone,
    )
    const result = schema.safeParse(draftRef.current)

    if (!result.success) {
      const errs: Record<string, string> = {}
      for (const issue of result.error.issues) {
        const field = issue.path[0] as string
        if (field === 'guestPhone') errs.guestPhone = issue.code === 'custom' ? t('validation.phoneShort') : t('validation.phoneRequired')
        else if (field === 'guestName') errs.guestName = t('validation.nameRequired')
        else if (field === 'guestEmail') errs.guestEmail = venueInfo.publicBooking.requireEmail ? t('validation.emailRequired') : t('validation.emailInvalid')
        else errs[field] = '' // personas o nota: sin texto propio, se señala el campo
      }
      senalarFaltantes(errs)
      return
    }

    // Validate party size against CLASS slot remaining capacity
    if (selectedSlot?.remaining != null) {
      const requestedSize = result.data.partySize ?? 1
      if (requestedSize > selectedSlot.remaining) {
        senalarFaltantes({ partySize: t(selectedSlot.remaining === 1 ? 'validation.partySizeExceeded_one' : 'validation.partySizeExceeded', { count: selectedSlot.remaining }) })
        return
      }
    }

    setErrors({})
    onSubmit(result.data as GuestFormData)
  }

  // Refresh the ref every render so the registered submit always sees the
  // latest field state. registerSubmit is called once on mount with a stable
  // wrapper, and again with null on unmount so the parent can clear.
  submitRef.current = () => {
    handleSubmit({ preventDefault: () => {} } as Event)
  }
  useLayoutEffect(() => {
    registerSubmit?.(() => submitRef.current?.())
    registerDraft?.(() => draftRef.current)
    return () => {
      registerSubmit?.(null)
      registerDraft?.(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isLoggedIn = !!loggedInCustomer && !!(loggedInCustomer.phone || loggedInCustomer.email)

  return (
    <form ref={form} onSubmit={handleSubmit}>
      <h2 style={{ fontSize: '16px', fontWeight: '600', marginBottom: '20px', color: 'var(--avq-fg, #111827)' }}>
        {t('form.title')}
      </h2>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>

        {/* Logged-in customer banner */}
        {isLoggedIn && (
          <div style={{
            padding: '12px 16px', borderRadius: '12px',
            background: 'color-mix(in srgb, var(--avq-accent, #6366f1) 6%, var(--avq-bg, #fff))',
            border: '1px solid color-mix(in srgb, var(--avq-accent, #6366f1) 15%, var(--avq-border, #e8eaed))',
            display: 'flex', alignItems: 'center', gap: '10px',
          }}>
            <div style={{
              width: '32px', height: '32px', borderRadius: '50%', flexShrink: 0,
              background: 'var(--avq-accent, #6366f1)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '13px', fontWeight: '700', color: '#ffffff',
            }}>
              {(loggedInCustomer!.firstName ?? loggedInCustomer!.email ?? '?').charAt(0).toUpperCase()}
            </div>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: '13px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>
                {t('form.bookingAs', { name: name || loggedInCustomer!.email || '' })}
              </p>
              {loggedInCustomer!.email && (
                <p style={{ margin: 0, fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {loggedInCustomer!.email}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Phone */}
        {!isLoggedIn || !loggedInCustomer?.phone ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label for="avq-phone" style={{ fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
              {t('form.phone')}{venueInfo.publicBooking.requirePhone ? ' *' : ''}
            </label>
            <Input
              id="avq-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={16}
              value={phone}
              placeholder={t('form.phonePlaceholder')}
              onInput={(e) => {
                const campo = e.target as HTMLInputElement
                const limpio = soloTelefono(campo.value)
                campo.value = limpio // si sólo tecleó una letra, el estado no cambia y el campo la seguiría enseñando
                setPhone(limpio)
              }}
              error={errors.guestPhone}
            />
            {errors.guestPhone && <p style={{ margin: 0, fontSize: '12px', color: '#ef4444' }}>{errors.guestPhone}</p>}
          </div>
        ) : null}

        {/* Name */}
        {!isLoggedIn || !loggedInCustomer?.firstName ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label for="avq-name" style={{ fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
              {t('form.name')} *
            </label>
            <Input
              id="avq-name"
              value={name}
              placeholder={t('form.namePlaceholder')}
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
              error={errors.guestName}
            />
            {errors.guestName && <p style={{ margin: 0, fontSize: '12px', color: '#ef4444' }}>{errors.guestName}</p>}
          </div>
        ) : null}

        {/* Email */}
        {!isLoggedIn || !loggedInCustomer?.email ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label for="avq-email" style={{ fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
              {venueInfo.publicBooking.requireEmail ? `${t('form.email').replace(' (optional)', '').replace(' (opcional)', '')} *` : t('form.email')}
            </label>
            <Input
              id="avq-email"
              type="email"
              value={email}
              placeholder={t('form.emailPlaceholder')}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
              error={errors.guestEmail}
            />
            {errors.guestEmail && <p style={{ margin: 0, fontSize: '12px', color: '#ef4444' }}>{errors.guestEmail}</p>}
          </div>
        ) : null}

        {/* Party size — hidden when spots were pre-selected OR when
         *  hidePartySize is set (e.g. /classes flow: one spot per booking). */}
        {hidePartySize ? null : selectedSpotCount && selectedSpotCount > 0 ? (
          <div style={{
            padding: '12px 16px', borderRadius: '10px',
            background: 'color-mix(in srgb, var(--avq-accent, #6366f1) 6%, var(--avq-bg, #fff))',
            border: '1px solid color-mix(in srgb, var(--avq-accent, #6366f1) 15%, var(--avq-border, #e8eaed))',
            fontSize: '13px', color: 'var(--avq-fg, #111827)',
            display: 'flex', alignItems: 'center', gap: '8px',
          }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--avq-accent, #6366f1)" stroke-width="2"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></svg>
            {t(selectedSpotCount === 1 ? 'seats.selectedCount_one' : 'seats.selectedCount', { count: selectedSpotCount })}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label for="avq-party" style={{ fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
              {t('form.partySize')}
            </label>
            <Input
              id="avq-party"
              type="number"
              value={partySize}
              min={1}
              max={selectedSlot?.remaining != null ? selectedSlot.remaining : 100}
              onInput={(e) => setPartySize((e.target as HTMLInputElement).value)}
              error={errors.partySize}
            />
            {errors.partySize && <p style={{ margin: 0, fontSize: '12px', color: '#ef4444' }}>{errors.partySize}</p>}
          </div>
        )}

        {/* Special requests (en clases la nota vive en «Confirma tu reserva») */}
        {!sinPeticiones && <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <label for="avq-requests" style={{ fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)' }}>
            {t('form.specialRequests')}
          </label>
          <Textarea
            id="avq-requests"
            value={requests}
            placeholder={t('form.specialRequestsPlaceholder')}
            onInput={(e) => setRequests((e.target as HTMLTextAreaElement).value)}
            rows={3}
          />
        </div>}

        {!hideSubmitButton && (
          <Button type="submit" fullWidth disabled={isSubmitting}>
            {isSubmitting ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><Spinner size={16} />{t('form.submitting')}</span>
            ) : t('form.submit')}
          </Button>
        )}
      </div>
    </form>
  )
}
