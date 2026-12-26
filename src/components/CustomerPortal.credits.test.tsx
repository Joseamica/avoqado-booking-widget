import { h } from 'preact'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CustomerPortal } from './CustomerPortal'
import * as api from '../api/booking'
import * as state from '../state/booking'
import { createT } from '../i18n'
import { borrarSesion, guardarSesion, leerSesion } from '../lib/sesionDeCliente'
import { cuentasNuevasParaPruebas } from '../state/miCuenta'

vi.mock('../api/booking', async importOriginal => {
  const real = await importOriginal<typeof import('../api/booking')>()
  return { ...real, getCustomerPortal: vi.fn(), getCreditPacks: vi.fn(), updateCustomerProfile: vi.fn(), createPackCheckout: vi.fn() }
})

const CLIENTE = { id: 'c1', firstName: 'Ana', lastName: 'Ruiz', email: null, phone: '+525544422262' }
const TEL = { tipo: 'PHONE' as const, valor: '+525544422262', metodo: 'WHATSAPP' as const, probadoEn: 1 }
const yoga = { id: 'yoga', name: 'Yoga', type: 'CLASS', imageUrl: null }
const ILIMITADO = {
  id: 'p1', creditPack: { name: 'Mensual Ilimitado' }, purchasedAt: '2026-11-22T18:00:00Z', expiresAt: '2026-12-23T05:00:00Z',
  status: 'ACTIVE', amountPaid: 1500,
  itemBalances: [{ id: 'b1', productId: 'yoga', product: yoga, originalQuantity: 99999, remainingQuantity: 99998, unlimited: true }],
}
const PAQUETE_ILIMITADO = {
  id: 'pk1', name: 'Mensual Ilimitado', price: 1500, currency: 'MXN', validityDays: 30,
  items: [{ id: 'i1', productId: 'yoga', product: { id: 'yoga', name: 'Yoga', type: 'CLASS', price: 200 }, quantity: 99999, unlimited: true }],
}
const portal = (purchases: unknown[]) => ({
  customer: { ...CLIENTE, loyaltyPoints: 0, totalVisits: 0 }, credits: { purchases }, reservations: { upcoming: [], past: [] },
}) as any

function renderPortal(locale: 'es' | 'en' = 'es') {
  return render(<CustomerPortal venueSlug="testarudo" timezone="America/Mexico_City" t={createT(locale)} onBack={() => {}} onManageBooking={() => {}} />)
}

beforeEach(() => {
  localStorage.clear()
  borrarSesion('testarudo')
  state.bindCustomerSessionToVenue('testarudo')
  state.clearCustomerSession('testarudo')
  state.portalData.value = null
  cuentasNuevasParaPruebas()
  state.portalLoading.value = false
  guardarSesion('testarudo', { token: 'tok-A', customer: CLIENTE, contactos: [TEL], guardadaEn: Date.now() })
  state.entroAqui('testarudo', leerSesion('testarudo')!)
  vi.mocked(api.getCreditPacks).mockResolvedValue([])
})
afterEach(() => cleanup())

describe('D679 · «Mi cuenta» con un Ilimitado', () => {
  it('sólo un Ilimitado: «Ilimitado · vence el 22 de diciembre», sin barra ni 99999', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([ILIMITADO]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE_ILIMITADO] as any)
    const { container } = renderPortal()
    await screen.findByText('Hola, Ana')
    expect(screen.getByText('Mis Créditos')).toBeTruthy()
    expect(await screen.findByText('Ilimitado · vence el 22 de diciembre')).toBeTruthy()
    expect(screen.queryByText('No tienes créditos disponibles')).toBeNull()
    expect(container.textContent).not.toMatch(/9999/) // tampoco el paquete en venta («99999×»)
    expect(await screen.findByText('Personal: sólo a tu nombre')).toBeTruthy() // D687: el paquete en venta dice que es personal
  })

  it('Codex r1 #3: la cabecera y el renglón dan el vencimiento en la MISMA zona, la del negocio', async () => {
    // 03:00 UTC del 22-dic: en CDMX (la zona de la prueba) es 21-dic; en el negocio (Tokio) ya es 22-dic.
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([{ ...ILIMITADO, expiresAt: '2026-12-22T03:00:00Z' }]))
    render(<CustomerPortal venueSlug="testarudo" timezone="Asia/Tokyo" t={createT('es')} onBack={() => {}} onManageBooking={() => {}} />)
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Ilimitado · vence el 22 de diciembre')).toBeTruthy()
    expect(screen.getByText('Expira 22/12/2026')).toBeTruthy()
  })

  it('una compra normal sin saldos visibles sigue en «Sin créditos» y nunca dice «Ilimitado»', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([{ ...ILIMITADO, creditPack: { name: 'Paquete 5' }, itemBalances: [] }]))
    const { container } = renderPortal()
    await screen.findByText('Hola, Ana')
    expect(screen.getByText('No tienes créditos disponibles')).toBeTruthy()
    expect(container.textContent).not.toContain('Ilimitado')
  })

  it.each([
    ['es', 'Tu nombre está ligado a tu Ilimitado. Para corregirlo, pídeselo al estudio.'],
    ['en', 'Your name is tied to your unlimited pass. To correct it, ask the studio.'],
  ] as const)('con un Ilimitado vigente el nombre no se edita en «Mi cuenta» y lo explica (%s)', async (locale, aviso) => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([ILIMITADO]))
    renderPortal(locale)
    await screen.findByText(locale === 'es' ? 'Hola, Ana' : 'Hello, Ana')
    fireEvent.click(screen.getByRole('button', { name: locale === 'es' ? 'Editar Perfil' : 'Edit Profile' }))
    expect(screen.getByText(aviso)).toBeTruthy()
    expect(screen.getByText('Ana Ruiz')).toBeTruthy()
    expect(screen.queryByPlaceholderText(locale === 'es' ? 'Nombre' : 'First Name')).toBeNull()
  })

  it('sin Ilimitado el nombre se edita como siempre', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
    renderPortal()
    await screen.findByText('Hola, Ana')
    fireEvent.click(screen.getByRole('button', { name: 'Editar Perfil' }))
    expect(screen.getByPlaceholderText('Nombre')).toBeTruthy()
    expect(screen.queryByText(/ligado a tu Ilimitado/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Guardar' })).toBeTruthy()
  })

  it('D687: con un Ilimitado «Editar Perfil» no tiene nada que guardar: sin «Guardar», y «Cancelar» lo cierra', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([ILIMITADO]))
    renderPortal()
    await screen.findByText('Hola, Ana')
    fireEvent.click(screen.getByRole('button', { name: 'Editar Perfil' }))
    expect(screen.queryByRole('button', { name: 'Guardar' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByText(/ligado a tu Ilimitado/)).toBeNull()
    expect(api.updateCustomerProfile).not.toHaveBeenCalled()
  })
})

describe('Task 15 · «Mi cuenta»: paquetes en venta de menor a mayor, con ahorro y destacado', () => {
  const clase = { id: 'lagree', name: 'Lagree', type: 'CLASS', price: 300 }
  const mk = (id: string, n: number, price: number, extra: Record<string, unknown> = {}) => ({
    id, name: `Paquete ${n}`, price, currency: 'MXN', validityDays: 30,
    items: [{ id: `i${id}`, productId: 'lagree', product: clase, quantity: n }], ...extra,
  })

  it('1, 5, 8, 12, 25; precio por sesión, «Ahorras $500» y el destacado marcado', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([
      mk('p12', 12, 2400), mk('p1', 1, 300), mk('p25', 25, 4000),
      mk('p5', 5, 1000, { badgeText: 'Más popular', badgeIcon: 'star' }), mk('p8', 8, 1600),
    ] as any)
    const { container } = renderPortal()
    await screen.findByText('Hola, Ana')
    await screen.findByText('Más popular')
    const ids = [...container.querySelectorAll('[data-paquete]')].map(e => e.getAttribute('data-paquete'))
    expect(ids).toEqual(['p1', 'p5', 'p8', 'p12', 'p25'])
    const c5 = container.querySelector('[data-paquete="p5"]')!
    expect(c5.textContent).toContain('$200 por sesión')
    expect(c5.textContent).toContain('Ahorras $500')
    expect(c5.getAttribute('data-destacado')).toBe('true')
    expect(c5.querySelector('[data-destacado-etiqueta] svg')).toBeTruthy()
  })

  it('SERVIDOR viejo (sin etiqueta): sin destacado y sin errores', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([mk('p5', 5, 1000), mk('p1', 1, 300)] as any)
    const { container } = renderPortal()
    await screen.findByText('Hola, Ana')
    await screen.findByText('Paquete 5')
    expect(container.querySelector('[data-destacado]')).toBeNull()
  })
})

describe('hz:79185340:D6 · «Mi cuenta» con vigencia desde la primera clase', () => {
  const NUEVA = { ...ILIMITADO, expiresAt: null, daysFromFirstClass: 30 }
  const MENSUAL = {
    ...ILIMITADO, id: 'p2', creditPack: { name: 'Mensual 8' }, expiresAt: null, daysFromFirstClass: 30,
    itemBalances: [{ id: 'b2', productId: 'yoga', product: yoga, originalQuantity: 8, remainingQuantity: 8 }],
  }
  it.each([
    ['es', 'Empieza en tu primera clase · 30 días', 'Ilimitado · Empieza en tu primera clase · 30 días'],
    ['en', 'Starts on your first class · 30 days', 'Unlimited · Starts on your first class · 30 days'],
  ] as const)('una compra sin estrenar lo dice en su tarjeta y en el renglón del Ilimitado (%s)', async (locale, cabecera, renglon) => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([NUEVA]))
    renderPortal(locale)
    await screen.findByText(locale === 'es' ? 'Hola, Ana' : 'Hello, Ana')
    expect(await screen.findByText(renglon)).toBeTruthy()
    expect(screen.getByText(cabecera)).toBeTruthy()
    expect(screen.queryByText(/Expira|Expires/)).toBeNull()
  })
  it('hz:05efe1a4:D2 · una compra de citas dice «primera cita», y el paquete en venta también', async () => {
    const facial = { ...yoga, id: 'facial', name: 'Facial', type: 'APPOINTMENTS_SERVICE' }
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([{ ...NUEVA, itemBalances: [{ ...NUEVA.itemBalances[0], product: facial }] }]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE_ILIMITADO, validityStartsOnFirstClass: true, items: [{ ...PAQUETE_ILIMITADO.items[0], product: facial }] }] as any)
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Ilimitado · Empieza en tu primera cita · 30 días')).toBeTruthy()
    expect(screen.getByText('Empieza en tu primera cita · 30 días')).toBeTruthy()
    expect(await screen.findByText('30 días desde tu primera cita')).toBeTruthy()
  })
  it('un paquete normal sin estrenar también dice cuándo empieza, en lugar de «Expira»', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([MENSUAL]))
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Empieza en tu primera clase · 30 días')).toBeTruthy()
    expect(screen.getByText('8/8')).toBeTruthy()
  })
  it('ya estrenada (con fecha y días) se pinta como hoy; sin los días (SERVIDOR viejo) tampoco inventa nada', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([{ ...ILIMITADO, daysFromFirstClass: 30 }]))
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Ilimitado · vence el 22 de diciembre')).toBeTruthy()
    expect(screen.queryByText(/Empieza en tu primera clase/)).toBeNull()
    cleanup()
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([{ ...ILIMITADO, expiresAt: null }]))
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Ilimitado')).toBeTruthy()
    expect(screen.queryByText(/Empieza en tu primera clase/)).toBeNull()
  })
  it('el paquete en venta dice «30 días desde tu primera clase» con el interruptor, y «Válido por 30 días» sin él', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([ILIMITADO]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([{ ...PAQUETE_ILIMITADO, validityStartsOnFirstClass: true }] as any)
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('30 días desde tu primera clase')).toBeTruthy()
    expect(screen.queryByText('Válido por 30 días')).toBeNull()
    cleanup()
    vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE_ILIMITADO] as any)
    renderPortal()
    await screen.findByText('Hola, Ana')
    expect(await screen.findByText('Válido por 30 días')).toBeTruthy()
  })
})

describe('hz:cf6cbc51:D5 · «Mi cuenta» con un paquete que sirve para varias clases', () => {
  const [hatha, vinyasa, yin] = ['Hatha', 'Vinyasa', 'Yin'].map(name => ({ id: name, name, type: 'CLASS' }))
  const masaje = { id: 'm', name: 'Masaje', type: 'APPOINTMENTS_SERVICE' }
  const conSaldo = (extra: Record<string, unknown>) => ({
    ...ILIMITADO, creditPack: { name: 'Ocho' },
    itemBalances: [{ id: 'b1', productId: 'yoga', product: yoga, originalQuantity: 8, remainingQuantity: 5, covers: [hatha, vinyasa, yin], ...extra }],
  })

  it.each([
    ['es', {}, 'Te quedan 5 clases', 'Sirve para Hatha, Vinyasa y Yin', '5/8', '62.5%'],
    ['es', { remainingQuantity: 1 }, 'Te queda 1 clase', 'Sirve para Hatha, Vinyasa y Yin', '1/8', '12.5%'],
    ['es', { covers: [hatha, masaje] }, 'Te quedan 5 créditos', 'Sirve para Hatha y Masaje', '5/8', '62.5%'],
    ['en', {}, 'You have 5 classes left', 'Good for Hatha, Vinyasa, and Yin', '5/8', '62.5%'],
  ] as const)('%s, %o: «%s», «%s» y su barra', async (locale, extra, quedan, para, cuenta, barra) => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([conSaldo(extra)]))
    const { container } = renderPortal(locale)
    expect(await screen.findByText(quedan)).toBeTruthy()
    expect(screen.getByText(para)).toBeTruthy()
    expect(screen.getByText(cuenta)).toBeTruthy()
    expect(container.querySelector(`[style*="width: ${barra}"]`)).toBeTruthy()
    expect(screen.queryByText('Yoga')).toBeNull() // no se queda con el nombre de una sola
  })

  it('Ilimitado: para qué clases sirve y cuándo vence, sin «Te quedan» ni su número', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([conSaldo({ originalQuantity: 99999, remainingQuantity: 99998, unlimited: true })]))
    const { container } = renderPortal()
    expect(await screen.findByText('Ilimitado · vence el 22 de diciembre')).toBeTruthy()
    expect(screen.getByText('Sirve para Hatha, Vinyasa y Yin')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Te queda|9999/)
  })

  it('uno de una sola clase, como siempre: su nombre y «5/8»', async () => {
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([conSaldo({ covers: undefined })]))
    const { container } = renderPortal()
    expect(await screen.findByText('Yoga')).toBeTruthy()
    expect(screen.getByText('5/8')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Te quedan|Sirve para/)
  })

  it('a la venta: «8 clases» y para cuáles; el de una sola clase, «8×Lagree» como siempre', async () => {
    const item = { id: 'i', productId: 'lagree', product: { id: 'lagree', name: 'Lagree', type: 'CLASS', price: 300 }, quantity: 8 }
    vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
    vi.mocked(api.getCreditPacks).mockResolvedValue([
      { id: 'uno', name: 'Uno', price: 1600, currency: 'MXN', validityDays: 30, items: [item] },
      { id: 'varias', name: 'Varias', price: 1700, currency: 'MXN', validityDays: 30, items: [{ ...item, covers: [hatha, vinyasa, yin] }] },
    ] as any)
    const { container } = renderPortal()
    await screen.findByText('Varias')
    expect(container.querySelector('[data-paquete="varias"]')!.textContent).toMatch(/8 clases.*Sirve para Hatha, Vinyasa y Yin/)
    expect(container.querySelector('[data-paquete="uno"]')!.textContent).toContain('8×Lagree')
  })
})

// hz:0f02ba7c:D11: «Mi cuenta» dentro de la ventana de `<avoqado-book-button>`: al volver de pagar esa ventana está cerrada.
it.each([
  [true, 'https://book.avoqado.io/testarudo?avq_credits=success&avq_de=testarudo'], [false, `${window.location.href}?avq_credits=success&avq_de=testarudo`],
])('comprar desde «Mi cuenta» (en la ventana del botón: %s) dice a dónde volver', async (enVentana, successUrl) => {
  vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
  vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE_ILIMITADO] as any)
  vi.mocked(api.createPackCheckout).mockReset().mockRejectedValue(new Error('sin red')) // que suelte el candado de compra
  render(<CustomerPortal venueSlug="testarudo" timezone="America/Mexico_City" t={createT('es')} onBack={() => {}} onManageBooking={() => {}} enVentana={enVentana} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comprar' }))
  expect(vi.mocked(api.createPackCheckout).mock.calls[0][2]).toMatchObject({ successUrl, cancelUrl: window.location.href })
})

// hz:8c06746c:D2 (codex r1 #3, #4 y #6)
it('compra en «Mi cuenta» con la liga del recordatorio: al volver no se reabre la lista ni queda la compra de otra; al salir, el aviso se va', async () => {
  sessionStorage.clear(); sessionStorage.setItem('avq:compraDe', '{"venue":"testarudo","cliente":"otra"}')
  window.history.replaceState({}, '', '/cuenta?packs=1&campaign=fall&avq_credits=success#packs')
  vi.mocked(api.getCustomerPortal).mockResolvedValue(portal([]))
  vi.mocked(api.getCreditPacks).mockResolvedValue([PAQUETE_ILIMITADO] as any)
  vi.mocked(api.createPackCheckout).mockReset().mockResolvedValue({ checkoutUrl: '#pagar' } as any)
  render(<CustomerPortal venueSlug="testarudo" timezone="America/Mexico_City" t={createT('es')} onBack={() => {}} onManageBooking={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Comprar' }))
  const { successUrl, cancelUrl } = vi.mocked(api.createPackCheckout).mock.calls[0][2] as any
  expect(new URL(successUrl).search + new URL(successUrl).hash).toBe('?campaign=fall&avq_credits=success&avq_de=testarudo')
  expect(new URL(cancelUrl).search + new URL(cancelUrl).hash).toBe('?packs=1&campaign=fall#packs') // si no paga, a donde estaba, sin una marca vieja (codex r2 #1)
  await waitFor(() => expect(sessionStorage.getItem('avq:compraDe')).toBeNull())
  state.paquetePagadoEn.value = { venue: 'testarudo', cliente: null }
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
  expect(state.paquetePagadoEn.value).toBeNull()
  window.history.replaceState({}, '', '/')
})
