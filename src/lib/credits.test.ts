import { describe, expect, it } from 'vitest'
import { createT } from '../i18n'
import { alcanzaLaClase, avisoDelPaquete, cubreLaClase, cubreLugares, hayIlimitado, noLoPaga, paqueteSirveParaLaReserva, saldoRestante, textoDeVigencia, textoSinEstrenar, totalDeSesiones, venceAntes, venceEl } from './credits'

const ILIMITADO = { unlimited: true, remainingQuantity: 99999 }

describe('D679 · el Ilimitado es personal: cubre 1 lugar', () => {
  it('Ilimitado cubre 1 lugar y no 2 (su 99,999 no cuenta)', () => {
    expect(cubreLugares(ILIMITADO, 1)).toBe(true)
    expect(cubreLugares(ILIMITADO, 2)).toBe(false)
  })
  it('un paquete normal cubre lo que le alcanza, como hoy', () => {
    expect(cubreLugares({ remainingQuantity: 3 }, 2)).toBe(true)
    expect(cubreLugares({ remainingQuantity: 1 }, 2)).toBe(false)
    expect(cubreLugares({ remainingQuantity: 3 }, 2, 2)).toBe(false) // 2 lugares × 2 créditos por lugar
  })
})

describe('D679 · nunca 99,999 en lo que se enseña', () => {
  it('totalDeSesiones: con un renglón Ilimitado es «ilimitado»; sin él, la suma de siempre', () => {
    expect(totalDeSesiones([{ quantity: 99999, unlimited: true }])).toBe('ilimitado')
    expect(totalDeSesiones([{ quantity: 4 }, { quantity: 99999, unlimited: true }])).toBe('ilimitado')
    expect(totalDeSesiones([{ quantity: 4 }, { quantity: 6 }])).toBe(10)
  })
  it('saldoRestante sólo suma los normales', () => {
    expect(saldoRestante([ILIMITADO, { remainingQuantity: 3 }])).toBe(3)
    expect(saldoRestante([ILIMITADO])).toBe(0)
  })
  it('hayIlimitado mira los saldos de cada compra', () => {
    expect(hayIlimitado([{ itemBalances: [{ unlimited: false }] }, { itemBalances: [ILIMITADO] }])).toBe(true)
    expect(hayIlimitado([{ itemBalances: [] }, { itemBalances: [{}] }])).toBe(false)
  })
  it('venceEl: «Ilimitado · vence el …» con la fecha del negocio, en es y en', () => {
    // 05:00 UTC del 23-dic = 23:00 del 22-dic en CDMX
    expect(venceEl(createT('es'), '2026-12-23T05:00:00Z', 'America/Mexico_City')).toBe('Ilimitado · vence el 22 de diciembre')
    expect(venceEl(createT('en'), '2026-12-23T05:00:00Z', 'America/Mexico_City')).toBe('Unlimited · expires December 22')
    expect(venceEl(createT('es'), null)).toBe('Ilimitado')
  })
})

// hz:cc60a312:D1 (founder, «2»): un paquete normal tampoco paga un horario que empieza cuando ya venció (el SERVIDOR lo rechaza).
describe('D1 · paquete normal que vence antes del horario', () => {
  const VENCE = '2027-01-03T06:00:00Z' // 3 de enero, 00:00 en CDMX
  const normal = { remainingQuantity: 5, expiresAt: VENCE }
  it('no cubre un horario que empieza cuando ya venció (ni justo al vencer); sí uno antes', () => {
    expect(cubreLugares(normal, 1, 1, '2027-01-04T15:00:00Z')).toBe(false)
    expect(cubreLugares(normal, 1, 1, VENCE)).toBe(false)
    expect(cubreLugares(normal, 1, 1, '2027-01-03T05:59:59Z')).toBe(true)
    expect(venceAntes(normal, '2027-01-04T15:00:00Z')).toBe(true)
  })
  it('sin horario o sin vencimiento, como hoy', () => {
    expect(cubreLugares(normal, 1)).toBe(true)
    expect(cubreLugares({ remainingQuantity: 5, expiresAt: null }, 1, 1, '2030-01-01T00:00:00Z')).toBe(true)
  })
  it('avisoDelPaquete dice «Tu paquete vence el …» o «Tu Ilimitado vence el …», con la fecha del negocio', () => {
    const t = createT('es')
    expect(avisoDelPaquete(t, normal, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Tu paquete vence el 3 de enero, antes de este horario.',
    )
    expect(avisoDelPaquete(t, { ...ILIMITADO, expiresAt: VENCE }, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Tu Ilimitado vence el 3 de enero, antes de este horario.',
    )
    expect(avisoDelPaquete(createT('en'), normal, '2027-01-04T15:00:00Z', 'America/Mexico_City')).toBe(
      'Your pack expires January 3, before this time slot.',
    )
  })
  it('noLoPaga: el saldo con clase que no paga ESTE horario por vencimiento (o el Ilimitado por ser personal)', () => {
    expect(noLoPaga(normal, 1, '2027-01-04T15:00:00Z')).toBe(true)
    expect(noLoPaga(normal, 1, '2027-01-02T15:00:00Z')).toBe(false)
    expect(noLoPaga({ remainingQuantity: 0, expiresAt: VENCE }, 1, '2027-01-04T15:00:00Z')).toBe(false) // sin saldo no se explica
    expect(noLoPaga({ ...ILIMITADO }, 2, '2027-01-02T15:00:00Z')).toBe(true)
  })
  it('alcanzaLaClase (Codex código r4 #1): un paquete en venta sólo se ofrece si su vigencia llega al horario', () => {
    const ahora = Date.parse('2027-01-01T15:00:00Z')
    expect(alcanzaLaClase({ validityDays: 1 }, '2027-01-03T15:00:00Z', ahora)).toBe(false)
    expect(alcanzaLaClase({ validityDays: 2 }, '2027-01-03T15:00:00Z', ahora)).toBe(false) // vence justo al empezar: >= como el SERVIDOR
    expect(alcanzaLaClase({ validityDays: 3 }, '2027-01-03T15:00:00Z', ahora)).toBe(true)
    expect(alcanzaLaClase({ validityDays: null }, '2027-01-03T15:00:00Z', ahora)).toBe(true) // sin vigencia
  })
  it('noLoPaga (Codex código r3 #4): a un normal que vence antes y tampoco le alcanza no se le culpa al vencimiento', () => {
    const uno = { ...normal, remainingQuantity: 1 }
    expect(noLoPaga(uno, 2, '2027-01-04T15:00:00Z')).toBe(false) // 2 lugares con 1 crédito: adelantar la clase no basta
    expect(noLoPaga(uno, 1, '2027-01-04T15:00:00Z')).toBe(true)
    expect(noLoPaga({ ...normal, remainingQuantity: 3 }, 2, '2027-01-04T15:00:00Z', 2)).toBe(false) // 2 × 2 créditos = 4
  })
})

describe('hz:58b8415a:D2 · el veredicto del SERVIDOR manda, sólo para la misma selección', () => {
  const H = '2030-01-02T15:00:00.000Z'
  const OTRA = '2030-01-09T15:00:00.000Z'
  const VENCE = '2030-01-05T06:00:00.000Z'
  const t = createT('es')

  it('con su horario y lugares, cubreLugares es lo que dijo el servidor (aunque aquí se calcule otra cosa)', () => {
    const dice = { remainingQuantity: 5, expiresAt: VENCE, sirve: false, motivo: 'YA_EN_LA_CLASE' as const, paraHorario: H, paraLugares: 1 }
    expect(cubreLugares(dice, 1, 1, H)).toBe(false)
    expect(noLoPaga(dice, 1, H)).toBe(true) // es un porqué que se dice
    expect(avisoDelPaquete(t, { ...dice, unlimited: true }, H)).toBe(t('creditPacks.unlimitedAlreadyInClass'))
  })

  it('otro horario u otras personas: se ignora y se calcula aquí como antes', () => {
    const dice = { remainingQuantity: 5, expiresAt: VENCE, sirve: false, motivo: 'FALTAN' as const, paraHorario: H, paraLugares: 9 }
    expect(cubreLugares(dice, 2, 1, H)).toBe(true) // eran 9 lugares, ahora 2
    expect(cubreLugares({ ...dice, paraLugares: 2 }, 2, 1, OTRA)).toBe(false) // otro horario: vence antes, calculado aquí
  })

  it('FALTAN no es un porqué para noLoPaga (tiene su «te faltan»)', () => {
    const dice = { remainingQuantity: 1, sirve: false, motivo: 'FALTAN' as const, paraHorario: H, paraLugares: 2 }
    expect(noLoPaga(dice, 2, H)).toBe(false)
  })

  it('un servidor viejo (sin sirve) deja el cálculo de siempre', () => {
    expect(cubreLugares({ remainingQuantity: 5, expiresAt: VENCE, paraHorario: H, paraLugares: 1 }, 1, 1, H)).toBe(true)
  })

  it('paqueteSirveParaLaReserva: su servicio, sus lugares y su horario; lo del servidor manda para la misma selección', () => {
    const ahora = Date.now()
    const enDiez = new Date(ahora + 10 * 86400000).toISOString()
    const pack = { validityDays: 30, items: [{ productId: 'trat', quantity: 1 }] }
    expect(paqueteSirveParaLaReserva(pack, { productId: 'trat', seats: 1, startsAt: enDiez })).toBe(true)
    expect(paqueteSirveParaLaReserva(pack, { productId: 'otro', seats: 1, startsAt: enDiez })).toBe(false) // otro servicio
    expect(paqueteSirveParaLaReserva(pack, { productId: 'trat', seats: 2, startsAt: enDiez })).toBe(false) // no alcanza
    expect(paqueteSirveParaLaReserva({ ...pack, validityDays: 3 }, { productId: 'trat', seats: 1, startsAt: enDiez })).toBe(false) // vence antes
    const dice = { ...pack, sirveParaLaReserva: false, paraHorario: enDiez, paraLugares: 1, paraProducto: 'trat' }
    expect(paqueteSirveParaLaReserva(dice, { productId: 'trat', seats: 1, startsAt: enDiez })).toBe(false)
  })
})

describe('hz:58b8415a:D2 · regresiones de Codex r2', () => {
  it('con «costo en créditos» ≠ 1 el veredicto del servidor no se usa (todas las pantallas cuentan igual)', () => {
    const H = '2030-01-02T15:00:00.000Z'
    const dice = { remainingQuantity: 1, sirve: true, paraHorario: H, paraLugares: 1 }
    expect(cubreLugares(dice, 1, 2, H)).toBe(false) // 1 lugar × 2 créditos, calculado aquí
  })
})

describe('hz:58b8415a:D2 · paquetes para 2 lugares (Codex r3 #3, r4 #1)', () => {
  const H = '2030-01-02T15:00:00.000Z'
  it('ni un Ilimitado ni uno de 1 crédito pagan 2 lugares (el canje no junta saldos); uno de 2 sí', () => {
    expect(paqueteSirveParaLaReserva({ validityDays: null, items: [{ productId: 'yoga', quantity: 1, unlimited: true }] }, { productId: 'yoga', seats: 2, startsAt: H })).toBe(false)
    expect(paqueteSirveParaLaReserva({ validityDays: null, items: [{ productId: 'yoga', quantity: 1 }] }, { productId: 'yoga', seats: 2, startsAt: H })).toBe(false)
    expect(paqueteSirveParaLaReserva({ validityDays: null, items: [{ productId: 'yoga', quantity: 2 }] }, { productId: 'yoga', seats: 2, startsAt: H })).toBe(true)
  })
})

// hz:79185340:D6: «vigencia desde la primera clase». El SERVIDOR calcula las fechas (`expiresAt`, `noAntesDe`); aquí sólo se comparan y se dicen.
describe('hz:79185340:D6 · textoDeVigencia (las pantallas de venta)', () => {
  const es = createT('es')
  const en = createT('en')
  it('con el interruptor: «30 días desde tu primera clase» (y «1 día desde …»), en es y en', () => {
    const desdePrimera = (validityDays: number) => ({ validityDays, validityStartsOnFirstClass: true, items: [{ product: { type: 'CLASS' } }] })
    expect(textoDeVigencia(es, desdePrimera(30))).toBe('30 días desde tu primera clase')
    expect(textoDeVigencia(es, desdePrimera(1))).toBe('1 día desde tu primera clase')
    expect(textoDeVigencia(en, desdePrimera(30))).toBe('30 days from your first class')
    expect(textoDeVigencia(en, desdePrimera(1))).toBe('1 day from your first class')
  })
  it.each([
    ['citas', [{ product: { type: 'APPOINTMENTS_SERVICE' } }], '30 días desde tu primera cita', '1 day from your first appointment'],
    ['clases y citas', [{ product: { type: 'CLASS' } }, { product: { type: 'APPOINTMENTS_SERVICE' } }], '30 días desde tu primera clase o cita', '1 day from your first class or appointment'],
    ['un renglón para una clase y una cita', [{ product: { type: 'CLASS' }, covers: [{ type: 'CLASS' }, { type: 'APPOINTMENTS_SERVICE' }] }], '30 días desde tu primera clase o cita', '1 day from your first class or appointment'],
  ])('hz:05efe1a4:D2 · un paquete de %s usa su palabra', (_caso, items, en30, en1) => {
    expect(textoDeVigencia(es, { validityDays: 30, validityStartsOnFirstClass: true, items })).toBe(en30)
    expect(textoDeVigencia(en, { validityDays: 1, validityStartsOnFirstClass: true, items })).toBe(en1)
  })
  it('sin el interruptor (o un SERVIDOR viejo que no lo manda): los textos de hoy', () => {
    expect(textoDeVigencia(es, { validityDays: 30 })).toBe('Válido por 30 días')
    expect(textoDeVigencia(es, { validityDays: 1, validityStartsOnFirstClass: false })).toBe('Válido por 1 día')
    expect(textoDeVigencia(en, { validityDays: 30 })).toBe('Valid for 30 days')
    expect(textoDeVigencia(es, { validityDays: null })).toBe('Sin expiración')
    expect(textoDeVigencia(es, {})).toBe('Sin expiración')
  })
  it('el interruptor sin días no inventa una vigencia', () => {
    expect(textoDeVigencia(es, { validityDays: null, validityStartsOnFirstClass: true })).toBe('Sin expiración')
  })
})

describe('hz:79185340:D6 · saldo sin estrenar', () => {
  const es = createT('es')
  const en = createT('en')
  it('textoSinEstrenar: «Empieza en tu primera clase · 30 días» (y 1 día), en es y en', () => {
    expect(textoSinEstrenar(es, 30, ['CLASS'])).toBe('Empieza en tu primera clase · 30 días')
    expect(textoSinEstrenar(es, 1, ['CLASS'])).toBe('Empieza en tu primera clase · 1 día')
    expect(textoSinEstrenar(en, 30, ['CLASS'])).toBe('Starts on your first class · 30 days')
    expect(textoSinEstrenar(en, 1, ['CLASS'])).toBe('Starts on your first class · 1 day')
  })
  it('hz:05efe1a4:D2 · de citas o de las dos, su palabra; también en el Ilimitado', () => {
    expect(textoSinEstrenar(es, 30, ['APPOINTMENTS_SERVICE'])).toBe('Empieza en tu primera cita · 30 días')
    expect(textoSinEstrenar(en, 1, ['APPOINTMENTS_SERVICE'])).toBe('Starts on your first appointment · 1 day')
    expect(textoSinEstrenar(es, 1, ['CLASS', 'APPOINTMENTS_SERVICE'])).toBe('Empieza en tu primera clase o cita · 1 día')
    expect(venceEl(es, null, 'America/Mexico_City', 30, ['APPOINTMENTS_SERVICE'])).toBe('Ilimitado · Empieza en tu primera cita · 30 días')
    expect(venceEl(en, null, 'America/Mexico_City', 30)).toBe('Unlimited · Starts on your first class or appointment · 30 days')
  })
  it('venceEl de un Ilimitado sin fecha pero con días: dice que empieza en su primera clase', () => {
    expect(venceEl(es, null, 'America/Mexico_City', 30, ['CLASS'])).toBe('Ilimitado · Empieza en tu primera clase · 30 días')
    expect(venceEl(en, null, 'America/Mexico_City', 1, ['CLASS'])).toBe('Unlimited · Starts on your first class · 1 day')
  })
  it('ya estrenado (con fecha) se pinta como hoy; sin días (SERVIDOR viejo o compra normal) también', () => {
    expect(venceEl(es, '2026-12-23T05:00:00Z', 'America/Mexico_City', 30)).toBe('Ilimitado · vence el 22 de diciembre')
    expect(venceEl(es, null, 'America/Mexico_City')).toBe('Ilimitado')
    expect(venceEl(es, null, 'America/Mexico_City', null)).toBe('Ilimitado')
  })
})

describe('hz:79185340:D6 · alcanzaLaClase con el interruptor', () => {
  const ahora = Date.parse('2027-01-01T15:00:00Z')
  const en40Dias = new Date(ahora + 40 * 86400000).toISOString()
  it('un paquete con el interruptor siempre llega; sin él, sólo si su vigencia llega', () => {
    expect(alcanzaLaClase({ validityDays: 3, validityStartsOnFirstClass: true }, en40Dias, ahora)).toBe(true)
    expect(alcanzaLaClase({ validityDays: 3 }, en40Dias, ahora)).toBe(false)
    expect(alcanzaLaClase({ validityDays: 3, validityStartsOnFirstClass: false }, en40Dias, ahora)).toBe(false)
  })
  it('lo que dijo el SERVIDOR para ese horario sigue mandando', () => {
    expect(alcanzaLaClase({ validityDays: 3, validityStartsOnFirstClass: true, llegaAlHorario: false, paraHorario: en40Dias }, en40Dias, ahora)).toBe(false)
  })
  it('paqueteSirveParaLaReserva lo hereda: se ofrece para una clase a 40 días', () => {
    const pack = { validityDays: 3, validityStartsOnFirstClass: true, items: [{ productId: 'yoga', quantity: 5 }] }
    expect(paqueteSirveParaLaReserva(pack, { productId: 'yoga', seats: 1, startsAt: en40Dias })).toBe(true)
    expect(paqueteSirveParaLaReserva({ ...pack, validityStartsOnFirstClass: false }, { productId: 'yoga', seats: 1, startsAt: en40Dias })).toBe(false)
  })
})

describe('hz:79185340:D6 · Ilimitado y noAntesDe (reservar «al revés»)', () => {
  const es = createT('es')
  const en = createT('en')
  const NO_ANTES = '2027-01-13T06:00:00Z' // 13 de enero, 00:00 en CDMX
  const DOCE = '2027-01-12T17:00:00Z'
  const TRECE = '2027-01-13T17:00:00Z'
  const CLASE = { product: { type: 'CLASS' } } // lo manda el SERVIDOR en cada saldo
  const ili = { ...ILIMITADO, ...CLASE, expiresAt: '2027-02-12T06:00:00Z', noAntesDe: NO_ANTES }
  const TEXTO_ES = 'Con lo que ya reservaste, tu Ilimitado cubre clases desde el 13 de enero. Elige otra fecha o cancela tu última reserva.'

  it('cubreLugares: la clase del 12-ene no la paga; la del 13-ene sí (el límite es la fecha, como expiresAt)', () => {
    expect(cubreLugares(ili, 1, 1, DOCE)).toBe(false)
    expect(cubreLugares(ili, 1, 1, TRECE)).toBe(true)
    expect(cubreLugares(ili, 1, 1, NO_ANTES)).toBe(true)
    expect(cubreLugares(ili, 1, 1, '2027-01-13T05:59:59Z')).toBe(false)
  })
  it('noLoPaga: es un porqué que se dice, sólo para la clase de antes', () => {
    expect(noLoPaga(ili, 1, DOCE)).toBe(true)
    expect(noLoPaga(ili, 1, TRECE)).toBe(false)
  })
  it('avisoDelPaquete dice el texto del diseño con la fecha del negocio, en es y en', () => {
    expect(avisoDelPaquete(es, ili, DOCE, 'America/Mexico_City')).toBe(TEXTO_ES)
    expect(avisoDelPaquete(en, ili, DOCE, 'America/Mexico_City')).toBe(
      "With what you've already booked, your unlimited pass covers classes from January 13 onward. Choose another date or cancel your last booking.",
    )
  })
  it.each([
    ['citas', { product: { type: 'APPOINTMENTS_SERVICE' } }, 'cubre citas desde', 'covers appointments from'],
    ['clases y citas', { covers: [{ id: 'a', type: 'CLASS' }, { id: 'b', type: 'APPOINTMENTS_SERVICE' }] }, 'cubre clases o citas desde', 'covers classes or appointments from'],
    ['un tipo que no conoce', { product: { type: 'ALGO_NUEVO' } }, 'cubre clases o citas desde', 'covers classes or appointments from'],
  ])('hz:05efe1a4:D3: con un Ilimitado de %s, el aviso usa su palabra', (_, saldo, enEs, enEn) => {
    const b = { ...ili, product: undefined, ...saldo }
    expect(avisoDelPaquete(es, b, DOCE, 'America/Mexico_City')).toContain(enEs)
    expect(avisoDelPaquete(en, b, DOCE, 'America/Mexico_City')).toContain(enEn)
  })
  it('el veredicto del SERVIDOR con DEJA_FUERA (para ese horario) dice lo mismo, con la fecha del saldo', () => {
    const dice = { ...ili, sirve: false, motivo: 'DEJA_FUERA' as const, paraHorario: DOCE, paraLugares: 1 }
    expect(cubreLugares(dice, 1, 1, DOCE)).toBe(false)
    expect(noLoPaga(dice, 1, DOCE)).toBe(true)
    expect(avisoDelPaquete(es, dice, DOCE, 'America/Mexico_City')).toBe(TEXTO_ES)
  })
  it('sin noAntesDe (SERVIDOR viejo, compra normal o sin el interruptor) todo sigue como hoy', () => {
    const sin = { ...ILIMITADO, expiresAt: '2027-02-12T06:00:00Z' }
    expect(cubreLugares(sin, 1, 1, DOCE)).toBe(true)
    expect(noLoPaga(sin, 1, DOCE)).toBe(false)
    expect(cubreLugares({ ...sin, noAntesDe: null }, 1, 1, DOCE)).toBe(true)
    expect(avisoDelPaquete(es, sin, DOCE, 'America/Mexico_City')).toBe('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')
  })
  it('2 lugares siguen siendo «personal», aunque además caiga antes', () => {
    expect(noLoPaga(ili, 2, TRECE)).toBe(true)
    expect(avisoDelPaquete(es, ili, TRECE, 'America/Mexico_City')).toBe('Tu Ilimitado es personal: cubre 1 lugar a tu nombre')
  })
  // Codex código r1 H2: el SERVIDOR frena con `noAntesDe` TODOS los saldos de la compra (`exigirPeriodo`), no sólo el Ilimitado.
  it('un saldo NORMAL de esa compra que deja fuera la clase también «no la paga», con el mismo porqué (no «compra otro paquete»)', () => {
    const normal = { ...CLASE, remainingQuantity: 5, expiresAt: '2027-02-12T06:00:00Z', noAntesDe: NO_ANTES }
    expect(cubreLugares(normal, 1, 1, DOCE)).toBe(false)
    expect(noLoPaga(normal, 1, DOCE)).toBe(true)
    expect(avisoDelPaquete(es, normal, DOCE, 'America/Mexico_City')).toBe(TEXTO_ES)
    expect(noLoPaga(normal, 1, TRECE)).toBe(false) // la del 13 sí la paga
    expect(noLoPaga({ ...normal, remainingQuantity: 1 }, 2, DOCE)).toBe(false) // no le alcanza: «te faltan» va primero, como el SERVIDOR
  })
})

describe('hz:cf6cbc51:D5 · un renglón o un saldo que sirve para varias clases', () => {
  const varias = { productId: 'yoga', covers: [{ id: 'yoga' }, { id: 'barre' }] }

  it('cubreLaClase: con `covers` manda `covers` (puede no traer su primera clase); sin él, su `productId`', () => {
    expect(cubreLaClase(varias, 'barre')).toBe(true)
    expect(cubreLaClase(varias, 'pilates')).toBe(false)
    expect(cubreLaClase({ productId: 'yoga', covers: [{ id: 'barre' }] }, 'yoga')).toBe(false)
    expect(cubreLaClase({ productId: 'yoga' }, 'yoga')).toBe(true)
    expect(cubreLaClase({ productId: 'yoga' }, 'barre')).toBe(false)
  })

  it('paqueteSirveParaLaReserva: un paquete «en total» sirve para cualquiera de sus clases', () => {
    const pack = { items: [{ ...varias, quantity: 8 }] }
    expect(paqueteSirveParaLaReserva(pack, { productId: 'barre', seats: 1 })).toBe(true)
    expect(paqueteSirveParaLaReserva(pack, { productId: 'pilates', seats: 1 })).toBe(false)
  })
})
