// @vitest-environment node
/**
 * ENG-1177 (10 Oct, reel 4cca57f0) — the cover shows the main action: the frame at the moment the
 * watch named comes first and sharpness only breaks a tie; when that moment is not in the reel (the
 * watch named 350 s of a 285 s clip) a look picks the frame showing it, not the sharpest frame.
 */
import { describe, expect, it, vi } from 'vitest'

import { NEAR_SHARPNESS_SHARE, actionFrameAmong, nearestActionFrame } from '../reel-cover'
import { describeMarks, parseActionPick, parseCoverLook, pickActionFrame } from '../cover-look'
import { REEL_WATCH_SYSTEM } from '../reel-watch'

const f = (seconds: number, sharpness: number, flat = false) => ({ seconds, sharpness, flat, png: Buffer.from(`f${seconds}`) })

describe('(b) the frame at the main action', () => {
  it('is preferred over a sharper frame a second away', () => {
    const frames = [f(5, 1500), f(5.5, 1200), f(6, 800), f(6.5, 900), f(7, 1400)]
    expect(nearestActionFrame(frames, 6)?.seconds).toBe(6)
  })

  it('sharpness only breaks a tie in distance', () => {
    expect(nearestActionFrame([f(5.5, 700), f(6.5, 900)], 6)?.seconds).toBe(6.5)
  })

  it('a frame blurred far below its neighbours (motion blur) gives way to the next-closest', () => {
    const blurred = 1000 * NEAR_SHARPNESS_SHARE * 0.5
    expect(nearestActionFrame([f(5.5, 1000), f(6, blurred), f(6.5, 600)], 6)?.seconds).toBe(5.5)
  })

  it('flat frames never count; all flat = none', () => {
    expect(nearestActionFrame([f(6, 2000, true), f(6.5, 300)], 6)?.seconds).toBe(6.5)
    expect(nearestActionFrame([f(6, 2000, true)], 6)).toBeNull()
  })
})

describe('the main action when the watch\'s moment is not in the reel', () => {
  it('a look picks the frame that shows it — not the sharpest one', async () => {
    const frames = [f(1, 1000), f(3, 600), f(5, 900, true), f(7, 500)]
    const choose = vi.fn(async (pngs: readonly Buffer[]) => {
      // Flat frames are never offered.
      expect(pngs).toHaveLength(3)
      return 1
    })
    expect((await actionFrameAmong(frames, choose))?.seconds).toBe(3)
  })

  it('a picked frame blurred far below the sharpest gives way to the sharpest', async () => {
    expect((await actionFrameAmong([f(1, 1000), f(3, 100)], async () => 1))?.seconds).toBe(1)
  })

  it('no look, no answer, a bad answer or a failed look: the sharpest', async () => {
    const frames = [f(1, 2000), f(3, 400)]
    expect((await actionFrameAmong(frames))?.seconds).toBe(1)
    expect((await actionFrameAmong(frames, async () => null))?.seconds).toBe(1)
    expect((await actionFrameAmong(frames, async () => 9))?.seconds).toBe(1)
    expect((await actionFrameAmong(frames, async () => { throw new Error('down') }))?.seconds).toBe(1)
  })

  it('the look is asked for the action itself, not the aftermath, and its reply is read 1-based', async () => {
    const call = vi.fn(async (..._a: unknown[]) => ({ content: '{"frame": 2}', finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const picked = await pickActionFrame([Buffer.alloc(0), Buffer.alloc(0)].map(() => tinyPng), 'Kohli hits a six', { call: call as never })
    expect(picked).toMatchObject({ value: 1, called: true })
    expect(call.mock.calls[0][0]).toMatch(/the shot, goal, catch, wicket or six/)
    expect(call.mock.calls[0][0]).toMatch(/not the celebration, the replay graphic, the crowd or a player resting afterwards/)
    expect(call.mock.calls[0][0]).toMatch(/Kohli hits a six/)
    expect(parseActionPick({ frame: null }, 4)).toBeNull()
    expect(parseActionPick({ frame: 5 }, 4)).toBeNull()
    expect(parseActionPick('nonsense', 4)).toBeNull()
  })

  it('the watch is told the main action is the moment it happens (for sport, the six itself)', () => {
    expect(REEL_WATCH_SYSTEM).toMatch(/main_action_seconds: inside your window, the moment the main action HAPPENS/)
    expect(REEL_WATCH_SYSTEM).toMatch(/the shot, goal, catch, wicket or six itself/)
    expect(REEL_WATCH_SYSTEM).toMatch(/Sharpness matters only between equally good moments/)
  })
})

describe('the look at a cover', () => {
  it('reads boxes item by item and drops a malformed one', () => {
    const look = parseCoverLook({
      marks: [
        { kind: 'ad_board', left: 0, top: 0.3, right: 0.6, bottom: 0.45 },
        { kind: 'overlay_text', left: 0.7, top: 0.8, right: 0.98, bottom: 0.9 },
        { kind: 'shirt_sponsor', left: 0.1, top: 0.1, right: 0.2, bottom: 0.2 },
        { kind: 'overlay_logo', left: 0.5, top: 0.5, right: 0.4, bottom: 0.6 },
      ],
      faces: [{ left: 0.4, top: 0.2, right: 0.5, bottom: 0.33 }, { left: 2 }],
    })
    expect(look?.marks.map((m) => m.kind)).toEqual(['ad_board', 'overlay_text'])
    expect(look?.faces).toHaveLength(1)
    // What could not be read is counted, so a check never reads it as "nothing left".
    expect(look?.unreadable).toBe(2)
    expect(parseCoverLook({ nope: true })).toBeNull()
  })

  it('reads a 0–1000 box (Gemini\'s own scale) as fractions', () => {
    expect(parseCoverLook({ marks: [{ kind: 'ad_board', left: 0, top: 630, right: 1000, bottom: 900 }], faces: [] })?.marks[0])
      .toEqual({ kind: 'ad_board', left: 0, top: 0.63, right: 1, bottom: 0.9 })
  })

  it('names what remained in plain words', () => {
    expect(describeMarks([{ kind: 'overlay_text', left: 0, top: 0, right: 1, bottom: 1 }])).toBe('text')
    expect(describeMarks([
      { kind: 'overlay_text', left: 0, top: 0, right: 1, bottom: 1 },
      { kind: 'ad_board', left: 0, top: 0, right: 1, bottom: 1 },
      { kind: 'overlay_text', left: 0, top: 0, right: 1, bottom: 1 },
    ])).toBe('text and board advertising')
  })
})

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
