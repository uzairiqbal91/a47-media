/**
 * @vitest-environment node
 *
 * ENG-2390: plan_ad with stills on the MCP route. The first call quotes the stills and keeps no plan;
 * the yes makes them through start_image and keeps the plan with them, waiting for approval.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/mcp/route'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { REEL_MODE_STAFF_ONLY } from '@/lib/mcp/reel-mode'
import { STILL_HOLD_CENTS, STILLS_NEED_BRAND, STILLS_REEL_ONLY } from '@/lib/mcp/plan-stills'
import { startImage } from '@/lib/mcp/start-media'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/mcp/plan-ad-music', () => ({ loadPlanAdBrandMusic: vi.fn(async () => undefined) }))
vi.mock('@/lib/mcp/start-media', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/start-media')>()),
  startImage: vi.fn(),
}))
// ENG-2435 — a still prompt over the image route's limit is rewritten by the small-job model before start_image, and a
// retry key already used is looked up first. Here a stand-in for each (no network, nothing in use), as in
// src/lib/mcp/__tests__/plan-stills-eng-2390.test.ts; without them every still here is "could not be shortened".
vi.mock('@/lib/ai/condense-prompt', async (original) => ({
  ...(await original<typeof import('@/lib/ai/condense-prompt')>()),
  shortenPrompt: vi.fn(async (text: string, max: number) => text.slice(0, max)),
}))
vi.mock('@/lib/ai/media-request-claim', async (original) => ({
  ...(await original<typeof import('@/lib/ai/media-request-claim')>()),
  lookupMediaIdempotency: vi.fn(async () => null),
}))
// The brand's own reads: no lessons, no voice rules, captions on.
// Keep the real module (the route also calls withNoteBeforeLessons, ENG-2099); only skip the lessons read.
vi.mock('@/lib/mcp/plan-ad-lessons', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/plan-ad-lessons')>()),
  planWithAdLessons: vi.fn(async (_s: unknown, _p: unknown, plan: unknown) => plan),
}))
vi.mock('@/lib/mcp/make-ad', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/make-ad')>()),
  loadAdVoiceLook: vi.fn(async () => null),
}))
vi.mock('@/lib/ads/reel-brand-rules', async (original) => ({
  ...(await original<typeof import('@/lib/ads/reel-brand-rules')>()),
  loadReelNoOnScreenText: vi.fn(async () => false),
}))
vi.mock('@/lib/workspace/guest-own-account', async (original) => ({
  ...(await original<typeof import('@/lib/workspace/guest-own-account')>()),
  checkGuestWorkspace: vi.fn(async () => 'clear'),
}))
// The brand's product photo, as plan_ad finds it for a brand that made a make_ad ad.
vi.mock('@/lib/mcp/brand-product-photo', async (original) => {
  const real = await original<typeof import('@/lib/mcp/brand-product-photo')>()
  return {
    ...real,
    planWithBrandProductPhoto: vi.fn(async ({ brief, plan }: Parameters<typeof real.planWithBrandProductPhoto>[0]) => {
      const withPhoto = { ...brief, productImage: true, productPhotoId: '66666666-6666-4666-8666-666666666666' }
      return { brief: withPhoto, result: plan(withPhoto), note: real.PRODUCT_PHOTO_ATTACHED }
    }),
  }
})

const RAW_KEY = 'personal-key-personal-key-personal'
const PLAN_ID = '77777777-7777-4777-8777-777777777777'
const inserts: unknown[] = []
const WORKSPACE = '88888888-8888-4888-8888-888888888888'
/** A plan already kept for the stills quote (the lookup's answer), or none. */
let keptRows: unknown[] = []

function installClient(options: { staff?: boolean } = {}) {
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: (name: string) => {
      if (name === 'publishers' && options.staff) return makeChain({ data: { is_staff: true }, error: null })
      if (name === 'api_keys') return makeChain({ data: { publisher_id: PUBLISHER_ID, scopes: ['media:read', 'media:write'], revoked_at: null }, error: null })
      if (name === 'external_workspace_allowlist_block') return makeChain({ data: null, error: null })
      if (name === 'ad_plans') {
        const chain = makeChain({ data: keptRows, error: null })
        chain.insert = vi.fn((row: unknown) => {
          inserts.push(row)
          return chain
        })
        chain.single = vi.fn(async () => ({ data: { id: PLAN_ID }, error: null }))
        return chain
      }
      throw new Error(`unexpected table ${name}`)
    },
    rpc: async (name: string) => {
      if (name === 'is_staff') return { data: false, error: null }
      if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
      return { data: null, error: null }
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { id: PUBLISHER_ID, email: 'person@gmail.com', email_confirmed_at: '2026-01-01T00:00:00Z' } }, error: null }) } },
  }) as never)
}

function call(name: string, args: Record<string, unknown>) {
  return POST(new Request('http://localhost:3000/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${RAW_KEY}`, host: 'localhost:3000' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }))
}

async function toolResult(res: Response) {
  const raw = await res.text()
  const line = raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).at(-1) ?? raw
  const payload = JSON.parse(line) as { result?: { isError?: boolean; content?: { text?: string }[] } }
  return { isError: payload.result?.isError === true, text: payload.result?.content?.[0]?.text ?? '' }
}

const REEL = { mode: 'reel', template: 'texture', product: 'Glow Serum', goal: 'awareness', enhance: false, stills: true, workspaceId: WORKSPACE }

describe('MCP plan_ad stills (ENG-2390)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    inserts.length = 0
    keptRows = []
    let n = 0
    vi.mocked(startImage).mockImplementation(async () => {
      n += 1
      const id = `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`
      return { text: 'Started.', item: { id, type: 'image', status: 'completed', title: 't' } } as never
    })
  })

  it('quotes the stills first: nothing is made, no plan is kept, no planId', async () => {
    installClient({ staff: true })
    const result = await toolResult(await call('plan_ad', REEL))
    expect(result.isError).toBe(false)
    const body = JSON.parse(result.text)
    expect(body.planId).toBeUndefined()
    // No startVideo until there is a planId, so nothing can be started before the stills are approved.
    expect(body).not.toHaveProperty('startVideo')
    expect(body.stills).toMatchObject({ status: 'quote', count: body.beats.length - 1, usageCents: (body.beats.length - 1) * STILL_HOLD_CENTS })
    expect(body.stills.stillsQuoteRef).toMatch(/^[0-9a-f]{16}$/)
    expect(startImage).not.toHaveBeenCalled()
    expect(inserts).toEqual([])
  })

  it('the yes makes one still per shot and keeps the plan with them, waiting for approval', async () => {
    installClient({ staff: true })
    const quote = JSON.parse((await toolResult(await call('plan_ad', REEL))).text).stills
    const result = await toolResult(await call('plan_ad', { ...REEL, stillsQuoteRef: quote.stillsQuoteRef, confirmedStillsCents: quote.usageCents }))
    expect(result.isError).toBe(false)
    const body = JSON.parse(result.text)
    expect(body.planId).toBe(PLAN_ID)
    expect(body.startVideo).toMatchObject({ model: 'seedance-2-5' })
    expect(startImage).toHaveBeenCalledTimes(quote.count)
    // Every still prompt reaches start_image within the image route's limit (ENG-2435).
    for (const [, input] of vi.mocked(startImage).mock.calls) expect((input as { prompt: string }).prompt.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH)
    expect(body.stills).toMatchObject({ status: 'waiting', round: 1 })
    expect(body.stills.items).toHaveLength(quote.count)
    expect(body.stills.note).toContain('review_stills')
    const kept = (inserts[0] as { plan: { stills: { status: string; items: unknown[] }; brief: Record<string, unknown> } }).plan
    expect(kept.stills).toMatchObject({ status: 'waiting', round: 1, photoId: '66666666-6666-4666-8666-666666666666' })
    expect(kept.stills.items).toHaveLength(quote.count)
    // The stills fields are the call's, not the brief's.
    expect(kept.brief).not.toHaveProperty('stills')
    expect(kept.brief).not.toHaveProperty('confirmedStillsCents')
  })

  it('a repeated yes returns the plan already kept, and makes and keeps nothing again', async () => {
    installClient({ staff: true })
    const quote = JSON.parse((await toolResult(await call('plan_ad', REEL))).text).stills
    keptRows = [{
      id: PLAN_ID,
      plan: { stills: { status: 'approved', round: 2, photoId: '66666666-6666-4666-8666-666666666666', quoteRef: quote.stillsQuoteRef, items: [{ shot: 1, startSec: 0, endSec: 2, prompt: 'p', imageId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', status: 'made' }] } },
    }]
    const body = JSON.parse((await toolResult(await call('plan_ad', { ...REEL, stillsQuoteRef: quote.stillsQuoteRef, confirmedStillsCents: quote.usageCents }))).text)
    expect(body.planId).toBe(PLAN_ID)
    expect(body.stills).toMatchObject({ status: 'approved', round: 2 })
    expect(body.stills.note).toContain('No new charge.')
    expect(startImage).not.toHaveBeenCalled()
    expect(inserts).toEqual([])
  })

  it('after a stop, the same arguments start over with new stills', async () => {
    installClient({ staff: true })
    const first = JSON.parse((await toolResult(await call('plan_ad', REEL))).text).stills
    keptRows = [{
      id: PLAN_ID,
      plan: { stills: { status: 'stopped', round: 1, photoId: '66666666-6666-4666-8666-666666666666', quoteRef: first.stillsQuoteRef, baseRef: first.stillsQuoteRef, items: [{ shot: 1, startSec: 0, endSec: 2, prompt: 'p', imageId: null, status: 'not_made' }] } },
    }]
    const again = JSON.parse((await toolResult(await call('plan_ad', REEL))).text).stills
    expect(again.stillsQuoteRef).not.toBe(first.stillsQuoteRef)
    const body = JSON.parse((await toolResult(await call('plan_ad', { ...REEL, stillsQuoteRef: again.stillsQuoteRef, confirmedStillsCents: again.usageCents }))).text)
    expect(startImage).toHaveBeenCalledTimes(again.count)
    expect((vi.mocked(startImage).mock.calls[0][1] as { idempotencyKey: string }).idempotencyKey).toBe(`reel-still-${again.stillsQuoteRef}-1`)
    expect(inserts).toHaveLength(1)
    expect(body.stills).toMatchObject({ status: 'waiting', round: 1 })
  })

  it('stills need a brand', async () => {
    installClient({ staff: true })
    const { workspaceId: _ws, ...noBrand } = REEL
    const result = await toolResult(await call('plan_ad', noBrand))
    expect(result).toEqual({ isError: true, text: STILLS_NEED_BRAND })
  })

  it('a yes for another quote makes nothing and quotes again', async () => {
    installClient({ staff: true })
    const result = await toolResult(await call('plan_ad', { ...REEL, stillsQuoteRef: '0123456789abcdef', confirmedStillsCents: 27 }))
    const body = JSON.parse(result.text)
    expect(body.stills.status).toBe('quote')
    expect(body.stills.note).toContain('That yes was for another stills quote, so nothing was charged.')
    expect(startImage).not.toHaveBeenCalled()
  })

  it('stills are for a staff Reel only', async () => {
    installClient()
    expect(await toolResult(await call('plan_ad', REEL))).toEqual({ isError: true, text: REEL_MODE_STAFF_ONLY })
    installClient({ staff: true })
    const { mode: _mode, ...ad } = REEL
    expect(await toolResult(await call('plan_ad', { ...ad, template: 'reveal', goal: 'sales' }))).toEqual({ isError: true, text: STILLS_REEL_ONLY })
    expect(startImage).not.toHaveBeenCalled()
  })

  it('review_stills is staff only', async () => {
    installClient()
    const refused = await toolResult(await call('review_stills', { planId: PLAN_ID, action: 'show' }))
    expect(refused).toEqual({ isError: true, text: `review_stills ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}` })
  })
})
