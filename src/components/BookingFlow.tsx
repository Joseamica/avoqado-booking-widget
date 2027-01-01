import { h } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { batch, effect, signal, useSignal } from '@preact/signals'
import { z } from 'zod'
import type { WidgetProps, PublicClassSessionSlot, OperatingHours, PublicVenueInfo } from '../types'
import type { PublicSlot } from '../types'
import { createT as textos, type TFunction } from '../i18n'
import * as api from '../api/booking'
import {
  step, venueInfo, selectedProduct, selectedDate, selectedSlot,
  selectedSpotIds, bookingResult, isLoading, apiError, manageSecret, reservationSubmittingRef,
  hasServiceStep, hasStaffStep, getStepConfig, olvidarReserva, resetBooking, showToast, toastMessage, paquetePagadoDe, paquetePagadoEn,
  creditPacks, customerCredits, selectedCreditBalance, creditPacksLoading, creditPacksLoaded,
  showPortal, portalData, customerToken, customerInfo, setCustomerSession, clearCustomerSession,
  bookingAccess, comprandoPaquete, epocaDe, entroAqui, tokenParaMandar, hayClasesProximas,
  flowType, visibleProducts, mesaEnLinea, personasDeLaMesa,
  selectedProducts, selectedStaffId, totalDuration, totalPrice, modifiersTotal, selectedModifiers,
  addSelectedProduct, removeSelectedProduct, setModifiersForProduct,
  slotHoldToken, slotHoldExpiresAt, otroLugarEnLaClase, esOtroLugarEnLaClase,
  branding, DEFAULT_BRANDING,
} from '../state/booking'
import { pedirSaldoNuevo, saldoNuevo } from '../state/saldoNuevo'
import { resolveDepositReturn, savePendingReservation, clearPendingReservation, depositCheckoutUrl, olvidarCompra, pagoHecho, paquetePagadoAqui, paquetePagadoEnLaGeneral, recordarCompra, volvioDePagarPaquete } from '../lib/depositReturn'
import { leerSesion, loEscribioEstaPagina, type SesionEmitida } from '../lib/sesionDeCliente'
import { alcanzaLaClase, avisoDelPaquete, cubreLaClase, noLoPaga, paqueteSirveParaLaReserva, reservaDe } from '../lib/credits'
import { marcaOtraHora, ymdEn } from '../lib/fechas'
import { diaDeLaSemana, horarioDelDia, mismoHorario, otroDia, semanaDeHoy } from '../lib/noche'
import { horasDelDeposito, lineaDelDeposito, lineaDePolitica } from '../lib/politica'
import { precio } from '../lib/precio'
import { numerosDeLugares } from '../lib/lugares'
import { queVioAlPagar } from '../lib/paquetes'
import { pagoDeLaClase, saldosDeLaCita, type OpcionDePaquete } from '../lib/eleccionDePaquete'
import { decidirConflicto } from '../lib/conflictoDeClase'
import { esResultadoIncierto, revisarSiQuedo, type Intento, type ReservaPropia } from '../lib/revisarSiQuedo'

/** Quién compró el paquete en esta pestaña (para el regreso de Stripe). */
import { Button } from './ui/Button'
import { StepIndicator } from './StepIndicator'
import { ServiceSelector } from './ServiceSelector'
import { ReservationHero } from './ReservationHero'
import { DatePicker } from './DatePicker'
import { TimeSlotPicker } from './TimeSlotPicker'
import { useCambioDeDia } from './useCambioDeDia'
import { HorasFallaron, porQueFallaron } from './HorasFallaron'
import { SeatPicker } from './SeatPicker'
import { GuestInfoForm } from './GuestInfoForm'
import { DepositStep } from './DepositStep'
import { Confirmation, ConfirmacionDeClase, type CanjeDeLaReserva, type PagoDeLaClaseLista } from './Confirmation'
import { ManageBooking } from './ManageBooking'
import { Spinner } from './ui/Spinner'
import { CreditPackBanner } from './CreditPackBanner'
import { CreditSelector } from './CreditSelector'
import { CheckoutModal } from './CheckoutModal'
import { CustomerPortal } from './CustomerPortal'
import { leerCuenta } from '../state/miCuenta'
import { ClassSessionList, ventanaDesdeHoy } from './ClassSessionList'
import { EntrarModal, contextoDeLaClase } from './EntrarModal'
import { idiomaDe } from './ListaDelHorario'
import { Icono } from './ui/Icono'
import { dropEarly } from '../order/components/focus'
import { ClassDetailView, cubreDe, fechaDeLaClase, horaDeLaClase } from './ClassDetailView'
import { botonDeLaClase, ConfirmarReserva, RevisionDeLaReserva, cuandoCorto, type EstadoDeLaRevision, type PagoDeLaReserva } from './ConfirmarReserva'
import { TuPaqueteFranja } from './TuPaqueteFranja'
import { cuentaDelEstudio, quienEsta, useMisClases, type VentanaDelHorario } from './useMisClases'
import { UnifiedLanding } from './UnifiedLanding'
import { IdentidadDelNegocio } from './IdentidadDelNegocio'
import { ClasesOCitas } from './ClasesOCitas'
import { PaymentSelector } from './PaymentSelector'
import { VenueSidebarCard } from './VenueSidebarCard'
import { AppointmentSummarySidebar, duracionDeSesion } from './AppointmentSummarySidebar'
import { ServiceDetailView } from './ServiceDetailView'
import { StaffSelector } from './StaffSelector'
import { DateTimePickerSquare } from './DateTimePickerSquare'
import { LlamaAlNegocio, PersonasDeLaMesa, dePersonas } from './PersonasDeLaMesa'
import { PaymentStepHeader } from './PaymentStepHeader'
import { PaymentChoiceInline, type InlineChoice } from './PaymentChoiceInline'
import { CreditPacksModal } from './CreditPacksModal'
import { AppointmentConfirmation } from './AppointmentConfirmation'
import type { GuestFormData } from './GuestInfoForm'
import type { CobroDeLaCita, CreditPackPublic, Product, PublicReservationDetail } from '../types'
import { closesAt, opensAt } from '../order/hours'
import {
  baseWindowForSlot,
  intersectEligibleStaff,
  reconcileAppointmentSelection,
  pasaPorServicios,
} from '../lib/appointmentStaff'
import { abrirSuPagina, enRecuadro } from '../lib/recuadro'

interface BookingFlowProps {
  props: WidgetProps
  alLeerElNegocio?: (info: PublicVenueInfo) => void
}

const MANAGE_STEP = 99
/** Otra hora, otro servicio u otras personas es otra reserva (auditoría r3 #1); corregir el teléfono, no. */
const pedidoDe = (startsAt?: string, personas?: number) =>
  JSON.stringify([startsAt, selectedProduct.value?.id, selectedProducts.value.map(p => p.id), personas])
/**
 * hz:0f02ba7c:D2: para volver a abrir la página de pago que ya tiene, también la clase, sus lugares, los extras, con quién y con qué paga.
 * D5: y si es otro lugar para alguien, que es otra reserva aunque todo lo demás sea igual.
 */
const pedidoPorPagar = (personas: number | undefined, credito: unknown) => JSON.stringify([
  pedidoDe(selectedSlot.value?.startsAt, personas), selectedSlot.value?.classSessionId, [...selectedSpotIds.value].sort(), selectedStaffId.value,
  selectedModifiers.value.map(m => [m.productId, m.modifierId, m.quantity].join()).sort(), credito ?? null, esOtroLugarEnLaClase(),
])
/** hz:a71fa74a:D9: el widget de la página que se tocó al último (las señales del flujo son de todos los que haya). */
let ultimoTocado: object | null = null
/** hz:a71fa74a:D4: lo más que «Reserva cita» espera al apartado que sigue en camino; pasado eso, la reserva sale sin él (es opcional). */
const ESPERA_DEL_APARTADO_MS = 5_000

/**
 * Task 13: lo que se mandó al tocar «Confirmar reserva» (o «Pagar $X»), para revisar si quedó y para «Intentar de nuevo» con el
 * MISMO pedido. `intento` es `null` para la invitada (no hay cuenta que leer).
 */
interface PedidoDeClase {
  slug: string
  classSessionId: string
  datos: GuestFormData
  balanceId: string | null
  intento: Intento | null
  /** Vuelve a leer sus reservas de la ventana del horario (Task 10); `null` si no se puede (sin cuenta de este estudio o sin ventana). */
  leer: (() => Promise<ReservaPropia[]>) | null
  /** Las etiquetas de los lugares tal como se eligieron («3»). */
  lugares: string[]
  /** Task 14: cómo se pagó, fijado al tocar, para «¡Tu lugar está apartado!» (también tras «sí quedó», sin saldo del SERVIDOR). */
  comoSePago: ComoSePago
}
type PagaCon = 'paquete' | 'ilimitado' | 'tarjeta' | 'estudio' | 'gratis'
interface ComoSePago {
  pagaCon: PagaCon
  /** Los lugares: las sesiones que se descuentan (1 por lugar). */
  sesiones: number
  /** El paquete elegido es sólo de esta clase («sesión») o de varias («clase» si `sonClases`; si no, «crédito»); `null` sin paquete. */
  soloEstaClase: boolean | null
  sonClases?: boolean
  /** Lo que cuesta sin paquete (precio × lugares); `null` sin precio o con los precios apagados. */
  precio: number | null
}
/** Task 14: la reserva de clase que respondió bien (en el estado de ESTA instancia, como la revisión), para su pantalla de «Listo». */
interface ClaseLista {
  slug: string
  confirmationCode: string
  pedido: PedidoDeClase
  clase: string
  coach: string | null
  startsAt: string
  endsAt: string
}
interface RevisionDeClase {
  estado: EstadoDeLaRevision
  pedido: PedidoDeClase
  /** La que la revisión encontró («Ver mi reserva» abre «Gestionar» con su `cancelSecret`). */
  reserva?: ReservaPropia
}

/** Lo que enseña «Confirma tu reserva» y lo que su botón manda. */
interface PlanDeLaConfirmacion {
  opciones: OpcionDePaquete[]
  /** El `balanceId` que se manda (por default el paquete que vence primero); `null` = sin paquete. */
  elegida: string | null
  pago: PagoDeLaReserva
  aceptaTarjeta: boolean
  /** Fix r1 #3: con paquete, «Cambiar» también ofrece «Pagar en el estudio» (la clase se paga ahí). */
  aceptaEstudio: boolean
  /** Con cuenta, su saldo o sus reservas de la ventana todavía no se leen: no se deja confirmar. */
  cargando: boolean
  /** Ola final W7: con cuenta, no se pudo leer su saldo: «No pudimos leer tu paquete» con «Reintentar»; no se deja confirmar. */
  sinSaldo: boolean
  /** La clase sólo se paga con paquete y no tiene uno que la pague. */
  sinComoPagar: boolean
  precio: number | null
  avisoIlimitado: string | null
  politica: string | null
  lugares: string[]
  otroLugar: boolean
  tz: string
}

/** «Fer Ruiz», la coach de la clase; `null` sin coach. */
function nombreDelCoach(slot: Pick<PublicClassSessionSlot, 'instructor'> | null | undefined): string | null {
  const i = slot?.instructor
  return i ? `${i.firstName ?? ''} ${i.lastName ?? ''}`.trim() || null : null
}

/** Cuántos productos de clase y de cita tiene el negocio. La portada abre en lo que tenga más (diseño 27-nov). */
function contarTipos(info: PublicVenueInfo): { clases: number; citas: number } {
  const clases = info.products.filter(p => p.type === 'CLASS').length
  return { clases, citas: info.products.length - clases }
}

/**
 * hz:dfe25992:D21: al reservar MESA los textos no dicen «cita» ni «servicio»: si la llave también existe en `mesa.…`, sale ésa. Se decide al
 * usarla, no al pintar: hay avisos cuya función nació antes de que llegara la ficha del negocio.
 */
function createT(locale: 'en' | 'es'): TFunction {
  const t = textos(locale)
  return (llave, vars) => {
    const deMesa = `mesa.${llave}`
    return t(mesaEnLinea.value && t(deMesa) !== deMesa ? deMesa : llave, vars)
  }
}

/** El negocio cambió la duración o quitó un complemento con la página abierta: se lee otra vez el catálogo. Lo segundo no trae código. */
function cambioLaCita(err: any): boolean {
  return err?.data?.code === 'APPOINTMENT_WINDOW_CHANGED' || /^Modificador \S+ no válido/.test(err?.data?.message ?? '')
}

/** Avoqado avocado icon — inline SVG for Shadow DOM */
function AvoqadoLogo() {
  return (
    <svg viewBox="0 0 113 128" width="16" height="18" style={{ flexShrink: 0 }}><image width="113" height="128" href="data:image/png;base64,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" /></svg>
  )
}

/** Build a Square-style "Abierto · Cierra a las 21:00" / "Cerrado · Abre el lunes a las 9:00"
 *  status string from the venue's weekly schedule. Returns null when no hours
 *  are configured so the host page can hide the row entirely. */
export function formatHoursLabel(
  hours: OperatingHours | undefined,
  timezone: string,
  locale: string | undefined,
): string | null {
  if (!hours) return null
  const lang = locale === 'en' ? 'en' : 'es'
  const tx = lang === 'en'
    ? { open: 'Open', closed: 'Closed', closesAt: 'Closes at', opensAt: 'Opens at' }
    : { open: 'Abierto', closed: 'Cerrado', closesAt: 'Cierra a las', opensAt: 'Abre a las' }
  const dayNames: Record<ReturnType<typeof diaDeLaSemana>, string> = lang === 'en'
    ? { sunday: 'Sunday', monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday' }
    : { sunday: 'domingo', monday: 'lunes', tuesday: 'martes', wednesday: 'miércoles', thursday: 'jueves', friday: 'viernes', saturday: 'sábado' }

  // hz:dfe25992:D33: las mismas cuentas que la tienda: la madrugada es de la noche de ayer («Abierto · Cierra a las 02:00»).
  const now = new Date()
  let hoy = '2023-01-01' // zona inválida: desde un domingo
  try {
    hoy = ymdEn(now.getTime(), timezone)
  } catch { /* se queda en domingo */ }
  const semana = semanaDeHoy(hours, hoy)
  const cierra = closesAt(semana, now, timezone)
  if (cierra) return `${tx.open} · ${tx.closesAt} ${cierra}`
  const abre = opensAt(semana, now, timezone)
  if (abre) return `${tx.closed} · ${tx.opensAt} ${abre}`

  for (let offset = 1; offset <= 7; offset++) {
    const ymd = otroDia(hoy, offset)
    const next = horarioDelDia(hours, ymd)
    if (next?.enabled && next.ranges?.length) {
      const firstOpen = next.ranges.map(r => r.open).sort()[0]
      const dayLabel = dayNames[diaDeLaSemana(ymd)]
      return lang === 'en'
        ? `${tx.closed} · Opens ${dayLabel} at ${firstOpen}`
        : `${tx.closed} · Abre el ${dayLabel} a las ${firstOpen}`
    }
  }

  return tx.closed
}

/**
 * De qué negocio es cada formulario de la página. La reserva (`state/booking`) es una sola para todos: la empieza el primero que carga, los
 * demás entran en ella donde va, y se acaba cuando el sitio quita el último (o le cambia el negocio).
 */
const enLaPagina: string[] = []
/** Los de otro negocio, que esperan a que termine para empezar la suya. */
const esperanSuTurno: Array<() => void> = []
/** El sitio quitó el último mientras se mandaba: el que ponga después espera a saber cómo quedó, porque no sabe qué se mandó. */
let laDejaron = false
/** La clase que respondió, de toda la página como `bookingResult`: si el sitio mueve el recuadro, el nuevo dice lo mismo (por aprobar, no «Confirmada»). */
const claseLista = signal<ClaseLista | null>(null)

export function BookingFlow({ props, alLeerElNegocio }: BookingFlowProps) {
  const t = createT(props.locale)
  const deQuienEs = useRef('') // la reserva es de quien estaba en el aparato al abrir, o de quien entró o salió en ESTA página
  // Si en otra pestaña salió o entró alguien más, la página suelta la cuenta de antes. Antes de pintar: el formulario copia su nombre y su correo.
  useMemo(() => { if (props.venue) { tokenParaMandar(props.venue); deQuienEs.current = quienEsta(props.venue) } }, [props.venue])
  const recoveryRef = useRef<(ReturnType<typeof resolveDepositReturn> & { venue: string }) | null>(null)
  if (recoveryRef.current?.venue !== props.venue) {
    recoveryRef.current = { venue: props.venue, ...resolveDepositReturn(props.venue) }
  }
  const recovery = recoveryRef.current
  const manageOwnerRef = useRef<{ venue: string; secret: string } | null>(null)
  const [returnNoticeClosed, setReturnNoticeClosed] = useState(false)
  // W4 (banco, 27-nov): `venueInfo` es una señal compartida por todos los <avoqado-booking> de la página (queda la del ÚLTIMO
  // estudio que cargó). Lo que esta instancia cargó de SU estudio se guarda aquí: la franja «Hola, Ana · tienes …» busca entre
  // estos productos, no entre los del otro estudio (con dos widgets, el primero la perdía al montarse el segundo).
  const venueDeEsteEstudio = useRef<PublicVenueInfo | null>(null)
  /** Cuántas veces tocó «Intentar de Nuevo» porque la ficha del negocio no cargó. */
  const [intento, setIntento] = useState(0)

  // hz:be63b0ba:D2: con la reserva hecha (o «Gestionar» abierta), el catálogo que llega al volver a la pestaña espera aquí y se estrena al
  // empezar otra: cambiarlo antes recorre los pasos y la regresaba al calendario, como si no hubiera reservado.
  const catalogoEnEspera = useRef<PublicVenueInfo | null>(null)
  function estrenarCatalogo(fresh: PublicVenueInfo) {
    catalogoEnEspera.current = null
    venueDeEsteEstudio.current = fresh
    venueInfo.value = fresh
    branding.value = fresh.branding ?? DEFAULT_BRANDING
    catalogoViejo.value = false
    // La ficha abierta dice y agrega lo de este catálogo; si ya no viene, se cierra (hz:341cde6e:D1).
    setDetailViewProduct(ficha => {
      const product = ficha && fresh.products.find(p => p.id === ficha.product.id)
      return product ? { ...ficha, product } : null
    })
  }
  /** Empieza otra reserva, con el catálogo que estaba en espera si lo hay. */
  function empezarOtra(info: PublicVenueInfo, conservaCuenta = false) {
    const nuevo = catalogoEnEspera.current
    if (nuevo) estrenarCatalogo(nuevo)
    resetBooking(nuevo ?? info, conservaCuenta)
  }

  function openManage(secret: string) {
    manageOwnerRef.current = { venue: props.venue, secret }
    manageSecret.value = secret
    step.value = MANAGE_STEP
  }

  function closeManage(info: PublicVenueInfo | null, quitarLiga = true) {
    clearPendingReservation(props.venue)
    mandadaAPagar.current = null
    numeroSinApartado.current = null
    recovery.saved = null
    recovery.returned = false
    manageOwnerRef.current = null
    setReturnNoticeClosed(true)
    setGuestDraft(null)
    setSubmissionError(null)
    // D684a: la liga del correo (?manage=) ya no debe volver a abrir «Tu Reservación» al recargar. Al salir por una pestaña de la
    // cabecera no se toca: esa pestaña carga otra página, y sin `?manage=` «Comprar paquetes» (/<negocio>#packs) sólo cambiaría el «#».
    if (quitarLiga) try {
      const url = new URL(window.location.href)
      if (url.searchParams.has('manage')) {
        url.searchParams.delete('manage')
        window.history.replaceState(window.history.state, '', url.toString())
      }
    } catch { /* sin historial: sólo se queda la liga en la barra */ }
    // Otra reserva empieza limpia (como `empezarFlujo`): con el detalle de una clase abierto detrás, la página se quedaba vacía.
    setClassDetailActive(false)
    setSeatPickerActive(false)
    setDetailViewProduct(null)
    if (info) empezarOtra(info)
    else if (step.value === MANAGE_STEP) step.value = 0
  }

  useEffect(() => {
    setReturnNoticeClosed(false)
    if (recovery.saved) {
      showPortal.value = false
      if (recovery.returned) ultimoTocado = inicioDeLaPantalla // hz:0f02ba7c:D7: viene de pagar aquí; el sitio donde está pegado carga desde arriba
      openManage(recovery.saved.cancelSecret)
      // hz:0f02ba7c:D7: desde «Tu Reservación» también se va a pagar: si revive con «atrás», se entera de si ya pagó (como la de abajo).
      if (recovery.saved.outcome !== 'success') mandadaAPagar.current = { ...recovery.saved, liga: '', pedido: '', enPantalla: '', abierta: true }
    }
  }, [props.venue])

  // hz:0f02ba7c:D1: la reserva con la que ESTA página mandó a la clienta a pagar. Si toca «atrás» y el navegador revive la página desde su
  // memoria (`persisted`), seguía el formulario lleno con su botón activo y mandaba otra: se abre «Tu Reservación», como al recargar. Si
  // revive por otra razón (fue a otra liga del sitio), sigue en lo que estaba haciendo aunque haya una reserva vieja guardada.
  const mandadaAPagar = useRef<(NonNullable<ReturnType<typeof resolveDepositReturn>['saved']> & { abierta?: boolean; pedido: string; enPantalla: string; importe?: string; liga: string }) | null>(null)
  /** El paquete que se ve elegido, para comparar la pantalla con la que se mandó a pagar. */
  const creditoElegido = useRef<unknown>(null)
  const [revividas, setRevividas] = useState(0)
  // hz:0f02ba7c:D2: con mala señal la página de pago tarda en abrir y ésta sigue a la vista: otro toque guardaba OTRA reserva. Lo que la mandó
  // a pagar sigue ocupado hasta irse; `soltar` corre si a los 10 s sigue aquí, si revive con «atrás» o si el widget se va a otro negocio.
  const viaje = useRef<(() => void) | null>(null)
  const [yendoAPagar, setYendoAPagar] = useState(false)
  function irALaPaginaDePago(liga: string, soltar: () => void) {
    viaje.current?.() // el navegador deja el viaje anterior por éste
    window.location.href = liga
    const fin = () => { clearTimeout(reloj); viaje.current = null; soltar() }
    const reloj = setTimeout(fin, 10_000)
    viaje.current = fin
  }
  /** «Tu Reservación» de la que mandó a pagar: dice cómo va, cuánto cuesta y, si falta, la lleva a su página de pago. */
  function abrirLaSuya() {
    const suya = mandadaAPagar.current
    if (suya?.venue !== props.venue) return
    // Lo guardado, si es la misma, dice si ya pagó (volvió hasta aquí desde su confirmación). Si no, la que recuerda la página.
    // Su marca se pregunta antes: si la dirección trae la vuelta de otro pago, resolveDepositReturn anota esa encima.
    if (pagoHecho(props.venue, suya.ref)) suya.outcome = 'success'
    const guardada = resolveDepositReturn(props.venue).saved
    const saved = guardada?.cancelSecret === suya.cancelSecret ? guardada : suya
    Object.assign(recoveryRef.current!, { saved, paymentUnfinished: saved.outcome !== 'success' })
    if (suya.abierta && (showPortal.value || manageSecret.value !== suya.cancelSecret)) return // ya la vio y pasó a otra pantalla
    if (suya.abierta) ultimoTocado = null // hz:0f02ba7c:D7: ya la había visto; viene del menú del sitio, por ejemplo, y la página no se mueve sola
    suya.abierta = true
    showPortal.value = false
    setNotaDeClase('')
    openManage(saved.cancelSecret)
    setRevividas(n => n + 1) // la ficha se vuelve a leer: pudo pagar mientras tanto
  }
  useEffect(() => {
    const alRevivir = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      viaje.current?.()
      abrirLaSuya()
    }
    // hz:0f02ba7c:D2: «atrás» antes de que abra la página de pago, si regresa dentro de ésta (vio la ficha de un servicio), cancela el viaje
    // (medido en Chromium) y dejaba el formulario como si no hubiera reservado. Si ya cambió algo, es otra reserva y sigue en ella.
    const alRegresar = () => {
      if (showPortal.value || step.value !== getStepConfig(hasServiceStep.value, hasStaffStep.value).formStep
        || mandadaAPagar.current?.enPantalla !== pedidoPorPagar(guestDraftReader.current?.()?.partySize, creditoElegido.current)) return
      viaje.current?.()
      abrirLaSuya()
    }
    window.addEventListener('pageshow', alRevivir)
    window.addEventListener('popstate', alRegresar)
    return () => {
      window.removeEventListener('pageshow', alRevivir)
      window.removeEventListener('popstate', alRegresar)
      viaje.current?.()
    }
  }, [props.venue])

  const [slots, setSlots] = useState<PublicSlot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  /** hz:dfe25992:D32: por qué no llegó la lista de horas del día elegido; nunca se enseña como «no hay disponibilidad». */
  const [horasFallaron, setHorasFallaron] = useState<string | null>(null)
  const [seatPickerActive, setSeatPickerActive] = useState(false)
  // Phase 10: intermediate "class detail" step in the /classes flow.
  // When true, ClassDetailView is rendered above the seat/form step. Going
  // back from detail returns to the listing; "Reservar" continues to seat
  // picker (if layoutConfig) or the form step.
  const [classDetailActive, setClassDetailActive] = useState(false)
  // Task 10: la ventana de fechas que pidió el horario; sus reservas de clase se leen con las mismas (y Task 13 las vuelve a leer).
  const [ventanaDelHorario, setVentanaDelHorario] = useState<VentanaDelHorario | null>(null)
  const alAvisarVentana = (v: VentanaDelHorario) =>
    setVentanaDelHorario(antes => (antes && antes.dateFrom === v.dateFrom && antes.dateTo === v.dateTo ? antes : { ...v }))
  // Task 12: la ventana con que se relee una clase tras un 409 (la del horario ya cargado; el envío la lee al responder).
  const ventanaParaReleer = useRef<VentanaDelHorario | null>(null)
  ventanaParaReleer.current = ventanaDelHorario
  // Task 12: «Entra para reservar» en una ventanita encima de la clase (nunca «Mi cuenta»). Cada apertura es un intento: cerrarla,
  // abrir «Mi cuenta» o cambiar de negocio invalida al anterior, así que una entrada que termina tarde no adopta la cuenta ni sigue
  // sola (como «Antes de pagar» de los paquetes). `seguir` es lo que la clienta iba a hacer con ESA clase (al mapa o a confirmar).
  const [entrarPara, setEntrarPara] = useState<{ intento: number; classSessionId: string | null; aviso: string | null } | null>(null)
  const intentoDeEntrar = useRef(0)
  const alEntrarSigue = useRef<(() => void) | null>(null)
  // Fix r1: el sondeo al volver de Stripe y el regreso a la pestaña también ponen al día la franja, «Incluida» y las marcas.
  const refrescarMisClases = useRef<(cargando?: boolean) => void>(() => {})
  const [buyingPackId, setBuyingPackId] = useState<string | null>(null)
  // El paquete que espera a que la clienta entre a su cuenta (sin sesión, «Comprar» abre «Entra a tu cuenta»), y su número de intento.
  // hz:79185340:D6: el paquete ENTERO que tocó (no sólo su id): de él sale lo que vio al pagar, aunque entre antes a su cuenta.
  const [checkoutPack, setCheckoutPack] = useState<CreditPackPublic | null>(null)
  const checkoutPackId = checkoutPack?.id ?? null
  const intentoDeCompra = useRef(0)
  /** hz:cc60a312:D1 (Codex código r7 #2): la clase de la confirmación desde la que se compra; otra entrada (la cabecera) la borra. */
  const claseDeLaCompra = useRef<string | null>(null)
  // De qué intento es la ventana abierta: sólo se pinta si sigue siendo el vigente, así no reaparece una vieja al volver de «Mi cuenta»
  // antes de que corra la limpieza (codex r7 #2).
  const ventanaDelIntento = useRef(-1)
  // Ya entró desde la ventana: con qué cuenta (se le enseña antes de «Ir al pago»).
  const [entroComo, setEntroComo] = useState<{ token: string; quien: string } | null>(null)
  // Cuántas veces cambió de negocio el widget, y si sigue en la página: una compra en vuelo de un negocio que se dejó (aunque ya se
  // haya vuelto a él) o de un widget retirado no abre su pago (codex r1 #3, r2 #3, r3 #3).
  const cambiosDeNegocio = useRef(0)
  /** Task 13: cada revisión es un turno: salir de la confirmación o cambiar de negocio deja atrás la que estaba en vuelo. */
  const turnoRevision = useRef(0)
  const montado = useRef(true)
  useEffect(() => () => { montado.current = false }, [])
  // Se cuenta AL PINTAR, no en un efecto: una liga que responde justo después del cambio, antes de que corran los efectos, ya lo ve
  // (codex r4 #2). Cambiar de negocio también invalida la ventana abierta.
  const negocioVisto = useRef(props.venue)
  if (negocioVisto.current !== props.venue) {
    negocioVisto.current = props.venue
    cambiosDeNegocio.current++
    intentoDeCompra.current++
    turnoRevision.current++
  }
  // Abrir «Mi cuenta» también deja atrás la ventana de compra (la tapa): su entrada en vuelo ya no cuenta, y al volver no reaparece una
  // confirmación vieja (codex r5 #1). Al pintar, como el negocio.
  const portalVisto = useRef(showPortal.value)
  if (portalVisto.current !== showPortal.value) {
    portalVisto.current = showPortal.value
    if (showPortal.value) intentoDeCompra.current++
  }
  useEffect(() => {
    // Cambió de negocio con «Entra a tu cuenta» abierta: esa ventana ya no es de esta compra. «Mi cuenta» tampoco es de este negocio;
    // se cierra aquí y no al llegar sus datos, para no cerrar la que se pida mientras carga (hz:05efe1a4:D4).
    showPortal.value = false
    setEntroComo(null)
    setCheckoutPack(null)
    cerrarEntrar()
  }, [props.venue])
  useEffect(() => {
    // Abrió «Mi cuenta»: la ventana de compra queda atrás. Al VOLVER no se limpia nada: un «Comprar» tocado justo al volver se
    // perdía (codex r6 #3).
    if (!showPortal.value) return
    setEntroComo(null)
    setCheckoutPack(null)
    cerrarEntrar()
  }, [showPortal.value])
  // Founder 28-nov: la página propia marca en su barra lo que se ve («Mi cuenta», «Paquetes» o la reserva). Pegado en el sitio
  // de otro negocio no se avisa.
  useEffect(() => {
    const host = props.hostElement
    if (!props.showIdentity || !host) return
    return effect(() => {
      const vista = showPortal.value ? 'cuenta' : packsAbierta.value || portadaEnPaquetes.value ? 'paquetes' : 'reserva'
      host.dispatchEvent(new CustomEvent('avoqado:vista', { bubbles: true, composed: true, detail: { vista } }))
    })
  }, [props.showIdentity, props.hostElement])
  const [pendingFormData, setPendingFormData] = useState<GuestFormData | null>(null)
  const [showCreditSelector, setShowCreditSelector] = useState(false)
  const [showNoCreditsBuyPrompt, setShowNoCreditsBuyPrompt] = useState(false)
  const [showPaymentSelector, setShowPaymentSelector] = useState(false)
  const [holdReleaseFailed, setHoldReleaseFailed] = useState(false)
  const [guestDraft, setGuestDraft] = useState<GuestFormData | null>(null)
  const laManda = useRef(false)
  // hz:a71fa74a:D4: el último apartado pedido, mientras no contesta (`fin`). `id` lo escoge la página (D7): si la respuesta se pierde, pasa a
  // `slotHoldToken` y a `apartadoSinConfirmar`, y con él se reserva o se suelta.
  const apartadoEnCurso = useRef<{ id: string; clave: string; fin: Promise<unknown> } | null>(null)
  const apartadoSinConfirmar = useRef<string | null>(null)
  // hz:a71fa74a:D7 (auditoría r1 #1 y #4): los que ya no quiere y el SERVIDOR no ha dicho que soltó; se reintentan antes del siguiente.
  // Mientras su pedido no conteste (`sinContestar`) siguen aquí aunque se hayan soltado: soltarlo pudo llegar antes que el apartado.
  // Cada uno lleva su ÚLTIMA orden de soltarlo: que conteste una anterior no dice nada de ésta (pudo llegar antes que el apartado).
  const porSoltar = useRef(new Map<string, { suelto: boolean }>())
  const soltados = useRef(0) // cuántos se han soltado: una lista pedida antes de soltar el suyo todavía lo cuenta como ocupado
  const sinContestar = useRef(new Map<string, Promise<unknown>>())
  const turnoDeHorarios = useRef(0)
  const horariosPedidos = useRef(0) // turno de la última consulta con «Cargando…»: la de lo que está elegido
  const horariosALaVista = useRef(0) // turno de la lista que se está enseñando
  const horariosEnCamino = useRef<string | null>(null) // qué pide la que está en «Cargando…»
  // hz:a71fa74a:D7 (auditoría r2 #1): el número de la reserva que sale sin apartado (mesa, evento, apartado rechazado). El SERVIDOR lo guarda
  // en la reserva y, si vuelve a tocar tras perder la respuesta, le contesta la misma.
  const numeroSinApartado = useRef<{ pedido: string; id: string } | null>(null)
  // Task 13: «Confirma tu reserva». La nota para su coach, la forma de pago que eligió con «Cambiar» (de ESA clase; si ya no vale,
  // se vuelve al default) y la revisión tras un error de red. Todo en el estado de ESTA instancia, nunca en las señales compartidas.
  const [notaDeClase, setNotaDeClase] = useState('')
  const [eleccion, setEleccion] = useState<{ classSessionId: string; balanceId: string | null } | null>(null)
  const [revision, setRevision] = useState<RevisionDeClase | null>(null)
  const revisionRef = useRef<RevisionDeClase | null>(null)
  revisionRef.current = revision
  /** Fix r1 #1: las reservas (por `cancelSecret`) cuya pantalla de «Listo» al volver de Stripe ya se vio: al regresar de «Mi cuenta», «Gestionar». */
  const [listoVistoDe, setListoVistoDe] = useState<readonly string[]>([])
  /** El candado del toque en «Confirmar reserva»: un doble toque es UNA reserva (se suelta en `finally`). */
  const confirmandoRef = useRef(false)
  const entrarAbierto = useRef(false)
  /** La forma de pago que se ve en «Confirma tu reserva» (se calcula al pintar; el toque manda exactamente ésa). */
  const planDeConfirmacion = useRef<PlanDeLaConfirmacion | null>(null)
  const expiryTransition = useSignal<Promise<void> | null>(null)
  const [submissionError, setSubmissionError] = useState<string | null>(null)
  // hz:0e9fdf20:D4: la clase cuyo precio cambió al pagarla. El texto se arma al pintar, para nombrar siempre el botón que está a la vista.
  const [claseConPrecioNuevo, setClaseConPrecioNuevo] = useState<string | null>(null)
  // D687: el rechazo sale UNA vez, en el aviso que se queda (sin el toast repetido); si quedó fuera de la vista, se lleva a ella.
  const submissionErrorRef = useRef<HTMLParagraphElement>(null)
  // Square-style /appointments wizard: ServiceDetailView intermediate page.
  // When non-null, the service-step main column renders the detail view instead
  // of the list. mode='add' for products not yet picked, 'edit' for ones already
  // in selectedProducts (sidebar pencil click).
  const [detailViewProduct, setDetailViewProduct] = useState<{ product: Product; mode: 'add' | 'edit' } | null>(null)
  // hz:a71fa74a:D12: la liga de una clase, a donde manda el recuadro. Sólo en la página propia: en el sitio de otro, `?clase=` es suyo.
  const [claseDeLaLiga, setClaseDeLaLiga] = useState(() =>
    props.showIdentity ? new URLSearchParams(window.location.search).get('clase') : null)
  // Form-submit fn lifted out of GuestInfoForm so the sidebar's "Reserva cita"
  // button can drive submission on the Square /appointments payment step.
  // Null when no form is currently mounted; set when GuestInfoForm registers
  // itself; cleared again on unmount.
  const [formSubmitFn, setFormSubmitFn] = useState<(() => void) | null>(null)
  const guestDraftReader = useRef<(() => GuestFormData) | null>(null)
  // Ya se reservó, en éste o en otro formulario de la página: lo que había escrito aquí era para ésa.
  useEffect(() => { if (bookingResult.value) setGuestDraft(null) }, [bookingResult.value])
  // Inline payment choice for /appointments (PaymentChoiceInline). When set,
  // handleFormSubmit short-circuits its own credit-check API call and submits
  // straight to /reservations with the chosen balance (or no balance for cash).
  const [inlinePayment, setInlinePayment] = useState<InlineChoice>(null)
  // codex-r4 R4-5: lo que se eligió pagar con los créditos de una sesión no sigue a otra (salió o entró aquí).
  useEffect(() => { setInlinePayment(null) }, [customerInfo.value?.id ?? null])
  // D679 (Codex pantallas r1 #1): lugares que paga con créditos, como los cuenta el SERVIDOR: los del mapa o, sin mapa, las
  // personas del formulario. Si cambian (o el horario), lo elegido con créditos se vuelve a elegir.
  const [formPartySize, setFormPartySize] = useState(1)
  const creditSeats = selectedSpotIds.value.length || formPartySize
  const slotStartsAt = selectedSlot.value?.startsAt ?? null
  // hz:58b8415a:D2 (Codex r1 #6): «Comprar más créditos» de una cita sólo ofrece paquetes que pagan ESTA reserva (su servicio, sus
  // personas y su horario). Al abrirse, el SERVIDOR lo dice por paquete; mientras tanto (o si es viejo), se calcula aquí igual.
  const [paquetesDelServidor, setPaquetesDelServidor] = useState<CreditPackPublic[] | null>(null)
  useEffect(() => {
    setPaquetesDelServidor(null)
    const producto = showNoCreditsBuyPrompt ? servicioUnicoDeLaCita() : null
    // Sin paquetes a la venta (p. ej. el negocio no cobra en línea) no se piden: no se ofrece comprar (Codex r2 #3).
    if (!producto || !slotStartsAt || creditPacks.value.length === 0) return
    let vivo = true
    const seats = pendingFormData ? bookingSeatCount(pendingFormData) : Math.max(selectedSpotIds.value.length, 1)
    api.getCreditPacks(props.venue, producto.id, { startsAt: slotStartsAt, seats })
      .then(packs => { if (vivo) setPaquetesDelServidor(packs) })
      .catch(() => { /* sin respuesta: se calcula aquí */ })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showNoCreditsBuyPrompt, slotStartsAt])
  useEffect(() => { setInlinePayment(prev => (prev?.kind === 'credits' ? null : prev)) }, [creditSeats, slotStartsAt])
  // hz:cf6cbc51:D1 (dirección A): «A pagar hoy / en la cita» los calcula el SERVIDOR con lo mismo que cobra; aquí sólo se enseña.
  // Se vuelve a pedir cuando cambian los servicios, los extras o las personas. Mientras llega, el resumen dice «—» y «Reservar
  // cita» espera; si no llega (sin red), quien hoy no paga nada reserva igual, y a quien paga en línea el 409 se lo enseña primero.
  const [cobroCita, setCobroCita] = useState<CobroDeLaCita | null>(null)
  const [cargandoCobro, setCargandoCobro] = useState(false)
  // Sube cuando el SERVIDOR dice que el importe cambió: se vuelve a cotizar la selección de AHORA (no se cree el 409, que pudo
  // ser de una selección anterior; Codex D1 r3 #2).
  const [recotizar, setRecotizar] = useState(0)
  // r4 #2: tras «Cambió lo que se paga», la clienta tiene que VER el importe nuevo antes de reservar. Si esa cotización falla
  // (sin red, 10 s), el siguiente toque la vuelve a pedir en vez de reservar sin enseñarlo.
  const [cobroPorVer, setCobroPorVer] = useState(false)
  const idsDeLaCita = flowType.value === 'classes'
    ? []
    : (selectedProducts.value.length > 0 ? selectedProducts.value : selectedProduct.value ? [selectedProduct.value] : [])
      .filter(p => p.type !== 'CLASS')
      .map(p => p.id)
  // hz:0e9fdf20:D4: sin servicios que elegir, lo que se reserva es una mesa: se cotiza su depósito. Un SERVIDOR sin D4 contesta 400.
  const esMesa = flowType.value === 'appointments' && !!venueInfo.value && visibleProducts.value.length === 0
  const llaveDelCobro = JSON.stringify([props.venue, idsDeLaCita, esMesa, selectedModifiers.value, creditSeats, recotizar])
  useEffect(() => {
    setCobroCita(null)
    if (idsDeLaCita.length === 0 && !esMesa) { setCargandoCobro(false); return }
    let vigente = true
    setCargandoCobro(true)
    api.cotizarCita(props.venue, {
      productIds: idsDeLaCita,
      partySize: creditSeats,
      ...(selectedModifiers.value.length > 0 ? { modifierSelections: selectedModifiers.value } : {}),
    })
      .then(c => { if (vigente) { setCobroCita(c); setCobroPorVer(false) } })
      .catch(() => { if (vigente) setCobroCita(null) })
      .finally(() => { if (vigente) setCargandoCobro(false) })
    return () => { vigente = false }
  }, [llaveDelCobro])
  // Visibility of the top-nav-triggered "Comprar créditos" modal. The host
  // page calls widget.showCreditPacks() → the widget dispatches
  // _avq_show_credit_packs on its host element → this flag flips on. Picking
  // a pack in the modal hands off to the existing CheckoutModal flow.
  // Señal (no estado) para que la página sepa cuándo está abierta y «atrás» la cierre (founder, 28-nov).
  const packsAbierta = useSignal(false)
  const portadaEnPaquetes = useSignal(false)
  const showCreditPacksModal = packsAbierta.value
  const setShowCreditPacksModal = (v: boolean) => { packsAbierta.value = v }
  const pendingHoldReleaseActionRef = useRef<(() => void | Promise<void>) | null>(null)
  // De lo que tocó mientras se soltaba su hora sólo cuenta lo último, y nada si la página ya la llevó a otra parte.
  const ultimoToque = useRef(0)
  const olvidaToques = () => { ultimoToque.current++; pendingHoldReleaseActionRef.current = null }
  // hz:341cde6e:D1: el SERVIDOR avisó que la duración cambió: el catálogo de esta página ya no vale. Mientras esté viejo no se busca ni se
  // aparta; de ahí sólo se sale con uno nuevo (`renovarCatalogo`). `turnoDeCatalogo` sube con cada aviso y al cambiar de negocio o
  // cerrarse la página: lo que se pidió con un turno anterior ya no cuenta.
  const catalogoViejo = useSignal(false)
  const duracionALaVista = catalogoViejo.value ? 0 : totalDuration.value // mientras no se sepa, el resumen no dice ninguna
  const turnoDeCatalogo = useRef(0)
  const catalogoEnCamino = useRef<number | null>(null) // turno del que se está trayendo
  // Cuántas veces cambió de negocio o se cerró la página. Quien espera algo (un apartado, soltarlo, su
  // reserva) pregunta al volver si sigue abierta la misma pantalla; si no, no la mueve.
  const aperturas = useRef(0)
  const [, pinta] = useState(0)
  // Si otro formulario del mismo negocio ya lleva la reserva, éste entra en ella donde va: sin portada y sin reiniciarla.
  const yaEmpezo = () => step.value !== 0 && venueInfo.value?.slug === props.venue
  const enviandoEsta = () => reservationSubmittingRef.current && yaEmpezo() // mientras no conteste no sale otra, tampoco en otro negocio
  const recuerdaPantalla = () => { const esta = aperturas.current; return () => esta === aperturas.current }
  const abreOtraPantalla = () => {
    pinta(++aperturas.current)
    turnoDeCatalogo.current++ // un aviso de duración de la anterior tampoco cuenta
    olvidaToques()
    setHoldReleaseFailed(false)
    setShowCreditSelector(false); setShowPaymentSelector(false); setShowNoCreditsBuyPrompt(false); setPendingFormData(null); setGuestDraft(null) // eran del otro
  }
  useLayoutEffect(() => abreOtraPantalla, [props.venue])
  // El horario de la cita que se mandó y no se supo si quedó: su apartado es lo que hace que el reintento sea la misma cita y no otra.
  // Se guarda lo que mandó: el reintento repite ESE intento (misma llave, mismos datos) y mientras tanto no se edita; con otros datos, el
  // SERVIDOR le contestaría la cita de antes como si fuera la nueva, o con otro número haría dos. En duda, el botón y los totales salen de
  // aquí y no del formulario, que nace otra vez si ella va y vuelve de «Mi cuenta».
  const enDuda = useRef<{ slot: typeof selectedSlot.value; data: GuestFormData; creditos?: string | string[]; cobro: CobroDeLaCita | null; cuenta: typeof customerInfo.value } | null>(null)
  const noSabeSiQuedo = () => {
    if (enDuda.current && enDuda.current.slot !== selectedSlot.value) enDuda.current = null // se fue de esa hora: si la vuelve a elegir, es otra reserva
    return !!enDuda.current
  }
  if (props.porSaber) props.porSaber.current = () =>
    reservationSubmittingRef.current || noSabeSiQuedo() || ['invitada', 'sin-red', 'no-disponible'].includes(revisionRef.current?.estado ?? '')
      ? deQuienEs.current : null
  /** Lo que ve en el formulario es lo que se mandó: se cierra desde que toca «Reserva cita» y hasta saber si quedó. */
  const [consulta, setConsulta] = useState<{ form: typeof guestDraftReader.current } | null>(null) // el formulario que está preguntando por sus paquetes
  const consultandoCreditos = !!consulta && consulta.form === guestDraftReader.current
  const datosCerrados = () => enviandoEsta() || consultandoCreditos || noSabeSiQuedo()
  const avisoDelEnvio = submissionError ?? (noSabeSiQuedo() && !enviandoEsta() ? t('errors.appointmentUnknown', { boton: t('summary.reserveAppointment') }) : null)
  useEffect(() => { submissionErrorRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [avisoDelEnvio, claseConPrecioNuevo])
  const soltando = useRef<{ token: string; fin: Promise<boolean> } | null>(null)

  // Step config — hoisted ABOVE every useEffect so closures that reference
  // it never hit TDZ when an early-return guard (isLoading / portal / manage
  // state) returns before the function body completes. Effect callbacks fire
  // after the function returns, so they need the binding initialized by then.
  const config = getStepConfig(hasServiceStep.value, hasStaffStep.value)

  // hz:dfe25992:D21: se reserva una MESA, y para cuántos (`personasDeLaMesa`).
  const mesa = mesaEnLinea.value
  const maximoPorMesa = Math.min(mesa?.maxPartySize || 20, 100) // el SERVIDOR no recibe más de 100 en una reserva
  const personas = personasDeLaMesa.value
  const noCaben = !!mesa && personas > maximoPorMesa
  /** Junto al calendario: en el recuadro no hay lugar (y sigue en otra pestaña), y un grupo que no cabe no reserva aquí. */
  const sinResumen = !!mesa && (enRecuadro() || noCaben)

  /**
   * Fase 1 — ¿este cliente está frenado por la APROBACIÓN del negocio?
   *
   * Se declara junto a `config`, arriba de los effects, por la misma razón que él: los
   * effects corren después de que la función retorna, así que necesitan el binding ya
   * inicializado aunque un early-return se haya llevado el render por otro lado.
   *
   * Sólo `APPROVAL`: los otros bloqueos (plan del negocio, reservas apagadas) no son "de esta
   * persona" y ya tienen su propio mensaje.
   */
  const approvalBlocked = Boolean(
    bookingAccess.value && !bookingAccess.value.canCreateReservation && bookingAccess.value.blockedBy === 'APPROVAL',
  )

  // The unified landing (Square-style two-CTA picker) shows whenever the
  // customer enters via /<slug> with no flow segment. Picking a CTA flips
  // flowType in-memory + rewrites the URL so a refresh keeps the choice.
  const showLanding = flowType.value === 'unified'

  // hz:a71fa74a:D9: al cambiar de pantalla la página se quedaba donde estaba y, en el celular, la nueva empezaba arriba de lo que se ve:
  // los datos quedaban escondidos y «Reserva cita» parecía no servir. Se lleva la vista a su inicio; `nearest` no mueve nada si ya se ve.
  // Sólo si lo último que se tocó fue ESTE widget: al cargar, o con otro igual en la página, el sitio donde está pegado no brinca.
  const inicioDeLaPantalla = useRef<HTMLDivElement>(null)
  const pantalla = [
    step.value === config.timeStep ? config.dateStep : step.value, // el día y la hora son la misma pantalla
    showLanding, classDetailActive, seatPickerActive, detailViewProduct?.product.id,
    showPaymentSelector, showCreditSelector, showNoCreditsBuyPrompt, !!revision,
  ].join()
  const verDesdeSuInicio = () => {
    const inicio = ultimoTocado === inicioDeLaPantalla ? inicioDeLaPantalla.current : null
    // Si quedó más abajo de lo que se ve, `nearest` lo dejaría en el borde de abajo.
    inicio?.scrollIntoView?.({ block: inicio.getBoundingClientRect().top > window.innerHeight ? 'start' : 'nearest', behavior: 'instant' })
  }
  useLayoutEffect(verDesdeSuInicio, [pantalla])
  // hz:0f02ba7c:D6: con respuesta rápida, el segundo toque de un doble toque caía en un botón de la confirmación y la clienta la perdía de vista.
  const confirmadaA = useRef(-Infinity)
  const yaReservo = step.value === config.confirmStep
  useLayoutEffect(() => { if (yaReservo) confirmadaA.current = performance.now() }, [yaReservo])

  /** El flujo nuevo empieza limpio: sin el detalle, el mapa o el servicio que quedaron abiertos del otro (r2 B9). */
  function empezarFlujo(conservaCuenta = false) {
    olvidaToques()
    setClassDetailActive(false)
    setSeatPickerActive(false)
    setDetailViewProduct(null)
    const info = venueInfo.value
    // Una liga de «Gestionar mi reserva» abierta no se pierde (igual que el salto a citas de siempre).
    if (info && step.value !== MANAGE_STEP) empezarOtra(info, conservaCuenta)
  }

  /**
   * Diseño 27-nov (portada): pasa a clases o a citas. En la página propia (`show-identity`) la página es dueña de su liga:
   * se le pide con `avoqado:navigate` que la cambie (y con ella el `flow-type`); `replace` cuando la elige la portada sola,
   * para no dejar la entrada en el historial. Pegado en el sitio de otro negocio, la URL de ese sitio no se toca (codex r1 #9).
   */
  function irAlFlujo(flujo: 'classes' | 'appointments', reemplazar = false) {
    flowType.value = flujo
    empezarFlujo(reemplazar)
    if (props.showIdentity) {
      props.hostElement.dispatchEvent(new CustomEvent('avoqado:navigate', {
        bubbles: true, composed: true, detail: reemplazar ? { flow: flujo, replace: true } : { flow: flujo },
      }))
    }
  }

  /** «Clases | Citas»: suelta antes un apartado que hubiera (como cualquier otra salida del paso). */
  async function cambiarDeFlujo(flujo: 'classes' | 'appointments') {
    if (flujo === flowType.value || reservationSubmittingRef.current || expiryTransition.value) return
    const cambiar = () => irAlFlujo(flujo)
    if (slotHoldToken.value && !(await releaseHoldBefore(cambiar))) return
    cambiar()
  }

  const appointmentProducts = selectedProducts.value.length > 0
    ? selectedProducts.value
    : (selectedProduct.value ? [selectedProduct.value] : [])
  const eligibleStaff = intersectEligibleStaff(
    venueInfo.value?.staffSelection?.staffByProductId ?? {},
    appointmentProducts.map(product => product.id),
  )
  const staffSummaryLabel = hasStaffStep.value
    ? (eligibleStaff.find(staff => staff.id === selectedStaffId.value)?.name ?? t('staffSelection.anyone'))
    : undefined

  /** The only in-app path that releases a hold. Failure deliberately keeps
   * the token in state, blocks navigation/new holds, and exposes a retry. */
  async function releaseHold(explicitToken?: string): Promise<boolean> {
    const token = explicitToken ?? slotHoldToken.value
    if (!token) {
      slotHoldExpiresAt.value = null
      setHoldReleaseFailed(false)
      return true
    }
    // Dos toques en «Atrás» sueltan una sola vez: si no, el primero, al vencer sus 20 s, ofrecía soltar la hora que ya había elegido después.
    if (soltando.current?.token === token) return soltando.current.fin
    const fin = soltarEste(token).finally(() => { if (soltando.current?.token === token) soltando.current = null })
    soltando.current = { token, fin }
    return fin
  }

  async function soltarEste(token: string): Promise<boolean> {
    const sigueAqui = recuerdaPantalla(), eraElSuyo = slotHoldToken.value === token
    try {
      await api.cancelHold(props.venue, token)
      if (slotHoldToken.value === token) {
        slotHoldToken.value = null
        slotHoldExpiresAt.value = null
      }
      if (!slotHoldToken.value) setHoldReleaseFailed(false) // si ya tiene otro, el aviso es de ése
      return true
    } catch {
      if (!sigueAqui() || (eraElSuyo && slotHoldToken.value !== token)) return false // vence solo, o ya se está soltando callado
      // A late hold response can arrive after navigation. Retain its token so
      // the user can retry instead of silently orphaning it server-side.
      if (!slotHoldToken.value) slotHoldToken.value = token
      setHoldReleaseFailed(true)
      showToast(t('errors.holdReleaseFailed'), 'error')
      return false
    }
  }

  /** Suelta callado un apartado que ya no quiere. Al quedar suelto, los horarios a la vista se vuelven a pedir: su hora ya es libre. */
  async function soltar(numero: string): Promise<void> {
    const orden = { suelto: false }
    porSoltar.current.set(numero, orden)
    const sigueAqui = recuerdaPantalla()
    try {
      await api.cancelHold(props.venue, numero)
      soltados.current++
      orden.suelto = true
      if (!sinContestar.current.has(numero) && porSoltar.current.get(numero) === orden) porSoltar.current.delete(numero)
      if (montado.current && sigueAqui() && flowType.value === 'appointments' && (step.value === config.timeStep || step.value === config.dateStep)) void fetchSlots(true)
    } catch (err) { // sigue en `porSoltar`: si no hay horas a la vista, «no hay» ya no se puede asegurar
      if (sigueAqui() && porSoltar.current.get(numero) === orden) setHorasFallaron(antes => antes || porQueFallaron(err, t))
    }
    await sinContestar.current.get(numero) // al contestar, su respuesta lo suelta otra vez
  }
  const soltarPendientes = () => Promise.all([...porSoltar.current.keys()].map(soltar))
  const faltaSoltar = () => [...porSoltar.current.values()].some(orden => !orden.suelto)

  async function releaseHoldBefore(continueAction: () => void | Promise<void>): Promise<boolean> {
    const toque = ++ultimoToque.current
    const suelto = await releaseHold()
    if (toque !== ultimoToque.current) return false
    if (suelto) {
      pendingHoldReleaseActionRef.current = null
      return true
    }
    const accion = async () => {
      if (!(await releaseHold()) || pendingHoldReleaseActionRef.current !== accion) return // dos toques: sigue uno solo
      pendingHoldReleaseActionRef.current = null
      await continueAction()
    }
    pendingHoldReleaseActionRef.current = accion
    return false
  }

  function holdHasExpired(): boolean {
    const expiresAt = slotHoldExpiresAt.value
    return expiresAt !== null && expiresAt <= Date.now()
  }

  async function expireSelectedSlot(): Promise<void> {
    // An in-flight create owns its hold until the server answers. A successful
    // response clears the expiry; only an error may replay local expiration.
    // Sin saber si su cita quedó, el reloj no le quita la hora: con otro apartado, el reintento sería otra cita. El SERVIDOR reconoce su
    // número aunque haya vencido; si no quedó, contesta 409 y ahí sí vuelve a elegir.
    if (reservationSubmittingRef.current || pendingHoldReleaseActionRef.current || !selectedSlot.value || !holdHasExpired() || noSabeSiQuedo()) return
    if (expiryTransition.value) return expiryTransition.value
    const transition = (async () => {
      const continueAfterExpiry = () => {
        const draft = guestDraftReader.current?.()
        if (draft) setGuestDraft(draft)
        selectedSlot.value = null
        step.value = config.timeStep
        void fetchSlots()
        showToast(t('errors.slotExpired'), 'error')
      }
      if (!(await releaseHoldBefore(continueAfterExpiry))) return
      continueAfterExpiry()
    })()
    expiryTransition.value = transition
    try {
      await transition
    } finally {
      expiryTransition.value = null
    }
  }

  // When the customer returns from a successful Stripe checkout we open the
  // landing on the 'Comprar paquetes' tab so they immediately see the credits
  // they just bought (and can use them on the next booking).
  const [landingInitialTab] = useState<'book' | 'packs'>(() => {
    if (typeof window === 'undefined') return 'book'
    const url = new URL(window.location.href)
    // 'packs' surfaces when the customer just bought (avq_credits=success) OR when
    // the hosted-page top-nav "Comprar paquetes" link points to /<slug>#packs.
    if (url.searchParams.get('avq_credits') === 'success') return 'packs'
    if (window.location.hash === '#packs') return 'packs'
    return 'book'
  })

  // 🔴 `#cuenta` abre el portal directo, sin pasar por el flujo de reserva. Es lo que
  // hace util el QR pegado en el mostrador: quien lo escanea quiere su tarjeta, no una
  // cita.
  //
  // Va en su PROPIO efecto y NO en el de `_avq_show_account`: aquel arranca con
  // `if (!host) return`, y en la pagina hospedada (book.avoqado.io) no hay
  // `hostElement` — el deep link habria quedado muerto justo donde mas se usa, sin
  // dar ningun error. Se lee una sola vez al montar: cambiar el hash despues, al
  // navegar dentro del widget, no debe reabrir el portal encima de lo que el cliente
  // este haciendo. Se aceptan las dos formas por si el cartel se imprimio en el otro
  // idioma.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const hash = window.location.hash.toLowerCase()
    if (hash === '#cuenta' || hash === '#account') showPortal.value = true
  }, [])

  // Listen for the custom `_avq_show_account` event the host page top-nav fires
  // when the customer clicks "Mi Cuenta". The host calls widgetEl.showAccount()
  // → the widget element fires this event → we open the portal. Decoupled from
  // window.location so embedded widgets aren't affected.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const host = props.hostElement
    if (!host) return
    const onShowAccount = () => {
      if (reservationSubmittingRef.current || expiryTransition.value) return
      if (abrirSuPagina(props.venue, '#cuenta', props.locale)) return
      showPortal.value = true
    }
    // Founder 28-nov: «Paquetes» de la barra también desde «Mi cuenta»; la cuenta tapaba la lista y el botón parecía muerto.
    // En un solo paso (batch): la página ve «paquetes» una vez, no «reserva» y luego «paquetes».
    const onShowCreditPacks = () => batch(() => { showPortal.value = false; setShowCreditPacksModal(true) })
    // Deep-link from email "Ver mi reservación" CTA: host extracts the
    // cancelSecret from ?manage=<secret> and calls widget.showManageBooking().
    // We open ManageBooking with that secret so the customer lands on their
    // booking detail without having to look it up.
    const onShowManage = async (e: Event) => {
      if (reservationSubmittingRef.current || expiryTransition.value) return
      const detail = (e as CustomEvent<{ cancelSecret?: string }>).detail
      if (recovery.returned || recovery.saved) return
      if (detail?.cancelSecret) {
        const continueToManage = () => openManage(detail.cancelSecret!)
        if (slotHoldToken.value && !(await releaseHoldBefore(continueToManage))) return
        continueToManage()
      }
    }
    // D684a: la cabecera de book.avoqado.io avisa antes de seguir el enlace de una pestaña. Cada pestaña recarga la página, y sin
    // esto la página nueva volvía a abrir «Tu Reservación» con la reserva guardada: las pestañas parecían no hacer nada.
    const onLeaveManage = () => {
      if (step.value === MANAGE_STEP && manageOwnerRef.current) closeManage(venueInfo.value, false)
    }
    host.addEventListener('_avq_show_account', onShowAccount)
    host.addEventListener('_avq_show_credit_packs', onShowCreditPacks)
    host.addEventListener('_avq_show_manage', onShowManage as EventListener)
    host.addEventListener('_avq_leave_manage', onLeaveManage)
    host.dispatchEvent(new CustomEvent('_avq_listo')) // ya hay quien oiga: widget.ts entrega lo que se pidió antes
    return () => {
      host.removeEventListener('_avq_show_account', onShowAccount)
      host.removeEventListener('_avq_show_credit_packs', onShowCreditPacks)
      host.removeEventListener('_avq_show_manage', onShowManage as EventListener)
      host.removeEventListener('_avq_leave_manage', onLeaveManage)
    }
  }, [props.hostElement, props.venue])

  // Hosted-page deep link, read directly from the URL on mount. The host page
  // (book.avoqado.io) also fires showManageBooking() via the event above, but
  // that dispatch can race this component's effect attachment. Reading
  // ?manage=<cancelSecret> here makes the deep-link reliable regardless of host
  // timing — belt-and-suspenders with the event handler.
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (recovery.returned || recovery.saved) return
    if (manageOwnerRef.current) return // already opened by this instance
    try {
      const secret = new URLSearchParams(window.location.search).get('manage')
      if (secret) {
        openManage(secret)
      }
    } catch {
      /* malformed URL — ignore, fall through to normal catalog */
    }
    // run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Sync flowType signal with prop. Must run BEFORE the venue load effect so
  // resetBooking() picks up the right product filter.
  const flujoMontado = useRef(false)
  useEffect(() => {
    // Atrás del navegador, u otro formulario que se suma: su reserva va en camino y se queda a ver cómo quedó
    if (reservationSubmittingRef.current && yaEmpezo()) { flujoMontado.current = true; return }
    const nuevo = props.flowType ?? 'unified'
    const seSuma = !flujoMontado.current && yaEmpezo()
    if (seSuma && nuevo === 'unified') { flujoMontado.current = true; return }
    const cambio = flowType.value !== nuevo
    flowType.value = nuevo
    // r2 B9: la página propia cambió `flow-type` (su liga, o atrás/adelante del navegador) a un flujo que el widget no tenía:
    // empieza limpio, igual que al tocar «Clases | Citas». Al montar no: la carga del negocio hace su propio reset. Si el
    // interruptor ya cambió el flujo por dentro, esto llega con el mismo flujo y no vuelve a empezar.
    if ((flujoMontado.current || seSuma) && cambio && nuevo !== 'unified') {
      const apartado = slotHoldToken.value
      empezarFlujo()
      if (apartado) void releaseHold(apartado)
    }
    flujoMontado.current = true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.flowType])

  // Diseño 27-nov (portada): con clases, la entrada ES el horario (ya no se pregunta «¿Qué quieres reservar?»); con clases
  // y citas, «Clases | Citas», abierto en lo que el negocio tenga más. Sin clases, como siempre: a citas cuando no hay
  // paquetes que enseñar (con paquetes se queda la portada de dos pestañas). Espera a que se sepa si hay paquetes.
  // Diseño 18-nov: si resulta que no hay clases agendadas en 30 días y el negocio tiene citas, el horario vacío no se
  // queda como entrada; sólo cuando la eligió la portada o es la página propia (quien pega el widget con `flow-type` manda).
  const portadaEligio = useRef(false)
  useEffect(() => {
    const info = venueInfo.value
    if (!info || !venueDeEsteEstudio.current) return // la ficha a la vista puede ser todavía la del negocio de antes
    const { clases, citas } = contarTipos(info)
    if (showLanding) {
      if (clases > 0) {
        portadaEligio.current = true
        irAlFlujo(citas > clases ? 'appointments' : 'classes', true)
        return
      }
      if (!creditPacksLoaded.value) return
      if ((citas > 0 || info.tableBooking) && creditPacks.value.length === 0) irAlFlujo('appointments', true)
      return
    }
    if (hayClasesProximas.value === false && citas > 0 && flowType.value === 'classes'
      && (portadaEligio.current || props.showIdentity)
      && step.value < config.formStep && !classDetailActive && !seatPickerActive) {
      irAlFlujo('appointments', true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLanding, venueInfo.value, creditPacksLoaded.value, hayClasesProximas.value])

  // Una liga vieja a los paquetes (`/<negocio>#packs`): con clases ya no hay pestaña de paquetes en la portada, así que la
  // lista se abre encima del horario en cuanto se sabe qué paquetes hay. Sin clases sigue la pestaña de siempre.
  const paquetesDeLaLiga = useRef(typeof window !== 'undefined' && window.location.hash === '#packs')
  useEffect(() => {
    const info = venueInfo.value
    if (!paquetesDeLaLiga.current || !info || !venueDeEsteEstudio.current || !creditPacksLoaded.value) return
    paquetesDeLaLiga.current = false
    if (contarTipos(info).clases > 0 && creditPacks.value.length > 0) setShowCreditPacksModal(true)
  }, [venueInfo.value, creditPacksLoaded.value])

  function acabarLaReserva() {
    const apartado = slotHoldToken.peek() // con `.value`, al desmontarse se suscribiría un componente que ya no está
    if (apartado) void soltar(apartado)
    olvidarReserva()
  }
  useEffect(() => {
    if (!props.venue) return
    enLaPagina.push(props.venue)
    return () => {
      enLaPagina.splice(enLaPagina.indexOf(props.venue), 1)
      if (!laManda.current) apartadoEnCurso.current = null // si el apartado contesta después, se suelta
      if (enLaPagina.length > 0) return
      if (reservationSubmittingRef.current) laDejaron = true
      else acabarLaReserva()
    }
  }, [props.venue])
  function empiezaAMandar() {
    const ahora = quienEsta(props.venue)
    if (loEscribioEstaPagina(props.venue, ahora)) deQuienEs.current = ahora // quien entró en otra pestaña no es quien la está llenando
    reservationSubmittingRef.current = laManda.current = true
    laDejaron = false // la marca es de cada envío
  }
  function terminoDeMandar(seVaAPagar = false) {
    reservationSubmittingRef.current = laManda.current = seVaAPagar
    if (enLaPagina.includes(props.venue)) isLoading.value = false
    if (seVaAPagar) return // `irALaPaginaDePago` avisa si aquí se quedó
    if (!enLaPagina.includes(props.venue) || (laDejaron && (!bookingResult.value || deQuienEs.current !== quienEsta(props.venue)))) acabarLaReserva()
    laDejaron = false
    esperanSuTurno.splice(0).forEach(sigue => sigue())
  }

  // Load venue info on mount (and again with «Intentar de Nuevo», como `PortalApp`)
  // hz:7adb287b:D3: con la página abierta el negocio pudo cerrar: el cajón de book.avoqado.io repite este texto.
  useEffect(() => {
    const avisar = () => {
      const info = venueInfo.value
      if (!info) return
      props.hostElement.dispatchEvent(new CustomEvent('avoqado:hours-label', {
        bubbles: true, composed: true, detail: { hoursLabel: formatHoursLabel(info.operatingHours, info.timezone, props.locale) },
      }))
    }
    const reloj = setInterval(avisar, 30_000)
    document.addEventListener('visibilitychange', avisar)
    return () => { clearInterval(reloj); document.removeEventListener('visibilitychange', avisar) }
  }, [props.hostElement, props.locale])

  useEffect(() => {
    if (!props.venue) return
    catalogoViejo.value = false
    let vigente = true // al desmontar o repetir, lo que conteste la lectura de antes ya no cuenta
    if (!yaEmpezo()) isLoading.value = true // si ya empezó, a la clienta no se le tapa lo que está llenando
    apiError.value = null
    api.getVenueInfo(props.venue)
      .finally(() => (reservationSubmittingRef.current && (laDejaron || !yaEmpezo()) ? new Promise<void>(listo => esperanSuTurno.push(listo)) : undefined))
      .then(info => {
        if (!vigente) return
        alLeerElNegocio?.(info)
        if (yaEmpezo()) venueDeEsteEstudio.current = venueInfo.value
        else {
          estrenarCatalogo(info)
          // Skip the initial booking-state reset when a manage deep-link is active
          // (see the auto-skip effect above) so the ?manage=<secret> screen isn't
          // wiped back to the catalog while the venue info loads.
          if (step.value !== MANAGE_STEP) {
            olvidaToques() // al montarse pudo vencer el horario de la página anterior: su «Intentar de Nuevo» no es de ésta
            setHoldReleaseFailed(false)
            resetBooking(info, true)
          }
        }
        // Notify the hosted page (book.avoqado.io) so it can populate the
        // appointments drawer with venue contact info. Plain hosts that don't
        // listen ignore it harmlessly.
        const hasClasses = (info.products ?? []).some(p => p.type === 'CLASS')
        props.hostElement.dispatchEvent(new CustomEvent('avoqado:venue-loaded', {
          bubbles: true, composed: true,
          detail: {
            venue: {
              name: info.name,
              address: info.address ?? null,
              phone: info.phone ?? null,
              timezone: info.timezone,
              hoursLabel: formatHoursLabel(info.operatingHours, info.timezone, props.locale),
              // Brand fields — bridged out so the hosted page shell
              // (book.avoqado.io/<slug>) can paint its own topnav (Mi Cuenta
              // CTA, active tab underline) in the venue's brand color and
              // surface the wide/small logos. Internal widget chrome gets its
              // accent from the root (App.tsx).
              primaryColor: info.primaryColor ?? null,
              logo: info.logo ?? null,
              logoFull: info.logoFull ?? null,
              heroImageUrl: info.heroImageUrl ?? null,
              // Capability flags so the hosted page can hide nav links the
              // venue doesn't use (e.g. "Clases" when only appointments are
              // offered). Keeps the chrome from showing dead-end CTAs.
              hasClasses,
              // D684b: lo mismo con «Citas» cuando el negocio sólo da clases. Con el catálogo completo (no la ventana de 30 días de
              // las clases): sin productos (un restaurante que recibe reservas) o con servicios que no son clase, «Citas» se queda.
              hasAppointments: (info.products ?? []).some(p => p.type !== 'CLASS') || !hasClasses,
            },
          },
        }))
        // Diseño 18-nov: con productos de clase pero ninguna clase agendada en 30 días, «Clases» era un callejón sin salida. Una
        // consulta (el SERVIDOR ya la topa en 30 días); si falla, se queda como antes (se muestra).
        hayClasesProximas.value = null
        if (hasClasses) {
          const venueDeLaConsulta = props.venue
          const hoy = new Date().toLocaleDateString('en-CA', { timeZone: info.timezone })
          Promise.resolve()
            .then(() => api.getClassSessionsRange(venueDeLaConsulta, { dateFrom: hoy }))
            .then(res => {
              if (venueInfo.value?.slug !== venueDeLaConsulta) return
              const hay = (res?.slots?.length ?? 0) > 0
              hayClasesProximas.value = hay
              props.hostElement.dispatchEvent(new CustomEvent('avoqado:classes-availability', {
                bubbles: true, composed: true, detail: { hayClases: hay },
              }))
            })
            .catch(() => { /* sin dato: «Clases» se queda visible */ })
        }
        // Load credit packs in background — but ONLY if the venue can actually
        // collect money online. When it can't (no chargeable e-commerce
        // merchant, info.canCharge === false), the pack storefront would just
        // dead-end at checkout, so we hide it entirely: treat it as "no packs".
        // Free reservations are unaffected. Older backends omit canCharge
        // (undefined) → we keep the previous always-fetch behavior.
        if (info.canCharge === false || !info.publicBooking.enabled) { // hz:0e9fdf20:D1: sin reservas en línea no hay dónde enseñarlos
          creditPacks.value = []
          creditPacksLoaded.value = true
          props.hostElement.dispatchEvent(new CustomEvent('avoqado:credit-packs-loaded', {
            bubbles: true, composed: true,
            detail: { count: 0 },
          }))
        } else {
          // Once they land, notify the host page so the top-nav "Comprar
          // créditos" CTA can unhide itself when the venue actually has packs.
          api.getCreditPacks(props.venue).then(packs => {
            if (!vigente) return
            creditPacks.value = packs
            creditPacksLoaded.value = true
            props.hostElement.dispatchEvent(new CustomEvent('avoqado:credit-packs-loaded', {
              bubbles: true, composed: true,
              detail: { count: packs.length },
            }))
          }).catch(() => {
            // Treat fetch errors as "no packs" so the auto-skip below can still
            // proceed instead of getting stuck waiting on a flag that never flips.
            creditPacksLoaded.value = true
          })
        }
      })
      .catch((err) => {
        if (!vigente) return
        // Apagado se VE y se EXPLICA: cuando el server dice POR QUÉ (reservas en línea
        // deshabilitadas, el plan del negocio no las incluye…), ese mensaje se muestra tal
        // cual; el genérico "Algo salió mal" dejaba al cliente sin saber qué pasó ni a quién
        // pedírselo. 404 conserva su copy propio ("negocio no encontrado").
        const serverMessage = typeof err?.data?.message === 'string' ? err.data.message : null
        apiError.value = err.status === 404 ? t('errors.venueNotFound') : (serverMessage ?? t('errors.generic'))
      })
      .finally(() => { if (vigente) isLoading.value = false })
    return () => { vigente = false }
  }, [props.venue, intento])

  // Notify the hosted page (book.avoqado.io) whenever auth state changes so it
  // can swap the drawer "Iniciar sesión" CTA for a logged-in profile label.
  // Fires on mount with the hydrated session (or null), and again on login/logout.
  useEffect(() => {
    const c = customerInfo.value
    props.hostElement.dispatchEvent(new CustomEvent('avoqado:auth-changed', {
      bubbles: true, composed: true,
      detail: {
        customer: c ? {
          id: c.id, firstName: c.firstName, lastName: c.lastName, email: c.email, phone: c.phone,
        } : null,
      },
    }))
  }, [customerInfo.value?.id ?? null])

  // Load full portal data in background if customer is logged in
  useEffect(() => {
    const enviado = customerToken.value
    if (enviado && !portalData.value) {
      // W4: por la misma «Mi cuenta» de reservas (la última lectura gana, deja su estado y, con un 401, suelta la sesión).
      void leerCuenta(props.venue, 'reservas', enviado).then(data => {
        // W1: si la sesión cambió mientras (otra ficha, o renovada), esta respuesta ya no es de la vigente: el efecto vuelve a pedir.
        if (!data || customerToken.value !== enviado) return
        // Backfill customerInfo if not yet stored (e.g. login from older version)
        if (!customerInfo.value && data.customer) {
          const { id, firstName, lastName, email, phone } = data.customer
          setCustomerSession(props.venue, customerToken.value!, { id, firstName, lastName, email, phone })
        }
      })
    }
  }, [props.venue, customerToken.value])

  // Detect return from Stripe checkout via the avq_credits URL param. The webhook may
  // race with the redirect, so poll a few times before giving up.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const flag = url.searchParams.get('avq_credits')
    if (!flag) return

    const pagado = volvioDePagarPaquete(props.venue, 'reservas')
    if (pagado) {
      // The contact stash was only needed to re-query the balance by contact;
      // the balance is now session-bound, so just clear it.
      try { sessionStorage.removeItem('avq:pendingCheckout') } catch { /* */ }
      // Codex r6 #1: el aviso es siempre el neutro. «Ya están en tu cuenta» se decidía contando compras, y a quien ya tenía otras le
      // salía antes de que llegara la nueva. El saldo se refresca solo, sin anunciarse.
      // hz:8c06746c:D2: fijo arriba, no flotante: a los 4 s ya nada decía que la compra quedó.
      paquetePagadoEn.value = pagado
      return
    }
    if (flag === 'success') return // el sitio todavía no le pone su negocio: se lee cuando se lo ponga

    // Strip the param from the URL so the effect doesn't re-fire on hot reloads / nav.
    url.searchParams.delete('avq_credits')
    window.history.replaceState(window.history.state, '', url.toString())
    if (flag !== 'cancel') return
    olvidarCompra()
    showToast(t('creditPacks.checkoutCancelled'), 'error')
    try { sessionStorage.removeItem('avq:pendingCheckout') } catch { /* */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.venue])

  // hz:8c06746c:D2: el saldo nuevo lo pregunta uno por página, la haya leído quien la haya leído; aquí se relee lo de este horario.
  useEffect(() => {
    const vuelta = cambiosDeNegocio.current
    pedirSaldoNuevo(props.venue, () => montado.current && cambiosDeNegocio.current === vuelta)
  }, [paquetePagadoDe(props.venue), props.venue])
  useEffect(() => { if (saldoNuevo.value) refrescarMisClases.current(true) }, [saldoNuevo.value])

  // ----- Service-detail URL routing (Square-style deep link) ----------------
  // Hosted page can deep-link directly to a service's detail screen via
  //   /<slug>/appointments/services/<productId>
  // Two effects keep state and the address bar in sync:
  //   1) URL → state: on venueInfo load + on browser back/forward (popstate),
  //      parse the path; if it points at a real product, open the detail view.
  //   2) State → URL: when the customer enters/exits the detail view through
  //      the in-app UI, push a new history entry so the back button works.
  // We only manage the URL when the host's path actually starts with
  //   /<slug>/appointments  — third-party embeds keep their host's URL intact.
  function appointmentsBasePath(): string | null {
    if (typeof window === 'undefined') return null
    const path = window.location.pathname.replace(/\/+$/, '')
    const match = path.match(/^(\/[^/]+\/appointments)(?:\/.*)?$/)
    return match ? match[1] : null
  }

  useEffect(() => {
    if (props.flowType !== 'appointments') return
    if (typeof window === 'undefined') return

    function reconcileFromUrl() {
      const info = venueInfo.value
      if (!info) return
      const base = appointmentsBasePath()
      if (!base) return
      const trail = window.location.pathname.slice(base.length).replace(/\/+$/, '')
      const detailMatch = trail.match(/^\/services\/(.+)$/)

      if (!detailMatch) {
        setDetailViewProduct(null)
        return
      }

      const productId = decodeURIComponent(detailMatch[1])
      const product = info.products.find(p => p.id === productId && p.type !== 'CLASS')
      if (!product || !hasServiceStep.value) {
        // Stale or invalid product id — drop the deep link and show the list. Si es el único servicio no hay ficha: ya está en su día.
        window.history.replaceState({}, '', base + window.location.search + window.location.hash)
        setDetailViewProduct(null)
        return
      }
      const isAdded = selectedProducts.value.some(p => p.id === productId)
      setDetailViewProduct({ product, mode: isAdded ? 'edit' : 'add' })
    }

    reconcileFromUrl()
    window.addEventListener('popstate', reconcileFromUrl)
    return () => window.removeEventListener('popstate', reconcileFromUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venueInfo.value, props.flowType])

  // Skip the FIRST run of the state→URL effect: on mount detailViewProduct
  // is null, but the URL may already point at a detail (deep link or refresh).
  // If we push on mount we wipe the deep link before the reconcile effect can
  // hydrate state from venueInfo. After mount we trust state to drive URL.
  const didSyncUrl = useRef(false)
  useEffect(() => {
    if (props.flowType !== 'appointments') return
    if (typeof window === 'undefined') return
    if (!didSyncUrl.current) {
      didSyncUrl.current = true
      return
    }
    const base = appointmentsBasePath()
    if (!base) return

    const target = detailViewProduct
      ? `${base}/services/${encodeURIComponent(detailViewProduct.product.id)}`
      : base

    if (window.location.pathname.replace(/\/+$/, '') !== target) {
      window.history.pushState({}, '', target + window.location.search + window.location.hash)
    }
  }, [detailViewProduct, props.flowType])

  // Eager-load customer credits when the Square /appointments wizard reaches
  // the payment step with a logged-in customer. Surfaces the credit balance
  // to the customer BEFORE they submit so the "donde está para pagar con
  // créditos" question doesn't have to be answered post-submit. The existing
  // handleFormSubmit flow still consumes customerCredits.value to drive the
  // credit/payment selectors after the customer clicks Reserva cita.
  // La señal del flujo y no `props.flowType`: incrustado, «Clases | Citas» cambia el flujo sin tocar el atributo (codex r1 #9).
  useEffect(() => {
    if (flowType.value !== 'appointments') return
    if (step.value !== config.formStep) return
    const token = customerToken.value
    const product = selectedProduct.value
    if (!token || !product) return // Fase 0.B: balance is session-bound
    const seats = Math.max(selectedSpotIds.value.length, 1)
    // Multi-service: pass every selected productId so the server returns
    // balances for any of them. PaymentChoiceInline then verifies coverage
    // for ALL services before enabling "Pay with credits".
    const productIds = selectedProducts.value.length > 0
      ? selectedProducts.value.map(p => p.id)
      : [product.id]
    // hz:58b8415a:D2: con el horario, el SERVIDOR dice por saldo si sirve; se vuelve a pedir al cambiar horario o lugares.
    const startsAt = productIds.length > 1 ? undefined : selectedSlot.value?.startsAt // varios servicios: como antes (Codex r3 #1)
    api.getCustomerCredits(props.venue, { seats, productIds, startsAt }, token)
      .then(credits => { customerCredits.value = credits })
      .catch(() => { /* silent — picker just won't render */ })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.value, customerToken.value, selectedProduct.value?.id, selectedProducts.value.length, flowType.value, props.venue, selectedSlot.value?.startsAt, selectedSpotIds.value.length])

  // Slot hold: when the Square /appointments wizard reaches the payment step
  // with a slot picked, ask the server to hold that window for 10 min and
  // hydrate slotHoldExpiresAt + slotHoldToken so the PaymentStepHeader
  // countdown reflects the real backend TTL. If the endpoint isn't deployed
  // yet (404) the existing visual-only fallback inside the header keeps the
  // UX intact — backend optionality on purpose.
  useEffect(() => {
    if (flowType.value !== 'appointments') return // la señal, como la precarga de arriba
    if (step.value !== config.formStep) {
      // Salió del formulario con el apartado en camino: se suelta ya por su número, sin esperar una respuesta que puede no llegar.
      const enCamino = apartadoEnCurso.current
      apartadoEnCurso.current = null
      if (enCamino) void soltar(enCamino.id)
      return
    }
    // Fase 1 — no pidas un apartado que el server ya sabe que va a rechazar. El gate de
    // aprobación vive también en la ruta del hold, así que esto salía 403 sin remedio: un
    // request perdido por cada render y una línea de error en el log por alguien que no
    // hizo nada malo. Con el corte, el bloqueado ni siquiera lo intenta.
    if (approvalBlocked) return
    const slot = selectedSlot.value
    if (!slot) return
    // Only create one hold per slot — react re-renders shouldn't fire dupes.
    if (slotHoldToken.value || isLoading.value) return // cargando: lo elegido es del negocio anterior
    const products = selectedProducts.value.length > 0
      ? selectedProducts.value
      : (selectedProduct.value ? [selectedProduct.value] : [])
    // Sólo las citas se apartan: con una mesa o un evento el SERVIDOR siempre contesta 400, y salía un aviso rojo.
    if (products.length === 0 || products.some(p => p.type === 'EVENT')) return
    const usesBaseWindow = venueInfo.value?.appointmentWindowSemantics === 'base'
    let heldEndsAt = slot.endsAt
    if (usesBaseWindow) {
      try {
        heldEndsAt = baseWindowForSlot(slot, products, selectedModifiers.value).endsAt
      } catch {
        showToast(t('errors.appointmentWindowChanged'), 'error')
        return
      }
    }
    // Race protection: capture the step we were on at request time. If the
    // user clicks back BEFORE the createHold response arrives, the cancelHold
    // effect (below) sees `slotHoldToken.value === null` and no-ops — and the
    // late response would set the token AFTER step changed, leaving an
    // orphan hold on the server. We check step.value when the response
    // resolves and cancel inline if we've already moved on.
    const requestedAtStep = step.value
    const pedido = {
      startsAt: slot.startsAt,
      endsAt: heldEndsAt,
      productIds: products.map(p => p.id),
      classSessionId: slot.classSessionId ?? undefined,
      partySize: Math.max(selectedSpotIds.value.length, 1),
      ...(selectedStaffId.value ? { staffId: selectedStaffId.value } : {}),
      ...(selectedModifiers.value.length > 0 ? { modifierSelections: selectedModifiers.value } : {}),
      ...(usesBaseWindow ? { windowSemantics: 'base' as const } : {}),
    }
    const clave = JSON.stringify([props.venue, pedido])
    const anterior = apartadoEnCurso.current
    if (anterior?.clave === clave) return
    if (anterior) porSoltar.current.set(anterior.id, { suelto: false })
    const habiaOtro = porSoltar.current.size > 0
    const sueltos = soltarPendientes()
    const este = { id: api.nuevoNumeroDeApartado(), clave, fin: Promise.resolve() as Promise<unknown> }
    apartadoEnCurso.current = este
    const turno = turnoDeCatalogo.current, sigueAqui = recuerdaPantalla()
    const contesto = () => { sinContestar.current.delete(este.id); porSoltar.current.delete(este.id) } // abajo se vuelve a apuntar si toca
    const respuesta = api.createHold(props.venue, { ...pedido, holdId: este.id }, customerToken.value ?? undefined)
      .then(async res => {
        contesto()
        if (!sigueAqui() && !laManda.current) return soltar(res.holdId) // si ya va en su reserva, no se le quita
        // D7: la reserva ya va con este número: queda confirmado. Soltarlo aquí se lo quitaría a media reserva.
        if (apartadoEnCurso.current !== este && slotHoldToken.value === res.holdId) {
          apartadoSinConfirmar.current = null
          slotHoldExpiresAt.value = new Date(res.expiresAt).getTime()
          return
        }
        // Ya no es el suyo (cambió de hora, o la reserva salió sin esperarlo más): se suelta y nunca viaja con otra hora.
        if (apartadoEnCurso.current !== este || step.value !== requestedAtStep) return soltar(res.holdId)
        slotHoldToken.value = res.holdId
        slotHoldExpiresAt.value = new Date(res.expiresAt).getTime()
      })
      .catch((err: any) => {
        contesto()
        const pudoQuedar = !err?.status || err.status >= 500
        // También si ya tocó «Atrás»: las horas a la vista son de la duración de antes. Si su reserva ya está saliendo, decide ella.
        if (cambioLaCita(err)) {
          if (turno !== turnoDeCatalogo.current) return
          catalogoYaNoVale()
          return enSuCita() && !enviandoEsta() && !noSabeSiQuedo() ? renovarCatalogo() : undefined
        }
        // El primer intento de soltarlo pudo llegar antes que el apartado. El que ya va en su reserva no se toca.
        if (apartadoEnCurso.current !== este) return pudoQuedar && slotHoldToken.value !== este.id ? soltar(este.id) : undefined
        if (err?.status === 409) {
          if (habiaOtro) return // puede chocar con su propio apartado viejo, que se está soltando: decide la reserva
          const escrito = guestDraftReader.current?.()
          if (escrito) setGuestDraft(escrito) // con red lenta ya escribió sus datos: los encuentra al elegir otra hora (hz:7adb287b:D1)
          selectedSlot.value = null
          step.value = config.timeStep
          void fetchSlots()
          if (enLaPagina.includes(props.venue)) showToast(t('errors.slotTaken'), 'error')
          return
        }
        // W1: la sesión de la pestaña dejó de valer: queda «sin sesión» con calma (el apartado es opcional; la reserva lo intenta igual).
        if (err?.status === 401) return
        if (err?.status && err.status !== 404) {
          showToast(err?.data?.message ?? t('errors.generic'), 'error')
        }
        // D7: sin respuesta (o el SERVIDOR tronó) pudo quedar: se reserva o se suelta con su número.
        if (pudoQuedar) {
          if (step.value === requestedAtStep) slotHoldToken.value = apartadoSinConfirmar.current = este.id
          else return soltar(este.id)
        }
        // Old backend (404) or a transient network failure: keep the legacy
        // visual countdown and let authoritative create enforce availability.
      })
    sinContestar.current.set(este.id, respuesta)
    // Sin apartado propio, espera también a que se suelte el viejo: podría chocar con él.
    este.fin = respuesta.then(() => (slotHoldToken.value && slotHoldToken.value !== apartadoSinConfirmar.current ? undefined : sueltos)).finally(() => {
      if (apartadoEnCurso.current === este) apartadoEnCurso.current = null
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.value, selectedSlot.value?.startsAt, flowType.value, props.venue])

  // Release the slot hold when the page unloads (tab close, browser back,
  // navigation away from book.avoqado.io). The React/Preact effect cleanup
  // doesn't reliably fire on hard unload, so use a keepalive request against
  // the same configured API origin as every other booking call. Without this,
  // an abandoned hold sits for the full 10-min TTL.
  useEffect(() => {
    if (flowType.value !== 'appointments') return // la señal, como el apartado
    const handler = () => {
      const suyos = new Set([slotHoldToken.value ?? apartadoEnCurso.current?.id, ...porSoltar.current.keys()])
      // sendBeacon doesn't natively support DELETE — but our server's route
      // file accepts the cancel via DELETE only. Fall back to fetch with
      // keepalive:true which has the same fire-and-forget semantics during
      // unload across all evergreen browsers.
      for (const token of suyos) {
        if (!token) continue
        try {
          fetch(api.holdReleaseUrl(props.venue, token), { method: 'DELETE', keepalive: true }).catch(() => {})
        } catch {
          /* unload-time errors are silenced */
        }
      }
    }
    window.addEventListener('pagehide', handler)
    window.addEventListener('beforeunload', handler)
    return () => {
      window.removeEventListener('pagehide', handler)
      window.removeEventListener('beforeunload', handler)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowType.value, props.venue])

  // Visibility-based freshness refresh. Square's pattern: when the customer
  // returns to a tab that has been hidden long enough that the catalog could
  // plausibly have shifted under them (price change, product deleted, hours
  // updated, credits redeemed elsewhere), re-fetch venueInfo + customerCredits
  // and warn the customer if anything material changed. Threshold = 5 min,
  // same as Square's stale-tab heuristic.
  const lastHiddenAtRef = useRef<number | null>(null)
  const releerNegocio = useRef<(porElPrecio?: boolean) => unknown>(() => {})
  useEffect(() => {
    if (typeof document === 'undefined') return

    // Un aviso rojo a la vista (por qué no quedó su reserva) no se tapa con «el catálogo se actualizó».
    const avisa: typeof showToast = (text, type) => { if (toastMessage.value?.type !== 'error') showToast(text, type) }
    // `porElPrecio` (hz:0e9fdf20:D4): el SERVIDOR acaba de rechazar su clase porque cambió lo que paga. Se estrena aunque se esté mandando
    // (no se apartó nada) y sin «El catálogo se actualizó»: el aviso lo pone quien lo pidió.
    async function refreshStaleVenue(porElPrecio = false) {
      const turno = turnoDeCatalogo.current
      try {
        const fresh = await api.getVenueInfo(props.venue)
        const prev = venueInfo.value
        if (!prev || turno !== turnoDeCatalogo.current) return // hz:341cde6e:D1: este catálogo se pidió antes de que la duración cambiara
        // Compare only the fields that matter for the customer's in-flight
        // booking — id, name, price, duration. Image / description churn is
        // fine to swallow silently.
        const sig = (p: typeof prev.products[number]) => `${p.id}|${p.name}|${p.price}|${p.duration}`
        const prevSig = prev.products.map(sig).join('\n')
        const freshSig = fresh.products.map(sig).join('\n')
        const productsChanged = prevSig !== freshSig
        const hoursChanged = !mismoHorario(prev.operatingHours, fresh.operatingHours)
        const staffCapabilityChanged =
          prev.appointmentWindowSemantics !== fresh.appointmentWindowSemantics ||
          JSON.stringify(prev.staffSelection) !== JSON.stringify(fresh.staffSelection)
        // hz:dfe25992:D21: empezó o dejó de recibir mesas en línea. Lo que sólo se lee (la mesa mayor y a quién llamar) se estrena ahí mismo, sin
        // moverla de donde va: también en «Gracias por tu reserva» y «Gestionar», que lo usan para «Cambiar horario».
        const mesasChanged = !prev.tableBooking !== !fresh.tableBooking
        const loQueLee = ({ name, phone, chat, tableBooking }: PublicVenueInfo) => ({ name, phone, chat, tableBooking })
        if ((!mesasChanged || step.value === MANAGE_STEP) && JSON.stringify(loQueLee(prev)) !== JSON.stringify(loQueLee(fresh))) {
          venueInfo.value = { ...prev, ...loQueLee(fresh) }
        }
        if (!porElPrecio && !productsChanged && !hoursChanged && !staffCapabilityChanged && !mesasChanged) {
          catalogoEnEspera.current = null
          return
        }
        // hz:be63b0ba:D2: ya reservó, se está mandando o revisando, o está en «Gestionar»: no se le mueve la pantalla.
        const reservaHecha = () => !porElPrecio
          && (!!bookingResult.value || step.value === MANAGE_STEP || reservationSubmittingRef.current || !!revisionRef.current || noSabeSiQuedo())
        if (!reservaHecha() && slotHoldToken.value && !(await releaseHoldBefore(refreshStaleVenue))) return
        if (turno !== turnoDeCatalogo.current) return // el aviso llegó mientras se soltaba
        if (reservaHecha()) {
          catalogoEnEspera.current = fresh
          return
        }

        const antes = getStepConfig(hasServiceStep.value, hasStaffStep.value)
        const yaEnElDia = step.value >= antes.dateStep
        estrenarCatalogo(fresh)

        if (flowType.value !== 'appointments') {
          // Con otro número de tipos de clase los pasos se recorren: se queda en el mismo.
          if (yaEnElDia) step.value += getStepConfig(hasServiceStep.value, hasStaffStep.value).dateStep - antes.dateStep
          const freshById = new Map(fresh.products.map(product => [product.id, product]))
          const refreshedProducts = selectedProducts.value.flatMap(product => {
            const replacement = freshById.get(product.id)
            return replacement ? [replacement] : []
          })
          const elegida = flowType.value === 'classes' ? selectedProduct.value : null, nueva = elegida && freshById.get(elegida.id)
          selectedProducts.value = refreshedProducts
          selectedProduct.value = selectedProduct.value ? (freshById.get(selectedProduct.value.id) ?? null) : null
          if (elegida && (!nueva || (elegida.layoutConfig && !nueva.layoutConfig))) {
            // El estudio quitó justo la suya, o su mapa: al horario, no a un mapa o un formulario vacíos.
            selectedSlot.value = null
            selectedSpotIds.value = []
            otroLugarEnLaClase.value = null
            setClassDetailActive(false)
            setSeatPickerActive(false)
            setShowCreditSelector(false)
            setShowPaymentSelector(false)
            setShowNoCreditsBuyPrompt(false)
            setPendingFormData(null)
            step.value = getStepConfig(hasServiceStep.value, hasStaffStep.value).dateStep
            if (!nueva) {
              avisa(t('reservaClases.conflicto.noDisponible'), 'error')
              return
            }
          }
          if (!porElPrecio || !selectedSlot.value) avisa(
            props.locale === 'en' ? 'The catalog was updated.' : 'El catálogo se actualizó.',
            'success',
          )
          return
        }

        const previousSelection = selectedProducts.value.length > 0
          ? selectedProducts.value
          : (selectedProduct.value ? [selectedProduct.value] : [])
        const reconciled = reconcileAppointmentSelection(previousSelection, selectedModifiers.value, fresh)
        const stillValid = reconciled.products
        selectedProducts.value = stillValid
        selectedProduct.value = stillValid[0] ?? null
        selectedModifiers.value = reconciled.modifiers
        selectedSlot.value = null
        selectedSpotIds.value = []
        setSlots([])

        const refreshedEligibleStaff = intersectEligibleStaff(
          fresh.staffSelection?.staffByProductId ?? {},
          stillValid.map(product => product.id),
        )
        const refreshedHasService = pasaPorServicios(fresh.products.filter(product => product.type !== 'CLASS'))
        const refreshedConfig = getStepConfig(refreshedHasService, hasStaffStep.value)
        if (selectedStaffId.value && !refreshedEligibleStaff.some(staff => staff.id === selectedStaffId.value)) {
          selectedStaffId.value = null
          selectedDate.value = null
          // Sin servicio nadie es elegible: primero el servicio, nunca el calendario sin él.
          step.value = (stillValid.length === 0 && refreshedConfig.serviceStep) || refreshedConfig.staffStep || refreshedConfig.dateStep
          avisa(t('staffSelection.changed'), 'error')
        } else {
          if (stillValid.length === 0) {
            selectedDate.value = null
            step.value = refreshedConfig.serviceStep || refreshedConfig.staffStep || refreshedConfig.dateStep
          } else if (fresh.staffSelection?.enabled === true && refreshedEligibleStaff.length === 0) {
            selectedDate.value = null
            step.value = refreshedConfig.staffStep
          } else if (selectedDate.value) {
            step.value = refreshedConfig.timeStep
            await fetchSlots()
          } else {
            // Al día sólo si ya pasó por «Elige a tu profesionista»; si no, se le pregunta como al entrar.
            step.value = (yaEnElDia && antes.staffStep ? 0 : refreshedConfig.staffStep) || refreshedConfig.dateStep
          }
          avisa(t('staffSelection.catalogChanged'), reconciled.changed ? 'error' : 'success')
        }

        // Refresh the customer's credit balance too — they may have redeemed
        // credits in another tab while this one was hidden.
        const token = customerToken.value
        const product = selectedProduct.value
        if (token && product) { // Fase 0.B: balance is session-bound
          const seats = Math.max(selectedSpotIds.value.length, 1)
          const productIds = selectedProducts.value.length > 0
            ? selectedProducts.value.map(p => p.id)
            : [product.id]
          api.getCustomerCredits(props.venue, { seats, productIds } /* el horario se acaba de borrar arriba */, token)
            .then(c => { customerCredits.value = c })
            .catch(() => { /* silent — picker just won't update */ })
        }
      } catch {
        /* network blip — leave the customer with what they had */
      }
    }

    releerNegocio.current = refreshStaleVenue
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now()
        return
      }
      if (document.visibilityState !== 'visible') return
      const hiddenAt = lastHiddenAtRef.current
      lastHiddenAtRef.current = null
      if (!hiddenAt) return
      const hiddenFor = Date.now() - hiddenAt
      if (hiddenFor < 5 * 60 * 1000) return // <5 min — don't bother
      refrescarMisClases.current() // Task 10: su saldo y sus reservas (pudo comprar o reservar en otra pestaña)
      refreshStaleVenue()
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.venue, props.locale])

  // hz:be63b0ba:D2: la reserva no quedó y ella ya salió del formulario: se estrena el catálogo que esperaba. En el formulario no: si la
  // respuesta se perdió, soltar su horario haría que el reintento fuera otra cita y no la misma.
  useEffect(() => {
    if (catalogoEnEspera.current && !isLoading.value && step.value < config.formStep) void releerNegocio.current()
  }, [isLoading.value, step.value])

  const pasosDeHoy = () => getStepConfig(hasServiceStep.value, hasStaffStep.value)
  /** ¿Está armando una cita? En «Clases», en «Gestionar» o ya reservada, el catálogo viejo se cambia cuando vuelva a buscar horas. */
  const enSuCita = () => flowType.value !== 'classes' && !bookingResult.value && step.value !== MANAGE_STEP
  function catalogoYaNoVale() {
    turnoDeCatalogo.current++
    catalogoViejo.value = true
    catalogoEnEspera.current = null
    if (enSuCita() && !noSabeSiQuedo() && step.value >= pasosDeHoy().dateStep) showToast(t('errors.appointmentWindowChanged'), 'error')
  }

  /** Trae el catálogo y, con él, las horas. La hora elegida se quita desde ya: era de la duración de antes. Si no llega, el calendario lo
   * dice y «Intentar de Nuevo» (o elegir otro día) lo vuelve a pedir; nunca se repite solo. */
  async function renovarCatalogo(draft = guestDraftReader.current?.()): Promise<void> {
    const turno = turnoDeCatalogo.current
    if (catalogoEnCamino.current === turno) return
    catalogoEnCamino.current = turno
    if (draft) setGuestDraft(draft)
    const apartado = slotHoldToken.value
    slotHoldToken.value = null
    slotHoldExpiresAt.value = null
    setHoldReleaseFailed(false)
    olvidaToques()
    if (apartado) void soltar(apartado) // callado: si no se puede, se reintenta antes del siguiente
    horariosPedidos.current = ++turnoDeHorarios.current // lo que se pidió con la duración de antes ya no cuenta
    horariosEnCamino.current = null
    setHorasFallaron(null)
    setSlotsLoading(true)
    setSlots([])
    selectedSlot.value = null
    selectedSpotIds.value = []
    setShowCreditSelector(false)
    setShowNoCreditsBuyPrompt(false)
    setShowPaymentSelector(false)
    setPendingFormData(null)
    if (step.value === pasosDeHoy().formStep) step.value = pasosDeHoy().timeStep
    try {
      const fresh = await api.getVenueInfo(props.venue)
      if (turno !== turnoDeCatalogo.current || !enSuCita()) return
      const antes = pasosDeHoy()
      const enElCalendario = step.value >= antes.dateStep, enPersonal = step.value === antes.staffStep
      // Con la duración de hoy: de ésa ya se avisó, y el aviso general («algo cambió») sólo sale si cambió algo más.
      const elegidos = (selectedProducts.value.length > 0 ? selectedProducts.value : selectedProduct.value ? [selectedProduct.value] : [])
        .map(p => ({ ...p, duration: (fresh.products.find(f => f.id === p.id) ?? p).duration }))
      const reconciled = reconcileAppointmentSelection(elegidos, selectedModifiers.value, fresh)
      estrenarCatalogo(fresh)
      selectedProducts.value = reconciled.products
      selectedProduct.value = reconciled.products[0] ?? null
      selectedModifiers.value = reconciled.modifiers

      const conPersonal = fresh.staffSelection?.enabled === true
      const personal = intersectEligibleStaff(fresh.staffSelection?.staffByProductId ?? {}, reconciled.products.map(product => product.id))
      if (selectedStaffId.value && !personal.some(staff => staff.id === selectedStaffId.value)) {
        selectedStaffId.value = null
        showToast(t('staffSelection.changed'), 'error')
      } else if (reconciled.changed) showToast(t('staffSelection.catalogChanged'), 'error')

      // Los pasos del catálogo nuevo pueden ser otros. Si estaba en los servicios o con quién, ahí se queda.
      const pasos = getStepConfig(pasaPorServicios(fresh.products.filter(product => product.type !== 'CLASS')), conPersonal)
      if (reconciled.products.length === 0) {
        selectedDate.value = null
        step.value = pasos.serviceStep || pasos.staffStep || pasos.dateStep
      } else if (enElCalendario && conPersonal && personal.length === 0) {
        selectedDate.value = null
        step.value = pasos.staffStep
      } else if (enElCalendario) step.value = selectedDate.value ? pasos.timeStep : pasos.dateStep
      else step.value = (enPersonal ? pasos.staffStep : pasos.serviceStep) || pasos.staffStep || pasos.dateStep
      if (selectedDate.value) await fetchSlots()
    } catch (err: any) {
      if (turno === turnoDeCatalogo.current) setHorasFallaron(porQueFallaron(err, t))
    } finally {
      if (catalogoEnCamino.current === turno) catalogoEnCamino.current = null
      if (horariosEnCamino.current === null && catalogoEnCamino.current === null) setSlotsLoading(false)
    }
  }

  // Fetch available slots for a date. `callado`: refresca sin «Cargando…», no releva a la consulta en curso (alargaría la espera) y, si
  // falla, no toca nada: ni las horas ni el aviso que ya estaban.
  async function fetchSlots(callado = false) {
    const date = selectedDate.value
    const info = venueInfo.value
    if (!date || !info) return
    if (noCaben) {
      horariosPedidos.current = ++turnoDeHorarios.current // la que venga en camino es de otro grupo
      horariosEnCamino.current = null
      setSlots([])
      setSlotsLoading(false)
      return
    }
    // Map UI flow type → server type filter. 'unified' sends no filter, so
    // server returns the full result as before. The mapping is intentionally
    // explicit so future flow types (e.g. 'eventos') can extend it cleanly.
    const flow = flowType.value
    if (flow !== 'classes' && catalogoViejo.value) return callado ? undefined : renovarCatalogo() // con el viejo no se sabe qué buscar
    const typeFilter: 'class' | 'appointment' | undefined =
      flow === 'classes' ? 'class' : flow === 'appointments' ? 'appointment' : undefined
    // Multi-service: ask the backend for slots wide enough to fit EVERY
    // selected service back-to-back. Without this, a 45 + 30 min booking
    // shows 45-min slots and the customer hits a 409 at submit when their
    // 75-min appointment collides with an existing reservation.
    const productIds = selectedProducts.value.length > 0
      ? selectedProducts.value.map(product => product.id)
      : (selectedProduct.value ? [selectedProduct.value.id] : [])
    const usesBaseWindow = flow === 'appointments' && info.appointmentWindowSemantics === 'base'
    const combinedDuration = totalDuration.value > 0 ? totalDuration.value : (selectedProduct.value?.duration ?? undefined)
    const consulta = {
      date,
      productId: selectedProduct.value?.id,
      // hz:bea1acdf:D1: con varios, todos: la preparación de la cita es la más larga de sus servicios, y el SERVIDOR la revisa al apartar.
      ...(productIds.length > (usesBaseWindow ? 0 : 1) ? { productIds } : {}),
      ...(selectedStaffId.value ? { staffId: selectedStaffId.value } : {}),
      duration: combinedDuration,
      ...(usesBaseWindow ? { windowSemantics: 'base' as const } : {}),
      type: typeFilter,
      ...(mesa ? { partySize: personas } : {}),
    }
    const pide = JSON.stringify([props.venue, consulta])
    if (!callado && horariosEnCamino.current === pide) return // ya viene justo esto: relevarla estrenaría otros 20 s de «Cargando…»
    const turno = ++turnoDeHorarios.current, sueltosAntes = soltados.current
    const yaNoToca = () => turno < horariosPedidos.current || turno < horariosALaVista.current // una lista pedida antes no pisa a la de después
    if (!callado) {
      horariosPedidos.current = turno
      horariosEnCamino.current = pide
      setSlotsLoading(true)
      setHorasFallaron(null)
    }
    try {
      const { slots: lista } = await api.getAvailability(props.venue, consulta)
      if (yaNoToca()) return
      // hz:341cde6e:D1: ninguna libre, pero una puede ser la suya, sin soltar o soltada después de preguntar: se suelta y se pregunta otra vez antes de decir «no hay».
      if (flow === 'appointments' && (faltaSoltar() || soltados.current !== sueltosAntes) && !lista.some(s => s.available)) {
        if (callado) return // no prueba nada: se queda lo que se ve. Cada una que se suelta pregunta otra vez (aquí no se suelta: daría vueltas)
        await Promise.race([soltarPendientes(), new Promise(listo => setTimeout(listo, ESPERA_DEL_APARTADO_MS))])
        if (yaNoToca()) return
        if (faltaSoltar()) throw new Error('sigue apartada')
        horariosEnCamino.current = null
        return fetchSlots()
      }
      horariosALaVista.current = turno
      setSlots(lista)
      setHorasFallaron(null)
    } catch (err: any) {
      if (yaNoToca()) return
      setHorasFallaron(antes => (callado && antes) || porQueFallaron(err, t)) // con horas a la vista no se nota; sin ninguna, «no hay» ya no se puede asegurar
      if (callado) return
      setSlots([])
    }
    horariosEnCamino.current = null
    setSlotsLoading(false)
  }

  // Load availability when date changes. Antes de pintar: si no, un cuadro decía «No hay disponibilidad» sin haber preguntado (hz:dfe25992:D32).
  useLayoutEffect(() => {
    void fetchSlots()
  }, [selectedDate.value, selectedProduct.value?.id, selectedProducts.value.map(product => product.id).join(','), selectedStaffId.value, personas, noCaben])
  useCambioDeDia(venueInfo.value?.timezone, () => void fetchSlots(true)) // «hoy» trae también lo que queda de la noche de ayer

  // hz:dfe25992:D21: `?dia=2026-12-29&personas=4`, a donde manda el recuadro: abre ya en esas horas. Una vez, y sólo en la página propia (como
  // `?clase=`). Va después de pedir las horas, para que salga una sola consulta.
  useEffect(() => {
    const info = venueInfo.value
    const url = new URL(window.location.href)
    if (step.value === 0 || !props.showIdentity || !info || !mesa || !(url.searchParams.has('dia') || url.searchParams.has('personas'))) return
    const liga = z.object({ dia: z.string().date(), personas: z.coerce.number().int().min(1).max(100) })
      .safeParse(Object.fromEntries(url.searchParams)).data
    url.searchParams.delete('dia')
    url.searchParams.delete('personas')
    window.history.replaceState(window.history.state, '', url.toString())
    const ultimo = ymdEn(Date.now() + (info.scheduling?.maxAdvanceDays ?? 30) * 86_400_000, info.timezone)
    if (!liga || liga.dia < ymdEn(Date.now(), info.timezone) || liga.dia > ultimo || step.value === MANAGE_STEP) return
    personasDeLaMesa.value = liga.personas
    selectedDate.value = liga.dia
    step.value = config.timeStep
  }, [mesa, step.value === 0])

  // Dispatch custom events on host element
  function dispatchEvent(name: string, detail: Record<string, unknown>) {
    // hz:8c06746c:D2: ya usó su compra (respondió o «sí quedó»): ahora manda la confirmación de su reserva.
    if (name === 'avoqado:confirmed' && paquetePagadoDe(props.venue)) paquetePagadoEn.value = null
    props.hostElement.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }))
  }

  // Task 10: lo que la clienta ya tiene en ESTE estudio (saldo sin productId y sus clases reservadas en la ventana del horario), en el
  // estado de esta instancia, nunca en las señales compartidas. Se vuelve a leer cada vez que el horario queda a la vista.
  // Para Task 13: `misClases.paraRevisar` ({ slug, identidad, instancia, ventana, ultima, leer }).
  // Task 13: también al llegar a «Confirma tu reserva» (quien entró en la ventanita no tenía saldo leído, y el Ilimitado ya usado en
  // esa clase sale de sus reservas). Lo que ya se leyó para la misma cuenta se queda mientras llega lo nuevo.
  const enConfirmacionDeClase = !!venueInfo.value && !showLanding && flowType.value === 'classes' && step.value === config.formStep
    && !showPortal.value
  const misClases = useMisClases(props.venue, {
    activo: (!!venueInfo.value && !showLanding && flowType.value === 'classes' && step.value < config.formStep
      && !seatPickerActive && !classDetailActive && !showPortal.value) || enConfirmacionDeClase,
    ventana: ventanaDelHorario,
    productos: venueDeEsteEstudio.current?.products ?? [],
  })
  refrescarMisClases.current = misClases.refrescar
  // Ola final W1: de la confirmación (o de la revisión y «Listo», que salen en ese mismo paso) al horario, `activo` sigue verdadero y
  // los efectos de `useMisClases` no vuelven a correr. Al salir de la confirmación («Atrás», «Reservar otra clase», un 409, el enlace
  // «Horario») se vuelven a leer sus reservas y su saldo: la clase que quedó sale «Reservada» y la franja trae el saldo nuevo.
  const estabaEnConfirmacion = useRef(false)
  useEffect(() => {
    const antes = estabaEnConfirmacion.current
    estabaEnConfirmacion.current = enConfirmacionDeClase
    if (antes && !enConfirmacionDeClase) refrescarMisClases.current()
  }, [enConfirmacionDeClase])
  const instanciaViva = useRef('')
  instanciaViva.current = misClases.instancia

  // La revisión es de ESA clase en ESTE negocio y en este paso: si la clienta salió (o el negocio cambió), se deja atrás.
  useEffect(() => {
    const r = revision
    if (!r) return
    const vigente = step.value === config.formStep && props.venue === r.pedido.slug
      && selectedSlot.value?.classSessionId === r.pedido.classSessionId
    if (!vigente) {
      turnoRevision.current++
      setRevision(null)
    }
  }, [step.value, selectedSlot.value?.classSessionId, props.venue, revision])

  // Lo que eligió con «Cambiar» es de ESTA visita a la confirmación: al volver a la clase se ofrece otra vez el default.
  useEffect(() => { if (!enConfirmacionDeClase) setEleccion(null) }, [enConfirmacionDeClase])

  // Task 12 con Task 13: si en «Confirma tu reserva» la sesión se cierra (un 401 al leer su paquete, o salió en otra pestaña), se le
  // dice en la ventanita encima de la clase, como un 401 al confirmar. No mientras se envía o se revisa (esos ya dicen lo suyo).
  const cuentaEnConfirmacion = enConfirmacionDeClase ? (misClases.cuenta?.identidad ?? null) : null
  // hz:0f02ba7c:D5: «otro lugar» es de quien lo pidió; si entró otra cuenta, el suyo es el primero.
  const quienPidioOtroLugar = useRef<string | null>(null)
  useEffect(() => {
    if (cuentaEnConfirmacion && quienPidioOtroLugar.current && cuentaEnConfirmacion !== quienPidioOtroLugar.current) otroLugarEnLaClase.value = null
  }, [cuentaEnConfirmacion])
  const cuentaPrevia = useRef<string | null>(null)
  useEffect(() => {
    const antes = cuentaPrevia.current
    cuentaPrevia.current = cuentaEnConfirmacion
    if (!antes || cuentaEnConfirmacion || !enConfirmacionDeClase) return
    // Tampoco encima de «Entra a tu cuenta» de un paquete (p. ej. «Usar otra cuenta» acaba de cerrar la que entró ahí).
    if (reservationSubmittingRef.current || confirmandoRef.current || entrarAbierto.current || revisionRef.current
      || checkoutPackId || showCreditPacksModal) return
    abrirEntrar({
      aviso: t(selectedProduct.value?.requireCreditForBooking ? 'entrar.sesionCerrada' : 'entrar.sesionCerradaSigue'),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuentaEnConfirmacion, enConfirmacionDeClase])

  if (isLoading.value && !enviandoEsta()) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '64px 0', gap: '12px' }}>
        <Spinner size={28} />
        <p style={{ fontSize: '13px', color: 'var(--avq-muted-fg, #9ca3af)' }}>{t('time.loading')}</p>
      </div>
    )
  }

  if (apiError.value) {
    return (
      <div class="avq-animate-in" style={{ padding: '48px 0', textAlign: 'center' }}>
        <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
          <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        </div>
        <p style={{ fontWeight: '600', color: 'var(--avq-fg, #111827)', marginBottom: '8px' }}>{apiError.value}</p>
        <button
          type="button"
          onClick={() => setIntento(n => n + 1)}
          style={{ fontSize: '14px', color: 'var(--avq-accent, #6366f1)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '2px' }}
        >
          {t('actions.retry')}
        </button>
      </div>
    )
  }

  if (recovery.returned && !recovery.saved && !returnNoticeClosed) {
    return (
      <div class="avq-animate-in" style={{ padding: '32px 0', textAlign: 'center' }}>
        <p role="status" aria-live="polite">{t('deposit.missingReference')}</p>
        <Button variant="outline" onClick={() => setReturnNoticeClosed(true)}>{t('deposit.close')}</Button>
      </div>
    )
  }

  const info = venueInfo.value
  if (!info || step.value === 0) return null

  /**
   * Task 14: «¡Tu lugar está apartado!» de una clase. La misma pantalla tras una reserva que respondió, tras «sí quedó» (Task 13) y
   * al volver de Stripe ya pagada; cada camino da lo suyo (el saldo sólo lo da el SERVIDOR; sin él, «Usaste N sesiones»).
   */
  const pantallaDeClaseLista = (x: {
    clase: string; coach: string | null; startsAt: string; endsAt: string; lugares: string[]
    confirmationCode: string; nombre: string | null; canje: CanjeDeLaReserva | null; pago: PagoDeLaClaseLista | null
    pagaCon: PagaCon; sesiones: number
    /** Sin cuenta, «Ver mi reserva»: «Gestionar» de esta reserva. */
    verGestion: () => void
    otraClase: () => void
    cambioDeCuenta?: boolean
  }) => {
    const tz = info.timezone
    let politica: string | null = null
    try {
      politica = lineaDePolitica(t, info.cancellationPolicy, {
        startsAt: x.startsAt, timeZone: tz, pagaCon: x.pagaCon, sesiones: x.sesiones, locale: props.locale, ahora: Date.now(),
      })
    } catch {
      politica = null // una fecha o zona que no se lee: sin línea antes que una línea equivocada
    }
    // Ola final W6: la cuenta de ESTE estudio (con dos widgets en la página, las señales compartidas pueden ser de otro).
    const conCuenta = !!misClases.cuenta
    return (
      <ConfirmacionDeClase
        clase={x.clase}
        startsAt={x.startsAt}
        endsAt={x.endsAt}
        timeZone={tz}
        coach={x.coach}
        lugares={x.lugares}
        confirmationCode={x.confirmationCode}
        nombre={x.nombre}
        canje={x.canje}
        pago={x.pago}
        politica={politica}
        negocio={info.name}
        direccion={info.address}
        puedeEscribir={info.chat?.canMessage !== false}
        conCuenta={conCuenta}
        cuenta={misClases.cuenta}
        onVerMisReservas={conCuenta ? () => { showPortal.value = true } : x.verGestion}
        onVerEstaReserva={x.verGestion}
        onVerPaquetes={creditPacks.value.length > 0 ? () => setShowCreditPacksModal(true) : undefined}
        onOtraClase={x.otraClase}
        cambioDeCuenta={x.cambioDeCuenta}
        onVerMiCuenta={() => { showPortal.value = true }}
        t={t}
      />
    )
  }
  /** El monto sólo con los precios a la vista (fix r1 #1 de Task 13: nunca una cantidad que el estudio esconde). */
  const montoVisible = (monto: number | null | undefined) => (monto != null && branding.value.showPrices !== false ? Number(monto) : null)
  /** Lo que se usó del paquete según el pedido (tras «sí quedó» no hay saldo del SERVIDOR: como uno viejo). */
  const canjeDelPedido = (c: ComoSePago, saldo?: CanjeDeLaReserva['saldo'], usadas?: number): CanjeDeLaReserva => ({
    usadas: usadas || c.sesiones, saldo: saldo ?? null, ilimitado: c.pagaCon === 'ilimitado', soloEstaClase: c.soloEstaClase, sonClases: c.sonClases,
  })

  const enGestion = step.value === MANAGE_STEP && manageOwnerRef.current?.venue === props.venue
    && manageOwnerRef.current.secret === manageSecret.value
  // hz:0e9fdf20:D1: la liga de su cita (pagar, cancelar, cambiar) abre aunque el negocio no reciba reservas en línea.
  if (!info.publicBooking.enabled && !enGestion) {
    return (
      <div class="avq-animate-in" style={{ padding: '48px 0', textAlign: 'center' }}>
        <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'var(--avq-muted, #f8f9fb)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--avq-muted-fg, #6b7280)" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
        </div>
        <h2 style={{ fontSize: '18px', fontWeight: '600', color: 'var(--avq-fg, #111827)', marginBottom: '6px' }}>{t('errors.bookingDisabled')}</h2>
        <p style={{ fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', marginBottom: '20px' }}>{t('errors.bookingDisabledDescription')}</p>
        {info.phone && (
          <a
            href={`tel:${info.phone}`}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '8px',
              padding: '10px 20px', borderRadius: '10px',
              border: '1px solid var(--avq-border, #e8eaed)',
              fontSize: '14px', color: 'var(--avq-fg, #111827)',
              textDecoration: 'none', transition: 'border-color 0.2s ease',
            }}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
            {t('errors.bookingDisabledContact', { phone: info.phone })}
          </a>
        )}
      </div>
    )
  }

  // Customer portal screen
  if (showPortal.value) {
    return (
      <div>
        {/* Venue header */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', marginBottom: '28px', paddingTop: '4px' }}>
          {info.logo ? (
            // Un logo que no abre se esconde (queda el nombre); nunca el ícono roto (codex r1 #10).
            <img src={info.logo} alt={info.name} onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} style={{ width: '56px', height: '56px', borderRadius: '14px', objectFit: 'cover', boxShadow: 'var(--avq-card-shadow, 0 1px 3px rgba(0,0,0,0.04))', border: '1px solid var(--avq-border, #e8eaed)' }} />
          ) : (
            <div style={{ width: '56px', height: '56px', borderRadius: '14px', background: 'var(--avq-accent, #6366f1)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px', fontWeight: '700', color: '#ffffff', boxShadow: '0 2px 8px rgba(99,102,241,0.25)' }}>
              {info.name.charAt(0).toUpperCase()}
            </div>
          )}
          <h1 style={{ fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', margin: 0, letterSpacing: '-0.01em', textAlign: 'center' }}>{info.name}</h1>
        </div>

        <CustomerPortal
          venueSlug={props.venue}
          timezone={info.timezone}
          mesas={!!info.tableBooking}
          venuePhone={info.phone}
          enVentana={props.enVentana}
          t={t}
          alSalir={() => {
            clearCustomerSession(props.venue)
            setGuestDraft(null) // lo que escribió es de quien sale, no de quien reserve después en esta pestaña (hz:7adb287b:D1)
          }}
          onBack={() => {
            showPortal.value = false
            portalData.value = null
          }}
          onManageBooking={async (cancelSecret) => {
            const continueToManage = () => {
              showPortal.value = false
              openManage(cancelSecret)
            }
            if (slotHoldToken.value && !(await releaseHoldBefore(continueToManage))) return
            continueToManage()
          }}
        />
        {/* Avoqado footer — suppressed when the host page renders its own
            (book.avoqado.io sets hide-venue-header=true and owns the chrome). */}
        {!props.hideVenueHeader && (
          <div style={{ marginTop: '32px', textAlign: 'center', paddingBottom: '4px' }}>
            <a href="https://avoqado.io" target="_blank" rel="noopener noreferrer" class="avq-footer-link" style={{ fontSize: '12px', justifyContent: 'center' }}>
              <AvoqadoLogo />
              <span>{t('poweredBy')}</span>
            </a>
          </div>
        )}
      </div>
    )
  }

  // Manage booking screen
  if (enGestion) {
    return (
      <div>
        <div ref={inicioDeLaPantalla} style={{ scrollMarginTop: '80px' }} />
        <ManageBooking
          key={`${props.venue}:${manageSecret.value}:${revividas}`}
          venueSlug={props.venue}
          cancelSecret={manageSecret.value!}
          timezone={info.timezone}
          locale={props.locale}
          venueInfo={info}
          t={t}
          onBack={() => closeManage(info)}
          alAbrir={verDesdeSuInicio}
          enVentana={props.enVentana}
          depositReturn={!!recovery.saved && recovery.saved.cancelSecret === manageSecret.value}
          paymentUnfinished={recovery.paymentUnfinished && recovery.saved?.cancelSecret === manageSecret.value}
          returnIsForAnother={!!recovery.saved && recovery.saved.cancelSecret !== manageSecret.value}
          paymentCancelled={recovery.saved?.outcome === 'cancelled' && recovery.saved?.cancelSecret === manageSecret.value}
          // Task 14: de vuelta de Stripe, la clase ya CONFIRMED y pagada enseña «¡Tu lugar está apartado!» con lo GUARDADO (clase,
          // coach y lugares del GET); si sigue pendiente, falló o venció, «Gestionar» como hoy. Fix r1 #1: sólo para la reserva de ESA
          // vuelta (otra abierta desde «Mi cuenta» abre «Gestionar») y una sola vez (al regresar de «Mi cuenta», «Gestionar»).
          confirmacionYaVista={listoVistoDe.includes(manageSecret.value!)}
          onConfirmacionVista={() => {
            const secreto = manageSecret.value
            if (secreto) setListoVistoDe(v => (v.includes(secreto) ? v : [...v, secreto]))
          }}
          confirmacionDeClase={recovery.saved?.cancelSecret !== manageSecret.value ? undefined : (r, verGestion) => pantallaDeClaseLista({
            clase: r.className ?? r.product?.name ?? '', coach: r.instructorName ?? null, startsAt: r.startsAt, endsAt: r.endsAt,
            // El GET trae el id interno del lugar («t9»); se enseña su número del mapa, como al reservar (D2).
            // Si el mapa cambió mientras pagaba y el lugar ya no está, no se enseña su id («t9»); sin número (codex r1 #9).
            lugares: numerosDeLugares(r.spotIds ?? [], info.products.find(p => p.id === r.product?.id)?.layoutConfig),
            confirmationCode: r.confirmationCode, nombre: r.guestName, canje: null,
            pago: { forma: 'tarjeta', monto: montoVisible(r.depositAmount) }, pagaCon: 'tarjeta',
            sesiones: Math.max(r.spotIds?.length ?? 0, r.partySize ?? 0, 1),
            verGestion, otraClase: () => closeManage(info),
          })}
        />
        {!props.hideVenueHeader && (
          <div style={{ marginTop: '32px', textAlign: 'center', paddingBottom: '4px' }}>
            <a href="https://avoqado.io" target="_blank" rel="noopener noreferrer" class="avq-footer-link" style={{ fontSize: '12px', justifyContent: 'center' }}>
              <AvoqadoLogo />
              <span>{t('poweredBy')}</span>
            </a>
          </div>
        )}
      </div>
    )
  }

  const stepLabels = [
    ...(hasServiceStep.value ? [t('steps.service')] : []),
    ...(hasStaffStep.value ? [t('steps.staff')] : []),
    t('steps.date'),
    t('steps.time'),
    t('steps.info'),
    t('steps.confirmation'),
  ]

  // Auto-skip the GuestInfoForm when the logged-in customer already has every
  // field the venue needs. We submit on their behalf with the saved data, so
  // the experience matches "Reservar" buttons on signed-in dashboards (Square,
  // Mindbody) where the form never re-appears once the account is known.
  // EXCEPT on the Square /appointments wizard — there the customer expects
  // a review screen with "Reserva cita" before the booking actually creates.
  // Task 13: en clases ya no: nada se reserva sin tocar «Confirmar reserva» (o «Pagar $X»). Sólo queda para el flujo viejo sin
  // portada (ni citas ni clases).
  useEffect(() => {
    if (step.value !== config.formStep) return
    if (flowType.value === 'appointments' || flowType.value === 'classes') return
    if (showCreditSelector || showNoCreditsBuyPrompt || showPaymentSelector) return
    // 🔴 Fase 1 — un cliente en espera de aprobación con el perfil completo caía justo aquí:
    // este efecto reservaba POR ÉL, sin mostrarle nada, y el 403 del server salía como un
    // toast seco al final. La pantalla que explica su estado (más abajo, en este mismo paso)
    // no llegaba a verse nunca.
    if (approvalBlocked) return
    const c = customerInfo.value
    if (!c) return
    const hasName = Boolean(c.firstName)
    const hasPhone = Boolean(c.phone)
    const hasEmail = Boolean(c.email)
    const venueRequiresEmail = info.publicBooking.requireEmail
    const venueRequiresPhone = info.publicBooking.requirePhone !== false
    const allRequiredCovered =
      hasName && (!venueRequiresPhone || hasPhone) && (!venueRequiresEmail || hasEmail)
    if (!allRequiredCovered) return
    // Auto-submit using the saved customer data; downstream logic (PaymentSelector,
    // credit redemption, deposit) still gets a chance to interrupt before the
    // reservation actually creates.
    const fullName = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.firstName || ''
    handleFormSubmit({
      guestName: fullName,
      guestPhone: c.phone ?? '',
      guestEmail: c.email ?? undefined,
      partySize: Math.max(selectedSpotIds.value.length, 1),
      specialRequests: undefined,
    } as GuestFormData)
    // Eslint exhaustive-deps would want handleFormSubmit + info, but those
    // are stable for the lifetime of a non-changing booking session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.value, customerInfo.value?.id, showCreditSelector, showNoCreditsBuyPrompt, showPaymentSelector])

  // The global back button is suppressed inside the ClassDetailView (which has
  // its own Atrás link) and on the listing itself. It still fires for the
  // appointments wizard's middle steps and the class flow's seat picker / form.
  // hz:ebce2124:D1: en citas el día y la hora son la misma pantalla; para «Atrás» cuentan como un solo paso.
  const pasoEnPantalla = flowType.value === 'appointments' && step.value === config.timeStep && !seatPickerActive ? config.dateStep : step.value
  const showBack = !showLanding && !classDetailActive && (
    (pasoEnPantalla > (config.serviceStep || config.staffStep || config.dateStep) && step.value < config.confirmStep)
    || (step.value === config.timeStep && seatPickerActive)
  ) && !(flowType.value === 'classes' && step.value === config.dateStep)

  async function handleBack() {
    if (reservationSubmittingRef.current || expiryTransition.value) return
    // If showing no-credits buy prompt, go back to form
    if (showNoCreditsBuyPrompt) {
      setShowNoCreditsBuyPrompt(false)
      setPendingFormData(null)
      return
    }
    // If showing credit selector, go back to form
    if (showCreditSelector) {
      setShowCreditSelector(false)
      setPendingFormData(null)
      return
    }
    // If showing payment selector (Phase 3 hybrid path), go back to form
    if (showPaymentSelector) {
      setShowPaymentSelector(false)
      setPendingFormData(null)
      return
    }
    // Class flow has a flat listing — back from form goes back to the list,
    // not to the date picker (which doesn't exist in this flow).
    if (flowType.value === 'classes') {
      if (step.value === config.formStep) {
        const continueBackFromClass = () => {
          selectedSlot.value = null
          selectedSpotIds.value = []
          selectedProduct.value = null
          step.value = config.dateStep // re-renders ClassSessionList
        }
        if (!(await releaseHoldBefore(continueBackFromClass))) return
        continueBackFromClass()
        return
      }
      if (step.value === config.timeStep && seatPickerActive) {
        setSeatPickerActive(false)
        selectedSlot.value = null
        selectedSpotIds.value = []
        selectedProduct.value = null
        step.value = config.dateStep
        return
      }
    }
    if (step.value === config.formStep) {
      const continueBackFromForm = () => {
        if (mesa) setGuestDraft(guestDraftReader.current?.() ?? null) // regresa a cambiar cuántos son: lo que escribió se queda
        enDuda.current = null // se regresó: lo que elija ahora es otra reserva
        // If product has layout, go back to seat picker
        if (selectedProduct.value?.layoutConfig && selectedSlot.value?.classSessionId) {
          setSeatPickerActive(true)
          step.value = config.timeStep
        } else {
          void fetchSlots() // Refresh capacity data when going back to time picker
          step.value = config.timeStep
        }
      }
      if (flowType.value === 'appointments' && !(await releaseHoldBefore(continueBackFromForm))) return
      continueBackFromForm()
    } else if (pasoEnPantalla === config.timeStep) {
      if (seatPickerActive) {
        // Going back from seat picker to time slot selection
        setSeatPickerActive(false)
        selectedSlot.value = null
        selectedSpotIds.value = []
      } else {
        step.value = config.dateStep
      }
    } else if (pasoEnPantalla === config.dateStep && config.staffStep) {
      step.value = config.staffStep
    } else if (step.value === config.staffStep && hasServiceStep.value) {
      step.value = config.serviceStep
    } else if (pasoEnPantalla === config.dateStep && hasServiceStep.value) step.value = config.serviceStep
  }

  // Founder 18-nov («A», con WhatsApp, correo o Google): un paquete se compra CON la cuenta, nunca con un teléfono escrito a mano.
  // Con sesión va directo al pago (el SERVIDOR liga la compra a la sesión, D655); sin sesión, primero «Entra a tu cuenta».
  // La sesión se mira por NEGOCIO (en una página con dos negocios la «activa» puede ser la del otro; codex r1 #4, r2 #5).
  function handleBuyPack(pack: CreditPackPublic, paraLaClase: string | null = null) {
    if (abrirSuPagina(props.venue, '#packs', props.locale)) return
    claseDeLaCompra.current = paraLaClase
    const token = tokenParaMandar(props.venue)
    if (!token) return pedirCuentaPara(pack)
    // Eligió otro paquete por otro lado (p. ej. la cabecera de un sitio externo): la confirmación del anterior se cierra (codex r3 #1).
    cerrarCuenta()
    void comprarPaquete(pack, token)
  }

  /** «Usar otra cuenta» en la confirmación: la que entró no es ella (p. ej. Google respondió tarde tras cambiar a correo; r3 #2). */
  function usarOtraCuenta() {
    const pack = checkoutPack
    clearCustomerSession(props.venue)
    if (pack) pedirCuentaPara(pack)
  }

  /**
   * Abre «Entra a tu cuenta» para ESTE paquete. Cada apertura es un intento: cerrar, cambiar de negocio o abrir otra invalida al
   * anterior, así que una entrada que termina tarde (el código se validaba al cerrar) no se toma (codex r1 #1).
   */
  function pedirCuentaPara(pack: CreditPackPublic) {
    intentoDeCompra.current++
    ventanaDelIntento.current = intentoDeCompra.current
    setEntroComo(null)
    setCheckoutPack(pack)
  }
  function cerrarCuenta() {
    intentoDeCompra.current++
    setEntroComo(null)
    setCheckoutPack(null)
  }

  /**
   * Entró desde «Antes de pagar»: la página adopta ESA sesión (r11, sin releer lo guardado) y la ventana dice con qué cuenta entró.
   * El pago NO arranca solo: lo arranca su toque en «Ir al pago» (rediseño tras Codex r2: una entrada que termina tarde —Google que
   * responde después de cambiar a correo, un 401 viejo, un widget retirado— ya no puede mandar a pagar). Una entrada de un intento viejo
   * no se adopta: pudo terminar con otra persona frente a la página (codex r1 #1).
   */
  function handleEntroParaComprar(r: SesionEmitida, intento: number) {
    // Ni de un intento viejo ni de un widget ya retirado de la página: esa entrada pudo terminar con otra persona enfrente (r4 #1).
    if (!montado.current || intento !== intentoDeCompra.current) return
    entroAqui(props.venue, r)
    const c = r.customer
    setEntroComo({ token: r.token, quien: [c.firstName, c.email ?? c.phone].filter(Boolean).join(' · ') })
  }

  /**
   * Task 12: abre «Entra para reservar» sobre la clase elegida, sin ir a «Mi cuenta». `seguir` es lo que iba a hacer con ESA clase
   * (al mapa o a confirmar); sin él, la pantalla en que está (el formulario, la puerta) se pone al día sola con la sesión.
   */
  function abrirEntrar(o: { aviso?: string | null; seguir?: () => void } = {}) {
    intentoDeEntrar.current++
    entrarAbierto.current = true
    alEntrarSigue.current = o.seguir ?? null
    setEntrarPara({ intento: intentoDeEntrar.current, classSessionId: selectedSlot.value?.classSessionId ?? null, aviso: o.aviso ?? null })
  }
  function cerrarEntrar() {
    intentoDeEntrar.current++
    entrarAbierto.current = false
    alEntrarSigue.current = null
    setEntrarPara(null)
  }
  /**
   * Entró desde la ventanita: la página adopta ESA sesión (como «Antes de pagar», sin releer lo guardado) y sigue con la MISMA clase.
   * Una entrada de una ventanita ya cerrada (o de un widget retirado) no se adopta: pudo terminar con otra persona enfrente.
   */
  function alEntrarParaReservar(r: SesionEmitida, intento: number, classSessionId: string | null) {
    if (!montado.current || intento !== intentoDeEntrar.current) return
    const seguir = alEntrarSigue.current
    cerrarEntrar()
    entroAqui(props.venue, r)
    if (seguir && (selectedSlot.value?.classSessionId ?? null) === classSessionId) seguir()
  }

  /** Su toque en «Ir al pago», ya con su cuenta y en ESTA ventana. */
  function irAlPagoConCuenta() {
    const pack = checkoutPack
    const sesion = entroComo
    if (!pack || !sesion) return
    cerrarCuenta()
    void comprarPaquete(pack, sesion.token)
  }

  async function comprarPaquete(pack: CreditPackPublic, token: string) {
    const packId = pack.id
    // D656: el candado no espera al repintado y es de toda la página (dos toques, otro botón u otro portal = un solo pago preparado).
    // Si ya hay uno en vuelo, se avisa en vez de tragarse el toque en silencio (codex r1 #5, r2 #6).
    const venue = props.venue
    if (comprandoPaquete.has(venue)) {
      showToast(t('creditPacks.otroPagoEnCurso'))
      return
    }
    comprandoPaquete.add(venue)
    setBuyingPackId(packId)
    const soltar = () => {
      comprandoPaquete.delete(venue)
      // Sólo quita SU indicador, no el de otro pago que ya empezó (r5 #4).
      setBuyingPackId(actual => (actual === packId ? null : actual))
    }
    let seFueAPagar = false
    // Desde la cabecera la lista se cierra: que vea que su pago se está preparando, y de qué paquete (codex r4 #4).
    showToast(t('creditPacks.preparandoPago', { paquete: creditPacks.value.find(p => p.id === packId)?.name ?? '' }))
    // D656: si al responder ya es otra sesión (salió, entró otra), no se abre ese pago. La época no cambia al renovar ni al completar la ficha.
    const epoca = epocaDe(venue)
    const vuelta = cambiosDeNegocio.current
    try {
      // Build success URL with a flag so we know we came back from a successful checkout.
      const url = new URL(window.location.href)
      // Al cancelar se regresa a donde estaba (con su #packs, codex r3 #2). Al pagar no (`paquetePagadoAqui`).
      url.searchParams.set('avq_credits', 'cancel')
      const cancelUrl = url.toString()
      const successUrl = props.enVentana ? paquetePagadoEnLaGeneral(venue) : paquetePagadoAqui(venue)

      // Fase 0.B / D655: la compra se liga a la clienta de la sesión (metadata.customerId del SERVIDOR), sin teléfono ni correo.
      // hz:cc60a312:D1 (Codex código r6 #1): desde la confirmación de una clase, el SERVIDOR coteja la hora ACTUAL de esa clase.
      const paraLaClase = claseDeLaCompra.current ?? undefined
      // hz:79185340:D6: lo que vio en ESA tarjeta (precio y vigencia); si el paquete ya es otro, el SERVIDOR no cobra (409).
      const result = await api.createPackCheckout(venue, packId, { successUrl, cancelUrl, shown: queVioAlPagar(pack), ...(paraLaClase ? { paraLaClase } : {}) }, token)
      // Sólo si sigue siendo la misma clienta en el mismo negocio: ni otra sesión en esta pestaña (época), ni otra en otra pestaña
      // del mismo negocio (lo guardado; la renovación sí cuenta como la misma), ni el widget ya cambiado a otro negocio (codex r1 #2, #3).
      // Ni un widget ya retirado de la página (r2 #3), ni uno que se fue a otro negocio aunque ya haya vuelto (r3 #3).
      if (result.checkoutUrl && montado.current) {
        if (cambiosDeNegocio.current === vuelta && epocaDe(venue) === epoca && tokenParaMandar(venue, token)) {
          // Quién compra, para que al volver de Stripe sólo se anuncie el saldo si sigue siendo ella (codex r5 #5).
          recordarCompra(venue, leerSesion(venue)?.customer?.id ?? null)
          // hz:0f02ba7c:D4: el candado sigue puesto hasta que esa página abra (o 10 s): si tarda, otro toque preparaba OTRO pago.
          irALaPaginaDePago(result.checkoutUrl, soltar)
          seFueAPagar = true
        } else if (cambiosDeNegocio.current === vuelta) {
          // Ya no es el mismo pago: se dice, para que no se quede esperando una liga que no llegará (r3 #4). En otro negocio no se
          // dice nada: taparía el «Preparando…» de ESE negocio (r6 #2).
          showToast(t('creditPacks.pagoYaNoEsTuyo'))
        }
      }
    } catch (err: any) {
      // La sesión venció: comprar pide cuenta (ya no hay «sigue sin cuenta»; codex r1 #6). No reabre la ventana sola: un 401 tardío
      // no debe cambiar el paquete de una ventana que la clienta ya abrió para otro (r2 #1); su siguiente «Comprar» la pide.
      // Un error viejo no se enseña en otro negocio ni en un widget ya retirado (codex r5 #4).
      // Ni a otra cuenta: si ya entró otra persona, el 401 de la sesión vieja no le dice «tu sesión se cerró» (r6 #2). Pero el 401 de
      // SU sesión sí: la API la suelta antes de lanzar el error, así que la época cambia; lo que cuenta es que no haya entrado otra
      // (la página quedó sin sesión; codex r7 #1).
      if (montado.current && cambiosDeNegocio.current === vuelta) {
        if (err?.status === 401) { if (!tokenParaMandar(venue)) showToast(t('entrar.sesionCerrada')) }
        else if (epocaDe(venue) === epoca) {
          showToast(err.data?.message ?? t('errors.generic'), 'error')
          // hz:79185340:D6: el paquete cambió desde que lo vio: se dice con el mensaje del SERVIDOR y se vuelven a leer los paquetes.
          if (err?.data?.code === 'KIOSK_PACK_CHANGED') {
            api.getCreditPacks(venue).then(packs => {
              if (!montado.current || cambiosDeNegocio.current !== vuelta) return
              creditPacks.value = packs
              setPaquetesDelServidor(null)
            }).catch(() => { /* sin red: se queda lo que había; el siguiente toque vuelve a cotejar */ })
          }
        }
      }
    } finally {
      if (!seFueAPagar) soltar()
    }
  }

  /**
   * Task 12: el SERVIDOR rechazó la reserva de una clase con 409 (alguien tomó su lugar, o la clase se llenó entre elegir y
   * confirmar). Se vuelve a leer ESA clase con la MISMA ventana del horario ya cargado (no «el día local»: con un SERVIDOR en UTC,
   * una clase de las 20:00 quedaría fuera) y se decide con `decidirConflicto`: de vuelta al mapa sin los lugares que ya se ocuparon
   * (nunca vuelven a viajar), o al horario recargado. Nada se reserva solo.
   */
  async function resolverConflictoDeClase(err: any, slot: PublicClassSessionSlot, elegidos: string[]) {
    const vuelta = cambiosDeNegocio.current
    const info = venueInfo.value
    const ventana = ventanaParaReleer.current ?? ventanaDesdeHoy(info?.timezone ?? 'America/Mexico_City')
    let fresca: PublicClassSessionSlot | null | undefined
    try {
      const res = await api.getClassSessionsRange(props.venue, { dateFrom: ventana.dateFrom, dateTo: ventana.dateTo })
      fresca = res.slots.find(s => s.classSessionId === slot.classSessionId) ?? null
    } catch {
      fresca = undefined // sin red: decide con lo que dijo el 409
    }
    // Mientras se releía, el widget se fue a otro negocio, se retiró o ya es otra clase: esa respuesta no pinta nada.
    if (!montado.current || cambiosDeNegocio.current !== vuelta || selectedSlot.value?.classSessionId !== slot.classSessionId) return
    const decision = decidirConflicto({
      code: err?.data?.code,
      details: err?.data?.details,
      actual: slot,
      fresca,
      elegidos,
      conMapa: Boolean(selectedProduct.value?.layoutConfig) && elegidos.length > 0,
    })
    const aplicar = () => {
      setShowCreditSelector(false)
      setShowPaymentSelector(false)
      setShowNoCreditsBuyPrompt(false)
      setPendingFormData(null)
      setClassDetailActive(false)
      if (decision.a === 'mapa') {
        selectedSlot.value = decision.slot
        selectedSpotIds.value = decision.lugares
        setSeatPickerActive(true)
        step.value = config.timeStep
        // «Sólo queda 1 lugar» lo dice el mapa mismo (con su número), hasta que quite lugares.
        if (decision.aviso === 'lugarTomado') showToast(t('reservaClases.conflicto.lugarTomado'), 'error')
        return
      }
      // Al horario: se vuelve a pedir al regresar (la clase ya sale como está).
      selectedSlot.value = null
      selectedSpotIds.value = []
      selectedProduct.value = null
      otroLugarEnLaClase.value = null
      setSeatPickerActive(false)
      step.value = config.timeStep
      showToast(decision.a === 'generico' ? t('errors.slotTaken') : t(`reservaClases.conflicto.${decision.aviso}`), 'error')
    }
    if (!(await releaseHoldBefore(aplicar))) return
    aplicar()
  }

  /** D7: con anticipo en línea, un apartado que llegó tarde no es el de su cita: al irse a pagar se suelta (el de la cita por pagar no se toca). */
  function soltarElQueSobra() {
    if (slotHoldToken.value) porSoltar.current.set(slotHoldToken.value, { suelto: false })
    apartadoEnCurso.current = null
    slotHoldToken.value = null
    slotHoldExpiresAt.value = null
    setHoldReleaseFailed(false)
    pendingHoldReleaseActionRef.current = null
  }

  /** A pagar la reserva que ya está guardada: la primera vez y, si la página de pago no abrió, cada toque sobre la misma (D2). */
  function pagarLaMandada(liga: string) {
    soltarElQueSobra()
    irALaPaginaDePago(liga, () => { terminoDeMandar(); setYendoAPagar(false) })
    reservationSubmittingRef.current = true
    setYendoAPagar(true) // de esta instancia: `isLoading` es de toda la página
  }

  // Submit reservation. `creditPayload` accepts either a single balance ID
  // (legacy single-service path) or a list (Square multi-service redemption:
  // one ID per selected service, repeated when a balance pays several).
  async function submitReservation(
    data: GuestFormData,
    creditPayload?: string | string[],
    /** Task 13: el pedido de una clase (de «Confirma tu reserva»), para revisar si quedó tras un error de red. */
    clase?: PedidoDeClase,
  ) {
    const slot = selectedSlot.value
    if (!slot || reservationSubmittingRef.current) return
    // Ya tocó «Atrás» y esta hora se está soltando: reservarla sería mandar un apartado que ya no existe.
    if (!clase && soltando.current && soltando.current.token === slotHoldToken.value) return
    let cobro = cobroCita
    if (!clase && noSabeSiQuedo()) ({ data, creditos: creditPayload, cobro } = enDuda.current!)
    setGuestDraft(data)
    // hz:0f02ba7c:D5: en una clase, otra cuenta es otra reserva.
    const pedido = JSON.stringify([pedidoPorPagar(data.partySize, creditPayload), clase?.intento?.identidad])
    const importe = JSON.stringify([cobro?.aPagarHoy, cobro?.aPagarEnLaCita, clase?.comoSePago.precio, clase?.comoSePago.pagaCon])
    const enPantalla = pedidoPorPagar(data.partySize, creditoElegido.current)
    const suya = mandadaAPagar.current
    if (suya?.venue === props.venue && suya.pedido === pedido) { // D2: ya está guardada, nunca otra
      if (suya.importe === importe) return pagarLaMandada(suya.liga)
      soltarElQueSobra() // D5: su página de pago cobra el importe de antes, no el que dice el botón
      return abrirLaSuya()
    }
    // Una clase no se aparta (Task 13): no hay apartado que pueda vencer.
    if (!clase && holdHasExpired() && !noSabeSiQuedo()) {
      await expireSelectedSlot()
      return
    }
    const conCreditos = typeof creditPayload === 'string' || (Array.isArray(creditPayload) && creditPayload.length > 0)
    if (!clase && !conCreditos && cobroPorVer && !cobroCita) {
      setRecotizar(n => n + 1)
      return
    }
    empiezaAMandar()
    let expireAfterError = false
    let seFueAPagar = false
    setSubmissionError(null)
    setClaseConPrecioNuevo(null)
    setHoldReleaseFailed(false) // si no se pudo soltar y mejor la reservó, el «Atrás» pendiente ya no cuenta
    pendingHoldReleaseActionRef.current = null
    isLoading.value = true
    const lugaresMandados = selectedSpotIds.value
    const productName = selectedProduct.value?.name
    const esCita = flowType.value === 'appointments', sesion = customerToken.value // antes de esperar: si el sitio cambia de negocio, cambian
    // Su envío sigue aunque el sitio quite este formulario y ponga otro igual (hz:dfe25992:D21); con otro negocio, ya no hay quien lo lea.
    const turno = turnoDeCatalogo.current, sigueAqui = () => enLaPagina.includes(props.venue)
    try {
      // hz:a71fa74a:D4: sin esto la reserva salía sin su apartado y el SERVIDOR la rechazaba por el apartado de ella misma.
      const tope = new Promise(listo => setTimeout(listo, ESPERA_DEL_APARTADO_MS))
      const enCurso = apartadoEnCurso.current
      if (!clase && enCurso) {
        await Promise.race([enCurso.fin, tope])
        const sinRespuesta = apartadoEnCurso.current === enCurso
        apartadoEnCurso.current = null // si llega después con otro número, se suelta
        if (selectedSlot.value !== slot) return // el apartado contestó que ese horario ya no está (ya se le dijo), o volvió a elegir
        if (sinRespuesta && !slotHoldToken.value) slotHoldToken.value = apartadoSinConfirmar.current = enCurso.id // D7
      }
      // D7: uno suyo que no se pudo soltar chocaría con esta reserva; con apartado confirmado ya se sabe que no estorba.
      if (!clase && porSoltar.current.size > 0 && (!slotHoldToken.value || slotHoldToken.value === apartadoSinConfirmar.current)) {
        await Promise.race([soltarPendientes(), tope])
        if (selectedSlot.value !== slot) return
      }
      // hz:341cde6e:D1: el aviso llegó mientras se esperaba el apartado: con esta duración ya no se manda.
      if (!clase && montado.current && turno !== turnoDeCatalogo.current && !noSabeSiQuedo()) {
        void renovarCatalogo(data)
        return
      }
      // hz:0f02ba7c:D5: una clase también lleva número (no aparta): el mismo mientras sea el mismo pedido y la misma cuenta.
      const pedidoDelNumero = clase ? pedido : pedidoDe(slot.startsAt, data.partySize)
      if (numeroSinApartado.current?.pedido !== pedidoDelNumero) {
        numeroSinApartado.current = { pedido: pedidoDelNumero, id: api.nuevoNumeroDeApartado() }
      }
      const numero = (!clase && slotHoldToken.value) || numeroSinApartado.current.id
      const spots = lugaresMandados
      const creditBalanceId = typeof creditPayload === 'string' ? creditPayload : undefined
      const creditBalanceIds = Array.isArray(creditPayload) && creditPayload.length > 0 ? creditPayload : undefined
      // If the venue requires upfront payment, the server will return checkoutUrl
      // and we'll redirect to Stripe. Tell Stripe where to send the customer back.
      // D681: las dos ligas llevan la marca de ESTA reserva, para reconocer de cuál regresa.
      // hz:0f02ba7c:D5: sale del número que viaja, porque a quien vuelve a tocar tras perder la respuesta el SERVIDOR le contesta la página de
      // pago de su primer envío, que regresa con la marca de ése. Sólo el final: el número completo no va en una dirección.
      const returnRef = numero.slice(-10)
      if (clase?.intento) clase.intento.envio = returnRef // la revisión busca la de ESTE envío
      // hz:0f02ba7c:D11: sin ella, el SERVIDOR pone la de la página general con esta reserva abierta.
      const successUrl = props.enVentana ? undefined : depositCheckoutUrl('success', returnRef)
      const cancelUrl = depositCheckoutUrl('cancelled', returnRef)
      // Multi-service appointments: send the full ordered productIds[] when
      // the customer picked more than one service. The server sums durations
      // and uses productIds[0] as the lead product for legacy joins.
      const usesBaseWindow = esCita && venueInfo.value?.appointmentWindowSemantics === 'base'
      const selectedProductIds = selectedProducts.value.length > 0
        ? selectedProducts.value.map(product => product.id)
        : (selectedProduct.value ? [selectedProduct.value.id] : [])
      const wireProductIds = usesBaseWindow
        ? selectedProductIds
        : selectedProductIds.length > 1 ? selectedProductIds : undefined
      // Authoritative fallback: the slot window the customer picked. Used when
      // any selected product is missing duration (legacy data — admin created
      // an APPOINTMENTS_SERVICE before the dashboard form required it). The
      // slot window already came from /availability which used the venue's
      // defaultDurationMin, so this is the same number the server already
      // committed to when it offered the slot.
      const slotWindowMinutes = Math.round(
        (new Date(slot.endsAt).getTime() - new Date(slot.startsAt).getTime()) / 60000,
      )
      // Match the duration the /availability call used to size this slot.
      // totalDuration includes modifier durationMin deltas (e.g. Rubber Base
      // 20min + Gel modifier 20min = 40min). If we send the bare product
      // duration here while slot.endsAt - slot.startsAt reflects the extended
      // window, the server's Zod refine rejects with "duration no coincide
      // con el rango de fechas".
      let wireEndsAt = slot.endsAt
      let combinedDuration = totalDuration.value > 0 ? totalDuration.value : slotWindowMinutes
      if (usesBaseWindow) {
        const baseWindow = baseWindowForSlot(slot, appointmentProducts, selectedModifiers.value)
        wireEndsAt = baseWindow.endsAt
        combinedDuration = baseWindow.duration
      }
      const result = await api.createReservation(props.venue, {
        startsAt: slot.startsAt,
        endsAt: wireEndsAt,
        duration: combinedDuration,
        guestName: data.guestName,
        guestPhone: data.guestPhone || undefined,
        guestEmail: data.guestEmail || undefined,
        partySize: spots.length > 0 ? spots.length : (data.partySize || undefined),
        productId: selectedProduct.value?.id,
        productIds: wireProductIds,
        ...(selectedStaffId.value ? { staffId: selectedStaffId.value } : {}),
        ...(usesBaseWindow ? { windowSemantics: 'base' as const } : {}),
        classSessionId: slot.classSessionId || undefined,
        // hz:79185340:D6 (Codex código r2 H3): la hora de la clase que vio la clienta; si recepción la movió, 409 CLASS_TIME_CHANGED.
        ...(slot.classSessionId ? { expectedStartsAt: slot.startsAt } : {}),
        spotIds: spots.length > 0 ? spots : undefined,
        specialRequests: data.specialRequests || undefined,
        creditItemBalanceId: creditBalanceId || undefined,
        creditItemBalanceIds: creditBalanceIds,
        modifierSelections: selectedModifiers.value.length > 0 ? selectedModifiers.value : undefined,
        // hz:cf6cbc51:D1: el «A pagar hoy» que vio; si el SERVIDOR ya calcula otro, no guarda y contesta 409.
        // Sin cotización manda 0, el «—» que vio (hz:0e9fdf20:D4): si sí había que pagar hoy, el 409 se lo enseña antes de pagar.
        // Una mesa no manda lo de la cita: su resumen no lo enseña.
        ...(!slot.classSessionId && !creditBalanceId && !creditBalanceIds?.length ? {
          aPagarHoyEsperado: cobro?.aPagarHoy ?? 0,
          ...(cobro && !esMesa ? { aPagarEnLaCitaEsperado: cobro.aPagarEnLaCita } : {}),
        } : {}),
        // Una clase que se paga con tarjeta manda el precio que leyó en el botón (con los precios escondidos, nada); una que decía
        // «Pagas en el estudio» o «Clase sin costo», 0: si ya se paga en línea, el 409 se lo enseña antes de ir a pagar.
        ...(clase?.comoSePago.pagaCon === 'estudio' || clase?.comoSePago.pagaCon === 'gratis' ? { aPagarHoyEsperado: 0 }
          : clase?.comoSePago.pagaCon === 'tarjeta' && clase.comoSePago.precio != null
          ? { aPagarHoyEsperado: Math.round(clase.comoSePago.precio * 100) / 100 }
          : {}),
        // Compatibilidad r1 #1: esta página cobra por servicio aunque no haya podido cotizar; sin la marca, el SERVIDOR la tomaría
        // por la página publicada y le aplicaría la regla vieja (sólo el primer servicio).
        ...(!clase ? { cobroPorServicio: true as const } : {}),
        // D7: si no supo si su apartado quedó, lo dice aparte: el SERVIDOR lo usa si existe y si no, sigue sin él.
        ...(numero === slotHoldToken.value && numero !== apartadoSinConfirmar.current ? { holdId: numero } : { holdIdSinConfirmar: numero }),
        successUrl,
        cancelUrl,
      }, (clase
        // Ola final W6: una clase sale con el token de la sesión de ESTE estudio (o ninguno, de invitada).
        ? cuentaDelEstudio(props.venue)?.token
        : sesion) ?? undefined /* Bearer token stamps customerId server-side */)
      numeroSinApartado.current = null // la siguiente reserva es otra, aunque sea a la misma hora
      enDuda.current = null
      // Task 13 (r5 #5): la cuenta del estudio cambió entre el toque y la respuesta: esa reserva no se enseña ni se manda a pagar
      // a quien está ahora frente a la página. Que el sitio haya quitado el recuadro no cambia de quién es (hz:dfe25992:D39).
      if (clase?.intento && cuentaDelEstudio(clase.intento.slug)?.identidad !== clase.intento.identidad) {
        ponerRevision(clase, 'cambio-de-cuenta')
        return
      }
      // Upfront-payment-required path: server pre-created the reservation in PENDING
      // and minted a Stripe Checkout session. Hand off to Stripe; the webhook will
      // flip the reservation to CONFIRMED on payment success.
      if (result.checkoutUrl) {
        savePendingReservation(props.venue, { ...result, ref: returnRef })
        mandadaAPagar.current = { venue: props.venue, cancelSecret: result.cancelSecret, confirmationCode: result.confirmationCode, ref: returnRef, pedido, enPantalla, importe, liga: result.checkoutUrl }
        pagarLaMandada(result.checkoutUrl)
        seFueAPagar = true
        return
      }
      slotHoldToken.value = null
      slotHoldExpiresAt.value = null
      setHoldReleaseFailed(false)
      pendingHoldReleaseActionRef.current = null
      setGuestDraft(null)
      if (clase) {
        setNotaDeClase('')
        const s = slot as PublicClassSessionSlot
        claseLista.value = {
          slug: props.venue, confirmationCode: result.confirmationCode, pedido: clase,
          clase: s.productName || productName || '', coach: nombreDelCoach(s),
          startsAt: result.startsAt || s.startsAt, endsAt: result.endsAt || s.endsAt,
        }
      }
      bookingResult.value = mesa ? { ...result, partySize: data.partySize } : result
      step.value = config.confirmStep
      setShowCreditSelector(false)
      setPendingFormData(null)
      dispatchEvent('avoqado:confirmed', {
        confirmationCode: result.confirmationCode,
        startsAt: result.startsAt,
        endsAt: result.endsAt,
        productName,
      })
    } catch (err: any) {
      if (!sigueAqui()) return // ya no hay quien lo lea: al terminar se suelta su hora
      // Sin respuesta no se sabe; eso lo aclara un 409 (el SERVIDOR busca antes si ya quedó), no un «mucho movimiento» ni una sesión cerrada.
      const incierto = !clase && esResultadoIncierto(err) && err?.data?.code !== 'APPOINTMENT_BUSY_RETRY'
      if (incierto) enDuda.current = { slot, data, creditos: creditPayload, cobro, cuenta: noSabeSiQuedo() ? enDuda.current!.cuenta : customerInfo.value }
      else if (err?.status === 409) enDuda.current = null
      if (cambioLaCita(err)) {
        // Otro aviso pudo llegar mientras ésta contestaba; si cambió de negocio, ya no es de esta página.
        if (turno === turnoDeCatalogo.current) catalogoYaNoVale()
        if (catalogoViejo.value && enSuCita()) void renovarCatalogo(data)
      } else if (clase && err?.data?.code === 'APPOINTMENT_AMOUNT_CHANGED') {
        // hz:0e9fdf20:D4: no se apartó nada. Ve el precio nuevo en el botón y en la frase, y sólo paga si lo vuelve a tocar.
        await releerNegocio.current(true)
        setClaseConPrecioNuevo(clase.classSessionId)
      } else if (err?.data?.code === 'APPOINTMENT_AMOUNT_CHANGED' || err?.data?.code === 'APPOINTMENT_BUSY_RETRY') {
        // hz:cf6cbc51:D1 y D2: la cita NO se guardó y su horario sigue apartado. Cambió lo que se paga (se vuelve a cotizar lo que
        // está elegido ahora) o hubo mucho movimiento: se dice en el idioma de la página (el aviso que se queda, D687) y la clienta
        // vuelve a tocar el botón. Nunca «horario ocupado». (El 503 de «mucho movimiento» también llega aquí por su código.)
        const seats = bookingSeatCount(data)
        const boton = showCreditSelector && typeof creditPayload === 'string'
          ? (seats > 1 ? t('creditPacks.useN', { count: seats }) : t('creditPacks.useCredit'))
          : t('summary.reserveAppointment')
        if (err.data.code === 'APPOINTMENT_AMOUNT_CHANGED') {
          setCobroPorVer(true)
          setRecotizar(n => n + 1)
          setSubmissionError(t('errors.appointmentAmountChanged', { reserva: reservaDe(t, ['APPOINTMENTS_SERVICE']), boton }))
        } else setSubmissionError(t('errors.appointmentBusyRetry', { boton }))
        expireAfterError = holdHasExpired()
      } else if (err?.data?.code === 'CUSTOMER_APPROVAL_PENDING' || err?.data?.code === 'CUSTOMER_APPROVAL_REJECTED') {
        // 🔴 Fase 1 — el negocio decidió mientras esta persona estaba a media reserva. El
        // estado que traía de su inicio de sesión ya es viejo: se corrige con lo que acaba de
        // decir el server, y así la pantalla explicativa aparece en vez de un toast que se va
        // solo y la deja mirando un formulario que nunca va a funcionar.
        const rejected = err.data.code === 'CUSTOMER_APPROVAL_REJECTED'
        bookingAccess.value = {
          status: rejected ? 'REJECTED' : 'PENDING',
          canCreateReservation: false,
          blockedBy: 'APPROVAL',
        }
        step.value = config.formStep
      } else if (err?.status === 401) {
        // W1 (alcance A): la sesión de esta pestaña dejó de valer (salió en otra, venció o la revocaron). `request` ya la dejó sin
        // sesión; aquí no se reintenta con la vieja ni se pinta rojo: el formulario, el horario y lo escrito se quedan.
        // Task 12: en clases se entra otra vez en la ventanita, encima de la clase (nunca «Mi cuenta»); cerrarla deja seguir sin
        // cuenta, salvo en una clase que sólo se paga con paquete.
        if (flowType.value === 'classes') {
          abrirEntrar({
            aviso: t(selectedProduct.value?.requireCreditForBooking ? 'entrar.sesionCerrada' : 'entrar.sesionCerradaSigue'),
          })
        } else showToast(t('entrar.sesionCerradaSigue'))
        expireAfterError = holdHasExpired()
      } else if (
        flowType.value === 'classes' &&
        (err?.data?.code === 'CREDIT_PACK_AFTER_EXPIRY' || err?.data?.code === 'CREDIT_UNLIMITED_AFTER_EXPIRY' ||
          err?.data?.code === 'CLASS_TIME_CHANGED' || err?.data?.code === 'CLASS_DATE_CLOSED')
      ) {
        // hz:cc60a312:D1 (Codex código r1 #4): el estudio movió la clase a después de que vence su paquete. La pantalla traía la hora
        // vieja: se vuelve al horario (la clase sale con su hora nueva) con el porqué, en vez de repetir el mismo canje.
        // hz:79185340:D6 (Codex código r2 H3): igual si el SERVIDOR dice que recepción la movió de hora (409, no se reservó nada); va
        // antes del 409 de clase, que lo tomaría por «alguien tomó tu lugar».
        setShowCreditSelector(false)
        setShowPaymentSelector(false)
        setPendingFormData(null)
        setClassDetailActive(false)
        selectedSlot.value = null
        selectedSpotIds.value = []
        selectedProduct.value = null
        setSeatPickerActive(false)
        step.value = config.timeStep
        showToast(err.data.message ?? t('errors.generic'), 'error')
      } else if (err.status === 409 && flowType.value === 'classes' && slot.classSessionId) {
        numeroSinApartado.current = null
        await resolverConflictoDeClase(err, slot as PublicClassSessionSlot, lugaresMandados)
      } else if (err.status === 409) {
        numeroSinApartado.current = null
        const continueAfterSlotConflict = () => {
          showToast(t('errors.slotTaken'), 'error')
          selectedSlot.value = null
          void fetchSlots()
          step.value = config.timeStep
          setShowCreditSelector(false)
          setPendingFormData(null)
        }
        if (!(await releaseHoldBefore(continueAfterSlotConflict))) return
        continueAfterSlotConflict()
      } else if (clase && esResultadoIncierto(err)) {
        // Task 13: sin red, tope o 5xx al confirmar: la reserva (y el canje) pudo quedar. Primero se revisa; mientras, el candado
        // sigue puesto y no hay botones.
        await trasUnResultadoIncierto(clase)
      } else {
        setSubmissionError(incierto ? null : (err.data?.message ?? t('errors.generic')))
        if (incierto) { setShowCreditSelector(false); setShowPaymentSelector(false) } // de vuelta al formulario: se repite tal cual
        if (clase) refrescarMisClases.current() // hz:cf6cbc51:D5: su saldo pudo gastarse en otro celular; no se le ofrece lo que ya no tiene
        expireAfterError = holdHasExpired()
      }
    } finally {
      terminoDeMandar(seFueAPagar) // si se fue, sigue ocupado hasta que la página de pago abra, o 10 s (D2)
      if (expireAfterError) await expireSelectedSlot()
    }
  }

  /** ¿La revisión (o la respuesta) sigue siendo de este estudio, esta cuenta y este `<avoqado-booking>`? (r5 #5) */
  function sigueSiendoEl(i: Intento): boolean {
    return montado.current && negocioVisto.current === i.slug && instanciaViva.current === i.instancia
      && cuentaDelEstudio(i.slug)?.identidad === i.identidad
  }

  function ponerRevision(pedido: PedidoDeClase, estado: EstadoDeLaRevision, reserva?: ReservaPropia) {
    if (!montado.current) return
    const r: RevisionDeClase = reserva ? { estado, pedido, reserva } : { estado, pedido }
    revisionRef.current = r
    setRevision(r)
  }

  /** Error de red o 5xx al confirmar una clase: la invitada no tiene cuenta que leer; con cuenta, se revisa si quedó. */
  async function trasUnResultadoIncierto(p: PedidoDeClase) {
    if (!p.intento) return ponerRevision(p, 'invitada') // hz:0f02ba7c:D5: puede intentar sin miedo: su número la reconoce
    if (!sigueSiendoEl(p.intento)) return ponerRevision(p, 'cambio-de-cuenta')
    if (!p.leer) return ponerRevision(p, 'no-disponible')
    ponerRevision(p, 'revisando')
    await revisarElPedido(p)
  }

  /**
   * Dos lecturas de sus reservas (`revisarSiQuedo`). Si apareció la de este envío, se lee la reserva para saber cómo quedó (pagada,
   * por pagar o por aprobar); si la cuenta cambió en cualquier punto, no se enseña nada.
   */
  async function revisarElPedido(p: PedidoDeClase) {
    const intento = p.intento!
    const turno = turnoRevision.current
    const r = await revisarSiQuedo({ intento, leer: p.leer!, sigueSiendoEl: () => sigueSiendoEl(intento) })
    if (turno !== turnoRevision.current) return
    if (r.estado !== 'quedo') return ponerRevision(p, r.estado)
    let detalle: PublicReservationDetail | null = null
    try {
      detalle = await api.getReservation(intento.slug, r.reserva.cancelSecret)
    } catch {
      /* sin el detalle se enseña con lo de la lista, que ya dice cómo quedó */
    }
    if (turno !== turnoRevision.current) return
    if (!sigueSiendoEl(intento)) return ponerRevision(p, 'cambio-de-cuenta')
    const vivo = (x: string | undefined): x is 'PENDING' | 'CONFIRMED' | 'CHECKED_IN' =>
      x === 'PENDING' || x === 'CONFIRMED' || x === 'CHECKED_IN'
    const status = vivo(detalle?.status) ? detalle!.status : r.reserva.status
    const deposito = detalle && vivo(detalle.status) ? detalle.depositStatus : r.reserva.depositStatus
    // Primero su pago: RECEPCIÓN pudo confirmarla o registrar su llegada, y todavía le falta pagar (hz:0f02ba7c:D5).
    const estado: EstadoDeLaRevision = deposito === 'PENDING' ? 'quedo-falta-pagar' : status !== 'PENDING' ? 'quedo' : 'quedo-por-aprobar'
    if (estado !== 'quedo-falta-pagar') numeroSinApartado.current = null // ya se sabe que quedó: la siguiente es otra
    ponerRevision(p, estado, r.reserva)
    setNotaDeClase('')
    // Como una reserva que respondió: la página se entera (salvo la que falta pagar, que es como irse a Stripe).
    if (estado !== 'quedo-falta-pagar') {
      dispatchEvent('avoqado:confirmed', {
        confirmationCode: r.reserva.confirmationCode,
        startsAt: detalle?.startsAt ?? selectedSlot.value?.startsAt,
        endsAt: detalle?.endsAt ?? selectedSlot.value?.endsAt,
        productName: selectedProduct.value?.name,
      })
    }
  }

  /** «Revisar de nuevo» (sin red): pregunta otra vez con el MISMO intento; nunca vuelve a reservar. */
  async function revisarDeNuevo() {
    const p = revisionRef.current?.pedido
    if (!p?.intento || !p.leer || reservationSubmittingRef.current || confirmandoRef.current) return
    empiezaAMandar()
    isLoading.value = true
    try {
      if (!sigueSiendoEl(p.intento)) return ponerRevision(p, 'cambio-de-cuenta')
      ponerRevision(p, 'revisando')
      await revisarElPedido(p)
    } finally {
      terminoDeMandar()
    }
  }

  /** «Intentar de nuevo», o «Pagar» si ya quedó: manda otra vez el MISMO pedido con su número, sólo con su toque. Si ya es otra cuenta, no. */
  async function intentarDeNuevo() {
    const p = revisionRef.current?.pedido
    if (!p || reservationSubmittingRef.current || confirmandoRef.current) return
    if (p.intento && !sigueSiendoEl(p.intento)) return ponerRevision(p, 'cambio-de-cuenta')
    const pr = misClases.paraRevisar
    const nuevo: PedidoDeClase = p.intento
      ? { ...p, leer: pr && pr.identidad === p.intento.identidad ? pr.leer : null }
      : p
    confirmandoRef.current = true
    try {
      turnoRevision.current++
      revisionRef.current = null
      setRevision(null)
      await submitReservation(p.datos, p.balanceId ?? undefined, nuevo)
    } finally {
      confirmandoRef.current = false
    }
  }

  /**
   * hz:58b8415a:D2: el servicio de una cita de UN servicio (el SERVIDOR le exige su crédito). Una cita de varios servicios se queda como
   * antes (`null`): es de hz:58b8415a:D1 (founder, 9-dic: «que después no sea un backfire»).
   */
  function servicioUnicoDeLaCita(): Product | null {
    if (flowType.value !== 'appointments' || selectedProducts.value.length > 1) return null
    return selectedProduct.value ?? null
  }

  /** Number of credits this booking will consume (1 per seat, fallback partySize, default 1). */
  function bookingSeatCount(data: GuestFormData): number {
    const spots = selectedSpotIds.value
    if (spots.length > 0) return spots.length
    if (data.partySize && data.partySize > 0) return data.partySize
    return 1
  }

  async function handleFormSubmit(data: GuestFormData) {
    // Square /appointments inline picker short-circuit: if the customer
    // already chose how they want to pay on the form screen, skip the
    // credit-check round trip and submit directly. Cash for "Pagar al
    // llegar" → no balance ID; credits → pass the chosen balance through.
    // hz:dfe25992:D9: si después cambió a un servicio que sólo se paga con paquete, ese «con dinero» ya no vale: se le ofrece su crédito.
    if (inlinePayment && !(inlinePayment.kind === 'cash' && servicioUnicoDeLaCita()?.requireCreditForBooking)) {
      if (inlinePayment.kind === 'credits') {
        // Multi-service: send all per-product balance IDs so the server can
        // redeem from each in one transaction. Single-service keeps the
        // legacy single-balance shape for back-compat with class redemption.
        const balanceIds = Object.values(inlinePayment.balanceIdsByProduct)
        if (balanceIds.length > 1) {
          await submitReservation(data, balanceIds)
        } else {
          await submitReservation(data, inlinePayment.creditBalanceId)
        }
      } else {
        await submitReservation(data)
      }
      return
    }

    // Check if customer has credits for the selected product
    const productId = selectedProduct.value?.id
    const requiresCredit = selectedProduct.value?.requireCreditForBooking === true
    const cashPrice = selectedProduct.value?.price ?? 0
    const upfrontPolicy = selectedProduct.value?.upfrontPolicy
    const seats = bookingSeatCount(data)
    const slotPedido = selectedSlot.value

    // Fase 0.B: credits are account data. Only a logged-in customer can see or
    // spend them — the server answers 401 CUSTOMER_AUTH_REQUIRED otherwise, and
    // a guest booking with a balanceId is rejected BEFORE anything is created.
    const sessionToken = customerToken.value
    // hz:99e19f75:D2: si el servicio por el que se pregunta es gratis, no se le ofrece gastar una sesión en él (la clase gratis ya lo
    // hacía). En una cita con otro servicio de paga se paga al llegar: el SERVIDOR aplicaría la sesión al primero, o sea al gratis.
    const gratis = selectedProduct.value?.price != null && Number(selectedProduct.value.price) === 0
    const algunoExigePaquete = requiresCredit || selectedProducts.value.some(p => p.requireCreditForBooking === true)
    if (productId && sessionToken && (!gratis || algunoExigePaquete)) {
      // Si mientras tanto dejó este formulario («Mi cuenta», «Atrás»), ese toque ya no reserva: al volver, el que ve es otro.
      const form = guestDraftReader.current, toque = ultimoToque.current, yaLoDejo = () => guestDraftReader.current !== form || ultimoToque.current !== toque
      setConsulta({ form })
      try {
        const credits = await api.getCustomerCredits(
          props.venue,
          {
            seats,
            productId,
            // hz:58b8415a:D2: con el horario (o la clase), cada saldo trae el veredicto del SERVIDOR para esta reserva.
            // La cita de varios servicios sigue como antes, sin veredicto (Codex r3 #1; es de hz:58b8415a:D1).
            startsAt: selectedProducts.value.length > 1 ? undefined : slotPedido?.startsAt,
            classSessionId: slotPedido?.classSessionId || undefined,
          },
          sessionToken,
        ).finally(() => setConsulta(c => (c?.form === form ? null : c)))
        if (yaLoDejo()) return
        customerCredits.value = credits


        // Any matching balance with the right product?
        const matching = credits.purchases
          .filter(p => p.status === 'ACTIVE')
          .flatMap(p => p.itemBalances)
          .filter(b => cubreLaClase(b, productId) && b.remainingQuantity > 0)

        const hasAnyCredits = matching.length > 0

        if (hasAnyCredits) {
          // Phase 3 hybrid path: when product accepts BOTH cash and credits AND
          // customer has matching credits, show the policy-aware PaymentSelector
          // so they can choose explicitly. Otherwise fall back to the legacy
          // CreditSelector (which is purpose-built for credit-required products).
          const isHybrid = !requiresCredit && cashPrice > 0 && !!upfrontPolicy
          setPendingFormData(data)
          if (isHybrid) {
            setShowPaymentSelector(true)
          } else {
            setShowCreditSelector(true)
          }
          return
        }

        // No matching credits at all — block if required, show buy prompt
        if (requiresCredit) {
          setPendingFormData(data)
          setShowNoCreditsBuyPrompt(true)
          return
        }
      } catch (err: any) {
        if (yaLoDejo()) return
        // 403 PLAN_REQUIRED: the venue's plan doesn't include online
        // reservations — show the server message instead of silently
        // falling through to the no-credits logic.
        if (err?.status === 403 || err?.data?.code === 'PLAN_REQUIRED') {
          showToast(err.data?.message ?? t('errors.generic'), 'error')
          return
        }
        // W1: la sesión de la página cambió mientras se consultaban los créditos (entró o salió aquí): se confirma otra vez.
        if (err?.data?.code === 'CUSTOMER_SESSION_CHANGED') {
          showToast(err.data.message)
          return
        }
        // Session expired / invalid mid-flow: the server said who we are is
        // not trusted anymore. Drop it and ask to sign in again — never fall
        // through to a guest booking the customer didn't intend.
        if (err?.status === 401) {
          // W1: «sin sesión» con calma (sin rojo): para usar sus créditos, que entre otra vez.
          clearCustomerSession(props.venue, err.enviado ?? sessionToken)
          // Task 12: en clases, en la ventanita encima de la clase (el aviso va dentro: un toast quedaría debajo del velo).
          if (flowType.value === 'classes') {
            abrirEntrar({ aviso: t('entrar.sesionCerrada') })
            return
          }
          showToast(t('creditPacks.loginToUseCredits'))
          showPortal.value = true
          return
        }
        // No credits found or error
        if (requiresCredit) {
          setPendingFormData(data)
          setShowNoCreditsBuyPrompt(true)
          return
        }
      }
    } else if (requiresCredit) {
      // Guest on a credits-only product: say it and open sign-in — the
      // capability is not hidden, it's explained (activación rule).
      // Task 12: en clases, «Entra para reservar» encima de la clase (sólo se llega aquí si la sesión se perdió en el camino).
      if (flowType.value === 'classes') {
        abrirEntrar()
        return
      }
      showToast(t('creditPacks.loginToUseCredits'), 'error')
      showPortal.value = true
      return
    }

    // No credits available — submit directly
    await submitReservation(data)
  }

  // Diseño 27-nov (portada): la identidad del negocio (sólo en la página propia) y «Clases | Citas» van arriba de la ENTRADA
  // de cada flujo: el horario de clases, o el primer paso de citas (servicio, profesional, o día y hora si hay un servicio).
  const puedeEscribir = info.chat?.canMessage !== false // como el botón flotante: sin el dato (SERVIDOR viejo), se enseña
  // Task 11: el detalle de la clase dice si su paquete la paga y la política real del SERVIDOR (sin ella, ninguna línea).
  const politicaDeLaClase = (slot: PublicClassSessionSlot, opciones: OpcionDePaquete[], product: Product | null): string | null => {
    // Con qué pagaría esta reserva: su paquete (el default), o sin él lo que dice la clase (una que exige paquete se paga con
    // uno). Con tarjeta, en el estudio o gratis la línea sólo dice hasta cuándo se cancela en línea: nunca promete de más.
    const pagaCon = opciones[0]
      ? (opciones[0].ilimitado ? 'ilimitado' : 'paquete')
      : product?.requireCreditForBooking
        ? 'paquete'
        : product ? pagoDeLaClase(product, info.canCharge) : 'estudio'
    try {
      return lineaDePolitica(t, info.cancellationPolicy, {
        startsAt: slot.startsAt, timeZone: info.timezone, pagaCon, sesiones: 1, locale: props.locale,
        ahora: Date.now(),
      })
    } catch {
      return null // una fecha o zona que no se lee: sin línea antes que una línea equivocada
    }
  }
  const slotDelDetalle = classDetailActive && selectedSlot.value ? (selectedSlot.value as PublicClassSessionSlot) : null
  const opcionesDelDetalle = slotDelDetalle ? misClases.opcionesDe(slotDelDetalle) : []
  const politicaDelDetalle = slotDelDetalle
    ? politicaDeLaClase(slotDelDetalle, opcionesDelDetalle, info.products.find(p => p.id === slotDelDetalle.productId) ?? null)
    : null
  /** «Reservar» (o «Reservar otro lugar para alguien», con el `classSessionId` de ESA clase): al mapa o al formulario. */
  const seguirDesdeElDetalle = (otroLugar: string | null) => {
    otroLugarEnLaClase.value = otroLugar
    quienPidioOtroLugar.current = misClases.cuenta?.identidad ?? null
    setClassDetailActive(false)
    const ahora = getStepConfig(hasServiceStep.value, hasStaffStep.value) // si entró a su cuenta, los pasos pudieron recorrerse mientras
    if (selectedProduct.value?.layoutConfig) {
      setSeatPickerActive(true)
      step.value = ahora.timeStep
    } else {
      step.value = ahora.formStep
    }
  }
  /** «Reservar» del detalle. Sin sesión, una clase que sólo se paga con paquete pide entrar primero: en la ventanita, no en «Mi cuenta». */
  const reservarDesdeElDetalle = () => {
    if (selectedProduct.value?.requireCreditForBooking && !customerToken.value) {
      abrirEntrar({ seguir: () => seguirDesdeElDetalle(null) })
      return
    }
    seguirDesdeElDetalle(null)
  }
  // Sin sesión, en una clase que también se paga con un paquete de venta: «¿Ya tienes paquete? Entra para usarlo» en el formulario.
  const productoDeLaClase = flowType.value === 'classes' ? selectedProduct.value : null
  const ofreceEntrarConPaquete = Boolean(
    productoDeLaClase && !customerToken.value && !productoDeLaClase.requireCreditForBooking && (productoDeLaClase.price ?? 0) > 0
      && creditPacks.value.some(pack => pack.items?.some(item => cubreLaClase(item, productoDeLaClase.id))),
  )
  // Task 13: «Confirma tu reserva» de la clase elegida.
  const claseAConfirmar = enConfirmacionDeClase && selectedSlot.value?.classSessionId && selectedProduct.value
    ? { slot: selectedSlot.value as PublicClassSessionSlot, producto: selectedProduct.value }
    : null
  // hz:58b8415a:D2: en una cita de un servicio, los paquetes en venta que la pagan (su servicio, sus personas, su horario); en la de
  // varios servicios, como antes (sólo por fecha).
  const productoCita = servicioUnicoDeLaCita()
  const lugaresCita = pendingFormData ? bookingSeatCount(pendingFormData) : Math.max(selectedSpotIds.value.length, 1)
  const paquetesParaLaCita = !productoCita
    ? creditPacks.value.filter(p => !slotStartsAt || alcanzaLaClase(p, slotStartsAt))
    : (paquetesDelServidor ?? creditPacks.value).filter(p =>
      paqueteSirveParaLaReserva(p, { productId: productoCita.id, seats: lugaresCita, startsAt: slotStartsAt }))
  // hz:cc60a312:D1 (Codex código r4 #1): sólo se ofrecen los paquetes en venta que siguen vigentes cuando empieza esta clase.
  // hz:58b8415a:D2 (Codex r2 #5, r3 #3, r4 #1): y que traigan ESTA clase y alcancen sus lugares en un solo paquete (el canje no junta
  // dos saldos; un Ilimitado no paga 2).
  const lugaresClase = Math.max(selectedSpotIds.value.length, 1)
  const paquetesQueAlcanzan = claseAConfirmar
    ? creditPacks.value.filter(p =>
      paqueteSirveParaLaReserva(p, { productId: claseAConfirmar.slot.productId, seats: lugaresClase, startsAt: claseAConfirmar.slot.startsAt }))
    : creditPacks.value
  // hz:58b8415a:D2 (Codex r3 #2): «vencen antes de este horario» sólo si hay paquetes de ESE servicio que pagarían otro horario.
  const hayDeEseServicio = (productId: string, seats: number, lista = creditPacks.value) =>
    lista.some(p => paqueteSirveParaLaReserva(p, { productId, seats, startsAt: null }))
  const planDeLaClase = (slot: PublicClassSessionSlot, producto: Product): PlanDeLaConfirmacion => {
    const tz = info.timezone
    const n = Math.max(selectedSpotIds.value.length, 1)
    const cuenta = misClases.cuenta
    // Controlador (Task 11): «Otro lugar en esta clase» sólo si la cuenta de AHORA tiene reserva en ESA clase (la marca no sabe de
    // quién es). El Ilimitado es personal: ese otro lugar no lo paga.
    const otroLugar = esOtroLugarEnLaClase() && !!misClases.reservaDe(slot)
    const exigePaquete = producto.requireCreditForBooking === true
    // Una clase gratis no gasta una sesión del paquete (salvo que el estudio la haya puesto «sólo con paquete»).
    const usaPaquetes = !!cuenta && (exigePaquete || Number(producto.price ?? 0) > 0)
    const todas = usaPaquetes ? misClases.opcionesDe(slot, n) : []
    const opciones = otroLugar ? todas.filter(o => !o.ilimitado) : todas
    const sinPaquete = exigePaquete ? null : pagoDeLaClase(producto, info.canCharge)
    // Sin paquete, la clase se paga con tarjeta en línea o en el estudio: con paquete, «Cambiar» ofrece esa otra forma (fix r1 #3,
    // como hoy `PaymentSelector`). El default sigue siendo el paquete que vence primero.
    const pagaSinPaquete = sinPaquete === 'tarjeta' || sinPaquete === 'estudio'
    const suya = eleccion && eleccion.classSessionId === slot.classSessionId ? eleccion.balanceId : undefined
    // Lo que eligió con «Cambiar» sólo vale si sigue siendo una forma de pagar ESTA reserva; si no, el default.
    const valeLaSuya = suya !== undefined && (suya === null ? pagaSinPaquete : opciones.some(o => o.balanceId === suya))
    const elegida: string | null = valeLaSuya ? (suya as string | null) : (opciones[0]?.balanceId ?? null)
    const opcion = opciones.find(o => o.balanceId === elegida) ?? null
    // Fix r1 #2: también espera la lectura de sus reservas de la ventana. Sin ella `antes` saldría vacío (una respuesta perdida
    // podría «encontrar» una reserva que ya tenía) y se ofrecería un Ilimitado ya usado en esa clase. Si la lectura FALLÓ, se deja
    // confirmar (la revisión se cuida sola, ver `trasUnResultadoIncierto`).
    const cargando = !!cuenta && (!misClases.saldoListo || misClases.reservasLeidas === 'esperando')
    // Ola final W7: si la lectura de su saldo falló, no se le ofrece pagar con tarjeta (podría tener paquete) hasta leerlo.
    const sinSaldo = !!cuenta && usaPaquetes && misClases.saldoFallo
    const unitario = producto.price != null ? Number(producto.price) : null
    // Cuando el Ilimitado no se ofrece (vence antes, ya lo usó en esta clase, o es otro lugar), se dice por qué, como hoy.
    let avisoIlimitado: string | null = null
    if (usaPaquetes && !cargando && opciones.length === 0) {
      for (const compra of misClases.creditos?.purchases ?? []) {
        if (compra.status !== 'ACTIVE') continue
        // hz:cc60a312:D1: también un paquete normal que vence antes de esta clase dice por qué (no «Compra un paquete»).
        const b = compra.itemBalances.find(x => cubreLaClase(x, slot.productId) && (x.unlimited || noLoPaga({ ...x, expiresAt: compra.expiresAt ?? null }, n, slot.startsAt)) && x.remainingQuantity > 0)
        if (b) { avisoIlimitado = avisoDelPaquete(t, { ...b, expiresAt: compra.expiresAt ?? null }, slot.startsAt, info.timezone); break }
      }
    }
    const pagaCon = opcion ? (opcion.ilimitado ? 'ilimitado' : 'paquete') : (sinPaquete ?? 'paquete')
    let politica: string | null = null
    try {
      politica = lineaDePolitica(t, info.cancellationPolicy, {
        startsAt: slot.startsAt, timeZone: tz, pagaCon, sesiones: n, locale: props.locale, ahora: Date.now(),
      })
    } catch {
      politica = null // una fecha o zona que no se lee: sin línea antes que una línea equivocada
    }
    return {
      opciones,
      elegida,
      pago: opcion ? 'paquete' : (sinPaquete ?? 'paquete'),
      aceptaTarjeta: sinPaquete === 'tarjeta' && opciones.length > 0,
      aceptaEstudio: sinPaquete === 'estudio' && opciones.length > 0,
      cargando,
      sinSaldo,
      sinComoPagar: !opcion && sinPaquete === null,
      precio: unitario != null && branding.value.showPrices !== false ? unitario * n : null,
      avisoIlimitado,
      politica,
      // El número que se enseña es la etiqueta del lugar en el mapa de ESTA clase.
      lugares: selectedSpotIds.value.map(id => producto.layoutConfig?.spots.find(sp => sp.id === id)?.label ?? id),
      otroLugar,
      tz,
    }
  }
  const plan = claseAConfirmar ? planDeLaClase(claseAConfirmar.slot, claseAConfirmar.producto) : null
  // hz:0e9fdf20:D4: junto a los dos botones que cobran en línea; `null` = precios escondidos.
  const loQuePuedePerder = (monto: number | null) =>
    lineaDelDeposito(t, horasDelDeposito(info.cancellationPolicy), monto === null ? null : precio(monto, 'MXN', props.locale))
  planDeConfirmacion.current = plan
  creditoElegido.current = plan?.elegida ?? (inlinePayment?.kind === 'credits' ? inlinePayment.balanceIdsByProduct : null)
  const avisoRojo = plan && claseAConfirmar?.slot.classSessionId === claseConPrecioNuevo
    ? t('errors.appointmentAmountChanged', { reserva: reservaDe(t, ['CLASS']), boton: botonDeLaClase(t, plan.pago, plan.precio) })
    : avisoDelEnvio
  // Task 14: la reserva de clase que respondió es la que se enseña (de este negocio y con el mismo código); si no, la de siempre.
  const claseListaVisible = claseLista.value?.slug === props.venue
    && claseLista.value.confirmationCode === bookingResult.value?.confirmationCode ? claseLista.value : null

  /** El toque en «Confirmar reserva» (o «Pagar $X»): el formulario valida sus datos y, si están bien, `confirmarClase`. */
  const alConfirmarLaClase = () => {
    if (confirmandoRef.current || reservationSubmittingRef.current) return
    formSubmitFn?.()
  }
  /**
   * Manda la reserva de la clase con la forma de pago que se ve (el paquete elegido o ninguno). El intento se fija aquí, ANTES del
   * POST (r5 #5): cuenta, estudio e instancia. Sin lectura extra: sale al tocar.
   */
  async function confirmarClase(data: GuestFormData) {
    const p = planDeConfirmacion.current
    const slot = selectedSlot.value
    if (!p || !slot?.classSessionId || p.cargando || p.sinSaldo || confirmandoRef.current || reservationSubmittingRef.current) return
    if (p.sinComoPagar) {
      // Sólo se paga con paquete y no tiene: sin sesión, que entre (Task 12); con sesión ya se le enseña la compra de paquete.
      if (!cuentaDelEstudio(props.venue)) abrirEntrar()
      return
    }
    const datos: GuestFormData = { ...data, specialRequests: notaDeClase.trim() || undefined }
    const opcion = p.opciones.find(o => o.balanceId === p.elegida) ?? null
    // Ola final W6: «con cuenta» es la sesión de ESTE estudio en la página, nunca las señales compartidas (que con dos widgets
    // pueden ser de otro estudio); el POST sale con su token (`submitReservation`).
    const cuenta = cuentaDelEstudio(props.venue)
    const pr = misClases.paraRevisar
    const intento: Intento | null = cuenta
      ? { slug: props.venue, identidad: cuenta.identidad, instancia: misClases.instancia }
      : null
    const pedido: PedidoDeClase = {
      slug: props.venue,
      classSessionId: slot.classSessionId,
      datos,
      balanceId: p.elegida,
      intento,
      leer: intento && cuenta && pr && pr.identidad === cuenta.identidad ? pr.leer : null,
      lugares: p.lugares,
      comoSePago: {
        pagaCon: opcion ? (opcion.ilimitado ? 'ilimitado' : 'paquete') : p.pago,
        sesiones: Math.max(selectedSpotIds.value.length, 1),
        soloEstaClase: opcion ? opcion.soloEstaClase : null,
        sonClases: opcion?.sonClases,
        precio: p.precio,
      },
    }
    confirmandoRef.current = true
    try {
      await submitReservation(datos, p.elegida ?? undefined, pedido)
    } finally {
      confirmandoRef.current = false
    }
  }

  /** «Lagree · jueves 8 · 15:00» de la clase elegida (la ventanita y el mapa). */
  const contextoDeLaElegida = (): string => {
    const slot = selectedSlot.value as PublicClassSessionSlot | null
    if (!slot) return ''
    const nombre = slot.productName || selectedProduct.value?.name || ''
    return contextoDeLaClase(nombre, slot.startsAt, info.timezone, idiomaDe(t))
  }
  // En un recuadro cada servicio se va a su página: un resumen siempre vacío, con «Siguiente» en gris, sólo estorba.
  const soloSeElige = enRecuadro() && selectedProducts.value.length === 0
  // hz:dfe25992:D21: el SERVIDOR dice que no recibe mesas en línea y no hay otra cosa que reservar (tampoco clases): ni calendario ni resumen.
  const nadaQueReservar = flowType.value === 'appointments' && step.value < config.formStep && info.tableBooking === null && info.products.length === 0
  const noRecibe = <LlamaAlNegocio texto={t('landing.noBookings')} venueInfo={info} t={t} />
  // Phase 10: route the tap into the intermediate detail view instead of jumping straight to seat/form. Detail's "Reservar" button
  // picks up from here.
  const abrirClase = (slot: PublicClassSessionSlot) => {
    selectedProduct.value = info.products.find(p => p.id === slot.productId) ?? null
    selectedSlot.value = slot
    selectedSpotIds.value = []
    otroLugarEnLaClase.value = null
    setClassDetailActive(true)
  }
  const tipos = contarTipos(info)
  // El interruptor sólo existe si hay las dos cosas (y clases agendadas, diseño 18-nov). Quien pega el widget con un
  // `flow-type` fijo ya eligió: ahí no se ofrece el otro lado.
  const ofreceLasDos = tipos.clases > 0 && tipos.citas > 0 && hayClasesProximas.value !== false
    && (props.showIdentity || props.flowType === undefined || props.flowType === 'unified')
  const flujoDeLaPortada = flowType.value === 'classes' || flowType.value === 'appointments' ? flowType.value : null
  const primerPasoDeCitas = config.serviceStep || config.staffStep || config.dateStep
  const enLaEntrada = !showLanding && (
    (flujoDeLaPortada === 'classes' && step.value < config.formStep && !seatPickerActive && !classDetailActive)
    || (flujoDeLaPortada === 'appointments' && !detailViewProduct && !seatPickerActive && (
      step.value === primerPasoDeCitas
      // Con un solo servicio, el día y la hora son la misma pantalla.
      || (primerPasoDeCitas === config.dateStep && step.value === config.timeStep)
    ))
  )

  return (
    <div onClickCapture={e => { ultimoTocado = inicioDeLaPantalla; dropEarly(e, confirmadaA.current) }}>
      {/* Venue header — suppressed when the host page already shows the brand
          (e.g. book.avoqado.io's topnav). External embeds keep it. */}
      {!props.hideVenueHeader && (
      <div style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px',
        marginBottom: '28px', paddingTop: '4px',
      }}>
        {info.logo ? (
          <img
            src={info.logo}
            alt={info.name}
            style={{
              width: '56px', height: '56px', borderRadius: '14px', objectFit: 'cover',
              boxShadow: 'var(--avq-card-shadow, 0 1px 3px rgba(0,0,0,0.04))',
              border: '1px solid var(--avq-border, #e8eaed)',
            }}
          />
        ) : (
          <div style={{
            width: '56px', height: '56px', borderRadius: '14px',
            background: 'var(--avq-accent, #6366f1)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '22px', fontWeight: '700', color: '#ffffff',
            boxShadow: '0 2px 8px rgba(99,102,241,0.25)',
          }}>
            {info.name.charAt(0).toUpperCase()}
          </div>
        )}
        <h1 style={{ fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', margin: 0, letterSpacing: '-0.01em', textAlign: 'center' }}>
          {info.name}
        </h1>
        {/* My Account link */}
        <button
          type="button"
          disabled={reservationSubmittingRef.current || Boolean(expiryTransition.value)}
          onClick={() => {
            if (reservationSubmittingRef.current || expiryTransition.value) return
            if (abrirSuPagina(props.venue, '#cuenta', props.locale)) return
            showPortal.value = true
          }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: '4px',
            background: 'none', border: 'none', cursor: 'pointer',
            fontSize: '13px', fontWeight: '500',
            color: 'var(--avq-accent-letra, var(--avq-accent, #6366f1))',
            padding: 0,
          }}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
            <circle cx="12" cy="7" r="4" />
          </svg>
          {t('portal.myAccount')}
        </button>
      </div>
      )}

      {/* Antes de los avisos, para que se vean con el paso. 80 px por el encabezado fijo de la página (64). */}
      <div ref={inicioDeLaPantalla} style={{ scrollMarginTop: '80px' }} />

      {/* hz:dfe25992:D11: la cita y la clase son en persona, así que siempre se enseña la hora del negocio, sin preguntar (como
          recomienda Calendly; con «mi zona horaria», en Square llegaban una hora antes). Se dice sólo si su reloj marca otra. */}
      {!showLanding && (flowType.value === 'classes' || step.value >= config.dateStep)
        // Sin hora elegida, la del día que mira: cerca del cambio de horario de Estados Unidos no es la diferencia de hoy.
        && marcaOtraHora(info.timezone, selectedSlot.value?.startsAt ?? (selectedDate.value ? `${selectedDate.value}T18:00:00Z` : undefined)) && (
        <p style={{
          display: 'flex', alignItems: 'center', gap: '10px', margin: '0 0 16px', padding: '12px 14px', borderRadius: '12px',
          background: 'var(--avq-muted, #f3f4f6)', color: 'var(--avq-fg, #111827)', fontSize: '13px', lineHeight: 1.45,
        }}>
          <Icono nombre="reloj" />
          <span>{t('timezone.notice', { venue: info.name })}</span>
        </p>
      )}

      {/* Fase 0.B — bookingAccess: the server told us at sign-in whether this
          customer can book here (plan → public booking → approval). Say it up
          front instead of letting the customer discover a 403 at the end. The
          flow stays visible (browsing is fine); only creating is blocked. */}
      {/* 🔴 …salvo cuando el paso del formulario YA está mostrando el panel completo con
          esta misma explicación: ahí el banner sale pegado encima del panel, con dos
          redacciones distintas del mismo hecho, y se lee como si fueran dos problemas.
          Medido en pantalla (2026-08-24): "Tu cuenta está pendiente de aprobación"
          arriba y "Tu cuenta está en revisión" abajo, a 3 cm de distancia. */}
      {customerToken.value && bookingAccess.value && !bookingAccess.value.canCreateReservation && !(approvalBlocked && step.value === config.formStep) && (
        <div role="status" style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '12px', border: '1px solid var(--avq-warning-border, #fde68a)', background: 'var(--avq-warning-bg, #fffbeb)' }}>
          <span style={{ fontSize: '13px', color: 'var(--avq-warning-fg, #92400e)' }}>
            {bookingAccess.value.blockedBy === 'PLAN'
              ? t('bookingAccess.blockedPlan')
              : bookingAccess.value.blockedBy === 'PUBLIC_BOOKING_OFF'
                ? t('bookingAccess.blockedPublicBookingOff')
                : // Fase 1 — "en espera" y "rechazado" NO son lo mismo para quien lo lee: al
                  // primero hay que pedirle que espere, al segundo mandarlo con el negocio.
                  // El server manda `status` desde el principio; nadie lo leía, así que a los
                  // dos les salía el mismo texto de "pendiente de aprobación".
                  bookingAccess.value.status === 'REJECTED'
                  ? t('bookingAccess.blockedRejected')
                  : t('bookingAccess.blockedApproval')}
          </span>
        </div>
      )}

      {holdReleaseFailed && (
        <div role="alert" style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '12px', border: '1px solid var(--avq-danger-border, #fecaca)', background: 'var(--avq-danger-bg, #fef2f2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <span style={{ fontSize: '13px', color: 'var(--avq-danger-fg, #991b1b)' }}>{t('errors.holdReleaseFailed')}</span>
          <button type="button" onClick={() => {
            const retryAction = pendingHoldReleaseActionRef.current
            if (retryAction) void retryAction()
            else void releaseHold()
          }} style={{ border: 0, background: 'transparent', color: 'var(--avq-accent, #6366f1)', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('actions.retry')}
          </button>
        </div>
      )}

      {/* 80 px: el encabezado fijo de la página (64) tapaba el aviso al llevarlo a la vista. */}
      {avisoRojo && <p ref={submissionErrorRef} role="alert" style={{ scrollMarginTop: '80px' }}>{avisoRojo}</p>}
      {/* En clases, el botón de «Confirma tu reserva» y la revisión ya dicen lo que pasa. */}
      {reservationSubmittingRef.current && flowType.value !== 'classes' && <p role="status">{t('form.submitting')}</p>}

      {/* Step indicator — hidden for:
          - the class flow (the list IS the selector)
          - the unified landing (no concept of "steps" yet)
          - the Square-style /appointments wizard (sidebar Resumen handles wayfinding) */}
      {step.value < config.confirmStep && flowType.value !== 'classes' && flowType.value !== 'appointments' && !showLanding && (
        <StepIndicator
          currentStep={step.value}
          totalSteps={config.totalSteps}
          labels={stepLabels}
        />
      )}

      {/* Back button */}
      {showBack && (
        <button
          type="button"
          disabled={reservationSubmittingRef.current || Boolean(expiryTransition.value)}
          onClick={handleBack}
          style={{
            display: 'flex', alignItems: 'center', gap: '4px',
            marginBottom: '16px', padding: '4px 0',
            fontSize: '13px', fontWeight: '500',
            color: 'var(--avq-muted-fg, #6b7280)',
            background: 'none', border: 'none', cursor: 'pointer',
            transition: 'color 0.2s ease',
          }}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
          {t('actions.goBack')}
        </button>
      )}

      {/* Steps */}
      <div class="avq-animate-in" key={`${step.value - config.dateStep}-${showLanding}` /* desde el día: si los pasos se recorren, no borra lo escrito */}>
        {enLaEntrada && props.showIdentity && (
          <IdentidadDelNegocio info={info} puedeEscribir={puedeEscribir} t={t} />
        )}
        {enLaEntrada && ofreceLasDos && flujoDeLaPortada && (
          <ClasesOCitas activo={flujoDeLaPortada} onCambiar={flujo => { void cambiarDeFlujo(flujo) }} t={t} />
        )}
        {/* Reservation hero — wide cover photo above the appointments service
            step, gated by branding.showHeroImage + a configured heroImageUrl. */}
        {/* Diseño 18-nov: no en el detalle de un servicio (repetía la misma foto encima de una sola línea). */}
        {/* En la página propia la foto ya va en la identidad del negocio. */}
        {!showLanding && flowType.value === 'appointments' && step.value === config.serviceStep && !detailViewProduct &&
          !props.showIdentity && branding.value.showHeroImage && info.heroImageUrl && (
          <ReservationHero imageUrl={info.heroImageUrl} alt={info.name} />
        )}
        {/* Unified landing: two-CTA picker shown only when entering via /<slug>. */}
        {showLanding && flowType.value === 'unified' && (
          <UnifiedLanding
            products={hayClasesProximas.value === false ? info.products.filter(p => p.type !== 'CLASS') : info.products}
            reservaMesa={!!info.tableBooking}
            noRecibe={info.tableBooking === null && noRecibe}
            creditPacks={creditPacks.value}
            buyingPackId={buyingPackId}
            initialTab={landingInitialTab}
            onTabChange={pestana => { portadaEnPaquetes.value = pestana === 'packs' }}
            heroImageUrl={info.heroImageUrl ?? null}
            venueName={info.name}
            onBuyPack={handleBuyPack}
            // La liga la cambia la página propia (`avoqado:navigate`); incrustado no se toca la del sitio (codex r1 #9).
            onPickAppointments={() => irAlFlujo('appointments')}
            onPickClasses={() => irAlFlujo('classes')}
            t={t}
          />
        )}

        {/* Class flow: date-first listing replaces service/date/time steps.
            On desktop (>=880px) we render a 2-col layout with the venue summary
            + pack CTA on the right; mobile collapses to single column. */}
        {/* Class detail intermediate screen — shown after a slot is picked
            from the listing, before the seat picker / form. Lets the customer
            see capacity, instructor, description, and confirm with a clear
            Reservar CTA. */}
        {!showLanding && flowType.value === 'classes' && step.value < config.formStep && !seatPickerActive && classDetailActive && selectedSlot.value && (
          <ClassDetailView
            slot={selectedSlot.value as PublicClassSessionSlot}
            product={selectedProduct.value}
            miLugar={misClases.reservaDe(selectedSlot.value as PublicClassSessionSlot)}
            timezone={info.timezone}
            politica={politicaDelDetalle}
            cubre={cubreDe(opcionesDelDetalle, (selectedSlot.value as PublicClassSessionSlot).productName)}
            puedeEscribir={puedeEscribir}
            onBook={reservarDesdeElDetalle}
            // «Reservar otro lugar para alguien»: el mismo flujo, marcado para ESA clase (Task 13: «Otro lugar en esta clase», sin
            // el Ilimitado, que es personal). Al SERVIDOR se le pide lo de siempre.
            onOtroLugar={() => seguirDesdeElDetalle(selectedSlot.value?.classSessionId ?? null)}
            onVerMiReserva={async (cancelSecret) => {
              // Como «Mi cuenta»: abre «Gestionar» con el cancelSecret de su reserva.
              const continueToManage = () => {
                setClassDetailActive(false)
                otroLugarEnLaClase.value = null
                openManage(cancelSecret)
              }
              if (slotHoldToken.value && !(await releaseHoldBefore(continueToManage))) return
              continueToManage()
            }}
            onBack={() => {
              setClassDetailActive(false)
              otroLugarEnLaClase.value = null
              selectedSlot.value = null
              selectedProduct.value = null
            }}
            t={t}
          />
        )}

        {!showLanding && flowType.value === 'classes' && step.value < config.formStep && !seatPickerActive && !classDetailActive && (
          <div class="avq-classes-layout">
            <div class="avq-classes-main">
              <ClassSessionList
                venueSlug={props.venue}
                timezone={info.timezone}
                venuePhone={info.phone ?? null}
                products={info.products}
                // No classes scheduled, but customer can pre-buy a pack so they're ready when sessions appear. Con la
                // portada nueva el horario ES la entrada (ya no hay pestaña de paquetes a la cual volver): se abre la lista.
                onBuyPack={creditPacks.value.length > 0 ? () => setShowCreditPacksModal(true) : undefined}
                onSelect={(slot: PublicClassSessionSlot) => {
                  if (slot.classSessionId && abrirSuPagina(props.venue, `/classes?clase=${encodeURIComponent(slot.classSessionId)}`, props.locale)) return
                  abrirClase(slot)
                }}
                claseDeLaLiga={claseDeLaLiga}
                onClaseDeLaLiga={slot => {
                  setClaseDeLaLiga(null)
                  const url = new URL(window.location.href)
                  url.searchParams.delete('clase') // una vez: ni al recargar ni al volver de Stripe
                  window.history.replaceState(window.history.state, '', url.toString())
                  if (slot) abrirClase(slot)
                  else showToast(t('reservaClases.conflicto.noDisponible'), 'error')
                }}
                // Con clases, el horario es la portada: no hay a dónde «volver» (y si hay citas, está «Clases | Citas»).
                // Sólo un negocio sin clases (una liga /classes vieja) sale a lo que sí tiene.
                onExit={tipos.clases === 0 ? () => irAlFlujo('appointments') : undefined}
                // Task 10: con sesión, su paquete arriba, «Incluida» por sesión y sus clases marcadas (tocar la suya abre el detalle).
                cubreSesion={misClases.cubreSesion}
                miReserva={misClases.miReserva}
                onVentana={alAvisarVentana}
                franja={misClases.franja && (
                  <TuPaqueteFranja
                    nombre={misClases.cuenta?.cliente?.firstName ?? null}
                    opciones={misClases.franja.opciones}
                    nombreClase={misClases.franja.nombreClase}
                    timeZone={info.timezone}
                    t={t}
                  />
                )}
                t={t}
              />
            </div>
            <aside class="avq-classes-sidebar">
              <VenueSidebarCard
                info={info}
                creditPacks={creditPacks.value}
                onBuyPack={handleBuyPack}
                customerInfo={misClases.cuenta?.cliente ?? null}
                tuPaquete={misClases.franja?.opciones[0] ?? null}
                t={t}
              />
            </aside>
            <style>{`
              .avq-classes-layout { display: grid; grid-template-columns: 1fr; gap: 0; }
              .avq-classes-main { min-width: 0; }
              .avq-classes-main > * { min-width: 0; }
              .avq-classes-sidebar { display: none; }
              /* Celular: el margen lo ponen la página (12 px) y el widget (16 px): 28 px. El horario ya no suma 12 px más (W2, banco
                 27-nov: iba a 40 px del borde). Citas no cambia. */
              @media (min-width: 960px) {
                .avq-classes-layout {
                  grid-template-columns: minmax(0, 1fr) 260px;
                  gap: 24px;
                  align-items: start;
                }
                .avq-classes-sidebar { display: block; position: sticky; top: 24px; }
              }
            `}</style>
          </div>
        )}

        {/* /appointments service step — detail view branch.
            When a service is being added/edited, the screen goes full-width
            centered (Square pattern). The sidebar Resumen does NOT render
            here; it returns once the customer confirms via Añadir/Actualizar
            and falls back to the list. */}
        {!showLanding && flowType.value === 'appointments' && step.value === config.serviceStep && hasServiceStep.value && detailViewProduct && (
          <div style={{ maxWidth: '720px', margin: '0 auto', padding: '0 4px' }}>
            <ServiceDetailView
              product={detailViewProduct.product}
              mode={detailViewProduct.mode}
              onAdd={async selections => {
                // Quien pegó en su sitio la liga de UN servicio llega directo aquí, sin tocarlo en la lista.
                if (abrirSuPagina(props.venue, `/appointments/services/${encodeURIComponent(detailViewProduct.product.id)}`, props.locale)) return
                const applyAdd = () => {
                  addSelectedProduct(detailViewProduct.product)
                  setModifiersForProduct(detailViewProduct.product.id, selections)
                  setDetailViewProduct(null)
                }
                if (slotHoldToken.value && !(await releaseHoldBefore(applyAdd))) return
                applyAdd()
              }}
              onUpdate={async selections => {
                const applyUpdate = () => {
                  setModifiersForProduct(detailViewProduct.product.id, selections)
                  setDetailViewProduct(null)
                }
                if (slotHoldToken.value && !(await releaseHoldBefore(applyUpdate))) return
                applyUpdate()
              }}
              onRemove={async () => {
                const applyRemove = () => {
                  removeSelectedProduct(detailViewProduct.product.id)
                  setDetailViewProduct(null)
                }
                if (slotHoldToken.value && !(await releaseHoldBefore(applyRemove))) return
                applyRemove()
              }}
              onBack={() => setDetailViewProduct(null)}
              t={t}
            />
          </div>
        )}

        {/* /appointments service step — list branch (2-col with sidebar). */}
        {!showLanding && flowType.value === 'appointments' && step.value === config.serviceStep && hasServiceStep.value && !detailViewProduct && (
          <div class="avq-appts-layout" style={soloSeElige ? { display: 'block' } : undefined}>
            <div class="avq-appts-main">
              <ServiceSelector
                products={visibleProducts.value}
                selectedProductIds={selectedProducts.value.map(p => p.id)}
                onOpenDetail={(product) => {
                  if (abrirSuPagina(props.venue, `/appointments/services/${encodeURIComponent(product.id)}`, props.locale)) return
                  const isAdded = selectedProducts.value.some(p => p.id === product.id)
                  setDetailViewProduct({ product, mode: isAdded ? 'edit' : 'add' })
                }}
                t={t}
              />
              {/* CreditPackBanner removed from /appointments here — the top-nav
                  "Comprar créditos" button now owns the buy-a-pack entry point.
                  The banner survives in the no-credits-buy-prompt sub-state
                  (further down) where context demands it inline. */}
            </div>
            {!soloSeElige && <aside class="avq-appts-sidebar">
              <AppointmentSummarySidebar
                timezone={info.timezone}
                operatingHours={info.operatingHours}
                products={selectedProducts.value}
                totalPrice={totalPrice.value}
                totalDuration={duracionALaVista}
                onEditProduct={(product) => setDetailViewProduct({ product, mode: 'edit' })}
                onNext={() => {
                  // Keep the legacy single-product signal in sync so downstream
                  // (date/time/form steps still on Phase-pre-multi code) reads
                  // the lead service. Phase 4+ migrate them to selectedProducts.
                  selectedProduct.value = selectedProducts.value[0] ?? null
                  // La persona y el día se quedan: si cambió algo de la cita, `state/booking` ya los borró (hz:dfe25992:D17).
                  selectedSlot.value = null
                  setDetailViewProduct(null)
                  step.value = config.staffStep || config.dateStep
                  void fetchSlots() // con el mismo día las horas no se vuelven a pedir solas
                }}
                nextDisabled={selectedProducts.value.length === 0}
                t={t}
              />
            </aside>}
            <style>{`
              .avq-appts-layout { display: grid; grid-template-columns: 1fr; gap: 24px; }
              .avq-appts-main { min-width: 0; }
              /* Mobile: sidebar stacks below the main column so the customer
                 always sees Resumen + Siguiente. Desktop pins it to the right. */
              .avq-appts-sidebar { display: block; }
              @media (min-width: 880px) {
                .avq-appts-layout {
                  grid-template-columns: minmax(0, 1fr) 320px;
                  gap: 32px;
                  align-items: start;
                }
                .avq-appts-sidebar { position: sticky; top: 24px; }
              }
            `}</style>
          </div>
        )}

        {nadaQueReservar && noRecibe}

        {!showLanding && !nadaQueReservar && flowType.value === 'appointments' && config.staffStep > 0 && step.value === config.staffStep && (
          <StaffSelector
            staff={eligibleStaff}
            selectedStaffId={selectedStaffId.value}
            onSelect={async (staffId) => {
              const applyStaffSelection = () => {
                selectedStaffId.value = staffId
                selectedDate.value = null
                selectedSlot.value = null
                selectedSpotIds.value = []
                setSlots([])
              }
              if (slotHoldToken.value && !(await releaseHoldBefore(applyStaffSelection))) return
              applyStaffSelection()
            }}
            onNext={() => {
              selectedSlot.value = null // el día se queda: elegir a otra persona ya lo borró (hz:dfe25992:D17)
              step.value = config.dateStep
            }}
            t={t}
          />
        )}

        {/* /appointments — Square-style merged date+time picker with sidebar */}
        {!showLanding && !nadaQueReservar && flowType.value === 'appointments' && (step.value === config.dateStep || step.value === config.timeStep) && !seatPickerActive && (
          <div class="avq-appts-layout" style={mesa && enRecuadro() ? { display: 'block' } : undefined}>
            <div class="avq-appts-main">
              {mesa && (
                <PersonasDeLaMesa
                  personas={Math.min(personas, maximoPorMesa + 1)}
                  maximo={maximoPorMesa}
                  onElegir={n => {
                    personasDeLaMesa.value = n > maximoPorMesa ? Infinity : n
                    selectedSlot.value = null
                    setSlots([]) // las horas de otro grupo no se quedan a la vista
                    if (selectedDate.value) setSlotsLoading(true)
                  }}
                  venueInfo={info}
                  t={t}
                />
              )}
              {!noCaben && <DateTimePickerSquare
                selectedDate={selectedDate.value}
                onSelectDate={async (date) => {
                  if (mesa && abrirSuPagina(props.venue, `/appointments?dia=${date}&personas=${personas}`, props.locale)) return
                  const applyDateSelection = () => {
                    if (date !== selectedDate.value) { // ni las horas ni la falla de otro día se quedan bajo la fecha nueva
                      setSlots([])
                      setHorasFallaron(null)
                    }
                    selectedDate.value = date
                    selectedSlot.value = null
                    step.value = config.timeStep
                  }
                  if (slotHoldToken.value && !(await releaseHoldBefore(applyDateSelection))) return
                  applyDateSelection()
                }}
                selectedSlot={selectedSlot.value}
                onSelectSlot={async (slot) => {
                  const applySlotSelection = () => {
                    selectedSlot.value = slot
                    selectedSpotIds.value = []
                    if (selectedProduct.value?.layoutConfig && slot.classSessionId) {
                      setSeatPickerActive(true)
                    } else {
                      step.value = config.formStep
                    }
                  }
                  if (slotHoldToken.value && !(await releaseHoldBefore(applySlotSelection))) return
                  applySlotSelection()
                }}
                slots={slots}
                slotsLoading={slotsLoading}
                timezone={info.timezone}
                operatingHours={info.operatingHours}
                maxAdvanceDays={info.scheduling?.maxAdvanceDays ?? 30}
                // Waitlist intentionally NOT wired: there is no public waitlist
                // endpoint yet, and the old placeholder just showed a success
                // toast without joining anything — misleading the customer.
                // Omitting onJoinWaitlist hides the CTA (DateTimePickerSquare
                // only renders it when the handler is provided). Re-add once a
                // real public join-waitlist API exists.
                sinHoras={horasFallaron ? <HorasFallaron texto={horasFallaron} onRetry={() => { void fetchSlots() }} t={t} />
                  : mesa ? <p role="status" style={{ margin: 0, fontSize: '14px' }}>{dePersonas(t, 'sinMesa', personas)}</p> : undefined}
                locale={props.locale}
                t={t}
              />}
            </div>
            {!sinResumen && <aside class="avq-appts-sidebar">
              <AppointmentSummarySidebar
                timezone={info.timezone}
                mesa={mesa && dePersonas(t, 'mesaPara', personas)}
                operatingHours={info.operatingHours}
                products={selectedProducts.value}
                totalPrice={totalPrice.value}
                totalDuration={duracionALaVista}
                selectedDate={selectedDate.value}
                selectedSlot={selectedSlot.value}
                staffLabel={staffSummaryLabel}
                // Sin lista no hay ficha que abrir ni nada que editar: el lápiz dejaba la página en blanco (hz:dfe25992:D13).
                onEditProduct={hasServiceStep.value ? (product) => {
                  setDetailViewProduct({ product, mode: 'edit' })
                  step.value = config.serviceStep
                } : undefined}
                t={t}
              />
            </aside>}
            <style>{`
              .avq-appts-layout { display: grid; grid-template-columns: 1fr; gap: 24px; }
              .avq-appts-main { min-width: 0; }
              /* Mobile: sidebar stacks below the main column so the customer
                 always sees Resumen + Siguiente. Desktop pins it to the right. */
              .avq-appts-sidebar { display: block; }
              @media (min-width: 880px) {
                .avq-appts-layout {
                  grid-template-columns: minmax(0, 1fr) 320px;
                  gap: 32px;
                  align-items: start;
                }
                .avq-appts-sidebar { position: sticky; top: 24px; }
              }
            `}</style>
          </div>
        )}

        {/* Legacy date/time blocks — preserved for any flow that isn't
            /appointments and isn't /classes (effectively unused since the
            unified flow lands on UnifiedLanding). Kept as a safety net. */}
        {!showLanding && flowType.value !== 'classes' && flowType.value !== 'appointments' && step.value === config.dateStep && (
          <div>
            <DatePicker
              selectedDate={selectedDate.value}
              onSelect={(date) => {
                selectedDate.value = date
                selectedSlot.value = null
                step.value = config.timeStep
              }}
              maxAdvanceDays={info.scheduling?.maxAdvanceDays ?? 30}
              timezone={info.timezone}
              operatingHours={info.operatingHours}
              t={t}
            />
            {!hasServiceStep.value && creditPacks.value.length > 0 && (
              <CreditPackBanner
                packs={creditPacks.value}
                onBuy={handleBuyPack}
                buyingPackId={buyingPackId}
                t={t}
              />
            )}
          </div>
        )}

        {!showLanding && flowType.value !== 'classes' && flowType.value !== 'appointments' && step.value === config.timeStep && !seatPickerActive && (
          <TimeSlotPicker
            slots={slots}
            selectedSlot={selectedSlot.value}
            onSelect={(slot) => {
              selectedSlot.value = slot
              selectedSpotIds.value = []
              if (selectedProduct.value?.layoutConfig && slot.classSessionId) {
                setSeatPickerActive(true)
              } else {
                step.value = config.formStep
              }
            }}
            timezone={info.timezone}
            isLoading={slotsLoading}
            sinHoras={horasFallaron ? <HorasFallaron texto={horasFallaron} onRetry={() => { void fetchSlots() }} t={t} /> : undefined}
            t={t}
          />
        )}

        {step.value === config.timeStep && seatPickerActive && selectedProduct.value?.layoutConfig && selectedSlot.value && (
          <SeatPicker
            layout={selectedProduct.value.layoutConfig}
            takenSpotIds={selectedSlot.value.takenSpotIds ?? []}
            selectedSpotIds={selectedSpotIds.value}
            onToggleSpot={(spotId) => {
              const current = selectedSpotIds.value
              if (current.includes(spotId)) {
                selectedSpotIds.value = current.filter(id => id !== spotId)
              } else {
                selectedSpotIds.value = [...current, spotId]
              }
            }}
            onConfirm={() => {
              setSeatPickerActive(false)
              step.value = config.formStep
            }}
            libres={selectedSlot.value.remaining ?? null}
            coach={selectedSlot.value.instructor?.firstName ?? null}
            contexto={flowType.value === 'classes' ? contextoDeLaElegida() : null}
            accionFija={flowType.value === 'classes'}
            t={t}
          />
        )}

        {step.value === config.formStep && (() => {
          // Task 13: en clases el paso es «Confirma tu reserva» (o, tras un error de red, la revisión de si quedó).
          const revisionVisible = !!(revision && claseAConfirmar && revision.pedido.slug === props.venue
            && revision.pedido.classSessionId === claseAConfirmar.slot.classSessionId)
          const cuerpoDeLaConfirmacion = claseAConfirmar && plan ? (
            revisionVisible ? (() => {
              const r = revision!
              const quedo = r.estado === 'quedo' || r.estado === 'quedo-falta-pagar' || r.estado === 'quedo-por-aprobar'
              // r5 #5: «Listo» sólo se pinta si el estudio, la cuenta y la instancia siguen siendo las del intento.
              const estado: EstadoDeLaRevision = quedo && !(r.pedido.intento && sigueSiendoEl(r.pedido.intento)) ? 'cambio-de-cuenta' : r.estado
              const slot = claseAConfirmar.slot
              const idioma = idiomaDe(t)
              // Task 14 (controlador): «sí quedó» enseña la misma pantalla que una reserva que respondió.
              if (estado === 'quedo' && r.reserva) {
                const reserva = r.reserva
                const c = r.pedido.comoSePago
                return pantallaDeClaseLista({
                  clase: slot.productName || claseAConfirmar.producto.name, coach: nombreDelCoach(slot),
                  startsAt: slot.startsAt, endsAt: slot.endsAt, lugares: r.pedido.lugares,
                  confirmationCode: reserva.confirmationCode, nombre: r.pedido.datos.guestName ?? null,
                  canje: r.pedido.balanceId ? canjeDelPedido(c) : null,
                  pago: !r.pedido.balanceId && c.pagaCon === 'estudio' ? { forma: 'estudio', monto: montoVisible(c.precio) } : null,
                  pagaCon: c.pagaCon, sesiones: c.sesiones,
                  verGestion: () => openManage(reserva.cancelSecret), otraClase: () => empezarOtra(info),
                })
              }
              return (
                <RevisionDeLaReserva
                  estado={estado}
                  clase={slot.productName || claseAConfirmar.producto.name}
                  dia={fechaDeLaClase(slot.startsAt, plan.tz, idioma)}
                  hora={horaDeLaClase(slot.startsAt, plan.tz, idioma)}
                  coach={slot.instructor?.firstName ?? null}
                  lugares={r.pedido.lugares}
                  precio={r.pedido.comoSePago.precio}
                  deposito={loQuePuedePerder(r.pedido.comoSePago.precio)}
                  puedeEscribir={puedeEscribir}
                  onIntentar={() => { void intentarDeNuevo() }}
                  onRevisar={() => { void revisarDeNuevo() }}
                  onVerMiReserva={() => { if (r.reserva) openManage(r.reserva.cancelSecret) }}
                  onVerMiCuenta={() => { showPortal.value = true }}
                  onEscribir={() => window.dispatchEvent(new CustomEvent('avoqado:open-chat'))}
                  t={t}
                />
              )
            })() : plan.sinComoPagar && !plan.cargando && !plan.sinSaldo && misClases.cuenta ? (
              // Sólo se paga con paquete y no tiene uno que la pague: lo dice (con el porqué del Ilimitado) y le ofrece comprar, como hoy.
              <div class="avq-animate-in" style={{ padding: '4px 0' }}>
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px', borderRadius: '12px',
                    background: 'var(--avq-warning-bg)', border: '1px solid var(--avq-warning-border)', marginBottom: '20px',
                  }}
                >
                  <Icono nombre="alerta" size={18} />
                  <span style={{ fontSize: '15px', fontWeight: '500', color: 'var(--avq-warning-fg)' }}>
                    {plan.avisoIlimitado ?? (paquetesQueAlcanzan.length === 0 && claseAConfirmar && hayDeEseServicio(claseAConfirmar.slot.productId, lugaresClase) ? t('creditPacks.packsEndBefore') : t('creditPacks.requiredNoCredits', { reserva: reservaDe(t, ['CLASS']) }))}
                  </span>
                </div>
                {paquetesQueAlcanzan.length > 0 && (
                  <CreditPackBanner packs={paquetesQueAlcanzan} onBuy={pack => handleBuyPack(pack, claseAConfirmar?.slot.classSessionId ?? null)} buyingPackId={buyingPackId} t={t} />
                )}
              </div>
            ) : (
              <ConfirmarReserva
                clase={claseAConfirmar.slot.productName || claseAConfirmar.producto.name}
                cuando={cuandoCorto(claseAConfirmar.slot.startsAt, plan.tz, idiomaDe(t))}
                coach={claseAConfirmar.slot.instructor
                  ? `${claseAConfirmar.slot.instructor.firstName} ${claseAConfirmar.slot.instructor.lastName ?? ''}`.trim()
                  : null}
                lugares={plan.lugares}
                opciones={plan.opciones}
                elegida={plan.elegida}
                onElegir={balanceId => setEleccion({ classSessionId: claseAConfirmar.slot.classSessionId!, balanceId })}
                pago={plan.pago}
                precio={plan.precio}
                politica={plan.politica}
                deposito={loQuePuedePerder(plan.precio)}
                nota={notaDeClase}
                onNota={setNotaDeClase}
                enviando={isLoading.value || yendoAPagar}
                onConfirmar={alConfirmarLaClase}
                timeZone={info.timezone}
                aceptaTarjeta={plan.aceptaTarjeta}
                aceptaEstudio={plan.aceptaEstudio}
                otroLugar={plan.otroLugar}
                avisoIlimitado={plan.avisoIlimitado}
                cargando={plan.cargando}
                sinSaldo={plan.sinSaldo}
                onReintentarSaldo={misClases.reintentarSaldo}
                startsAt={claseAConfirmar.slot.startsAt}
                t={t}
              >
                {ofreceEntrarConPaquete && (
                  <button
                    type="button"
                    onClick={() => abrirEntrar()}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px', width: '100%', minHeight: '52px', margin: '0 0 20px',
                      padding: '12px 16px', borderRadius: '12px', textAlign: 'left', cursor: 'pointer', font: 'inherit',
                      fontSize: '16px', fontWeight: '600', color: 'var(--avq-accent, #6366f1)',
                      background: 'color-mix(in srgb, var(--avq-accent, #6366f1) 6%, var(--avq-bg, #ffffff))',
                      border: '1px solid color-mix(in srgb, var(--avq-accent, #6366f1) 22%, transparent)',
                    }}
                  >
                    <Icono nombre="paquete" />
                    <span>{t('reservaClases.entrar.yaTienesPaquete')}</span>
                  </button>
                )}
                <GuestInfoForm
                  venueInfo={info}
                  selectedSlot={selectedSlot.value}
                  selectedSpotCount={selectedSpotIds.value.length}
                  onSubmit={data => { void confirmarClase(data) }}
                  isSubmitting={isLoading.value || yendoAPagar}
                  t={t}
                  initialData={guestDraft}
                  registerDraft={read => { guestDraftReader.current = read }}
                  // Ola final W6: el prellenado y «Reservando como» son de la cuenta de ESTE estudio.
                  loggedInCustomer={misClases.cuenta?.cliente ?? null}
                  hideSubmitButton
                  registerSubmit={fn => setFormSubmitFn(() => fn)}
                  hidePartySize
                  sinPeticiones
                  onPartySizeChange={setFormPartySize}
                />
              </ConfirmarReserva>
            )
          ) : null
          /* Render the four mutually-exclusive form sub-states once, then wrap
             them in the Square 2-col layout when /appointments. Non-appointments
             paths inline the same body without the chrome. The sub-state
             branching matches the legacy semantics exactly. */
          const formStepBody = (
            <>
              {!showCreditSelector && !showNoCreditsBuyPrompt && !showPaymentSelector && (
                /* 🔴 Fase 1 — va ANTES de la puerta de "inicia sesión": alguien en espera de
                   aprobación YA tiene sesión, así que aquella no lo detiene y le pintaría el
                   formulario de una reserva que el server va a rechazar. Aquí se le explica
                   en qué punto está en vez de dejarlo llenar datos para nada. */
                /* Task 13: la revisión de si quedó va antes que todo: una sesión que se cerró al revisar no la tapa con la puerta. */
                revisionVisible ? cuerpoDeLaConfirmacion : approvalBlocked ? (
                  <div class="avq-animate-in" style={{ padding: '32px 16px', textAlign: 'center' }}>
                    <div style={{
                      width: '56px', height: '56px', borderRadius: '50%',
                      background: 'var(--avq-warning-bg, #fffbeb)',
                      color: 'var(--avq-warning-fg, #92400e)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      margin: '0 auto 16px',
                    }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10" />
                        <polyline points="12 6 12 12 16 14" />
                      </svg>
                    </div>
                    <h3 style={{ fontSize: '16px', fontWeight: '600', color: 'var(--avq-fg, #111827)', margin: '0 0 6px' }}>
                      {bookingAccess.value?.status === 'REJECTED'
                        ? t('bookingAccess.rejectedTitle')
                        : t('bookingAccess.pendingTitle')}
                    </h3>
                    <p style={{ fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', margin: '0', lineHeight: '1.5' }}>
                      {bookingAccess.value?.status === 'REJECTED'
                        ? t('bookingAccess.rejectedDescription', { venue: info.name })
                        : t('bookingAccess.pendingDescription', { venue: info.name })}
                    </p>
                  </div>
                ) : info.publicBooking.requireAccount && !customerInfo.value ? (
                  <div class="avq-animate-in" style={{ padding: '32px 16px', textAlign: 'center' }}>
                    <div style={{
                      width: '56px', height: '56px', borderRadius: '50%',
                      background: 'color-mix(in srgb, var(--avq-accent, #6366f1) 12%, var(--avq-bg, #fff))',
                      color: 'var(--avq-accent, #6366f1)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      margin: '0 auto 16px',
                    }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                        <circle cx="9" cy="7" r="4" />
                        <line x1="19" y1="8" x2="19" y2="14" />
                        <line x1="22" y1="11" x2="16" y2="11" />
                      </svg>
                    </div>
                    <h3 style={{ fontSize: '16px', fontWeight: '600', color: 'var(--avq-fg, #111827)', margin: '0 0 6px' }}>
                      {t('account.requireTitle')}
                    </h3>
                    <p style={{ fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', margin: '0 0 18px', lineHeight: '1.5' }}>
                      {t('account.requireDescription', { venue: info.name })}
                    </p>
                    <button
                      type="button"
                      // Task 12: en clases se entra en la ventanita, sin salir de la clase; citas sigue como hoy.
                      onClick={() => { if (flowType.value === 'classes') abrirEntrar(); else showPortal.value = true }}
                      style={{
                        padding: '11px 22px', borderRadius: '10px', border: 'none',
                        background: 'var(--avq-accent, #6366f1)', color: '#ffffff',
                        fontSize: '14px', fontWeight: '600', cursor: 'pointer',
                      }}
                    >
                      {t('account.signInButton')}
                    </button>
                  </div>
                ) : flowType.value === 'classes' && cuerpoDeLaConfirmacion ? (
                  cuerpoDeLaConfirmacion
                ) : (
                  <fieldset disabled={flowType.value === 'appointments' && datosCerrados()} style={{ border: 0, margin: 0, padding: 0, minWidth: 0, opacity: noSabeSiQuedo() ? 0.55 : 1 }}>
                    {flowType.value === 'appointments' && selectedProduct.value && !noSabeSiQuedo() && (
                      <PaymentChoiceInline
                        products={selectedProducts.value.length > 0 ? selectedProducts.value : [selectedProduct.value]}
                        seats={Math.max(selectedSpotIds.value.length, 1)}
                        creditSeats={creditSeats}
                        startsAt={slotStartsAt}
                        timezone={info.timezone}
                        credits={customerCredits.value}
                        upfrontPolicy={selectedProduct.value.upfrontPolicy ?? 'at_venue'}
                        cobro={cobroCita}
                        selected={inlinePayment}
                        onChange={setInlinePayment}
                        locale={props.locale}
                        t={t}
                      />
                    )}

                    {ofreceEntrarConPaquete && (
                      <button
                        type="button"
                        onClick={() => abrirEntrar()}
                        style={{
                          display: 'flex', alignItems: 'center', gap: '10px', width: '100%', minHeight: '52px', margin: '0 0 20px',
                          padding: '12px 16px', borderRadius: '12px', textAlign: 'left', cursor: 'pointer', font: 'inherit',
                          fontSize: '16px', fontWeight: '600', color: 'var(--avq-accent, #6366f1)',
                          background: 'color-mix(in srgb, var(--avq-accent, #6366f1) 6%, var(--avq-bg, #ffffff))',
                          border: '1px solid color-mix(in srgb, var(--avq-accent, #6366f1) 22%, transparent)',
                        }}
                      >
                        <Icono nombre="paquete" />
                        <span>{t('reservaClases.entrar.yaTienesPaquete')}</span>
                      </button>
                    )}

                    <GuestInfoForm
                      venueInfo={info}
                      selectedSlot={selectedSlot.value}
                      selectedSpotCount={selectedSpotIds.value.length}
                      onSubmit={handleFormSubmit}
                      isSubmitting={isLoading.value || yendoAPagar}
                      t={t}
                      initialData={guestDraft}
                      personasDeLaMesa={mesa && personas}
                      registerDraft={read => { guestDraftReader.current = read }}
                      loggedInCustomer={noSabeSiQuedo() ? enDuda.current!.cuenta : customerInfo.value}
                      /* On the Square /appointments wizard the submit lives in
                       * the sticky sidebar as "Reserva cita" — hide the inline
                       * one and expose the form's submit fn to the parent.
                       *
                       * useState's setter interprets a bare-function arg as an
                       * UPDATER (calls it with prevState and stores the
                       * return). To store a function AS state we wrap one
                       * layer deeper so the setter sees a value-producing
                       * updater that returns the fn we actually want kept.
                       * Without this wrap, formSubmitFn ends up `undefined`
                       * and the sidebar's "Reserva cita" never enables. */
                      hideSubmitButton={flowType.value === 'appointments' || flowType.value === 'classes'}
                      registerSubmit={flowType.value === 'appointments' || flowType.value === 'classes'
                        ? (fn) => setFormSubmitFn(() => fn)
                        : undefined}
                      hidePartySize={flowType.value === 'classes' || !!mesa}
                      onPartySizeChange={setFormPartySize}
                    />
                  </fieldset>
                )
              )}

              {showPaymentSelector && pendingFormData && selectedProduct.value && (
                <PaymentSelector
                  product={selectedProduct.value}
                  seats={bookingSeatCount(pendingFormData)}
                  credits={customerCredits.value}
                  upfrontPolicy={selectedProduct.value.upfrontPolicy ?? 'at_venue'}
                  canCharge={venueInfo.value?.canCharge}
                  cobro={cobroCita}
                  esCita={idsDeLaCita.length > 0}
                  onSelectCredits={(balanceId) => {
                    selectedCreditBalance.value = { balanceId, productId: selectedProduct.value?.id || '' }
                    setShowPaymentSelector(false)
                    submitReservation(pendingFormData!, balanceId)
                  }}
                  onSelectCash={() => {
                    setShowPaymentSelector(false)
                    submitReservation(pendingFormData!)
                  }}
                  onBuyPack={() => {
                    setShowPaymentSelector(false)
                    setShowNoCreditsBuyPrompt(true)
                  }}
                  timezone={info.timezone}
                  startsAt={slotStartsAt}
                  t={t}
                />
              )}

              {showCreditSelector && customerCredits.value && pendingFormData && (
                <CreditSelector
                  credits={customerCredits.value}
                  productId={selectedProduct.value?.id || ''}
                  seats={bookingSeatCount(pendingFormData)}
                  // Si CUALQUIER servicio de la cita exige paquete, no se ofrece seguir sin él (Codex código r4 #2 y r5 #2).
                  required={selectedProducts.value.some(p => p.requireCreditForBooking === true) || selectedProduct.value?.requireCreditForBooking === true}
                  onSelect={(balanceId) => {
                    selectedCreditBalance.value = { balanceId, productId: selectedProduct.value?.id || '' }
                    submitReservation(pendingFormData!, balanceId)
                  }}
                  onSkip={() => {
                    setShowCreditSelector(false)
                    submitReservation(pendingFormData!)
                  }}
                  onBuyMore={() => {
                    setShowCreditSelector(false)
                    setShowNoCreditsBuyPrompt(true)
                  }}
                  timezone={info.timezone}
                  startsAt={slotStartsAt}
                  t={t}
                />
              )}

              {showNoCreditsBuyPrompt && (
                <div class="avq-animate-in" style={{ padding: '4px 0' }}>
                  <div
                    role="status"
                    aria-live="polite"
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px',
                      padding: '12px 14px', borderRadius: '12px',
                      background: 'var(--avq-warning-bg)',
                      border: '1px solid var(--avq-warning-border)',
                      marginBottom: '20px',
                    }}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--avq-warning-accent)" stroke-width="2" aria-hidden="true" style={{ flexShrink: 0 }}>
                      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                      <line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
                    </svg>
                    <span style={{ fontSize: '14px', fontWeight: '500', color: 'var(--avq-warning-fg)' }}>
                      {paquetesParaLaCita.length === 0 && (productoCita ? (paquetesDelServidor !== null && hayDeEseServicio(productoCita.id, lugaresCita, paquetesDelServidor)) : creditPacks.value.length > 0) ? t('creditPacks.packsEndBefore') : t('creditPacks.requiredNoCredits', { reserva: reservaDe(t, [selectedProduct.value?.type]) })}
                    </span>
                  </div>

                  {paquetesParaLaCita.length > 0 && (
                    <CreditPackBanner
                      packs={paquetesParaLaCita}
                      onBuy={handleBuyPack}
                      buyingPackId={buyingPackId}
                      t={t}
                    />
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowNoCreditsBuyPrompt(false)
                      setPendingFormData(null)
                    }}
                    style={{
                      width: '100%', padding: '11px', marginTop: '14px',
                      borderRadius: '12px', border: '1px solid transparent',
                      background: 'transparent',
                      fontSize: '13px', fontWeight: '500', color: 'var(--avq-muted-fg, #6b7280)',
                      cursor: 'pointer',
                      transition: 'background 0.15s var(--avq-ease), color 0.15s var(--avq-ease)',
                      textAlign: 'center',
                    }}
                  >
                    {t('actions.goBack')}
                  </button>
                </div>
              )}
            </>
          )

          // 🔴 Fase 1 — a quien está frenado por la aprobación NO se le monta el andamiaje
          // de un cobro. Sin este corte, el paso seguía trayendo el encabezado "Proceso de
          // pago", el cronómetro del apartado y el resumen con Subtotal/Impuestos/Total/
          // "A pagar hoy" alrededor de la explicación: la pantalla le decía a la vez "no
          // puedes reservar" y "tienes 9:34 para pagar tu clase". Medido en pantalla el
          // 2026-08-24 — la revisión de código no lo veía porque cada pieza, por separado,
          // era correcta.
          //
          // El cronómetro además MIENTE: el server rechaza el apartado (403), no se crea
          // ningún SlotHold —verificado, 0 filas— y el respaldo visual del header lo pinta
          // igual. Quitar el header es lo que borra el cronómetro fantasma.
          if (approvalBlocked) {
            return formStepBody
          }

          if (flowType.value !== 'appointments' && flowType.value !== 'classes') {
            return formStepBody
          }

          // Task 13: en clases no hay «Proceso de pago» ni reloj (el SERVIDOR no aparta nada), y el resumen lateral ya no tiene
          // botón: sólo «Confirmar reserva» reserva. Su «A pagar hoy» sale de la forma de pago elegida en la confirmación. En el
          // celular se esconde: la confirmación ya trae sus renglones.
          if (flowType.value === 'classes') {
            const claseLateral = selectedProduct.value ? [selectedProduct.value] : []
            // Ola final W5: con paquete (o gratis) la clase no cuesta nada hoy ni en el estudio: el costado no enseña su precio ni
            // totales (nunca «$325 · Total $325 · A pagar hoy $0») y, con su paquete, dice «Incluida en tu paquete».
            // W7: sin poder leer su paquete, tampoco «A pagar hoy $325».
            const sinMontosDeLaClase = plan?.precio == null || plan?.pago === 'paquete' || plan?.pago === 'gratis' || !!plan?.sinSaldo
            const conSuPaquete = plan?.pago === 'paquete' && !plan.sinComoPagar
            return (
              <div class="avq-appts-layout avq-confirmacion-layout">
                <div class="avq-appts-main">{formStepBody}</div>
                {!revisionVisible && (
                  <aside class="avq-appts-sidebar avq-confirmacion-lateral">
                    <AppointmentSummarySidebar
                      timezone={info.timezone}
                      operatingHours={info.operatingHours}
                      products={claseLateral}
                      totalPrice={plan?.precio ?? null}
                      totalDuration={duracionDeSesion(selectedSlot.value, duracionALaVista)}
                      selectedDate={selectedDate.value}
                      selectedSlot={selectedSlot.value}
                      // Fix r1 #1: sin un precio de verdad (`showPrices` apagado o sin precio), ningún monto: nunca un «$0» falso.
                      showTotals={!sinMontosDeLaClase}
                      sinPrecios={sinMontosDeLaClase}
                      leyendaSinPrecio={conSuPaquete ? t('reservaClases.incluida') : undefined}
                      subtotal={plan?.precio ?? undefined}
                      taxes={0}
                      dueToday={plan?.pago === 'tarjeta' ? (plan.precio ?? 0) : 0}
                      dueAtVenue={plan?.pago === 'estudio' ? (plan.precio ?? 0) : 0}
                      title={props.locale === 'en' ? 'Class summary' : 'Resumen de la clase'}
                      countLabel={props.locale === 'en' ? '1 class' : '1 clase'}
                      dueAtVenueLabel={t('reservaClases.confirmar.aPagarEnElEstudio')}
                      t={t}
                    />
                  </aside>
                )}
                <style>{`
                  .avq-confirmacion-layout { display: grid; grid-template-columns: 1fr; gap: 24px; }
                  .avq-confirmacion-layout .avq-appts-main { min-width: 0; }
                  .avq-confirmacion-lateral { display: none; }
                  @media (min-width: 880px) {
                    .avq-confirmacion-layout { grid-template-columns: minmax(0, 1fr) 340px; gap: 32px; align-items: start; }
                    .avq-confirmacion-lateral { display: block; position: sticky; top: 24px; }
                  }
                `}</style>
              </div>
            )
          }

          // Square /appointments: header + 2-col layout with Resumen sidebar. Appointment countdown state is hydrated by the
          // real backend hold endpoint above. (Clases ya salieron arriba, Task 13.)
          const sidebarProducts = selectedProducts.value.length > 0
            ? selectedProducts.value
            : (selectedProduct.value ? [selectedProduct.value] : [])
          // hz:dfe25992:D9: un solo servicio que exige paquete se paga con crédito aunque todavía no lo elija: aquí no se debe dinero.
          // Con dos o más no: el SERVIDOR sí puede cobrar los otros (hz:58b8415a:D1).
          const exigePaquete = servicioUnicoDeLaCita()?.requireCreditForBooking === true
          const intento = noSabeSiQuedo() ? enDuda.current : null
          // Un solo saldo paga un servicio: si la cita trae más, el resto lo calcula el SERVIDOR y aquí no se promete ninguna cifra.
          const unaParte = !!intento && typeof intento.creditos === 'string' && sidebarProducts.length > 1
          const conPaquete = intento ? !!intento.creditos?.length && !unaParte : inlinePayment?.kind === 'credits'
          const pagaConCredito = exigePaquete || conPaquete
          const elCobro = unaParte ? null : intento ? intento.cobro : cobroCita
          // El paquete paga el servicio, no los complementos: la cuenta de la llegada los trae, por persona.
          const complementos = modifiersTotal.value * creditSeats
          const notaDelPaquete = [
            (exigePaquete || (intento && conPaquete)) && t('creditPacks.paidWithPack', { reserva: reservaDe(t, ['APPOINTMENTS_SERVICE']) }),
            complementos > 0 && t('creditPacks.addOnsAtVenue'),
          ].filter(Boolean).join(' ')
          const notaDeUnaParte = unaParte ? t('creditPacks.partWithPack') : undefined
          const subtotal = totalPrice.value
          const hasVariable = sidebarProducts.some(p => p.price == null)
          const variableNote = hasVariable
            ? (props.locale === 'en'
                ? 'This appointment includes a service with variable pricing. The amount will be set at the venue and is not included in the total.'
                : 'Esta cita incluye un servicio con un precio variable. El precio se determinará en la cita y no se incluye en el total.')
            : undefined

          // Whether PaymentChoiceInline will render: same products and same
          // questions as the component (every product accepts cash and
          // saldosDeLaCita covers them all), so the sidebar can gate Reserva
          // cita until the customer commits a choice.
          const paymentPickerVisible = sidebarProducts.every(p => (p.price ?? 0) > 0 && p.requireCreditForBooking !== true)
            && saldosDeLaCita(sidebarProducts, customerCredits.value, creditSeats, slotStartsAt) !== null
          // De una mesa sólo se sabe su depósito (lo que consuma no): si hoy no se cobra, el resumen de siempre, nunca «$0» ni «gratis».
          const cobro = esMesa && !elCobro?.aPagarHoy ? null : elCobro
          const aPagarHoy = pagaConCredito ? 0 : cobro?.aPagarHoy
          const nota = pagaConCredito
            ? notaDelPaquete
            : [notaDeUnaParte ?? variableNote, aPagarHoy && loQuePuedePerder(aPagarHoy)].filter(Boolean).join(' ')

          return (
            <div class="avq-appts-layout">
              <div class="avq-appts-main">
                <PaymentStepHeader
                  locale={props.locale}
                  kind={mesa ? 'table' : 'appointment'}
                  aPagarHoy={pagaConCredito ? 0 : elCobro?.aPagarHoy}
                  cotizando={cargandoCobro && !esMesa && !intento}
                  onExpired={() => { void expireSelectedSlot() }}
                  enDuda={!!intento}
                />
                {formStepBody}
              </div>
              <aside class="avq-appts-sidebar">
                <AppointmentSummarySidebar
                  timezone={info.timezone}
                  mesa={mesa && dePersonas(t, 'mesaPara', personas)}
                  operatingHours={info.operatingHours}
                  products={sidebarProducts}
                  totalPrice={totalPrice.value}
                  totalDuration={duracionALaVista}
                  selectedDate={selectedDate.value}
                  selectedSlot={selectedSlot.value}
                  staffLabel={staffSummaryLabel}
                  showTotals={!mesa || !!cobro}
                  subtotal={cobro?.total ?? (subtotal ?? 0) * creditSeats}
                  taxes={0}
                  /* «A pagar hoy / en la cita» los calcula el SERVIDOR (hz:cf6cbc51:D1, dirección A) con lo mismo que cobra: servicios
                   * con «Pago obligatorio», personas, extras y si se puede cobrar en línea. Con créditos, hoy cero y en la
                   * cita sólo los complementos. Mientras llega, «—». */
                  dueToday={aPagarHoy}
                  dueAtVenue={pagaConCredito ? complementos : esMesa ? undefined : cobro?.aPagarEnLaCita}
                  totalsNote={nota || undefined}
                  pagaConCredito={pagaConCredito}
                  /* "Reserva cita" lives in the sidebar — the form's inline
                   * submit is hidden via hideSubmitButton and exposes itself
                   * via registerSubmit so the sidebar can drive submission.
                   * If the inline payment picker is visible, the customer
                   * must commit a choice before the button enables. */
                  onNext={intento ? () => { void submitReservation(intento.data) } : formSubmitFn ?? undefined}
                  nextLabel={t(reservationSubmittingRef.current ? 'form.submitting' : 'summary.reserveAppointment')}
                  nextDisabled={isLoading.value || yendoAPagar || (!intento && (consultandoCreditos || !formSubmitFn || holdHasExpired() || (paymentPickerVisible && !inlinePayment) || (!pagaConCredito && cargandoCobro && (!esMesa || cobroPorVer))))}
                  t={t}
                />
              </aside>
              <style>{`
                .avq-appts-layout { display: grid; grid-template-columns: 1fr; gap: 24px; }
                .avq-appts-main { min-width: 0; }
                /* Mobile: sidebar stacks below the form so the customer
                   always sees Resumen + totals + Reserva cita. Desktop
                   pins it to the right. */
                .avq-appts-sidebar { display: block; }
                @media (min-width: 880px) {
                  .avq-appts-layout {
                    grid-template-columns: minmax(0, 1fr) 340px;
                    gap: 32px;
                    align-items: start;
                  }
                  .avq-appts-sidebar { position: sticky; top: 24px; }
                }
              `}</style>
            </div>
          )
        })()}

        {step.value === config.confirmStep && bookingResult.value && !bookingResult.value.depositRequired && flowType.value === 'appointments' && (
          <AppointmentConfirmation
            booking={bookingResult.value}
            venueInfo={info}
            selectedProducts={selectedProducts.value.length > 0 ? selectedProducts.value : (selectedProduct.value ? [selectedProduct.value] : [])}
            // El SERVIDOR descuenta un crédito por servicio y persona. Si pagaron todos, quedan los complementos. Si no cuadra (pagaron sólo uno, o el otro
            // es gratis) aquí no se sabe y no se dice nada, como antes: lo tiene que mandar el SERVIDOR (hz:58b8415a:D1).
            mesa={mesa && dePersonas(t, 'mesaPara', bookingResult.value.partySize ?? personas)}
            aPagarEnLaCita={mesa ? bookingResult.value.depositAmount
              : !bookingResult.value.creditRedeemed ? totalPrice.value
              : bookingResult.value.creditsUsed === Math.max(selectedProducts.value.length, 1) * creditSeats ? modifiersTotal.value * creditSeats
              : null}
            onReschedule={() => {
              openManage(bookingResult.value!.cancelSecret)
            }}
            onCancel={() => {
              openManage(bookingResult.value!.cancelSecret)
            }}
            onBookAgain={() => empezarFlujo()}
            locale={props.locale}
            t={t}
          />
        )}

        {step.value === config.confirmStep && bookingResult.value && !bookingResult.value.depositRequired && flowType.value !== 'appointments'
          && claseListaVisible && (() => {
          // Task 14: la reserva de clase que respondió. r5 #5 (como la revisión): si la cuenta del estudio ya no es la que reservó, no se
          // enseña ni un dato de esa reserva.
          const r = bookingResult.value!
          const l = claseListaVisible
          const c = l.pedido.comoSePago
          const cambioDeCuenta = !!l.pedido.intento && cuentaDelEstudio(l.slug)?.identidad !== l.pedido.intento.identidad
          // Fix r1 #2: el estudio aprueba las reservas (`autoConfirm` apagado): nunca «¡Tu lugar está apartado!», sino lo mismo que dice
          // la revisión de Task 13 de una reserva por aprobar. (Una `PENDING` que se paga en línea se fue a Stripe y no llega aquí.)
          if (r.status === 'PENDING') {
            const idioma = idiomaDe(t)
            const tz = info.timezone
            const nada = () => {}
            return (
              <RevisionDeLaReserva
                estado={cambioDeCuenta ? 'cambio-de-cuenta' : 'quedo-por-aprobar'}
                clase={l.clase}
                dia={fechaDeLaClase(l.startsAt, tz, idioma)}
                hora={horaDeLaClase(l.startsAt, tz, idioma)}
                coach={l.coach}
                lugares={l.pedido.lugares}
                puedeEscribir={info.chat?.canMessage !== false}
                onIntentar={nada}
                onRevisar={nada}
                onVerMiReserva={() => openManage(r.cancelSecret)}
                onVerMiCuenta={() => { showPortal.value = true }}
                onEscribir={() => window.dispatchEvent(new CustomEvent('avoqado:open-chat'))}
                t={t}
              />
            )
          }
          const canjeo = !!r.creditRedeemed || !!r.creditBalance
          return pantallaDeClaseLista({
            clase: l.clase, coach: l.coach, startsAt: l.startsAt, endsAt: l.endsAt, lugares: l.pedido.lugares,
            confirmationCode: r.confirmationCode, nombre: l.pedido.datos.guestName ?? null,
            canje: canjeo ? canjeDelPedido(c, r.creditBalance ?? null, r.creditsUsed) : null,
            pago: r.owesAtVenue && r.depositAmount != null
              ? { forma: 'estudio', monto: montoVisible(r.depositAmount) }
              : !canjeo && c.pagaCon === 'estudio' ? { forma: 'estudio', monto: montoVisible(c.precio) } : null,
            pagaCon: r.creditBalance?.unlimited ? 'ilimitado' : canjeo && c.pagaCon !== 'ilimitado' ? 'paquete' : c.pagaCon,
            sesiones: c.sesiones,
            verGestion: () => openManage(r.cancelSecret), otraClase: () => empezarOtra(info),
            cambioDeCuenta,
          })
        })()}

        {step.value === config.confirmStep && bookingResult.value && !bookingResult.value.depositRequired && flowType.value !== 'appointments'
          && !claseListaVisible && (
          <Confirmation
            booking={bookingResult.value}
            venueInfo={info}
            onManageBooking={() => {
              openManage(bookingResult.value!.cancelSecret)
            }}
            onNewBooking={() => empezarOtra(info)}
            t={t}
          />
        )}

        {step.value === config.confirmStep && bookingResult.value?.depositRequired && (
          <DepositStep
            booking={bookingResult.value}
            t={t}
            onContinue={() => {
              // After acknowledging deposit, show confirmation
              const result = bookingResult.value!
              bookingResult.value = { ...result, depositRequired: false }
            }}
          />
        )}
      </div>

      {/* Checkout form overlay — accessible modal */}
      {checkoutPackId && ventanaDelIntento.current === intentoDeCompra.current && (
        <CheckoutModal
          // Cada intento, su propia ventana: elegir otro paquete no deja en pantalla el código del anterior, que el SERVIDOR ya
          // consumió (codex r5 #2).
          key={intentoDeCompra.current}
          slug={props.venue}
          negocio={venueInfo.value?.name}
          onEntro={(intento => (r: SesionEmitida) => handleEntroParaComprar(r, intento))(intentoDeCompra.current)}
          entroComo={entroComo?.quien ?? null}
          paquete={checkoutPack?.name ?? null}
          onIrAlPago={irAlPagoConCuenta}
          onOtraCuenta={usarOtraCuenta}
          onClose={cerrarCuenta}
          t={t}
        />
      )}

      {/* Task 12: «Entra para reservar», encima de la clase elegida (sólo mientras sigue siendo ESA clase). */}
      {entrarPara && entrarPara.intento === intentoDeEntrar.current && selectedSlot.value
        && (selectedSlot.value.classSessionId ?? null) === entrarPara.classSessionId && (
        <EntrarModal
          key={entrarPara.intento}
          slug={props.venue}
          negocio={info.name}
          contexto={contextoDeLaElegida()}
          aviso={entrarPara.aviso}
          onEntro={((intento, classSessionId) => (r: SesionEmitida) => alEntrarParaReservar(r, intento, classSessionId))(
            entrarPara.intento, entrarPara.classSessionId,
          )}
          onClose={cerrarEntrar}
          t={t}
        />
      )}

      {/* Credit-packs picker modal — triggered by the top-nav "Comprar
          créditos" button. Picking a pack hands off to the CheckoutModal
          above through handleBuyPack. */}
      {showCreditPacksModal && (
        <CreditPacksModal
          packs={creditPacks.value}
          buyingPackId={buyingPackId}
          onBuy={(pack) => {
            setShowCreditPacksModal(false)
            handleBuyPack(pack)
          }}
          onClose={() => setShowCreditPacksModal(false)}
          locale={props.locale}
          t={t}
        />
      )}

      {/* Avoqado footer — suppressed when the host page owns the chrome. */}
      {!props.hideVenueHeader && (
        <div style={{ marginTop: '32px', textAlign: 'center', paddingBottom: '4px' }}>
          <a href="https://avoqado.io" target="_blank" rel="noopener noreferrer" class="avq-footer-link" style={{ fontSize: '12px', justifyContent: 'center' }}>
            <AvoqadoLogo />
            <span>{t('poweredBy')}</span>
          </a>
        </div>
      )}
    </div>
  )
}
