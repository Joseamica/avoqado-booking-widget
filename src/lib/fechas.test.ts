import { describe, expect, it } from "vitest";
import { createT } from "../i18n";
import { encabezadoDeDia, marcaOtraHora, nombreDeLaHora } from "./fechas";

const TZ = "America/Mexico_City";
const AHORA = Date.UTC(2026, 10, 26, 18, 0, 0); // 26-nov-2026 12:00 CDMX
describe("encabezadoDeDia", () => {
  it("Hoy, Mañana y fecha larga", () => {
    const t = createT("es");
    expect(encabezadoDeDia("2026-11-26", AHORA, TZ, "es", t)).toBe("Hoy");
    expect(encabezadoDeDia("2026-11-27", AHORA, TZ, "es", t)).toBe("Mañana");
    const s = encabezadoDeDia("2026-11-28", AHORA, TZ, "es", t);
    expect(s).toBe("Sábado, 28 de noviembre");
    expect(s).not.toContain(" De ");
  });
  it("año sólo si no es el actual", () => {
    expect(encabezadoDeDia("2027-01-05", AHORA, TZ, "es", createT("es"))).toBe(
      "Martes, 5 de enero de 2027",
    );
  });
  it("hoy se mide en la zona del negocio", () => {
    const t = createT("es");
    const casiMedianoche = Date.UTC(2026, 10, 27, 3, 0, 0); // 26-nov 21:00 CDMX = 27 UTC
    expect(encabezadoDeDia("2026-11-26", casiMedianoche, TZ, "es", t)).toBe(
      "Hoy",
    );
  });
  it("en inglés", () => {
    expect(encabezadoDeDia("2026-11-28", AHORA, TZ, "en", createT("en"))).toBe(
      "Saturday, November 28",
    );
    expect(encabezadoDeDia("2026-11-27", AHORA, TZ, "en", createT("en"))).toBe(
      "Tomorrow",
    );
  });
});

describe("hz:dfe25992:D11 · la hora del negocio contra la del aparato (aquí, CDMX)", () => {
  const invierno = Date.UTC(2026, 11, 25, 18);
  const verano = Date.UTC(2026, 6, 15, 18);
  it("compara el reloj, no el nombre de la zona", () => {
    expect(marcaOtraHora("America/Mexico_City", invierno)).toBe(false);
    expect(marcaOtraHora("America/Monterrey", invierno)).toBe(false);
    expect(marcaOtraHora("America/Cancun", invierno)).toBe(true);
  });
  it("con horario de verano depende de la fecha de la cita", () => {
    expect(marcaOtraHora("America/Chicago", invierno)).toBe(false);
    expect(marcaOtraHora("America/Chicago", verano)).toBe(true);
  });
  it("su nombre, en llano y en el idioma de la página", () => {
    expect(nombreDeLaHora("America/Cancun", "es-MX")).toBe("hora de Cancún");
    expect(nombreDeLaHora("America/Hermosillo", "en-US")).toBe("Hermosillo Time");
  });
});
