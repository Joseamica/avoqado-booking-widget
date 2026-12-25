import { h } from 'preact'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TFunction } from '../i18n'
import * as api from '../api/booking'
import { DEFAULT_DIAL, phoneE164 } from '../data/countries'
import { epocaDelNegocio, guardarSesion, leerSesion, type FichaNueva, type SesionEmitida } from '../lib/sesionDeCliente'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import { CountryPhoneInput } from './ui/CountryPhoneInput'
import { OtpInput } from './ui/OtpInput'
import { Spinner } from './ui/Spinner'

// W2 (P2-1, mockups v2 1k y 1l): entrar sin contraseña. WhatsApp primero; correo y Google de respaldo. Si el contacto no tiene ficha,
// se pregunta una vez «¿Ya eres cliente…?»: «Sí» prueba el otro contacto y lo liga a ESA ficha (`vincular`); «No» crea la ficha con
// la prueba del primero y su nombre (obligatorio en el alta, founder 14-oct). Dos fichas nunca se unen: se avisa de la otra.

type Paso = 'inicio' | 'contacto' | 'codigo' | 'pregunta' | 'nombre' | 'otraFicha'
type Canal = 'phone' | 'email'

interface Props {
  slug: string
  /** Nombre del negocio para los textos («¿Ya eres cliente de Mindform?»). */
  negocio?: string | null
  t: TFunction
  /** Ya entró: la sesión única ya quedó guardada (W1). */
  onEntro: (s: SesionEmitida) => void
  /**
   * Pulido W6: quien la monta pinta el ÚNICO «atrás» (la tienda). Con esto, aquí no se pinta «← Atrás»: el paso anterior se le presta
   * (`null` en el primer paso, donde su «atrás» ya sale de la pantalla).
   */
  alCambiarAtras?: (atras: (() => void) | null) => void
  /**
   * Quien la monta ya dice para qué se entra (la ventanita «Entra para reservar» de la clase): el primer paso no repite «Entra a tu
   * cuenta» ni su texto. Al entrar con un segundo contacto («Entra con tu otro teléfono o correo») el título sí se enseña.
   */
  sinTituloAlInicio?: boolean
  /** La tienda, al comprar un paquete: para qué se entra, en lugar de «Para usar tus premios, puntos y saldo…» (sólo el primer paso). */
  introAlInicio?: string
  /**
   * hz:a5bfc2b4:D1: se entra por algo que ya es de una cuenta (su reserva). Si ese contacto no tiene ficha no se pregunta «¿Ya eres cliente…?»:
   * sólo se sigue con el otro, que lo liga a la suya.
   */
  sinCuentaNueva?: boolean
}

const ESPERA_S = 30
// Los navegadores de Instagram y Facebook no dejan entrar con Google (Google bloquea las vistas web incrustadas).
const EN_APP = /Instagram|FBAN|FBAV|FB_IAB|FBIOS/i
// D655: el cliente web «Avoqado Consumer Web» del proyecto «avoqado» (avoqado-d0a24); sus orígenes permitidos traen book.avoqado.io y
// pedidos.avoqado.io (13-nov). Es público, no secreto. Va aquí y no en el ambiente: Cloudflare y GitHub compilan cada quien (hz:0ce0cab8:D5).
// Sólo en ésos sirve: en el recuadro (cdn.avoqado.io) Google contestaba «Acceso bloqueado» (hz:dfe25992:D20).
const SITIOS_CON_GOOGLE = ['book.avoqado.io', 'pedidos.avoqado.io']
const ID_DE_GOOGLE = '219752736783-5b44tjebar2d766nij3l5r3vj2rmqjib.apps.googleusercontent.com'

const titulo = { fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', margin: '0 0 6px' }
const texto = { fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', margin: 0 }
const etiqueta = { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)', marginBottom: '6px' }
const columna = { display: 'flex', flexDirection: 'column', gap: '12px' }
const enlace = {
  background: 'none', border: 'none', cursor: 'pointer', padding: '10px 4px', minHeight: '44px',
  color: 'var(--avq-accent, #6366f1)', fontWeight: '500', fontSize: '13px',
}

/** El correo del id token de Google (su parte del medio). Sólo para seguir por código: quien lo prueba es el SERVIDOR. */
function correoDe(idToken: string): string | null {
  try {
    const p = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const email = JSON.parse(atob(p + '==='.slice((p.length + 3) % 4))).email
    return typeof email === 'string' ? email : null
  } catch {
    return null
  }
}

export function EntrarConCuenta({ slug, negocio, t, onEntro, alCambiarAtras, sinTituloAlInicio, introAlInicio, sinCuentaNueva }: Props) {
  const nombreNegocio = negocio || t('entrar.esteNegocio')
  const [paso, setPaso] = useState<Paso>('inicio')
  const [canal, setCanal] = useState<Canal>('phone')
  const [dial, setDial] = useState(DEFAULT_DIAL)
  const [numero, setNumero] = useState('')
  const [correo, setCorreo] = useState('')
  const [codigo, setCodigo] = useState('')
  const [nombre, setNombre] = useState('')
  const [espera, setEspera] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  // `sinRed`: no hubo respuesta (o pasaron 20 s). Es un estado normal: ámbar, no rojo.
  const [error, setError] = useState<{ texto: string; sinRed: boolean } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  // La prueba del PRIMER contacto sin ficha (S7, 15 min): con «Sí» se liga al siguiente; con «No» crea la ficha.
  const [prueba, setPrueba] = useState<{ token: string; contacto: string; canal: Canal } | null>(null)
  // «Sí» con otro contacto que tampoco tiene ficha.
  const [tampoco, setTampoco] = useState<{ contacto: string; canal: Canal } | null>(null)
  const [conOtraFicha, setConOtraFicha] = useState<SesionEmitida | null>(null)
  // codex-w5w6-r4 #3 y r5 #1: a dónde y por qué canal SÍ se pidió el código, fijados al pedirlo (como W6); reenviar, el título, el
  // texto y verificar van ahí, no al campo ni al canal que se eligió después.
  const [enviadoA, setEnviadoA] = useState<{ destino: { phone: string } | { email: string }; visible: string; canal: Canal } | null>(null)
  const idNombre = useId()
  const encabezado = useRef<HTMLHeadingElement>(null)
  const primerPintado = useRef(true)
  /** La época del negocio cuando salió la petición que puede traer una sesión (codex-r8 H3). */
  const epocaAlEmpezar = useRef('')
  // Una petición a la vez, también con dos toques en el mismo turno (`ocupado` aún no se pinta): un «no salió» no se cruza con otra.
  const enVuelo = useRef(false)

  useEffect(() => {
    if (!espera) return
    const id = setTimeout(() => setEspera(s => s - 1), 1000)
    return () => clearTimeout(id)
  }, [espera])
  // Cada paso nuevo lleva el foco a su título (un lector de pantalla oye dónde quedó); al montarse no se lo roba a la página.
  useEffect(() => {
    if (primerPintado.current) primerPintado.current = false
    else encabezado.current?.focus({ preventScroll: true })
  }, [paso])

  const google = !SITIOS_CON_GOOGLE.includes(location.hostname) ? null : EN_APP.test(navigator.userAgent) ? 'enApp' : 'boton'

  const destino = () => (canal === 'phone' ? { phone: phoneE164(dial, numero) } : { email: correo.trim() })
  // Como se lee en México: «55 4442 2262»; de otro país, con su lada.
  const digitos = numero.replace(/\D/g, '')
  // El mismo número que se manda (`phoneE164` quita la lada que la persona repitió: «52 55 4442 2262» se lee «55 4442 2262»).
  const visible = () => {
    if (canal === 'email') return correo.trim()
    const e164 = phoneE164(dial, numero)
    return /^\+52\d{10}$/.test(e164) ? e164.slice(3).replace(/(\d{2})(\d{4})(\d{4})/, '$1 $2 $3') : `+${dial} ${digitos}`
  }

  function reiniciar() {
    setPaso('inicio')
    setPrueba(null)
    setTampoco(null)
    setCodigo('')
    setAviso(null)
  }
  /** `canalDelCodigo`: el del código que se pidió en ESTA petición (pedir o reenviar), para decir por dónde no salió (D17). */
  function fallar(e: any, canalDelCodigo?: Canal) {
    if (canalDelCodigo && e?.data?.code === 'OTP_SEND_FAILED') {
      setError({ texto: t(canalDelCodigo === 'phone' ? 'entrar.noSalioWhatsapp' : 'entrar.noSalioCorreo'), sinRed: false })
    } else if (e?.data?.code === 'CUSTOMER_PROOF_INVALID') {
      reiniciar()
      setError({ texto: t('entrar.pruebaVencida'), sinRed: false })
    } else if (!e?.status) setError({ texto: t('entrar.sinRed'), sinRed: true })
    else if (e.status === 429) setError({ texto: t('entrar.muchosIntentos'), sinRed: false })
    else if (e.status >= 500 && !e.data?.code) setError({ texto: t('errors.generic'), sinRed: false })
    else setError({ texto: e.data?.message || t('errors.generic'), sinRed: false })
  }
  function terminar(r: SesionEmitida | FichaNueva, contacto: string, canalUsado: Canal) {
    // codex-r8 H3: la respuesta llegó después de «Cerrar sesión» u otro cambio de sesión en la página: no guarda nada ni entra.
    if (epocaDelNegocio(slug) !== epocaAlEmpezar.current) {
      reiniciar()
      return
    }
    if ('fichaNueva' in r) {
      if (prueba) setTampoco({ contacto, canal: canalUsado })
      else setPrueba({ token: r.pruebaPendiente, contacto, canal: canalUsado })
      setPaso('pregunta')
      return
    }
    if (guardarSesion(slug, { token: r.token, customer: r.customer, contactos: r.contactos, guardadaEn: Date.now() }) === 'fallo') {
      // codex-r3 H7: el navegador no dejó guardarla (cuota llena, modo privado): no se entra con una sesión que nadie recordará.
      reiniciar()
      setError({ texto: t('entrar.noSeGuardo'), sinRed: false })
      return
    }
    if (r.otraFicha) {
      setConOtraFicha(r)
      setPaso('otraFicha')
    } else onEntro(r)
  }
  async function intentar(fn: () => Promise<void>, canalDelCodigo?: Canal) {
    if (ocupado || enVuelo.current) return
    enVuelo.current = true
    epocaAlEmpezar.current = epocaDelNegocio(slug)
    setOcupado(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      fallar(e, canalDelCodigo)
      // Sólo un rechazo del SERVIDOR invalida lo escrito; sin red el mismo código sigue sirviendo (codex-r2 #6).
      if ((e as any)?.status) setCodigo('')
    } finally {
      enVuelo.current = false
      setOcupado(false)
    }
  }

  const pedirCodigo = (e?: Event) => {
    e?.preventDefault()
    if (canal === 'phone' ? !digitos : !correo.trim()) {
      setError({ texto: t(canal === 'phone' ? 'entrar.faltaTelefono' : 'entrar.faltaCorreo'), sinRed: false })
      return
    }
    setAviso(null)
    const pedido = { destino: destino(), visible: visible(), canal } // el que sale en ESTA petición, aunque el campo cambie mientras va
    void intentar(async () => {
      await api.requestOtp(slug, pedido.destino)
      setEnviadoA(pedido)
      setCodigo('')
      setEspera(ESPERA_S)
      setPaso('codigo')
    }, pedido.canal)
  }
  const reenviar = () => {
    if (espera > 0 || !enviadoA) return
    setAviso(null)
    void intentar(async () => {
      await api.requestOtp(slug, enviadoA.destino)
      setEspera(ESPERA_S)
    }, enviadoA.canal)
  }
  const verificar = (valor: string) => {
    if (valor.length < 6 || !enviadoA) return
    const a = enviadoA
    void intentar(async () => {
      const r = await api.verifyOtp(slug, { ...a.destino, code: valor, ...(prueba ? { vincular: prueba.token } : {}) })
      terminar(r, a.visible, a.canal)
    })
  }
  const conGoogle = (idToken: string) =>
    intentar(async () => {
      try {
        terminar(await api.entrarConGoogle(slug, { idToken, ...(prueba ? { vincular: prueba.token } : {}) }), correoDe(idToken) ?? '', 'email')
      } catch (e: any) {
        if (e?.data?.code !== 'GOOGLE_EMAIL_NOT_TRUSTED') throw e
        // Google no da ese correo por suyo: el SERVIDOR ya le mandó un código ahí. Se confirma por correo, sin pedir otro.
        const c = correoDe(idToken)
        setCanal('email')
        setAviso(t('entrar.googleNoConfiable'))
        if (c) {
          setCorreo(c)
          setEnviadoA({ destino: { email: c }, visible: c, canal: 'email' })
          setCodigo('')
          setEspera(ESPERA_S)
          setPaso('codigo')
        } else setPaso('contacto')
      }
    }, 'email') // codex-r4: si el código de confirmar el correo no salió (`OTP_SEND_FAILED`), el aviso traducido «por correo»
  const crearFicha = (e?: Event) => {
    e?.preventDefault()
    if (!prueba) return
    if (!nombre.trim()) {
      setError({ texto: t('otp.nameRequired'), sinRed: false })
      return
    }
    void intentar(async () => {
      terminar(await api.crearFichaNueva(slug, { pruebaPendiente: prueba.token, firstName: nombre.trim() }), '', 'phone')
    })
  }

  // El paso anterior de cada paso (el «← Atrás» propio o, en la tienda, su flecha). En el primero no hay: se sale de la pantalla.
  const pasoAnterior: (() => void) | null =
    paso === 'contacto' ? () => setPaso('inicio')
    : paso === 'codigo' ? () => { setAviso(null); setPaso('contacto') }
    : paso === 'pregunta' ? reiniciar
    : paso === 'nombre' ? () => setPaso('pregunta')
    : null
  const volverUnPaso = pasoAnterior && (() => { setError(null); pasoAnterior() })
  // useLayoutEffect: en el mismo pintado del paso, antes de que pueda llegar otro toque (codex-pulido-r1 #3).
  useLayoutEffect(() => {
    if (!alCambiarAtras) return
    alCambiarAtras(volverUnPaso)
    return () => alCambiarAtras(null)
  }, [paso])

  const avisoDeError = error && (
    <p role="alert" style={{ fontSize: '13px', margin: 0, color: error.sinRed ? '#92400e' : '#ef4444' }}>{error.texto}</p>
  )
  const atras = () => !alCambiarAtras && volverUnPaso && (
    <button type="button" style={{ ...enlace, color: 'var(--avq-muted-fg, #6b7280)', alignSelf: 'flex-start' }} onClick={volverUnPaso}>
      <span aria-hidden="true">← </span>{t('entrar.atras')}
    </button>
  )
  const cabeza = (tituloTexto: string, intro?: string) => (
    <div style={{ textAlign: 'center', marginBottom: '8px' }}>
      <h2 ref={encabezado} tabIndex={-1} style={{ ...titulo, outline: 'none' }}>{tituloTexto}</h2>
      {intro && <p style={texto}>{intro}</p>}
    </div>
  )

  if (paso === 'inicio')
    return (
      <div class="avq-animate-in" style={columna}>
        {(prueba || !sinTituloAlInicio) && cabeza(
          prueba ? t('entrar.tituloOtro') : t('entrar.titulo'),
          prueba ? t('entrar.introOtro') : introAlInicio ?? t('entrar.intro', { negocio: nombreNegocio }),
        )}
        <div data-testid="avq-entrar-opciones" style={columna}>
          <Button fullWidth onClick={() => { setCanal('phone'); setError(null); setPaso('contacto') }}>{t('entrar.whatsapp')}</Button>
          <Button variant="outline" fullWidth onClick={() => { setCanal('email'); setError(null); setPaso('contacto') }}>{t('entrar.correo')}</Button>
          {google === 'boton' && <BotonDeGoogle clientId={ID_DE_GOOGLE} onCredencial={c => void conGoogle(c)} />}
          {google === 'enApp' && <p style={{ ...texto, fontSize: '13px', textAlign: 'center' }}>{t('entrar.googleEnApp')}</p>}
        </div>
        {ocupado && <div role="status" style={{ display: 'flex', justifyContent: 'center' }}><Spinner size={18} /></div>}
        {avisoDeError}
      </div>
    )

  if (paso === 'contacto')
    return (
      <form class="avq-animate-in" style={columna} onSubmit={pedirCodigo}>
        {atras()}
        {cabeza(canal === 'phone' ? t('otp.title') : t('otp.titleEmail'))}
        {aviso && <p role="status" style={texto}>{aviso}</p>}
        {canal === 'phone' ? (
          <div>
            <label style={etiqueta}>{t('otp.phoneLabel')}</label>
            <CountryPhoneInput
              dialCode={dial}
              nationalNumber={numero}
              onDialCodeChange={setDial}
              onNationalNumberChange={setNumero}
              numberPlaceholder={t('form.phonePlaceholder')}
              searchPlaceholder={t('otp.countrySearchPlaceholder')}
              noResultsText={t('otp.countryNoResults')}
            />
          </div>
        ) : (
          <div>
            <label style={etiqueta}>{t('otp.emailLabel')}</label>
            <Input type="email" value={correo} autoComplete="email" placeholder={t('form.emailPlaceholder')}
              onInput={e => setCorreo((e.target as HTMLInputElement).value)} />
          </div>
        )}
        {avisoDeError}
        <Button type="submit" fullWidth disabled={ocupado}>{ocupado ? <Spinner size={18} /> : t('otp.sendCode')}</Button>
      </form>
    )

  if (paso === 'codigo') {
    const porWhatsapp = (enviadoA?.canal ?? canal) === 'phone'
    return (
      <form class="avq-animate-in" style={columna} onSubmit={e => { e.preventDefault(); verificar(codigo) }}>
        {atras()}
        {cabeza(porWhatsapp ? t('otp.title') : t('otp.titleEmail'))}
        {aviso && <p role="status" style={{ ...texto, color: 'var(--avq-fg, #111827)', textAlign: 'center' }}>{aviso}</p>}
        {/* D17: el SERVIDOR no garantiza que el código salió (`requestOtp` responde igual): se dice que se pidió y qué hacer si no llega. */}
        <p style={{ ...texto, textAlign: 'center' }}>
          {porWhatsapp ? t('entrar.pedimosWhatsapp', { numero: enviadoA?.visible ?? '' }) : t('entrar.pedimosCorreo', { correo: enviadoA?.visible ?? '' })}
        </p>
        <div>
          <label style={etiqueta}>{t('otp.codeLabel')}</label>
          <OtpInput value={codigo} onChange={setCodigo} onComplete={verificar} disabled={ocupado} />
        </div>
        {ocupado && <p role="status" style={{ ...texto, fontSize: '13px' }}>{t('entrar.verificando')}</p>}
        {avisoDeError}
        <Button type="submit" fullWidth disabled={ocupado || codigo.length < 6}>{ocupado ? <Spinner size={18} /> : t('otp.verify')}</Button>
        <button type="button" style={{ ...enlace, alignSelf: 'center', ...(espera > 0 ? { color: 'var(--avq-muted-fg, #6b7280)', cursor: 'default' } : {}) }}
          disabled={espera > 0 || ocupado} onClick={reenviar}>
          {espera > 0 ? t('otp.resendIn', { s: espera }) : t('otp.resend')}
        </button>
      </form>
    )
  }

  if (paso === 'pregunta') {
    const de = tampoco ?? prueba!
    const llave = `entrar.${tampoco ? 'tampoco' : 'noEncontramos'}${de.canal === 'phone' ? 'Telefono' : 'Correo'}`
    return (
      <div class="avq-animate-in" style={columna}>
        {atras()}
        {cabeza(
          sinCuentaNueva ? t('entrar.tituloOtro') : t('entrar.yaEresCliente', { negocio: nombreNegocio }),
          `${t(llave, { contacto: de.contacto })} ${t('entrar.siVienes')}`,
        )}
        {/* Los dos pesan igual a propósito: un «No» por prisa le crea una ficha en cero. Llenos en gris neutro (mockup 1l, `btn neu`). */}
        <Button variant="secondary" fullWidth onClick={() => { setTampoco(null); setError(null); setPaso('inicio') }}>{t(sinCuentaNueva ? 'entrar.seguir' : 'entrar.si')}</Button>
        {!sinCuentaNueva && <Button variant="secondary" fullWidth onClick={() => { setError(null); setPaso('nombre') }}>{t('entrar.no')}</Button>}
        {avisoDeError}
      </div>
    )
  }

  if (paso === 'nombre')
    return (
      <form class="avq-animate-in" style={columna} onSubmit={crearFicha}>
        {atras()}
        <div style={{ textAlign: 'center', marginBottom: '8px' }}>
          <h2 ref={encabezado} tabIndex={-1} style={{ ...titulo, outline: 'none' }}><label for={idNombre}>{t('otp.nameLabel')}</label></h2>
          <p style={texto}>{t('entrar.nombreAyuda', { negocio: nombreNegocio })}</p>
        </div>
        <Input id={idNombre} value={nombre} maxLength={60} autoComplete="given-name" placeholder={t('otp.namePlaceholder')}
          onInput={e => setNombre((e.target as HTMLInputElement).value)} />
        {avisoDeError}
        <Button type="submit" fullWidth disabled={ocupado}>{ocupado ? <Spinner size={18} /> : t('entrar.crearCuenta')}</Button>
      </form>
    )

  // Entró, y uno de sus contactos tiene beneficios en otra ficha. No se promete unirlas: se le dice con cuál entrar.
  const otra = conOtraFicha!.otraFicha!
  // «Seguir» sólo con la sesión que sigue guardada: si mientras tanto salió (o entró otra) en otra página, no se revive (codex-r3 H6).
  const seguir = () => {
    if (leerSesion(slug)?.token === conOtraFicha!.token) return onEntro(conOtraFicha!)
    reiniciar()
    setError({ texto: t('entrar.sesionCerrada'), sinRed: false })
  }
  return (
    <div class="avq-animate-in" style={columna}>
      {cabeza(t('entrar.otraFichaTitulo'), t(otra.contacto === 'EMAIL' ? 'entrar.otraFichaCorreo' : 'entrar.otraFichaTelefono'))}
      <Button variant="outline" fullWidth onClick={() => { reiniciar(); setCanal(otra.contacto === 'EMAIL' ? 'email' : 'phone'); setPaso('contacto') }}>
        {t(otra.contacto === 'EMAIL' ? 'entrar.entrarConCorreo' : 'entrar.entrarConTelefono')}
      </Button>
      <Button fullWidth onClick={seguir}>{t('entrar.seguir')}</Button>
    </div>
  )
}

// ---- Google (Google Identity Services) ----

let gis: Promise<any> | null = null
function cargarGoogle(): Promise<any> {
  const w = window as any
  if (w.google?.accounts?.id) return Promise.resolve(w.google)
  gis ??= new Promise((ok, mal) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => (w.google?.accounts?.id ? ok(w.google) : mal(new Error('sin Google')))
    s.onerror = () => {
      gis = null
      mal(new Error('sin Google'))
    }
    document.head.appendChild(s)
  })
  return gis
}

/**
 * El botón lo pinta Google (sus reglas de marca no dejan uno propio; su texto lo pone Google en el idioma del navegador). Si su
 * script no carga (sin red, bloqueado), no se enseña: WhatsApp y correo siguen.
 */
function BotonDeGoogle({ clientId, onCredencial }: { clientId: string; onCredencial: (idToken: string) => void }) {
  const caja = useRef<HTMLDivElement>(null)
  const alEntrar = useRef(onCredencial)
  alEntrar.current = onCredencial
  const [falla, setFalla] = useState(false)
  useEffect(() => {
    let vivo = true
    cargarGoogle().then(
      g => {
        if (!vivo || !caja.current) return
        g.accounts.id.initialize({
          client_id: clientId,
          callback: (r: { credential?: string }) => r.credential && alEntrar.current(r.credential),
        })
        g.accounts.id.renderButton(caja.current, {
          theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill',
          width: Math.min(400, Math.max(200, caja.current.offsetWidth || 320)),
        })
      },
      () => vivo && setFalla(true),
    )
    return () => {
      vivo = false
    }
  }, [clientId])
  if (falla) return null
  return <div data-testid="avq-entrar-google" ref={caja} style={{ display: 'flex', justifyContent: 'center', minHeight: '44px' }} />
}
