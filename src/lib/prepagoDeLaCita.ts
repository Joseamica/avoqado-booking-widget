import type { Product } from "../types";

/**
 * Lo que la cita cobra al reservar (hz:cf6cbc51:D1): la suma de los servicios con «Pago obligatorio al reservar», igual que el
 * SERVIDOR (`prepagoDeLaCitaPorPersona`) y como los depósitos de Square. Sin cobro en línea (`canCharge === false`) el SERVIDOR
 * lo deja para el local, así que hoy no se paga nada. Un servicio de precio variable no suma.
 */
export function prepagoDeLaCita(products: Product[], canCharge: boolean | undefined): number {
  if (canCharge === false) return 0;
  return products.reduce((suma, p) => suma + (p.upfrontPolicy === "required" ? (p.price ?? 0) : 0), 0);
}
