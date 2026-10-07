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
  fallbackReelWindow,
  reelWatchReplySchema,
  repairReelWindow,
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

  it('passes the client on the call, records its cost, and returns the repaired window and the reading', async () => {
    recordMock.mockClear()
    const call = vi.fn(async () => reply(REEL_WATCH_EXAMPLE))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(1)
    expect((call.mock.calls[0] as unknown[])[3]).toMatchObject({ workspaceId: 'ws-1', tag: 'reel.watch' })
    expect(recordMock).toHaveBeenCalledWith({}, expect.objectContaining({ workspaceId: 'ws-1', operation: 'reel_watch' }))
    expect(out.costRefs).toEqual([{ provider: 'openrouter', externalId: 'gen-1', costUsd: 0.006, recorded: true }])
    expect(out.window.trimChecked).toBe(true)
    expect(out.analysis?.keepClear).toHaveLength(2)
    expect(out.analysis?.language).toBe('English')
  })

  it('a failed call is retried once (Phase 0: 1 of 30 transport failures)', async () => {
    const call = vi.fn()
      .mockRejectedValueOnce(new Error('OpenRouter Video API transport failure'))
      .mockResolvedValueOnce(reply(REEL_WATCH_EXAMPLE))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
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
    const truncated = { ...reply(REEL_WATCH_EXAMPLE), finishReason: 'length' }
    const call = vi.fn().mockResolvedValueOnce(truncated).mockResolvedValueOnce(reply(REEL_WATCH_EXAMPLE))
    const out = await watchReel(params(call))
    expect(call).toHaveBeenCalledTimes(2)
    expect(out.costRefs).toHaveLength(2)
  })

  it('review P2: a call that throws leaves an UNRECORDED cost reference, never nothing', async () => {
    const call = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(reply(REEL_WATCH_EXAMPLE))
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
    const call = vi.fn().mockResolvedValueOnce(reply('not json at all')).mockResolvedValueOnce(reply(REEL_WATCH_EXAMPLE))
    const out = await watchReel(params(call))
    expect(recordMock).toHaveBeenCalledTimes(2)
    expect(out.costRefs).toHaveLength(2)
    expect(out.window.trimChecked).toBe(true)
  })
})
