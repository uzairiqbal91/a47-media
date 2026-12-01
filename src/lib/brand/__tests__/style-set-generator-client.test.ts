/**
 * ENG-1544 — the `api` provider against ENG-1543's routes, as `style-generation-contract.ts` and
 * the routes answer them: start, approve and retry return a receipt, the collection returns
 * `{ active }`, and examples go in as asset ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApiProvider } from '../style-set-generator-client'
import { RoundAlreadyRunningError } from '../style-set-generator'

vi.mock('@/lib/ai/image-compress', () => ({
  isHeicFile: vi.fn(async () => false),
  compressToJpeg: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })),
}))

const WS = 'ws-1'
const BASE = `/api/w/${WS}/brand-kit/style-generations`
const ROUND_ID = '11111111-1111-1111-1111-111111111111'

type Call = { url: string; init?: RequestInit }
let calls: Call[]
let replies: Array<(call: Call) => Response>

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const round = (stage: string) => ({ id: ROUND_ID, status: 'running', stage, variations: [] })

beforeEach(() => {
  calls = []
  replies = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const call = { url, init }
    calls.push(call)
    const reply = replies.shift()
    if (!reply) throw new Error(`unexpected fetch ${url}`)
    return reply(call)
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('style set api provider (ENG-1543 contract)', () => {
  it('uploads dropped images as references, starts from their asset ids, and returns the whole round', async () => {
    replies.push(
      () => json({ success: true, kind: 'reference', asset_id: 'asset-a' }),
      () => json({ success: true, kind: 'reference', asset_id: 'asset-b' }),
      () => json({ id: ROUND_ID, status: 'running', stage: 'reading', quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2 } }, 201),
      () => json(round('reading')),
    )
    const files = [new File(['a'], 'a.png', { type: 'image/png' }), new File(['b'], 'b.jpg', { type: 'image/jpeg' })]
    const result = await createApiProvider(WS).startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { files } })

    expect(calls.map((c) => c.url)).toEqual([`/api/w/${WS}/brand-kit/assets`, `/api/w/${WS}/brand-kit/assets`, BASE, `${BASE}/${ROUND_ID}`])
    expect(calls[0].init?.body).toBeInstanceOf(FormData)
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ kind: 'image_carousel', mode: 'make_it_mine', source: { assetIds: ['asset-a', 'asset-b'] } })
    expect(result).toEqual(round('reading'))
  })

  it('sends the go-ahead to paint straight after reading only when asked (ENG-1766)', async () => {
    replies.push(() => json({ id: ROUND_ID }, 201), () => json(round('reading')), () => json({ id: ROUND_ID }, 201), () => json(round('reading')))
    const provider = createApiProvider(WS)
    const source = { instagramPostUrl: 'https://www.instagram.com/p/DbC7ch4DAmp/' }
    await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source, paintAfterReading: true })
    await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source })
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ paintAfterReading: true })
    expect(JSON.parse(String(calls[2].init?.body))).not.toHaveProperty('paintAfterReading')
  })

  it('refuses a PDF before uploading anything', async () => {
    const files = [new File(['%PDF'], 'deck.pdf', { type: 'application/pdf' })]
    await expect(createApiProvider(WS).startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { files } }))
      .rejects.toThrow(/PDFs can't be read yet/)
    expect(calls).toHaveLength(0)
  })

  it('passes the route\'s error through when a round is refused', async () => {
    replies.push(() => json({ error: 'Three rounds a week. The next one opens on Monday.' }, 429))
    await expect(createApiProvider(WS).startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { instagramPostUrl: 'https://instagram.com/p/x' } }))
      .rejects.toThrow('Three rounds a week. The next one opens on Monday.')
  })

  it('after approving, waits for the job to wake before handing the round back', async () => {
    vi.useFakeTimers()
    replies.push(
      () => json({ stage: 'painting' }),
      () => json(round('awaiting_approval')),
      () => json(round('awaiting_approval')),
      () => json(round('painting')),
    )
    const pending = createApiProvider(WS).approveReading(ROUND_ID, { keep: ['keep:1'], leaveOut: [] })
    await vi.runAllTimersAsync()
    const result = await pending

    expect(calls[0].url).toBe(`${BASE}/${ROUND_ID}/approve`)
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ keep: ['keep:1'], leaveOut: [] })
    expect(result.stage).toBe('painting')
    expect(calls).toHaveLength(4)
  })

  it('reads the round back after a retry', async () => {
    replies.push(() => json({ version: 2 }), () => json(round('painting')))
    const result = await createApiProvider(WS).retryVariation(ROUND_ID, 'E')
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/${ROUND_ID}/variations/E/retry`, `${BASE}/${ROUND_ID}`])
    expect(result.stage).toBe('painting')
  })

  it('names the running round when a start is refused because one is already running', async () => {
    replies.push(() => json({ error: 'A style round is already running for this brand.', roundId: ROUND_ID }, 409))
    const refused = await createApiProvider(WS)
      .startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: '22222222-2222-2222-2222-222222222222' } })
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(RoundAlreadyRunningError)
    expect((refused as RoundAlreadyRunningError).roundId).toBe(ROUND_ID)
  })

  it('stops a round on the reading step through the cancel route', async () => {
    replies.push(() => json({ ok: true }), () => json({ error: 'Painting has started.' }, 409))
    const provider = createApiProvider(WS)
    await provider.cancelRound(ROUND_ID)
    expect(calls[0].url).toBe(`${BASE}/${ROUND_ID}/cancel`)
    expect(calls[0].init?.method).toBe('POST')
    await expect(provider.cancelRound(ROUND_ID)).rejects.toThrow('Painting has started.')
  })

  it('reads the running round for the Styles tile from `active`', async () => {
    const active = { id: ROUND_ID, stage: 'painting', readyCount: 2, total: 5, eta: { secondsLeft: 60 } }
    replies.push(() => json({ active }), () => json({ active: null }))
    const provider = createApiProvider(WS)
    expect(await provider.activeRound()).toEqual(active)
    expect(await provider.activeRound()).toBeNull()
    expect(calls[0].url).toBe(BASE)
  })
})

describe('startInfo (ENG-1782)', () => {
  it('reads the price before Start and passes a refusal through', async () => {
    const info = { quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 2, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: null }
    replies.push(() => json(info), () => json({ error: "Only the brand's owner or the A47 team can make style sets." }, 403))
    const provider = createApiProvider(WS)
    expect(await provider.startInfo()).toEqual(info)
    expect(calls[0].url).toBe(`${BASE}/start-info`)
    await expect(provider.startInfo()).rejects.toThrow("Only the brand's owner or the A47 team")
  })
})

describe('refineVariation (ENG-1562)', () => {
  it('reads the round again when the first read after a started version fails, so the page can poll it', async () => {
    vi.useFakeTimers()
    replies.push(
      () => json({ letter: 'C', version: 2, status: 'queued' }, 202),
      () => json({ error: 'busy' }, 500),
      () => json(round('painting')),
    )
    const provider = createApiProvider(WS)
    const pending = provider.refineVariation(ROUND_ID, 'C', { fromVersion: 1, notes: [{ slide: 1, zone: 'photo', text: 'Rain.' }] })
    await vi.advanceTimersByTimeAsync(1500)
    await expect(pending).resolves.toMatchObject({ id: ROUND_ID, stage: 'painting' })
    expect(calls.map((call) => call.url)).toEqual([`${BASE}/${ROUND_ID}/variations/C/refine`, `${BASE}/${ROUND_ID}`, `${BASE}/${ROUND_ID}`])
  })

  it('says the version started when the page still cannot read it back', async () => {
    vi.useFakeTimers()
    replies.push(() => json({ letter: 'C', version: 2, status: 'queued' }, 202), () => json({ error: 'busy' }, 500), () => json({ error: 'busy' }, 500))
    const provider = createApiProvider(WS)
    const pending = provider.refineVariation(ROUND_ID, 'C', { fromVersion: 1, notes: [{ slide: 1, zone: 'photo', text: 'Rain.' }] })
    const settled = expect(pending).rejects.toThrow('The new version started, but this page could not refresh. Reload to see it.')
    await vi.advanceTimersByTimeAsync(1500)
    await settled
  })
})
