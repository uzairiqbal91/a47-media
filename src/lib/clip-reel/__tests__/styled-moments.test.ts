// @vitest-environment node
/** ENG-1297 — a one-video carousel's storyboard: moments inside the video, in order, never repeated. */
import { describe, expect, it, vi } from 'vitest'

import { enoughMoments, pickStoryMoments, readMoments, storyboardSystem } from '../styled-moments'

const m = (start: number, end: number, headline = `beat ${start}`) => ({ start_seconds: start, end_seconds: end, headline, body: 'b', shows: 's' })

describe('readMoments — PURE', () => {
  it('keeps the cover short, the slides in order and inside the video', () => {
    const got = readMoments({ moments: [m(6.5, 14), m(30, 40), m(15, 25), m(45, 70)] }, 7, 93)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[6.5, 12.5], [15, 25], [30, 40], [45, 60]])
  })

  it('a slide starting inside the one before starts where it ended; too little left, or the cover\'s own moment, is dropped', () => {
    const got = readMoments({ moments: [m(0, 4), m(10, 20), m(18, 28), m(26, 29), m(2, 9)] }, 7, 93)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[0, 4], [10, 20], [20, 28]])
  })

  it('times past the video\'s end are cut to it or dropped; an unusable cover leaves nothing', () => {
    expect(readMoments({ moments: [m(2, 5), m(85, 120), m(128, 140)] }, 7, 93).map((x) => [x.startSeconds, x.endSeconds])).toEqual([[2, 5], [85, 93]])
    expect(readMoments({ moments: [m(120, 125), m(10, 20)] }, 7, 93)).toEqual([])
    expect(readMoments('nonsense', 7, 93)).toEqual([])
    expect(readMoments([m(1, 5), m(10, 20)], 7, 93)).toHaveLength(2)
  })

  it('at most the slides asked; the words are cut to the style\'s boxes', () => {
    const many = readMoments({ moments: [m(0, 5), ...Array.from({ length: 9 }, (_, i) => m(10 + i * 8, 16 + i * 8, 'x'.repeat(90)))] }, 6, 93)
    expect(many).toHaveLength(6)
    expect(many[1].headline).toHaveLength(60)
  })

  it('one short is enough for 6+ slides; fewer must all come', () => {
    expect(enoughMoments(7)).toBe(6)
    expect(enoughMoments(4)).toBe(4)
  })
})

describe('pickStoryMoments', () => {
  const base = { service: { from: () => ({ insert: async () => ({ error: null }) }) } as never, workspaceId: 'ws', actorUserId: 'u', videoPath: __filename, bytes: 1000, seconds: 93, slides: 6, account: '@videoclaw', costRefs: [], timeLeft: () => 200_000 }
  const reply = (moments: unknown[]) => ({ content: JSON.stringify({ moments }), finishReason: 'stop', model: 'g', usage: null, costUsd: 0.01, requestId: 'gen' })

  it('asks once more when too few moments are usable, saying why; then uses the better answer', async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(reply([m(1, 5), m(10, 20)]))
      .mockResolvedValueOnce(reply([m(1, 5), m(10, 20), m(22, 30), m(32, 40), m(42, 50), m(52, 60)]))
    const out = await pickStoryMoments({ ...base, costRefs: [], call: call as never })
    expect('moments' in out && out.moments).toHaveLength(6)
    expect(String((call.mock.calls[1] as unknown[])[2])).toMatch(/only 2 usable slides/)
  })

  it('one short of the count is asked again first, and accepted only after that (staging, 14 Oct: 6 of 7, never asked again)', async () => {
    const five = [m(1, 5), m(10, 20), m(22, 30), m(32, 40), m(42, 50)]
    const call = vi.fn()
      .mockResolvedValueOnce(reply(five))
      .mockResolvedValueOnce(reply([...five, m(52, 60)]))
    const out = await pickStoryMoments({ ...base, costRefs: [], call: call as never })
    expect(call).toHaveBeenCalledTimes(2)
    expect('moments' in out && out.moments).toHaveLength(6)
    const short = vi.fn(async () => reply(five))
    const kept = await pickStoryMoments({ ...base, costRefs: [], call: short as never })
    expect(short).toHaveBeenCalledTimes(2)
    expect('moments' in kept && kept.moments).toHaveLength(5)
  })

  it('still too few: refused with the reason, never a short carousel passed off as asked', async () => {
    const call = vi.fn(async () => reply([m(1, 5)]))
    const out = await pickStoryMoments({ ...base, costRefs: [], call: call as never })
    expect(out).toMatchObject({ failed: expect.stringMatching(/could not be cut into 6 moments/) })
  })

  it('the prompt asks for distinct moments in story order, the cover the hook, no end card', () => {
    const system = storyboardSystem(7)
    expect(system).toMatch(/exactly 7 slides/)
    expect(system).toMatch(/Slide 1 is the cover: the hook/)
    expect(system).toMatch(/Never the end card/)
    expect(system).toMatch(/No two slides show the same thing/)
    expect(system).toMatch(/The LAST slide closes the story/)
    expect(system).toMatch(/ends BEFORE the next beat begins/)
  })
})
