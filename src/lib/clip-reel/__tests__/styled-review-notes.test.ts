// @vitest-environment node
/**
 * ENG-1601 (production, 22 Oct, piece 103f094c) — a chat reel of a pasted @CPL clip. Research found a
 * CricTracker report (dated 2 Sep, listed 10 Oct) that "does not establish the venue or describe how the
 * catch was taken"; the writer copied that hedge into the reel's words, so the plan card, the reel and
 * the Instagram caption all read "…The available report does not confirm the venue or how the catch was
 * taken." The hedge now goes to the plan's review note, the caption keeps only what is stated, and a
 * clip posted far from its sources' dates is named on the plan for the person approving it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: vi.fn(async () => null) }))
vi.mock('@/lib/knowledge/brief-delivery', () => ({ loadKnowledgeBrief: vi.fn(async () => ({ ok: false })), knowledgeBriefExcerpt: vi.fn(() => '') }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'created' })) }))
vi.mock('@/lib/usage/workspace-billing', () => ({
  chargeAgentTool: vi.fn(async (_s: unknown, input: { cents: number }) => ({ ok: true, charge: { status: 'ok', paidBy: 'a47', a47Reason: 'test_workspace', chargedTo: 'user-1', cents: input.cents, alreadyCharged: false, usageRef: 'dd:1' } })),
  refundWorkspaceCharge: vi.fn(async () => true),
}))

import { executeMakeStyledVideo } from '@/lib/agent/make-styled-video'
import { clipDateNote, joinReviewNote, pageReviewNotes, postedAtOfUrl, publicWordsAndNote, splitEvidenceHedges } from '../reel-review-notes'
import type { StyledClip, StyledPage } from '../styled-request'
import { styledCaption } from '../styled-video-maker'
import { planStyledVideo, readWriterReply, writerSystem, writerUser } from '../styled-video-planner'

const CPL = 'https://x.com/CPL/status/2112884136549757363'
/** The @CPL post's own words, as the post reader returns them. */
const POST = 'Get a cape on him! Superhuman stuff from Navin Bidaisee at Warner Park! #CPL26'
const STORY = 'Navin Bidaisee takes a superhuman catch at Warner Park in CPL 2026'
const HEDGE = 'The available report does not confirm the venue or how the catch was taken.'
const FACT = 'Navin Bidaisee took a stunning catch to dismiss Quinton de Kock after he reached a hundred in the CPL.'
const CRICTRACKER = [
  { url: 'https://www.crictracker.com/cricket-players/navin-bidaisee/news/', title: 'Navin Bidaisee News | Navin Bidaisee Latest Cricket News & Updates', source_name: 'crictracker.com', published_date: '2026-10-10' },
  { url: 'https://www.crictracker.com/cricket-players/navin-bidaisee/', title: 'Navin Bidaisee Latest News, Records, Stats & Career Info - CricTracker', source_name: 'crictracker.com', published_date: '2026-10-10' },
]
/** Production's research row a4a9307f, shortened. */
const ARTICLE = {
  ok: true as const,
  article: {
    news_id: 'a4a9307f-324a-4642-93d0-dfcebb82cb67',
    title: 'Navin Bidaisee’s Catch Ends Quinton de Kock’s CPL 2026 Hundred',
    summary: 'Navin Bidaisee took a catch that ended Quinton de Kock’s hundred during the 2026 Caribbean Premier League (CPL), according to a CricTracker report dated 2 September 2026.',
    deep_research_article: 'Navin Bidaisee took a catch that ended Quinton de Kock’s hundred during the 2026 Caribbean Premier League (CPL), according to a CricTracker report dated 2 September 2026. The available report identifies the dismissal and Bidaisee’s role, but does not establish the venue or describe how the catch was taken. CricTracker described it as a “stunning catch”.',
    sources: CRICTRACKER,
  },
}

/** The chat turn and the one reel row, as make_reel writes it and the plan step claims and saves it. */
function service(message: string) {
  let reel: Record<string, unknown> | null = null
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: (table: string) => {
      let patch: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt', 'neq', 'in', 'is']) chain[name] = self
      chain.insert = (row: Record<string, unknown>) => {
        reel = { ...row, client_workspace_id: row.client_workspace_id ?? 'ws-1', requested_by: row.requested_by ?? 'user-1', cost_refs: [] }
        return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
      }
      chain.update = (p: Record<string, unknown>) => { patch = p; updates.push(p); return chain }
      chain.maybeSingle = async () => {
        if (table === 'agent_tasks') return { data: { message, created_at: '2026-10-22T22:47:00Z' }, error: null }
        if (patch) return { data: patch.status === 'making' ? reel : { id: reel?.id }, error: null }
        return { data: null, error: null }
      }
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  } as never
  return { client, updates, reel: () => reel }
}

beforeEach(() => { process.env.CHAT_REELS_ENABLED = 'true'; process.env.STYLED_VIDEO_ENABLED = 'true' })
afterEach(() => { delete process.env.CHAT_REELS_ENABLED; delete process.env.STYLED_VIDEO_ENABLED })

type SavedPage = StyledPage & { reviewNote?: string }

async function planCplReel(writerPage: Record<string, unknown>, key: string) {
  const db = service(`Make a reel about Navin Bidaisee's superhuman catch at Warner Park ${CPL}`)
  const made = await executeMakeStyledVideo({ story: STORY, post_url: CPL }, { workspaceId: 'ws-1', actorUserId: 'user-1' }, db.client, `a47-effect-sha256:${key}`, 'conv-1', 'task-1',
    { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
  expect(made).toMatchObject({ success: true })
  const reelId = (made.data as { reelId: string }).reelId
  const row = db.reel() as { styled: Record<string, unknown> }
  row.styled = { ...row.styled, styleRef: 'preset:a47_reel' }
  const write = vi.fn(async (_system: string, _user: string) => ({ content: JSON.stringify({ pages: [writerPage] }), finishReason: 'stop', requestId: 'or-1', costUsd: 0.001 }))
  await planStyledVideo(db.client, reelId, { research: vi.fn(async () => ARTICLE) as never, dispatchHunt: vi.fn(async () => undefined), write: write as never, readPost: vi.fn(async (url: string) => (url === CPL ? POST : null)) })
  const saved = db.updates.at(-1) as { status: string; styled: { plan: { pages: SavedPage[] } } }
  return { write, saved, page: saved.styled.plan.pages[0] }
}

describe('ENG-1601 — the 22 Oct @CPL reel, replayed', () => {
  it('the writer\'s hedge leaves the reel\'s words and caption, and the plan carries it as a note for the reviewer', async () => {
    const { saved, page } = await planCplReel({ headline: 'Bidaisee catch ends de Kock’s hundred', body: `${FACT} ${HEDGE}`, stat: 'CPL 2026', clip_moment: 'Bidaisee completing the catch' }, 'eng-1601-replay')
    expect(saved.status).toBe('queued')
    expect(page.body).toBe(FACT)
    expect(page.reviewNote).toBe(HEDGE)

    // As the hunt leaves it with the pasted clip kept: the caption and the on-screen words carry no hedge.
    const withClip: StyledPage = { ...page, clip: { postUrl: CPL, platform: 'x', account: '@CPL' } as StyledClip }
    const caption = styledCaption('reel', [withClip])
    expect(caption).toContain(FACT)
    expect(caption).not.toMatch(/does not confirm|available report|venue/i)

    // The plan card and the finished video's review list both name it, and the clip's date gap.
    const notes = pageReviewNotes({}, withClip)
    expect(notes[0]).toBe(HEDGE)
    expect(notes[1]).toBe('The clip was posted on 21 Oct, but the closest source its words come from is dated 10 Oct: check the clip shows this same story before approving.')

    // ENG-1617 — and where the clip came from, when a clean copy replaced a cluttered one.
    const copied: StyledPage = { ...withClip, clip: { ...withClip.clip!, sourceNote: 'Using a clean copy from X (@CPL).' } }
    expect(pageReviewNotes({}, copied).at(-1)).toBe('Using a clean copy from X (@CPL).')
  })

  it('the writer is shown the clip\'s own post and date, and asked for a review note rather than a hedge', async () => {
    const { write, page } = await planCplReel({
      headline: 'Bidaisee’s superhuman catch in the CPL',
      body: 'Navin Bidaisee took a stunning catch in the CPL.',
      clip_moment: 'the catch',
      review_note: 'The report is dated 2 Sep; the clip was posted 21 Oct at Warner Park, so it may be a different catch.',
    }, 'eng-1601-note')
    const [system, user] = write.mock.calls[0]
    expect(system).toMatch(/review_note/)
    expect(system).toMatch(/Never write about the research or its gaps/)
    expect(user).toContain('The operator\'s clip post (by @CPL, posted 2026-10-21')
    expect(user).toContain('Superhuman stuff from Navin Bidaisee at Warner Park')
    // A clean body is kept exactly; the writer's own note is the plan's note.
    expect(page.body).toBe('Navin Bidaisee took a stunning catch in the CPL.')
    expect(page.reviewNote).toBe('The report is dated 2 Sep; the clip was posted 21 Oct at Warner Park, so it may be a different catch.')
  })

  it('a story with no pasted clip is not told about one; both formats ask for the note', () => {
    const story = { story: STORY, newsId: 'n1', title: 'T', summary: 'S', article: 'A', sources: CRICTRACKER }
    expect(writerUser([story])).not.toMatch(/clip post/)
    expect(writerSystem('A47 News', 'reel')).toContain('"review_note"')
    expect(writerSystem('A47 News', 'carousel')).toContain('"review_note"')
  })
})

describe('splitEvidenceHedges (PURE)', () => {
  it.each([
    [`${FACT} ${HEDGE}`, FACT, [HEDGE]],
    ['Bidaisee took the catch, but the report does not confirm the venue.', 'Bidaisee took the catch.', ['Bidaisee took the catch, but the report does not confirm the venue.']],
    ['Apple cut prices. CricTracker does not say by how much.', 'Apple cut prices.', ['CricTracker does not say by how much.']],
    ['Prices rose. Available reports do not say when.', 'Prices rose.', ['Available reports do not say when.']],
    ['Prices rose. The source does not establish why.', 'Prices rose.', ['The source does not establish why.']],
  ])('%s', (body, kept, hedges) => {
    expect(splitEvidenceHedges(body, ['CricTracker'])).toEqual({ text: kept, hedges })
  })

  it.each([
    // Review of #1973 — public caveats are news: they stay, and a body is never emptied by them.
    'Officials say the footage could not be verified.',
    'The cause has not been verified by investigators.',
    'It is unclear when the ban ends.',
    'It is unclear whether Trump will sign the bill before Friday\'s deadline.',
    'The video shows a drone strike. The claim could not be independently verified.',
    'Police said the cause could not be confirmed.',
    'Terms of the deal were not disclosed.',
    'The club has not confirmed the fee.',
    'How the agent got in remains unclear.',
    'The cause of the crash is still unclear, police said.',
    'Apple launched the iPhone 18.  It sells from $999.',
  ])('a reported fact stays exactly as written: %s', (body) => {
    expect(splitEvidenceHedges(body)).toEqual({ text: body, hedges: [] })
    expect(publicWordsAndNote({ body }, CRICTRACKER)).toEqual({ body })
  })

  it('never leaves a fragment: a hedge inside a clause keeps the sentence whole, its copy on the note', () => {
    expect(splitEvidenceHedges('The footage, which could not be verified, shows a drone hitting a tank.')).toEqual({ text: 'The footage, which could not be verified, shows a drone hitting a tank.', hedges: [] })
    const inClause = 'The footage, which the available report does not confirm, shows a drone hitting a tank.'
    expect(splitEvidenceHedges(inClause)).toEqual({ text: inClause, hedges: [inClause] })
  })

  it('a caption keeps its hook line, paragraphs and hashtag line', () => {
    const caption = 'A catch nobody saw coming\n\nThe available report does not confirm the venue. Bidaisee ended de Kock\'s hundred.\n\n#CPL #Cricket'
    expect(splitEvidenceHedges(caption)).toEqual({
      text: 'A catch nobody saw coming\n\nBidaisee ended de Kock\'s hundred.\n\n#CPL #Cricket',
      hedges: ['The available report does not confirm the venue.'],
    })
    // A hedge on its own line after an unpunctuated hook is caught, and its line goes with it.
    expect(splitEvidenceHedges('A catch nobody saw coming\nThe available report does not confirm the venue.\n\n#CPL')).toEqual({
      text: 'A catch nobody saw coming\n\n#CPL',
      hedges: ['The available report does not confirm the venue.'],
    })
  })

  it('a body that is all hedge leaves nothing to post', () => {
    expect(publicWordsAndNote({ body: HEDGE, reviewNote: '' }, CRICTRACKER)).toEqual({ body: '', reviewNote: HEDGE })
  })

  it('the note is joined once, ends each part on a stop, and is held to the card\'s length', () => {
    expect(joinReviewNote(['Venue not confirmed', 'venue not confirmed', null, ' '])).toBe('Venue not confirmed.')
    expect(joinReviewNote([])).toBeUndefined()
    expect(joinReviewNote(['x'.repeat(900)])!.length).toBe(600)
  })
})

describe('the writer\'s reply (PURE)', () => {
  it('a missing, null or odd review_note never costs the reply', () => {
    expect(readWriterReply({ pages: [{ headline: 'H', body: 'B' }] })?.pages[0].review_note).toBeUndefined()
    expect(readWriterReply({ pages: [{ headline: 'H', body: 'B', review_note: null }] })?.pages[0].review_note).toBeUndefined()
    expect(readWriterReply({ pages: [{ headline: 'H', body: 'B', review_note: 7 }] })?.pages[0].review_note).toBeUndefined()
    expect(readWriterReply({ pages: [{ headline: 'H', body: 'B', review_note: ' Check the venue. ' }] })?.pages[0].review_note).toBe('Check the venue.')
  })
})

describe('clipDateNote (PURE)', () => {
  const page = (postUrl: string, dates: string[], over: Partial<StyledPage> = {}) => ({
    clip: { postUrl, platform: 'x', account: '@a' } as StyledClip,
    newsId: 'n1',
    sources: dates.map((d, i) => ({ url: `https://s.com/${i}`, title: '', source_name: 's', published_date: d })),
    ...over,
  })

  it('reads the post time out of an X or TikTok id', () => {
    expect(postedAtOfUrl(CPL)?.toISOString()).toBe('2026-10-21T12:30:08.299Z')
    expect(postedAtOfUrl('https://www.tiktok.com/@a/video/7425000000000000000')?.toISOString()).toBe('2024-10-12T21:12:09.000Z')
    expect(postedAtOfUrl('https://www.instagram.com/reel/abc/')).toBeNull()
    expect(postedAtOfUrl('not a url')).toBeNull()
  })

  it('flags a clip posted more than a week from every dated source, and nothing else', () => {
    expect(clipDateNote(page(CPL, ['2026-10-10']))).toMatch(/^The clip was posted on 21 Oct, but the closest source/)
    // A source within the week ties it.
    expect(clipDateNote(page(CPL, ['2026-09-02', '2026-10-19']))).toBeNull()
    // No dates, no research of its own, or a clip whose time is unknown: nothing to compare.
    expect(clipDateNote(page(CPL, []))).toBeNull()
    expect(clipDateNote(page(CPL, ['2026-09-02'], { newsId: undefined }))).toBeNull()
    expect(clipDateNote(page('https://www.instagram.com/reel/abc/', ['2026-09-02']))).toBeNull()
    // A stored post time is used first; another year is named.
    expect(clipDateNote(page('https://www.instagram.com/reel/abc/', ['2025-12-20'], { clip: { postUrl: 'https://www.instagram.com/reel/abc/', postedAt: '2026-01-15T00:00:00Z' } as StyledClip })))
      .toBe('The clip was posted on 15 Jan 2026, but the closest source its words come from is dated 20 Dec 2025: check the clip shows this same story before approving.')
  })

  it('slides cut from one video are not compared to their research by date', () => {
    expect(pageReviewNotes({ moments: { url: CPL, slides: 4, subtitles: [] } as never }, page(CPL, ['2026-09-02']))).toEqual([])
    expect(pageReviewNotes({}, page(CPL, ['2026-09-02']))).toHaveLength(1)
  })
})
