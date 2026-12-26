import { h } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TFunction } from '../i18n'
import * as api from '../api/booking'
import { DEFAULT_DIAL, detectCountryFromFullNumber, phoneE164 } from '../data/countries'
import {
  epocaDelNegocio, guardarSesion, leerSesion, salidaDe, versionDelToken, type ClienteDeSesion, type SesionEmitida, type Superficie,
} from '../lib/sesionDeCliente'
import { Button } from './ui/Button'
import { CountryPhoneInput } from './ui/CountryPhoneInput'
import { OtpInput } from './ui/OtpInput'
import { Spinner } from './ui/Spinner'

// W6 (S8, P2-1): «Cambiar mi número», dentro de «Mi cuenta» (reservas y la tienda). Nunca se edita el campo: el número NUEVO se prueba
// con su código por WhatsApp, con la sesión de la superficie. Al confirmarlo, el SERVIDOR responde la sesión de REEMPLAZO (las de antes
// de esa ficha dejan de valer): se guarda y la superficie la adopta como al entrar (`onListo`), sin releer lo guardado. La v2 no tiene
// mockup de esta pantalla: copia la de entrar (1k).

type Paso = 'numero' | 'codigo' | 'reentrar' | 'otraFicha'

interface Props {
  slug: string
  superficie: Superficie
  t: TFunction
  /** El token de la superficie AHORA. */
  token: () => string | null
  /** Ya se guardó la sesión de reemplazo: la superficie la adopta. `numero` como se lee («55 9876 5432»). */
  onListo: (r: SesionEmitida, numero: string) => void
  /** «Entrar otra vez» (sesión sin contacto probado) o «Entrar con mi teléfono» (el número es de otra ficha). */
  onReentrar: () => void
  /** Sin él no se pinta «Volver a mi cuenta»: la salida la pone quien la monta. */
  onVolver?: () => void
  /**
   * hz:a5bfc2b4:D1: la clienta de esta sesión, que entró con su correo o con Google y todavía no prueba su WhatsApp. La pantalla dice «Confirma
   * tu WhatsApp», empieza con el que ya tiene su ficha y también acepta ése. Nunca termina en otra cuenta.
   */
  confirmar?: Pick<ClienteDeSesion, 'id' | 'phone'>
  /** Con `confirmar`: es para un pedido de la tienda que lleva algo de su cuenta, no para su salida. Se llega tocando «Pedir». */
  paraPedido?: boolean
  /** Pulido W6: en la tienda, su flecha es el ÚNICO «atrás»: del código se regresa al número con ella, sin «← Atrás» propio. */
  alCambiarAtras?: (atras: (() => void) | null) => void
  /** Un 401 que no es `CUSTOMER_REAUTH_REQUIRED`, o la sesión que lo pidió ya no está guardada: se suelta (nunca la de otra persona). */
  on401: (err: any, token: string) => void
}

const ESPERA_S = 30
/** Como se lee en México: «+525598765432» (o el «5598765432» de una ficha vieja) ⇒ «55 9876 5432»; de otro país, tal cual. */
export const comoSeLee = (tel: string) => {
  const diez = /^(?:\+52)?(\d{10})$/.exec(tel)?.[1]
  return diez ? diez.replace(/(\d{2})(\d{4})(\d{4})/, '$1 $2 $3') : tel
}
const titulo = { fontSize: '18px', fontWeight: '700', color: 'var(--avq-fg, #111827)', margin: '0 0 6px' }
const texto = { fontSize: '14px', color: 'var(--avq-muted-fg, #6b7280)', margin: 0 }
const etiqueta = { display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--avq-fg, #111827)', marginBottom: '6px' }
const columna = { display: 'flex', flexDirection: 'column', gap: '12px' }
const enlace = {
  background: 'none', border: 'none', cursor: 'pointer', padding: '10px 4px', minHeight: '44px',
  color: 'var(--avq-accent, #6366f1)', fontWeight: '500', fontSize: '13px',
}

export function CambiarNumero({ slug, superficie, t, token, onListo, onReentrar, onVolver, on401, alCambiarAtras, confirmar, paraPedido }: Props) {
  const [paso, setPaso] = useState<Paso>('numero')
  // El de su ficha, si lo tiene; uno viejo de 10 dígitos viene sin lada.
  const [inicial] = useState(() => detectCountryFromFullNumber(confirmar?.phone ?? '') ?? { dial: DEFAULT_DIAL, national: confirmar?.phone ?? '' })
  const [dial, setDial] = useState(inicial.dial)
  const [numero, setNumero] = useState(inicial.national)
  const [codigo, setCodigo] = useState('')
  // codex-w5w6-r1 #2: el número al que SÍ se pidió el código, fijado al pedirlo; reenviar y confirmar van a ése, no al del campo.
  const [destino, setDestino] = useState('')
  const [espera, setEspera] = useState(0)
  const [ocupado, setOcupado] = useState(false)
  // `sinRed`: no hubo respuesta (o pasaron 20 s). Es un estado normal: ámbar, no rojo.
  const [error, setError] = useState<{ texto: string; sinRed: boolean } | null>(null)
  const enVuelo = useRef(false)
  const encabezado = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (!espera) return
    const id = setTimeout(() => setEspera(s => s - 1), 1000)
    return () => clearTimeout(id)
  }, [espera])
  // Cada paso nuevo lleva el foco a su título; al abrirse, también (se llegó tocando «Cambiar mi número»). Con `confirmar` puede ser lo primero
  // que se ve al cargar la página: ahí, si lo mueve, lo decide quien la monta.
  const alAbrir = useRef(true)
  useEffect(() => {
    if (!alAbrir.current || !confirmar || paraPedido) encabezado.current?.focus({ preventScroll: true })
    alAbrir.current = false
  }, [paso])
  const alNumero = () => { setError(null); setPaso('numero') }
  useLayoutEffect(() => {
    if (!alCambiarAtras) return
    alCambiarAtras(paso === 'codigo' ? alNumero : null)
    return () => alCambiarAtras(null)
  }, [paso])

  const digitos = numero.replace(/\D/g, '')
  // El mismo número que se manda (`phoneE164` quita la lada que la persona repitió).
  const nuevo = phoneE164(dial, numero)

  function fallar(e: any, tkn: string, enCodigo: boolean) {
    const code = e?.data?.code
    if (e?.status === 401) {
      // La sesión sirve para lo demás: sólo no probó un contacto. Cualquier otro 401 la cierra.
      if (code === 'CUSTOMER_REAUTH_REQUIRED') return confirmar ? onReentrar() : setPaso('reentrar')
      return on401(e, tkn)
    }
    if (code === 'TELEFONO_DE_OTRA_FICHA' && !confirmar) return setPaso('otraFicha')
    if (code === 'TELEFONO_DE_OTRA_FICHA') {
      // Entrar con él la llevaría a otra cuenta, que no es la de su reserva ni la de su paquete: sólo sirve otro número.
      setPaso('numero')
      return setError({ texto: t(paraPedido ? 'salida.deOtraCuentaPedido' : 'salida.deOtraCuenta'), sinRed: false })
    }
    // Sólo un rechazo del SERVIDOR invalida el código escrito; sin red el mismo sigue sirviendo.
    if (enCodigo && e?.status) setCodigo('')
    setError(
      !e?.status ? { texto: t('entrar.sinRed'), sinRed: true }
      : code === 'CUSTOMER_PHONE_SAME' ? { texto: t('cambiarNumero.mismo'), sinRed: false }
      // D17: el SERVIDOR dice que WhatsApp no aceptó el código: no se pasa al paso del código y se puede pedir otro enseguida.
      : code === 'OTP_SEND_FAILED' ? { texto: t('entrar.noSalioWhatsapp'), sinRed: false }
      : e.status === 429 ? { texto: t('entrar.muchosIntentos'), sinRed: false }
      : e.status >= 500 && !code ? { texto: t('errors.generic'), sinRed: false }
      : { texto: e.data?.message || t('errors.generic'), sinRed: false },
    )
  }

  /**
   * Una petición a la vez, con el token de la superficie. Si mientras iba cambió la sesión en este documento (época), no pinta. Salvo
   * `listoDecide`: la respuesta de confirmar decide sola con su regla (abajo), porque un 401 de la sesión vieja también cambia la época.
   */
  async function intentar<T>(llamar: (tkn: string) => Promise<T>, listo: (r: T, tkn: string) => void, listoDecide = false) {
    const tkn = token()
    if (!tkn || enVuelo.current) return
    enVuelo.current = true
    const epoca = epocaDelNegocio(slug)
    const enCodigo = paso === 'codigo'
    setOcupado(true)
    setError(null)
    try {
      const r = await llamar(tkn)
      if (listoDecide || epocaDelNegocio(slug) === epoca) listo(r, tkn)
    } catch (e) {
      if (epocaDelNegocio(slug) === epoca) fallar(e, tkn, enCodigo)
    } finally {
      enVuelo.current = false
      setOcupado(false)
    }
  }

  // Al confirmar, el que su ficha ya tiene no es un cambio (`CUSTOMER_PHONE_SAME`): se prueba con el código de entrar. Dice de cuál es el
  // último código que sí se pidió (sin red, el anterior sigue sirviendo).
  const esElSuyo = useRef(false)
  const pedir = (tkn: string, tel: string): Promise<unknown> => {
    const pedido = api.pedirCambioDeNumero(slug, tkn, tel, superficie)
    return !confirmar ? pedido : pedido.then(() => { esElSuyo.current = false }, async e => {
      if (e?.data?.code !== 'CUSTOMER_PHONE_SAME') throw e
      // Esta segunda petición sale sin sesión: si mientras tanto cerró la suya o entró otra cuenta (en otra pestaña), no se manda y se pide entrar.
      if (leerSesion(slug)?.customer.id !== confirmar.id) throw Object.assign(new Error(), { status: 401 })
      await api.requestOtp(slug, { phone: tel })
      esElSuyo.current = true
    })
  }
  const probar = (tkn: string, tel: string, code: string): Promise<SesionEmitida> => {
    if (!esElSuyo.current) return api.confirmarCambioDeNumero(slug, tkn, tel, code, superficie)
    return api.verifyOtp(slug, { phone: tel, code }).then(r => {
      // Ese código entra a la ficha que encuentre: si no es la de esta sesión (un número repetido en el negocio), no se adopta.
      if ('fichaNueva' in r || r.customer.id !== confirmar?.id) throw Object.assign(new Error(), { status: 409, data: { code: 'TELEFONO_DE_OTRA_FICHA' } })
      return r
    })
  }
  const pedirCodigo = (tel: string, alLlegar: () => void) => void intentar(tkn => pedir(tkn, tel), alLlegar)
  const enviar = (e: Event) => {
    e.preventDefault()
    if (!digitos) return setError({ texto: t('entrar.faltaTelefono'), sinRed: false })
    const tel = nuevo // el que sale en ESTA petición, aunque el campo cambie mientras va
    pedirCodigo(tel, () => {
      setDestino(tel)
      setCodigo('')
      setEspera(ESPERA_S)
      setPaso('codigo')
    })
  }
  const verificar = (valor: string) => {
    if (valor.length < 6) return
    const tel = destino
    const salida = salidaDe(slug)
    void intentar(tkn => probar(tkn, tel, valor), (r, tkn) => {
      // Regla única de la sesión de reemplazo (codex-w5w6-r1 #1, r2 #1 y r3 #1; `inventario-reemplazo-w6.md`): el SERVIDOR ya cambió el
      // número y dejó sin valor toda sesión anterior de ESA ficha. Se escribe y se adopta salvo que, mientras iba, alguien cerrara sesión
      // a propósito (en cualquier pestaña: `salidaDe`), lo guardado sea de OTRA persona, o sea una versión MÁS NUEVA de la misma (otro
      // cambio de número posterior, en otra pestaña). Un 401 de la sesión vieja, una renovación o lo guardado vacío por ese 401 no lo
      // impiden. Si no se escribe, la página queda sin sesión (la suya ya no vale).
      const guardada = leerSesion(slug)
      const vGuardada = guardada ? versionDelToken(guardada.token) : null
      const vNueva = versionDelToken(r.token)
      const masNueva = vGuardada !== null && vNueva !== null && vGuardada > vNueva
      if (salidaDe(slug) !== salida || (guardada && (guardada.customer.id !== r.customer.id || masNueva))) return on401(null, tkn)
      // codex-r3 H7: si el navegador no la deja guardar, no se adopta una sesión que nadie recordará.
      if (guardarSesion(slug, { token: r.token, customer: r.customer, contactos: r.contactos, guardadaEn: Date.now() }) === 'fallo') {
        return setError({ texto: t('entrar.noSeGuardo'), sinRed: false })
      }
      onListo(r, comoSeLee(r.customer.phone || tel))
    }, true)
  }

  const avisoDeError = error && (
    <p role="alert" style={{ fontSize: '13px', margin: 0, color: error.sinRed ? '#92400e' : '#ef4444' }}>{error.texto}</p>
  )
  const cabeza = (tituloTexto: string, intro?: string) => (
    <div style={{ textAlign: 'center', marginBottom: '8px' }}>
      <h2 ref={encabezado} tabIndex={-1} style={{ ...titulo, outline: 'none' }}>{tituloTexto}</h2>
      {intro && <p style={texto}>{intro}</p>}
    </div>
  )
  const volver = onVolver && (
    <button type="button" style={{ ...enlace, color: 'var(--avq-muted-fg, #6b7280)', alignSelf: 'center' }} onClick={onVolver}>
      {t('cuenta.volverACuenta')}
    </button>
  )

  if (paso === 'reentrar')
    return (
      <div class="avq-animate-in" style={columna}>
        {cabeza(t('cambiarNumero.reentrar'), t('cambiarNumero.reentrarAyuda'))}
        <Button fullWidth onClick={onReentrar}>{t('cuenta.entrarOtraVez')}</Button>
        {volver}
      </div>
    )

  // P2-1: el número es de otra ficha y nada se movió. El aviso de las dos fichas (no promete unirlas).
  if (paso === 'otraFicha')
    return (
      <div class="avq-animate-in" style={columna}>
        {cabeza(t('entrar.otraFichaTitulo'), t('entrar.otraFichaTelefono'))}
        <p style={{ ...texto, textAlign: 'center', color: 'var(--avq-fg, #111827)', fontWeight: '600' }}>{t('cambiarNumero.noCambio')}</p>
        <Button variant="outline" fullWidth onClick={onReentrar}>{t('entrar.entrarConTelefono')}</Button>
        {volver}
      </div>
    )

  if (paso === 'codigo')
    return (
      <form class="avq-animate-in" style={columna} onSubmit={e => { e.preventDefault(); verificar(codigo) }}>
        {!alCambiarAtras && (
          <button type="button" style={{ ...enlace, color: 'var(--avq-muted-fg, #6b7280)', alignSelf: 'flex-start' }} onClick={alNumero}>
            <span aria-hidden="true">← </span>{t('entrar.atras')}
          </button>
        )}
        {cabeza(t(confirmar ? 'salida.confirmaTuWhatsapp' : 'cambiarNumero.titulo'))}
        {/* D17: el SERVIDOR no garantiza que el WhatsApp salió: se dice que se pidió y qué hacer si no llega. */}
        <p style={{ ...texto, textAlign: 'center' }}>{t('entrar.pedimosWhatsapp', { numero: comoSeLee(destino) })}</p>
        <div>
          <label style={etiqueta}>{t('otp.codeLabel')}</label>
          <OtpInput value={codigo} onChange={setCodigo} onComplete={verificar} disabled={ocupado} />
        </div>
        {ocupado && <p role="status" style={{ ...texto, fontSize: '13px' }}>{t('entrar.verificando')}</p>}
        {avisoDeError}
        <Button type="submit" fullWidth disabled={ocupado || codigo.length < 6}>{ocupado ? <Spinner size={18} /> : t('cambiarNumero.confirmar')}</Button>
        <button type="button" style={{ ...enlace, alignSelf: 'center', ...(espera > 0 ? { color: 'var(--avq-muted-fg, #6b7280)', cursor: 'default' } : {}) }}
          disabled={espera > 0 || ocupado} onClick={() => pedirCodigo(destino, () => setEspera(ESPERA_S))}>
          {espera > 0 ? t('otp.resendIn', { s: espera }) : t('otp.resend')}
        </button>
      </form>
    )

  return (
    <form class="avq-animate-in" style={columna} onSubmit={enviar}>
      {confirmar ? cabeza(t('salida.confirmaTuWhatsapp'), t(paraPedido ? 'salida.confirmaIntroPedido' : 'salida.confirmaIntro')) : cabeza(t('cambiarNumero.titulo'), t('cambiarNumero.intro'))}
      <div>
        <label style={etiqueta}>{t(confirmar ? 'salida.tuWhatsapp' : 'cambiarNumero.etiqueta')}</label>
        <CountryPhoneInput
          dialCode={dial}
          nationalNumber={numero}
          onDialCodeChange={setDial}
          onNationalNumberChange={v => { setNumero(v); setError(null) }}
          numberPlaceholder={t('form.phonePlaceholder')}
          searchPlaceholder={t('otp.countrySearchPlaceholder')}
          noResultsText={t('otp.countryNoResults')}
        />
      </div>
      {avisoDeError}
      <Button type="submit" fullWidth disabled={ocupado}>{ocupado ? <Spinner size={18} /> : t('otp.sendCode')}</Button>
      {volver}
    </form>
  )
}
