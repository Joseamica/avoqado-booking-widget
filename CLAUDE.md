# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Reglas de entorno** — sesiones de IA en paralelo, y cuándo verificar según la carga de la
> máquina — están en el `CLAUDE.md` del workspace (`../CLAUDE.md`), que auto-carga junto con este
> archivo. Léelas antes de correr builds/tests o de tocar git.

## 🔴 CRITICAL — Ask which payment tier (and how it gets turned on) BEFORE building or changing anything

Avoqado is a tier-gated SaaS (**FREE · PRO · PREMIUM · ENTERPRISE**). Whenever you add a new
feature, modify existing behavior, or expose a new capability, **STOP and ask the founder which
paid tier it falls under** — then wire the gating to match. A change shipped without a tier
decision is unfinished: it either leaks paid value into a lower tier or hides a free capability
behind a paywall.

- **Backend (authoritative):** `avoqado-server/src/services/access/basePlan.service.ts` +
  `avoqado-server/src/middlewares/checkFeatureAccess.middleware.ts`. Obligatory gating questions:
  `avoqado-server/.claude/rules/feature-gating.md`. PREMIUM-only codes today: `CFDI`, `INVENTORY_TRACKING`.
- **Dashboard display/CTA map:** `avoqado-web-dashboard/src/config/plan-catalog.ts`
  (`TierId`, `PLAN_TIERS`, `getTierForFeature()` → FeatureGate upsell).
- **Enforcement status:** ✅ only **avoqado-web-dashboard** enforces tiers today.
  ⚠️ **avoqado-ios** and **avoqado-android** have NO tier gating yet — they will mirror the backend
  feature codes by exact name. Treat tier codes like permissions: a name mismatch fails silently.
- **Activación (regla completa en `../CLAUDE.md`):** el widget solo **lee** el estado del venue; si una capacidad
  está apagada, dilo — no la escondas en silencio.

## Commands

```bash
npm run dev      # Dev server at http://localhost:5176 (proxies /api → localhost:3000)
npm run build    # IIFE bundle → dist/widget.js
npm run preview  # Preview the built bundle
```

Deploy to CDN (Cloudflare Pages):
```bash
npx wrangler pages deploy dist --project-name avoqado-booking-widget
```

## Architecture

This is a Preact Web Component packaged as a single IIFE file (`dist/widget.js`). Any website can embed it with one `<script>` tag.

### Entry Point: `src/widget.ts`

Defines the `<avoqado-booking>` custom element. Key behavior:
- Creates a Shadow DOM to isolate styles from the host page
- CSS is written as a long inline string (Tailwind utility classes) injected directly into the shadow root — **not via the Tailwind plugin**. This is intentional to avoid Tailwind processing issues in Shadow DOM.
- Observed attributes: `venue`, `locale`, `theme`, `accent-color`, `mode`, `service-id`, `button-text`
- Public JS API: `element.open()` / `element.close()` for popup mode

### State: `src/state/booking.ts`

Preact Signals store. Steps: `0=loading, 1=service, 2=date, 3=time, 4=form, 5=confirmed, 6=manage`.

`hasServiceStep` is a computed signal: service step is skipped when the venue has ≤1 product, unless that product has modifiers (`pasaPorServicios`). `getStepConfig(hasService)` returns the correct step numbers depending on this.

`resetBooking(venueData)` resets all signals and navigates to the first real step.

### API: `src/api/booking.ts`

Plain `fetch()` wrapper — no axios. The `ngrok-skip-browser-warning: '1'` header is included on all requests (harmless in production, required for local dev via ngrok). Base URL comes from `VITE_API_URL` env var.

### i18n: `src/i18n/`

`createT(locale)` returns a `t(key, vars?)` function. Keys use dot notation (e.g. `"common.loading"`). Supported locales: `en`, `es` (default). `{{varName}}` interpolation syntax.

### Components: `src/components/`

- `BookingFlow.tsx` — Main orchestrator, reads signals and renders the correct step
- `ServiceSelector.tsx` — Product/service selection step
- `DatePicker.tsx` — Custom calendar built with `date-fns` (no Radix/react-day-picker)
- `TimeSlotPicker.tsx` — Available time slots grid
- `GuestInfoForm.tsx` — Zod validation, no react-hook-form
- `DepositStep.tsx` — Phase 1 stub: shows "pay at venue" message
- `Confirmation.tsx` — Booking confirmed view, dispatches `avoqado:confirmed` custom event
- `ManageBooking.tsx` — Lookup + cancel via `cancelSecret`
- `ui/` — Button, Input, Spinner, Toast (no external UI library)

### Custom Events

Dispatched on the host element (bubbles through the host page DOM):
- `avoqado:confirmed` — `{ confirmationCode, startsAt, endsAt, productName }`
- `avoqado:cancelled` — `{ confirmationCode, cancelledAt }`
- `avoqado:step-changed` — `{ step }`

### Environment / API URL

| File | `VITE_API_URL` value | Purpose |
|------|---------------------|---------|
| `.env` | `/api/v1/public` | Local dev — uses Vite proxy to `localhost:3000` |
| `.env.production` | `https://api.avoqado.io/api/v1/public` | Production CDN build |

**Never use `.env.local`** — it overrides `.env` and breaks the Vite proxy in dev.

### Vite Config Notes

- `build.lib.formats: ['iife']` — single self-executing file, no ES module imports needed by embedders
- `cssCodeSplit: false` — all CSS in one file (but it's actually injected via the inline string in `widget.ts`, not extracted)
- Proxy: `/api → http://localhost:3000` — only active in dev server (`npm run dev`)

## WordPress Plugin

`wordpress-plugin/avoqado-booking.php` — shortcode `[avoqado_booking venue="slug"]`.

To upload to WordPress: zip the `.php` file first:
```bash
cd wordpress-plugin && zip avoqado-booking.zip avoqado-booking.php
```

## CDN

Production URL: `https://cdn.avoqado.io/widget.js`

Cloudflare WAF has a custom skip rule for `/widget.js` to bypass Bot Fight Mode (SBFM). If the file returns 403 with `cf-mitigated: challenge`, the WAF rule may need to be re-applied via the Cloudflare API.

## Hosted booking site — `book.avoqado.io`

`book.avoqado.io` serves the widget as a customer-facing booking page. The host
HTML is `public/index.html`, which reads the venue slug + optional flow segment
from the URL and mounts `<avoqado-booking>` accordingly:

| URL | Behavior |
|-----|----------|
| `book.avoqado.io/<slug>`               | Portada (diseño 27-nov): con clases va directo al horario (con «Clases \| Citas» si también hay citas) y la página reemplaza la liga por `/classes` o `/appointments` (`avoqado:navigate`); sin clases y con paquetes, la portada de dos pestañas de antes |
| `book.avoqado.io/<slug>/appointments`  | Appointments-only wizard |
| `book.avoqado.io/<slug>/classes`       | Date-first list of class sessions (Square pattern) |

`public/_redirects` (`/* /index.html 200`) makes Cloudflare Pages serve
`index.html` for any path so the slug routing works without a server.

### Cloudflare Pages — custom domain mapping

`book.avoqado.io` is a **custom domain on the `avoqado-booking-widget` Pages
project**, NOT on the dashboard project. If the domain ever shows the dashboard
SPA's 404 page, the mapping has been moved or never set up. To restore:

1. Cloudflare → Workers & Pages → open project `avoqado-booking-widget`
2. **Custom domains** → **Set up a custom domain** → enter `book.avoqado.io`
3. If another project already owns the domain, remove it there first (Custom
   domains → ⋮ → Remove)
4. DNS propagates in 1–2 minutes

Auto-deploy is wired via `.github/workflows/*.yml` — every push to `main`
runs `pages deploy dist --project-name=avoqado-booking-widget --branch=main`.

## Testing

Manual test without WordPress:
```html
<!-- test.html served by Vite dev server -->
<script type="module" src="/src/widget.ts"></script>
<avoqado-booking venue="avoqado-full" locale="es" theme="light"></avoqado-booking>
```
Open `http://localhost:5176/test.html` (not `file://` — CORS blocks API calls from file:// origins).

## 🔴 CRITICAL — Keep the Avoqado MCP in sync

The Avoqado MCP (`avoqado-server/scripts/mcp/`) is a **first-class interface**: it exposes
the platform's data and actions to AI agents (internal ops today, customer-facing tomorrow).
It must never fall behind the platform.

**Whenever you add or change a feature, Prisma model, service, endpoint, permission, or any
capability the MCP should expose, you MUST add or update the matching MCP tool in
`avoqado-server/scripts/mcp/` as part of the SAME change — never "later".** A capability that
exists but isn't reachable through the MCP is unfinished. Treat the MCP like permissions: kept
in lockstep, never an afterthought.

## 🔴 CRITICAL — Keep the sales presentation in sync

The partner sales presentation (`~/Documents/Programming/Avoqado-HQ/operations/marketing/platform-presentation/`)
is the canonical "what Avoqado does" document — third parties sell from it. It must never fall
behind the platform.

**Whenever you add, change, or remove a customer-visible capability (feature, module, product,
payment method, supported sector, tier packaging), you MUST update BOTH deliverables as part of
the SAME change — never "later":** the full deck (`avoqado-presentacion.html`) AND the one-pager
(`avoqado-one-pager.html`), then regenerate both PDFs following that folder's `README.md`.
Updating only one of the two is an incomplete change. Internal refactors and bugfixes with no
customer-visible impact are exempt.

---

## Fetching Asana task attachments / screenshots

When given an Asana task URL, you **can** see its screenshots and attachments — don't claim you can't.

- `mcp__asana__*` reads task text/comments but **not** files; the `mcp__claude_ai_Asana__` connector is often unauthorized. Don't stop there — use the Asana Personal Access Token directly (it's what powers the `asana` MCP server):
  1. Read the token (use it, **never print or commit the value**): key `ASANA_ACCESS_TOKEN` under `mcpServers.asana.env` in `~/.claude.json`. Example:
     `TOKEN=$(python3 -c "import json,os; print(json.load(open(os.path.expanduser('~/.claude.json')))['mcpServers']['asana']['env']['ASANA_ACCESS_TOKEN'])")`
  2. List attachments + signed URLs (task GID = the long number after `/task/` in the URL):
     `curl -s -H "Authorization: Bearer $TOKEN" "https://app.asana.com/api/1.0/tasks/<GID>/attachments?opt_fields=name,download_url,created_at"`
  3. `curl` each `download_url` (pre-signed, needs no auth) to a temp file in the scratchpad, then Read the image. Inline description images are attachments too, so this returns all of them — not just the ones embedded in the text.
- If slide/screenshot text is unreadable after Read downscales a large image, crop it into regions with PIL and upscale (LANCZOS) before re-reading.
