// @vitest-environment node
/**
 * ENG-1382 (Andre, 18 Oct: Option A) — "create a highlight reel from this video: <X link>" where the X
 * video is the full 21-minute Tesla Roadster event (1277 s). It was refused ": too long or too short"
 * (no creator named, no length). Now the long X video is cut to its best moment like a long YouTube
 * video: it waits for a long slot of its own, then is watched as a long video for the ask and the
 * post's words. One too long even for that is refused naming its length; nothing is searched instead.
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

import { huntStyledClips, pastedXCandidate } from '../styled-video-planner'

const X = 'https://x.com/cb_doge/status/2110915288296575280'
const CAPTION = 'Here’s the full Tesla Roadster unveiling event. 0:15 – Crazy Tesla + SpaceX collab preview'
const ASK = "A highlight reel from the operator's linked X video"
const REEL = '7b1f0c2e-1382-4d1e-9c55-0d9a8c1e2f30'

function page(overrides: Record<string, unknown> = {}) {
  return { role: 'reel', story: ASK, sources: [], headline: '', body: '', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false }, ...overrides }
}

function db(p: Record<string, unknown>) {
  const row = {
    id: REEL, client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1', chat_charge: null, cost_refs: [], chat_request: { taskId: 'task-1' },
    styled: { version: 1, format: 'reel', stories: [], pastedUrls: [X], findVideo: ASK, subtitles: true, styleName: null, hold: { videoPages: 1, cents: 55 }, plan: { status: 'hunting', pages: [p], dropped: [] }, made: [] },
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

const post = (seconds: number) => vi.fn(async () => ({ ok: true as const, video: { durationSeconds: seconds, authorHandle: '@cb_doge', text: CAPTION } as never }))
const savedPage = (updates: Array<Record<string, unknown>>) => (updates.map((u) => u.styled as { plan?: { pages: Array<Record<string, unknown>> } } | undefined).filter(Boolean).at(-1))?.plan?.pages[0]

beforeEach(() => { m.failed = []; process.env.YOUTUBE_LONG_VIDEOS_ENABLED = 'true' })
afterEach(() => { delete process.env.YOUTUBE_LONG_VIDEOS_ENABLED })

describe('pastedXCandidate (PURE)', () => {
  const video = (durationSeconds: number | null) => ({ durationSeconds, authorHandle: '@cb_doge', text: CAPTION })
  it('a clip goes on as before; a long video is marked long with the post\'s words; an unread post goes on as before', () => {
    expect(pastedXCandidate(X, video(42), true)).toEqual({ candidate: { postUrl: X, account: '@cb_doge', platform: 'x', caption: '' } })
    expect(pastedXCandidate(X, video(1277.4), true)).toEqual({ candidate: { postUrl: X, account: '@cb_doge', platform: 'x', caption: CAPTION, long: true } })
    expect(pastedXCandidate(X, null, true)).toEqual({ candidate: { postUrl: X, account: '', platform: 'x', caption: '' } })
  })
  it('too long for the moment path, or with long videos off: refused naming the creator, the length and the limit', () => {
    expect(pastedXCandidate(X, video(4500), true)).toEqual({ refusal: '@cb_doge: this video is 75 minutes long; only videos up to 60 minutes can be cut to their best moment.' })
    expect(pastedXCandidate(X, video(1277.4), false)).toEqual({ refusal: '@cb_doge: this video is 21 minutes long; only clips up to 5 minutes can be used.' })
  })
})

describe('the hunt for a long pasted X video', () => {
  it('first slot: the 21-minute event waits for a long slot of its own (never refused for time), nothing searched', async () => {
    const { client, updates } = db(page())
    const watch = vi.fn(async () => null)
    const search = vi.fn(async () => ({ videos: [], searches: [] }))
    await huntStyledClips(client, REEL, { xPost: post(1277.4) as never, watch: watch as never, search: search as never, searchYouTube: vi.fn(async () => []) as never })
    expect(watch).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(m.failed).toEqual([])
    expect(savedPage(updates)).toMatchObject({ pendingLong: { postUrl: X, platform: 'x', account: '@cb_doge', caption: CAPTION } })
    expect(savedPage(updates)?.pendingShort).toBeUndefined()
  })

  it('its own slot: watched as a long video, for the ask and the post\'s words, as the operator\'s pick', async () => {
    const { client } = db(page({ pendingLong: { postUrl: X, platform: 'x', account: '@cb_doge', caption: CAPTION } }))
    const watch = vi.fn(async () => null)
    await huntStyledClips(client, REEL, { xPost: post(1277.4) as never, watch: watch as never, search: vi.fn() as never, searchYouTube: vi.fn(async () => []) as never })
    expect(watch).toHaveBeenCalledTimes(1)
    expect(watch).toHaveBeenCalledWith(expect.anything(), { postUrl: X, platform: 'x', account: '@cb_doge', caption: CAPTION, long: true }, `${ASK} — ${CAPTION}`, true)
  })

  it('a video too long even for its moment: refused naming its length, no watch, no search', async () => {
    const { client } = db(page())
    const watch = vi.fn(async () => null)
    const search = vi.fn(async () => ({ videos: [], searches: [] }))
    await huntStyledClips(client, REEL, { xPost: post(4500) as never, watch: watch as never, search: search as never, searchYouTube: vi.fn(async () => []) as never })
    expect(watch).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalled()
    expect(m.failed.at(-1)).toBe('The video you pasted could not be used. @cb_doge: this video is 75 minutes long; only videos up to 60 minutes can be cut to their best moment.')
  })
})
