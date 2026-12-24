/** Palabras que dependen de la cantidad y de si el paquete es de una sola clase. Puro: sin señales ni efectos. */
import type { TFunction } from "../i18n";

/** «sesión de Lagree» / «sesiones de Lagree» si el paquete es de esta clase; si cubre varias, «clase(s)» cuando todo es clase o «crédito(s)». */
export function unidad(
  t: TFunction,
  a: {
    cantidad: number;
    nombreClase: string;
    soloEstaClase: boolean;
    sonClases?: boolean;
  },
): string {
  const uno = a.cantidad === 1;
  if (!a.soloEstaClase && a.sonClases)
    return t(uno ? "reservaClases.clase" : "reservaClases.clases");
  if (!a.soloEstaClase)
    return t(uno ? "reservaClases.credito" : "reservaClases.creditos");
  return t(uno ? "reservaClases.sesionDe" : "reservaClases.sesionesDe", {
    clase: a.nombreClase,
  });
}

/**
 * hz:cf6cbc51:D5: «Hatha, Vinyasa y Yin», en el orden en que llegan; dos clases que se llaman igual, una sola vez (como en el SERVIDOR).
 * En un navegador sin `Intl.ListFormat`, con comas.
 */
export function listaDeNombres(nombres: string[], locale: string): string {
  const { ListFormat } = Intl as any; // los tipos de este repo (ES2020) no lo traen
  const unicos = [...new Set(nombres)];
  return ListFormat ? new ListFormat(locale).format(unicos) : unicos.join(", ");
}

type Tipo = string | null | undefined;

/** Los tipos de TODO lo que cubren esos renglones; `undefined` = no se sabe. */
export const tiposDe = (
  renglones: { product?: { type?: string }; covers?: { type?: string }[] }[],
): Tipo[] =>
  renglones.flatMap((r) => r.covers?.map((c) => c.type) ?? [r.product?.type]);

/**
 * hz:05efe1a4:D2: un paquete sirve para clases, para citas o para las dos, y lo que lee la clienta usa SU palabra. Sale del tipo de sus
 * productos. Es la misma regla de `palabrasDelPaquete` en el SERVIDOR y el DASHBOARD: si cambia aquí, cambia allá.
 * - `reserva` («tu primera clase»): `claseOCita` si hay de las dos o no se sabe. Lo que no se reserva (un shake) no decide.
 * - `sonClases` («3 clases»): si no, se cuentan «créditos».
 */
export function palabrasDelPaquete(tipos: Tipo[]): {
  reserva: "clase" | "cita" | "claseOCita";
  sonClases: boolean;
} {
  const reservables = tipos.filter(
    (x) => !x || ["CLASS", "APPOINTMENTS_SERVICE", "EVENT"].includes(x),
  );
  const todosSon = (tipo: string, lista: Tipo[]) =>
    lista.length > 0 && lista.every((x) => x === tipo);
  return {
    reserva: todosSon("CLASS", reservables)
      ? "clase"
      : todosSon("APPOINTMENTS_SERVICE", reservables)
        ? "cita"
        : "claseOCita",
    sonClases: todosSon("CLASS", tipos),
  };
}
