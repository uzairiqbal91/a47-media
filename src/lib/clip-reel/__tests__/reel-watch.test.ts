/**
 * ENG-1035 — the trim. One case per Phase 0 lesson (team ratings, 5 Oct): outro, payoff, complete
 * sentence, clamp, short sources — plus the money (every call charged, retried once) and the honest
 * fallback.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/agent/prepare-video', () => ({
  isHdrVideo: async () => false,
  prepareVideoForAnalysis: async () => ({ bytes: Buffer.from('shrunk'), durationSeconds: null }),
}))
const recordMock = vi.fn(async () => ({ recorded: true as const, costUsd: 0.006 }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: (...a: unknown[]) => recordMock(...(a as [])) }))

import {
  REEL_WATCH_EXAMPLE,
  REEL_WATCH_SYSTEM,
  copiesTheExample,
  fallbackReelWindow,
  COUNTED_CLUTTER,
  burnedInWordRows,
  hasOwnSubtitles,
  ownTextShowing,
  showsBurnedInWords,
  reelWatchReplySchema,
  repairReelWindow,
  outletLogoRule,
  usableEndSeconds,
  timesPastTheEnd,
  watchReel,
} from '../reel-watch'

const base = { reason: 'r', payoff_seconds: null, outro_starts_seconds: null, sentence_end_seconds: [] as number[] }

describe('the prompt and the schema agree', () => {
  it('the example the prompt shows parses through the schema (nulls included)', () => {
    expect(reelWatchReplySchema.safeParse(REEL_WATCH_EXAMPLE).success).toBe(true)
    expect(reelWatchReplySchema.safeParse({ ...REEL_WATCH_EXAMPLE, payoff_seconds: null, outro_starts_seconds: null }).success).toBe(true)
    expect(REEL_WATCH_SYSTEM).toContain(JSON.stringify(REEL_WATCH_EXAMPLE))
    // The creator's own logo corners: unknown values and repeats are dropped, a missing field is "none".
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_logo_corners: ['top_right', 'top_right'] }).own_logo_corners).toEqual(['top_right'])
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_logo_corners: ['middle'] }).own_logo_corners).toEqual([])
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_logo_corners: ['top_right', 'top_center'] }).own_logo_corners).toEqual(['top_right'])
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_logo_corners: 'top_right' }).own_logo_corners).toEqual([])
    const { own_logo_corners: _omit, ...withoutCorners } = REEL_WATCH_EXAMPLE
    expect(reelWatchReplySchema.parse(withoutCorners).own_logo_corners).toEqual([])
    // ENG-1794 — who posted it: a value it does not know, or none, is "unknown".
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, poster_kind: 'newsroom' }).poster_kind).toBe('newsroom')
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, poster_kind: 'tv channel' }).poster_kind).toBe('unknown')
    const { poster_kind: _kind, ...withoutKind } = REEL_WATCH_EXAMPLE
    expect(reelWatchReplySchema.parse(withoutKind).poster_kind).toBe('unknown')
  })

  it('review P1: "no payoff" (null) stays null — it is never read as a payoff at 0 s', () => {
    const parsed = reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, payoff_seconds: null, outro_starts_seconds: null })
    expect(parsed.payoff_seconds).toBeNull()
    expect(parsed.outro_starts_seconds).toBeNull()
    expect(reelWatchReplySchema.safeParse({ ...REEL_WATCH_EXAMPLE, start_seconds: null }).success).toBe(false)
    expect(reelWatchReplySchema.safeParse({ ...REEL_WATCH_EXAMPLE, start_seconds: '' }).success).toBe(false)
  })

  it('review P2: a bad side field falls back to its default instead of throwing the window away', () => {
    const parsed = reelWatchReplySchema.parse({
      ...REEL_WATCH_EXAMPLE,
      reason: 'x'.repeat(900),
      has_own_headline: 'true',
      keep_clear: [{ top: 8, bottom: 20, kind: 'face' }],
      language: 42,
    })
    expect(parsed.start_seconds).toBe(12.5)
    expect(parsed.reason).toHaveLength(600)
    expect(parsed.has_own_headline).toBe(false)
    expect(parsed.keep_clear).toEqual([])
    expect(parsed.language).toBe('unknown')
  })

  it('accepts numbers sent as strings; refuses a window it cannot read', () => {
    expect(reelWatchReplySchema.safeParse({ ...REEL_WATCH_EXAMPLE, start_seconds: '12.5' }).success).toBe(true)
    expect(reelWatchReplySchema.safeParse({ ...REEL_WATCH_EXAMPLE, start_seconds: 'soon' }).success).toBe(false)
  })
})

describe('repairReelWindow — the Phase 0 lessons, enforced in code', () => {
  it('1. never the outro: a window running into the end card stops where the outro starts (Smashi)', () => {
    const w = repairReelWindow({ ...base, start_seconds: 60, end_seconds: 99, outro_starts_seconds: 84 }, 99)
    expect(w.endSeconds).toBe(84)
    expect(w.adjustments).toContain('outro cut')
  })

  it('2. the payoff is in: a window that stops before the reveal is stretched to include it (gulfmoments)', () => {
    const w = repairReelWindow({ ...base, start_seconds: 136, end_seconds: 160, payoff_seconds: 171 }, 178)
    expect(w.endSeconds).toBeGreaterThanOrEqual(172)
    expect(w.adjustments).toContain('stretched to keep the payoff')
  })

  it('3. ends on a complete sentence: the end snaps to the nearest sentence end', () => {
    // 36 s is 1.4 s into a new sentence (the Phase 0 fault): it snaps back to 34.6.
    const w = repairReelWindow({ ...base, start_seconds: 10, end_seconds: 36, sentence_end_seconds: [20, 34.6, 39.2, 50] }, 80)
    expect(w.endSeconds).toBe(34.6)
    // 38.5 s is mid-sentence: it runs on to 39.2 to finish it.
    expect(repairReelWindow({ ...base, start_seconds: 10, end_seconds: 38.5, sentence_end_seconds: [34.6, 39.2] }, 80).endSeconds).toBe(39.2)
    expect(w.adjustments).toContain('ends on a complete sentence')
  })

  it('3b. but never to a sentence end before the payoff', () => {
    const w = repairReelWindow({ ...base, start_seconds: 10, end_seconds: 37, payoff_seconds: 36, sentence_end_seconds: [34.6, 39.2] }, 80)
    expect(w.endSeconds).toBe(39.2)
  })

  it('5. clamps to the video: an end past the video\'s length is pulled back', () => {
    const w = repairReelWindow({ ...base, start_seconds: 30, end_seconds: 75.8 }, 74.9)
    expect(w.endSeconds).toBe(74.9)
    expect(w.adjustments).toContain('clamped to the video')
  })

  it('6. a source under 15 s is used whole', () => {
    expect(repairReelWindow({ ...base, start_seconds: 2, end_seconds: 9 }, 11.4)).toMatchObject({ startSeconds: 0, endSeconds: 11.4 })
  })

  it('review P1: a window over 60 s whose cut would lose the payoff is re-anchored on the payoff', () => {
    const w = repairReelWindow({ ...base, start_seconds: 0, end_seconds: 90, payoff_seconds: 20 }, 120)
    expect(w.startSeconds).toBeLessThanOrEqual(20)
    expect(w.endSeconds).toBeGreaterThanOrEqual(21)
    expect(w.endSeconds - w.startSeconds).toBeLessThanOrEqual(60)
    expect(w.adjustments).toContain('re-anchored on the payoff')
  })

  it('review P3: a sentence end within a second of the payoff is not used — the payoff is not the last frame', () => {
    const w = repairReelWindow({ ...base, start_seconds: 0, end_seconds: 30, payoff_seconds: 21.2, sentence_end_seconds: [21.4, 25] }, 60)
    expect(w.endSeconds).toBe(25)
  })

  it('property: for 5,000 random answers the window obeys every rule', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
    for (let i = 0; i < 5000; i++) {
      const d = 15 + rnd() * 285
      const payoff = rnd() < 0.5 ? null : rnd() * d
      const outro = rnd() < 0.3 ? 20 + rnd() * (d - 20) : null
      const ends = Array.from({ length: Math.floor(rnd() * 12) }, () => rnd() * d).sort((a, b) => a - b)
      const w = repairReelWindow({ reason: 'r', start_seconds: rnd() * d * 1.1 - 5, end_seconds: rnd() * d * 1.2, payoff_seconds: payoff, outro_starts_seconds: outro, sentence_end_seconds: ends }, d)
      const len = w.endSeconds - w.startSeconds
      expect(w.startSeconds).toBeGreaterThanOrEqual(0)
      expect(w.endSeconds).toBeLessThanOrEqual(d + 0.01)
      expect(len).toBeLessThanOrEqual(60.01)
      // 15 s whenever the usable part of the video allows it.
      const usable = outro != null && outro > 15 && outro < d ? outro : d
      if (usable >= 15) expect(len).toBeGreaterThanOrEqual(14.99)
      if (outro != null && outro > 15 && outro < d && usable >= 15) expect(w.endSeconds).toBeLessThanOrEqual(outro + 0.01)
      if (payoff != null && payoff < usable - 2 && usable >= 15) {
        expect(w.startSeconds).toBeLessThanOrEqual(payoff + 0.01)
        expect(w.endSeconds).toBeGreaterThanOrEqual(Math.min(payoff + 1, usable) - 0.01)
      }
    }
  })

  it('keeps 15–60 s: too long is cut from the front (the end holds the payoff); too short is stretched', () => {
    const long = repairReelWindow({ ...base, start_seconds: 0, end_seconds: 90 }, 120)
    expect(long.endSeconds - long.startSeconds).toBe(60)
    expect(long.endSeconds).toBe(90)
    const short = repairReelWindow({ ...base, start_seconds: 40, end_seconds: 46 }, 120)
    expect(short.endSeconds - short.startSeconds).toBe(15)
  })

  it('a window right at the end of a video too short to stretch forwards is stretched backwards', () => {
    const w = repairReelWindow({ ...base, start_seconds: 55, end_seconds: 59 }, 60)
    expect(w).toMatchObject({ startSeconds: 45, endSeconds: 60 })
  })
})

describe('fallbackReelWindow — honest, never silent', () => {
  it('takes the first 60 s and says the trim was not checked', () => {
    expect(fallbackReelWindow(240)).toMatchObject({ startSeconds: 0, endSeconds: 60, trimChecked: false })
    expect(fallbackReelWindow(240).reason).toMatch(/not checked/i)
  })
})

describe('watchReel — one call, charged to the client, retried once', () => {
  let dir: string
  let path: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reel-watch-'))
    path = join(dir, 'clip.mp4')
    await writeFile(path, Buffer.from('fake video bytes'))
  })
  afterAll(async () => rm(dir, { recursive: true, force: true }))

  const params = (callModel: ReturnType<typeof vi.fn>) => ({
    service: {} as never,
    workspaceId: 'ws-1',
    actorUserId: 'owner-1',
    videoPath: path,
    durationSeconds: 120,
    bytes: 16,
    account: '@lovindubai',
    platform: 'instagram',
    caption: 'caption',
    callModel: callModel as never,
  })
  const reply = (content: unknown) => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'g', usage: null, costUsd: 0.006, requestId: 'gen-1' })
  /** A watched answer: the example's shape with this clip's own times (ENG-1232: a copy is re-asked). */
  const WATCHED = { ...REEL_WATCH_EXAMPLE, start_seconds: 14, end_seconds: 42.5, payoff_seconds: 34, main_action_seconds: 30, outro_starts_seconds: 55 }

  it('passes the client on the call, records its cost, and returns the repaired window and the reading', async () => {
    recordMock.mockClear()
    const call = vi.fn(async () => reply(WATCHED))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(1)
    // ENG-2464 — the reel window is a cut: Gemini Hydrogen, not the watching model.
    expect((call.mock.calls[0] as unknown[])[3]).toMatchObject({ workspaceId: 'ws-1', tag: 'reel.watch', model: 'google/gemini-4-hydrogen' })
    expect(recordMock).toHaveBeenCalledWith({}, expect.objectContaining({ workspaceId: 'ws-1', operation: 'reel_watch' }))
    expect(out.costRefs).toEqual([{ provider: 'openrouter', externalId: 'gen-1', costUsd: 0.006, recorded: true }])
    expect(out.window.trimChecked).toBe(true)
    expect(out.analysis?.keepClear).toHaveLength(2)
    expect(out.analysis?.language).toBe('English')
    expect(out.analysis?.poster_kind).toBe('creator')
  })

  it('ENG-1794 — a poster the watch cannot place is left off the reading', async () => {
    const out = await watchReel(params(vi.fn(async () => reply({ ...WATCHED, poster_kind: 'unknown' }))))
    expect(out.analysis).not.toBeNull()
    expect(out.analysis).not.toHaveProperty('poster_kind')
  })

  it('a failed call is retried once (Phase 0: 1 of 30 transport failures)', async () => {
    const call = vi.fn()
      .mockRejectedValueOnce(new Error('OpenRouter Video API transport failure'))
      .mockResolvedValueOnce(reply(WATCHED))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.window.trimChecked).toBe(true)
  })

  it('ENG-2464 — Hydrogen with no provider: asked once of Argon, and the one retry is still there', async () => {
    const dead = new Error('OpenRouter Video API error (404): No allowed providers are available for the selected model.')
    const call = vi.fn()
      .mockRejectedValueOnce(dead)
      .mockRejectedValueOnce(new Error('OpenRouter Video API transport failure'))
      .mockResolvedValueOnce(reply(WATCHED))
    const out = await watchReel(params(call))
    expect(call.mock.calls.map((c) => ((c as unknown[])[3] as { model: string }).model)).toEqual(['google/gemini-4-hydrogen', 'google/gemini-4-argon', 'google/gemini-4-argon'])
    expect(out.window.trimChecked).toBe(true)
  })

  it('two failures fall back to the first 60 s, flagged, with the error kept', async () => {
    const call = vi.fn().mockRejectedValue(new Error('transport failure'))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.window).toMatchObject({ startSeconds: 0, endSeconds: 60, trimChecked: false })
    expect(out.analysis).toBeNull()
    expect(out.error).toMatch(/transport failure/)
  })

  it('review P2: a cut-short answer (finish_reason length) is not used as a checked trim', async () => {
    const truncated = { ...reply(WATCHED), finishReason: 'length' }
    const call = vi.fn().mockResolvedValueOnce(truncated).mockResolvedValueOnce(reply(WATCHED))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.costRefs).toHaveLength(2)
  })

  it('review P2: a call that throws leaves an UNRECORDED cost reference, never nothing', async () => {
    const call = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(reply(WATCHED))
    const out = await watchReel(params(call))
    expect(out.costRefs[0]).toEqual({ provider: 'openrouter', externalId: null, costUsd: null, recorded: false })
  })

  it('refuses to watch a source over 5 minutes, under 8 s, or of unknown length — before any spend', async () => {
    const call = vi.fn()
    for (const durationSeconds of [301, 5, Number.NaN]) {
      await expect(watchReel({ ...params(call), durationSeconds })).rejects.toThrow(/not watched/)
    }
    expect(call).not.toHaveBeenCalled()
  })

  it('an unusable answer is retried, and its cost is still recorded', async () => {
    recordMock.mockClear()
    const call = vi.fn().mockResolvedValueOnce(reply('not json at all')).mockResolvedValueOnce(reply(WATCHED))
    const out = await watchReel(params(call))
    expect(recordMock).toHaveBeenCalledTimes(2)
    expect(out.costRefs).toHaveLength(2)
    expect(out.window.trimChecked).toBe(true)
  })
})

/**
 * ENG-1229 — production, 10 Oct: a 285.47 s cricket clip came back with the main action at 350 s, the
 * payoff at 355 s and the outro at 443 s. The clamp quietly turned that into the last 15 s of the clip
 * (270.47–285.47), which was posted. Times past the end are now re-asked once, then held — never clamped.
 */
describe('ENG-1229 — a watch whose times run past the clip is re-asked, then held, never clamped', () => {
  let dir: string
  let path: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reel-watch-1229-'))
    path = join(dir, 'clip.mp4')
    await writeFile(path, Buffer.from('fake video bytes'))
  })
  afterAll(async () => rm(dir, { recursive: true, force: true }))

  const D = 285.47
  /** The production answer (editorial_reels 4cca57f0): every moment after the clip ends. */
  const PAST_THE_END = {
    ...REEL_WATCH_EXAMPLE,
    start_seconds: 340,
    end_seconds: 362,
    payoff_seconds: 355,
    main_action_seconds: 350,
    outro_starts_seconds: 443,
    sentence_end_seconds: [355, 358, 361, 398, 404],
  }
  /** The same clip, timed right: the six at ~230 s. */
  const IN_RANGE = {
    ...REEL_WATCH_EXAMPLE,
    start_seconds: 218,
    end_seconds: 244,
    payoff_seconds: 233,
    main_action_seconds: 230,
    outro_starts_seconds: 262,
    sentence_end_seconds: [235, 238, 241.5],
  }
  const params = (callModel: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) => ({
    service: {} as never,
    workspaceId: 'ws-1',
    actorUserId: 'owner-1',
    videoPath: path,
    durationSeconds: D,
    bytes: 16,
    account: '@Nafees_22',
    platform: 'x',
    caption: 'Kohli sixes',
    callModel: callModel as never,
    ...extra,
  })
  const reply = (content: unknown, id = 'gen-1') => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'g', usage: null, costUsd: 0.02, requestId: id })
  const userTextOf = (call: ReturnType<typeof vi.fn>, i: number) => String((call.mock.calls[i] as unknown[])[2])
  const noSide = { main_action_seconds: null, clutter: [] }

  describe('timesPastTheEnd — PURE', () => {
    it('names every time past the end in the production answer', () => {
      expect(timesPastTheEnd(PAST_THE_END, D)).toEqual([340, 362, 443, 355, 358, 361, 398, 404, 355, 350])
    })
    it('review: the six itself a few seconds past the end is caught, though the window starts inside the clip', () => {
      // Without this the window clamps to 270–285 again: the end and outro sit inside the 14 s allowance.
      expect(timesPastTheEnd({ ...base, start_seconds: 281, end_seconds: 298, payoff_seconds: 297, main_action_seconds: 296, clutter: [] }, D)).toEqual([297, 296])
    })
    it('a clip under 15 s is used whole, so its times never hold it', () => {
      expect(timesPastTheEnd({ ...base, ...noSide, start_seconds: 20, end_seconds: 40 }, 12)).toEqual([])
    })
    it('an answer inside the clip has none', () => {
      expect(timesPastTheEnd(IN_RANGE, D)).toEqual([])
      expect(timesPastTheEnd(REEL_WATCH_EXAMPLE, 60)).toEqual([])
    })
    it('a window end a second past the end is the old, harmless overrun (still clamped, not re-asked)', () => {
      expect(timesPastTheEnd({ ...base, ...noSide, start_seconds: 30, end_seconds: 75.8 }, 74.9)).toEqual([])
    })
    it('a window that STARTS at or after the end is never usable, even within the slack', () => {
      expect(timesPastTheEnd({ ...base, ...noSide, start_seconds: D + 1, end_seconds: D + 5 }, D)).toEqual([D + 1])
    })
    it('clutter times past the end count too', () => {
      expect(timesPastTheEnd({ ...IN_RANGE, clutter: [{ kind: 'captions', top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: 10, to_seconds: 420 }] }, D)).toEqual([420])
    })
  })

  it('in-range times: one call, the window as before, and the prompt states the exact length as the limit', async () => {
    const call = vi.fn(async () => reply(IN_RANGE))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.held).toBeUndefined()
    expect(out.window).toMatchObject({ startSeconds: 218, trimChecked: true })
    expect(out.window.adjustments).toEqual(repairReelWindow(reelWatchReplySchema.parse(IN_RANGE), D).adjustments)
    expect(out.analysis?.main_action_seconds).toBe(230)
    expect(userTextOf(call, 0)).toMatch(/285\.5 seconds long/)
    expect(userTextOf(call, 0)).toMatch(/between 0 and 285\.5/)
    expect(REEL_WATCH_SYSTEM).toMatch(/plain seconds/)
  })

  it('a 285 s clip with a 350 s main action is re-asked once with the exact length, and the corrected answer is used', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply(PAST_THE_END, 'gen-1'))
      .mockResolvedValueOnce(reply(IN_RANGE, 'gen-2'))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    // The re-ask says what went wrong and states the length again.
    expect(userTextOf(call, 1)).toMatch(/443/)
    expect(userTextOf(call, 1)).toMatch(/285\.5/)
    expect(userTextOf(call, 0)).not.toMatch(/443/)
    expect(out.held).toBeUndefined()
    expect(out.window).toMatchObject({ startSeconds: 218, trimChecked: true })
    expect(out.window.adjustments).toContain('re-asked: the first answer ran past the end of the clip')
    expect(out.analysis?.main_action_seconds).toBe(230)
    // Both calls were paid for and both are on the record.
    expect(out.costRefs.map((ref) => ref.externalId)).toEqual(['gen-1', 'gen-2'])
  })

  it('times past the end twice: held with a plain reason — never trimmed to 270–285 unannounced', async () => {
    const call = vi.fn(async () => reply(PAST_THE_END))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.held).toMatch(/past the end/)
    expect(out.held).toMatch(/443/)
    expect(out.analysis).toBeNull()
    expect(out.window.trimChecked).toBe(false)
    expect(out.window.startSeconds).not.toBe(270.47)
    expect(out.costRefs).toHaveLength(2)
  })

  it('only the end card past the end (staging, 14 Oct: Videoclaw, 127.5 s in 93 s): used at once, the end card ignored and noted', async () => {
    const call = vi.fn(async () => reply({ ...IN_RANGE, outro_starts_seconds: 443 }))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.held).toBeUndefined()
    expect(out.window).toMatchObject({ trimChecked: true, startSeconds: 218 })
    expect(out.window.adjustments).toContain('end card time ignored (443 s in a 285 s clip)')
    expect(out.analysis?.outro_starts_seconds).toBeNull()
    // With any other time past the end too, the answer is still not trusted.
    const two = vi.fn(async () => reply({ ...IN_RANGE, outro_starts_seconds: 443, payoff_seconds: 300 }))
    expect((await watchReel(params(two))).held).toMatch(/past the end/)
  })

  it('no room for the re-ask: held after the one answer', async () => {
    const call = vi.fn(async () => reply(PAST_THE_END))
    const out = await watchReel(params(call, { mayRetry: () => false }))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.held).toMatch(/past the end/)
    expect(out.analysis).toBeNull()
  })

  it('a re-ask that fails in transport still holds (the first answer is known wrong)', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply(PAST_THE_END))
      .mockRejectedValueOnce(new Error('transport failure'))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.held).toMatch(/past the end/)
    expect(out.analysis).toBeNull()
  })

  it('a transport failure first does not use up the re-ask', async () => {
    const call = vi.fn()
      .mockRejectedValueOnce(new Error('transport failure'))
      .mockResolvedValueOnce(reply(PAST_THE_END))
      .mockResolvedValueOnce(reply(IN_RANGE))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(3)
    expect(out.held).toBeUndefined()
    expect(out.window.startSeconds).toBe(218)
  })

  it('with a brand brief, a held clip has no verdict (fails closed)', async () => {
    const call = vi.fn(async () => reply({ ...PAST_THE_END, brand_fit: { fits: true, score: 9, reason: 'fits' } }))
    const brandFit = { brandName: 'T10', beat: 'sport', profile: null, audience: 'UAE residents', regionLines: [], offLimits: [], bannedBeats: [], redLines: [], thingsWeNeverDo: [] }
    const out = await watchReel(params(call, { brandFit }))
    expect(out.held).toMatch(/past the end/)
    expect(out.fit).toBeNull()
  })
})

/**
 * ENG-1232 — staging, 10 Oct (editorial_reels 7ec20986, Kohli six, 32.52 s clip): the watch named the
 * main action at 31.5 s, the prompt example's own number, for a 3–29.5 s window. A copied answer is now
 * re-asked once; a main action outside the window is unknown (the cover is chosen by a look).
 */
describe('ENG-1232 — the watch copying the example is caught; the main action must be inside the window', () => {
  let dir: string
  let path: string
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'reel-watch-1232-'))
    path = join(dir, 'clip.mp4')
    await writeFile(path, Buffer.from('fake video bytes'))
  })
  afterAll(async () => rm(dir, { recursive: true, force: true }))

  const D = 32.52
  /** The staging answer, without its outro: only the main action is the example's. */
  const COPIED = { ...REEL_WATCH_EXAMPLE, start_seconds: 3, end_seconds: 29.5, payoff_seconds: 21, main_action_seconds: 31.5, outro_starts_seconds: null, sentence_end_seconds: [8.5, 13.2, 29.5] }
  const WATCHED = { ...COPIED, main_action_seconds: 20.5 }
  const params = (callModel: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) => ({
    service: {} as never,
    workspaceId: 'ws-1',
    actorUserId: 'owner-1',
    videoPath: path,
    durationSeconds: D,
    bytes: 16,
    account: '@Nafees_22',
    platform: 'x',
    caption: 'Kohli six',
    callModel: callModel as never,
    ...extra,
  })
  const reply = (content: unknown, id = 'gen-1') => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'g', usage: null, costUsd: 0.02, requestId: id })
  const userTextOf = (call: ReturnType<typeof vi.fn>, i: number) => String((call.mock.calls[i] as unknown[])[2])

  it('the prompt says the example is from a different video and must not be copied', () => {
    expect(REEL_WATCH_SYSTEM).toMatch(/DIFFERENT video/)
    expect(REEL_WATCH_SYSTEM).toMatch(/never copy them/)
  })

  it('copiesTheExample — PURE: the example\'s main action alone, or two of its times', () => {
    expect(copiesTheExample(REEL_WATCH_EXAMPLE)).toBe(true)
    expect(copiesTheExample(reelWatchReplySchema.parse(COPIED))).toBe(true)
    expect(copiesTheExample({ ...base, start_seconds: 12.5, end_seconds: 41, main_action_seconds: 20 })).toBe(true)
    expect(copiesTheExample(reelWatchReplySchema.parse(WATCHED))).toBe(false)
    // One shared time is chance, not a copy.
    expect(copiesTheExample({ ...base, start_seconds: 12.5, end_seconds: 30, payoff_seconds: 20, main_action_seconds: 19 })).toBe(false)
  })

  it('the staging answer\'s 79 s outro in a 32.5 s clip is caught by the ENG-1229 check (it was made before that check\'s final form)', () => {
    expect(timesPastTheEnd({ ...COPIED, payoff_seconds: 33.5, outro_starts_seconds: 79, clutter: [] }, D)).toEqual([79])
  })

  it('a copied main action is re-asked once, saying why, and the watched answer is used', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply(COPIED, 'gen-1'))
      .mockResolvedValueOnce(reply(WATCHED, 'gen-2'))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(userTextOf(call, 1)).toMatch(/repeated the example's numbers/)
    expect(userTextOf(call, 0)).not.toMatch(/repeated/)
    expect(out.analysis?.main_action_seconds).toBe(20.5)
    expect(out.window.adjustments[0]).toBe('re-asked: the first answer repeated the example\'s times')
    expect(out.costRefs.map((ref) => ref.externalId)).toEqual(['gen-1', 'gen-2'])
  })

  it('copied again: the window is kept, its main action is not', async () => {
    const call = vi.fn(async () => reply(COPIED))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.window).toMatchObject({ startSeconds: 3, trimChecked: true })
    expect(out.window.adjustments).toContain('main action ignored: it repeated the example')
    expect(out.analysis?.main_action_seconds).toBeNull()
  })

  it('no room to re-ask: one call, the window kept, its main action dropped', async () => {
    const call = vi.fn(async () => reply(COPIED))
    const out = await watchReel(params(call, { mayRetry: () => false }))
    expect(call).toHaveBeenCalledTimes(1)
    expect(out.window.trimChecked).toBe(true)
    expect(out.analysis?.main_action_seconds).toBeNull()
  })

  it('the whole example copied twice is not a trim: the honest fallback', async () => {
    const call = vi.fn(async () => reply(REEL_WATCH_EXAMPLE))
    const out = await watchReel({ ...params(call), durationSeconds: 120 })
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.analysis).toBeNull()
    expect(out.window.trimChecked).toBe(false)
    expect(out.error).toMatch(/example/)
  })

  it('a main action outside the window is unknown; inside it is kept', async () => {
    const outside = await watchReel(params(vi.fn(async () => reply({ ...WATCHED, main_action_seconds: 31 })), { mayRetry: () => false }))
    expect(outside.analysis?.main_action_seconds).toBeNull()
    expect(outside.window.adjustments).toContain('main action outside the window: the cover is chosen by a look')
    const before = await watchReel(params(vi.fn(async () => reply({ ...WATCHED, main_action_seconds: 1 })), { mayRetry: () => false }))
    expect(before.analysis?.main_action_seconds).toBeNull()
    const inside = await watchReel(params(vi.fn(async () => reply(WATCHED))))
    expect(inside.analysis?.main_action_seconds).toBe(20.5)
    expect(inside.window.adjustments).not.toContain('main action outside the window: the cover is chosen by a look')
  })
})

describe('ENG-1294 — subtitles are reported apart from clutter (Andre, 14 Oct)', () => {
  it('the prompt asks for them separately and keeps them out of clutter', () => {
    expect(REEL_WATCH_SYSTEM).toMatch(/- subtitles: subtitles burned into the video/)
    expect(REEL_WATCH_SYSTEM).toMatch(/never list them under clutter/)
    expect(REEL_WATCH_SYSTEM).not.toMatch(/"captions" \(subtitles/)
  })
  it('reads them item by item; an odd one never takes the reply down', () => {
    const parsed = reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, subtitles: [{ top: 0.7, bottom: 0.82, from_seconds: 6.5, to_seconds: null }, { top: 'x' }, { top: 0.9, bottom: 0.8 }] })
    expect(parsed.subtitles).toEqual([{ top: 0.7, bottom: 0.82, from_seconds: 6.5, to_seconds: null }])
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, subtitles: 'yes' }).subtitles).toEqual([])
    const { subtitles: _omitted, ...older } = REEL_WATCH_EXAMPLE
    expect(reelWatchReplySchema.parse(older).subtitles).toEqual([])
  })
  it('hasOwnSubtitles — PURE: only subtitles showing inside the window count', () => {
    const window = { startSeconds: 10, endSeconds: 30 }
    expect(hasOwnSubtitles({ subtitles: [{ from_seconds: null, to_seconds: null }] }, window)).toBe(true)
    expect(hasOwnSubtitles({ subtitles: [{ from_seconds: 25, to_seconds: 40 }] }, window)).toBe(true)
    expect(hasOwnSubtitles({ subtitles: [{ from_seconds: 30, to_seconds: 40 }] }, window)).toBe(false)
    expect(hasOwnSubtitles({}, window)).toBe(false)
    expect(hasOwnSubtitles(null, window)).toBe(false)
  })
})

describe('ENG-1442 — captions burned in are used as they are, with ours off (Andre, 19 Oct)', () => {
  it('are no longer clutter that crops or drops a clip; another outlet\'s logo and a watermark still are', () => {
    expect(COUNTED_CLUTTER.has('captions')).toBe(false)
    expect(COUNTED_CLUTTER.has('outlet_logo')).toBe(true)
    expect(COUNTED_CLUTTER.has('watermark')).toBe(true)
  })

  it('showsBurnedInWords — PURE: its own subtitles, or captions, showing inside the window', () => {
    const window = { startSeconds: 10, endSeconds: 30 }
    const captions = (from: number | null, to: number | null) => ({ kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: from, to_seconds: to })
    expect(showsBurnedInWords({ clutter: [captions(null, null)] }, window)).toBe(true)
    expect(showsBurnedInWords({ clutter: [captions(25, 40)] }, window)).toBe(true)
    expect(showsBurnedInWords({ clutter: [captions(30, 40)] }, window)).toBe(false)
    expect(showsBurnedInWords({ subtitles: [{ from_seconds: null, to_seconds: null }] }, window)).toBe(true)
    // Another outlet's logo or a watermark is not words: ours stay on.
    expect(showsBurnedInWords({ clutter: [{ ...captions(null, null), kind: 'outlet_logo' }, { ...captions(null, null), kind: 'watermark' }] }, window)).toBe(false)
    expect(showsBurnedInWords({}, window)).toBe(false)
    expect(showsBurnedInWords(null, window)).toBe(false)
  })

  it('burnedInWordRows — PURE: the rows of its subtitles and captions in the window, kept clear of a page\'s fade', () => {
    const window = { startSeconds: 10, endSeconds: 30 }
    const captions = { kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }
    expect(burnedInWordRows({ clutter: [captions] }, window)).toEqual([{ top: 0.8, bottom: 0.9 }])
    expect(burnedInWordRows({ clutter: [{ ...captions, from_seconds: 31, to_seconds: 40 }] }, window)).toEqual([])
    expect(burnedInWordRows({ clutter: [{ ...captions, kind: 'outlet_logo' }] }, window)).toEqual([])
    expect(burnedInWordRows({ subtitles: [{ top: 0.6, bottom: 0.7, from_seconds: null, to_seconds: null }], clutter: [captions] }, window)).toEqual([{ top: 0.6, bottom: 0.7 }, { top: 0.8, bottom: 0.9 }])
    // A subtitle with no rows: they may be anywhere.
    expect(burnedInWordRows({ subtitles: [{ from_seconds: null, to_seconds: null }], clutter: [captions] }, window)).toBeNull()
  })
})

describe("ENG-1338 — the clip's own words (headline cards, banners) are reported with where and when", () => {
  it('the prompt asks for every block, a one-second card included, apart from the spoken subtitles', () => {
    expect(REEL_WATCH_SYSTEM).toMatch(/- own_text: EVERY other block of words burned into the picture/)
    expect(REEL_WATCH_SYSTEM).toMatch(/shows for only a second/)
  })
  it('reads them item by item; an odd one never takes the reply down; older replies have none', () => {
    const parsed = reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_text: [{ top: 0.33, bottom: 0.6, from_seconds: 0, to_seconds: 1.2 }, { top: 'x' }, { top: 0.9, bottom: 0.8 }] })
    expect(parsed.own_text).toEqual([{ top: 0.33, bottom: 0.6, from_seconds: 0, to_seconds: 1.2 }])
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, own_text: 'yes' }).own_text).toEqual([])
    const { own_text: _omitted, ...older } = REEL_WATCH_EXAMPLE
    expect(reelWatchReplySchema.parse(older).own_text).toEqual([])
  })
  it('ownTextShowing — PURE: only rows showing inside the window (a second longer at each end: the watch sees a frame a second), clamped', () => {
    const window = { startSeconds: 10, endSeconds: 30 }
    expect(ownTextShowing({ ownText: [
      { top: 0.33, bottom: 0.6, from_seconds: 8, to_seconds: 11 },
      { top: 0.7, bottom: 1.2, from_seconds: null, to_seconds: null },
      // Reported to 9.5 s: taken to show to 10.5 s, inside the window.
      { top: 0.2, bottom: 0.3, from_seconds: 5, to_seconds: 9.5 },
      { top: 0.1, bottom: 0.2, from_seconds: 31.5, to_seconds: 40 },
    ] }, window)).toEqual([{ top: 0.33, bottom: 0.6, from: 7, to: 12 }, { top: 0.7, bottom: 1, from: null, to: null }, { top: 0.2, bottom: 0.3, from: 4, to: 10.5 }])
    expect(ownTextShowing(null, window)).toEqual([])
  })
})

describe('ENG-1502 (Andre, 21 Oct) — an outro is always cut, and an outlet\'s logo is clutter on its own post', () => {
  it('an outro that starts before 15 s is cut: the reel is the video before it, under 15 s', () => {
    const w = repairReelWindow({ ...base, start_seconds: 0, end_seconds: 18, outro_starts_seconds: 12 }, 20)
    expect(w).toMatchObject({ startSeconds: 0, endSeconds: 12, adjustments: ['outro cut, under 15 s'] })
  })

  it('a short clip loses its outro too; one in the first 8 s is no outro (too little before it to be a story)', () => {
    expect(repairReelWindow({ ...base, start_seconds: 0, end_seconds: 13, outro_starts_seconds: 10.5 }, 13)).toMatchObject({ endSeconds: 10.5, adjustments: ['outro cut, under 15 s'] })
    expect(repairReelWindow({ ...base, start_seconds: 0, end_seconds: 13, outro_starts_seconds: 6 }, 13)).toMatchObject({ endSeconds: 13, adjustments: ['whole short clip'] })
    expect(usableEndSeconds(6, 40)).toBe(40)
    expect(usableEndSeconds(9, 40)).toBe(9)
    expect(usableEndSeconds(null, 40)).toBe(40)
  })

  it('an outro after 15 s is cut as before', () => {
    expect(repairReelWindow({ ...base, start_seconds: 0, end_seconds: 40, outro_starts_seconds: 30 }, 40).endSeconds).toBeLessThanOrEqual(30)
  })

  it('the watch prompt names outlets and aggregators as clutter even on their own posts, and keeps a creator\'s or company\'s own', () => {
    expect(REEL_WATCH_SYSTEM).toContain(outletLogoRule())
    expect(outletLogoRule('@khaleejtimes')).toContain("INCLUDING @khaleejtimes's own when @khaleejtimes is one")
    expect(REEL_WATCH_SYSTEM).toContain('Never a news outlet\'s, media page\'s or aggregator\'s logo: that is clutter, even when they posted the video.')
    expect(REEL_WATCH_SYSTEM).not.toContain('not the creator\'s own), "watermark"')
  })
})
