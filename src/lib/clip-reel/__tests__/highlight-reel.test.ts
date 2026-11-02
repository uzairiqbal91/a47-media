// @vitest-environment node
/**
 * ENG-1341 (Andre, 16 Oct) — a highlight reel of one video: its 3–5 strongest moments, any topic, in
 * the order they happen, inside the operator's limit (60 s at most), one page at a chat reel's price.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import type { TranscriptLine } from '@/lib/ingest/youtube-moment'
import { fitHighlights, highlightBudgetSeconds, highlightLimitSeconds, highlightMomentMaxSeconds, highlightReelPage } from '../highlight-reel'
import { readHighlightMoments } from '../styled-moments'
import type { StyledClip, StyledPage, StyledRequest } from '../styled-request'
import { styledRequestSchema } from '../styled-request'
import { huntTalk, talkHighlightPage } from '../styled-talk-hunt'
import { pickTalkMoments, readTalkHighlights, type TalkMoment } from '../youtube-storyboard'

const span = (startSeconds: number, endSeconds: number) => ({ startSeconds, endSeconds })
const template: StyledPage = { role: 'reel', story: 'highlights', sources: [{ url: 'https://www.youtube.com/watch?v=abc', title: 'A long talk', source_name: '@talks' }], headline: '', body: '', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false } } as unknown as StyledPage
const clip = (n: number, shows = `Moment ${n}`) => ({ postUrl: 'https://www.youtube.com/watch?v=abc', platform: 'youtube', account: '@talks', storagePath: `p-${n}`, storageProvider: 'supabase', window: span(8, 20), shows }) as unknown as StyledClip

describe('the limit the operator gave', () => {
  it('is a length their words make the limit, in seconds or minutes (digits or words), held to 20–60 s; none named is 60 s', () => {
    expect(highlightLimitSeconds('create a 60 secs max highlight reel of this video https://www.youtube.com/watch?v=WRHaYmoL-_I')).toBe(60)
    expect(highlightLimitSeconds('a highlight reel under 45 seconds')).toBe(45)
    expect(highlightLimitSeconds('a 30-second highlight reel')).toBe(30)
    expect(highlightLimitSeconds('a thirty second highlight reel')).toBe(30)
    expect(highlightLimitSeconds('highlights of this, half a minute')).toBe(30)
    expect(highlightLimitSeconds('a one-minute highlight reel')).toBe(60)
    expect(highlightLimitSeconds('a 2 min highlight reel')).toBe(60)
    expect(highlightLimitSeconds('a 5s highlight reel')).toBe(20)
    expect(highlightLimitSeconds('highlight reel, 45 seconds')).toBe(45)
    expect(highlightLimitSeconds('highlight reel 50s')).toBe(50)
    expect(highlightLimitSeconds('a highlight reel, keep it to 30 seconds')).toBe(30)
    expect(highlightLimitSeconds('a highlight reel of this video')).toBe(60)
  })
  it('never a length that is not the limit: a link\'s, a moment\'s, a part to skip, a count of moments', () => {
    expect(highlightLimitSeconds('highlights of https://youtu.be/abc?t=20s please, 5 moments')).toBe(60)
    expect(highlightLimitSeconds('a 45 sec highlight reel, each moment around 10 seconds')).toBe(45)
    expect(highlightLimitSeconds('a highlight reel of this, skip the first 10s')).toBe(60)
    expect(highlightLimitSeconds('the highlights of someones talk')).toBe(60)
  })
  it('a long video\'s moments leave 2 s each to finish their sentence; a third of what is left at most', () => {
    expect(highlightBudgetSeconds(60)).toBe(60)
    expect(highlightMomentMaxSeconds(60)).toBe(20)
    expect(highlightBudgetSeconds(60, 2)).toBe(54)
    expect(highlightMomentMaxSeconds(60, 2)).toBe(18)
    expect(highlightMomentMaxSeconds(20, 2)).toBe(4)
  })
})

describe('the moments kept', () => {
  it('the strongest that fit the limit (with each one\'s room), never overlapping, at most 5, then in video order', () => {
    const ranked = [span(900, 915), span(100, 112), span(905, 912), span(400, 410), span(50, 60), span(700, 705), span(2000, 2010)]
    // 15 + 12 + 10 + 10 = 47 s, + 2 s each = 55; the 5 s one would make 62.
    expect(fitHighlights(ranked, 60, 2)).toEqual([span(50, 60), span(100, 112), span(400, 410), span(900, 915)])
    // Moments that may run on 2 s each keep 4 s apart.
    expect(fitHighlights([span(100, 110), span(112, 120), span(200, 210)], 60, 2)).toEqual([span(100, 110), span(200, 210)])
    // With no room needed (a short video's windows are final), the 5 s one fits too.
    expect(fitHighlights(ranked, 60)).toHaveLength(5)
    expect(fitHighlights([span(0, 10), span(20, 30), span(40, 50), span(60, 70), span(80, 90), span(100, 101)], 90)).toHaveLength(5)
  })
  it('the reel page joins the clips as given, with the reel\'s own words', () => {
    const page = highlightReelPage(template, [clip(1), clip(2), clip(3)], { headline: 'Big claims at the summit', body: 'Three moments.' })
    expect(page).toMatchObject({ role: 'reel', kind: 'video', headline: 'Big claims at the summit', body: 'Three moments.', clipMoment: 'Moment 1 · Moment 2 · Moment 3' })
    expect([page.clip, ...page.moreClips].map((c) => c?.storagePath)).toEqual(['p-1', 'p-2', 'p-3'])
  })
  it('a reel page holds five clips (the schema allows four more)', () => {
    const full = (n: number) => ({ ...clip(n), width: 1920, height: 1080, clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0.5, y: 0.5 } }) as StyledClip
    const page = highlightReelPage(template, [1, 2, 3, 4, 5].map(full), { headline: 'h', body: '' })
    expect(page.moreClips).toHaveLength(4)
    const request = { version: 1, format: 'reel', hold: { videoPages: 1, cents: 55 }, plan: { status: 'ready', pages: [page] }, moments: { url: 'https://www.youtube.com/watch?v=abc', slides: 5, highlight: { maxSeconds: 60 } } }
    expect(styledRequestSchema.safeParse(request).error?.issues).toBeUndefined()
  })
})

// A talk: one sentence every 10 s, "point N" said at N*100 s.
const lines: TranscriptLine[] = Array.from({ length: 400 }, (_, i) => ({
  start: i * 10,
  end: i * 10 + 10,
  text: i % 10 === 0 ? `Here is point number ${i / 10} about building a company that lasts.` : `filler sentence ${i} with nothing much to say here.`,
}))
const at = (n: number, seconds = 12) => ({ start: n * 100, end: n * 100 + seconds, quote: `Here is point number ${n} about building`, shows: `Point ${n}` })

describe('a long YouTube video\'s highlights, from its transcript', () => {
  it('each quote checked, at most a third of the budget long, the strongest that fit kept in the order said', () => {
    const got = readTalkHighlights({ headline: 'Lessons on building', body: 'What lasts.', moments: [at(30), at(5), at(5, 8), at(12, 40), at(20), at(1), at(9)], spares: [at(5), at(33)] }, lines, 60)
    // 4 × (12 + 2) = 56 s fits 60; a fifth would not; point 12 is too long (18 s at most); the second point 5 overlaps the first.
    expect(got.moments.map((m) => m.startSeconds)).toEqual([100, 500, 2000, 3000])
    expect(got.spares.map((m) => m.startSeconds)).toEqual([3300])
    // A spare longer than the shortest kept moment could push the reel past its limit: never kept.
    const long = readTalkHighlights({ moments: [at(30), at(5), at(20)], spares: [at(33, 16)] }, lines, 60)
    expect(long.spares).toEqual([])
    expect(got.words).toEqual({ headline: 'Lessons on building', body: 'What lasts.' })
  })
  it('one call; too few is asked again once, then refused plainly', async () => {
    const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop', costUsd: 0.01, requestId: 'gen' })
    const call = vi.fn(async () => reply({ headline: 'h', body: 'b', moments: [at(3), at(7), at(11), at(15)], spares: [at(19)] }))
    const got = await pickTalkMoments({ service: {} as never, workspaceId: 'w', actorUserId: 'u', lines, slides: 5, highlight: { maxSeconds: 60 }, costRefs: [], timeLeft: () => 300_000, call: call as never })
    expect(call).toHaveBeenCalledTimes(1)
    expect((call.mock.calls[0] as unknown as [string])[0]).toContain('highlight reel')
    expect(got).toMatchObject({ words: { headline: 'h', body: 'b' } })
    expect('moments' in got && got.moments.map((m) => m.startSeconds)).toEqual([300, 700, 1100, 1500])
    const few = vi.fn(async () => reply({ moments: [at(3), at(7)] }))
    const refused = await pickTalkMoments({ service: {} as never, workspaceId: 'w', actorUserId: 'u', lines, slides: 5, highlight: { maxSeconds: 60 }, costRefs: [], timeLeft: () => 300_000, call: few as never })
    expect(few).toHaveBeenCalledTimes(2)
    expect(refused).toEqual({ failed: 'its transcript could not be cut into 3 highlights (only 2 held)' })
  })
})

describe('a short video\'s highlights, watched whole', () => {
  it('inside the video, the strongest that fit kept in the order they happen; the reel\'s words', () => {
    const got = readHighlightMoments({ headline: 'Launch day', body: 'The product, shown.', moments: [
      { start_seconds: 40, end_seconds: 48, shows: 'The demo' },
      { start_seconds: 2, end_seconds: 6, shows: 'The hook' },
      { start_seconds: 95, end_seconds: 99, shows: 'Past the end' },
      { start_seconds: 20, end_seconds: 27, shows: 'The reaction' },
    ] }, 60, 20)
    // A third of 20 s at most: the longer two are held to 6 s.
    expect(got.moments.map((m) => [m.startSeconds, m.endSeconds, m.shows])).toEqual([[2, 6, 'The hook'], [20, 26, 'The reaction'], [40, 46, 'The demo']])
    expect(got.words).toEqual({ headline: 'Launch day', body: 'The product, shown.' })
  })
})

describe('the long-video hunt of a highlight reel', () => {
  const moment = (start: number): TalkMoment => ({ startSeconds: start, endSeconds: start + 12, quote: `point at ${start}`, headline: '', body: '', shows: `At ${start}` })
  const request = (talk?: NonNullable<StyledRequest['moments']>['talk']) => ({
    format: 'reel',
    findVideo: 'the best moments of this video',
    pastedUrls: ['https://www.youtube.com/watch?v=abc'],
    moments: { url: 'https://www.youtube.com/watch?v=abc', slides: 5, subtitles: [], highlight: { maxSeconds: 60 }, ...(talk ? { talk } : {}) },
    plan: { status: 'hunting', pages: [template], dropped: [] },
  }) as unknown as StyledRequest
  const ctx = () => ({ sink: { service: {}, workspaceId: 'w', actorUserId: 'u' }, blocked: new Set<string>(), brief: { offLimits: [] }, workDirs: [] as string[] }) as never
  const row = { id: 'reel-1', client_workspace_id: 'w', requested_by: 'u' }
  const hooks = () => ({ save: vi.fn(async () => true), fail: vi.fn(async () => undefined), finish: vi.fn(async () => undefined) })
  const deps = (pickedMoments: TalkMoment[], cut: (m: TalkMoment) => { clip: StyledClip } | { failed: string }, spares: TalkMoment[] = []) => ({
    oembed: async () => ({ handle: '@talks', title: 'A long talk' }),
    transcript: async () => ({ ok: true as const, lines: Array.from({ length: 100 }, (_, i) => ({ start: i * 40, end: i * 40 + 40, text: `line ${i}` })) }),
    pick: vi.fn(async () => ({ moments: pickedMoments, spares, words: { headline: 'The talk\'s best', body: 'Four moments.' } })),
    cutSlide: vi.fn(async ({ moment: m }: { moment: TalkMoment }) => cut(m)) as never,
    sandbox: false,
  })

  it('asks for highlights inside the limit, cuts each moment and finishes ONE reel page in video order', async () => {
    const h = hooks()
    const d = deps([100, 900, 1500, 2600].map(moment), (m) => ({ clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: request(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(d.pick).toHaveBeenCalledWith(expect.objectContaining({ highlight: { maxSeconds: 60 } }))
    // Review of ENG-1341 — each part is placed within its pick's room, never a carousel slide's 60 s.
    expect(d.cutSlide).toHaveBeenCalledWith(expect.objectContaining({ highlight: true }))
    expect(h.finish).toHaveBeenCalledTimes(1)
    const pages = (h.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages
    expect(pages).toHaveLength(1)
    expect(pages[0]).toMatchObject({ role: 'reel', headline: 'The talk\'s best', body: 'Four moments.' })
    expect([pages[0].clip, ...pages[0].moreClips].map((c) => c?.storagePath)).toEqual(['p-100', 'p-900', 'p-1500', 'p-2600'])
  })

  it('a failed part takes a spare, put back in video order; spares never pad a reel that fits', async () => {
    const h = hooks()
    const d = deps([100, 900, 1500].map(moment), (m) => (m.startSeconds === 900 ? { failed: 'Its moment could not be downloaded.' } : { clip: clip(m.startSeconds) }), [moment(50)])
    await huntTalk({ service: {} as never, row, request: request(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    const page = (h.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages[0]
    expect([page.clip, ...page.moreClips].map((c) => c?.storagePath)).toEqual(['p-50', 'p-100', 'p-1500'])
  })

  it('under 3 moments cut: failed plainly (refunded by the caller), the reel never made from 2', async () => {
    const h = hooks()
    const d = deps([100, 900, 1500].map(moment), (m) => (m.startSeconds === 900 ? { failed: 'Its moment could not be downloaded.' } : { clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: request(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(h.finish).not.toHaveBeenCalled()
    expect(h.fail).toHaveBeenCalledWith(expect.stringContaining('at least 3 are needed'), expect.anything())
  })

  it('talkHighlightPage — PURE: two moments landing on the same seconds count once', () => {
    const slot = (start: number, at: [number, number]) => ({ moment: moment(start), clip: { ...clip(start), window: span(4, 16) }, at: span(...at) })
    expect(talkHighlightPage(template, [slot(100, [100, 112]), slot(102, [101, 112]), slot(500, [500, 512])], { headline: 'h', body: '' })).toBeNull()
    expect(talkHighlightPage(template, [slot(900, [900, 912]), slot(100, [100, 112]), slot(500, [500, 512])], { headline: 'h', body: '' })?.clip?.storagePath).toBe('p-100')
  })

  it('ENG-1835 (staging 2e4cd083) — a trailer keeps its short cuts: 2.5–5 s moments are no repeats, only one landing on another\'s seconds is', async () => {
    const { highlightShape } = await import('../highlight-reel')
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    const cut = (start: number, seconds: number) => ({ moment: moment(start), clip: { ...clip(start), window: span(1, 1 + seconds) }, at: span(start, start + seconds) })
    const cuts = [cut(103, 2.5), cut(135, 4.5), cut(570, 5), cut(1075, 3.5), cut(2610, 3.5), cut(2735, 4.5)]
    const page = talkHighlightPage(template, cuts, { headline: 'h', body: '' }, shape)
    expect(page && [page.clip, ...page.moreClips]).toHaveLength(6)
    // The same seconds twice are still one cut.
    expect(talkHighlightPage(template, [...cuts, cut(103.5, 2.5)], { headline: 'h', body: '' }, shape)?.moreClips).toHaveLength(5)
  })
})
