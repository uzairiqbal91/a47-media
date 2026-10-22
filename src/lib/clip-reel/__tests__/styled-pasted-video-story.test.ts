// @vitest-environment node
/**
 * ENG-1599 (production, 22 Oct) — a chat reel from a pasted video: the chat wrote footage instructions
 * into `story` ("…use the operator's linked video as footage and keep the whole clip"), research looked
 * for those words, found no dated sources, and the reel failed in planning. Research now takes its topic
 * from the post (its words and account) plus the operator's own topic words; when nothing dated is found,
 * the reel is made from the pasted video as its source, never failed and never searched for something else.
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

import { asksForHighlightReel, executeMakeStyledVideo, linkIsTheSubject, storyTopic } from '@/lib/agent/make-styled-video'
import { pastedVideoFlagLine } from '@/lib/content/pasted-video-source'
import { videoFailedMessage } from '../chat-reel-store'
import { styledContentClass } from '../styled-video-maker'
import { foundVideoStory, pastedPostOf, pastedVideoIsTheSource, planStyledVideo, writerUser } from '../styled-video-planner'

const X = 'https://x.com/DXBMediaOffice/status/2112180740779806856'
/** The @DXBMediaOffice post's own words, as the post reader returns them. */
const POST = 'Dubai Sports Council announces the launch of the latest \'Dubai Sports Events Calendar\' for the 2026-2027 season, featuring more than 500 events.'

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
        if (table === 'agent_tasks') return { data: { message, created_at: '2026-10-22T21:06:00Z' }, error: null }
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

type Saved = { status: string; error?: string; styled: Record<string, unknown> & { stories: string[]; storyLink?: string; findVideo?: string; topicUnresearched?: boolean; pastedUrls: string[]; plan: { status: string; pages: Array<Record<string, unknown>>; dropped: unknown[] } } }

const NO_SOURCES = { ok: false as const, reason: 'no_survivors', error: 'I searched going back 30 days and found nothing: could not verify a single reliable source.' }
const ARTICLE = {
  ok: true as const,
  article: {
    news_id: 'news-1',
    title: 'Dubai unveils its 2026-27 sports events calendar',
    summary: 'Dubai Sports Council launched the Dubai Sports Events Calendar for the 2026-2027 season with more than 500 events.',
    deep_research_article: 'Dubai Sports Council launched the Dubai Sports Events Calendar for the 2026-2027 season with more than 500 events.',
    sources: [{ url: 'https://www.emirates247.com/uae-guide/dubai-sports-calendar', title: 'Dubai sports calendar', source_name: 'Emirates 24|7', published_date: '2026-10-22' }],
  },
}
const WRITER = vi.fn(async () => ({
  content: JSON.stringify({ cover: { headline: 'Dubai\'s sports year' }, pages: [{ headline: 'Dubai\'s new sports calendar', body: 'More than 500 events in the 2026-2027 season.', clip_moment: 'the launch' }], end: { cta_title: 'Follow', cta_body: 'For more.' } }),
  finishReason: 'stop',
  requestId: 'or-1',
  costUsd: 0.001,
}))

async function plan(message: string, args: Record<string, unknown>, research: ReturnType<typeof vi.fn>, key: string) {
  const db = service(message)
  const made = await executeMakeStyledVideo(args, { workspaceId: 'ws-1', actorUserId: 'user-1' }, db.client, `a47-effect-sha256:${key}`, 'conv-1', 'task-1',
    { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
  expect(made).toMatchObject({ success: true })
  const reelId = (made.data as { reelId: string }).reelId
  // The style is already picked, so the plan step goes straight to the story.
  const row = db.reel() as { styled: Record<string, unknown> }
  row.styled = { ...row.styled, styleRef: 'preset:clean' }
  const readPost = vi.fn(async (url: string) => (url === X ? POST : null))
  const dispatchHunt = vi.fn(async () => undefined)
  await planStyledVideo(db.client, reelId, { research: research as never, dispatchHunt, write: WRITER as never, readPost })
  return { reelId, readPost, dispatchHunt, recorded: db.reel() as { styled: Record<string, unknown>; chat_request: Record<string, unknown> }, saved: db.updates.at(-1) as Saved, failed: db.updates.find((u) => u.status === 'failed') as { error: string } | undefined }
}

describe('ENG-1599 — the two 22 Oct production requests, replayed', () => {
  it('3d3a911c: "Make a reel from this video, using the whole clip: <X link>" researches the POST, pinned as its source', async () => {
    const research = vi.fn(async (_asked: { topic: string; sourceUrls?: string[] }) => ARTICLE)
    const { saved, readPost, dispatchHunt, reelId } = await plan(
      `Make a reel from this video, using the whole clip: ${X}`,
      { story: 'Make a reel from the operator\'s linked video using the whole clip', post_url: X },
      research, 'eng-1599-a',
    )
    expect(readPost).toHaveBeenCalledWith(X, expect.anything())
    expect(research).toHaveBeenCalledTimes(1)
    const asked = research.mock.calls[0][0]
    expect(asked.topic).toBe(POST)
    expect(asked.topic).not.toMatch(/operator|whole clip|linked video/i)
    expect(asked.sourceUrls).toEqual([X])
    expect(saved.status).toBe('queued')
    expect(saved.styled.plan.status).toBe('hunting')
    expect(saved.styled.pastedUrls).toEqual([X])
    expect(saved.styled.plan.pages.some((p) => p.headline === 'Dubai\'s new sports calendar')).toBe(true)
    expect(dispatchHunt).toHaveBeenCalledWith(reelId)
  })

  it('67649cd3: the footage clause is dropped, and the post\'s words and account join the operator\'s topic', async () => {
    const research = vi.fn(async (_asked: { topic: string; sourceUrls?: string[] }) => ARTICLE)
    const { saved, recorded } = await plan(
      `Make a reel about Dubai's new 2026-27 sports events calendar, using this video as the footage (keep the whole clip): ${X}`,
      { story: 'Dubai\'s new 2026-27 sports events calendar; use the operator\'s linked video as footage and keep the whole clip', post_url: X },
      research, 'eng-1599-b',
    )
    expect(recorded.chat_request).toMatchObject({ story: 'Dubai\'s new 2026-27 sports events calendar', postUrl: X })
    const asked = research.mock.calls[0][0]
    expect(asked.topic).toBe(`Dubai's new 2026-27 sports events calendar (@DXBMediaOffice: ${POST})`)
    expect(asked.topic).not.toMatch(/operator|whole clip|footage/i)
    expect(saved.status).toBe('queued')
    expect(saved.styled.plan.status).toBe('hunting')
    expect(saved.styled.findVideo).toBeUndefined()
    expect(saved.styled.plan.pages.some((p) => p.headline === 'Dubai\'s new sports calendar')).toBe(true)
  })

  it.each([
    // The post itself was the story: a reel of their own footage once the hunt keeps that clip (ENG-1383).
    ['3d3a911c', `Make a reel from this video, using the whole clip: ${X}`, 'Make a reel from the operator\'s linked video using the whole clip', POST, false],
    // A news topic of their own that found no source (Andre, 23 Oct): posted as their own footage too,
    // its words written from the clip, never the topic as news (`topicUnresearched`).
    ['67649cd3', `Make a reel about Dubai's new 2026-27 sports events calendar, using this video as the footage (keep the whole clip): ${X}`, 'Dubai\'s new 2026-27 sports events calendar; use the operator\'s linked video as footage and keep the whole clip', 'Dubai\'s new 2026-27 sports events calendar', true],
  ])('%s with no dated sources: made from the pasted video as their own footage, never failed', async (key, message, story, findVideo, unresearched) => {
    const research = vi.fn(async () => NO_SOURCES)
    const { saved, failed, dispatchHunt, reelId } = await plan(message, { story, post_url: X }, research, `eng-1599-none-${key}`)
    expect(research).toHaveBeenCalledTimes(1)
    expect(failed).toBeUndefined()
    expect(saved.status).toBe('queued')
    expect(saved.styled).toMatchObject({ stories: [], findVideo, pastedUrls: [X], plan: { status: 'hunting', dropped: [] } })
    expect(saved.styled.storyLink).toBeUndefined()
    expect(saved.styled.topicUnresearched).toBe(unresearched ? true : undefined)
    expect(saved.styled.plan.pages).toEqual([expect.objectContaining({ role: 'reel', kind: 'video', story: findVideo, sources: [] })])
    expect(dispatchHunt).toHaveBeenCalledWith(reelId)
    // The pages as the hunt leaves them when it keeps the pasted clip (a found video is its own source).
    const clip = { postUrl: X } as never
    const pages = [{ sources: [{ url: X, title: '', source_name: '@DXBMediaOffice' }], clip, moreClips: [] }]
    expect(pastedVideoIsTheSource(saved.styled as never, pages)).toBe(true)
    // The finished piece is classed as their own footage, and its caption says so.
    expect(styledContentClass(saved.styled as never, pages as never, pages[0].sources)).toBe('pasted_video')
    expect(pastedVideoFlagLine(pages[0].sources)).toBe('From @DXBMediaOffice\'s own footage.')
  })

  it('an own topic with no source: the writer is told what the clip shows, never the topic as news', () => {
    const topic = 'Dubai\'s new 2026-27 sports events calendar'
    const page = { story: topic, sources: [{ url: X, title: '', source_name: '@DXBMediaOffice' }] } as never
    const clip = { caption: '', shows: 'Officials speaking on a stage to a crowd', postUrl: X, account: '@DXBMediaOffice' } as never
    const told = foundVideoStory({ findVideo: topic, topicUnresearched: true } as never, page, clip, 'Welcome, everyone')
    // The topic is never the story, the title or the research the writer checks numbers against.
    expect(told.title).toBe('')
    expect(`${told.title} ${told.summary} ${told.article}`).not.toContain('2026-27')
    // The topic never reaches the writer at all: not a name, a claim or a number of it.
    expect(writerUser([told])).not.toMatch(/Dubai|calendar|2026/)
    expect(told.story).toMatch(/state no news or fact beyond what the clip shows/i)
    expect(told.summary).toBe('Officials speaking on a stage to a crowd')
    expect(writerUser([told])).toContain('Sources: @DXBMediaOffice')
    // A found video of a story they asked for (no flag) is written as before.
    const plain = foundVideoStory({ findVideo: topic } as never, page, clip, '')
    expect(plain.story).toBe(topic)
    expect(plain.title).toBe(topic)
  })

  it.each([
    ['an outage', vi.fn(async () => ({ ok: false as const, reason: 'backend_unavailable', error: 'Search is unavailable right now.' }))],
    ['a thrown error', vi.fn(async () => { throw new Error('deadline') })],
  ])('%s is never taken for "nothing dated": the reel fails honestly, and never becomes their footage', async (key, research) => {
    const { failed } = await plan(`Make a reel from this video, using the whole clip: ${X}`, { story: 'Make a reel from the operator\'s linked video using the whole clip', post_url: X }, research, `eng-1599-outage-${key}`)
    expect(failed?.error).toMatch(/^None of the stories could be researched with dated sources/)
  })
})

describe('ENG-1599 — a reel with no pasted video is researched as before', () => {
  it('a story alone: its own words are the topic, no post is read, and no dated sources still fails honestly', async () => {
    const research = vi.fn(async (_asked: { topic: string; sourceUrls?: string[] }) => ARTICLE)
    const ok = await plan('make a reel about Dubai\'s new sports events calendar', { story: 'Dubai launches its 2026-27 sports events calendar' }, research, 'eng-1599-plain')
    expect(ok.readPost).not.toHaveBeenCalled()
    expect(research.mock.calls[0][0]).toMatchObject({ topic: 'Dubai launches its 2026-27 sports events calendar' })
    expect(research.mock.calls[0][0].sourceUrls).toBeUndefined()
    expect(ok.saved.styled.plan.status).toBe('hunting')

    const none = await plan('make a reel about Dubai\'s new sports events calendar', { story: 'Dubai launches its 2026-27 sports events calendar' }, vi.fn(async () => NO_SOURCES), 'eng-1599-plain-none')
    expect(none.failed?.error).toMatch(/^None of the stories could be researched with dated sources/)
  })
})

describe('storyTopic and pastedPostOf (PURE)', () => {
  it('drops only the clauses about the footage', () => {
    expect(storyTopic('Dubai\'s new 2026-27 sports events calendar; use the operator\'s linked video as footage and keep the whole clip')).toBe('Dubai\'s new 2026-27 sports events calendar')
    expect(storyTopic('Dubai sports calendar (keep the whole clip)')).toBe('Dubai sports calendar')
    expect(storyTopic('Make a reel from the operator\'s linked video using the whole clip')).toBe('')
    // A story with no footage clause is kept exactly, punctuation and platform names included.
    expect(storyTopic('EU fines Meta, X and TikTok over ads')).toBe('EU fines Meta, X and TikTok over ads')
    expect(storyTopic('EU fines Meta, X')).toBe('EU fines Meta, X')
    expect(storyTopic('Verstappen wins in Singapore - the video')).toBe('Verstappen wins in Singapore')
    // Numbers and brackets of the headline itself survive a dropped clause.
    expect(storyTopic('Dow drops 1,000 points; use the operator\'s video')).toBe('Dow drops 1,000 points')
    expect(storyTopic('Apple (AAPL) falls; keep the whole clip')).toBe('Apple (AAPL) falls')
    expect(storyTopic('Use the operator\'s linked video, Dubai sports calendar')).toBe('Dubai sports calendar')
  })
  it('footage words never make a topic of their own the subject, nor a highlight request a plain one', () => {
    expect(linkIsTheSubject(`Make a reel from this video, using the whole clip: ${X}`, [X])).toBe(true)
    expect(linkIsTheSubject(`Make a reel about Dubai's new 2026-27 sports events calendar, using this video as the footage (keep the whole clip): ${X}`, [X])).toBe(false)
    expect(linkIsTheSubject(`make a reel with our style ${X}`, [X])).toBe(false)
    expect(linkIsTheSubject(`make a highlight reel with the whole clip ${X}`, [X])).toBe(false)
    expect(asksForHighlightReel(`make a highlight reel with the whole clip ${X}`)).toBe(true)
  })
  it('only a one-story reel\'s pasted VIDEO post; never an article, a carousel or a brief', () => {
    const base = { format: 'reel' as const, stories: ['Dubai sports calendar'], pastedUrls: [X] }
    expect(pastedPostOf(base)).toBe(X)
    expect(pastedPostOf({ ...base, pastedUrls: ['https://gulfnews.com/world/europe/france-1.500717613'] })).toBeNull()
    expect(pastedPostOf({ ...base, format: 'carousel' })).toBeNull()
    expect(pastedPostOf({ ...base, stories: [], brief: 'top stories' })).toBeNull()
    expect(pastedPostOf({ ...base, pastedUrls: [] })).toBeNull()
  })
})

describe('ENG-1599 — the chat never asks for a link the operator already pasted', () => {
  it('a failed pasted-video reel asks what it is about, not for the link', () => {
    expect(videoFailedMessage('The video you pasted could not be used.', 'refunded', true)).not.toMatch(/paste the video's link/)
    expect(videoFailedMessage('The video you pasted could not be used.', 'refunded', true)).toMatch(/tell me in a few words what the video is about/)
    expect(videoFailedMessage('No video matching "x" was found.', 'refunded')).toMatch(/paste the video's link/)
  })
})
