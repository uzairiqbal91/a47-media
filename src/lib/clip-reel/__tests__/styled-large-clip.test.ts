// @vitest-environment node
/**
 * ENG-1600 (staging, 22 Oct) — "Make a reel from this video: <X link>" in Torchlight 10, a brand with
 * video styles, went to the style-matched video's hunt (not the plain chat reel). The clip, 85.4 s at
 * 1920×1080 and 56.5 MB, was copied at full HD to be kept; ffmpeg was killed, and the reel failed:
 * "No usable video was found for this reel. @DXBMediaOffice: the clip is too large to store".
 * Now a clip refused as too large in a shared slot waits for a long slot of its own (once), where the
 * kept copy has the time it needs; refused again there, it is said so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ failed: [] as string[] }))
vi.mock('@/lib/editorial/never-repost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editorial/never-repost')>()),
  loadNeverRepostKeys: vi.fn(async () => new Set<string>()),
}))
vi.mock('../chat-reel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel')>()),
  chatBrandFitBrief: vi.fn(async () => ({})),
}))
vi.mock('../chat-reel-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel-store')>()),
  refundChatReel: vi.fn(async () => undefined),
  tellChatVideoFailed: vi.fn(async (_s: unknown, _r: unknown, why: string) => { m.failed.push(why) }),
}))
vi.mock('../chat-watch-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-watch-list')>()),
  watchListVideosForStory: vi.fn(async () => new Map()),
}))

import type { WatchContext } from '../chat-reel'
import { huntStyledClips, LONG_VIDEO_SLOT_BUDGET_MS } from '../styled-video-planner'

const X = 'https://x.com/DXBMediaOffice/status/2112180740779806856'
const REEL = '5f470954-8b51-837a-80f6-6510fc5e7399'

function page(overrides: Record<string, unknown> = {}) {
  return { role: 'reel', story: 'Dubai Sports Council calendar', sources: [], headline: 'h', body: '', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false }, ...overrides }
}

function db(p: Record<string, unknown>) {
  const row = {
    id: REEL, client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1', chat_charge: null, cost_refs: [], chat_request: { taskId: 'task-1' },
    styled: { version: 1, format: 'reel', stories: [], pastedUrls: [X], subtitles: true, styleName: null, hold: { videoPages: 1, cents: 55 }, plan: { status: 'hunting', pages: [p], dropped: [] }, made: [] },
  }
  const updates: Array<Record<string, unknown>> = []
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const name of ['select', 'eq', 'is', 'in', 'neq', 'order', 'limit', 'insert', 'upsert', 'delete', 'not', 'gte', 'lte', 'match']) chain[name] = self
  chain.update = (patch: Record<string, unknown>) => { updates.push(patch); return chain }
  chain.maybeSingle = async () => ({ data: row, error: null })
  chain.single = async () => ({ data: row, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { client: { from: () => chain, storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) } } as never, updates }
}

const post = vi.fn(async () => ({ ok: true as const, video: { durationSeconds: 85.4, authorHandle: '@DXBMediaOffice', text: 'calendar' } as never }))
const savedPage = (updates: Array<Record<string, unknown>>) => (updates.map((u) => u.styled as { plan?: { pages: Array<Record<string, unknown>> } } | undefined).filter(Boolean).at(-1))?.plan?.pages[0]
/** What the shared watch does with a clip whose kept copy could not be made in time: refused as too large. */
const tooLarge = vi.fn(async (ctx: WatchContext, candidate: { postUrl: string }) => {
  ctx.tooLarge.add(candidate.postUrl)
  ctx.tooLargeForNow?.add(candidate.postUrl)
  ctx.reasons.push('@DXBMediaOffice: the clip is too large to store, so it is not used.')
  return null
})
/** A clip no slot could copy (over ffmpeg's limit even at 720 px). */
const neverKept = vi.fn(async (ctx: WatchContext, candidate: { postUrl: string }) => {
  ctx.tooLarge.add(candidate.postUrl)
  ctx.reasons.push('@DXBMediaOffice: the clip is too large to store, so it is not used.')
  return null
})

beforeEach(() => { m.failed = []; tooLarge.mockClear(); neverKept.mockClear() })
afterEach(() => vi.useRealTimers())

describe('a pasted clip too large to keep in a shared slot (ENG-1600)', () => {
  it('waits for a long slot of its own: the plan is not failed, nothing is searched', async () => {
    const { client, updates } = db(page())
    const search = vi.fn(async () => ({ videos: [], searches: [] }))
    const dispatchHunt = vi.fn(async () => undefined)
    await huntStyledClips(client, REEL, { xPost: post as never, watch: tooLarge as never, search: search as never, searchYouTube: vi.fn(async () => []) as never, dispatchHunt })
    expect(tooLarge).toHaveBeenCalledTimes(1)
    expect(search).not.toHaveBeenCalled()
    expect(m.failed).toEqual([])
    expect(savedPage(updates)).toMatchObject({ pendingLong: { postUrl: X, platform: 'x', account: '@DXBMediaOffice' }, pendingShort: true, pendingLarge: true })
    expect(savedPage(updates)?.clipNote).toBeUndefined()
    expect(dispatchHunt).toHaveBeenCalledWith(REEL)
  })

  it('its own slot is a long one, and the clip is watched again as a clip (not cut as a long video)', async () => {
    const { client } = db(page({ pendingLong: { postUrl: X, platform: 'x', account: '@DXBMediaOffice', caption: '' }, pendingShort: true, pendingLarge: true }))
    let slot = 0
    const watch = vi.fn(async (ctx: WatchContext) => { slot = ctx.timeLeft(); return null })
    await huntStyledClips(client, REEL, { xPost: post as never, watch: watch as never, search: vi.fn() as never, searchYouTube: vi.fn(async () => []) as never })
    expect(watch).toHaveBeenCalledTimes(1)
    expect(watch).toHaveBeenCalledWith(expect.anything(), { postUrl: X, platform: 'x', account: '@DXBMediaOffice', caption: '' }, null, true)
    expect(slot).toBeGreaterThan(LONG_VIDEO_SLOT_BUDGET_MS - 10_000)
  })

  it('review — a clip no slot could copy is not put off (no second paid download and watch): said so at once', async () => {
    const { client, updates } = db(page())
    await huntStyledClips(client, REEL, { xPost: post as never, watch: neverKept as never, search: vi.fn(async () => ({ videos: [], searches: [] })) as never, searchYouTube: vi.fn(async () => []) as never })
    expect(neverKept).toHaveBeenCalledTimes(1)
    expect(savedPage(updates)?.pendingLong).toBeUndefined()
    expect(m.failed.at(-1)).toMatch(/too large to store/)
  })

  it('too large again in its own slot: said so, never put off a second time', async () => {
    const { client, updates } = db(page({ pendingLong: { postUrl: X, platform: 'x', account: '@DXBMediaOffice', caption: '' }, pendingShort: true, pendingLarge: true }))
    await huntStyledClips(client, REEL, { xPost: post as never, watch: tooLarge as never, search: vi.fn() as never, searchYouTube: vi.fn(async () => []) as never })
    expect(tooLarge).toHaveBeenCalledTimes(1)
    expect(savedPage(updates)?.pendingLong).toBeUndefined()
    expect(m.failed.at(-1)).toMatch(/too large to store/)
  })
})
