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
