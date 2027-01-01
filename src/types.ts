export interface LayoutSpot {
  id: string
  row: number
  col: number
  label: string
  enabled: boolean
}

export interface LayoutConfig {
  iconType: 'circle' | 'bike' | 'mat' | 'reformer' | 'bed' | 'chair' | 'generic'
  rows: number
  cols: number
  showInstructor?: boolean
  spots: LayoutSpot[]
}

/**
 * Resolved payment-method policy per product. Server merges
 * Product.upfrontPolicy override with ReservationSettings type defaults
 * before sending — see resolveUpfrontPolicy() server-side. The widget never
 * receives 'inherit'; it's always one of the three concrete values.
 */
export type UpfrontPolicy = 'required' | 'at_venue' | 'optional'

export interface Modifier {
  id: string
  name: string
  price: number
  /** Minutes this modifier adds to the booked service when selected (× qty). */
  durationMin?: number | null
  active: boolean
}

export interface ModifierGroup {
  id: string
  name: string
  description: string | null
  required: boolean
  allowMultiple: boolean
  minSelections: number
  maxSelections: number | null
  displayOrder: number
  modifiers: Modifier[]
}

export interface ModifierSelection {
  productId: string
  modifierId: string
  quantity: number
}

export interface Product {
  id: string
  name: string
  description?: string | null
  imageUrl?: string | null
  price: number | null
  duration: number | null
  eventCapacity: number | null
  type?: 'APPOINTMENTS_SERVICE' | 'EVENT' | 'CLASS'
  maxParticipants?: number | null
  layoutConfig?: LayoutConfig | null
  requireCreditForBooking?: boolean
  /**
   * Credits consumed per seat when redeeming a credit pack. null = legacy
   * default of 1 credit per seat. >0 = explicit (e.g. premium classes that
   * cost 2 credits). 0 = product never consumes credits.
   */
  creditCost?: number | null
  /** Resolved by the server — never 'inherit'. */
  upfrontPolicy?: UpfrontPolicy
  /** Service add-ons / customizations the customer can pick during booking.
   *  Mirrors Avoqado's TPV ModifierGroup model. Optional — only services
   *  with assigned modifier groups in the dashboard will have this populated. */
  modifierGroups?: ModifierGroup[]
  /** Category this product belongs to. Used by ServiceSelector to render
   *  chips/headers and to filter the list. Optional for back-compat with
   *  legacy embeds that pre-date the category-aware endpoint. */
  category?: { id: string; name: string; slug: string; displayOrder: number } | null
}

/** Reservation branding overrides (server-merged; accentColor already resolved
 *  from venue primaryColor). All fields present once the server merges defaults.
 *  Optional on PublicVenueInfo so older payloads / cached responses still work. */
export interface ReservationBranding {
  showLogo: boolean
  accentColor: string | null
  buttonShape: 'rounded' | 'square' | 'pill'
  fontFamily: string
  showHeroImage: boolean
  showDescriptions: boolean
  showDuration: boolean
  showPrices: boolean
}

/**
 * Política de cancelación pública del negocio (la misma lista blanca que manda el SERVIDOR en
 * `GET /public/venues/:slug/info`). Con ella se escribe la línea de política; sin ella no se enseña ninguna.
 */
export type PublicCancellationPolicy = {
  allowCustomerCancel: boolean
  minHoursBeforeStart: number | null
  creditRefundMode: 'NEVER' | 'ALWAYS' | 'TIME_BASED'
  creditFreeRefundHoursBefore: number
  creditLateRefundPercent: number
  /** hz:0e9fdf20:D4: el negocio puede quedarse con lo pagado en línea si cancela tarde. Opcional: un SERVIDOR sin D4 no lo manda. */
  forfeitDeposit?: boolean
}

export interface PublicVenueInfo {
  name: string
  slug: string
  logo: string | null
  /** Wide/horizontal wordmark logo used on marketing surfaces (booking page
   *  hero, future emails). Separate from `logo` which is the small/square
   *  variant used on receipts and avatars. */
  logoFull?: string | null
  /** Phase 7: wide cover photo shown on the public booking landing hero. */
  heroImageUrl?: string | null
  /** Phase 7: HEX (or any CSS color) the venue admin set as their brand
   *  accent. Widget uses this as --avq-accent unless overridden by the
   *  `accent-color` HTML attribute on the host element. */
  primaryColor?: string | null
  /** Reservation branding (server-merged + accentColor resolved). Optional so
   *  older server payloads / cached responses still type-check. */
  branding?: ReservationBranding
  type: string
  address: string | null
  phone: string | null
  timezone: string
  products: Product[]
  publicBooking: {
    enabled: boolean
    requirePhone: boolean
    requireEmail: boolean
    /** When true, the customer must log in or register before they can book.
     *  Surface a "log in to continue" gate before the form/landing CTAs. */
    requireAccount?: boolean
  }
  /** Present only when the server advertises the staff-aware appointment
   *  window contract. Older servers omit it and clients must keep the legacy
   *  wire shape. */
  appointmentWindowSemantics?: 'base'
  /** Optional public staff picker capability. `id` is Staff.id (not
   *  StaffVenue.id). Missing capability means the staff step is omitted. */
  staffSelection?: {
    enabled: true
    staffByProductId: Record<string, PublicBookingStaff[]>
  }
  operatingHours?: OperatingHours
  /** Los días con su propio horario. `getVenueInfo` los pega a `operatingHours.fechas`, que es donde se miran. */
  specialDates?: SpecialDate[]
  /** hz:7adb287b:D4: `false` = el dueño nunca puso su horario y ese es el de fábrica, que no esconde clases. Un SERVIDOR de antes no lo manda. */
  operatingHoursSetByVenue?: boolean
  /**
   * Type-aware upfront defaults the venue admin configured. Widget uses these
   * for messaging when a product itself has no override. (Resolved policy
   * already lives on each Product.upfrontPolicy.)
   */
  payments?: {
    appointmentUpfrontDefault: UpfrontPolicy
    classUpfrontDefault: UpfrontPolicy
  }
  /**
   * Whether the venue can actually collect money online (has a chargeable
   * e-commerce merchant on the backend). When false, the widget hides the
   * credit-pack storefront and the online pre-pay option — free reservations
   * still work. Optional: older/cached server payloads omit it, in which case
   * the widget treats the venue as chargeable (previous behavior).
   */
  canCharge?: boolean
  /** Política de cancelación real. Un SERVIDOR viejo no la manda; `null` si sus datos no están completos. */
  cancellationPolicy?: PublicCancellationPolicy | null
  /**
   * Scheduling window the venue admin configured. Optional so older/cached
   * payloads still type-check (fall back to sane defaults when absent).
   * - maxAdvanceDays: how far ahead the customer may book → caps the date picker.
   * - minNoticeMin: minimum lead time before a slot (server also enforces).
   * - autoConfirm: when false, bookings land PENDING (await venue approval) →
   *   the confirmation screen should say so instead of "confirmed".
   */
  scheduling?: {
    maxAdvanceDays: number
    minNoticeMin: number
    autoConfirm: boolean
  }
  /**
   * Venue-chat availability (server-resolved). `canMessage` is the single gate
   * the widget FAB + host-page "message us" pill use: false means neither the
   * in-widget relay nor a wa.me phone is available, so the affordance would
   * dead-end after the customer fills out the form — hide it. Optional + treated
   * as available when absent, so older/cached server payloads keep the FAB
   * (fail-open, preserving pre-rollout behavior).
   * - RELAY: in-widget chat works regardless of phone.
   * - WA_ME_FALLBACK: deep-links to wa.me (only usable when a phone exists).
   * - DISABLED: chat turned off.
   */
  chat?: {
    mode: 'RELAY' | 'WA_ME_FALLBACK' | 'DISABLED'
    canMessage: boolean
  }
  /**
   * hz:dfe25992:D21: el negocio recibe reservas de MESA en línea. Lo decide el SERVIDOR (giro, sin servicios y con un tope). `maxPartySize`
   * son las personas de su mesa más grande; `null`, sin tope por mesa. `tableBooking: null` es un giro que recibe mesas y en línea no las
   * ofrece; si no viene (otro giro o un SERVIDOR anterior), todo sigue como antes.
   */
  tableBooking?: { maxPartySize: number | null } | null
}

export interface OperatingHours {
  monday?: DayHours
  tuesday?: DayHours
  wednesday?: DayHours
  thursday?: DayHours
  friday?: DayHours
  saturday?: DayHours
  sunday?: DayHours
  /** hz:nube0000:na2e9b25: un día cerrado, o con otro horario, le gana al de su día de la semana. */
  fechas?: SpecialDate[]
}

export interface DayHours {
  enabled: boolean
  ranges?: Array<{ open: string; close: string }>
}

/** `date`: «2027-01-01», del negocio. */
export interface SpecialDate extends DayHours {
  date: string
}

export interface PublicSlot {
  startsAt: string
  endsAt: string
  available: boolean
  reason?: 'FULL'
  classSessionId?: string
  capacity?: number
  enrolled?: number
  remaining?: number
  takenSpotIds?: string[]
  instructor?: {
    firstName: string
    lastName: string
    /** Phase 9: instructor avatar. Null when not uploaded — caller renders initials. */
    photoUrl?: string | null
  } | null
}

export interface PublicAvailabilityResponse {
  date: string
  slots: PublicSlot[]
}

/**
 * Slot with extra fields populated by the range-mode availability endpoint.
 * `productId` + `productName` let the date-first listing UI label each card
 * without a separate product lookup.
 */
export interface PublicClassSessionSlot extends PublicSlot {
  productId: string
  productName: string
  /** Phase 7: thumbnail for the class card. Null when the venue hasn't uploaded one. */
  productImageUrl?: string | null
}

export interface PublicClassSessionRangeResponse {
  dateFrom: string
  dateTo: string
  slots: PublicClassSessionSlot[]
}

export interface PublicCreateReservationRequest {
  /** hz:cf6cbc51:D1: el «A pagar hoy» que vio la clienta; si cambió, el SERVIDOR contesta 409 APPOINTMENT_AMOUNT_CHANGED. */
  aPagarHoyEsperado?: number
  /** hz:cf6cbc51:D1 r3 #2: lo que la página enseñó como «A pagar en la cita»; el SERVIDOR lo compara igual que el de hoy. */
  aPagarEnLaCitaEsperado?: number
  /** hz:cf6cbc51:D1: esta página cobra por servicio (la publicada antes no lo manda y el SERVIDOR le aplica la regla vieja). */
  cobroPorServicio?: true
  startsAt: string
  endsAt: string
  duration: number
  guestName: string
  guestPhone?: string
  guestEmail?: string
  partySize?: number
  productId?: string
  /** Multi-service appointments (Square pattern). When present and non-empty,
   *  the server sums durations + sets productId = productIds[0] for back-compat. */
  productIds?: string[]
  /** Explicit public staff selection. Omit for "anyone" / server auto-assign. */
  staffId?: string
  /** Capability-negotiated marker: endsAt is the base service window; the
   *  server authoritatively adds modifier duration. */
  windowSemantics?: 'base'
  classSessionId?: string
  /** hz:79185340:D6 (Codex código r2 H3): la hora de la clase que vio la clienta; si recepción la movió, 409 CLASS_TIME_CHANGED. */
  expectedStartsAt?: string
  spotIds?: string[]
  specialRequests?: string
  creditItemBalanceId?: string
  /** Multi-service /appointments: one balance ID per selected service. Server
   *  iterates and redeems credits from each in a single transaction. When
   *  both fields are sent, this array wins. */
  creditItemBalanceIds?: string[]
  /** Slot-hold token from POST /reservations/hold. When present, the server
   *  validates the hold + deletes it transactionally on success. */
  holdId?: string
  /** hz:a71fa74a:D7: el apartado que pidió sin saber si quedó (se perdió la respuesta). Si existe, el SERVIDOR lo usa; si no, sigue sin él. */
  holdIdSinConfirmar?: string
  /** Where Stripe should send the customer back after a successful upfront payment. */
  successUrl?: string
  /** Where Stripe should send the customer back if they cancel/expire the checkout. */
  cancelUrl?: string
  /** Add-ons / customizations the customer picked. Server validates against
   *  the modifier groups assigned to each productId. */
  modifierSelections?: ModifierSelection[]
}

export interface PublicBookingStaff {
  id: string
  name: string
  photoUrl: string | null
}

/** hz:cf6cbc51:D1: lo que la cita paga hoy y en la cita, en pesos, calculado por el SERVIDOR. La página sólo lo enseña. */
export interface CobroDeLaCita {
  aPagarHoy: number
  aPagarEnLaCita: number
  total: number
  precioVariable: boolean
  forma: 'EN_LINEA' | 'EN_EL_LOCAL' | 'SIN_COBRO'
}

export interface PublicBookingResult {
  confirmationCode: string
  cancelSecret: string
  startsAt: string
  endsAt: string
  status: string
  depositRequired: boolean
  depositAmount: number | null
  creditRedeemed?: boolean
  creditsUsed?: number
  /**
   * Set when the venue's policy requires upfront payment for the class. The
   * widget MUST redirect the browser here so the customer can pay; the
   * reservation lives in PENDING + depositStatus PENDING until the Stripe
   * webhook flips it to CONFIRMED.
   */
  checkoutUrl?: string | null
  /**
   * True when the venue's policy was 'required' but Stripe is not configured.
   * The reservation IS CONFIRMED (spot is held), but `depositAmount` reflects
   * what the customer owes when they arrive. Show a "pay at venue" banner.
   */
  owesAtVenue?: boolean
  /** De una MESA, para cuántas personas se pidió: lo pone esta página al reservar, no el SERVIDOR. */
  partySize?: number
  /** hz:cf6cbc51:D1: el cobro con el que se guardó la cita (servidores viejos no lo mandan). */
  cobro?: CobroDeLaCita
  /**
   * Task 1b: sólo con canje, el saldo del paquete canjeado DESPUÉS de canjear (leído en la misma transacción; `remaining: 0` si usó
   * la última). Un SERVIDOR viejo no lo manda. En un Ilimitado `remaining`/`original` son internos (≈99,998/99,999): nunca se enseñan.
   */
  creditBalance?: {
    balanceId: string
    packName: string
    remaining: number
    original: number
    unlimited: boolean
    expiresAt: string | null
  }
}

// Credit Pack types for public widget
export interface CreditPackPublic {
  id: string
  name: string
  description?: string
  price: number
  currency: string
  validityDays?: number
  /** hz:79185340:D6: los días de `validityDays` se cuentan desde la primera clase reservada. Un SERVIDOR viejo no lo manda (= no). */
  validityStartsOnFirstClass?: boolean
  /** Etiqueta opcional del paquete (un SERVIDOR viejo no la manda). */
  badgeText?: string | null
  badgeIcon?: string | null
  items: {
    id: string
    productId: string
    product: { id: string; name: string; type: string; price: number; imageUrl?: string; duration?: number }
    quantity: number
    /** D679: renglón «Ilimitado» (su `quantity` es 99,999 y nunca se enseña). */
    unlimited?: boolean
    /** hz:cf6cbc51:D5: sólo si sirve para varias clases: cuáles, hoy (puede no traer `productId`). Un SERVIDOR anterior no lo manda. */
    covers?: { id: string; name: string; type: string }[]
  }[]
  /** hz:cf6cbc51:D5: la versión del paquete que vio la clienta. Un SERVIDOR anterior no la manda. */
  version?: string
  /** hz:58b8415a:D2 (con horario): su vigencia llega al horario, y además paga esa reserva (servicio y lugares). */
  llegaAlHorario?: boolean
  sirveParaLaReserva?: boolean
  /** La selección de la que es ese veredicto (lo estampa `getCreditPacks`). */
  paraHorario?: string | null
  paraLugares?: number
  paraProducto?: string
}

export interface CustomerCreditBalance {
  customer: { id: string; firstName?: string; lastName?: string; email?: string; phone?: string } | null
  purchases: {
    id: string
    creditPack: { name: string }
    expiresAt?: string
    /** hz:79185340:D6: `null`/ausente = compra normal; con número y sin `expiresAt`, sin estrenar (sus días empiezan en la primera clase). */
    daysFromFirstClass?: number | null
    /** hz:05efe1a4:D2: sólo sin estrenar: los tipos de todo lo que trae la compra, aunque aquí no vengan todos sus saldos. */
    productTypes?: string[]
    status: string
    itemBalances: {
      id: string
      productId: string
      product: { id: string; name: string; type: string; imageUrl?: string }
      originalQuantity: number
      remainingQuantity: number
      sufficient?: boolean
      /** D679: saldo de un Ilimitado (personal: cubre 1 lugar; su 99,999 nunca se enseña). */
      unlimited?: boolean
      /** hz:cf6cbc51:D5: sólo si sirve para varias clases: cuáles, hoy (puede no traer `productId`). Llega una vez, no uno por clase. */
      covers?: { id: string; name: string; type: string }[]
      /** hz:58b8415a:D2 (con horario): si paga esta reserva y, si no, por qué (y cuántos faltan). */
      sirve?: boolean
      motivo?: 'VENCE_ANTES' | 'FALTAN' | 'PERSONAL' | 'YA_EN_LA_CLASE' | 'DEJA_FUERA'
      /** hz:79185340:D6: un Ilimitado de una compra con vigencia desde la primera clase sólo cubre clases desde esta fecha (la calcula el SERVIDOR). */
      noAntesDe?: string | null
      faltan?: number
      /** La selección de la que es ese veredicto (lo estampa `getCustomerCredits`). */
      paraHorario?: string | null
      paraLugares?: number
    }[]
  }[]
  requestedSeats?: number | null
  requestedStartsAt?: string | null
  requestedClassSessionId?: string | null
}

export interface PublicReservationDetail {
  confirmationCode: string
  status: string
  /**
   * hz:ea4f509b:D2: se abrió la liga de una reserva que se cambió de clase (quedó cancelada); el servidor devuelve la VIGENTE (ésta) y
   * aquí el código de la de la liga. Ausente = es la liga de esta misma reserva.
   */
  changedFrom?: { confirmationCode: string }
  startsAt: string
  endsAt: string
  duration: number
  partySize: number
  guestName: string | null
  product: { id: string; name: string; price: number | null } | null
  /** Todos los servicios de la cita, en su orden (`product` es el primero). Opcional: un SERVIDOR anterior no lo manda. */
  services?: { id: string; name: string; price: number | null; duration: number | null }[]
  assignedStaff: { firstName: string; lastName: string } | null
  table: { number: string } | null
  specialRequests: string | null
  depositAmount: number | null
  depositStatus: string | null
  /** hz:ea4f509b:D2: la devolución del depósito al cancelar (`PENDING` = en proceso). Opcional: un SERVIDOR previo no la manda. */
  refundStatus?: string | null
  /** Pagó, ya no va a ir y el negocio todavía no dice qué hace con su dinero (hz:0e9fdf20:D4). Opcional: un SERVIDOR sin D4 no lo manda. */
  depositPendingDecision?: boolean
  /**
   * hz:cf6cbc51:D1 r3 #6: con anticipo en línea, lo que queda para pagar en la cita (servicios + extras − anticipo). En una clase
   * (hz:0e9fdf20:D4) sólo si ya no está lo que pagó.
   */
  aPagarEnLaCita?: number | null
  /** hz:0e9fdf20:D1: el anticipo lo pidió el personal (no nació al reservar en línea). Opcionales: un SERVIDOR previo no los manda. */
  depositRequestedByStaff?: boolean
  /** Si ese anticipo se puede pagar ahora; si no, por qué. */
  depositPayable?: { ok: boolean; motivo: string | null }
  /** Si cancela con menos de estas horas o no asiste, el negocio puede quedarse con lo que pagó; 0 o null (ajuste apagado) = sólo si no asiste. */
  depositForfeitHours?: number | null
  cancellation?: {
    /** Full decision (venue toggle + status + time window). Disable the cancel
     *  control when false — never re-derive this client-side. */
    allowed: boolean
    /** Why cancellation is blocked when `allowed` is false. null when allowed. */
    reason?: 'NOT_ALLOWED' | 'TOO_LATE' | 'NOT_CANCELLABLE_STATUS' | 'ALREADY_STARTED' | null
    /** Raw venue toggle, separate from `allowed`, so the UI can tell apart
     *  "venue never allows online cancel" from "too late this time". */
    allowCustomerCancel?: boolean
    minHoursBeforeStart: number | null
    creditsUsed: number
    creditsRefundable: number
    /**
     * hz:cc60a312:D1: de lo que la política SÍ devolvería, cuántas clases no regresan porque su paquete ya venció. Un SERVIDOR
     * anterior no lo manda (se lee como 0).
     */
    creditsLostToExpiry?: number
    /** D679: todos sus canjes son de un Ilimitado (cancelar no le quita nada). */
    unlimited?: boolean
    refundPercent: number
    policyLabel: string
  }
  reschedule?: {
    allowed: boolean
    /** Which reschedule mini-flow to run: 'class' swaps session, 'appointment'
     *  picks a new slot. Older backends omit it → treat missing as 'class'. */
    kind?: 'class' | 'appointment'
    minHoursBeforeStart: number | null
    productId: string | null
    /** hz:0e9fdf20:D1 y D4: `ALREADY_STARTED`; sólo en una clase `DEPOSIT_PENDING` o `DEPOSIT_REFUNDED`; u otro que esta página no conozca. */
    reason?: string | null
  }
  modifiers?: {
    id: string
    productId: string
    name: string
    quantity: number
    price: number
  }[]
  /** Task 1b, sólo en una reserva de clase: el nombre de la clase, su coach y los lugares GUARDADOS (nunca re-buscados en el mapa). */
  className?: string
  instructorName?: string | null
  spotIds?: string[]
}

/**
 * Booking flow variant. Controls which products surface and how the flow is laid out.
 * - 'unified' (default): landing with two CTAs (appointments + classes).
 * - 'appointments': appointment-style flow. Filters products to APPOINTMENTS_SERVICE / SERVICE.
 * - 'classes':      class-style flow. Filters products to CLASS, surfaces a date-first listing
 *                   of pre-scheduled sessions (Square Classes pattern).
 *
 * Set via the `flow-type` HTML attribute on the host element OR derived from the URL path
 * segment by the index.html host page (`book.avoqado.io/<slug>/appointments`).
 */
export type FlowType = 'unified' | 'appointments' | 'classes'

export interface WidgetProps {
  venue: string
  locale: 'en' | 'es'
  theme: 'light' | 'dark' | 'auto'
  accentColor?: string
  mode: 'inline' | 'button' | 'popup'
  serviceId?: string
  buttonText?: string
  flowType?: FlowType
  /** Suppress the inline venue header (logo + name + Mi Cuenta button)
   *  rendered inside BookingFlow. Set when the host page (e.g. book.avoqado.io)
   *  already shows the brand in its own topnav, avoiding double-display. */
  hideVenueHeader?: boolean
  /** Suppress the venue-chat FAB inside the widget shadow DOM. The host page
   *  (book.avoqado.io) renders its own "Text us"-style FAB and triggers the
   *  modal via the `avoqado:open-chat` window event; third-party embeds keep
   *  the shadow-DOM FAB so chat works without a host-page button. */
  hideChatFab?: boolean
  /** Diseño 27-nov: la página propia de reservas (book.avoqado.io) pinta arriba la identidad del negocio (portada, logo,
   *  nombre, dirección y «Escríbenos») y es dueña de su liga: «Clases | Citas» le pide cambiarla con `avoqado:navigate`.
   *  Pegado en el sitio de otro negocio (sin el atributo) no se pinta la identidad ni se toca la URL de ese sitio. */
  showIdentity?: boolean
  /** hz:0f02ba7c:D11: vive en la ventana de `<avoqado-book-button>`, que al volver de pagar está cerrada: quien pagó vuelve a la página
   *  general de reservas, que le dice cómo quedó. «‹ Regresar» sigue volviendo al sitio: ahí se guarda su «Pagar». */
  enVentana?: boolean
  /** Lo llena el formulario: si mandó algo y todavía no se sabe cómo quedó, con qué cuenta («» de invitada); si no, null (hz:dfe25992:D21). */
  porSaber?: { current: () => string | null }
  hostElement: HTMLElement
}

// Customer Portal types
export interface CustomerPortalData {
  /**
   * La tarjeta de sellos, tal como la manda el servidor.
   *
   * Opcional a proposito: un widget nuevo puede hablar con un servidor que
   * todavia no lo devuelve, y ahi la seccion simplemente no se dibuja — nunca
   * revienta ni pinta "undefined de undefined".
   */
  stampCard?: {
    enabled: boolean
    stampsEarned: number
    stampsRequired: number
    rewardLabel: string
    /** `false`: el plan del negocio ya no trae lealtad y la ruta del pase contesta 403. Un servidor viejo no lo manda: se ofrece como siempre. */
    canSave?: boolean
  }
  customer: {
    id: string
    firstName: string | null
    lastName: string | null
    email: string | null
    phone: string | null
    loyaltyPoints: number
    totalVisits: number
  } | null
  credits: {
    purchases: Array<{
      id: string
      creditPack: { name: string }
      purchasedAt: string
      expiresAt: string | null
      /** hz:79185340:D6: con número y `expiresAt: null`, sin estrenar. */
      daysFromFirstClass?: number | null
      /** hz:05efe1a4:D2: como en `CustomerCreditBalance`. */
      productTypes?: string[]
      status: string
      amountPaid: number
      itemBalances: Array<{
        id: string
        productId: string
        product: { id: string; name: string; type: string; imageUrl: string | null }
        originalQuantity: number
        remainingQuantity: number
        /** D679 */
        unlimited?: boolean
        /** hz:cf6cbc51:D5: como en `CustomerCreditBalance`. */
        covers?: { id: string; name: string; type: string }[]
      }>
    }>
  }
  reservations: {
    upcoming: Array<{
      confirmationCode: string
      cancelSecret: string
      status: string
      startsAt: string
      endsAt: string
      duration: number
      partySize: number
      guestName: string | null
      product: { id: string; name: string; price: number | null } | null
      /** Todos los servicios de la cita, en su orden. Opcional: un SERVIDOR anterior no lo manda. */
      services?: { id: string; name: string }[]
      spotIds?: string[]
    }>
    past: Array<{
      confirmationCode: string
      status: string
      startsAt: string
      endsAt: string
      duration: number
      partySize: number
      guestName: string | null
      product: { id: string; name: string; price: number | null } | null
      /** Todos los servicios de la cita, en su orden. Opcional: un SERVIDOR anterior no lo manda. */
      services?: { id: string; name: string }[]
    }>
  }
  /** Fase 0.B — see `BookingAccess` in api/booking.ts. Optional: older servers omit it. */
  bookingAccess?: {
    status: 'APPROVED' | 'PENDING' | 'REJECTED'
    canCreateReservation: boolean
    blockedBy?: 'PLAN' | 'PUBLIC_BOOKING_OFF' | 'APPROVAL'
  }
  // S13 (P2-6), todo opcional: un servidor viejo no lo manda; una sección apagada (o que no se pudo leer) llega `null`.
  /** Sin contactos probados (token de reservas de hoy, contraseña): «Entra otra vez para ver tus reservas como invitada». */
  invitadaRequiereEntrar?: boolean
  puntos?: { saldo: number; valor: number } | null
  premioDisponible?: { id: string; etiqueta: string } | null
  descuentos?: PaginaDeMiCuenta<MiDescuento> | null
  /** R9: el saldo a favor se usa con su teléfono; su código nunca viene. */
  saldoAFavor?: { last4: string; saldo: number; codigo: null; venceEl: string | null; estado: EstadoDeTarjeta; disponible: boolean } | null
  tarjetas?: PaginaDeMiCuenta<MiTarjeta> | null
  pedidos?: PaginaDeMiCuenta<MiPedido> | null
  /** hz:a5bfc2b4:D1: lo que pidió para la salida de una clase y todavía no es cuenta (lo paga al llegar). Un servidor viejo no lo manda. */
  apuntados?: Array<{ trackingToken: string; folio: string; total: number; salida: { /** ISO */ hora: string; clase: string } }> | null
  /** R7': el aviso firmado de otra ficha con su contacto (S7). */
  otraFicha?: { contacto: 'PHONE' | 'EMAIL'; enmascarado: string } | null
}

/** S13: una página de «Mi cuenta» (20 por omisión; `nextCursor` = hay más). */
export interface PaginaDeMiCuenta<T> { items: T[]; total: number; nextCursor: string | null }

/**
 * Task 10: una reserva de clase de la clienta del token en la ventana del horario (`GET …/customer/class-reservations`). Sólo las
 * vivas: `PENDING`, `CONFIRMED` y `CHECKED_IN`.
 */
export interface MiReservaDeClase {
  classSessionId: string
  /** Los lugares guardados en la reserva (el número que se enseña). */
  spotIds: string[]
  confirmationCode: string
  cancelSecret: string
  /** El inicio de la CLASE (el mismo que el horario), no la copia guardada en la reserva. */
  startsAt: string
  status: 'PENDING' | 'CONFIRMED' | 'CHECKED_IN'
  /** `PENDING` = falta pagar el depósito; `null` = sin depósito. */
  depositStatus: string | null
  /** Se pagó con un saldo Ilimitado. */
  usedUnlimited: boolean
  /** La marca del envío con que se reservó (hz:0f02ba7c:D5); `null` sin número. Sin el campo: un SERVIDOR de antes. */
  envio?: string | null
}
/** Una página (100, la impone el SERVIDOR; `nextCursor` = hay más). */
export interface PaginaDeMisReservasDeClase {
  reservations: MiReservaDeClase[]
  total: number
  nextCursor: string | null
  /** Clases de la ventana donde ya usó su Ilimitado (también terminadas o «No asistió»): no se marcan como reservadas. */
  unlimitedUsedSessionIds?: string[]
}
export type EstadoDeTarjeta = 'ACTIVA' | 'BLOQUEADA' | 'DESACTIVADA' | 'VENCIDA'
/** `venceEl`: `yyyy-MM-dd` en la zona del negocio. `codigo`: sólo ACTIVA y con contacto probado. */
export interface MiTarjeta { id: string; last4: string; saldo: number; venceEl: string | null; codigo: string | null; estado: EstadoDeTarjeta; disponible: boolean }
/**
 * hz:a5bfc2b4:D1: la clase de la que sale quien pidió, y a qué `hora` (ISO). `sale` (cuándo empieza la barra) sólo viene mientras su pedido, ya
 * pagado, espera: a ella se le dice `hora`. `motivo` puede traer uno que esta versión no conozca.
 */
export interface SalidaDePedido { hora: string; clase: string; sale?: string; motivo?: 'CLASE_CANCELADA' | 'BARRA_CERRADA' }
/**
 * hz:be9ff982:D1: lo pagó con tarjeta con la caja apagada y se prepara cuando ella llegue. Sólo viene mientras la espera. `pagado: false`: el
 * banco todavía confirma. `vencido`: pasó `valeHasta` (ISO) sin que lo recogiera.
 */
export interface PagadoAlLlegar { pagado: boolean; valeHasta: string; vencido: boolean }
/**
 * `estado`: el de `OnlineOrder` (`PENDING_ACCEPTANCE`, `COMPLETED`…); `creadoEl` ISO. D661 ronda 2 #2 (Ruling 55), opcionales (un
 * servidor viejo no los manda): `pagoEnLinea` = se pagó con tarjeta en línea; `tarjeta` = cómo va ese dinero; las marcas (ISO) y
 * `refund` = las mismas del seguimiento.
 */
export interface MiPedido {
  folio: string; estado: string; pagado: boolean; total: number; trackingToken: string; creadoEl: string
  pagoEnLinea?: boolean
  tarjeta?: 'APARTADA' | 'COBRADA' | 'LIBERANDO' | 'LIBERADA' | null
  notPickedUpAt?: string | null
  refundRequestedAt?: string | null
  refundedAt?: string | null
  refund?: { status: 'PENDING' | 'DONE' | 'REVERSED'; medio: 'TARJETA' | 'SALDO' | 'EFECTIVO' | 'TRANSFERENCIA' } | null
  /** hz:a5bfc2b4:D1: sólo en uno de salida sin terminar, espere o ya se haya soltado. */
  salida?: SalidaDePedido
  /** hz:a5bfc2b4:D1: ya está pagado y todavía no se prepara. Viene siempre que espera, aunque `salida` no venga o no traiga `sale`. */
  enEspera?: true
  alLlegar?: PagadoAlLlegar
}
/** `vigenteHasta` ISO o `null` (sin vencimiento). */
export interface MiDescuento { nombre: string; tipo: string; valor: number; vigenteHasta: string | null }

/** Kiosco · la compra de un paquete vista desde el celular, por su sesión de Stripe (contrato §3 del 30-nov). */
export interface CompraDelKiosco {
  status: 'PAID' | 'PAID_EN_REVISION' | 'OPEN' | 'EXPIRED' | 'DESCONOCIDO'
  /** Con `PAID_EN_REVISION`: los últimos 8 de la sesión, en mayúsculas (sin `purchase`). */
  ref?: string
  /** Sólo con `PAID`. */
  purchase?: {
    ref: string
    firstName?: string | null
    packName: string
    /** hz:cf6cbc51:D5: `unidad` sólo en un renglón que sirve para varias clases (`name` trae todas); un SERVIDOR anterior no la manda. */
    items: { name: string; qty: number; unlimited?: boolean; unidad?: 'clases' | 'créditos' }[]
    /** Calculado por el SERVIDOR con todos los renglones; `unlimited` si alguno lo es. */
    totalClasses?: number | null
    unlimited?: boolean
    /** hz:05efe1a4:D2: los tipos de lo que trae el paquete. Un SERVIDOR anterior no los manda. */
    productTypes?: string[]
    /** Zona de la sucursal, para la vigencia (como la D3). */
    timeZone?: string | null
    amountPaidCents: number
    currency: string | null
    expiresAt: string | null
    /** hz:79185340:D6: con número y `expiresAt: null`, sin estrenar. */
    daysFromFirstClass?: number | null
    purchasedAt: string
    venueName: string
  }
}
