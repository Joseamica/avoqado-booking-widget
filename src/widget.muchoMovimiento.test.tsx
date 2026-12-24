import { act } from '@testing-library/preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHold, createReservation, getVenueInfo } from './api/booking'
import { esRespuestaDudosa } from './api/respuestaDudosa'
import { esResultadoIncierto } from './lib/revisarSiQuedo'
import './widget'

// hz:a71fa74a:D2 — la tercera clienta del minuto en el mismo WiFi tocaba «Reserva cita» y leía «HTTP 429». Con el cliente HTTP real y
// el elemento real: el texto sale en el idioma de la página, con el SERVIDOR viejo (texto plano) y con el nuevo (JSON en español).
const PLANO = () => new Response('Too many requests, please try again later.', { status: 429 })
const JSON_429 = () => Response.json({ success: false, code: 'RATE_LIMIT_EXCEEDED', message: 'Texto del SERVIDOR' }, { status: 429 })
const ES = 'Hay mucho movimiento en este momento. Espera un minuto y vuelve a intentar.'
const EN = "It's very busy right now. Wait a minute and try again."

const responde = (r: () => Response) => vi.stubGlobal('fetch', vi.fn(async () => r()))
async function montar(etiqueta: string, locale?: string) {
  const el = document.createElement(etiqueta)
  el.setAttribute('venue', 'estetica')
  if (locale) el.setAttribute('locale', locale)
  await act(async () => { document.body.appendChild(el) })
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return el
}
const falla = (p: Promise<unknown>) => p.then(() => { throw new Error('debía fallar') }, e => e)
const cita = { startsAt: '2026-12-24T16:00:00.000Z', endsAt: '2026-12-24T17:00:00.000Z' } as any

beforeEach(() => { localStorage.clear() })
afterEach(async () => { await act(async () => { document.body.innerHTML = '' }); vi.unstubAllGlobals() })

describe('un 429 se dice en el idioma de la página, nunca «HTTP 429»', () => {
  it.each([
    ['texto plano (SERVIDOR viejo)', undefined, PLANO, ES], ['texto plano (SERVIDOR viejo)', 'en', PLANO, EN],
    ['JSON (SERVIDOR nuevo)', undefined, JSON_429, ES], ['JSON (SERVIDOR nuevo)', 'en', JSON_429, EN],
  ])('%s, locale=%s', async (_caso, locale, respuesta, texto) => {
    responde(respuesta)
    const el = await montar('avoqado-booking', locale)
    expect(el.shadowRoot!.querySelector('.avq-root')!.textContent).toContain(texto)
    for (const p of [createHold('estetica', cita), createReservation('estetica', cita)]) {
      expect(await falla(p)).toMatchObject({ status: 429, message: texto, data: { message: texto } })
    }
  })

  it.each(['avoqado-portal', 'avoqado-book-button', 'avoqado-order'])('<%s locale="en"> también pone el idioma', async etiqueta => {
    responde(PLANO)
    await montar('avoqado-booking') // deja la página en español
    document.body.innerHTML = ''
    await montar(etiqueta, 'en')
    expect((await falla(getVenueInfo('estetica'))).data.message).toBe(EN)
  })

  it('otro 429 que trae su propio motivo se respeta', async () => {
    responde(() => Response.json({ code: 'GIFT_CARD_CLAIM_RATE_LIMITED', message: 'Demasiados intentos de guardar tarjetas.' }, { status: 429 }))
    expect((await falla(getVenueInfo('estetica'))).data).toEqual({
      code: 'GIFT_CARD_CLAIM_RATE_LIMITED', message: 'Demasiados intentos de guardar tarjetas.',
    })
  })

  it('un 500 o un 502 sin JSON dice el genérico, sin código inventado', async () => {
    responde(() => new Response('<html>Bad gateway</html>', { status: 502 }))
    await montar('avoqado-booking')
    const e = await falla(createReservation('estetica', cita))
    expect(e).toMatchObject({ status: 502, message: 'Algo salió mal. Por favor intenta de nuevo.' })
    expect(e.data).toEqual({ message: 'Algo salió mal. Por favor intenta de nuevo.' })
  })

  it('clases sin cambios: con un 429, cambiar de clase sigue «sin saber» y confirmar sigue siendo una respuesta (no se revisa sola)', async () => {
    for (const r of [PLANO, JSON_429]) {
      responde(r)
      const e = await falla(createReservation('estetica', { ...cita, classSessionId: 'c1' }))
      expect(esRespuestaDudosa(e)).toBe(true)
      expect(esResultadoIncierto(e)).toBe(false)
    }
  })
})
