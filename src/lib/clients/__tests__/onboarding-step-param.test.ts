import { describe, expect, it } from 'vitest'

import type { ChapterView, OnboardingChapterId } from '../onboarding-chapter'
import {
  defaultChapter,
  nextBlockedReason,
  nextChapter,
  previousChapter,
  resolveCurrentChapter,
} from '../onboarding-step-param'

/**
 * ENG-477 — routing between the seven screens, and the gate Next obeys.
 *
 * The gate lives on the chapter, not here. These cases exist to prove this module ROUTES and never
 * second-guesses: two places deciding whether a screen may be left is how they end up disagreeing,
 * and the disagreement shows up as a Next that works on one render and not the next.
 */

const ORDER: OnboardingChapterId[] = [
  'brief',
  'learned',
  'interview',
  'voice',
  'guideline',
  'verdict',
  'article',
]

function chapters(
  spec: Partial<Record<OnboardingChapterId, Partial<ChapterView>>>,
): ChapterView[] {
  return ORDER.map((id) => ({
    id,
    label: id,
    state: 'pending' as const,
    canAdvance: false,
    blockedReason: null,
    ...spec[id],
  }))
}

describe('Next obeys the current screen’s gate', () => {
  it('points at the next screen when this one is finished', () => {
    const view = chapters({
      brief: { state: 'done', canAdvance: true },
      learned: { state: 'active', canAdvance: true },
      interview: { state: 'active', canAdvance: false },
    })

    expect(nextChapter(view, 'learned')).toBe('interview')
  })

  it('points NOWHERE when this screen’s work is unfinished', () => {
    // Not merely disabled-looking — there is no destination, so there is no path forward to find
    // by other means. This is the read still running, the voice guide still compiling, the review
    // still open.
    const view = chapters({
      learned: { state: 'active', canAdvance: false, blockedReason: 'Still reading their writing.' },
      interview: { state: 'active', canAdvance: true },
    })

    expect(nextChapter(view, 'learned')).toBeNull()
  })

  it('surfaces the reason straight off the chapter rather than inventing one', () => {
    const view = chapters({
      voice: {
        state: 'active',
        canAdvance: false,
        blockedReason: 'Clear the review findings on their voice guide first.',
      },
    })

    expect(nextBlockedReason(view, 'voice')).toBe(
      'Clear the review findings on their voice guide first.',
    )
  })

  it('does NOT skip a screen whose inputs do not exist yet', () => {
    // The flow is strictly sequential now. If the next screen is not open, the answer is "not yet",
    // never "skip it" — skipping is what let an operator reach a verdict for documents that had
    // not been built.
    const view = chapters({
      learned: { state: 'active', canAdvance: true },
      interview: { state: 'pending' },
    })

    expect(nextChapter(view, 'learned')).toBeNull()
  })

  it('has nowhere to go from the last screen', () => {
    const view = chapters({ article: { state: 'active', canAdvance: true } })

    expect(nextChapter(view, 'article')).toBeNull()
  })
})

describe('going back is never gated', () => {
  it('returns to the previous open screen even when this one is blocked', () => {
    const view = chapters({
      learned: { state: 'done', canAdvance: true },
      interview: { state: 'active', canAdvance: false },
    })

    expect(previousChapter(view, 'interview')).toBe('learned')
  })

  it('skips a screen that never opened', () => {
    const view = chapters({
      brief: { state: 'done', canAdvance: true },
      learned: { state: 'pending' },
      interview: { state: 'active' },
    })

    expect(previousChapter(view, 'interview')).toBe('brief')
  })

  it('has nowhere to go from the first screen', () => {
    expect(previousChapter(chapters({ brief: { state: 'active' } }), 'brief')).toBeNull()
  })
})

describe('which screen is on show', () => {
  it('honours a requested screen that can be opened', () => {
    const view = chapters({
      brief: { state: 'done' },
      learned: { state: 'done' },
      interview: { state: 'active' },
    })

    expect(resolveCurrentChapter(view, 'learned')).toBe('learned')
  })

  it('REFUSES a screen whose inputs do not exist', () => {
    const view = chapters({ brief: { state: 'done' }, verdict: { state: 'pending' } })

    expect(resolveCurrentChapter(view, 'verdict')).not.toBe('verdict')
  })

  it('ignores an unknown name and a repeated param alike', () => {
    const view = chapters({ brief: { state: 'done' }, learned: { state: 'active' } })

    expect(resolveCurrentChapter(view, 'not-a-screen')).toBe('learned')
    expect(resolveCurrentChapter(view, ['learned', 'brief'])).toBe('learned')
  })

  it('lands on the FURTHEST open screen with no param', () => {
    // Everything behind you is finished, so dropping back to the start after a refresh is the
    // behaviour that made the previous version feel like it had lost your place.
    const view = chapters({
      brief: { state: 'done' },
      learned: { state: 'done' },
      interview: { state: 'done' },
      voice: { state: 'active' },
    })

    expect(defaultChapter(view)).toBe('voice')
  })

  it('lands on the brief for a workspace with nothing yet', () => {
    expect(defaultChapter(chapters({ brief: { state: 'active' } }))).toBe('brief')
  })
})
