// La página hospedada de la tienda (pedidos.avoqado.io/<negocio>) es el script en línea de public/index.html, no Preact:
// esta prueba corre ESE script tal cual en el jsdom de vitest (como paginaTarjeta.test.ts) y revisa `public/_headers`.
import { beforeEach, describe, expect, it } from 'vitest'
import pagina from '../../public/index.html?raw'
import headers from '../../public/_headers?raw'

const script = () => /<script>([\s\S]*?)<\/script>/.exec(pagina)![1]

beforeEach(() => {
  sessionStorage.clear()
  document.title = ''
  document.body.className = ''
  document.body.innerHTML =
    '<header class="topnav" id="topnav" hidden></header><button id="textus-fab"></button><main id="mount"></main><div id="footer"></div>'
  window.history.replaceState({}, '', '/flautas-coyoacan?app=order')
})

describe('página de pedidos (carril de la tienda en index.html)', () => {
  it('W1: el título lleva el nombre real cuando la tienda lo avisa, y la barra de reservas no se ve', () => {
    new Function(script())()
    const el = document.querySelector('avoqado-order')!
    expect(el.getAttribute('venue')).toBe('flautas-coyoacan')
    expect(document.title).toBe('Pedidos en línea · Flautas coyoacan')
    el.dispatchEvent(
      new CustomEvent('avoqado:tienda-cargada', { detail: { slug: 'flautas-coyoacan', name: 'Flautas Coyoacán' }, bubbles: true, composed: true }),
    )
    expect(document.title).toBe('Pedidos en línea · Flautas Coyoacán')
    // `.topnav { display: flex }` gana al atributo `hidden`: sin esto se veía «Reservas» y su menú arriba de la tienda.
    expect(document.getElementById('topnav')!.style.display).toBe('none')
  })
})

describe('fase 2: de regreso de Stripe', () => {
  const T = 'T'.repeat(32)
  it('?pago=cancelado llega al elemento como atributo de ESE pedido y se quita de la URL de inmediato (fix ronda 3); lo demás se queda', () => {
    window.history.replaceState({}, '', `/flautas-coyoacan/pedido/${T}?app=order&pago=cancelado&locale=en`)
    new Function(script())()
    const el = document.querySelector('avoqado-order')!
    expect(el.getAttribute('tracking')).toBe(T)
    expect(el.getAttribute('pago')).toBe('cancelado')
    expect(el.getAttribute('locale')).toBe('en')
    expect(window.location.pathname + window.location.search).toBe(`/flautas-coyoacan/pedido/${T}?app=order&locale=en`)
  })
  it('hz:24d26862:D3: quien abrió la tienda en inglés la ve en inglés al volver de Stripe; abrirla sin idioma la regresa a español', () => {
    const abrir = (url: string) => {
      document.getElementById('mount')!.innerHTML = ''
      window.history.replaceState({}, '', url)
      new Function(script())()
      return document.querySelector('avoqado-order')!
    }
    abrir('/flautas-coyoacan?app=order&locale=en')
    expect(abrir(`/flautas-coyoacan/pedido/${T}?app=order&pago=1`).getAttribute('locale')).toBe('en')
    expect(document.title).toContain('Online ordering')
    expect(abrir('/flautas-coyoacan?app=order').hasAttribute('locale')).toBe(false)
    expect(abrir(`/flautas-coyoacan/pedido/${T}?app=order&pago=1`).hasAttribute('locale')).toBe(false)
  })
  it('hz:24d26862:D3: mientras baja la tienda se ve «Cargando…», no una página en blanco', () => {
    new Function(script())()
    expect(document.querySelector('avoqado-order')!.textContent).toBe('Cargando…')
  })
  it('?pago fuera de la página de un pedido (la carta) no se vuelve atributo ni se toca', () => {
    window.history.replaceState({}, '', '/flautas-coyoacan?app=order&pago=cancelado')
    new Function(script())()
    expect(document.querySelector('avoqado-order')!.hasAttribute('pago')).toBe(false)
    expect(window.location.search).toBe('?app=order&pago=cancelado')
  })
  it('?pago=1 también llega y se quita', () => {
    window.history.replaceState({}, '', `/flautas-coyoacan/pedido/${T}?app=order&pago=1`)
    new Function(script())()
    expect(document.querySelector('avoqado-order')!.getAttribute('pago')).toBe('1')
    expect(window.location.pathname + window.location.search).toBe(`/flautas-coyoacan/pedido/${T}?app=order`)
  })
  it('sin ?pago no hay atributo y la URL no cambia', () => {
    window.history.replaceState({}, '', `/flautas-coyoacan/pedido/${T}?app=order`)
    new Function(script())()
    expect(document.querySelector('avoqado-order')!.hasAttribute('pago')).toBe(false)
    expect(window.location.search).toBe('?app=order')
  })
})

describe('W5b: la liga de seguimiento no lleva canal=qr', () => {
  const T = 'T'.repeat(32)
  it('al crear el pedido, la URL de seguimiento quita canal y conserva app y locale', () => {
    window.history.replaceState({}, '', '/flautas-coyoacan?app=order&canal=qr&locale=en')
    new Function(script())()
    const el = document.querySelector('avoqado-order')!
    expect(el.getAttribute('channel')).toBe('qr')
    el.dispatchEvent(new CustomEvent('avoqado:pedido-creado', { detail: { trackingToken: T }, bubbles: true }))
    expect(window.location.pathname + window.location.search).toBe(`/flautas-coyoacan/pedido/${T}?app=order&locale=en`)
  })
  it('sin ningún otro parámetro fuera de canal, la liga conserva sólo app (no queda «?» vacío)', () => {
    window.history.replaceState({}, '', '/flautas-coyoacan?app=order&canal=qr')
    new Function(script())()
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:pedido-creado', { detail: { trackingToken: T }, bubbles: true }))
    expect(window.location.pathname + window.location.search).toBe(`/flautas-coyoacan/pedido/${T}?app=order`)
  })
  it('sin canal, la liga queda igual que antes', () => {
    window.history.replaceState({}, '', '/flautas-coyoacan?app=order&locale=en')
    new Function(script())()
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:pedido-creado', { detail: { trackingToken: T }, bubbles: true }))
    expect(window.location.pathname + window.location.search).toBe(`/flautas-coyoacan/pedido/${T}?app=order&locale=en`)
  })
})

describe('hz:16b4e757:D4: al volver al menú la barra vuelve a la de la tienda', () => {
  it('recargar ya no abre el pedido anterior; conserva lo demás', () => {
    window.history.replaceState({}, '', `/studio-a/pedido/${'T'.repeat(32)}?app=order&locale=en`)
    new Function(script())()
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:menu-abierto', { bubbles: true }))
    expect(window.location.pathname + window.location.search).toBe('/studio-a?app=order&locale=en')
  })
})

describe('hz:a5bfc2b4:D1: la liga de seguimiento no lleva la reserva', () => {
  const T = 'T'.repeat(32)
  it('al abrir, `?salida=` se queda en la barra (recargar conserva el modo); al crear el pedido se quita', () => {
    window.history.replaceState({}, '', '/studio-a?app=order&salida=OK-1&locale=en')
    new Function(script())()
    expect(window.location.search).toBe('?app=order&salida=OK-1&locale=en')
    document.querySelector('avoqado-order')!.dispatchEvent(new CustomEvent('avoqado:pedido-creado', { detail: { trackingToken: T }, bubbles: true }))
    expect(window.location.pathname + window.location.search).toBe(`/studio-a/pedido/${T}?app=order&locale=en`)
  })
})

describe('página propia de la tienda: de orilla a orilla en el celular y columna de 600 px en computadora', () => {
  const css = /<style>([\s\S]*?)<\/style>/.exec(pagina)![1].replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''

  it('sólo el carril de la tienda pone body.flow-order; el de reservas no', () => {
    new Function(script())()
    expect(document.body.classList.contains('flow-order')).toBe(true)
    // Reservas: sin `?app=order` en localhost (en producción, book.avoqado.io) no hay carril de pedidos ni su clase.
    document.body.className = ''
    window.history.replaceState({}, '', '/')
    new Function(script())()
    expect(document.querySelector('avoqado-order')).toBeNull()
    expect(document.body.classList.contains('flow-order')).toBe(false)
  })
  it('sus reglas: sin márgenes laterales (sólo el área segura del celular) y una columna de 600 px; ninguna otra regla habla de este carril', () => {
    expect(rule('body.flow-order .page')).toMatch(/^\s*padding:\s*0 env\(safe-area-inset-right, 0px\) 0 env\(safe-area-inset-left, 0px\);?\s*$/)
    expect(rule('body.flow-order .shell')).toMatch(/^\s*max-width:\s*600px;?\s*$/)
    // Las dos cuelgan de `body.flow-order`: sin esa clase (reservas) ninguna regla de la página cambia.
    expect((css.match(/[^{}]*flow-order[^{}]*(?=\{)/g) ?? []).map(r => r.trim())).toEqual(['body.flow-order .page', 'body.flow-order .shell'])
  })
})

describe('página de pedidos en inglés', () => {
  it('M6: con ?locale=en el título dice «Online ordering · …», antes y después de conocer el nombre', () => {
    window.history.replaceState({}, '', '/flautas-coyoacan?app=order&locale=en')
    new Function(script())()
    const el = document.querySelector('avoqado-order')!
    expect(el.getAttribute('locale')).toBe('en')
    expect(document.title).toBe('Online ordering · Flautas coyoacan')
    el.dispatchEvent(new CustomEvent('avoqado:tienda-cargada', { detail: { slug: 'flautas-coyoacan', name: 'Flautas Coyoacán' }, bubbles: true }))
    expect(document.title).toBe('Online ordering · Flautas Coyoacán')
  })
})

describe('public/_headers', () => {
  it('W11: la tienda se deja enmarcar desde los cuatro orígenes del panel; book.avoqado.io no lleva la cabecera', () => {
    const rule = /^https:\/\/pedidos\.avoqado\.io\/\*\n\s+Content-Security-Policy: frame-ancestors (.+)$/m.exec(headers)
    expect(rule).not.toBeNull()
    expect(rule![1].trim().split(/\s+/).sort()).toEqual(
      [
        "'self'",
        'https://dashboard.avoqado.io',
        'https://dashboardv2.avoqado.io',
        'https://demo.dashboard.avoqado.io',
        'https://staging.dashboard.avoqado.io',
      ].sort(),
    )
    expect(headers).not.toMatch(/book\.avoqado\.io/)
  })
})
