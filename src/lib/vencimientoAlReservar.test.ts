/** hz:79185340:D6 · la fecha en que vencerá el paquete si reserva ESTA clase (días en la zona del negocio). */
import { describe, expect, it } from 'vitest'
import { vencimientoAlReservar } from './vencimientoAlReservar'

const TZ = 'America/Mexico_City'

describe('hz:79185340:D6 · vencimientoAlReservar', () => {
  it('sin estrenar (sin fecha, con días) y clase el 15-ene: vence el 14-feb y no había fecha antes', () => {
    expect(vencimientoAlReservar({ vence: null, diasDesdePrimera: 30 }, '2027-01-15T17:00:00Z', TZ))
      .toEqual({ queda: '2027-02-14', antes: null })
  })

  it('con fecha el 14-feb y clase el 10-ene: se adelanta al 9-feb', () => {
    expect(vencimientoAlReservar({ vence: '2027-02-14T06:00:00Z', diasDesdePrimera: 30 }, '2027-01-10T17:00:00Z', TZ))
      .toEqual({ queda: '2027-02-09', antes: '2027-02-14' })
  })

  it('una clase posterior (o del mismo día) no cambia la fecha: no se dice nada', () => {
    expect(vencimientoAlReservar({ vence: '2027-02-14T06:00:00Z', diasDesdePrimera: 30 }, '2027-01-20T17:00:00Z', TZ)).toBeNull()
    expect(vencimientoAlReservar({ vence: '2027-02-14T06:00:00Z', diasDesdePrimera: 30 }, '2027-01-15T17:00:00Z', TZ)).toBeNull()
  })

  it('compra normal (sin días, SERVIDOR viejo, o null): nunca dice nada', () => {
    expect(vencimientoAlReservar({ vence: null }, '2027-01-15T17:00:00Z', TZ)).toBeNull()
    expect(vencimientoAlReservar({ vence: '2027-02-14T06:00:00Z', diasDesdePrimera: null }, '2027-01-10T17:00:00Z', TZ)).toBeNull()
    expect(vencimientoAlReservar({ vence: null, diasDesdePrimera: undefined }, '2027-01-10T17:00:00Z', TZ)).toBeNull()
  })

  it('una clase a las 23:30 del negocio cuenta como ESE día (no el día en UTC)', () => {
    // 15-ene 23:30 en CDMX (UTC-6) = 16-ene 05:30Z. Sigue siendo el 15: 15-ene + 30 = 14-feb.
    expect(vencimientoAlReservar({ vence: null, diasDesdePrimera: 30 }, '2027-01-16T05:30:00Z', TZ))
      .toEqual({ queda: '2027-02-14', antes: null })
  })

  it('la fecha que ya tenía se lee también en la zona del negocio (23:30 local = ese día)', () => {
    // vence 14-feb 23:30 CDMX = 15-feb 05:30Z: es el 14, igual que la clase del 15-ene + 30 ⇒ no cambia.
    expect(vencimientoAlReservar({ vence: '2027-02-15T05:30:00Z', diasDesdePrimera: 30 }, '2027-01-15T17:00:00Z', TZ)).toBeNull()
  })

  it('cruza de mes y de año sin correr un día', () => {
    expect(vencimientoAlReservar({ vence: null, diasDesdePrimera: 30 }, '2026-12-20T17:00:00Z', TZ))
      .toEqual({ queda: '2027-01-19', antes: null })
  })
})
