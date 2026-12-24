/**
 * Qué paquetes de la clienta pagan una clase y cuál se usa por default. Puro: las reglas de dinero (canje y D679) son las de
 * `credits.ts`, no se reescriben aquí.
 */
import type { CustomerCreditBalance, Product } from "../types";
import { cubreLaClase, cubreLugares, tiposDeLaCompra } from "./credits";

export type OpcionDePaquete = {
  /** El saldo que se manda al SERVIDOR: exactamente el de la opción enseñada. */
  balanceId: string;
  packName: string;
  /** En un Ilimitado es el número interno (≈99,999): nunca se enseña; mira `ilimitado`. */
  restante: number;
  /** En un Ilimitado es el número interno (≈99,999): nunca se enseña; mira `ilimitado`. */
  original: number;
  ilimitado: boolean;
  /** Vencimiento de la COMPRA (el saldo no trae el suyo). */
  vence: string | null;
  /**
   * hz:79185340:D6: una compra con vigencia desde la primera clase (los días del paquete). Con `vence` en `null` está sin estrenar:
   * «Empieza en tu primera clase · 30 días». Ausente = compra normal o un SERVIDOR viejo.
   */
  diasDesdePrimera?: number | null;
  /** hz:05efe1a4:D2: los tipos de todo lo que trae la compra (palabras: «primera clase» o «primera cita»). */
  tipos?: (string | null | undefined)[];
  /** La compra sólo trae saldos de esta clase (palabras: «sesiones de …» en vez de «créditos»). */
  soloEstaClase: boolean;
  /** hz:cf6cbc51:D5: sólo si el saldo sirve para varias: ¿todas son clases? (palabras: «clases» o «créditos»). */
  sonClases?: boolean;
};

const comparar = (a: number | string, b: number | string) =>
  a < b ? -1 : a > b ? 1 : 0;
/** Sin vencimiento va al final (Infinity: se compara, nunca se resta). */
const vencimiento = (o: OpcionDePaquete) =>
  o.vence ? new Date(o.vence).getTime() : Number.POSITIVE_INFINITY;
/** hz:cf6cbc51:D5: para cuántas clases sirve un saldo (sin `covers`, sólo la suya). */
const cuantasCubre = (b: { covers?: unknown[] }) => b.covers?.length ?? 1;

/**
 * Los saldos de compras `ACTIVE` que pagan `lugares` lugares de la clase `productId` que empieza en `startsAt`, ordenados para
 * que el primero sea el default: vence primero (sin vencimiento al final), luego el que sirve para menos clases (deja libre el
 * flexible), luego menos restantes, luego `balanceId`.
 * Un Ilimitado no se ofrece si la clienta ya canjeó uno en esta sesión (el SERVIDOR rechaza el segundo).
 */
export function opcionesQueCubren(
  c: CustomerCreditBalance,
  productId: string,
  lugares: number,
  startsAt: string,
  ctx: {
    yaUsoIlimitadoEnLaSesion: boolean;
    /**
     * hz:79185340:D6: `startsAt` es «ahora» (la franja «Tu paquete»), no el comienzo de una clase: el `noAntesDe` del Ilimitado
     * habla de CLASES que se reservan, así que no se aplica y el Ilimitado se sigue enseñando aunque hoy sea antes de esa fecha.
     */
    esAhora?: boolean;
  },
): OpcionDePaquete[] {
  const opciones: (OpcionDePaquete & { clases: number })[] = [];
  for (const compra of c.purchases) {
    if (compra.status !== "ACTIVE") continue;
    const vence = compra.expiresAt ?? null;
    const soloEstaClase = compra.itemBalances.every(
      (b) => !b.covers && b.productId === productId,
    );
    for (const b of compra.itemBalances) {
      if (!cubreLaClase(b, productId) || b.remainingQuantity <= 0) continue;
      const ilimitado = b.unlimited === true;
      if (ilimitado && ctx.yaUsoIlimitadoEnLaSesion) continue;
      // La fecha vive en la compra: sin copiarla, un Ilimitado que vence antes del horario se ofrecería y el SERVIDOR lo rechazaría.
      // `noAntesDe` viaja en el saldo y se compara como `expiresAt`; con la hora de «ahora» (la franja) no aplica.
      if (!cubreLugares({ ...b, expiresAt: vence, noAntesDe: ctx.esAhora ? null : b.noAntesDe }, lugares, 1, startsAt))
        continue;
      opciones.push({
        balanceId: b.id,
        packName: compra.creditPack.name,
        restante: b.remainingQuantity,
        original: b.originalQuantity,
        ilimitado,
        vence,
        ...(typeof compra.daysFromFirstClass === "number" ? { diasDesdePrimera: compra.daysFromFirstClass, tipos: tiposDeLaCompra(compra) } : {}),
        soloEstaClase,
        ...(b.covers ? { sonClases: b.covers.every((c) => c.type === "CLASS") } : {}),
        clases: cuantasCubre(b),
      });
    }
  }
  return opciones
    .sort(
      (a, b) =>
        comparar(vencimiento(a), vencimiento(b)) ||
        comparar(a.clases, b.clases) ||
        comparar(a.restante, b.restante) ||
        comparar(a.balanceId, b.balanceId),
    )
    .map(({ clases, ...opcion }) => opcion);
}

export type SaldoElegido = {
  id: string;
  packName: string;
  /** El SERVICIO que paga (no la primera clase del saldo): un saldo que paga dos servicios sale dos veces. */
  productId: string;
  required: number;
  unlimited?: boolean;
  /** hz:79185340:D6: para decir cuándo vencerá si reserva esta cita. */
  vence: string | null;
  diasDesdePrimera?: number | null;
};

type SaldoComparable = {
  unlimited?: boolean;
  covers?: unknown[];
  remainingQuantity: number;
};
/**
 * hz:cf6cbc51:D5: cuál paga antes en una cita: un Ilimitado (no gasta nada), luego el que sirve para menos clases (deja libre el
 * flexible), luego el que más tiene.
 */
export const pagaAntes = (a: SaldoComparable, b: SaldoComparable) =>
  Number(!!b.unlimited) - Number(!!a.unlimited) ||
  cuantasCubre(a) - cuantasCubre(b) ||
  b.remainingQuantity - a.remainingQuantity;

/**
 * hz:cf6cbc51:D5: el saldo que paga cada servicio de la cita; `null` si alguno se queda sin saldo. Va de corrido, en el orden de
 * `pagaAntes`. Si así no encuentra la combinación, sólo deja de ofrecer el paquete: nunca cobra de más.
 */
export function saldosDeLaCita(
  products: Product[],
  credits: CustomerCreditBalance | null,
  seats: number,
  startsAt?: string | null,
): SaldoElegido[] | null {
  if (!credits || products.length === 0) return null;
  const saldos = credits.purchases
    .filter((p) => p.status === "ACTIVE")
    // El saldo COMPLETO, con la fecha de su compra: `cubreLugares` lee también el veredicto del SERVIDOR y `noAntesDe`.
    .flatMap((p) =>
      p.itemBalances.map((b) => ({
        ...b,
        expiresAt: p.expiresAt,
        packName: p.creditPack.name,
        diasDesdePrimera: p.daysFromFirstClass,
      })),
    )
    .sort(pagaAntes);
  const apartado = new Map<string, number>();
  const elegidos: SaldoElegido[] = [];
  for (const product of products) {
    const porLugar = product.creditCost ?? 1;
    const required = seats * porLugar;
    const saldo = saldos.find(
      (b) =>
        cubreLaClase(b, product.id) &&
        cubreLugares(b, seats, porLugar, startsAt) &&
        // El veredicto es por servicio: no sabe lo que ya se apartó para otro de esta cita. Un Ilimitado no se agota.
        (b.unlimited || b.remainingQuantity - (apartado.get(b.id) ?? 0) >= required),
    );
    if (!saldo) return null;
    apartado.set(saldo.id, (apartado.get(saldo.id) ?? 0) + required);
    elegidos.push({
      id: saldo.id,
      packName: saldo.packName,
      productId: product.id,
      required,
      unlimited: saldo.unlimited,
      vence: saldo.expiresAt ?? null,
      diasDesdePrimera: saldo.diasDesdePrimera,
    });
  }
  return elegidos;
}

/**
 * Cómo se paga la clase sin paquete: gratis (precio 0), con tarjeta al reservar (`required` y el estudio puede cobrar en línea)
 * o en el estudio (cualquier otro caso: el SERVIDOR cae a pagar al llegar cuando no puede cobrar).
 */
export function pagoDeLaClase(
  product: Product,
  canCharge: boolean | undefined,
): "tarjeta" | "estudio" | "gratis" {
  if ((product.price ?? 0) <= 0) return "gratis";
  if (product.upfrontPolicy === "required" && canCharge !== false)
    return "tarjeta";
  return "estudio";
}
