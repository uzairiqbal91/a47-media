// @vitest-environment node
/**
 * ENG-1326 — a 6–8 slide carousel from a long YouTube video: its transcript picks the moments (read
 * in parts when long), 2 spares besides; every quote checked against the transcript.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import type { TranscriptLine } from '@/lib/ingest/youtube-moment'
import { checkMoment, pickTalkMoments, readTalkMoments, transcriptParts, transcriptSeconds, YOUTUBE_CAROUSEL_MAX_SECONDS } from '../youtube-storyboard'

// A talk: one sentence every 10 s, "point N" said at N*100 s.
const lines: TranscriptLine[] = Array.from({ length: 400 }, (_, i) => ({
  start: i * 10,
  end: i * 10 + 10,
  text: i % 10 === 0 ? `Here is point number ${i / 10} about building a company that lasts.` : `filler sentence ${i} with nothing much to say here.`,
}))
const at = (n: number, seconds = 20) => ({ start: n * 100, end: n * 100 + seconds, quote: `Here is point number ${n} about building`, headline: `Point ${n}`, body: `Point ${n}.`, shows: `Point ${n}` })

describe('reading a long transcript', () => {
  it('is up to 3 hours; its length is its last line', () => {
    expect(YOUTUBE_CAROUSEL_MAX_SECONDS).toBe(10_800)
    expect(transcriptSeconds(lines)).toBe(4000)
  })
  it('is read in consecutive parts that keep every line once', () => {
    const parts = transcriptParts(lines, 5_000)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.flat()).toEqual(lines)
  })
})

describe('a moment holds only when its quote is said inside it', () => {
  it('a usable window with its words', () => {
    expect(checkMoment(at(3), lines, { min: 6, max: 60 })).toMatchObject({ startSeconds: 300, endSeconds: 320, headline: 'Point 3' })
  })
  it('never a quote said elsewhere, a made-up one, too short, too long, or past the end', () => {
    expect(checkMoment({ ...at(3), start: 500, end: 520 }, lines, { min: 6, max: 60 })).toBeNull()
    expect(checkMoment({ ...at(3), quote: 'we are launching a rocket today' }, lines, { min: 6, max: 60 })).toBeNull()
    expect(checkMoment(at(3, 3), lines, { min: 6, max: 60 })).toBeNull()
    expect(checkMoment(at(3, 90), lines, { min: 6, max: 60 })).toBeNull()
    expect(checkMoment({ ...at(3), start: 5000, end: 5020 }, lines, { min: 6, max: 60 })).toBeNull()
  })
})

describe('the final pick', () => {
  it('Andre, 16 Oct — the cover, then the slides in the model\'s story order, never overlapping; spares overlap nothing kept', () => {
    const got = readTalkMoments({ cover: at(30, 10), slides: [at(9), at(2), at(5), { ...at(5), start: 505, end: 525 }, at(30)], spares: [at(2), at(12), at(20), at(25)] }, lines, 8)
    expect(got.moments.map((m) => m.startSeconds)).toEqual([3000, 900, 200, 500])
    expect(got.spares.map((m) => m.startSeconds)).toEqual([1200, 2000])
  })
  it('at most the slides asked for', () => {
    const got = readTalkMoments({ cover: at(0, 10), slides: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => at(n)) }, lines, 6)
    expect(got.moments).toHaveLength(6)
  })
  it('no usable cover is no storyboard', () => {
    expect(readTalkMoments({ cover: at(3, 50), slides: [at(4)] }, lines, 6).moments).toEqual([])
  })
})

describe('picking the moments', () => {
  const service = {} as never
  const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop', costUsd: 0.01, requestId: 'gen' })
  const full = { cover: at(30, 10), slides: [1, 4, 8, 12, 16, 20, 24].map((n) => at(n)), spares: [at(26), at(28)] }
  it('a transcript that fits one read is one call; the cost is recorded', async () => {
    const call = vi.fn(async () => reply(full))
    const costRefs: never[] = []
    const got = await pickTalkMoments({ service, workspaceId: 'w', actorUserId: 'u', lines, slides: 8, focus: 'best advice for founders', costRefs, timeLeft: () => 300_000, call: call as never })
    expect('moments' in got && got.moments).toHaveLength(8)
    expect('spares' in got && got.spares).toHaveLength(2)
    expect(call).toHaveBeenCalledTimes(1)
    expect((call.mock.calls[0] as unknown[])[1]).toContain('best advice for founders')
    expect(costRefs).toHaveLength(1)
  })
  it('too few is asked again once; still too few is refused plainly', async () => {
    const call = vi.fn(async () => reply({ cover: at(30, 10), slides: [at(1)] }))
    const got = await pickTalkMoments({ service, workspaceId: 'w', actorUserId: 'u', lines, slides: 8, costRefs: [], timeLeft: () => 300_000, call: call as never })
    expect(call).toHaveBeenCalledTimes(2)
    expect(got).toEqual({ failed: 'its transcript could not be cut into 8 moments (only 2 held)' })
  })
  it('a 3-hour talk is read in parts side by side; the final pick reads only their moments', async () => {
    const long: TranscriptLine[] = Array.from({ length: 1080 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: i % 10 === 0 ? `Here is point number ${i / 10} about building a company that lasts, and ${'more words '.repeat(12)}` : `filler sentence ${i} ${'padding '.repeat(15)}` }))
    const call = vi.fn(async (system: string, user: string) => {
      if (system.includes('one part')) {
        const first = Number(/\[(\d+)s\]/.exec(user)?.[1] ?? 0)
        const n = Math.ceil(first / 100)
        return reply({ moments: [at(n + 1), at(n + 3), at(n + 5)] })
      }
      return reply(full)
    })
    const got = await pickTalkMoments({ service, workspaceId: 'w', actorUserId: 'u', lines: long, slides: 8, costRefs: [], timeLeft: () => 300_000, call: call as never })
    const partCalls = call.mock.calls.filter(([system]) => (system as string).includes('one part'))
    expect(partCalls.length).toBeGreaterThan(1)
    const final = call.mock.calls.find(([system]) => !(system as string).includes('one part'))
    expect((final?.[1] as string).length).toBeLessThan(60_000)
    expect('moments' in got && got.moments).toHaveLength(8)
  })
})
