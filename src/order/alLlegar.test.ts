import { describe, expect, it } from 'vitest'
import { camposDeModalidad, infoParaSalida, modalidadDe, puedePedir, tarjetaAlLlegar, textoDeEspera } from './alLlegar'
import { createOrderT } from './i18n'
import { createT } from '../i18n'
import tiendaEs from './i18n/es.json'
import tiendaEn from './i18n/en.json'
import baseEs from '../i18n/es.json'
import baseEn from '../i18n/en.json'
import type { AlLlegarInfo, StoreInfo } from './types'

const store = (status: StoreInfo['status'], alLlegar?: AlLlegarInfo | null) =>
  ({ status, alLlegar } as unknown as StoreInfo)
const si: AlLlegarInfo = { permitido: true, abrimos: null, valeHasta: '2026-12-05T04:00:00.000Z' }
const no: AlLlegarInfo = { permitido: false, abrimos: null, valeHasta: null }

describe('pedir y pagar al llegar', () => {
  it('modalidadDe', () => {
    expect(modalidadDe(store('OPEN'))).toBeUndefined()
    expect(modalidadDe(store('OPEN', no))).toBeUndefined()
    expect(modalidadDe(store('OFFLINE', si))).toBe('AL_LLEGAR')
    expect(modalidadDe(store('OPEN', si))).toBeUndefined()
    expect(modalidadDe(null)).toBeUndefined()
  })
  it('puedePedir', () => {
    expect(puedePedir(store('OPEN'))).toBe(true)
    expect(puedePedir(store('CLOSED', si))).toBe(true)
    expect(puedePedir(store('CLOSED'))).toBe(false)
    expect(puedePedir(null)).toBe(false)
  })
  it('camposDeModalidad', () => {
    expect(camposDeModalidad(store('OFFLINE', si))).toEqual({ modalidad: 'AL_LLEGAR', abrimosVisto: null, valeHastaVisto: '2026-12-05T04:00:00.000Z' })
    expect(camposDeModalidad(store('OPEN', si))).toEqual({})
    expect(camposDeModalidad(store('CLOSED'))).toEqual({})
  })
})

describe('hz:be9ff982:D1: la tarjeta «al llegar»', () => {
  const TARJETA = { valeHasta: '2026-12-05T04:00:00.000Z', abrimos: '2026-12-04T15:00:00.000Z' }
  const conTarjeta = (status: StoreInfo['status'], alLlegar: AlLlegarInfo | null, cardOnline = false) =>
    ({ status, alLlegar, paymentModes: { payAtPickup: true, cardOnline }, tarjetaAlLlegar: TARJETA } as unknown as StoreInfo)

  it('se ofrece con la tienda cerrada que ya deja pedir «al llegar», y abierta sólo si no hay tarjeta de ahora', () => {
    expect(tarjetaAlLlegar(conTarjeta('CLOSED', si))).toEqual(TARJETA)
    expect(tarjetaAlLlegar(conTarjeta('CLOSED', si, true))).toEqual(TARJETA) // cerrada, una caja prendida no cambia nada
    expect(tarjetaAlLlegar(conTarjeta('OPEN', no))).toEqual(TARJETA)
    expect(tarjetaAlLlegar(conTarjeta('OPEN', no, true))).toBeNull()
    expect(tarjetaAlLlegar(conTarjeta('PAUSED', no))).toBeNull()
    expect(tarjetaAlLlegar(store('CLOSED', si))).toBeNull() // un SERVIDOR viejo
    expect(tarjetaAlLlegar(null)).toBeNull()
  })

  it('la modalidad depende del medio elegido, no sólo de la tienda, y cada uno manda SU ventana', () => {
    const suVentana = { modalidad: 'AL_LLEGAR', abrimosVisto: TARJETA.abrimos, valeHastaVisto: TARJETA.valeHasta }
    expect(camposDeModalidad(conTarjeta('OPEN', no), 'CARD_ONLINE')).toEqual(suVentana)
    expect(camposDeModalidad(conTarjeta('OPEN', no), 'PAY_AT_PICKUP')).toEqual({})
    expect(camposDeModalidad(conTarjeta('CLOSED', si), 'CARD_ONLINE')).toEqual(suVentana)
    expect(camposDeModalidad(conTarjeta('CLOSED', si), 'PAY_AT_PICKUP')).toEqual({ modalidad: 'AL_LLEGAR', abrimosVisto: null, valeHastaVisto: si.valeHasta })
  })

  it('no aplica a un pedido para la salida de una clase', () => {
    const oferta = { permitido: true as const, clase: 'Lagree', salida: '2026-12-04T15:00:00.000Z', cierre: '2026-12-04T15:30:00.000Z', libres: 4 }
    expect(tarjetaAlLlegar(infoParaSalida(conTarjeta('OPEN', no), oferta))).toBeNull()
  })

  // El seguimiento usa los textos de la tienda y «Mi cuenta» los de reservas: aquí se comprueba que digan lo mismo.
  it('los dos diccionarios traen los mismos textos de la espera', () => {
    expect(baseEs.alLlegar).toEqual(tiendaEs.alLlegar)
    expect(baseEn.alLlegar).toEqual(tiendaEn.alLlegar)
  })

  describe('textoDeEspera', () => {
    const ctx = { negocio: 'Flautas', telefono: '55 1234 5678', tz: 'America/Mexico_City', locale: 'es' as const, ahora: new Date('2026-12-04T18:00:00.000Z') }
    const al = (over = {}) => ({ alLlegar: { pagado: true, valeHasta: TARJETA.valeHasta, vencido: false, ...over } })
    const dice = (p: Parameters<typeof textoDeEspera>[1], over = {}) => textoDeEspera(createOrderT('es'), p, { ...ctx, ...over })

    it('pagado: se prepara cuando llegue, hasta cuándo vale y a quién pedirle la devolución', () => {
      expect(dice(al())).toEqual({
        estado: 'AL_LLEGAR', titulo: 'Pagado · se prepara cuando llegues',
        detalle: 'Enseña tu folio en caja. Vale hasta hoy a las 22:00. Si no puedes ir, pide tu devolución a Flautas al 55 1234 5678.',
        linea: 'Pagado · se prepara al llegar',
      })
      expect(dice(al(), { telefono: null })!.detalle).toBe('Enseña tu folio en caja. Vale hasta hoy a las 22:00. Si no puedes ir, pide tu devolución a Flautas.')
      expect(dice({ ...al(), enEspera: true })!.estado).toBe('AL_LLEGAR') // con las dos, gana `alLlegar`
    })

    it('sin confirmar todavía: «Confirmando tu pago…», también si ya pasó su hora', () => {
      for (const p of [al({ pagado: false }), al({ pagado: false, vencido: true }), { ...al({ pagado: false }), enEspera: true as const }])
        expect(dice(p)).toEqual({
          estado: 'CONFIRMANDO', titulo: 'Confirmando tu pago…', detalle: 'Esta pantalla se actualiza sola.', linea: 'Confirmando tu pago…',
        })
    })

    it('vencido: que ya no vale y a quién pedirle la devolución, con su folio', () => {
      expect(dice(al({ vencido: true }))).toEqual({
        estado: 'VENCIDO', titulo: 'Tu pedido venció sin que lo recogieras', detalle: 'Pide tu devolución a Flautas al 55 1234 5678 con tu folio.',
        linea: 'Tu pedido venció sin que lo recogieras. Pide tu devolución a Flautas al 55 1234 5678 con tu folio.',
      })
    })

    it('pasó su hora y el SERVIDOR no lo ha dicho: «Pagado», hasta cuándo valía y con quién revisarlo; «venció» sólo lo dice él', () => {
      // A la hora exacta y ya pasada la medianoche del negocio.
      for (const iso of [TARJETA.valeHasta, '2026-12-05T06:00:00.000Z']) {
        const ahora = new Date(iso)
        expect(dice(al(), { ahora })).toEqual({
          estado: 'PASO_LA_HORA', titulo: 'Pagado',
          detalle: 'Valía hasta el viernes 4 de diciembre a las 22:00. Si todavía no lo recoges, revísalo con Flautas al 55 1234 5678 con tu folio.',
          linea: 'Pagado · revisa con el negocio',
        })
        expect(dice(al({ vencido: true }), { ahora })!.estado).toBe('VENCIDO')
        expect(dice(al({ pagado: false }), { ahora })!.estado).toBe('CONFIRMANDO')
        expect(dice({ enEspera: true }, { ahora })!.estado).toBe('SIN_HORA')
      }
      expect(dice(al(), { ahora: new Date('2026-12-05T03:59:59.999Z') })!.estado).toBe('AL_LLEGAR')
    })

    it('`enEspera` solo: pagado, y todavía no se prepara; sin ninguno, nada que decir', () => {
      expect(dice({ enEspera: true })!.titulo).toBe('Pagado · todavía no se prepara')
      expect(dice({})).toBeNull()
    })

    it('«Mi cuenta» dice lo mismo con su propio traductor, y en inglés también', () => {
      const casos = [al(), al({ valeHasta: '2026-12-04T17:00:00.000Z' }), al({ pagado: false }), al({ vencido: true }), { enEspera: true as const }]
      for (const p of casos) {
        expect(textoDeEspera(createT('es'), p, ctx)).toEqual(dice(p))
        const en = textoDeEspera(createT('en'), p, { ...ctx, locale: 'en' })!
        expect(Object.values(en).join(' ')).not.toMatch(/alLlegar\.|\{\{|preparing it/)
      }
      expect(textoDeEspera(createOrderT('en'), al(), { ...ctx, locale: 'en' })!.titulo).toBe('Paid · prepared when you arrive')
      expect(textoDeEspera(createOrderT('en'), al(), { ...ctx, locale: 'en', ahora: new Date('2026-12-05T06:00:00.000Z') })!.detalle)
        .toBe("It was valid until Friday, December 4 at 10:00 PM. If you haven't picked it up yet, check with Flautas at 55 1234 5678 using your order number.")
    })
  })
})
