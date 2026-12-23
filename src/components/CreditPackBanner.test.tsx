import { h } from "preact";
import { cleanup, render } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createT } from "../i18n";
import type { CreditPackPublic } from "../types";
import { CreditPackBanner } from "./CreditPackBanner";
import { CreditPacksModal } from "./CreditPacksModal";
import { UnifiedLanding } from "./UnifiedLanding";

const t = createT("es");
const fn = vi.fn();
const clase = { id: "lagree", name: "Lagree", type: "CLASS", price: 300 };
const mk = (
  id: string,
  n: number,
  price: number,
  extra: Partial<CreditPackPublic> = {},
): CreditPackPublic => ({
  id,
  name: `Paquete ${n}`,
  price,
  currency: "MXN",
  validityDays: 30,
  items: [{ id: `i${id}`, productId: "lagree", product: clase, quantity: n }],
  ...extra,
});
// Desordenados a propósito. 5 sesiones por $1,000 contra 5 sueltas de $300 (1,500) ahorra $500.
const PACKS = [
  mk("p12", 12, 2400),
  mk("p1", 1, 300),
  mk("p25", 25, 4000),
  mk("p5", 5, 1000, { badgeText: "Más popular", badgeIcon: "star" }),
  mk("p8", 8, 1600),
];
const SIN_ETIQUETA = PACKS.map(
  ({ badgeText, badgeIcon, ...p }) => p as CreditPackPublic,
);

// hz:cf6cbc51:D5: un renglón que sirve para varias clases con un solo total (`covers` llega en orden).
const de = (name: string, type = "CLASS") => ({ id: name, name, type });
const YOGA = [de("Hatha"), de("Vinyasa"), de("Yin")];
const enTotal = (
  p: CreditPackPublic,
  covers = YOGA,
  unlimited = false,
): CreditPackPublic => ({
  ...p,
  items: p.items.map((i) => ({ ...i, covers, unlimited })),
});

const pantallas: [string, (p: CreditPackPublic[]) => h.JSX.Element][] = [
  [
    "banner",
    (p) => <CreditPackBanner packs={p} onBuy={fn} buyingPackId={null} t={t} />,
  ],
  [
    "ventana",
    (p) => (
      <CreditPacksModal
        packs={p}
        buyingPackId={null}
        onBuy={fn}
        onClose={fn}
        locale="es"
        t={t}
      />
    ),
  ],
  [
    "pestaña",
    (p) => (
      <UnifiedLanding
        products={[]}
        creditPacks={p}
        onPickAppointments={fn}
        onPickClasses={fn}
        onBuyPack={fn}
        buyingPackId={null}
        initialTab="packs"
        t={t}
      />
    ),
  ],
];

afterEach(() => cleanup());

describe.each(pantallas)("paquetes en %s", (_n, ver) => {
  it("de menor a mayor: 1, 5, 8, 12, 25", () => {
    const { container } = render(ver(PACKS));
    const nombres = [...container.querySelectorAll("[data-paquete]")].map((e) =>
      e.getAttribute("data-paquete"),
    );
    expect(nombres).toEqual(["p1", "p5", "p8", "p12", "p25"]);
  });
  it("precio por sesión y «Ahorras $500» donde aplica", () => {
    const { container } = render(ver(PACKS));
    const c5 = container.querySelector('[data-paquete="p5"]')!;
    expect(c5.textContent).toContain("$200 por sesión");
    expect(c5.textContent).toContain("Ahorras $500");
    expect(
      container.querySelector('[data-paquete="p1"]')!.textContent,
    ).not.toContain("Ahorras");
  });
  it("el destacado enseña etiqueta con ícono y su tarjeta se marca", () => {
    const { container } = render(ver(PACKS));
    const c5 = container.querySelector('[data-paquete="p5"]')!;
    expect(c5.getAttribute("data-destacado")).toBe("true");
    expect(c5.textContent).toContain("Más popular");
    expect(c5.querySelector("[data-destacado-etiqueta] svg")).toBeTruthy();
    expect(
      container
        .querySelector('[data-paquete="p8"]')!
        .getAttribute("data-destacado"),
    ).toBeNull();
  });
  it("SERVIDOR viejo sin etiqueta: nada truena ni se marca", () => {
    const { container } = render(ver(SIN_ETIQUETA));
    expect(container.querySelector("[data-destacado]")).toBeNull();
    expect(container.textContent).not.toContain("Más popular");
  });
  it("hz:cf6cbc51:D5: uno de una sola clase se lee como siempre", () => {
    const { container } = render(ver(PACKS));
    const c8 = container.querySelector('[data-paquete="p8"]')!.textContent!;
    expect(c8.replace(/\s/g, "")).toContain("8×Lagree");
    expect(c8).not.toMatch(/clases|Sirve para/);
  });
  it("hz:cf6cbc51:D5: un total para varias dice cuántas y para cuáles, y la lista no se corta", () => {
    const { container } = render(
      ver([
        enTotal(mk("yoga", 8, 1600)),
        enTotal(mk("masaje", 9, 1800), [
          YOGA[0],
          de("Masaje", "APPOINTMENTS_SERVICE"),
        ]),
        enTotal(mk("mensual", 99999, 2500), YOGA, true),
      ]),
    );
    const tarjeta = (id: string) =>
      container.querySelector(`[data-paquete="${id}"]`)!;
    expect(tarjeta("yoga").textContent).toMatch(
      /8 clases( · )?Sirve para Hatha, Vinyasa y Yin/,
    );
    expect(tarjeta("masaje").textContent).toMatch(
      /9 créditos( · )?Sirve para Hatha y Masaje/,
    );
    expect(tarjeta("mensual").textContent).toMatch(
      /Ilimitado( · )?Sirve para Hatha, Vinyasa y Yin/,
    );
    // Parte renglón: ninguna caja alrededor de la lista la recorta.
    const recortan = [
      ...tarjeta("yoga").querySelectorAll<HTMLElement>("*"),
    ].filter(
      (e) =>
        e.textContent!.includes("Sirve para") &&
        (e.style.whiteSpace === "nowrap" || e.style.overflow === "hidden"),
    );
    expect(recortan).toEqual([]);
  });
  it("hz:cf6cbc51:D5: mezclado con otro renglón, cada uno dice lo suyo", () => {
    const yoga = enTotal(mk("mixto", 8, 1900));
    const shake = {
      id: "is",
      productId: "shake",
      product: { ...de("Shake", "FOOD_AND_BEV"), price: 90 },
      quantity: 2,
    };
    const { container } = render(
      ver([{ ...yoga, items: [...yoga.items, shake] }]),
    );
    const texto = container.textContent!.replace(/\s/g, "");
    expect(texto).toMatch(/8clases·?SirveparaHatha,VinyasayYin/);
    expect(texto).toContain("2×Shake");
  });
});
