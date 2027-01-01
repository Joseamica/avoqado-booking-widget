import { h, type ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { Product, CreditPackPublic } from '../types'
import type { TFunction } from '../i18n'
import { reservasDe, textoDeVigencia, totalDeSesiones } from '../lib/credits'
import { tiposDe } from '../lib/palabras'
import { Spinner } from './ui/Spinner'
import { precio } from '../lib/precio'
import { ordenarPaquetes, renglonEnVenta } from '../lib/paquetes'
import { EtiquetaDestacada, LineaDePrecio, atributosDePaquete, bordeDePaquete } from './ui/PaqueteExtras'

interface UnifiedLandingProps {
  /** Product list from venueInfo — used to decide which CTAs to surface. */
  products: Product[]
  /** Recibe reservas de mesa en línea (`tableBooking`): aunque no tenga servicios, «Reservar» lleva al calendario (hz:dfe25992:D21). */
  reservaMesa?: boolean
  /** Lo que se lee en «Reservar» si el SERVIDOR dice que no recibe mesas en línea y tampoco hay otra cosa que reservar. */
  noRecibe?: ComponentChildren
  /** Credit packs the venue offers (loaded async — empty array = none configured). */
  creditPacks: CreditPackPublic[]
  /** Customer picked the appointments path. Switches flowType + URL. */
  onPickAppointments: () => void
  /** Customer picked the classes path. Switches flowType + URL. */
  onPickClasses: () => void
  /** Customer wants to buy a specific credit pack — opens checkout flow. */
  onBuyPack: (pack: CreditPackPublic) => void
  /** Pack ID currently being processed (after checkout submit). */
  buyingPackId: string | null
  /** Tab to start on. Defaults to 'book'; switches to 'packs' when the customer
   *  just returned from a successful Stripe checkout so they immediately see
   *  the credits they just bought. */
  initialTab?: Tab
  /** Avisa la pestaña que se ve (la página marca «Paquetes» en su barra). */
  onTabChange?: (tab: Tab) => void
  /** Phase 7: hero photo URL — when present, renders a full-bleed banner
   *  above the title. Falls back to a subtle gradient when null. */
  heroImageUrl?: string | null
  /** Phase 7: venue display name shown over the hero (or in the title). */
  venueName?: string
  t: TFunction
}

export type Tab = 'book' | 'packs'

/**
 * Square-style picker shown when the customer lands on /<slug> with no flow
 * segment. Two big CTAs (appointments / classes) plus a tab to browse + buy
 * credit packs via Stripe checkout (Phase 4).
 *
 * If the venue only has one type of product (e.g. only classes), the parent
 * skips this landing and routes directly to the matching flow — so the picker
 * never shows when it's pointless.
 */
export function UnifiedLanding({
  products,
  reservaMesa,
  noRecibe,
  creditPacks,
  onPickAppointments,
  onPickClasses,
  onBuyPack,
  buyingPackId,
  initialTab,
  heroImageUrl,
  venueName,
  onTabChange,
  t,
}: UnifiedLandingProps) {
  const [tab, setTab] = useState<Tab>(initialTab ?? 'book')
  // La página marca «Paquetes» en su barra mientras se ve esta pestaña (codex r3 #3); al salir de la portada, ya no.
  useEffect(() => { onTabChange?.(tab) }, [tab])
  useEffect(() => () => onTabChange?.('book'), [])
  const hasClasses = products.some(p => p.type === 'CLASS')
  const hasAppointments = products.some(p => p.type !== 'CLASS')
  const hasPacks = creditPacks.length > 0

  return (
    <div class="avq-animate-in" style={{ padding: '4px 0 16px' }}>
      {/* Phase 7: hero banner above the picker. Only renders when the venue
          uploaded a photo — without a photo we keep the existing tighter
          layout to avoid an empty placeholder eating screen real estate. */}
      {heroImageUrl && (
        <div
          style={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16/9',
            maxHeight: '280px',
            borderRadius: '14px',
            overflow: 'hidden',
            marginBottom: '20px',
            backgroundImage: `linear-gradient(180deg, rgba(0,0,0,0) 50%, rgba(0,0,0,0.6) 100%), url('${heroImageUrl}')`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          {venueName && (
            <div style={{
              position: 'absolute',
              left: '20px',
              right: '20px',
              bottom: '16px',
              color: '#ffffff',
              fontSize: '24px',
              fontWeight: '700',
              letterSpacing: '-0.5px',
              lineHeight: '1.1',
              textShadow: '0 1px 8px rgba(0,0,0,0.4)',
            }}>
              {venueName}
            </div>
          )}
        </div>
      )}

      {/* Tab switcher — only shown when packs exist; otherwise the CTAs alone are clearer */}
      {hasPacks && (
        <div
          role="tablist"
          style={{
            display: 'flex',
            gap: '6px',
            padding: '4px',
            background: 'var(--avq-muted, #f3f4f6)',
            borderRadius: '12px',
            marginBottom: '20px',
          }}
        >
          <TabButton active={tab === 'book'} onClick={() => setTab('book')}>
            {t('landing.tabBook')}
          </TabButton>
          <TabButton active={tab === 'packs'} onClick={() => setTab('packs')}>
            {t('landing.tabPacks')}
          </TabButton>
        </div>
      )}

      {tab === 'book' ? (products.length === 0 && noRecibe ? noRecibe :
        <BookTab
          hasAppointments={hasAppointments}
          hasClasses={hasClasses}
          soloMesa={!!reservaMesa && products.length === 0}
          onPickAppointments={onPickAppointments}
          onPickClasses={onPickClasses}
          t={t}
        />
      ) : (
        <PacksTab
          packs={creditPacks}
          onBuyPack={onBuyPack}
          buyingPackId={buyingPackId}
          t={t}
        />
      )}
    </div>
  )
}

// ─── Tab: Book (two CTAs) ─────────────────────────────────────────────

function BookTab({
  hasAppointments,
  hasClasses,
  soloMesa,
  onPickAppointments,
  onPickClasses,
  t,
}: {
  hasAppointments: boolean
  hasClasses: boolean
  soloMesa: boolean
  onPickAppointments: () => void
  onPickClasses: () => void
  t: TFunction
}) {
  return (
    <div>
      <h2 style={titleStyle()}>{t('landing.title')}</h2>
      <p style={subtitleStyle()}>{t('landing.subtitle')}</p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {(hasAppointments || soloMesa) && (
          <button type="button" onClick={onPickAppointments} style={ctaCardStyle()}>
            <div style={ctaIconStyle('accent')}>
              <CalendarIcon />
            </div>
            <div style={{ textAlign: 'left', flex: 1 }}>
              <div style={ctaTitleStyle()}>{t(soloMesa ? 'manage.table' : 'landing.appointmentsTitle')}</div>
              <div style={ctaSubtitleStyle()}>{t(soloMesa ? 'date.title' : 'landing.appointmentsSubtitle')}</div>
            </div>
            <ChevronIcon />
          </button>
        )}

        {hasClasses && (
          <button type="button" onClick={onPickClasses} style={ctaCardStyle()}>
            <div style={ctaIconStyle('success')}>
              <YogaIcon />
            </div>
            <div style={{ textAlign: 'left', flex: 1 }}>
              <div style={ctaTitleStyle()}>{t('landing.classesTitle')}</div>
              <div style={ctaSubtitleStyle()}>{t('landing.classesSubtitle')}</div>
            </div>
            <ChevronIcon />
          </button>
        )}

        {!hasAppointments && !hasClasses && !soloMesa && (
          <div style={emptyStateStyle()}>{t('service.noProducts')}</div>
        )}
      </div>
    </div>
  )
}

// ─── Tab: Packs (Stripe checkout) ─────────────────────────────────────

function PacksTab({
  packs,
  onBuyPack,
  buyingPackId,
  t,
}: {
  packs: CreditPackPublic[]
  onBuyPack: (pack: CreditPackPublic) => void
  buyingPackId: string | null
  t: TFunction
}) {
  return (
    <div>
      <h2 style={titleStyle()}>{t('landing.packsTitle')}</h2>
      <p style={subtitleStyle()}>{t('landing.packsSubtitle', { reservas: reservasDe(t, tiposDe(packs.flatMap(p => p.items))) })}</p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {ordenarPaquetes(packs).map(pack => (
          <PackCard key={pack.id} pack={pack} packs={packs} onBuy={onBuyPack} loading={buyingPackId === pack.id} t={t} />
        ))}
      </div>
    </div>
  )
}

function PackCard({
  pack,
  packs,
  onBuy,
  loading,
  t,
}: {
  pack: CreditPackPublic
  packs: CreditPackPublic[]
  onBuy: (pack: CreditPackPublic) => void
  loading: boolean
  t: TFunction
}) {
  const totalSessions = totalDeSesiones(pack.items)
  const productNames = Array.from(new Set(pack.items.map(i => i.product.name)))
  // D679: un paquete con renglón Ilimitado dice «Ilimitado», nunca 99,999. D687: un renglón por clase («Ilimitado · Yoga»).
  // hz:cf6cbc51:D5: también si alguno sirve para varias («8 clases · Sirve para Hatha y Yin»).
  const summary =
    totalSessions === 'ilimitado' || pack.items.some(i => i.covers)
      ? pack.items.map(i => i.unlimited || i.covers ? `${renglonEnVenta(t, i).cuanto} · ${renglonEnVenta(t, i).para}` : `${i.quantity} × ${i.product.name}`)
      : [productNames.length === 1
          ? `${totalSessions} × ${productNames[0]}`
          : t('landing.packSummary', { count: totalSessions })]

  return (
    <div
      {...atributosDePaquete(pack)}
      style={{
        padding: '16px',
        borderRadius: '14px',
        border: bordeDePaquete(pack),
        background: 'var(--avq-bg, #ffffff)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
      }}
    >
      <EtiquetaDestacada pack={pack} />
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: '17px', fontWeight: '600', color: 'var(--avq-fg, #111827)' }}>{pack.name}</div>
          {pack.description && (
            <div style={{ fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px', lineHeight: '1.4' }}>
              {pack.description}
            </div>
          )}
          <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '6px' }}>
            {summary.map((line, i) => <div key={i}>{line}</div>)}
          </div>
          {totalSessions === 'ilimitado' && (
            <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #6b7280)', marginTop: '2px' }}>{t('creditPacks.unlimitedPersonal')}</div>
          )}
          {pack.validityDays != null && pack.validityDays > 0 && (
            <div style={{ fontSize: '12px', color: 'var(--avq-muted-fg, #9ca3af)', marginTop: '2px' }}>
              {pack.validityStartsOnFirstClass
                ? textoDeVigencia(t, pack)
                : t(pack.validityDays === 1 ? 'landing.validityOne' : 'landing.validity', { days: pack.validityDays })}
            </div>
          )}
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: '20px', fontWeight: '700', color: 'var(--avq-fg, #111827)', whiteSpace: 'nowrap' }}>
            {formatPrice(pack.price, pack.currency)}
          </div>
        </div>
      </div>

      <LineaDePrecio pack={pack} packs={packs} t={t} />

      <button
        type="button"
        onClick={() => onBuy(pack)}
        disabled={loading}
        style={{
          width: '100%',
          padding: '14px 16px',
          minHeight: '52px',
          borderRadius: '10px',
          border: 'none',
          background: loading ? 'var(--avq-muted-fg, #9ca3af)' : 'var(--avq-accent, #6366f1)',
          color: '#ffffff',
          fontSize: '16px',
          fontWeight: '600',
          cursor: loading ? 'not-allowed' : 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
        }}
      >
        {loading ? <Spinner size={14} /> : null}
        {loading ? t('landing.processing') : t('landing.buyButton')}
      </button>
    </div>
  )
}

// ─── shared bits ──────────────────────────────────────────────────────

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: any }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      style={{
        flex: 1,
        padding: '8px 12px',
        borderRadius: '8px',
        border: 'none',
        background: active ? 'var(--avq-bg, #ffffff)' : 'transparent',
        color: active ? 'var(--avq-fg, #111827)' : 'var(--avq-muted-fg, #6b7280)',
        fontSize: '13px',
        fontWeight: '600',
        cursor: 'pointer',
        boxShadow: active ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
        transition: 'background 0.15s ease, color 0.15s ease',
      }}
    >
      {children}
    </button>
  )
}

function formatPrice(amount: number, currency: string): string {
  return precio(amount, currency) // diseño 18-nov: un solo formato (src/lib/precio.ts)
}

function titleStyle(): h.JSX.CSSProperties {
  return { fontSize: '20px', fontWeight: '600', color: 'var(--avq-fg, #111827)', margin: '0 0 6px', textAlign: 'center' }
}
function subtitleStyle(): h.JSX.CSSProperties {
  return { fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', margin: '0 0 24px', textAlign: 'center' }
}
function ctaCardStyle(): h.JSX.CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    width: '100%',
    padding: '18px 16px',
    borderRadius: '14px',
    border: '1px solid var(--avq-border, #e8eaed)',
    background: 'var(--avq-bg, #ffffff)',
    cursor: 'pointer',
    transition: 'border-color 0.15s ease, transform 0.05s ease',
  }
}
function ctaIconStyle(variant: 'accent' | 'success'): h.JSX.CSSProperties {
  const bg =
    variant === 'accent'
      ? 'color-mix(in srgb, var(--avq-accent, #6366f1) 12%, var(--avq-bg))'
      : 'var(--avq-success-bg, #ecfdf5)'
  const fg =
    variant === 'accent' ? 'var(--avq-accent, #6366f1)' : 'var(--avq-success-fg, #047857)'
  return {
    width: '48px',
    height: '48px',
    borderRadius: '12px',
    background: bg,
    color: fg,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  }
}
function ctaTitleStyle(): h.JSX.CSSProperties {
  return { fontSize: '15px', fontWeight: '600', color: 'var(--avq-fg, #111827)', marginBottom: '2px' }
}
function ctaSubtitleStyle(): h.JSX.CSSProperties {
  return { fontSize: '13px', color: 'var(--avq-muted-fg, #6b7280)', lineHeight: '1.35' }
}
function emptyStateStyle(): h.JSX.CSSProperties {
  return { padding: '32px 16px', textAlign: 'center', color: 'var(--avq-muted-fg, #6b7280)', fontSize: '14px' }
}

// ─── inline icons ─────────────────────────────────────────────────────

function CalendarIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  )
}

function YogaIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="5" r="2" />
      <path d="M12 7v4l-3 4 1 6m2-10 3 4-1 6" />
      <path d="M5 11h14" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #9ca3af)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style={{ flexShrink: 0 }}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  )
}
