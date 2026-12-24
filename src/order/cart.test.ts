import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addLine, addPack, estimateCents, importesPorRenglon, lineIdDelIndice, loadCart, removeLine, saveCart, setAparte, setQuantity, toQuoteItems, traePaquete, type Cart, type CartLine, type ProductLine } from './cart'

const flauta = (over: Partial<Omit<ProductLine, 'lineId'>> = {}): Omit<ProductLine, 'lineId'> => ({
  productId: 'p-flauta',
  name: 'Flautas de pollo',
  unitPrice: 85.9,
  quantity: 1,
  modifiers: [],
  note: null,
  ...over,
})
const salsa = { modifierId: 'm-salsa', name: 'Salsa verde', price: 12.5, quantity: 2 }
const queso = { modifierId: 'm-queso', name: 'Queso extra', price: 15, quantity: 1 }

beforeEach(() => sessionStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('addLine', () => {
  it('agrega un renglón con su propio lineId', () => {
    const cart = addLine([], flauta())
    expect(cart).toHaveLength(1)
    expect(cart[0].lineId).toEqual(expect.any(String))
    expect(cart[0]).toMatchObject(flauta())
  })

  it('une con un renglón idéntico (mismas opciones en otro orden y misma nota) sumando la cantidad', () => {
    let cart = addLine([], flauta({ modifiers: [salsa, queso], note: 'sin cebolla', quantity: 2 }))
    cart = addLine(cart, flauta({ modifiers: [queso, salsa], note: '  sin cebolla ', quantity: 3 }))
    expect(cart).toHaveLength(1)
    expect(cart[0].quantity).toBe(5)
  })

  it('separa si cambia el producto, una opción, la cantidad de una opción o la nota', () => {
    let cart = addLine([], flauta())
    cart = addLine(cart, flauta({ productId: 'p-taco' }))
    cart = addLine(cart, flauta({ modifiers: [salsa] }))
    cart = addLine(cart, flauta({ modifiers: [{ ...salsa, quantity: 1 }] }))
    cart = addLine(cart, flauta({ note: 'bien doradas' }))
    expect(cart).toHaveLength(5)
    expect(new Set(cart.map(l => l.lineId)).size).toBe(5)
  })

  it('una nota vacía o de puros espacios es «sin nota»', () => {
    let cart = addLine([], flauta({ note: '   ' }))
    cart = addLine(cart, flauta())
    expect(cart).toHaveLength(1)
    expect((cart[0] as ProductLine).note).toBeNull()
  })

  it('tope de 20 por renglón, también al unir', () => {
    let cart = addLine([], flauta({ quantity: 15 }))
    cart = addLine(cart, flauta({ quantity: 10 }))
    expect(cart[0].quantity).toBe(20)
    expect(addLine([], flauta({ quantity: 30 }))[0].quantity).toBe(20)
  })

  it('una cantidad menor a 1 no agrega nada', () => {
    expect(addLine([], flauta({ quantity: 0 }))).toEqual([])
  })

  it('una cantidad NaN no agrega renglón (nunca «$NaN» ni quantity:null)', () => {
    expect(addLine([], flauta({ quantity: NaN }))).toEqual([])
    const cart = addLine([], flauta({ quantity: 2 }))
    expect(addLine(cart, flauta({ quantity: NaN }))).toEqual(cart)
  })

  it('no muta el carrito que recibe', () => {
    const before = addLine([], flauta())
    const snapshot = JSON.stringify(before)
    addLine(before, flauta())
    addLine(before, flauta({ productId: 'p-taco' }))
    expect(JSON.stringify(before)).toBe(snapshot)
  })
})

describe('setQuantity y removeLine', () => {
  it('setQuantity cambia la cantidad, con tope de 20', () => {
    const cart = addLine([], flauta())
    const id = cart[0].lineId
    expect(setQuantity(cart, id, 3)[0].quantity).toBe(3)
    expect(setQuantity(cart, id, 25)[0].quantity).toBe(20)
  })

  it('setQuantity(…, NaN) quita el renglón', () => {
    const cart = addLine([], flauta())
    expect(setQuantity(cart, cart[0].lineId, NaN)).toEqual([])
  })

  it('setQuantity(…, 0) quita el renglón', () => {
    const cart = addLine(addLine([], flauta()), flauta({ productId: 'p-taco' }))
    const rest = setQuantity(cart, cart[0].lineId, 0)
    expect(rest).toHaveLength(1)
    expect((rest[0] as ProductLine).productId).toBe('p-taco')
  })

  it('removeLine quita sólo ése', () => {
    const cart = addLine(addLine([], flauta()), flauta({ productId: 'p-taco' }))
    expect(removeLine(cart, cart[1].lineId).map(l => (l as ProductLine).productId)).toEqual(['p-flauta'])
  })
})

describe('estimateCents', () => {
  it('suma en centavos exactos: 0.1 + 0.2 = 30 centavos', () => {
    const cart = addLine(addLine([], flauta({ unitPrice: 0.1 })), flauta({ productId: 'p-2', unitPrice: 0.2 }))
    expect(estimateCents(cart)).toBe(30)
  })

  it('una opción de $12.50 × 2 por platillo, por 3 platillos', () => {
    // (8590 + 1250·2) · 3 = 33270
    expect(estimateCents(addLine([], flauta({ modifiers: [salsa], quantity: 3 })))).toBe(33270)
  })

  it('carrito vacío = 0', () => {
    expect(estimateCents([])).toBe(0)
  })
})

describe('toQuoteItems', () => {
  it('manda ids y cantidades (nunca precios); la nota sólo si hay', () => {
    let cart = addLine([], flauta({ modifiers: [salsa], quantity: 2, note: 'sin cebolla' }))
    cart = addLine(cart, flauta({ productId: 'p-taco' }))
    expect(toQuoteItems(cart)).toEqual([
      { productId: 'p-flauta', quantity: 2, modifiers: [{ modifierId: 'm-salsa', quantity: 2 }], note: 'sin cebolla' },
      { productId: 'p-taco', quantity: 1, modifiers: [] },
    ])
  })
})

describe('loadCart y saveCart', () => {
  it('guarda en sessionStorage `avq_order_cart:<slug>` y cada negocio tiene el suyo', () => {
    const cart = addLine([], flauta())
    saveCart('flautas-coyoacan', cart)
    expect(JSON.parse(sessionStorage.getItem('avq_order_cart:flautas-coyoacan')!)).toEqual(cart)
    expect(loadCart('flautas-coyoacan')).toEqual(cart)
    expect(loadCart('otro-negocio')).toEqual([])
  })

  it('sobrevive a recargar la página (módulo nuevo, misma sessionStorage)', async () => {
    const cart = addLine([], flauta({ modifiers: [salsa] }))
    saveCart('flautas-coyoacan', cart)
    vi.resetModules()
    const fresh = await import('./cart')
    expect(fresh.loadCart('flautas-coyoacan')).toEqual(cart)
  })

  it('un valor dañado en sessionStorage es un carrito vacío', () => {
    sessionStorage.setItem('avq_order_cart:roto', '{no es json')
    expect(loadCart('roto')).toEqual([])
    sessionStorage.setItem('avq_order_cart:roto2', '{"a":1}')
    expect(loadCart('roto2')).toEqual([])
  })

  it('un renglón mal formado en sessionStorage se descarta; los válidos quedan y el total no se rompe', () => {
    const valido = addLine([], flauta({ modifiers: [salsa], quantity: 2 }))[0]
    const malos = [
      { ...valido, lineId: 'b1', productId: undefined },
      { ...valido, lineId: 'b2', quantity: null }, // un NaN guardado llega como null
      { ...valido, lineId: 'b3', quantity: 25 },
      { ...valido, lineId: 'b4', quantity: 1.5 },
      { ...valido, lineId: 'b5', unitPrice: '85.9' },
      { ...valido, lineId: 'b6', modifiers: 'salsa' },
      { ...valido, lineId: 'b7', modifiers: [{ ...salsa, price: null }] },
      { ...valido, lineId: 'b8', modifiers: [{ ...salsa, quantity: 0 }] },
      { ...valido, lineId: 'b9', modifiers: [{ ...salsa, modifierId: 7 }] },
      null,
      'flauta',
    ]
    sessionStorage.setItem('avq_order_cart:sembrado', JSON.stringify([malos[0], valido, ...malos.slice(1)]))
    const cart = loadCart('sembrado')
    expect(cart).toEqual([valido])
    expect(estimateCents(cart)).toBe((8590 + 1250 * 2) * 2)
  })

  it('si sessionStorage lanza, el carrito funciona en memoria', async () => {
    vi.resetModules()
    const fresh = await import('./cart')
    vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('bloqueado', 'SecurityError')
    })
    const cart: Cart = fresh.addLine([], flauta())
    expect(() => fresh.saveCart('flautas-coyoacan', cart)).not.toThrow()
    expect(fresh.loadCart('flautas-coyoacan')).toEqual(cart)
    expect(fresh.loadCart('otro-negocio')).toEqual([])
  })
})

describe('importesPorRenglon', () => {
  const cart3 = [{ lineId: 'a' }, { lineId: 'b' }, { lineId: 'c' }]
  it('empareja por lineIndex → lineId', () => {
    expect(importesPorRenglon(cart3.slice(0, 2), { lines: [{ lineTotal: 50, lineIndex: 1 }], issues: [{ lineIndex: 0 }] })).toEqual(new Map([['b', 50]]))
  })
  it('sin lineIndex (SERVIDOR viejo, importes number) camina por posición saltando los renglones con aviso', () => {
    expect(importesPorRenglon(cart3.slice(0, 2), { lines: [{ lineTotal: 50 }], issues: [{ lineIndex: 0 }] })).toEqual(new Map([['b', 50]]))
  })
  it('renglones fuera de orden y paquetes se emparejan por índice', () => {
    const q = { lines: [{ lineTotal: 9, lineIndex: 2 }, { lineTotal: 1, lineIndex: 0 }], packs: [{ lineTotal: 1000, lineIndex: 1 }], issues: [] }
    expect(importesPorRenglon(cart3, q)).toEqual(new Map([['c', 9], ['a', 1], ['b', 1000]]))
  })
  it('sin cotización, vacío', () => expect(importesPorRenglon(cart3, null).size).toBe(0))
  it('lineIdDelIndice: índice válido, fuera de rango o sin índice', () => {
    expect(lineIdDelIndice(cart3, 1)).toBe('b')
    expect(lineIdDelIndice(cart3, 3)).toBeUndefined()
    expect(lineIdDelIndice(cart3, undefined)).toBeUndefined()
  })

  it('lineIndex fuera de rango no inventa renglón: importes vacíos', () => {
    expect(importesPorRenglon(cart3, { lines: [{ lineTotal: 5, lineIndex: 9 }], issues: [] })).toEqual(new Map())
  })
})

describe('paquetes en el carrito', () => {
  const pack = { creditPackId: 'cp1', name: 'Paquete de 10 clases', unitPrice: 1200 }
  it('T27a: con 50 renglones addPack devuelve el mismo carrito (el tope de ProductSheet); un paquete que ya está sigue igual', () => {
    const lleno: Cart = Array.from({ length: 50 }, (_, i) => ({ ...flauta({ productId: `p${i}` }), lineId: `l${i}` }))
    expect(addPack(lleno, pack)).toBe(lleno)
    expect(addPack(lleno.slice(1), pack)).toHaveLength(50)
  })
  it('addPack dos veces (doble toque con red lenta) deja un solo renglón', () => {
    expect(addPack(addPack([], pack), pack).filter(l => l.kind === 'pack')).toHaveLength(1)
  })
  it('si ya está ese paquete, devuelve el mismo carrito', () => {
    const una = addPack([], pack)
    expect(addPack(una, pack)).toBe(una)
  })
  it('toQuoteItems manda { creditPackId, quantity: 1 } y el carrito guardado conserva el paquete', () => {
    const cart = addLine(addPack([], pack), flauta())
    expect(toQuoteItems(cart)).toEqual([
      { creditPackId: 'cp1', quantity: 1 },
      { productId: 'p-flauta', quantity: 1, modifiers: [] },
    ])
    saveCart('con-paquete', cart)
    sessionStorage.setItem('avq_order_cart:recargado', sessionStorage.getItem('avq_order_cart:con-paquete')!)
    expect(loadCart('recargado')).toEqual(cart)
  })
  it('lo guardado con un paquete malo (cantidad 2, sin id) se descarta renglón por renglón', () => {
    const bueno = addPack([], pack)[0]
    sessionStorage.setItem('avq_order_cart:malo', JSON.stringify([{ ...bueno, lineId: 'x', quantity: 2 }, { ...bueno, lineId: 'y', creditPackId: 7 }, bueno]))
    expect(loadCart('malo')).toEqual([bueno])
  })
  it('B1: un carrito ya guardado con el precio del paquete en TEXTO («"1200"», como lo mandaba la carta) se repara al recargar, no se tira', () => {
    const [bueno] = addPack([], pack)
    const shake = { ...flauta(), lineId: 's' }
    const guardar = (slug: string, unitPrice: unknown) => sessionStorage.setItem(`avq_order_cart:${slug}`, JSON.stringify([{ ...bueno, unitPrice }, shake]))
    guardar('texto', '1200')
    expect(loadCart('texto')).toEqual([bueno, shake])
    expect(estimateCents(loadCart('texto'))).toBe(120000 + estimateCents([shake]))
    // Lo que no es un precio se sigue descartando, sin llevarse lo demás.
    guardar('basura', 'mil')
    expect(loadCart('basura')).toEqual([shake])
    for (const [i, malo] of [null, '', '0', 0, '-5', -5].entries()) {
      guardar(`malo${i}`, malo)
      expect(loadCart(`malo${i}`), String(malo)).toEqual([shake])
    }
  })
  it('addLine con un paquete en el carrito: une el producto igual y no toca el paquete', () => {
    let cart = addLine(addPack([], pack), flauta())
    cart = addLine(cart, flauta())
    expect(cart).toHaveLength(2)
    expect(cart[1]).toMatchObject({ productId: 'p-flauta', quantity: 2 })
    expect(cart[0].kind).toBe('pack')
  })
  it('setQuantity no toca un paquete (ni con 0); removeLine sí lo quita', () => {
    const cart = addPack([], pack)
    expect(setQuantity(cart, cart[0].lineId, 5)).toBe(cart)
    expect(setQuantity(cart, cart[0].lineId, 0)).toBe(cart)
    expect(removeLine(cart, cart[0].lineId)).toEqual([])
  })
  it('estimateCents suma el paquete y traePaquete lo dice', () => {
    const cart = addLine(addPack([], pack), flauta({ unitPrice: 85 }))
    expect(estimateCents(cart)).toBe(120000 + 8500)
    expect(traePaquete(cart)).toBe(true)
    expect(traePaquete(addLine([], flauta()))).toBe(false)
  })
})

describe('«Pagarlo aparte» (hz:a5bfc2b4:D1)', () => {
  const pack = { creditPackId: 'cp1', name: 'Paquete de 10 clases', unitPrice: 1200 }

  it('setAparte lo pone y lo quita; quitado, el renglón y lo que viaja quedan como si nunca lo hubiera tocado', () => {
    const cart = addLine(addLine([], flauta()), flauta({ productId: 'p-taco' }))
    const aparte = setAparte(cart, cart[0].lineId, true)
    expect(toQuoteItems(aparte)).toStrictEqual([
      { productId: 'p-flauta', quantity: 1, modifiers: [], aparte: true },
      { productId: 'p-taco', quantity: 1, modifiers: [] },
    ])
    const regreso = setAparte(aparte, cart[0].lineId, false)
    expect(regreso).toStrictEqual(cart)
    expect(toQuoteItems(regreso)).toStrictEqual(toQuoteItems(cart))
  })

  it('un paquete que se compra no se paga «aparte»: setAparte no lo toca', () => {
    const cart = addPack([], pack)
    expect(setAparte(cart, cart[0].lineId, true)).toStrictEqual(cart)
  })

  it('agregar otra vez el mismo producto a un renglón aparte lo suma ahí, y cambiar la cantidad lo conserva', () => {
    const una = addLine([], flauta())
    let cart = addLine(setAparte(una, una[0].lineId, true), flauta({ quantity: 2 }))
    expect(cart).toHaveLength(1)
    expect(cart[0]).toMatchObject({ quantity: 3, aparte: true })
    cart = setQuantity(cart, cart[0].lineId, 1)
    expect(cart[0]).toMatchObject({ quantity: 1, aparte: true })
  })

  it('se guarda; un carrito viejo no lo trae y se lee igual; un `aparte` raro se ignora sin tirar el renglón', () => {
    const [l] = addLine([], flauta())
    const leer = (slug: string, guardado: unknown) => {
      sessionStorage.setItem(`avq_order_cart:${slug}`, JSON.stringify([guardado]))
      return loadCart(slug)
    }
    expect(leer('aparte', { ...l, aparte: true })).toStrictEqual([{ ...l, aparte: true }])
    expect(leer('viejo', l)).toStrictEqual([l])
    for (const [i, raro] of ['true', 1, false, null, {}].entries()) expect(leer(`raro${i}`, { ...l, aparte: raro }), String(raro)).toStrictEqual([l])
  })
})
