import { describe, expect, it } from "vitest";
import type { CustomerCreditBalance, Product } from "../types";
import { opcionesQueCubren, pagoDeLaClase, saldosDeLaCita } from "./eleccionDePaquete";

type Compra = CustomerCreditBalance["purchases"][number];
type Saldo = Compra["itemBalances"][number];

const saldo = (
  id: string,
  remainingQuantity: number,
  extra: Partial<Saldo> = {},
): Saldo => ({
  id,
  productId: "lagree",
  product: { id: "lagree", name: "Lagree", type: "CLASS" },
  originalQuantity: Math.max(remainingQuantity, 5),
  remainingQuantity,
  ...extra,
});
const compra = (
  id: string,
  name: string,
  itemBalances: Saldo[],
  extra: Partial<Compra> = {},
): Compra => ({
  id,
  creditPack: { name },
  status: "ACTIVE",
  itemBalances,
  ...extra,
});
const cuenta = (...purchases: Compra[]): CustomerCreditBalance => ({
  customer: { id: "ana" },
  purchases,
});

// Jueves 26 de noviembre de 2026, 18:15 en CDMX.
const CLASE = "2026-11-27T00:15:00.000Z";
const SIN_USO = { yaUsoIlimitadoEnLaSesion: false };
const ids = (c: CustomerCreditBalance, lugares = 1, ctx = SIN_USO) =>
  opcionesQueCubren(c, "lagree", lugares, CLASE, ctx).map((o) => o.balanceId);

describe("opcionesQueCubren", () => {
  it("dos paquetes que cubren: primero el que vence antes (11-dic antes que 20-dic)", () => {
    const c = cuenta(
      compra("c20", "8 Sesiones", [saldo("b20", 4)], {
        expiresAt: "2026-12-20T06:00:00.000Z",
      }),
      compra("c11", "5 Sesiones", [saldo("b11", 4)], {
        expiresAt: "2026-12-11T06:00:00.000Z",
      }),
    );
    const opciones = opcionesQueCubren(c, "lagree", 1, CLASE, SIN_USO);
    expect(opciones[0]).toEqual({
      balanceId: "b11",
      packName: "5 Sesiones",
      restante: 4,
      original: 5,
      ilimitado: false,
      vence: "2026-12-11T06:00:00.000Z",
      soloEstaClase: true,
    });
    expect(opciones.map((o) => o.balanceId)).toEqual(["b11", "b20"]);
  });

  it("sin vencimiento al final; empate de vencimiento: menos restantes y luego balanceId", () => {
    const c = cuenta(
      compra("sin", "Sin vencer", [saldo("b-sin", 1)]),
      compra("a", "A", [saldo("b-z", 3)], {
        expiresAt: "2026-12-11T06:00:00.000Z",
      }),
      compra("b", "B", [saldo("b-y", 2)], {
        expiresAt: "2026-12-11T06:00:00.000Z",
      }),
      compra("c", "C", [saldo("b-x", 3)], {
        expiresAt: "2026-12-11T06:00:00.000Z",
      }),
    );
    expect(ids(c)).toEqual(["b-y", "b-x", "b-z", "b-sin"]);
  });

  it("no ofrece compras que no estén ACTIVE ni saldos en 0, ni de otra clase", () => {
    const c = cuenta(
      compra("venc", "Vencido", [saldo("b-venc", 3)], { status: "EXPIRED" }),
      compra("cero", "Vacío", [saldo("b-cero", 0)]),
      compra("otra", "Barre", [
        saldo("b-otra", 3, {
          productId: "barre",
          product: { id: "barre", name: "Barre", type: "CLASS" },
        }),
      ]),
      compra("ok", "5 Sesiones", [saldo("b-ok", 3)]),
    );
    expect(ids(c)).toEqual(["b-ok"]);
  });

  it("un paquete que no alcanza para los lugares no aparece", () => {
    const c = cuenta(
      compra("uno", "1 Sesión", [saldo("b-uno", 1)]),
      compra("tres", "5 Sesiones", [saldo("b-tres", 3)]),
    );
    expect(ids(c, 2)).toEqual(["b-tres"]);
  });

  it("soloEstaClase es false si la compra tiene saldos de otra clase", () => {
    const c = cuenta(
      compra("mix", "Mixto", [
        saldo("b-lagree", 3),
        saldo("b-barre", 3, {
          productId: "barre",
          product: { id: "barre", name: "Barre", type: "CLASS" },
        }),
      ]),
    );
    const [opcion] = opcionesQueCubren(c, "lagree", 1, CLASE, SIN_USO);
    expect(opcion.balanceId).toBe("b-lagree");
    expect(opcion.soloEstaClase).toBe(false);
  });

  describe("Ilimitado (D679)", () => {
    const ilimitado = (extra: Partial<Compra> = {}) =>
      compra(
        "ili",
        "Ilimitado",
        [
          saldo("b-ili", 99_999, {
            originalQuantity: 99_999,
            unlimited: true,
          }),
        ],
        { expiresAt: "2026-12-20T06:00:00.000Z", ...extra },
      );
    const normal = compra("cinco", "5 Sesiones", [saldo("b-cinco", 4)], {
      expiresAt: "2026-12-11T06:00:00.000Z",
    });

    it("cubre un lugar: aparece marcado como Ilimitado", () => {
      const [opcion] = opcionesQueCubren(
        cuenta(ilimitado()),
        "lagree",
        1,
        CLASE,
        SIN_USO,
      );
      expect(opcion.balanceId).toBe("b-ili");
      expect(opcion.ilimitado).toBe(true);
      expect(opcion.vence).toBe("2026-12-20T06:00:00.000Z");
    });

    it("que vence antes del horario no aparece (la fecha es de la COMPRA, el saldo no la trae)", () => {
      const c = cuenta(
        ilimitado({ expiresAt: "2026-11-26T18:00:00.000Z" }),
        normal,
      );
      expect(ids(c)).toEqual(["b-cinco"]);
    });

    it("que vence justo a la hora de la clase tampoco aparece (el SERVIDOR: startsAt >= expiresAt)", () => {
      expect(ids(cuenta(ilimitado({ expiresAt: CLASE })))).toEqual([]);
    });

    it("con 2 lugares no aparece (es personal)", () => {
      expect(ids(cuenta(ilimitado(), normal), 2)).toEqual(["b-cinco"]);
    });

    it("si ya canjeó su Ilimitado en esta sesión, no aparece; un paquete normal sí", () => {
      const c = cuenta(ilimitado(), normal);
      expect(ids(c, 1, { yaUsoIlimitadoEnLaSesion: true })).toEqual([
        "b-cinco",
      ]);
    });

    it("si su reserva anterior en esa sesión fue con tarjeta (no usó el Ilimitado), sí aparece", () => {
      const c = cuenta(ilimitado(), normal);
      expect(ids(c, 1, { yaUsoIlimitadoEnLaSesion: false })).toEqual([
        "b-cinco",
        "b-ili",
      ]);
    });

    it("con el mismo vencimiento que un paquete normal, el normal va primero (su 99,999 no se enseña, sólo ordena)", () => {
      const c = cuenta(
        ilimitado({ expiresAt: "2026-12-11T06:00:00.000Z" }),
        normal,
      );
      expect(ids(c)).toEqual(["b-cinco", "b-ili"]);
    });
  });

  // hz:cc60a312:D1 (founder, «2»): el SERVIDOR ya rechaza un paquete normal que vence antes de que empiece la clase.
  it("un paquete normal cuya compra vence antes del horario ya no aparece (antes sí: el SERVIDOR sólo revisaba que no hubiera vencido hoy)", () => {
    const c = cuenta(
      compra("cinco", "5 Sesiones", [saldo("b-cinco", 4)], {
        expiresAt: "2026-11-26T18:00:00.000Z",
      }),
    );
    expect(ids(c)).toEqual([]);
  });
});

const clase = (extra: Partial<Product>): Product => ({
  id: "lagree",
  name: "Lagree",
  price: 325,
  duration: 50,
  eventCapacity: null,
  type: "CLASS",
  ...extra,
});

describe("pagoDeLaClase", () => {
  it("precio 0 o sin precio ⇒ gratis", () => {
    expect(
      pagoDeLaClase(clase({ price: 0, upfrontPolicy: "required" }), true),
    ).toBe("gratis");
    expect(pagoDeLaClase(clase({ price: null }), true)).toBe("gratis");
  });

  it("por adelantado y el estudio puede cobrar ⇒ tarjeta (también si un SERVIDOR viejo no dice canCharge)", () => {
    expect(pagoDeLaClase(clase({ upfrontPolicy: "required" }), true)).toBe(
      "tarjeta",
    );
    expect(pagoDeLaClase(clase({ upfrontPolicy: "required" }), undefined)).toBe(
      "tarjeta",
    );
  });

  it("por adelantado pero el estudio no puede cobrar ⇒ estudio (el SERVIDOR cae a pagar al llegar)", () => {
    expect(pagoDeLaClase(clase({ upfrontPolicy: "required" }), false)).toBe(
      "estudio",
    );
  });

  it("al llegar, opcional o sin política ⇒ estudio", () => {
    expect(pagoDeLaClase(clase({ upfrontPolicy: "at_venue" }), true)).toBe(
      "estudio",
    );
    expect(pagoDeLaClase(clase({ upfrontPolicy: "optional" }), true)).toBe(
      "estudio",
    );
    expect(pagoDeLaClase(clase({}), true)).toBe("estudio");
  });
});

// hz:79185340:D6: vigencia desde la primera clase. Lo que dice el SERVIDOR (`daysFromFirstClass`, `noAntesDe`) sólo se copia y se compara.
describe("hz:79185340:D6 · opcionesQueCubren con vigencia desde la primera clase", () => {
  const ENERO_12 = "2027-01-12T17:00:00.000Z";
  const ENERO_13 = "2027-01-13T17:00:00.000Z";
  const NO_ANTES = "2027-01-13T06:00:00.000Z"; // 13 de enero, 00:00 en CDMX
  const ilimitado = (extra: Partial<Saldo> = {}) =>
    saldo("b-ili", 99_999, { originalQuantity: 99_999, unlimited: true, ...extra });
  const idsEn = (c: CustomerCreditBalance, startsAt: string, ctx: { yaUsoIlimitadoEnLaSesion: boolean; esAhora?: boolean } = SIN_USO) =>
    opcionesQueCubren(c, "lagree", 1, startsAt, ctx).map((o) => o.balanceId);

  it("una compra sin estrenar (sin fecha, con días) se ofrece y trae sus días", () => {
    const c = cuenta(
      compra("nueva", "Mensual", [saldo("b-nueva", 8)], { daysFromFirstClass: 30 }),
    );
    const [o] = opcionesQueCubren(c, "lagree", 1, CLASE, SIN_USO);
    expect(o.balanceId).toBe("b-nueva");
    expect(o.vence).toBeNull();
    expect(o.diasDesdePrimera).toBe(30);
    // hz:05efe1a4:D2: la palabra es de TODA la compra; `productTypes` trae también lo que esta respuesta no enseña.
    expect(o.tipos).toEqual(["CLASS"]);
    const conFacial = cuenta(
      compra("nueva", "Mensual", [saldo("b-nueva", 8)], { daysFromFirstClass: 30, productTypes: ["CLASS", "APPOINTMENTS_SERVICE"] }),
    );
    expect(opcionesQueCubren(conFacial, "lagree", 1, CLASE, SIN_USO)[0].tipos).toEqual(["CLASS", "APPOINTMENTS_SERVICE"]);
  });

  it("sin los campos nuevos (SERVIDOR viejo o compra normal) la opción es la de siempre, sin diasDesdePrimera", () => {
    const [viejo] = opcionesQueCubren(cuenta(compra("c", "5", [saldo("b", 4)])), "lagree", 1, CLASE, SIN_USO);
    expect("diasDesdePrimera" in viejo).toBe(false);
    const [nulo] = opcionesQueCubren(cuenta(compra("c", "5", [saldo("b", 4)], { daysFromFirstClass: null })), "lagree", 1, CLASE, SIN_USO);
    expect(nulo.diasDesdePrimera ?? null).toBeNull();
  });

  it("con un paquete normal que vence el 3-ene y otro sin estrenar, el default es el que vence", () => {
    const c = cuenta(
      compra("nueva", "Mensual", [saldo("b-nueva", 1)], { daysFromFirstClass: 30 }),
      compra("normal", "5 Sesiones", [saldo("b-normal", 4)], { expiresAt: "2027-01-03T06:00:00.000Z" }),
    );
    expect(idsEn(c, "2027-01-02T17:00:00.000Z")).toEqual(["b-normal", "b-nueva"]);
  });

  it("un Ilimitado con noAntesDe no se ofrece a una clase de antes (la del 12-ene) y sí a la del 13-ene", () => {
    const c = cuenta(
      compra("ili", "Ilimitado", [ilimitado({ noAntesDe: NO_ANTES })], { expiresAt: "2027-02-12T06:00:00.000Z" }),
      compra("normal", "5 Sesiones", [saldo("b-normal", 4)], { expiresAt: "2027-03-01T06:00:00.000Z" }),
    );
    expect(idsEn(c, ENERO_12)).toEqual(["b-normal"]);
    expect(idsEn(c, ENERO_13)).toEqual(["b-ili", "b-normal"]);
  });

  it("la franja pregunta con la hora de «ahora», no de una clase: sigue enseñando el Ilimitado aunque hoy sea antes de noAntesDe", () => {
    const c = cuenta(
      compra("ili", "Ilimitado", [ilimitado({ noAntesDe: NO_ANTES })], { expiresAt: "2027-02-12T06:00:00.000Z" }),
    );
    expect(idsEn(c, ENERO_12, { yaUsoIlimitadoEnLaSesion: false, esAhora: true })).toEqual(["b-ili"]);
    // Igual que una clase de verdad: ese mismo instante, sin la marca, sí lo deja fuera.
    expect(idsEn(c, ENERO_12)).toEqual([]);
  });
});

// hz:cf6cbc51:D5: un saldo puede servir para varias clases; el SERVIDOR lo manda UNA vez, con `covers`. Sin `covers`, lo de siempre.
const sirvePara = (...clases: string[]): Partial<Saldo> => ({
  covers: clases.map((id) => ({ id, name: id, type: "CLASS" })),
});

describe("hz:cf6cbc51:D5 · opcionesQueCubren con un saldo que sirve para varias clases", () => {
  const vence = { expiresAt: "2026-12-11T06:00:00.000Z" };
  const opciones = (...purchases: Compra[]) => opcionesQueCubren(cuenta(...purchases), "lagree", 1, CLASE, SIN_USO);

  it("opcionesQueCubren: a igual vencimiento, primero el que sirve para menos clases", () => {
    const flexible = saldo("s", 1, sirvePara("lagree", "barre"));
    const suelto = compra("c5", "5 Sesiones", [saldo("b", 4)], vence);
    expect(ids(cuenta(compra("c8", "8 clases", [flexible], vence), suelto))).toEqual(["b", "s"]);
    // El que vence antes sigue yendo primero, aunque sirva para más.
    const antes = compra("c8", "8 clases", [flexible], { expiresAt: "2026-12-10T06:00:00.000Z" });
    expect(ids(cuenta(suelto, antes))).toEqual(["s", "b"]);
  });

  it("manda `covers`, aunque no traiga su primera clase (`productId`)", () => {
    const barre = { productId: "barre", product: { id: "barre", name: "Barre", type: "CLASS" } };
    expect(ids(cuenta(compra("c", "8 clases", [saldo("s", 3, { ...barre, ...sirvePara("barre", "lagree") })])))).toEqual(["s"]);
    expect(ids(cuenta(compra("c", "8 clases", [saldo("s", 3, sirvePara("barre"))])))).toEqual([]);
  });

  it("no es «sólo de esta clase», y dice si todo lo que cubre son clases", () => {
    const [deClases] = opciones(compra("c", "8 clases", [saldo("s", 3, sirvePara("lagree", "barre"))]));
    expect(deClases).toMatchObject({ soloEstaClase: false, sonClases: true });
    const conMasaje = [...sirvePara("lagree").covers!, { id: "masaje", name: "Masaje", type: "APPOINTMENTS_SERVICE" }];
    expect(opciones(compra("c", "8 créditos", [saldo("s", 3, { covers: conMasaje })]))[0]).toMatchObject({ soloEstaClase: false, sonClases: false });
    // Uno suyo, en una compra que también trae uno compartido.
    const [suyo] = opciones(compra("c", "Mixto", [saldo("b", 3), saldo("s", 3, sirvePara("lagree", "barre"))]));
    expect(suyo).toMatchObject({ balanceId: "b", soloEstaClase: false });
  });

  it("sin `covers` (SERVIDOR anterior) la opción es la de siempre, sin `sonClases`", () => {
    expect("sonClases" in opciones(compra("c", "5 Sesiones", [saldo("b", 4)]))[0]).toBe(false);
  });
});

describe("hz:cf6cbc51:D5 · saldosDeLaCita", () => {
  const HATHA = clase({ id: "hatha", name: "Hatha" });
  const YIN = clase({ id: "yin", name: "Yin" });
  const compartido = (remainingQuantity: number, extra: Partial<Saldo> = {}, deLaCompra: Partial<Compra> = {}) =>
    cuenta(compra("c8", "8 clases", [saldo("s", remainingQuantity, { ...sirvePara("hatha", "yin"), ...extra })], deLaCompra));
  const suelto = (id: string, productId: string, quedan: number) => compra(`c-${id}`, `Paquete ${id}`, [saldo(id, quedan, { productId })]);
  /** [servicio, saldo que lo paga]; `null` si alguno se queda sin saldo. */
  const quienPaga = (products: Product[], c: CustomerCreditBalance | null, personas = 1, startsAt?: string) =>
    saldosDeLaCita(products, c, personas, startsAt)?.map((s) => [s.productId, s.id]) ?? null;

  it("el mismo saldo de 2 paga dos servicios: dos elegidos con el mismo id", () => {
    expect(saldosDeLaCita([HATHA, YIN], compartido(2), 1)).toEqual([
      { id: "s", packName: "8 clases", productId: "hatha", required: 1, vence: null },
      { id: "s", packName: "8 clases", productId: "yin", required: 1, vence: null },
    ]);
  });

  it("saldo de 1 y dos servicios: null; con 2, los dos", () => {
    // Sin veredicto: así llega hoy una cita de varios servicios.
    expect(quienPaga([HATHA, YIN], compartido(1), 1, CLASE)).toBeNull();
    expect(quienPaga([HATHA, YIN], compartido(2), 1, CLASE)).toEqual([["hatha", "s"], ["yin", "s"]]);
  });

  it("saldo de 1 con { sirve: true, paraHorario: startsAt, paraLugares: 1 } y dos servicios: null", () => {
    // El veredicto es por servicio: no sabe lo que ya se apartó para otro de la misma cita.
    const c = compartido(1, { sirve: true, paraHorario: CLASE, paraLugares: 1 });
    expect(quienPaga([HATHA], c, 1, CLASE)).toEqual([["hatha", "s"]]);
    expect(quienPaga([HATHA, YIN], c, 1, CLASE)).toBeNull();
  });

  it('saldo de 8 con { sirve: false, motivo: "VENCE_ANTES", paraHorario: startsAt, paraLugares: 1 }: null', () => {
    const c = compartido(8, { sirve: false, motivo: "VENCE_ANTES", paraHorario: CLASE, paraLugares: 1 });
    expect(quienPaga([HATHA], c, 1, CLASE)).toBeNull();
  });

  it("deja libre el flexible: con {Hatha,Yin}×1 y {Hatha}×1, Hatha sale del suyo y Yin del compartido", () => {
    for (const quedan of [1, 8]) {
      const c = cuenta(...compartido(quedan).purchases, suelto("h", "hatha", 1));
      expect(quienPaga([HATHA, YIN], c)).toEqual([["hatha", "h"], ["yin", "s"]]);
      expect(quienPaga([YIN, HATHA], c)).toEqual([["yin", "s"], ["hatha", "h"]]);
    }
  });

  it("un Ilimitado antes que gastar un crédito, aunque sirva para más clases que el paquete normal", () => {
    const pase = compra("c-pase", "Pase", [saldo("pase", 99999, { ...sirvePara("hatha", "yin", "prenatal"), unlimited: true })]);
    expect(saldosDeLaCita([HATHA], cuenta(suelto("h", "hatha", 3), pase), 1)).toMatchObject([{ id: "pase", packName: "Pase" }]);
  });

  it("cada servicio gasta personas × su costo en créditos, todo del mismo saldo", () => {
    const DOBLE = clase({ id: "hatha", name: "Hatha", creditCost: 2 });
    expect(quienPaga([DOBLE, YIN], compartido(2))).toBeNull();
    expect(saldosDeLaCita([DOBLE, YIN], compartido(3), 1)?.map((s) => s.required)).toEqual([2, 1]);
    expect(quienPaga([HATHA, YIN], compartido(3), 2)).toBeNull();
    expect(saldosDeLaCita([HATHA, YIN], compartido(4), 2)?.map((s) => s.required)).toEqual([2, 2]);
  });

  it("un Ilimitado que sirve para varias no se agota; con 2 personas no paga (es personal)", () => {
    const c = compartido(1, { unlimited: true });
    expect(saldosDeLaCita([HATHA, YIN], c, 1)).toMatchObject([
      { id: "s", productId: "hatha", unlimited: true },
      { id: "s", productId: "yin", unlimited: true },
    ]);
    expect(quienPaga([HATHA, YIN], c, 2)).toBeNull();
  });

  it("la fecha y los días son de la COMPRA: una que vence antes o que no está ACTIVE no paga", () => {
    const vence = "2026-12-20T06:00:00.000Z";
    expect(saldosDeLaCita([HATHA], compartido(1, {}, { expiresAt: vence, daysFromFirstClass: 30 }), 1, CLASE)).toMatchObject([
      { vence, diasDesdePrimera: 30 },
    ]);
    expect(quienPaga([HATHA], compartido(1, {}, { expiresAt: CLASE }), 1, CLASE)).toBeNull();
    expect(quienPaga([HATHA], compartido(1, {}, { status: "EXPIRED" }), 1, CLASE)).toBeNull();
  });

  it("manda `covers`, aunque no traiga su primera clase (`productId`)", () => {
    const c = compartido(2, { productId: "hatha", ...sirvePara("yin") });
    expect(quienPaga([YIN], c)).toEqual([["yin", "s"]]);
    expect(quienPaga([HATHA], c)).toBeNull();
  });

  it("sin covers (SERVIDOR anterior): la comparación de hoy", () => {
    // Cada servicio, de un saldo suyo; si tiene varios, del que más le queda.
    const c = cuenta(suelto("h3", "hatha", 3), suelto("h5", "hatha", 5), suelto("y2", "yin", 2));
    expect(quienPaga([HATHA, YIN], c)).toEqual([["hatha", "h5"], ["yin", "y2"]]);
    expect(quienPaga([HATHA, YIN], cuenta(suelto("h5", "hatha", 5)))).toBeNull();
    expect(quienPaga([HATHA], null)).toBeNull();
    expect(quienPaga([], c)).toBeNull();
  });
});
