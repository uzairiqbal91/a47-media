// @vitest-environment node
/**
 * ENG-1326 — a carousel from a long YouTube video: the transcript picks the moments, each slide its
 * own downloaded part; spares stand in for failed parts; under 6 slides fails (refunded).
 */
import { describe, expect, it, vi } from 'vitest'

import { neverRepostKey } from '@/lib/editorial/never-repost'
import type { TranscriptLine } from '@/lib/ingest/youtube-moment'
import { heavyPriceQuestion, huntTalk, plainReason, stillPossible, talkPages } from '../styled-talk-hunt'
import type { StyledClip, StyledPage, StyledRequest } from '../styled-request'
import { locateQuote, placeTalkMoment, useSpares, type TalkMoment } from '../youtube-storyboard'

const moment = (at: number, seconds = 20): TalkMoment => ({ startSeconds: at, endSeconds: at + seconds, quote: `point said at ${at} seconds here`, headline: `At ${at}`, body: `Said at ${at}.`, shows: `At ${at}` })
const clip = (at: number) => ({ postUrl: 'https://www.youtube.com/watch?v=abc', platform: 'youtube', account: '@talks', storagePath: `p-${at}`, storageProvider: 'supabase', window: { startSeconds: 8, endSeconds: 28 } }) as unknown as StyledClip
const template: StyledPage = { role: 'cover', sources: [{ url: 'https://www.youtube.com/watch?v=abc', title: '', source_name: '@talks' }], headline: '', body: '', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false } } as unknown as StyledPage

describe('placing a moment in its part of the video', () => {
  const words = 'so here is the point said at 1000 seconds here and then more'.split(' ').map((text, i) => ({ text, start: 10 + i * 0.4, end: 10.3 + i * 0.4 }))
  it('finds its quote where it is heard, near where it was asked', () => {
    expect(locateQuote(words, 'point said at 1000 seconds', 8)).toBeCloseTo(11.6)
    expect(locateQuote(words, 'point said at 1000 seconds', 40)).toBeNull()
    expect(locateQuote(words, 'nothing like this', 8)).toBeNull()
  })
  it('review of #1750 — a quote that opens with a contraction is still found', () => {
    const said = "well I don't think that is right".split(' ').map((text, i) => ({ text, start: 5 + i * 0.5, end: 5.4 + i * 0.5 }))
    expect(locateQuote(said, "I don't think that", 6)).toBeCloseTo(5.5)
  })
  it('moves the window onto the quote (a stream cut starts off the asked time); unheard, keeps the asked time', () => {
    const m = { startSeconds: 1000, endSeconds: 1020, quote: 'point said at 1000 seconds' }
    expect(placeTalkMoment(m, 992, 36, words, { min: 6, max: 60 })).toEqual({ startSeconds: 11.6, endSeconds: 31.6 })
    expect(placeTalkMoment(m, 992, 36, [], { min: 6, max: 60 })).toEqual({ startSeconds: 8, endSeconds: 28 })
    // Never past the file's end.
    expect(placeTalkMoment({ ...m, endSeconds: 1040 }, 992, 36, [], { min: 6, max: 60 }).endSeconds).toBe(36)
  })
})

describe('staging, 15 Oct — clean edges never spill into the next slide', () => {
  it('a clean start or end that moves far (few sentence ends heard) is held near the moment', () => {
    const m = { startSeconds: 280, endSeconds: 292, quote: 'not heard in these words at all' }
    const far = () => ({ startSeconds: 0, endSeconds: 28 })
    expect(placeTalkMoment(m, 272, 36, [], { min: 6, max: 60 }, far)).toEqual({ startSeconds: 8, endSeconds: 26 })
    const near = () => ({ startSeconds: 7, endSeconds: 22 })
    expect(placeTalkMoment(m, 272, 36, [], { min: 6, max: 60 }, near)).toEqual({ startSeconds: 7, endSeconds: 22 })
  })
  it('two slides never show the same seconds: the later one starts where the earlier ended', () => {
    const at = (a: number, b: number) => ({ startSeconds: a, endSeconds: b })
    const withWin = (t: number) => ({ ...clip(t), window: { startSeconds: 4, endSeconds: 28 } }) as StyledClip
    const pages = talkPages(template, [
      { moment: moment(263, 13), clip: withWin(263), at: at(259, 283) },
      { moment: moment(280, 12), clip: withWin(280), at: at(276, 300) },
    ])
    expect(pages[1].clip?.window).toEqual({ startSeconds: 11, endSeconds: 28 })
    expect(pages[0].clip?.window).toEqual({ startSeconds: 4, endSeconds: 28 })
  })
})

describe('spares and pages', () => {
  it('a failed slide takes the next spare; none left, it stays failed', () => {
    const got = useSpares([{ moment: moment(100) }, { moment: moment(200), failed: 'x' }, { moment: moment(300), failed: 'y' }], [moment(400)])
    expect(got.slides.map((s) => [s.moment.startSeconds, s.failed])).toEqual([[100, undefined], [400, undefined], [300, 'y']])
    expect(got.spares).toEqual([])
  })
  it('Andre, 16 Oct — the cover first, then the slides in story order (as picked); failed slides are left out', () => {
    const pages = talkPages(template, [{ moment: moment(3000), clip: clip(3000) }, { moment: moment(900), clip: clip(900) }, { moment: moment(100), clip: clip(100) }, { moment: moment(500), failed: 'x' }])
    expect(pages.map((p) => [p.role, p.headline])).toEqual([['cover', 'At 3000'], ['inside', 'At 900'], ['inside', 'At 100']])
    expect(pages.every((p) => p.kind === 'video' && p.clip)).toBe(true)
  })
})

describe('the hunt', () => {
  const lines: TranscriptLine[] = Array.from({ length: 100 }, (_, i) => ({ start: i * 40, end: i * 40 + 40, text: `line ${i}` }))
  const base = (slides = 6, talk?: NonNullable<StyledRequest['moments']>['talk']) => ({
    format: 'carousel',
    moments: { url: 'https://www.youtube.com/watch?v=abc', slides, subtitles: [], focus: 'best advice', ...(talk ? { talk } : {}) },
    plan: { status: 'hunting', pages: [template], dropped: [] },
  }) as unknown as StyledRequest
  const ctx = () => ({ sink: { service: {}, workspaceId: 'w', actorUserId: 'u' }, blocked: new Set<string>(), brief: { offLimits: ['party politics'] }, workDirs: [] as string[] }) as never
  const row = { id: 'reel-1', client_workspace_id: 'w', requested_by: 'u' }
  const hooks = () => ({ save: vi.fn(async () => true), fail: vi.fn(async () => undefined), finish: vi.fn(async () => undefined) })
  const picked = { moments: [3000, 100, 500, 900, 1300, 1700].map((t) => moment(t)), spares: [moment(2100), moment(2500)] }
  const deps = (cutSlide: (p: { moment: TalkMoment }) => Promise<{ clip: StyledClip } | { failed: string }>) => ({
    oembed: async () => ({ handle: '@talks', title: 'A long talk' }),
    transcript: async () => ({ ok: true as const, lines }),
    pick: vi.fn(async () => picked),
    cutSlide: vi.fn(cutSlide) as never,
  })

  it('picks the moments from the transcript (the operator\'s focus, the brand\'s off-limits), cuts every slide and finishes the plan', async () => {
    const h = hooks()
    const d = deps(async ({ moment: m }) => ({ clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(d.pick).toHaveBeenCalledWith(expect.objectContaining({ slides: 6, focus: 'best advice', avoid: ['party politics'] }))
    expect(h.finish).toHaveBeenCalledTimes(1)
    const pages = (h.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages
    expect(pages.map((p) => p.headline)).toEqual(['At 3000', 'At 100', 'At 500', 'At 900', 'At 1300', 'At 1700'])
  })

  it('a failed part takes a spare; the carousel is still made', async () => {
    const h = hooks()
    const d = deps(async ({ moment: m }) => (m.startSeconds === 500 ? { failed: 'Its moment could not be downloaded: YouTube had no copy.' } : { clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    const pages = (h.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages
    // The spare takes the failed slide's place in the story.
    expect(pages.map((p) => p.headline)).toEqual(['At 3000', 'At 100', 'At 2100', 'At 900', 'At 1300', 'At 1700'])
  })

  it('review of #1750 — one moment short of 6: a spare fills the gap before any download', async () => {
    const h = hooks()
    const d = { ...deps(async ({ moment: m }) => ({ clip: clip(m.startSeconds) })), pick: vi.fn(async () => ({ moments: picked.moments.slice(0, 5), spares: picked.spares })) }
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    const pages = (h.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages
    expect(pages).toHaveLength(6)
    // Too few even with the spares: refused before anything is downloaded.
    const h2 = hooks()
    const d2 = { ...deps(async () => ({ failed: 'x' })), pick: vi.fn(async () => ({ moments: picked.moments.slice(0, 3), spares: picked.spares })) }
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h2, deps: d2 })
    expect(h2.fail).toHaveBeenCalledWith(expect.stringMatching(/only 5 usable moments/), expect.anything())
    expect(d2.cutSlide).not.toHaveBeenCalled()
  })

  it('review of #1750 — a slide that ran out of time is tried again in a later slot, not failed (twice at most)', async () => {
    const h = hooks()
    const d = deps(async ({ moment: m }) => (m.startSeconds === 500 ? { failed: 'Its moment could not be used: converting its 4K copy took too long.' } : { clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(h.finish).not.toHaveBeenCalled()
    const saved = (h.save.mock.calls[0] as unknown as [StyledRequest])[0].moments!.talk!
    expect(saved.slides.find((s) => s.moment.startSeconds === 500)).toMatchObject({ attempts: 1 })
    expect(saved.spares).toHaveLength(2)
    // Out of time twice more: failed, and a spare takes its place.
    let talk = saved
    for (let round = 0; round < 2; round += 1) {
      const hr = hooks()
      await huntTalk({ service: {} as never, row, request: base(6, talk), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: hr, deps: d })
      if (hr.finish.mock.calls.length) {
        const pages = (hr.finish.mock.calls[0] as unknown as [StyledRequest])[0].plan.pages
        expect(pages.map((p) => p.headline)).toContain('At 2100')
        return
      }
      talk = (hr.save.mock.calls[0] as unknown as [StyledRequest])[0].moments!.talk!
    }
    throw new Error('never finished')
  })

  it('staging, 16 Oct — downloading stops once 6 slides can no longer be made; the reason is plain', async () => {
    const h = hooks()
    const d = deps(async () => ({ failed: plainReason('The YouTube section ended in an unknown state.') }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    // 2 slides fail, the 2 spares take their place and fail: 4 parts tried, never all 8.
    expect(d.cutSlide).toHaveBeenCalledTimes(4)
    expect(h.fail).toHaveBeenCalledWith(expect.stringMatching(/did not finish its part of the video in time/), expect.anything())
    expect(stillPossible({ slides: [{ moment: moment(1) }, { moment: moment(2), failed: 'x' }], spares: [moment(3)] }, 2)).toBe(true)
    expect(stillPossible({ slides: [{ moment: moment(1) }, { moment: moment(2), failed: 'x' }], spares: [] }, 2)).toBe(false)
  })

  it('under 6 slides once the spares are used: failed plainly (refunded by the caller)', async () => {
    const h = hooks()
    const d = deps(async ({ moment: m }) => (m.startSeconds < 1000 || m.startSeconds > 2000 ? { failed: 'YouTube had no copy.' } : { clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(h.finish).not.toHaveBeenCalled()
    expect(h.fail).toHaveBeenCalledWith(expect.stringMatching(/^Only 0 of the 6 moments could be cut from the YouTube video \(at least 6 are needed\)/), expect.anything())
  })

  it('a slot with no time left for another part saves its progress for the next slot', async () => {
    const h = hooks()
    let left = 400_000
    const d = deps(async ({ moment: m }) => { left -= 100_000; return { clip: clip(m.startSeconds) } })
    await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => left, hooks: h, deps: d })
    expect(h.save).toHaveBeenCalledTimes(1)
    const saved = (h.save.mock.calls[0] as unknown as [StyledRequest])[0].moments!.talk!
    // Two at a time while a part still fits the slot: 4 cut, 2 left for the next slot.
    expect(saved.slides.filter((s) => s.clip).length).toBe(4)
    expect(saved.slides.filter((s) => !s.clip && !s.failed).length).toBe(2)
    // The next slot carries on from the saved moments: no transcript or pick again.
    const h2 = hooks()
    const d2 = deps(async ({ moment: m }) => ({ clip: clip(m.startSeconds) }))
    await huntTalk({ service: {} as never, row, request: base(6, saved), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h2, deps: d2 })
    expect(d2.pick).not.toHaveBeenCalled()
    expect(h2.finish).toHaveBeenCalledTimes(1)
  })

  it('over 3 hours, no transcript, or a channel on the never-repost list: refused plainly before any download', async () => {
    for (const [d, why] of [
      [{ ...deps(async () => ({ failed: 'x' })), transcript: async () => ({ ok: true as const, lines: [{ start: 0, end: 10, text: 'a' }, { start: 13_000, end: 13_010, text: 'b' }] }) }, /runs about 3\.6 hours; a carousel can be cut from a YouTube video of up to 3 hours/],
      [{ ...deps(async () => ({ failed: 'x' })), transcript: async () => ({ ok: false as const, failed: { ok: false as const, code: 'unavailable' as const, reason: 'It has no transcript to find the moment in.' } }) }, /no transcript/],
    ] as const) {
      const h = hooks()
      await huntTalk({ service: {} as never, row, request: base(), ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d as never })
      expect(h.fail).toHaveBeenCalledWith(expect.stringMatching(why), expect.anything())
      expect((d as unknown as { cutSlide: ReturnType<typeof vi.fn> }).cutSlide).not.toHaveBeenCalled()
    }
    const h = hooks()
    const blocked = { ...(ctx() as object), blocked: new Set([neverRepostKey('youtube', '@talks')]) }
    const d = deps(async () => ({ failed: 'x' }))
    await huntTalk({ service: {} as never, row, request: base(), ctx: blocked as never, costRefs: [], fresh: [], timeLeft: () => 400_000, hooks: h, deps: d })
    expect(h.fail).toHaveBeenCalled()
    expect(d.pick).not.toHaveBeenCalled()
  })
})

describe('ENG-1330 — a very-high-quality (4K) video', () => {
  const lines: TranscriptLine[] = Array.from({ length: 100 }, (_, i) => ({ start: i * 40, end: i * 40 + 40, text: `line ${i}` }))
  const ctx = () => ({ sink: { service: {}, workspaceId: 'w', actorUserId: 'u' }, blocked: new Set<string>(), brief: { offLimits: [] }, workDirs: [] as string[] }) as never
  const row = { id: 'reel-4k', client_workspace_id: 'w', requested_by: 'u' }
  const hooks = () => ({ save: vi.fn(async () => true), fail: vi.fn(async () => undefined), finish: vi.fn(async () => undefined) })
  it('the question names the price, the total and the video (a video found by name has no link of the operator\'s)', () => {
    expect(heavyPriceQuestion(7, 'https://www.youtube.com/watch?v=z6gH_v0buUc')).toBe('This YouTube video (https://www.youtube.com/watch?v=z6gH_v0buUc) is filmed in very high quality (4K), so cutting it into slides costs $1.50 a slide instead of 55¢: about $10.50 for 7 slides. Nothing was started or charged. Reply "yes" and I\'ll make it at that price, or paste a different video.')
  })
  it('the price agreed: every part is waited for longer', async () => {
    const cutSlide = vi.fn(async ({ moment: m }: { moment: TalkMoment }) => ({ clip: clip(m.startSeconds) }))
    const request = { format: 'carousel', moments: { url: 'https://www.youtube.com/watch?v=z6gH_v0buUc', slides: 7, subtitles: [], highQuality: 'confirmed' }, plan: { status: 'hunting', pages: [template], dropped: [] } } as unknown as StyledRequest
    await huntTalk({ service: {} as never, row, request, ctx: ctx(), costRefs: [], fresh: [], timeLeft: () => 415_000, hooks: hooks(), deps: {
      oembed: async () => ({ handle: '@a16z', title: 'Building a Company in Stealth' }),
      transcript: async () => ({ ok: true as const, lines }),
      pick: async () => ({ moments: [100, 300, 500, 700, 900, 1100, 1300].map((t) => moment(t)), spares: [] }),
      cutSlide: cutSlide as never,
    } })
    expect(cutSlide.mock.calls[0][0]).toMatchObject({ heavy: true })
  })
})
