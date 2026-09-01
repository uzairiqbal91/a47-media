import { describe, expect, it } from 'vitest'

import type { ChapterView, OnboardingChapterId } from '../onboarding-chapter'
import {
  defaultChapter,
  nextChapter,
  previousChapter,
  resolveCurrentChapter,
} from '../onboarding-step-param'

/**
 * ENG-477 — one step per screen, and the navigation that must never block.
 *
 * The rule underneath every case here: `nextChapter` skips anything still `pending`, which is what
 * lets an operator leave the read running and move straight to the interview — the behaviour Andre
 * chose ("its own screen, but you can move on early"). A Next that waited for a machine nobody is
 * waiting on would re-impose exactly the dependency the chapter derivation exists to avoid.
 */

function chapters(states: Partial<Record<OnboardingChapterId, ChapterView['state']>>): ChapterView[] {
  const ids: OnboardingChapterId[] = ['brief', 'read', 'interview', 'verdict', 'proof']
  return ids.map((id) => ({
    id,
    label: id[0].toUpperCase() + id.slice(1),
    state: states[id] ?? 'pending',
  }))
}

describe('moving on early', () => {
  it('offers the interview while the read is still running', () => {
    // THE case. The read is active (a machine is working); the interview is reachable because the
    // transcript waits on nothing else.
    const view = chapters({ brief: 'done', read: 'active', interview: 'active' })

    expect(nextChapter(view, 'read')).toBe('interview')
  })

  it('skips over a chapter whose inputs do not exist yet', () => {
    // Verdict is pending — its lens and rulebook have not been built. Next must not land there.
    const view = chapters({ brief: 'done', read: 'active', interview: 'active', verdict: 'pending' })

    expect(nextChapter(view, 'interview')).toBeNull()
  })

  it('reaches the proof once the workspace is live', () => {
    const view = chapters({
      brief: 'done',
      read: 'done',
      interview: 'done',
      verdict: 'done',
      proof: 'active',
    })

    expect(nextChapter(view, 'verdict')).toBe('proof')
  })

  it('has nowhere to go from the last reachable chapter', () => {
    expect(nextChapter(chapters({ brief: 'active' }), 'brief')).toBeNull()
  })
})

describe('going back', () => {
  it('returns to the previous reachable chapter', () => {
    const view = chapters({ brief: 'done', read: 'active', interview: 'active' })

    expect(previousChapter(view, 'interview')).toBe('read')
  })

  it('skips a pending chapter on the way back too', () => {
    const view = chapters({ brief: 'done', read: 'pending', interview: 'active' })

    expect(previousChapter(view, 'interview')).toBe('brief')
  })

  it('has nowhere to go from the first chapter', () => {
    expect(previousChapter(chapters({ brief: 'active' }), 'brief')).toBeNull()
  })
})

describe('which chapter is on screen', () => {
  it('honours a requested chapter that is reachable', () => {
    const view = chapters({ brief: 'done', read: 'active', interview: 'active' })

    expect(resolveCurrentChapter(view, 'read')).toBe('read')
  })

  it('REFUSES a requested chapter that is still pending', () => {
    // A stale link must not drop someone onto a screen whose inputs do not exist — it would render
    // an empty state that reads as a fault.
    const view = chapters({ brief: 'done', read: 'active', verdict: 'pending' })

    expect(resolveCurrentChapter(view, 'verdict')).not.toBe('verdict')
  })

  it('ignores an unknown chapter name', () => {
    const view = chapters({ brief: 'done', read: 'active' })

    expect(resolveCurrentChapter(view, 'not-a-chapter')).toBe('read')
  })

  it('ignores a repeated param rather than picking one arbitrarily', () => {
    const view = chapters({ brief: 'done', read: 'active' })

    expect(resolveCurrentChapter(view, ['read', 'brief'])).toBe('read')
  })

  it('lands on the LAST active chapter with no param', () => {
    // Last-active, not first. Read and Interview are concurrently active for most of a session, and
    // landing on Read each time would throw the operator back onto the machine's screen every time
    // the board refreshes — while the work they were doing sat one screen forward.
    const view = chapters({ brief: 'done', read: 'active', interview: 'active' })

    expect(defaultChapter(view)).toBe('interview')
  })

  it('lands on the last DONE chapter when nothing is active', () => {
    const view = chapters({ brief: 'done', read: 'done' })

    expect(defaultChapter(view)).toBe('read')
  })

  it('lands on the brief for a workspace with nothing yet', () => {
    expect(defaultChapter(chapters({ brief: 'active' }))).toBe('brief')
  })
})
