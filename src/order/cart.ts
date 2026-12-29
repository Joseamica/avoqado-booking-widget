// Carrito de la tienda, por negocio. Los precios son sólo para la ESTIMACIÓN en pantalla: al servidor viajan ids y cantidades
// (`toQuoteItems`), y el total que vale es el de su cotización.
import { toCents } from './money'
import type { QuoteItem } from './types'

export interface CartModifier { modifierId: string; name: string; price: number; quantity: number }
export interface ProductLine {
  /** Los renglones de producto no traen `kind` (así se guardaron siempre); el de un paquete dice `'pack'`. */
  kind?: undefined
  lineId: string
  productId: string
  name: string
  unitPrice: number
  quantity: number
  /** `quantity` de cada opción es por unidad del platillo, como en `/quote`. */
  modifiers: CartModifier[]
  note: string | null
  /** hz:a5bfc2b4:D1: «Pagarlo aparte» aunque su paquete lo cubra. No separa renglones: agregar otro igual lo suma a éste. */
  aparte?: true
}
/** Un paquete de clases: un solo renglón por paquete, sin cantidad que cambiar; sólo se agrega o se quita. */
export interface PackLine { kind: 'pack'; lineId: string; creditPackId: string; name: string; unitPrice: number; quantity: 1 }
export type CartLine = ProductLine | PackLine
export type Cart = CartLine[]

export const esPack = (l: CartLine): l is PackLine => l.kind === 'pack'
export const traePaquete = (cart: Cart): boolean => cart.some(esPack)

/** `MAX_LINE_QUANTITY` del servidor (online-ordering/constants.ts). */
const MAX_QTY = 20
/** `NaN`/`Infinity` ⇒ 0 (sin esto, `Math.max(NaN, 0)` deja NaN: «$NaN» en pantalla y `quantity:null` en el POST). */
const clampQty = (n: number) => (Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 0), MAX_QTY) : 0)

const newLineId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10)

/** Mismo producto + mismas opciones (sin importar el orden) + misma nota ⇒ mismo renglón. */
const identity = (l: Omit<ProductLine, 'lineId'>) =>
  JSON.stringify([
    l.productId,
    l.modifiers.map(m => `${m.modifierId}×${m.quantity}`).sort(),
    l.note,
  ])

export function addLine(cart: Cart, line: Omit<ProductLine, 'lineId'>): Cart {
  if (clampQty(line.quantity) < 1) return cart
  const incoming = { ...line, note: line.note?.trim() || null }
  const id = identity(incoming)
  const same = cart.find((l): l is ProductLine => !esPack(l) && identity(l) === id)
  if (same) return cart.map(l => (l === same ? { ...same, quantity: clampQty(same.quantity + incoming.quantity) } : l))
  return [...cart, { ...incoming, quantity: clampQty(incoming.quantity), lineId: newLineId() }]
}

/** `MAX_CART_LINES` del servidor (el mismo tope de la ficha del producto). */
export const MAX_LINES = 50

/** Doble toque en «Agregar» con la red lenta: si ya está ese paquete, el mismo carrito (un solo renglón por paquete). Con 50 renglones, tampoco entra. */
export function addPack(cart: Cart, pack: { creditPackId: string; name: string; unitPrice: number }): Cart {
  if (cart.some(l => esPack(l) && l.creditPackId === pack.creditPackId) || cart.length >= MAX_LINES) return cart
  const line: PackLine = { kind: 'pack', lineId: newLineId(), creditPackId: pack.creditPackId, name: pack.name, unitPrice: pack.unitPrice, quantity: 1 }
  return [...cart, line]
}

export function setQuantity(cart: Cart, lineId: string, quantity: number): Cart {
  // Un paquete no lleva cantidad: sólo se quita (`removeLine`), tampoco con 0.
  if (cart.some(l => l.lineId === lineId && esPack(l))) return cart
  const q = clampQty(quantity)
  if (q === 0) return removeLine(cart, lineId)
  return cart.map(l => (l.lineId === lineId && !esPack(l) ? { ...l, quantity: q } : l))
}

/** hz:a5bfc2b4:D1: «Pagarlo aparte» (`si`) o «Usar mi paquete». */
export const setAparte = (cart: Cart, lineId: string, si: boolean): Cart =>
  cart.map(l => {
    if (l.lineId !== lineId || esPack(l)) return l
    const { aparte: _, ...resto } = l
    return si ? { ...resto, aparte: true } : resto
  })

export const removeLine = (cart: Cart, lineId: string): Cart => cart.filter(l => l.lineId !== lineId)

export const estimateCents = (cart: Cart): number =>
  cart.reduce(
    (sum, l) =>
      sum + (esPack(l) ? toCents(l.unitPrice) : (toCents(l.unitPrice) + l.modifiers.reduce((s, m) => s + toCents(m.price) * m.quantity, 0)) * l.quantity),
    0,
  )

export const toQuoteItems = (cart: Cart): QuoteItem[] =>
  cart.map(l =>
    esPack(l)
      ? { creditPackId: l.creditPackId, quantity: 1 }
      : {
          productId: l.productId,
          quantity: l.quantity,
          modifiers: l.modifiers.map(m => ({ modifierId: m.modifierId, quantity: m.quantity })),
          ...(l.note ? { note: l.note } : {}),
          ...(l.aparte ? { aparte: true as const } : {}),
        },
  )

// El de la salida de una clase (y el de la versión anterior de la tienda, que `abrirCarrito` recoge). El de la tienda normal es uno para todas las
// pestañas y va con la llave de su pedido: `attempt.ts`.
// sessionStorage puede no existir o lanzar (modo privado, cookies bloqueadas): entonces el carrito vive en memoria.
const memory = new Map<string, Cart>()
export const storageKey = (slug: string) => `avq_order_cart:${slug}`

const isInt = (n: unknown, min: number, max = Infinity) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
/** Lo guardado se revisa renglón por renglón: uno malo (otra versión, editado a mano) se descarta y no tumba el total. */
const isValidLine = (l: any): l is CartLine =>
  !!l &&
  typeof l.lineId === 'string' &&
  (l.kind === 'pack'
    ? typeof l.creditPackId === 'string' && typeof l.name === 'string' && Number.isFinite(l.unitPrice) && l.unitPrice > 0 && l.quantity === 1
    : isValidProductLine(l))

const isValidProductLine = (l: any): boolean =>
  typeof l.productId === 'string' &&
  Number.isFinite(l.unitPrice) &&
  isInt(l.quantity, 1, MAX_QTY) &&
  (l.note === null || typeof l.note === 'string') &&
  Array.isArray(l.modifiers) &&
  l.modifiers.every((m: any) => !!m && typeof m.modifierId === 'string' && isInt(m.quantity, 1) && Number.isFinite(m.price))

/** Un paquete guardado con el precio en TEXTO (como lo manda el SERVIDOR; ver `leerMenu`) se repara: no se tira. Un `aparte` que no es `true` se ignora. */
const reparar = (l: any) => {
  if (l?.kind === 'pack' && typeof l.unitPrice === 'string') return { ...l, unitPrice: Number(l.unitPrice) }
  if (l?.aparte === undefined || l.aparte === true) return l
  const { aparte: _, ...resto } = l
  return resto
}

export const revisarRenglones = (guardado: unknown): Cart => (Array.isArray(guardado) ? guardado.map(reparar).filter(isValidLine) : [])

export function loadCart(slug: string): Cart {
  const inMemory = memory.get(slug)
  if (inMemory) return inMemory
  try {
    return revisarRenglones(JSON.parse(sessionStorage.getItem(storageKey(slug)) ?? '[]'))
  } catch {
    return []
  }
}

export function saveCart(slug: string, cart: Cart): void {
  memory.set(slug, cart)
  try {
    sessionStorage.setItem(storageKey(slug), JSON.stringify(cart))
  } catch {
    /* se queda en memoria */
  }
}

export const lineIdDelIndice = (cart: ReadonlyArray<{ lineId: string }>, lineIndex: number | undefined): string | undefined =>
  lineIndex === undefined ? undefined : cart[lineIndex]?.lineId

/**
 * Importe de cada renglón del carrito, por `lineId`. Con `lineIndex` (SERVIDOR nuevo) cada importe cae en su renglón aunque
 * lleguen fuera de orden o con un paquete de por medio; sin él (SERVIDOR viejo) `lines` va en el orden del carrito sin los
 * renglones con aviso, así que se camina por posición saltando los que traen aviso.
 */
export function importesPorRenglon(
  cart: ReadonlyArray<{ lineId: string }>,
  q: {
    lines: ReadonlyArray<{ lineTotal: number; lineIndex?: number }>
    packs?: ReadonlyArray<{ lineTotal: number; lineIndex: number }>
    issues: ReadonlyArray<{ lineIndex?: number }>
  } | null,
): Map<string, number> {
  const out = new Map<string, number>()
  if (!q) return out
  const put = (i: number | undefined, total: number) => {
    const id = lineIdDelIndice(cart, i)
    if (id !== undefined) out.set(id, total)
  }
  // ponytail: la mezcla (unos con lineIndex y otros sin) no existe: el SERVIDOR lo manda en todos o en ninguno.
  if (q.lines.every(x => x.lineIndex === undefined)) {
    let k = 0
    cart.forEach((_, i) => {
      if (!q.issues.some(x => x.lineIndex === i) && q.lines[k]) put(i, q.lines[k++].lineTotal)
    })
  }
  for (const l of q.lines) if (l.lineIndex !== undefined) put(l.lineIndex, l.lineTotal)
  for (const p of q.packs ?? []) put(p.lineIndex, p.lineTotal)
  return out
}
