import { describe, expect, it } from "vitest";
import type { Product } from "../types";
import { prepagoDeLaCita } from "./prepagoDeLaCita";

// hz:cf6cbc51:D1: «A pagar hoy» de una cita = la suma de los servicios que piden prepago, igual que lo que cobra el SERVIDOR
// (y como los depósitos de Square). Antes decidía el primer servicio: corte + tratamiento decía «$0 hoy» y el SERVIDOR cobraba.
const servicio = (id: string, price: number | null, upfrontPolicy: Product["upfrontPolicy"]) =>
  ({ id, name: id, price, upfrontPolicy }) as Product;
const corte = servicio("corte", 250, "at_venue");
const tratamiento = servicio("trat", 400, "required");

describe("prepagoDeLaCita", () => {
  it("cita mixta: sólo el servicio obligatorio, en cualquier orden", () => {
    expect(prepagoDeLaCita([corte, tratamiento], true)).toBe(400);
    expect(prepagoDeLaCita([tratamiento, corte], true)).toBe(400);
  });

  it("sin cobro en línea, nada se paga hoy (el SERVIDOR lo deja para el local)", () => {
    expect(prepagoDeLaCita([tratamiento], false)).toBe(0);
  });

  it("regresión: un servicio obligatorio = su precio; en el local = 0; precio variable no suma", () => {
    expect(prepagoDeLaCita([tratamiento], undefined)).toBe(400);
    expect(prepagoDeLaCita([corte], true)).toBe(0);
    expect(prepagoDeLaCita([servicio("x", null, "required")], true)).toBe(0);
  });
});
