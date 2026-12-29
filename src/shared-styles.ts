import { bindCustomerSessionToVenue } from './state/booking'
import { fijarIdioma } from './i18n'

/** Shared CSS for all Avoqado widget custom elements. */
export const SHARED_CSS = `
  /* No se pinta: le dice a lib/temaDelFondo de qué color es la hoja del navegador detrás de un sitio sin fondo (hz:dfe25992:D19). */
  :host { column-rule-color: Canvas; }
  :host { display: block; font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
  .avq-root { box-sizing: border-box; }
  *, *::before, *::after { box-sizing: inherit; }
  [data-avq-theme="light"] { --avq-bg: #ffffff; --avq-fg: #111827; --avq-muted: #f8f9fb; --avq-muted-hover: #eef0f4; --avq-muted-fg: #6b7280; --avq-border: #e8eaed; --avq-card-shadow: 0 1px 3px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.02);
    --avq-success-bg: color-mix(in srgb, #16a34a 8%, var(--avq-bg)); --avq-success-border: color-mix(in srgb, #16a34a 22%, transparent); --avq-success-fg: #15803d; --avq-success-accent: #16a34a;
    --avq-warning-bg: color-mix(in srgb, #f59e0b 9%, var(--avq-bg)); --avq-warning-border: color-mix(in srgb, #f59e0b 24%, transparent); --avq-warning-fg: #92400e; --avq-warning-accent: #d97706;
    --avq-danger-bg: #fef2f2; --avq-danger-border: #fecaca; --avq-danger-fg: #991b1b; --avq-danger-accent: #b91c1c;
    --avq-ease: cubic-bezier(0.25, 1, 0.5, 1); }
  [data-avq-theme="dark"] { --avq-bg: #0f172a; --avq-fg: #f8fafc; --avq-muted: #1e293b; --avq-muted-hover: #334155; --avq-muted-fg: #94a3b8; --avq-border: #334155; --avq-card-shadow: 0 1px 3px rgba(0,0,0,0.3), 0 1px 2px rgba(0,0,0,0.2);
    --avq-success-bg: color-mix(in srgb, #22c55e 14%, var(--avq-bg)); --avq-success-border: color-mix(in srgb, #22c55e 32%, transparent); --avq-success-fg: #86efac; --avq-success-accent: #22c55e;
    --avq-warning-bg: color-mix(in srgb, #f59e0b 14%, var(--avq-bg)); --avq-warning-border: color-mix(in srgb, #f59e0b 32%, transparent); --avq-warning-fg: #fcd34d; --avq-warning-accent: #fbbf24;
    --avq-danger-bg: color-mix(in srgb, #ef4444 14%, var(--avq-bg)); --avq-danger-border: color-mix(in srgb, #ef4444 32%, transparent); --avq-danger-fg: #fca5a5; --avq-danger-accent: #ef4444;
    --avq-ease: cubic-bezier(0.25, 1, 0.5, 1); }
  [data-avq-theme="auto"] { --avq-bg: #ffffff; --avq-fg: #111827; --avq-muted: #f8f9fb; --avq-muted-hover: #eef0f4; --avq-muted-fg: #6b7280; --avq-border: #e8eaed; --avq-card-shadow: 0 1px 3px rgba(0,0,0,0.04), 0 1px 2px rgba(0,0,0,0.02);
    --avq-success-bg: color-mix(in srgb, #16a34a 8%, var(--avq-bg)); --avq-success-border: color-mix(in srgb, #16a34a 22%, transparent); --avq-success-fg: #15803d; --avq-success-accent: #16a34a;
    --avq-warning-bg: color-mix(in srgb, #f59e0b 9%, var(--avq-bg)); --avq-warning-border: color-mix(in srgb, #f59e0b 24%, transparent); --avq-warning-fg: #92400e; --avq-warning-accent: #d97706;
    --avq-danger-bg: #fef2f2; --avq-danger-border: #fecaca; --avq-danger-fg: #991b1b; --avq-danger-accent: #b91c1c;
    --avq-ease: cubic-bezier(0.25, 1, 0.5, 1); }
  @media (prefers-color-scheme: dark) {
    [data-avq-theme="auto"] { --avq-bg: #0f172a; --avq-fg: #f8fafc; --avq-muted: #1e293b; --avq-muted-hover: #334155; --avq-muted-fg: #94a3b8; --avq-border: #334155; --avq-card-shadow: 0 1px 3px rgba(0,0,0,0.3), 0 1px 2px rgba(0,0,0,0.2);
      --avq-success-bg: color-mix(in srgb, #22c55e 14%, var(--avq-bg)); --avq-success-border: color-mix(in srgb, #22c55e 32%, transparent); --avq-success-fg: #86efac; --avq-success-accent: #22c55e;
      --avq-warning-bg: color-mix(in srgb, #f59e0b 14%, var(--avq-bg)); --avq-warning-border: color-mix(in srgb, #f59e0b 32%, transparent); --avq-warning-fg: #fcd34d; --avq-warning-accent: #fbbf24;
      --avq-danger-bg: color-mix(in srgb, #ef4444 14%, var(--avq-bg)); --avq-danger-border: color-mix(in srgb, #ef4444 32%, transparent); --avq-danger-fg: #fca5a5; --avq-danger-accent: #ef4444; }
  }
  /* Inherit page bg instead of painting our own — keeps the widget flush
     with the host (book.avoqado.io) so it doesn't look like a floating panel.
     External embeds that want their own bg can wrap the element with one. */
  .avq-root { background: transparent; color: var(--avq-fg, #111827); font-family: var(--avq-font, inherit); }
  .animate-spin { animation: spin 1s linear infinite; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes avq-fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
  @keyframes avq-scaleIn { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }
  @keyframes avq-checkmark { 0% { stroke-dashoffset: 24; } 100% { stroke-dashoffset: 0; } }
  @keyframes avq-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.6; } }
  .avq-animate-in { animation: avq-fadeIn 0.35s ease-out; }
  .avq-animate-scale { animation: avq-scaleIn 0.3s ease-out; }
  /* Respect users who prefer no/less motion (vestibular sensitivity, cognitive load).
     We keep loading spinners (functional) but cancel decorative entrances and shorten
     all transitions to a token (1ms) so they're effectively instant without breaking layout. */
  @media (prefers-reduced-motion: reduce) {
    .avq-animate-in, .avq-animate-scale { animation: none !important; }
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
      scroll-behavior: auto !important;
    }
    .animate-spin { animation: spin 1s linear infinite !important; } /* keep spinner — it's a functional indicator */
  }
  .space-y-1 > * + * { margin-top: 0.25rem; }
  .space-y-1\\.5 > * + * { margin-top: 0.375rem; }
  .space-y-2 > * + * { margin-top: 0.5rem; }
  .space-y-3 > * + * { margin-top: 0.75rem; }
  .space-y-4 > * + * { margin-top: 1rem; }
  .space-y-5 > * + * { margin-top: 1.25rem; }
  .space-y-6 > * + * { margin-top: 1.5rem; }
  .flex { display: flex; }
  .flex-1 { flex: 1 1 0%; }
  .flex-wrap { flex-wrap: wrap; }
  .flex-shrink-0 { flex-shrink: 0; }
  .flex-col { flex-direction: column; }
  .items-center { align-items: center; }
  .items-start { align-items: flex-start; }
  .justify-center { justify-content: center; }
  .justify-between { justify-content: space-between; }
  .gap-1 { gap: 0.25rem; }
  .gap-2 { gap: 0.5rem; }
  .gap-3 { gap: 0.75rem; }
  .gap-4 { gap: 1rem; }
  .grid { display: grid; }
  .grid-cols-7 { grid-template-columns: repeat(7, minmax(0, 1fr)); }
  .w-full { width: 100%; }
  .w-12 { width: 3rem; }
  .h-4 { height: 1rem; }
  .h-5 { height: 1.25rem; }
  .h-8 { height: 2rem; }
  .h-11 { height: 2.75rem; }
  .h-12 { height: 3rem; }
  .h-16 { height: 4rem; }
  .h-1\\.5 { height: 0.375rem; }
  .min-w-\\[72px\\] { min-width: 72px; }
  .max-w-lg { max-width: 32rem; }
  /* Wide container for /classes view — desktop calendar grid + sidebar need room. */
  .avq-wide { max-width: 1100px; }
  /* Wide container for /appointments — wizard column + venue sidebar. Must
     match the host page's body.flow-appointments .shell width (1180px in
     public/index.html); when this was 880px it clamped the layout to a narrow
     island and the wider shell did nothing — the wizard looked cramped on
     desktop. Keep the two values in sync. */
  .avq-mid { max-width: 1180px; }
  .mx-auto { margin-left: auto; margin-right: auto; }
  .mb-2 { margin-bottom: 0.5rem; }
  .mb-3 { margin-bottom: 0.75rem; }
  .mb-4 { margin-bottom: 1rem; }
  .mb-6 { margin-bottom: 1.5rem; }
  .mt-0\\.5 { margin-top: 0.125rem; }
  .mt-1 { margin-top: 0.25rem; }
  .mt-2 { margin-top: 0.5rem; }
  .mt-8 { margin-top: 2rem; }
  .m-0\\.5 { margin: 0.125rem; }
  .px-3 { padding-left: 0.75rem; padding-right: 0.75rem; }
  .px-4 { padding-left: 1rem; padding-right: 1rem; }
  .py-1 { padding-top: 0.25rem; padding-bottom: 0.25rem; }
  .py-2 { padding-top: 0.5rem; padding-bottom: 0.5rem; }
  .py-2\\.5 { padding-top: 0.625rem; padding-bottom: 0.625rem; }
  .py-3 { padding-top: 0.75rem; padding-bottom: 0.75rem; }
  .py-4 { padding-top: 1rem; padding-bottom: 1rem; }
  .py-6 { padding-top: 1.5rem; padding-bottom: 1.5rem; }
  .py-8 { padding-top: 2rem; padding-bottom: 2rem; }
  .py-16 { padding-top: 4rem; padding-bottom: 4rem; }
  .p-1\\.5 { padding: 0.375rem; }
  .p-4 { padding: 1rem; }
  .pt-2 { padding-top: 0.5rem; }
  .pt-3 { padding-top: 0.75rem; }
  .text-xs { font-size: 0.75rem; line-height: 1rem; }
  .text-sm { font-size: 0.875rem; line-height: 1.25rem; }
  .text-base { font-size: 1rem; line-height: 1.5rem; }
  .text-lg { font-size: 1.125rem; line-height: 1.75rem; }
  .text-xl { font-size: 1.25rem; line-height: 1.75rem; }
  .text-2xl { font-size: 1.5rem; line-height: 2rem; }
  .text-3xl { font-size: 1.875rem; line-height: 2.25rem; }
  .font-medium { font-weight: 500; }
  .font-semibold { font-weight: 600; }
  .font-bold { font-weight: 700; }
  .tracking-wider { letter-spacing: 0.05em; }
  .text-center { text-align: center; }
  .text-left { text-align: left; }
  .text-right { text-align: right; }
  .rounded-lg { border-radius: 0.5rem; }
  .rounded-xl { border-radius: 0.75rem; }
  .rounded-full { border-radius: 9999px; }
  .border { border-width: 1px; border-style: solid; }
  .border-2 { border-width: 2px; border-style: solid; }
  .border-b { border-bottom-width: 1px; border-bottom-style: solid; }
  .border-t { border-top-width: 1px; border-top-style: solid; }
  .relative { position: relative; }
  .fixed { position: fixed; }
  .bottom-4 { bottom: 1rem; }
  .left-1\\/2 { left: 50%; }
  .z-50 { z-index: 50; }
  .-translate-x-1\\/2 { transform: translateX(-50%); }
  .object-cover { object-fit: cover; }
  .overflow-hidden { overflow: hidden; }
  .transition-all { transition: all 0.2s cubic-bezier(0.4,0,0.2,1); }
  .transition-colors { transition: color 0.2s ease, background-color 0.2s ease, border-color 0.2s ease; }
  .transition-opacity { transition: opacity 0.2s ease; }
  .duration-300 { transition-duration: 300ms; }
  .opacity-30 { opacity: 0.3; }
  .opacity-50 { opacity: 0.5; }
  .cursor-not-allowed { cursor: not-allowed; }
  .invisible { visibility: hidden; }
  .shadow-lg { box-shadow: 0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -2px rgba(0,0,0,0.05); }
  .focus\\:outline-none:focus { outline: none; }
  .focus\\:ring-2:focus { box-shadow: 0 0 0 3px color-mix(in srgb, var(--avq-accent, #6366f1) 25%, transparent); }
  .disabled\\:opacity-50:disabled { opacity: 0.5; }
  .disabled\\:cursor-not-allowed:disabled { cursor: not-allowed; }
  .hover\\:opacity-90:hover { opacity: 0.9; }
  .inline-flex { display: inline-flex; }
  .inline-block { display: inline-block; }
  .block { display: block; }
  .underline { text-decoration: underline; }
  .bg-green-100 { background-color: #dcfce7; }
  .text-green-600 { color: #16a34a; }
  .text-green-800 { color: #166534; }
  .bg-yellow-100 { background-color: #fef9c3; }
  .text-yellow-600 { color: #ca8a04; }
  .text-yellow-800 { color: #854d0e; }
  .bg-red-50 { background-color: #fef2f2; }
  .bg-red-100 { background-color: #fee2e2; }
  .bg-red-600 { background-color: #dc2626; }
  .text-red-600 { color: #dc2626; }
  .text-red-700 { color: #b91c1c; }
  .text-red-800 { color: #991b1b; }
  .border-red-200 { border-color: #fecaca; }
  .border-red-500 { border-color: #ef4444; }
  .hover\\:bg-red-700:hover { background-color: #b91c1c; }
  .bg-blue-100 { background-color: #dbeafe; }
  .text-blue-800 { color: #1e40af; }
  .bg-orange-100 { background-color: #ffedd5; }
  .text-orange-800 { color: #9a3412; }
  .bg-gray-100 { background-color: #f3f4f6; }
  .text-gray-800 { color: #1f2937; }
  .text-white { color: #ffffff; }
  .avq-footer-link { color: var(--avq-muted-fg, #9ca3af); text-decoration: none; display: inline-flex; align-items: center; gap: 6px; transition: color 0.2s ease; }
  .avq-footer-link:hover { color: var(--avq-fg, #111827); }

  /* ===== Venue Chat (modal + FAB) ===== */
  .avq-chat-root { position: fixed; bottom: 24px; right: 24px; z-index: 2147483646; font-family: inherit; }
  .avq-chat-fab {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 12px 18px;
    background: #ffffff; color: #0f0f10;
    border: 1px solid rgba(15, 15, 16, 0.12);
    border-radius: 32px;
    font-size: 14px; font-weight: 600; font-family: inherit;
    cursor: pointer;
    box-shadow: 0 6px 20px rgba(15, 15, 16, 0.12);
    transition: box-shadow 0.15s ease, transform 0.15s ease;
  }
  .avq-chat-fab:hover { box-shadow: 0 10px 28px rgba(15, 15, 16, 0.18); transform: translateY(-1px); }
  .avq-chat-fab-icon { display: inline-flex; align-items: center; justify-content: center; line-height: 1; flex-shrink: 0; }
  .avq-chat-fab-icon svg { width: 18px; height: 18px; }
  /* Con teléfono abre WhatsApp: el botón sigue blanco y discreto; sólo el ícono lleva el verde de WhatsApp (founder, 28-nov). */
  .avq-chat-fab-wa .avq-chat-fab-icon { color: #16a34a; }

  .avq-chat-overlay {
    position: fixed; inset: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 2147483647;
    display: flex; align-items: flex-end; justify-content: flex-end;
    padding: 16px;
  }
  .avq-chat-modal {
    width: 100%; max-width: 380px;
    height: min(560px, 90vh);
    background: #fff; border-radius: 14px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.3);
    display: flex; flex-direction: column; overflow: hidden;
  }
  @media (max-width: 480px) {
    .avq-chat-overlay { padding: 0; align-items: stretch; justify-content: stretch; }
    .avq-chat-modal { max-width: 100%; height: 100vh; height: 100dvh; border-radius: 0; }
  }
  .avq-chat-modal-head {
    display: flex; justify-content: space-between; align-items: center;
    padding: 14px 16px;
    border-bottom: 1px solid #eee;
    background: #fafafa;
    flex-shrink: 0;
  }
  .avq-chat-modal-head strong { font-size: 15px; font-weight: 600; color: #111; }
  .avq-chat-close {
    background: none; border: none;
    font-size: 24px; cursor: pointer;
    color: #666; padding: 0;
    width: 28px; height: 28px;
    display: flex; align-items: center; justify-content: center;
    line-height: 1;
  }

  .avq-chat-form { display: flex; flex-direction: column; gap: 12px; padding: 16px; overflow-y: auto; }
  .avq-chat-form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #444; font-family: inherit; }
  .avq-chat-form input,
  .avq-chat-form textarea {
    font: inherit; font-size: 14px;
    padding: 10px;
    border: 1px solid #ddd; border-radius: 8px;
    width: 100%; box-sizing: border-box;
    resize: vertical; color: #111; background: #fff;
  }
  .avq-chat-form input:focus,
  .avq-chat-form textarea:focus { outline: none; border-color: #111; box-shadow: 0 0 0 3px rgba(15,15,16,0.08); }

  .avq-chat-error { color: #c0392b; font-size: 13px; margin: 0; }
  .avq-chat-info { color: #555; font-size: 13px; padding: 16px; margin: 0; text-align: center; }

  .avq-chat-submit,
  .avq-chat-cancel,
  .avq-chat-send {
    font: inherit; font-size: 14px; font-weight: 600;
    padding: 10px 16px; border-radius: 8px;
    cursor: pointer; border: none;
  }
  .avq-chat-submit, .avq-chat-send { background: var(--avq-accent, #111); color: #fff; }
  .avq-chat-submit:disabled, .avq-chat-send:disabled { opacity: 0.55; cursor: not-allowed; }
  .avq-chat-cancel { background: #f1f1f1; color: #333; }

  .avq-chat-view { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .avq-chat-messages { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .avq-chat-bubble { max-width: 78%; padding: 8px 12px; border-radius: 14px; font-size: 14px; line-height: 1.4; word-wrap: break-word; }
  .avq-chat-bubble-customer { align-self: flex-end; background: var(--avq-accent, #111); color: #fff; border-bottom-right-radius: 4px; }
  .avq-chat-bubble-venue { align-self: flex-start; background: #f1f1f1; color: #111; border-bottom-left-radius: 4px; }
  .avq-chat-bubble-body { white-space: pre-wrap; }
  .avq-chat-bubble-time { font-size: 11px; opacity: 0.6; margin-top: 2px; }

  .avq-chat-composer { display: flex; gap: 8px; padding: 10px 12px; border-top: 1px solid #eee; background: #fff; flex-shrink: 0; }
  .avq-chat-composer textarea {
    flex: 1; font: inherit; font-size: 14px;
    padding: 8px;
    border: 1px solid #ddd; border-radius: 8px;
    resize: none; color: #111; background: #fff;
  }
  .avq-chat-composer textarea:focus { outline: none; border-color: #111; }
`

/** Create a Shadow DOM with shared styles and a render container. */
export function createShadowContainer(host: HTMLElement): { shadow: ShadowRoot; container: HTMLDivElement } {
  // Moverlo de lugar lo desconecta y lo vuelve a conectar: la sombra ya existe.
  if (host.shadowRoot) return { shadow: host.shadowRoot, container: host.shadowRoot.lastElementChild as HTMLDivElement }
  const shadow = host.attachShadow({ mode: 'open' })
  const styleEl = document.createElement('style')
  styleEl.textContent = SHARED_CSS
  shadow.appendChild(styleEl)
  const container = document.createElement('div')
  shadow.appendChild(container)
  return { shadow, container }
}

/**
 * El nombre del negocio (`venue`). Si el sitio que lo pega está guardado en utf-8 y no lo dice, el navegador lee «dermÃ©dica» en vez de
 * «dermédica»: se regresa a como era. Un nombre bien leído no cambia (hz:dfe25992:D24).
 */
export function venueDe(el: HTMLElement): string {
  const venue = el.getAttribute('venue') ?? ''
  try {
    return decodeURIComponent(escape(venue))
  } catch {
    return venue
  }
}

/** Read common attributes from a custom element. */
export function readCommonAttrs(el: HTMLElement) {
  const venue = venueDe(el)
  // Fase 0.B: the customer session is per venue. Bind it BEFORE the first
  // render so any mount effect that reads `customerToken` sees THIS venue's
  // token (and never another venue's). Idempotent.
  bindCustomerSessionToVenue(venue)
  const locale = (el.getAttribute('locale') ?? 'es') as 'en' | 'es'
  fijarIdioma(locale)
  return {
    venue,
    locale,
    // Default to light. Booking surfaces (landing, classes, appointments) all
    // ship a light visual language on book.avoqado.io; honoring the OS dark
    // preference produced unreadable text (white-on-white) on first paint
    // when the host page hadn't yet wired a `theme` override. Embeds that
    // explicitly want dark can still set theme="dark"; theme="auto" follows
    // the background it is pasted on, not the OS (lib/temaDelFondo).
    theme: (el.getAttribute('theme') ?? 'light') as 'light' | 'dark' | 'auto',
    accentColor: el.getAttribute('accent-color') ?? undefined,
  }
}
