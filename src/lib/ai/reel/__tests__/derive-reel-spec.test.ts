import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  SHOT_ANGLES,
  SHOT_MOVEMENTS,
  SHOT_SIZES,
  SHOT_TYPES,
} from '@/lib/ai/shot-vocabulary'
import type { ReelSegment } from '@/lib/ai/reel/reel-models'

// Mock ONLY the LLM call; keep the real parseAIResponse (3-layer JSON fallback).
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai/openrouter'
import { deriveReelSpec } from '@/lib/ai/reel/derive-reel-spec'

const mockCall = vi.mocked(callOpenRouter)

// The A47 "2.5 hours saved" script fixture:
// hook → 2.5hr stat → 4 numbered task beats → soft CTA.
const SCRIPT = [
  'What if you could get 2.5 hours back every single day?',
  'Our AI marketing team saves you 2.5 hours a day, every day.',
  'One: Competitor Research, done for you.',
  'Two: Content Briefs, written in seconds.',
  'Three: Ad Creative Variations at scale.',
  'Four: Email and Reporting, fully automated.',
  'Get your 2.5 hours back — try it today.',
].join(' ')

// Canned LLM plan. A brollShot is planned for EVERY span (used verbatim by the
// faceless format; dropped for A-roll spans in ugc_ad). The "Content Briefs" beat
// is 15s (> 12s max) so it exercises the clip-splitting path.
const CANNED_PLAN = {
  voDurationSec: 60,
  spans: [
    {
      vinRole: 'open_loop',
      startSec: 0,
      endSec: 3,
      captionText: 'What if you could get 2.5 hours back every single day?',
      overlay: { kind: 'hook', text: 'Get 2.5 hours back. Every day.', emphasisText: '2.5' },
      brollShot: { prompt: 'A creator leaning into camera on a clean set', shotSize: 'MS', angle: 'eye', shotType: 'cameo', movement: 'push-in' },
    },
    {
      vinRole: 'credibility',
      startSec: 3,
      endSec: 8,
      captionText: 'Our AI marketing team saves you 2.5 hours a day, every day.',
      overlay: { kind: 'stat', text: '2.5 hours saved daily', emphasisText: '2.5' },
      brollShot: { prompt: 'Insert of a dashboard reading 2.5 hours saved', shotSize: 'ECU', angle: 'eye', shotType: 'insert', movement: 'static' },
    },
    {
      vinRole: 'credibility',
      startSec: 8,
      endSec: 20,
      captionText: 'One: Competitor Research, done for you.',
      overlay: { kind: 'task', text: 'Competitor Research', emphasisText: '1' },
      brollShot: { prompt: 'Insert of a competitor research report', shotSize: 'CU', angle: 'high', shotType: 'insert', movement: 'pan' },
    },
    {
      vinRole: 'escalation',
      startSec: 20,
      endSec: 35,
      captionText: 'Two: Content Briefs, written in seconds.',
      overlay: { kind: 'task', text: 'Content Briefs', emphasisText: '2' },
      brollShot: { prompt: 'Insert of content briefs generating on screen', shotSize: 'CU', angle: 'eye', shotType: 'insert', movement: 'push-in' },
    },
    {
      vinRole: 'escalation',
      startSec: 35,
      endSec: 45,
      captionText: 'Three: Ad Creative Variations at scale.',
      overlay: { kind: 'task', text: 'Ad Creative Variations', emphasisText: '3' },
      brollShot: { prompt: 'Cutaway of an ad creative variation grid', shotSize: 'CS', angle: 'eye', shotType: 'cutaway', movement: 'dolly' },
    },
    {
      vinRole: 'escalation',
      startSec: 45,
      endSec: 54,
      captionText: 'Four: Email and Reporting, fully automated.',
      overlay: { kind: 'task', text: 'Email & Reporting', emphasisText: '4' },
      brollShot: { prompt: 'Insert of an automated email and report', shotSize: 'CU', angle: 'eye', shotType: 'insert', movement: 'push-in' },
    },
    {
      vinRole: 'payoff',
      startSec: 54,
      endSec: 60,
      captionText: 'Get your 2.5 hours back — try it today.',
      overlay: { kind: 'cta', text: 'Try it today' },
      brollShot: { prompt: 'A creator smiling to camera on a clean set', shotSize: 'MS', angle: 'eye', shotType: 'cameo', movement: 'static' },
    },
  ],
}

function assertMonotonic(segments: ReelSegment[]): void {
  let prevEnd = 0
  for (const seg of segments) {
    expect(seg.endSec).toBeGreaterThan(seg.startSec)
    expect(seg.startSec).toBeGreaterThanOrEqual(prevEnd)
    prevEnd = seg.endSec
  }
}

function assertValidBrollShot(seg: ReelSegment): void {
  expect(seg.brollShot).toBeDefined()
  const shot = seg.brollShot!
  expect(shot.prompt.length).toBeGreaterThan(0)
  expect(SHOT_SIZES).toContain(shot.shotSize)
  expect(SHOT_ANGLES).toContain(shot.angle)
  expect(SHOT_TYPES).toContain(shot.shotType)
  expect(SHOT_MOVEMENTS).toContain(shot.movement)
}

beforeEach(() => {
  mockCall.mockReset()
})

describe('deriveReelSpec', () => {
  describe('ugc_ad format', () => {
    it('assigns hook + CTA to A-roll and the value beats to b-roll cutaways', async () => {
      mockCall.mockResolvedValue(JSON.stringify(CANNED_PLAN))

      const spec = await deriveReelSpec({ script: SCRIPT, reelFormat: 'ugc_ad' })

      expect(spec.reelFormat).toBe('ugc_ad')

      // hook + CTA are the two A-roll segments (open_loop / payoff).
      const aroll = spec.segments.filter((s) => s.kind === 'aroll')
      expect(aroll).toHaveLength(2)
      expect(spec.segments[0].kind).toBe('aroll')
      expect(spec.segments[0].vinRole).toBe('open_loop')
      const last = spec.segments[spec.segments.length - 1]
      expect(last.kind).toBe('aroll')
      expect(last.vinRole).toBe('payoff')
      // A-roll drops the planned b-roll shot (presenter fills the frame).
      for (const seg of aroll) expect(seg.brollShot).toBeUndefined()

      // The 4 numbered task beats are b-roll (credibility / escalation), each
      // with a valid shot from the vocabulary.
      const taskBeats = spec.segments.filter((s) => s.overlay?.kind === 'task')
      const taskLabels = Array.from(new Set(taskBeats.map((s) => s.overlay!.text)))
      expect(taskLabels).toEqual([
        'Competitor Research',
        'Content Briefs',
        'Ad Creative Variations',
        'Email & Reporting',
      ])
      for (const seg of taskBeats) {
        expect(seg.kind).toBe('broll')
        expect(['credibility', 'escalation']).toContain(seg.vinRole)
        assertValidBrollShot(seg)
      }

      // Every b-roll segment carries a valid shot.
      for (const seg of spec.segments.filter((s) => s.kind === 'broll')) assertValidBrollShot(seg)

      // A stat card that surfaces the 2.5 figure.
      const stat = spec.segments.find((s) => s.overlay?.kind === 'stat')
      expect(stat).toBeDefined()
      expect(`${stat!.overlay!.text} ${stat!.overlay!.emphasisText ?? ''}`).toContain('2.5')

      assertMonotonic(spec.segments)
    })

    it('never emits a b-roll clip longer than 12s (splits the long beat)', async () => {
      mockCall.mockResolvedValue(JSON.stringify(CANNED_PLAN))

      const spec = await deriveReelSpec({ script: SCRIPT, reelFormat: 'ugc_ad' })

      for (const seg of spec.segments.filter((s) => s.kind === 'broll')) {
        expect(seg.endSec - seg.startSec).toBeLessThanOrEqual(12 + 1e-6)
      }

      // The 15s "Content Briefs" beat splits into >= 2 sequential clips.
      const contentBriefs = spec.segments.filter((s) => s.captionText.startsWith('Two:'))
      expect(contentBriefs.length).toBeGreaterThanOrEqual(2)
    })
  })

  describe('faceless format', () => {
    it('makes every segment b-roll with captions throughout', async () => {
      mockCall.mockResolvedValue(JSON.stringify(CANNED_PLAN))

      const spec = await deriveReelSpec({ script: SCRIPT, reelFormat: 'faceless' })

      expect(spec.reelFormat).toBe('faceless')
      expect(spec.segments.length).toBeGreaterThan(0)

      for (const seg of spec.segments) {
        expect(seg.kind).toBe('broll')
        assertValidBrollShot(seg)
        expect(seg.captionText.length).toBeGreaterThan(0)
        expect(seg.endSec - seg.startSec).toBeLessThanOrEqual(12 + 1e-6)
      }

      assertMonotonic(spec.segments)
    })
  })

  describe('malformed output', () => {
    it('retries once then throws (never returns a partial spec)', async () => {
      mockCall.mockResolvedValue('Sorry, I cannot produce that as JSON.')

      await expect(deriveReelSpec({ script: SCRIPT, reelFormat: 'ugc_ad' })).rejects.toThrow(
        /failed to derive a valid ReelSpec/,
      )
      expect(mockCall).toHaveBeenCalledTimes(2)
    })
  })
})
