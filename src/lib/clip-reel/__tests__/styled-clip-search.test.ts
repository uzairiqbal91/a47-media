// @vitest-environment node
/**
 * ENG-1339 — a researched page's clip is searched for by the story research found, not by the ask it
 * was researched from (staging, 16 Oct, reel 60d95757: "Latest Formula 1 race result this month" was
 * searched as is, found a slideshow and an ad, and the reel failed).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  watchListStories: [] as string[][],
  chatMessages: [] as Array<string | undefined>,
}))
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
  tellChatVideoFailed: vi.fn(async (_s: unknown, _r: unknown, _why: string, message?: string) => { m.chatMessages.push(message) }),
}))
vi.mock('../chat-watch-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-watch-list')>()),
  watchListVideosForStory: vi.fn(async (_s: unknown, p: { stories: string[] }) => { m.watchListStories.push(p.stories); return new Map() }),
}))

import { clipSearchOf, huntStyledClips, planPages } from '../styled-video-planner'

const VAGUE = 'Latest Formula 1 race result this month'
const HEADLINE = 'Verstappen wins Singapore Grand Prix'

function reelPage(overrides: Record<string, unknown> = {}) {
  return {
    role: 'reel', story: VAGUE, newsId: '53ff77d5-24b4-476d-b889-d8e5127811f5', searchFor: HEADLINE,
    sources: [{ url: 'https://www.formula1.com/en/latest/article/race-report', title: 'Singapore Grand Prix race report', source_name: 'formula1.com' }],
    headline: HEADLINE, body: 'Max Verstappen led all 62 laps to win the Singapore Grand Prix.', stat: '11 OCT 2026',
    clipMoment: 'Verstappen crossing the finish line', kind: 'video', moreClips: [], alternates: [],
    flags: { sensitive: false, fanUpload: false }, ...overrides,
  }
}

/** Every query resolves; the one row read (the claim) is the reel. */
function service(row: Record<string, unknown>) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const name of ['select', 'eq', 'is', 'in', 'neq', 'order', 'limit', 'update', 'insert', 'upsert', 'delete', 'not', 'gte', 'lte', 'match']) chain[name] = self
  chain.maybeSingle = async () => ({ data: row, error: null })
  chain.single = async () => ({ data: row, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { from: () => chain, storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) } } as never
}

function styledRow(page: Record<string, unknown>) {
  return {
    id: '60d95757-4d8c-8bb9-af22-93feed3edad9', client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1',
    chat_charge: null, cost_refs: [], chat_request: { story: VAGUE, taskId: 'task-1' },
    styled: {
      version: 1, format: 'reel', stories: [VAGUE], pastedUrls: [], subtitles: true, styleName: null,
      hold: { videoPages: 1, cents: 55 }, plan: { status: 'hunting', pages: [page], dropped: [] }, made: [],
    },
  }
}

beforeEach(() => {
  m.watchListStories = []
  m.chatMessages = []
})

describe('clipSearchOf (PURE)', () => {
  it('a vague ask is searched for by the story research found AND the ask, the research first', () => {
    expect(clipSearchOf({ story: VAGUE, searchFor: HEADLINE })).toEqual({ queries: [HEADLINE, VAGUE], judge: `${HEADLINE} — ${VAGUE}` })
    // Review of ENG-1339: an editorial headline never replaces a specific ask that shares no words with it.
    expect(clipSearchOf({ story: 'Apple iPhone 18 launch event', searchFor: 'A thinner phone, a higher price' }).queries).toEqual(['A thinner phone, a higher price', 'Apple iPhone 18 launch event'])
  })

  it('a specific ask is searched as before: staging pages of 15–16 Oct', () => {
    for (const [ask, headline] of [
      ['Fable 5.5', 'Claude Fable 5.5 Launch Remains Unverified'],
      ['Garry Tan\'s advice for founders', 'Garry Tan urges rigorous AI product reviews'],
      ['Opus 5.5 overview', 'Claude Opus 5.5 targets complex coding'],
      ['Verstappen Singapore win', 'Verstappen wins Singapore Grand Prix'],
    ]) expect(clipSearchOf({ story: ask, searchFor: headline })).toEqual({ queries: [ask], judge: ask })
  })

  it('a page with no research, or a plan written before searchFor, keeps its story (never the editable headline)', () => {
    expect(clipSearchOf({ story: 'Garry Tan talk at YC' })).toEqual({ queries: ['Garry Tan talk at YC'], judge: 'Garry Tan talk at YC' })
    expect(clipSearchOf({ story: VAGUE, searchFor: undefined })).toEqual({ queries: [VAGUE], judge: VAGUE })
    expect(clipSearchOf({})).toEqual({ queries: [], judge: undefined })
  })

  it('planPages fixes searchFor from the researched headline, apart from the headline a person may edit', () => {
    const pages = planPages('reel', [{ story: VAGUE, newsId: 'n1', title: 't', summary: 's', article: 'a', sources: [] }], { pages: [{ headline: ` ${HEADLINE} `, body: 'b', clip_moment: 'Verstappen crossing the line' }] } as never, 'Torchlight')
    expect(pages[0]).toMatchObject({ story: VAGUE, headline: HEADLINE, searchFor: HEADLINE })
  })
})

describe('the clip hunt (ENG-1339)', () => {
  it('a vague ask searches X, TikTok, YouTube and the watch list for the researched story too, and names it when nothing fits', async () => {
    const search = vi.fn(async (_p: { topic: string }) => ({ videos: [], searches: [] }))
    const searchYouTube = vi.fn(async (_p: { topic: string }) => [])
    await huntStyledClips(service(styledRow(reelPage())), '60d95757-4d8c-8bb9-af22-93feed3edad9', { search: search as never, searchYouTube: searchYouTube as never })

    expect(search.mock.calls.map(([p]) => p.topic)).toEqual([HEADLINE, VAGUE])
    expect(searchYouTube.mock.calls.map(([p]) => p.topic)).toEqual([HEADLINE, VAGUE])
    expect(m.watchListStories).toEqual([[HEADLINE, VAGUE]])
    expect(m.chatMessages.at(-1)).toMatch(/^I couldn't find a clip that actually shows Verstappen wins Singapore Grand Prix/)
  })

  it('a specific ask is searched once, as before', async () => {
    const search = vi.fn(async (_p: { topic: string }) => ({ videos: [], searches: [] }))
    const page = reelPage({ story: 'Verstappen Singapore win', searchFor: HEADLINE })
    await huntStyledClips(service(styledRow(page)), '60d95757-4d8c-8bb9-af22-93feed3edad9', { search: search as never, searchYouTube: vi.fn(async () => []) as never })
    expect(search.mock.calls.map(([p]) => p.topic)).toEqual(['Verstappen Singapore win'])
  })

  it('a page with no research yet (a video to find) is still searched for by its story', async () => {
    const search = vi.fn(async (_p: { topic: string }) => ({ videos: [], searches: [] }))
    const page = reelPage({ story: 'Garry Tan talk at Y Combinator', newsId: undefined, searchFor: undefined, headline: '', sources: [] })
    await huntStyledClips(service(styledRow(page)), '60d95757-4d8c-8bb9-af22-93feed3edad9', { search: search as never, searchYouTube: vi.fn(async () => []) as never })
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ topic: 'Garry Tan talk at Y Combinator' }))
  })
})
