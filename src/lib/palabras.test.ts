import { describe, expect, it, vi } from "vitest";
import { createT } from "../i18n";
import { listaDeNombres, palabrasDelPaquete, tiposDe, unidad } from "./palabras";

const t = createT("es");
describe("unidad", () => {
  it("sesión(es) de la clase, o créditos", () => {
    expect(
      unidad(t, { cantidad: 1, nombreClase: "Lagree", soloEstaClase: true }),
    ).toBe("sesión de Lagree");
    expect(
      unidad(t, { cantidad: 5, nombreClase: "Lagree", soloEstaClase: true }),
    ).toBe("sesiones de Lagree");
    expect(
      unidad(t, { cantidad: 5, nombreClase: "Lagree", soloEstaClase: false }),
    ).toBe("créditos");
    expect(
      unidad(t, { cantidad: 1, nombreClase: "Lagree", soloEstaClase: false }),
    ).toBe("crédito");
  });

  it("hz:cf6cbc51:D5: sirve para varias: «clase(s)» si todo es clase; si no, crédito(s)", () => {
    const en = createT("en");
    const de = (cantidad: number, sonClases: boolean, tt = t) =>
      unidad(tt, {
        cantidad,
        nombreClase: "Hatha",
        soloEstaClase: false,
        sonClases,
      });
    expect([de(1, true), de(5, true)]).toEqual(["clase", "clases"]);
    expect([de(1, false), de(5, false)]).toEqual(["crédito", "créditos"]);
    expect([de(1, true, en), de(5, true, en)]).toEqual(["class", "classes"]);
  });
});

describe("listaDeNombres", () => {
  it("con «y» («e» antes de «i»); en inglés, «and»", () => {
    const tres = ["Hatha", "Vinyasa", "Yin"];
    expect(listaDeNombres(tres, "es-MX")).toBe("Hatha, Vinyasa y Yin");
    expect(listaDeNombres(["Hatha", "Iyengar"], "es")).toBe("Hatha e Iyengar");
    expect(listaDeNombres(tres, "en-US")).toBe("Hatha, Vinyasa, and Yin");
    expect(listaDeNombres(["Hatha"], "es")).toBe("Hatha");
  });
  it("dos clases que se llaman igual se dicen una sola vez, como en el SERVIDOR", () => {
    expect(listaDeNombres(["Hatha", "Hatha", "Yin"], "es")).toBe("Hatha y Yin");
  });
  it("un navegador sin Intl.ListFormat: con comas", () => {
    vi.stubGlobal("Intl", { ...Intl, ListFormat: undefined });
    try {
      expect(listaDeNombres(["Hatha", "Yin"], "es")).toBe("Hatha, Yin");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("hz:05efe1a4:D2 · la palabra de un paquete sale de lo que trae", () => {
  const CLASE = "CLASS";
  const CITA = "APPOINTMENTS_SERVICE";
  it.each([
    ["puras clases", [CLASE, CLASE], "clase", true],
    ["puras citas", [CITA], "cita", false],
    ["de las dos", [CLASE, CITA], "claseOCita", false],
    ["un evento", ["EVENT"], "claseOCita", false],
    ["clases y un shake: el shake no decide «clase»", [CLASE, "FOOD_AND_BEV"], "clase", false],
    ["citas y un shake", [CITA, "FOOD_AND_BEV"], "cita", false],
    ["puros shakes", ["FOOD_AND_BEV"], "claseOCita", false],
    ["sin productos", [], "claseOCita", false],
    ["un tipo que no llegó (SERVIDOR viejo)", [CLASE, undefined], "claseOCita", false],
  ])("%s", (_caso, tipos, reserva, sonClases) => {
    expect(palabrasDelPaquete(tipos)).toEqual({ reserva, sonClases });
  });

  it("un renglón que sirve para varias cuenta todas (`covers`); si no, su producto", () => {
    expect(
      tiposDe([
        { product: { type: CLASE } },
        { product: { type: CLASE }, covers: [{ type: CLASE }, { type: CITA }] },
        {},
      ]),
    ).toEqual([CLASE, CLASE, CITA, undefined]);
  });
});
