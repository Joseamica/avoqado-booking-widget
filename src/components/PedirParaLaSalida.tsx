import { h, type ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { TFunction } from '../i18n'
import { epocaDe, paginaDe, type Superficie } from '../lib/sesionDeCliente'
import { trackingUrl } from '../order/events'
import { getSalida, ligaDeSalida, type SalidaDisponible } from '../order/salida'
import { lectorDe } from '../state/booking'
import { horaDeLaClase } from './ClassDetailView'
import { idiomaDe } from './ListaDelHorario'

interface PedirParaLaSalidaProps {
  slug: string
  /** El `confirmationCode` de su reserva. */
  codigo: string
  /** Su sesión de ESTE negocio en la página; sin ella no se pregunta. */
  token: string | null
  /** La zona en que esa pantalla enseña las horas. */
  timeZone: string
  superficie?: Superficie
  /** En la tienda, el seguimiento se abre ahí mismo. Por omisión, su liga. */
  onVerPedido?: (trackingToken: string) => void
  t: TFunction
}

/**
 * «¿Algo para cuando salgas?» (hz:a5bfc2b4:D1), en «¡Tu lugar está apartado!» y en sus próximas reservaciones. Nunca estorba: mientras
 * pregunta, con cualquier error o con un motivo que no le sirve saber, no pinta nada. Vuelve a preguntar al regresar a la pestaña (pidió en
 * la tienda, o su cuenta cambió en otra).
 */
export function PedirParaLaSalida({ slug, codigo, token, timeZone, superficie = 'reservas', onVerPedido, t }: PedirParaLaSalidaProps) {
  const conCuenta = !!token
  // De quién es lo leído: con otra cuenta (otra época) u otra reserva ya no se pinta. Una renovación de su sesión no cambia la época.
  const clave = `${slug}|${codigo}|${epocaDe(slug, superficie)}`
  const [leida, setLeida] = useState<{ clave: string; oferta: SalidaDisponible | null } | null>(null)

  useEffect(() => {
    if (!conCuenta) return
    let turno = 0
    const leer = async () => {
      const n = ++turno
      // UNA lectura de lo guardado, y con ésa se manda: si en otra pestaña salió o entró otra cuenta, no se pregunta. Sin soltar la sesión de
      // la página: eso lo decide lo que sí la necesita.
      const guardada = lectorDe(slug, superficie)()
      const suya = guardada?.identidad === paginaDe(slug, superficie)?.identidad ? guardada : null
      const oferta = suya ? await getSalida(slug, codigo, suya.token).catch(() => null) : null
      if (n === turno) setLeida({ clave, oferta })
    }
    const alVolver = () => { if (document.visibilityState === 'visible') void leer() }
    void leer()
    document.addEventListener('visibilitychange', alVolver)
    return () => {
      turno++ // lo que venga en camino ya no se pinta
      document.removeEventListener('visibilitychange', alVolver)
    }
  }, [clave, conCuenta])

  const oferta = conCuenta && leida?.clave === clave ? leida.oferta : null
  if (!oferta) return null
  // Desde reservas, en otra pestaña: «¡Tu lugar está apartado!» no se puede volver a abrir (ni la página del negocio se va).
  const destino = superficie === 'reservas' ? { target: '_blank', rel: 'noopener' } : {}

  if (oferta.permitido) {
    return (
      <Caja texto={<><b style={titulo}>{t('salida.titulo')}</b><span style={detalle}>{t('salida.listo', { hora: horaDeLaClase(oferta.salida, timeZone, idiomaDe(t)) })}</span></>}>
        <a href={ligaDeSalida(slug, codigo)} {...destino} style={boton}>{t('salida.pedir')}</a>
      </Caja>
    )
  }
  if (oferta.motivo === 'LLENO') return <Caja texto={<span style={detalle}>{t('salida.llena')}</span>} />
  if (oferta.motivo === 'YA_PEDISTE') {
    const suPedido = oferta.trackingToken
    return (
      <Caja texto={<b style={titulo}>{t('salida.yaPediste')}</b>}>
        {suPedido && (
          <a
            href={trackingUrl(slug, suPedido)}
            {...destino}
            onClick={onVerPedido && (e => { e.preventDefault(); onVerPedido(suPedido) })}
            style={boton}
          >
            {t('salida.verMiPedido')}
          </a>
        )}
      </Caja>
    )
  }
  return null
}

const Caja = ({ texto, children }: { texto: ComponentChildren; children?: ComponentChildren }) => (
  <div class="avq-animate-in" style={caja}>
    <div style={{ flex: '1 1 140px', minWidth: 0 }}>{texto}</div>
    {children}
  </div>
)

const caja = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px 14px', marginTop: '14px', padding: '14px 16px', borderRadius: '16px',
  textAlign: 'left', background: 'var(--avq-muted, #f5f5f4)', border: '1px solid var(--avq-border, #ece9e6)',
}
const titulo = { display: 'block', fontSize: '16px', fontWeight: '700', lineHeight: '1.35', color: 'var(--avq-fg, #111827)' }
const detalle = { display: 'block', marginTop: '2px', fontSize: '15px', lineHeight: '1.45', color: 'var(--avq-muted-fg, #6b7280)' }
const boton = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', minHeight: '48px', padding: '0 20px', boxSizing: 'border-box',
  borderRadius: 'var(--avq-btn-radius, 14px)', border: '1px solid var(--avq-border, #dcd8d4)', background: 'var(--avq-bg, #ffffff)',
  color: 'var(--avq-fg, #111827)', fontSize: '16px', fontWeight: '600', textDecoration: 'none',
}
