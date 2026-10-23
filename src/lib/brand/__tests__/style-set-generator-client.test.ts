/**
 * ENG-1544 — the `api` provider against ENG-1543's routes, as `style-generation-contract.ts` and
 * the routes answer them: start, approve and retry return a receipt, the collection returns
 * `{ active }`, and examples go in as asset ids.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApiProvider } from '../style-set-generator-client'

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

  it('reads the running round for the Styles tile from `active`', async () => {
    const active = { id: ROUND_ID, stage: 'painting', readyCount: 2, total: 5, eta: { secondsLeft: 60 } }
    replies.push(() => json({ active }), () => json({ active: null }))
    const provider = createApiProvider(WS)
    expect(await provider.activeRound()).toEqual(active)
    expect(await provider.activeRound()).toBeNull()
    expect(calls[0].url).toBe(BASE)
  })
})
