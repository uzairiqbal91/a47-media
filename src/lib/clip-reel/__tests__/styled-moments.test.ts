// @vitest-environment node
/** ENG-1297 — a one-video carousel's storyboard: moments inside the video, in order, never repeated. */
import { clipBreaks } from '../clip-edges'
import { describe, expect, it, vi } from 'vitest'

import { enoughMoments, pastTheEnd, pickStoryMoments, readMoments, storyboardSystem, timedLines } from '../styled-moments'

const m = (start: number, end: number, headline = `beat ${start}`) => ({ start_seconds: start, end_seconds: end, headline, body: 'b', shows: 's' })

describe('readMoments — PURE', () => {
  it('the story sets the lengths (ENG-1317): the cover and the slides as long as their moments, up to 60 s, in order', () => {
    const got = readMoments({ moments: [m(6.5, 14), m(30, 40), m(15, 25), m(45, 70), m(71, 140)] }, 7, 140)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[6.5, 14], [15, 25], [30, 40], [45, 70], [71, 131]])
  })

  it('with the video\'s breaks, every edge lands on a clean one: no sentence cut, no slide inside the one before', () => {
    const said = (from: number, text: string) => text.split(' ').map((t, i) => ({ text: t, start: from + i * 0.4, end: from + i * 0.4 + 0.35 }))
    const words = [...said(1, 'Video is hard.'), ...said(10, 'Now one prompt makes a whole video from your notes.'), ...said(20, 'It ships today.')]
    const breaks = clipBreaks(words, [9.5])
    // The cover asked 1–1.9 s (ends mid-sentence, then too short: on to 2 s), a slide 12–16 s (starts
    // mid-sentence: back to it, onto the new shot just before it), one 19.5–20.6 s (ends mid-sentence,
    // then on to its 3 s minimum).
    const got = readMoments({ moments: [m(1, 1.9), m(12, 16), m(19.5, 20.6)] }, 3, 30, breaks)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[0.88, 2.88], [9.54, 16], [19.5, 22.5]])
  })

  it('a slide starting inside the one before starts where it ended; too little left, or the cover\'s own moment, is dropped', () => {
    const got = readMoments({ moments: [m(0, 4), m(10, 20), m(18, 28), m(26, 29), m(2, 9)] }, 7, 93)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[0, 4], [10, 20], [20, 28]])
  })

  it('times past the video\'s end are cut to it or dropped; an unusable cover gives way to the earliest usable moment', () => {
    expect(readMoments({ moments: [m(2, 5), m(85, 120), m(128, 140)] }, 7, 93).map((x) => [x.startSeconds, x.endSeconds])).toEqual([[2, 5], [85, 93]])
    expect(readMoments({ moments: [m(120, 125), m(10, 20)] }, 7, 93).map((x) => [x.startSeconds, x.endSeconds])).toEqual([[10, 20]])
    expect(readMoments({ moments: [m(120, 125)] }, 7, 93)).toEqual([])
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

describe('timedLines — PURE (the storyboard\'s true clock)', () => {
  it('a line ends at a sentence end, a pause over 0.8 s, or 14 words', () => {
    const w = (text: string, start: number) => ({ text, start, end: start + 0.3 })
    const lines = timedLines([w('Everyone', 6.5), w('knows.', 6.9), w('Making', 7.4), w('video', 7.8), w('Today', 84), w('we', 84.4), w('launch.', 84.8)])
    expect(lines).toEqual([
      { start: 6.5, end: 7.2, text: 'Everyone knows.' },
      { start: 7.4, end: 8.1, text: 'Making video' },
      { start: 84, end: 85.1, text: 'Today we launch.' },
    ])
    const long = timedLines(Array.from({ length: 20 }, (_, i) => w(`w${i}`, i * 0.4)))
    expect(long.map((l) => l.text.split(' ').length)).toEqual([14, 6])
  })

  it('the storyboard is told the speech\'s true times', async () => {
    const call = vi.fn(async () => ({ content: JSON.stringify({ moments: [m(1, 5), m(10, 20), m(22, 30), m(32, 40), m(42, 50), m(52, 60)] }), finishReason: 'stop', model: 'g', usage: null, costUsd: 0.01, requestId: 'gen' }))
    await pickStoryMoments({ service: { from: () => ({ insert: async () => ({ error: null }) }) } as never, workspaceId: 'ws', actorUserId: 'u', videoPath: __filename, bytes: 1000, seconds: 93, slides: 6, account: '@v', spoken: [{ text: 'Today', start: 84, end: 84.3 }, { text: 'we', start: 84.4, end: 84.6 }, { text: 'launch.', start: 84.7, end: 85 }], costRefs: [], timeLeft: () => 200_000, call: call as never })
    const user = String((call.mock.calls[0] as unknown[])[2])
    expect(user).toMatch(/TRUE time/)
    expect(user).toMatch(/\[84\.0–85\.0\] Today we launch\./)
  })
})

describe('readMoments — review of #1704', () => {
  it('a slide that carries on from the cover\'s sentence starts after the cover instead of being dropped', () => {
    const m = (a: number, b: number) => ({ start_seconds: a, end_seconds: b, headline: 'h', body: 'b', shows: 's' })
    const said = (from: number, text: string) => text.split(' ').map((t, i) => ({ text: t, start: from + i * 0.4, end: from + i * 0.4 + 0.35 }))
    const breaks = clipBreaks([...said(10, 'one two three four five six seven eight nine ten eleven twelve thirteen.'), ...said(16, 'more words here and there and everywhere now.'), ...said(25, 'last bit of the story told here.')], [])
    const got = readMoments({ moments: [m(10, 13), m(13, 24), m(25, 34)] }, 3, 60, breaks)
    expect(got).toHaveLength(3)
    expect(got[1].startSeconds).toBeGreaterThanOrEqual(got[0].endSeconds)
  })
})

describe('staging, 15 Oct — a cover placed past the video\'s end', () => {
  const m = (a: number, b: number, h = 'h') => ({ start_seconds: a, end_seconds: b, headline: h, body: 'b', shows: 's' })
  it('no longer sinks the storyboard: the earliest usable moment is the cover', () => {
    const got = readMoments({ moments: [m(106.5, 112), m(6.5, 17.5, 'a'), m(17.5, 25, 'b'), m(25.3, 33.5, 'c')] }, 7, 93.25)
    expect(got.map((x) => [x.startSeconds, x.endSeconds])).toEqual([[6.5, 17.5], [17.5, 25], [25.3, 33.5]])
    expect(got[0].headline).toBe('a')
  })
  it('names the moments past the end for the re-ask', () => {
    expect(pastTheEnd({ moments: [m(106.5, 112), m(6.5, 17.5), m(90, 95)] }, 93.25)).toEqual(['moment 1 (the cover) at 106.5–112 s', 'moment 3 at 90–95 s'])
  })
})
