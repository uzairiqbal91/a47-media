import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ReelSegment } from '@/lib/ai/reel/reel-models'

// Mock ONLY the LLM call; keep the real parseAIResponse (3-layer JSON fallback).
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai/openrouter'
import { isStructuredBrief, parseBriefToSpec } from '@/lib/ai/reel/parse-brief'

const mockCall = vi.mocked(callOpenRouter)

// The A47 "2.5 hours saved" production brief — VO lines + timecodes + on-screen text +
// direction (🎬) + hashtags. A structured brief, NOT a bare script.
const A47_BRIEF = `🎬 Reel Brief — Marketing teams using AI
Duration: 45–60s · 9:16 vertical

Script
[0:00–0:04] Hook: "Your team isn't slow. They're doing AI's job."
🎬 Direction: Deadpan, straight to camera.
[0:04–0:09] "Marketing teams using AI are saving 2.5 hours per person, per day."
[0:09–0:18] "Competitor research. Twelve tabs open. AI does it in minutes."
[0:18–0:27] "Content briefs. 45 minutes down to five."
[0:27–0:36] "Ad copy variations. AI writes them all."
[0:36–0:46] "Personalised emails. Monthly reports. AI handles the grunt work."
[0:46–0:57] CTA: "Not replacing your team. Giving them their time back. Link in bio."

Text on Screen
0:00  Your team isn't slow.
0:04  2.5 hours saved per person, per day
0:09  01 — Competitor Research

Caption
Your team isn't slow. #AIMarketing #ContentStrategy`

// A brollShot with valid cinematography-vocabulary values.
const shot = (prompt: string) => ({
  prompt,
  shotSize: 'MS',
  angle: 'eye',
  shotType: 'cutaway',
  movement: 'push-in',
})

// Canned LLM output for the A47 brief — the SAME { voDurationSec, spans[] } shape the
// derivation emits, with the brief's own timecodes honored (7 contiguous spans, 0→57s).
const CANNED_BRIEF_PLAN = {
  voDurationSec: 57,
  spans: [
    { vinRole: 'open_loop', startSec: 0, endSec: 4, captionText: "Your team isn't slow. They're doing AI's job.", overlay: { kind: 'hook', text: "Your team isn't slow." }, brollShot: shot('a still office, no one moving') },
    { vinRole: 'credibility', startSec: 4, endSec: 9, captionText: 'Marketing teams using AI are saving 2.5 hours per person, per day.', overlay: { kind: 'stat', text: '2.5 hours saved per person, per day', emphasisText: '2.5' }, brollShot: shot('a clock, hands spinning back') },
    { vinRole: 'escalation', startSec: 9, endSec: 18, captionText: 'Competitor research. Twelve tabs open. AI does it in minutes.', overlay: { kind: 'task', text: 'Competitor Research', emphasisText: '01' }, brollShot: shot('twelve browser tabs collapsing to one') },
    { vinRole: 'escalation', startSec: 18, endSec: 27, captionText: 'Content briefs. 45 minutes down to five.', brollShot: shot('a brief writing itself') },
    { vinRole: 'escalation', startSec: 27, endSec: 36, captionText: 'Ad copy variations. AI writes them all.', brollShot: shot('ad variations fanning out') },
    { vinRole: 'escalation', startSec: 36, endSec: 46, captionText: 'Personalised emails. Monthly reports. AI handles the grunt work.', brollShot: shot('an inbox clearing itself') },
    { vinRole: 'payoff', startSec: 46, endSec: 57, captionText: 'Not replacing your team. Giving them their time back. Link in bio.', overlay: { kind: 'cta', text: 'A47 builds AI content systems' }, brollShot: shot('a calm confident close') },
  ],
}

beforeEach(() => {
  mockCall.mockReset()
})

describe('isStructuredBrief', () => {
  it('detects a full production brief (timecodes + on-screen + direction + hashtags)', () => {
    expect(isStructuredBrief(A47_BRIEF)).toBe(true)
  })

  it('rejects a one-line idea', () => {
    expect(isStructuredBrief('Make a punchy ad about my coffee subscription')).toBe(false)
  })

  it('rejects a plain spoken script paragraph (no brief structure)', () => {
    const script = 'This is the smallest camera I have ever owned. It clips onto anything. Link in bio.'
    expect(isStructuredBrief(script)).toBe(false)
  })

  it('needs at least two signals — a lone timecode is not enough', () => {
    expect(isStructuredBrief('At 0:04 the product appears and we cut away.')).toBe(false)
  })

  it('returns false for empty input', () => {
    expect(isStructuredBrief('')).toBe(false)
    expect(isStructuredBrief('   ')).toBe(false)
  })
})

describe('parseBriefToSpec', () => {
  it('honors the brief timecodes → 7 contiguous segments with A/B kinds (ugc_ad)', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify(CANNED_BRIEF_PLAN))

    const spec = await parseBriefToSpec({ brief: A47_BRIEF, reelFormat: 'ugc_ad' })

    expect(spec.reelFormat).toBe('ugc_ad')
    expect(spec.segments).toHaveLength(7)

    // Timecodes are honored end-to-end (tile 0 → 57, no gaps).
    expect(spec.segments[0].startSec).toBe(0)
    expect(spec.segments.at(-1)!.endSec).toBe(57)
    spec.segments.reduce((prevEnd, seg: ReelSegment) => {
      expect(seg.startSec).toBe(prevEnd)
      return seg.endSec
    }, 0)

    // ugc_ad A/B: open_loop + payoff → A-roll (presenter); the rest → b-roll cutaway.
    expect(spec.segments[0].kind).toBe('aroll')
    expect(spec.segments.at(-1)!.kind).toBe('aroll')
    expect(spec.segments[1].kind).toBe('broll')

    // The overlay's emphasis fragment survives (coral number).
    expect(spec.segments[1].overlay?.emphasisText).toBe('2.5')
  })

  it('faceless makes every span b-roll', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify(CANNED_BRIEF_PLAN))
    const spec = await parseBriefToSpec({ brief: A47_BRIEF, reelFormat: 'faceless' })
    expect(spec.segments.every(s => s.kind === 'broll')).toBe(true)
  })

  it('retries once on malformed output, then succeeds', async () => {
    mockCall
      .mockResolvedValueOnce('not json at all')
      .mockResolvedValueOnce(JSON.stringify(CANNED_BRIEF_PLAN))

    const spec = await parseBriefToSpec({ brief: A47_BRIEF, reelFormat: 'ugc_ad' })
    expect(spec.segments).toHaveLength(7)
    expect(mockCall).toHaveBeenCalledTimes(2)
  })

  it('throws after max attempts when the plan stays invalid', async () => {
    mockCall.mockResolvedValue(JSON.stringify({ voDurationSec: 57, spans: [] }))
    await expect(parseBriefToSpec({ brief: A47_BRIEF, reelFormat: 'ugc_ad' }))
      .rejects.toThrow(/failed to parse a valid ReelSpec/)
  })

  it('requires a non-empty brief', async () => {
    await expect(parseBriefToSpec({ brief: '   ', reelFormat: 'ugc_ad' }))
      .rejects.toThrow(/brief is required/)
  })
})
