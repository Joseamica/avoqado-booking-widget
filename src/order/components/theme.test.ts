import { h } from 'preact'
import { cleanup, render } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api')
  return { ...actual, getInfo: vi.fn(), getMenu: vi.fn(), getTracking: vi.fn() }
})
import { OrderApp } from './OrderApp'
import { infoOf, makeStore, menuOf, product, withStore } from './testKit'
import { STORE_CSS, T, accentFor, acentoLegible, initialsOf, letraDeMarca, loadStoreFonts } from './theme'

const fontLinks = () => document.head.querySelectorAll('link[data-avq-store-fonts]')
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); fontLinks().forEach(l => l.remove()) })
afterEach(cleanup)

// Oráculo propio (no reusa el de theme.ts): contraste WCAG entre dos colores #rrggbb.
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('tokens', () => {
  it('T trae los valores del spec §4', () => {
    expect(T).toEqual({
      ink: '#000000', text2: '#4A4A4A', muted: '#5E5E5E', divider: '#EEEEEE', fieldBorder: '#DADADA', surface: '#F3F3F3', card: '#F4F4F4',
      okBg: '#EAF6EE', okFg: '#0B6B36', okDot: '#12A150', warnBg: '#FFF4DE', warnFg: '#6B4300', errBg: '#FDECEA', errFg: '#B3261E',
      control: '#8A8A8A',
    })
  })
  it('el gris de los controles (contorno de radios y casillas sin marcar) da 3:1 sobre blanco (WCAG 1.4.11; el #9A9A9A de la maqueta, 2.8:1)', () => {
    expect(ratio(T.control, '#FFFFFF')).toBeGreaterThanOrEqual(3)
    expect(ratio('#9A9A9A', '#FFFFFF')).toBeLessThan(3)
  })
  it('los textos de los tokens dan 4.5:1 sobre sus fondos (también los grises chicos)', () => {
    const white = '#FFFFFF'
    const pairs: [string, string][] = [
      [T.ink, white], [T.ink, T.surface], [T.text2, white], [T.text2, T.surface], [T.text2, T.card],
      [T.muted, white], [T.muted, T.surface], [T.muted, T.card],
      [T.okFg, T.okBg], [T.warnFg, T.warnBg], [T.errFg, T.errBg],
    ]
    for (const [fg, bg] of pairs) expect(ratio(fg, bg), `${fg} sobre ${bg}`).toBeGreaterThanOrEqual(4.5)
  })
})

describe('accentFor', () => {
  it('accentFor: color oscuro se queda, claro o inválido cae a negro', () => {
    expect(accentFor('#14532D')).toBe('#14532D')
    expect(accentFor('#7F1D1D')).toBe('#7F1D1D')
    expect(accentFor('#FFD600')).toBe('#000000')
    expect(accentFor('#ffffff')).toBe('#000000')
    expect(accentFor('#abc')).toBe('#000000') // 3 dígitos claros
    expect(accentFor('red')).toBe('#000000') // sólo hex
    expect(accentFor(null)).toBe('#000000')
  })
  it('un 3 dígitos oscuro se queda tal cual y las minúsculas no cambian', () => {
    expect(accentFor('#123')).toBe('#123')
    expect(accentFor('#14532d')).toBe('#14532d')
  })
  it('el umbral es 4.5:1 contra blanco (#767676 pasa, #777777 no)', () => {
    expect(accentFor('#767676')).toBe('#767676')
    expect(accentFor('#777777')).toBe('#000000')
  })
  it('sólo #rgb o #rrggbb: lo demás cae a negro', () => {
    for (const bad of ['', undefined, '14532D', '#12345', '#14532DFF', '#gggggg', 'rgb(20,83,45)', ' #14532D']) expect(accentFor(bad)).toBe('#000000')
  })
})

describe('initialsOf', () => {
  it('initialsOf', () => {
    expect(initialsOf('Avoqado Full')).toBe('AF')
    expect(initialsOf('flautas coyoacán del centro')).toBe('FC')
    expect(initialsOf('Ñandú')).toBe('Ñ')
    expect(initialsOf('  ')).toBe('')
    expect(initialsOf(null)).toBe('')
  })
  it('salta signos y emoji sueltos, aguanta espacios de más y deja los números', () => {
    expect(initialsOf('Tacos & Más')).toBe('TM')
    expect(initialsOf('  flautas   coyoacán ')).toBe('FC')
    expect(initialsOf('🌮 Tacos El Güero')).toBe('TE')
    expect(initialsOf('3 Amigos')).toBe('3A')
    expect(initialsOf('&')).toBe('')
    expect(initialsOf(undefined)).toBe('')
  })
})

describe('loadStoreFonts', () => {
  it('loadStoreFonts agrega un solo link aunque se llame dos veces', () => {
    loadStoreFonts(); loadStoreFonts()
    expect(fontLinks().length).toBe(1)
  })
  it('el link pide Bricolage Grotesque y Figtree a Google Fonts, con swap', () => {
    loadStoreFonts()
    const link = fontLinks()[0] as HTMLLinkElement
    expect(link.rel).toBe('stylesheet')
    expect(link.getAttribute('href')).toBe(
      'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600..800&family=Figtree:wght@400;500;600;700&display=swap',
    )
  })
})

describe('STORE_CSS', () => {
  it('W7: el desglose (carrito y ticket) — Subtotal y cada beneficio chicos y normales (1h·2, 1i, 1j), y un monto como «−$15.90» nunca se parte en dos renglones', () => {
    // Medido en el navegador a 360 px (W7): la regla base `.avq-o-total__row` iba DESPUÉS de sus modificadores y los pisaba (17 px / 700),
    // y «−$15.90» se partía en «−» y «$15.90» junto a un nombre de cupón largo.
    const style = document.createElement('style')
    style.textContent = STORE_CSS
    document.head.appendChild(style)
    const fila = (mod: string) => {
      const p = document.createElement('p')
      p.className = `avq-o-total__row ${mod}`
      p.innerHTML = '<span>W7 Cupón 10% (W7CUPON10)</span><span>−$15.90</span>'
      document.body.appendChild(p)
      return p
    }
    try {
      for (const mod of ['avq-o-total__row--ben', 'avq-o-total__row--sub']) {
        const p = fila(mod)
        expect(getComputedStyle(p).fontSize, mod).toBe('15px')
        expect(getComputedStyle(p).fontWeight, mod).toBe('400')
        expect(getComputedStyle(p.lastElementChild!).whiteSpace, mod).toBe('nowrap')
      }
      expect(getComputedStyle(fila('')).fontWeight).toBe('700')
    } finally {
      style.remove()
      document.body.innerHTML = ''
    }
  })
  it('W7: los botones y campos de las pantallas de reservas que viven en la tienda («Entra a tu cuenta», «Mi cuenta», «Cambiar mi número») usan la letra de la tienda, no la del navegador (Arial)', () => {
    // Medido en el navegador a 360 px (W7): «Seguir con WhatsApp», «Usar en caja», «Cerrar sesión»… salían en Arial: un <button> no hereda
    // la letra sola y esos componentes (de reservas) no traen la clase `.avq-o-btn`, que sí la hereda.
    const style = document.createElement('style')
    style.textContent = STORE_CSS
    document.head.appendChild(style)
    const root = document.createElement('div')
    root.className = 'avq-o-root'
    root.innerHTML = '<button type="button">Seguir con WhatsApp</button><input aria-label="Tu número de teléfono"><button class="avq-o-btn">Pedir</button>'
    document.body.appendChild(root)
    try {
      for (const el of root.querySelectorAll('button, input')) expect(getComputedStyle(el).fontFamily, el.outerHTML).toBe('inherit')
    } finally {
      style.remove()
      document.body.innerHTML = ''
    }
  })
  it('STORE_CSS fija las --avq-* claras en .avq-o-root', () => {
    expect(STORE_CSS).toMatch(/\.avq-o-root\s*\{[^}]*--avq-fg:\s*#000000/)
    const rule = STORE_CSS.match(/\.avq-o-root\s*\{([^}]*)\}/)?.[1] ?? ''
    const light = { bg: '#FFFFFF', fg: '#000000', muted: '#F3F3F3', 'muted-fg': '#5E5E5E', border: '#DADADA' }
    for (const [name, value] of Object.entries(light)) expect(rule).toMatch(new RegExp(`--avq-${name}:\\s*${value}(?![0-9A-Fa-f])`))
  })
  it('trae las clases que usan las pantallas, el foco visible y el movimiento reducido', () => {
    const classes = [
      'avq-o-root', 'avq-o-title', 'avq-o-section-title', 'avq-o-row', 'avq-o-chip', 'avq-o-btn', 'avq-o-btn--primary', 'avq-o-btn--neutral',
      'avq-o-btn--quiet', 'avq-o-input', 'avq-o-stepper', 'avq-o-notice', 'avq-o-notice--warn', 'avq-o-notice--error', 'avq-o-notice--neutral',
      'avq-o-sheet', 'avq-o-bar',
    ]
    for (const c of classes) expect(STORE_CSS, `.${c}`).toMatch(new RegExp(`\\.${c}[\\s,{:>.\\[]`))
    expect(STORE_CSS).toContain(':focus-visible')
    expect(STORE_CSS).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/)
  })
  it('la tienda es clara siempre: color-scheme light en la raíz (barras y casillas nativas no se vuelven oscuras en un sitio oscuro)', () => {
    expect(STORE_CSS.match(/\.avq-o-root\s*\{([^}]*)\}/)?.[1] ?? '').toMatch(/color-scheme:\s*light(?![\w-])/)
  })
  it('la raíz de la tienda es un contexto de bloque (display:flow-root): el margen de su primer hijo no se escapa y no deja el documento más alto que la ventana', () => {
    // Sin esto el margen del primer hijo (12 px del aviso, 32 px del carrito vacío…) se «colaba» fuera de la raíz, empujaba todo el
    // documento y, con `min-height:100vh` en la página, la ventana se desplazaba sola esos píxeles aunque la pantalla fuera corta.
    expect(STORE_CSS.match(/\.avq-o-root\s*\{([^}]*)\}/)?.[1] ?? '').toMatch(/display:\s*flow-root(?![\w-])/)
  })
  it('el titular de cada pantalla puede recibir el foco por programa (tabindex -1) y no dibuja contorno al tenerlo', () => {
    expect(STORE_CSS).toMatch(/\.avq-o-root \.avq-o-title:focus\{outline:none\}/)
    // El título de la ficha también recibe el foco al abrirla (spec §12.2); con teclado se veía el anillo del acento (full-testing).
    expect(STORE_CSS).toMatch(/\.avq-o-root \.avq-o-sheet__title:focus\{outline:none\}/)
  })
  it('en computadora la tienda es una columna centrada de 600 px como máximo, también incrustada en el sitio de un restaurante (spec §3 y §9.5)', () => {
    const root = STORE_CSS.match(/\.avq-o-root\s*\{([^}]*)\}/)?.[1] ?? ''
    expect(root).toMatch(/max-width:600px(?![\w-])/)
    expect(root).toMatch(/margin:0 auto(?![\w-])/)
  })
  it('la ficha (.avq-o-sheet: lo que se mide y se pasa a scrollIntoView) no lleva animación ni transform; la entrada vive en su envoltura .avq-o-sheet__in', () => {
    // Un transform en marcha (el `from` de la entrada: +24 px) cuenta en getBoundingClientRect y en la caja de scrollIntoView: al abrir con
    // desplazamiento, la ficha acababa 24 px arriba de la ventana (foto y X cortadas). Ninguna regla cuyo selector termina en la ficha (o en
    // un modificador suyo, no en sus partes `__x`) la anima ni la transforma.
    const onSheet = [...STORE_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, sel]) => sel.split(',').some(s => /\.avq-o-sheet(--[\w-]+)?(:[\w-]+)*\s*$/.test(s.trim())))
    expect(onSheet.length).toBeGreaterThan(0)
    for (const [, sel, body] of onSheet) expect(body, sel.trim()).not.toMatch(/animation|transform/)
    // La envoltura sí sube al entrar y es la referencia de la X (position:relative). No recorta ni se vuelve un área con scroll propio: el
    // pie pegajoso de la ficha se sigue pegando a la ventana.
    const inner = STORE_CSS.match(/(?:^|\n)\.avq-o-sheet__in\{([^}]*)\}/)?.[1] ?? ''
    expect(inner).toMatch(/position:relative/)
    expect(inner).toMatch(/animation:avq-o-up /)
    expect(inner).not.toMatch(/overflow|contain/)
    // Con «reducir movimiento», nada se anima: la regla de la raíz alcanza a la envoltura.
    expect(STORE_CSS).toMatch(/@media \(prefers-reduced-motion:reduce\)\{\.avq-o-root \*[^{]*\{animation:none!important/)
  })
  it('«Tus datos»: el campo con foco no queda detrás del pie aunque éste lleve el aviso del envío y «falta…» (~240 px): scroll-margin-bottom de 260 px o más (WCAG 2.4.11)', () => {
    const px = STORE_CSS.match(/\.avq-o-form input,\.avq-o-form button,\.avq-o-form a\{scroll-margin-bottom:calc\((\d+)px \+ env\(safe-area-inset-bottom,0px\)\)\}/)?.[1]
    expect(Number(px)).toBeGreaterThanOrEqual(260)
  })
  it('el carrito vacío no queda pegado arriba: bloque centrado, con aire arriba y entre el mensaje y «Ver la carta»', () => {
    const rule = (sel: string) => STORE_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/[.[\]>()]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    const empty = rule('.avq-o-cart__empty')
    expect(empty).toMatch(/display:flex;flex-direction:column;align-items:center/)
    expect(empty).toMatch(/text-align:center/)
    expect(empty).toMatch(/gap:24px/)
    expect(empty).toMatch(/padding:56px 24px 0/)
    expect(rule('.avq-o-cart__empty>p')).toMatch(/margin:0/)
  })
  it('trae las clases del encabezado (portada, logo, chips, cabecera compacta) y de las partes del aviso', () => {
    const classes = [
      'avq-o-hero', 'avq-o-hero--cover', 'avq-o-hero__img', 'avq-o-hero__id', 'avq-o-hero__names', 'avq-o-hero__name', 'avq-o-hero__addr',
      'avq-o-chips', 'avq-o-dot', 'avq-o-mark', 'avq-o-mark--sm', 'avq-o-head', 'avq-o-head__name',
      'avq-o-notice__body', 'avq-o-notice__title', 'avq-o-notice__action',
    ]
    for (const c of classes) expect(STORE_CSS, `.${c}`).toMatch(new RegExp(`\\.${c}[\\s,{:>.\\[]`))
  })
  it('trae las clases de la carta (buscador, pestañas, secciones, filas con foto y barra del carrito)', () => {
    const classes = [
      'avq-o-menu', 'avq-o-search', 'avq-o-tabs', 'avq-o-tab', 'avq-o-section', 'avq-o-row__text', 'avq-o-row__info', 'avq-o-row__name',
      'avq-o-row__price', 'avq-o-row__desc', 'avq-o-row__tag', 'avq-o-row__media', 'avq-o-row__img', 'avq-o-row__add', 'avq-o-row--bare',
      'avq-o-foot', 'avq-o-empty', 'avq-o-bar__count', 'avq-o-bar__label', 'avq-o-bar__note', 'avq-o-bar__total',
    ]
    for (const c of classes) expect(STORE_CSS, `.${c}`).toMatch(new RegExp(`\\.${c}[\\s,{:>.\\[]`))
  })
  it('trae las clases de tu pedido (volver, tarjeta de recolección, renglones, total y el pie de «Continuar»)', () => {
    const classes = [
      'avq-o-cart', 'avq-o-back', 'avq-o-cart__intro', 'avq-o-pickup', 'avq-o-pickup__text', 'avq-o-pickup__name', 'avq-o-pickup__addr',
      'avq-o-lines', 'avq-o-line', 'avq-o-line__info', 'avq-o-line__name', 'avq-o-line__sub', 'avq-o-line__price', 'avq-o-issue', 'avq-o-more',
      'avq-o-cart__note', 'avq-o-total', 'avq-o-total__row', 'avq-o-total__wait', 'avq-o-total__tax', 'avq-o-cartfoot',
    ]
    for (const c of classes) expect(STORE_CSS, `.${c}`).toMatch(new RegExp(`\\.${c}[\\s,{:>.\\[]`))
  })
  it('tu pedido: el pie de «Continuar» es pegajoso abajo con el margen seguro, la tarjeta y el aviso de un renglón llevan los tokens y los nombres largos envuelven', () => {
    const rule = (sel: string) => STORE_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    const foot = rule('.avq-o-cartfoot')
    expect(foot).toMatch(/position:sticky;bottom:0/)
    expect(foot).toMatch(/padding:12px 16px calc\(24px \+ env\(safe-area-inset-bottom,0px\)\)/)
    expect(foot).toMatch(/background:#FFFFFF/)
    expect(foot).toMatch(/border-top:1px solid #EEEEEE/) // se separa con un divisor, no con sombra
    expect(foot).not.toMatch(/shadow/)
    expect(rule('.avq-o-pickup')).toMatch(/border-radius:16px;background:#F4F4F4/)
    // La dirección de la tarjeta es "texto secundario" (#4A4A4A, spec §4: direcciones y subtítulos), no el #5E5E5E de la maqueta.
    expect(rule('.avq-o-pickup__addr')).toMatch(/color:#4A4A4A/)
    expect(rule('.avq-o-hero__addr')).toMatch(/color:#4A4A4A/)
    expect(rule('.avq-o-issue')).toMatch(/background:#FDECEA/)
    expect(rule('.avq-o-issue')).toMatch(/color:#B3261E/)
    // Radios por jerarquía (spec §4): el problema DENTRO de un renglón es una caja chica (12); el del pedido entero, hijo directo de la
    // pantalla, es un aviso (16).
    expect(rule('.avq-o-issue')).toMatch(/border-radius:12px/)
    expect(rule('.avq-o-line>.avq-o-issue')).not.toMatch(/border-radius/)
    expect(rule('.avq-o-cart>.avq-o-issue')).toMatch(/border-radius:16px/)
    // Un nombre de 120 caracteres sin espacios no empuja el stepper fuera de la tienda.
    expect(rule('.avq-o-line__info')).toMatch(/min-width:0/)
    expect(rule('.avq-o-line__info')).toMatch(/overflow-wrap:anywhere/)
    expect(rule('.avq-o-pickup__text')).toMatch(/overflow-wrap:anywhere/)
    // El renglón recibe el foco por programa al quitar otro con el bote (tabindex -1): sin contorno, como la ficha (no es un control).
    expect(STORE_CSS).toMatch(/\.avq-o-root \.avq-o-line:focus\{outline:none\}/)
    // Los controles del carrito no quedan tapados por el pie al llegar con el teclado (WCAG 2.4.11).
    expect(STORE_CSS).toMatch(/\.avq-o-cart button,\.avq-o-cart textarea\{scroll-margin-bottom:calc\(\d+px \+ env\(safe-area-inset-bottom,0px\)\)\}/)
  })
  it('el círculo de cantidad de la barra es blanco con el dígito del color de acento: 4.5:1 con todo acento que accentFor deja pasar (el par del botón, al revés); en la neutra, #4A4A4A', () => {
    const rule = (sel: string) => STORE_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    const count = rule('.avq-o-bar__count')
    expect(count).toMatch(/background:\s*#FFFFFF(?![0-9A-Fa-f])/)
    expect(count).toMatch(/color:\s*var\(--avq-accent,\s*#000000\)/)
    expect(rule('.avq-o-bar--neutral .avq-o-bar__count')).toMatch(/color:\s*#4A4A4A(?![0-9A-Fa-f])/)
    // Acentos de marca realistas, de media tonalidad: el filtro del botón (texto blanco sobre el acento) los deja pasar, y el círculo
    // usa el MISMO par al revés (dígito del acento sobre blanco). Un círculo de blanco al 18 % con dígito blanco daba 3.25–4.0 con ellos.
    for (const accent of ['#2563EB', '#D93025', '#0066CC', '#0B7A3E', '#767676', '#14532D']) {
      expect(accentFor(accent), accent).toBe(accent)
      expect(ratio(accent, '#FFFFFF'), `dígito ${accent} sobre el círculo blanco`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('seguimiento: ticket #F4F4F4 de radio 20 con línea punteada y muescas, folio Bricolage 800 de 64 px, barras del avance con el acento, sin sombras', () => {
    const rule = (sel: string) => STORE_CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/[.[\]>()]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
    const ticket = rule('.avq-o-ticket')
    expect(ticket).toMatch(/border-radius:20px/)
    expect(ticket).toMatch(/background:#F4F4F4/)
    expect(ticket).toMatch(/overflow:hidden/) // recorta las muescas a medio círculo
    const folio = rule('.avq-o-ticket__n')
    expect(folio).toMatch(/font-family:var\(--avq-o-display\)/)
    expect(folio).toMatch(/font-weight:800/)
    expect(folio).toMatch(/font-size:min\(64px,16vw\)/)
    expect(folio).toMatch(/letter-spacing:\.05em/)
    expect(folio).toMatch(/overflow-wrap:anywhere/)
    expect(rule('.avq-o-ticket__tear')).toMatch(/border-top:2px dashed/)
    // Las muescas son del blanco de la tienda, encimadas en las dos orillas de la línea.
    expect(rule('.avq-o-ticket__tear::before,.avq-o-ticket__tear::after')).toMatch(/border-radius:50%;background:#FFFFFF/)
    // El acento sólo en las barras ya recorridas; las demás, gris.
    expect(rule('.avq-o-step--done::before')).toMatch(/background:var\(--avq-accent,#000000\)/)
    expect(rule('.avq-o-step::before')).not.toMatch(/accent/)
    // Toques de 44 px en «Cómo llegar» y «Llamar»; los nombres y direcciones largos envuelven.
    expect(rule('.avq-o-where__actions>a')).toMatch(/min-height:44px/)
    expect(rule('.avq-o-where>p')).toMatch(/overflow-wrap:anywhere/)
    // Pulido W10 (1c): el renglón reparte nombre (que envuelve) y precio (que no se parte) a los lados.
    expect(rule('.avq-o-ticket__lines>li')).toMatch(/display:flex;justify-content:space-between/)
    expect(rule('.avq-o-ticket__item')).toMatch(/min-width:0;overflow-wrap:anywhere/)
    expect(rule('.avq-o-ticket__price')).toMatch(/flex:none;white-space:nowrap/)
    for (const sel of ['.avq-o-ticket', '.avq-o-steps', '.avq-o-where__actions>a', '.avq-o-track__more']) expect(rule(sel), sel).not.toMatch(/shadow/)
  })
  it('las fuentes: Figtree en el cuerpo y Bricolage Grotesque en los títulos, con respaldo del sistema', () => {
    expect(STORE_CSS).toMatch(/\.avq-o-root\s*\{[^}]*font-family:\s*'Figtree',\s*system-ui,\s*sans-serif/)
    expect(STORE_CSS).toContain("'Bricolage Grotesque',system-ui,sans-serif")
  })
})

describe('OrderApp con la hoja de la tienda', () => {
  const accentOf = (brand: string | null, attr?: string) => {
    const s = makeStore(infoOf({ brand: { logo: null, logoFull: null, primaryColor: brand, secondaryColor: null } }), menuOf(product()))
    const r = render(withStore(s, h(OrderApp, { accentColor: attr })))
    const value = (r.container.firstElementChild as HTMLElement).style.getPropertyValue('--avq-accent')
    r.unmount()
    return value
  }

  it('OrderApp pinta la hoja de la tienda y el acento ilegible cae a negro', () => {
    const s = makeStore(infoOf({ brand: { logo: null, logoFull: null, primaryColor: '#FFD600', secondaryColor: null } }), menuOf(product()))
    const { container } = render(withStore(s, h(OrderApp, { accentColor: undefined })))
    const root = container.firstElementChild as HTMLElement
    expect(root.classList.contains('avq-o-root')).toBe(true)
    // La hoja va DENTRO de la raíz (primer hijo): `[data-avq-theme] > div` sigue siendo la raíz de la tienda.
    const sheet = root.firstElementChild as HTMLElement
    expect(sheet.tagName).toBe('STYLE')
    expect(sheet.textContent).toContain('.avq-o-row')
    expect(root.style.getPropertyValue('--avq-accent')).toBe('#000000')
  })
  it('pide las fuentes al montarse y no deja la hoja suelta en el documento', () => {
    const s = makeStore(infoOf(), menuOf(product()))
    render(withStore(s, h(OrderApp, { accentColor: undefined })))
    expect(fontLinks().length).toBe(1)
    expect([...document.head.querySelectorAll('style')].some(el => el.textContent?.includes('.avq-o-'))).toBe(false)
  })
  it('acento: la marca manda; sin marca, el atributo; sin nada, negro; una marca ilegible no se cambia por el atributo', () => {
    expect(accentOf('#14532D', '#1E3A8A')).toBe('#14532D')
    expect(accentOf(null, '#1E3A8A')).toBe('#1E3A8A')
    expect(accentOf(null)).toBe('#000000')
    expect(accentOf('#FFD600', '#1E3A8A')).toBe('#000000')
  })
})

describe('acentoLegible (reservas): el mismo tono, oscurecido hasta 4.5:1 con texto blanco', () => {
  const contraste = (hex: string) => {
    const lum = (h: string) => {
      const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    return 1.05 / (lum(hex) + 0.05)
  }
  it('el rosa de Mindform (2.3:1) sale más oscuro, del mismo tono, y ya da 4.5:1', () => {
    const c = acentoLegible('#cda2a2')
    expect(contraste(c)).toBeGreaterThanOrEqual(4.5)
    const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))
    expect(r).toBeGreaterThan(g) // sigue siendo rosa: el rojo manda
    expect(g).toBe(b)
  })
  it('un color que ya se lee se queda igual', () => {
    expect(acentoLegible('#111827')).toBe('#111827')
  })
  it('#rgb corto también, y lo que no es hex se queda como viene', () => {
    expect(contraste(acentoLegible('#fc0'))).toBeGreaterThanOrEqual(4.5)
    expect(acentoLegible('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)')
    expect(acentoLegible(null)).toBeUndefined()
  })
  // hz:dfe25992:D19: en oscuro el acento también es letra («Mi cuenta», «Reservar» de cada clase, «HOY»): con la marca negra no se veía.
  it.each(['#000000', '#1e3a8a', '#5b21b6', '#7f1d1d', '#cda2a2'])('sobre fondo oscuro, %s se lee como letra y deja leer el texto blanco de los botones', marca => {
    const c = acentoLegible(marca, true)
    expect(contraste(c)).toBeGreaterThanOrEqual(4.5)
    expect(contraste('#0f172a') / contraste(c)).toBeGreaterThanOrEqual(3.7)
  })
  it('sobre fondo oscuro conserva el tono, y sobre fondo claro la marca negra se queda negra', () => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(acentoLegible('#5b21b6', true).slice(i, i + 2), 16))
    expect(b).toBeGreaterThan(r); expect(r).toBeGreaterThan(g) // sigue siendo morado
    expect(acentoLegible('#000000')).toBe('#000000')
  })
  it('en oscuro, «Reservar» de una marca muy oscura va con la letra normal: aclarada salía gris y parecía apagada', () => {
    for (const oscura of ['#000000', '#111827', '#1e3a8a', '#3b2a4a']) expect(letraDeMarca(oscura)).toBe('var(--avq-fg)')
    for (const seLee of ['#ea580c', '#cda2a2']) expect(letraDeMarca(seLee)).toBe(seLee) // tal cual: a la letra no le toca el tope de los botones
    for (const casi of ['#2563eb', '#6366f1', '#dc2626']) {
      expect(ratio(letraDeMarca(casi), '#0f172a'), casi).toBeGreaterThanOrEqual(4.5)
      expect(ratio(letraDeMarca(casi), '#0f172a'), casi).toBeLessThan(5) // lo justo: sigue siendo su color
    }
    expect(letraDeMarca('rgb(1, 2, 3)')).toBe('rgb(1, 2, 3)')
  })
})
