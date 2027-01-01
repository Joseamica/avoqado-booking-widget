// W1 (P2-2): UNA sesión de cliente por negocio para reservas y pedidos (el token `customer_session` del SERVIDOR, S6).
// - En `*.avoqado.io` vive en una cookie de `avoqado.io`: `book.avoqado.io` y `pedidos.avoqado.io` son el mismo sitio y la comparten.
//   La escribe el WIDGET (legible por JS: la misma exposición que el `localStorage` de hoy; decisión 3 del plan).
// - Incrustado en la página de un negocio, vive en el `localStorage` de esa página.
// - Sin almacenamiento (o una cookie que el navegador no guarda), en memoria: dura lo que dura la pestaña.
// Sin sesión nueva, cada superficie sigue con su token de hoy (`avq_order_session:<slug>`, `avq_customer_token:<slug>`), sólo para lo
// de hoy. «Salir» borra la sesión y esos dos.

export interface ContactoProbado {
  tipo: 'PHONE' | 'EMAIL'
  valor: string
  metodo: 'WHATSAPP' | 'EMAIL_CODE' | 'GOOGLE'
  probadoEn: number
}
export interface ClienteDeSesion {
  id: string
  firstName: string | null
  lastName: string | null
  email: string | null
  phone: string | null
}
export interface SesionDeCliente {
  token: string
  customer: ClienteDeSesion
  contactos: ContactoProbado[]
  /** ms; la sesión dura 30 días desde que se guardó o se renovó. */
  guardadaEn: number
}
/** La respuesta de toda entrada del SERVIDOR (código, Google, ficha nueva; S7). */
export interface SesionEmitida {
  token: string
  customer: ClienteDeSesion
  contactos: ContactoProbado[]
  avisos?: Array<'FICHA_CON_OTRO_TELEFONO' | 'FICHA_CON_OTRO_CORREO'>
  otraFicha?: { contacto: 'PHONE' | 'EMAIL'; enmascarado: string } | null
}
/** Sin ficha con ese contacto y con «¿ya eres cliente?»: la prueba firmada (15 min) para crearla o ligarla después. */
export interface FichaNueva {
  fichaNueva: true
  pruebaPendiente: string
}

const TREINTA_DIAS_S = 30 * 24 * 60 * 60

/** Lo que firmó el SERVIDOR en el token, leído sin verificar (sólo para reconocer la sesión); `null` si no se lee. */
function cargaDelToken(token: string): any {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(p + '==='.slice((p.length + 3) % 4)))
  } catch {
    return null
  }
}
/** La versión de sesión que firmó el SERVIDOR (`v` del token; S6). `null` si el token no trae una legible. */
export function versionDelToken(token: string): number | null {
  const v = cargaDelToken(token)?.v
  return Number.isInteger(v) ? v : null
}
/** La ficha del token (`sub`: la clienta que resuelve el SERVIDOR, en la sesión única y en los tokens de hoy). `null` si no se lee. */
export function clienteDelToken(token: string): string | null {
  const sub = cargaDelToken(token)?.sub
  return typeof sub === 'string' ? sub : null
}

/**
 * Plan 2 r3 #1: un folio GUARDADO que este navegador recuerda lo ve sólo su dueña. Sin sesión, sí (la invitada o quien lo sigue por su
 * enlace); con sesión, sólo si es la ficha que lo pidió (`cliente`). Sin `cliente` (referencia de antes) o con la ficha de la sesión
 * ilegible, no: falla cerrado. La misma regla en el aviso del menú y en «Mi cuenta».
 */
export const guardadoVisible = (cliente: string | undefined, conSesion: boolean, fichaDeLaSesion: string | null | undefined): boolean =>
  !conSesion || (!!cliente && cliente === fichaDeLaSesion)

/**
 * Qué sesión es: la ficha, la versión con que se firmó y los contactos probados. Una renovación (`x-customer-session`) conserva los
 * tres; otra entrada (otra versión tras revocar, otra prueba del contacto, otra ficha) no (codex-r5 E3).
 */
export const identidadDe = (s: Pick<SesionDeCliente, 'token' | 'customer' | 'contactos'>): string =>
  `${s.customer.id}|v${versionDelToken(s.token) ?? ''}|${JSON.stringify(s.contactos)}`
const enMemoria = new Map<string, SesionDeCliente>()
/** Lo último que guardó o borró ESTA página en cada negocio (`identidadDe`; «» si salió). Si lo guardado es otra cosa, lo escribió otra pestaña. */
const deEstaPagina = new Map<string, string>()
export const loEscribioEstaPagina = (slug: string, identidad: string): boolean => deEstaPagina.get(slug) === identidad

export const esDeAvoqado = (host: string = location.hostname): boolean => host === 'avoqado.io' || host.endsWith('.avoqado.io')

const nombreCookie = (slug: string) => `avq_sesion_${encodeURIComponent(slug)}`
// «Salió»: el localStorage de la OTRA página (book. o pedidos.) no se puede borrar desde ésta. Esta marca compartida le dice que
// no use su token de hoy. Dura lo que vive un token de hoy (30 días): la tienda nueva ya no fabrica tokens de hoy.
const nombreSalida = (slug: string) => `avq_salio_${encodeURIComponent(slug)}`
const llaveLocal = (slug: string) => `avq_sesion:${slug}`

function leerCookie(nombre: string): string | null {
  for (const parte of document.cookie.split('; ')) {
    const i = parte.indexOf('=')
    if (i > 0 && parte.slice(0, i) === nombre) return decodeURIComponent(parte.slice(i + 1))
  }
  return null
}
function escribirCookie(nombre: string, valor: string | null): void {
  const vida = valor === null ? 0 : TREINTA_DIAS_S
  document.cookie = `${nombre}=${valor === null ? '' : encodeURIComponent(valor)}; Domain=avoqado.io; Path=/; Secure; SameSite=Lax; Max-Age=${vida}`
}

function valida(x: any): SesionDeCliente | null {
  if (!x || typeof x.token !== 'string' || !x.token || typeof x.customer?.id !== 'string' || !Array.isArray(x.contactos)) return null
  if (!Number.isFinite(x.guardadaEn) || Date.now() - x.guardadaEn >= TREINTA_DIAS_S * 1000) return null
  return { token: x.token, customer: x.customer, contactos: x.contactos, guardadaEn: x.guardadaEn }
}

/** ¿Hay dónde guardar (la cookie en avoqado.io, el localStorage fuera)? Se prueba escribiendo y leyendo. */
function hayAlmacenamiento(): boolean {
  try {
    if (!esDeAvoqado()) {
      localStorage.setItem('avq_prueba', '1')
      localStorage.removeItem('avq_prueba')
      return true
    }
    escribirCookie('avq_prueba', '1')
    const ok = leerCookie('avq_prueba') === '1'
    escribirCookie('avq_prueba', null)
    return ok
  } catch {
    return false
  }
}

/**
 * La sesión vigente, leída AHORA de lo guardado (la única fuente de verdad: otras pestañas y la otra página la cambian). La copia en
 * memoria sólo vale si no hay ningún almacenamiento; nunca le gana a lo guardado ni sobrevive a un «Salir» guardado (codex-r2 #2).
 */
export function leerSesion(slug: string): SesionDeCliente | null {
  let crudo: string | null = null
  try {
    crudo = esDeAvoqado() ? leerCookie(nombreCookie(slug)) : localStorage.getItem(llaveLocal(slug))
  } catch {
    /* sin almacenamiento */
  }
  if (crudo) {
    try {
      return valida(JSON.parse(crudo))
    } catch {
      return null // basura
    }
  }
  if (!enMemoria.has(slug)) return null
  if (hayAlmacenamiento()) {
    enMemoria.delete(slug)
    return null
  }
  return valida(enMemoria.get(slug))
}

/** ¿«Salir» (o un 401) pasó en la otra página de avoqado.io? Entonces el token de hoy de ésta ya no se usa. */
export function salioEnOtraPagina(slug: string): boolean {
  try {
    return esDeAvoqado() && leerCookie(nombreSalida(slug)) !== null
  } catch {
    return false
  }
}

// W6 (codex-w5w6-r2): la marca de «Cerrar sesión» A PROPÓSITO (no un 401), compartida entre pestañas y páginas como la sesión. Quien
// recibe una sesión de reemplazo («Cambiar mi número») la compara para no revivir una salida; un 401 no la deja (la sesión vieja deja de
// valer justo por el cambio de número).
const nombreCerro = (slug: string) => `avq_cerro_${encodeURIComponent(slug)}`
const cerroEnMemoria = new Map<string, string>()
export function registrarSalida(slug: string): void {
  const v = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  cerroEnMemoria.set(slug, v)
  try {
    if (esDeAvoqado()) escribirCookie(nombreCerro(slug), v)
    else localStorage.setItem(`avq_cerro:${slug}`, v)
  } catch {
    /* sin almacenamiento: sólo esta pestaña */
  }
}
export function salidaDe(slug: string): string | null {
  try {
    const v = esDeAvoqado() ? leerCookie(nombreCerro(slug)) : localStorage.getItem(`avq_cerro:${slug}`)
    if (v !== null) return v
  } catch {
    /* sin almacenamiento */
  }
  return cerroEnMemoria.get(slug) ?? null
}

/**
 * D661 (ronda 3): la compra con tarjeta que la tienda comparte entre pestañas (`order/attempt.ts`) lleva los datos y la sesión de quien la
 * empezó: «Cerrar sesión» la borra (`soltarLaPagina`). Ronda 4 (Ruling 54 extendida): también los intentos de salidas de clase de la pestaña;
 * al de la tienda normal le quita los datos y le deja la llave, para saber cómo terminó (hz:16b4e757:D4).
 */
export const llaveCompraConTarjeta = (slug: string) => `avq_card_attempt:${slug}`
export const llaveIntentoDePedido = (slug: string) => `avq_order_attempt:${slug}`
/**
 * hz:a5bfc2b4:D1: lo que la clienta arma para la salida de una clase (carrito e intento) se guarda aparte de lo de la tienda y de lo de otra
 * salida: con esto en lugar del slug (que nunca trae «:»).
 */
export const ambitoDeSalida = (slug: string, codigo: string) => `${slug}:salida:${codigo}`

/** Los dos tokens de hoy de ese negocio (pedidos y reservas). */
function quitarTokensDeHoy(slug: string): void {
  for (const k of [`avq_order_session:${slug}`, `avq_customer_token:${slug}`, `avq_customer_info:${slug}`]) {
    try {
      localStorage.removeItem(k)
    } catch {
      /* sin almacenamiento */
    }
  }
}

/**
 * `guardada`: en la cookie o el localStorage. `memoria`: no hay ningún almacenamiento, vive en esta pestaña. `fallo`: sí hay
 * almacenamiento pero esta sesión no se pudo guardar (cuota llena, cookie de más de 4 KB): no queda sesión, y como tampoco debe quedar
 * la de antes (quizá de otra ficha), se quitan la copia guardada y los tokens de hoy (codex-r3 H7). La tienda dice «No pudimos guardar
 * tu sesión en este navegador».
 */
export function guardarSesion(slug: string, s: SesionDeCliente): 'guardada' | 'memoria' | 'fallo' {
  const texto = JSON.stringify(s)
  deEstaPagina.set(slug, identidadDe(s))
  let guardada = false
  try {
    if (esDeAvoqado()) {
      escribirCookie(nombreCookie(slug), texto)
      // El navegador puede no guardarla (cookies bloqueadas o más de 4 KB) sin avisar: se comprueba leyéndola.
      guardada = leerCookie(nombreCookie(slug)) === texto
    } else {
      localStorage.setItem(llaveLocal(slug), texto)
      guardada = true
    }
  } catch {
    /* sin almacenamiento o lleno */
  }
  enMemoria.delete(slug)
  if (guardada) return 'guardada'
  try {
    if (esDeAvoqado()) escribirCookie(nombreCookie(slug), null)
    else localStorage.removeItem(llaveLocal(slug))
  } catch {
    /* sin almacenamiento */
  }
  quitarTokensDeHoy(slug)
  if (hayAlmacenamiento()) {
    deEstaPagina.set(slug, '') // no quedó ninguna
    return 'fallo'
  }
  enMemoria.set(slug, s)
  return 'memoria'
}

/** «Salir»: la sesión única y los dos tokens de hoy de ese negocio. */
export function borrarSesion(slug: string): void {
  deEstaPagina.set(slug, '')
  enMemoria.delete(slug)
  try {
    if (esDeAvoqado()) {
      escribirCookie(nombreCookie(slug), null)
      escribirCookie(nombreSalida(slug), '1')
    }
  } catch {
    /* sin cookies */
  }
  try {
    localStorage.removeItem(llaveLocal(slug))
  } catch {
    /* sin almacenamiento */
  }
  quitarTokensDeHoy(slug)
}

/**
 * S6: una sesión de más de un día vuelve con otra de 30 días en `x-customer-session` (mismos contactos y versión). Sólo reemplaza a la
 * guardada si es la que se mandó (`enviado`): una respuesta tardía de una sesión que ya cambió (otra ficha, otra versión) no la pisa.
 */
export function aplicarRenovacion(slug: string, headers: Headers | undefined, enviado: string): string | null {
  const nuevo = headers?.get?.('x-customer-session')
  const actual = nuevo ? leerSesion(slug) : null
  if (!nuevo || !actual || actual.token !== enviado) return null
  guardarSesion(slug, { ...actual, token: nuevo, guardadaEn: Date.now() })
  return nuevo
}

// ── El guardián de la página (W1, «A refinada», founder 11-nov) ───────────────────────────────────────────────────────────────────
// Cada SUPERFICIE (reservas y portal; tienda y seguimiento) toma la sesión UNA vez al montarse (al crear o montar su elemento, nunca al
// primer uso) y después vive sola, aunque el elemento se vuelva a crear (idioma, venue, pedido, canal). Entrar o salir en una superficie
// guarda en el almacenamiento para las páginas que se abran después, pero NO cambia a las otras superficies ya montadas en el mismo
// documento: ésas nunca toman la nueva (se enteran al recargar). Entre páginas se comparte sólo al abrir. Así un pedido o una cotización
// de una superficie nunca sale con la sesión que entró en otra (codex-r8 H1 y H2, imposibles por construcción).

/** Lo que una superficie lee AHORA de lo guardado: la sesión única (`identidadDe`) o su token de hoy (`hoy:<superficie>|<token>`). */
export interface Lectura { token: string; identidad: string; datos?: unknown }
export type Superficie = 'reservas' | 'pedidos'
/** `linaje`: los tokens de ESTA sesión en la superficie (el de la entrada y sus renovaciones). */
export interface Pagina { token: string; identidad: string; linaje: string[]; datos?: unknown }

/** Una entrada por negocio y superficie (`<slug>|<superficie>`). */
const paginas = new Map<string, Pagina | null>()
const epocas = new Map<string, number>()
const oyentes: Array<(slug: string, afecta: Superficie[], misma: boolean) => void> = []
const clave = (slug: string, s: Superficie) => `${slug}|${s}`

/** Época de la sesión de `s` en ese negocio: sube cada vez que cambia quién está adentro. Una respuesta de otra época no se pinta. */
export const epocaDe = (slug: string, s: Superficie): number => epocas.get(clave(slug, s)) ?? 0
/**
 * La época de TODO el negocio en la página (cualquier superficie). Una entrada que se pidió antes de que cambiara (salió, entró otra,
 * se soltó) llega tarde: no guarda nada (codex-r8 H3).
 */
export const epocaDelNegocio = (slug: string): string => `${epocaDe(slug, 'reservas')}|${epocaDe(slug, 'pedidos')}`
/** La sesión de la superficie `s` en esta página (sólo suya). */
export const paginaDe = (slug: string, s: Superficie): Pagina | null => paginas.get(clave(slug, s)) ?? null
/** Reservas repinta sus señales con cada cambio de SU superficie. Devuelve «dejar de oír» («Mi cuenta» se monta y se desmonta). */
export const alCambiarLaPagina = (f: (slug: string, afecta: Superficie[], misma: boolean) => void): (() => void) => {
  oyentes.push(f)
  return () => { const i = oyentes.indexOf(f); if (i >= 0) oyentes.splice(i, 1) }
}

/** El único que cambia la sesión de la superficie `s`: sólo la de `s`, nunca la de otra. */
export function fijarPagina(slug: string, s: Superficie, l: Lectura | null): void {
  const antes = paginaDe(slug, s)
  const misma = (antes?.identidad ?? null) === (l?.identidad ?? null)
  const linaje = !l ? [] : misma && antes ? [...antes.linaje.filter(t => t !== l.token), l.token] : [l.token]
  paginas.set(clave(slug, s), l && { token: l.token, identidad: l.identidad, linaje, datos: l.datos })
  if (!misma) epocas.set(clave(slug, s), epocaDe(slug, s) + 1)
  for (const f of oyentes) f(slug, [s], misma)
}

/** Abrir: al crear o montar el elemento de `s`. La PRIMERA vez de esa superficie en el documento toma lo guardado; después, nunca. */
export function abrirPagina(slug: string, s: Superficie, leer: () => Lectura | null): void {
  if (!paginas.has(clave(slug, s))) fijarPagina(slug, s, leer())
}

/** Lo que una superficie adopta de una sesión única que tiene en la mano (la que acaba de guardar o de recibir al entrar). */
export const lecturaDe = (x: Pick<SesionDeCliente, 'token' | 'customer' | 'contactos'>): Lectura =>
  ({ token: x.token, identidad: identidadDe(x), datos: x.customer })

/**
 * «Leer y validar UNA vez» (r11): la sesión con que MANDA la superficie `s`, de UNA sola lectura de lo guardado, y ESA misma lectura es
 * la que se devuelve para mandar (validar A y volver a leer podía mandar B si otra pestaña escribía en medio; codex-r10). Es la suya
 * mientras siga guardada (si otra pestaña la renovó, la renovada: es la misma sesión). Si ya no (salió, entró otra ficha, se borró),
 * queda sin sesión; nunca toma otra. `delLlamador`: un token de una sesión que ya no es la de la superficie (un sondeo de antes de salir
 * y volver a entrar) no sale, ni con la de ahora (codex-r5 E6). Nadie fuera de aquí valida y luego relee.
 */
export function sesionParaMandar<L extends Lectura>(slug: string, s: Superficie, leer: () => L | null, delLlamador?: string | null): L | null {
  const p = paginaDe(slug, s)
  if (!p) return null
  if (delLlamador && !p.linaje.includes(delLlamador)) return null
  const l = leer()
  if (l && l.identidad === p.identidad) {
    if (l.token !== p.token) fijarPagina(slug, s, l)
    return l
  }
  fijarPagina(slug, s, null)
  return null
}
export const tokenDeLaPagina = (slug: string, s: Superficie, leer: () => Lectura | null, delLlamador?: string | null): string | null =>
  sesionParaMandar(slug, s, leer, delLlamador)?.token ?? null

/**
 * «Entró aquí» (r11): guarda la sesión y la superficie adopta EXACTAMENTE ésa, sin volver a leer (otra pestaña pudo escribir otra
 * justo después). Si no se pudo guardar, no la adopta.
 */
export function entrarAqui(
  slug: string, s: Superficie, sesion: SesionDeCliente, comoLectura: (x: SesionDeCliente) => Lectura = lecturaDe,
): 'guardada' | 'memoria' | 'fallo' {
  const r = guardarSesion(slug, sesion)
  if (r !== 'fallo') fijarPagina(slug, s, comoLectura(sesion))
  return r
}

/** El SERVIDOR renovó (`x-customer-session`) un token que mandó la página: sigue con el renovado. */
export function renovarLaPagina(slug: string, s: Superficie, enviado: string, leer: () => Lectura | null): void {
  const p = paginaDe(slug, s)
  const l = leer()
  if (p?.linaje.includes(enviado) && l?.identidad === p.identidad) fijarPagina(slug, s, l)
}

/**
 * Sin `tokenQueFallo`: «Cerrar sesión» (también lo que dice `llaveCompraConTarjeta`). Con
 * él: un 401 (el intento se queda: espera a que ella entre otra vez). La superficie queda sin sesión (si era suya), y lo guardado se borra
 * SÓLO si sigue siendo esa misma sesión: el token que falló, o la sesión de la superficie con su renovación (misma identidad; codex-r5 E5,
 * r6 #2). Una sesión más nueva que guardó otra superficie u otra pestaña nunca se borra, y una respuesta tardía de una sesión anterior no
 * saca a la de ahora.
 */
export function soltarLaPagina(slug: string, s: Superficie, tokenQueFallo: string | undefined, leer: () => Lectura | null): void {
  const p = paginaDe(slug, s)
  const deLaPagina = tokenQueFallo === undefined || !!p?.linaje.includes(tokenQueFallo)
  const l = leer()
  const laMismaGuardada = !!p && !!l && l.identidad === p.identidad
  if ((!!tokenQueFallo && l?.token === tokenQueFallo) || (deLaPagina && laMismaGuardada)) borrarSesion(slug)
  if (tokenQueFallo === undefined) {
    registrarSalida(slug)
    try {
      localStorage.removeItem(llaveCompraConTarjeta(slug))
    } catch {
      /* sin almacenamiento no hubo compra compartida */
    }
    const suyo = llaveIntentoDePedido(slug)
    try {
      for (const k of Object.keys(sessionStorage)) if (k.startsWith(ambitoDeSalida(suyo, ''))) sessionStorage.removeItem(k)
    } catch {
      /* sin almacenamiento no hubo intento */
    }
    // hz:16b4e757:D4: los de la tienda normal quizá sí se crearon. Se quedan su llave y su ficha; su pedido, sus datos (la identidad trae su
    // teléfono y su correo) y su token, no.
    for (const almacen of ['localStorage', 'sessionStorage'] as const) {
      try {
        const crudo = JSON.parse(window[almacen].getItem(suyo) ?? 'null')
        if (!crudo) continue
        window[almacen].setItem(suyo, JSON.stringify((Array.isArray(crudo) ? crudo : [crudo]).map(({ body, token, identidad, ...resto }) => ({
          ...resto, cliente: resto.cliente ?? (token ? clienteDelToken(token) : null), salio: resto.salio ?? null,
        }))))
      } catch {
        /* dañado o sin almacenamiento: no hay intento */
      }
    }
  }
  if (deLaPagina) fijarPagina(slug, s, null)
}

/** Sólo para pruebas: un documento nuevo (cada prueba es una carga de página). */
export function documentoNuevoParaPruebas(): void {
  paginas.clear()
  deEstaPagina.clear()
  epocas.clear()
  cerroEnMemoria.clear()
}
