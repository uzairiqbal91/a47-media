import { describe, expect, it } from 'vitest'

import {
  HABIT_REVIEW,
  buildHabitReviewCard,
  habitReviewStatusAt,
  readPreferenceRunDiff,
  reviewCardDue,
  reviewStatusAfterUndo,
  transitionHabitReview,
  unansweredReviewCutoff,
} from './review'

const LEARNED = '2026-10-27T00:00:00.000Z'
const BEFORE = '2026-10-27T23:59:59.999Z'
const AT_WINDOW = '2026-10-28T00:00:00.000Z'
const AFTER = '2026-10-28T00:00:00.001Z'

describe('habit review status transitions', () => {
  it('keeps a pending habit and removes a pending or kept habit', () => {
    expect(transitionHabitReview('pending', 'keep')).toBe('kept')
    expect(transitionHabitReview('pending', 'remove')).toBe('removed')
    expect(transitionHabitReview('kept', 'keep')).toBe('kept')
    expect(transitionHabitReview('kept', 'remove')).toBe('removed')
  })

  it('does not bring a removed habit back without undo', () => {
    expect(transitionHabitReview('removed', 'keep')).toBe('removed')
    expect(transitionHabitReview('removed', 'remove')).toBe('removed')
  })

  it('undo of a pending review returns to pending, and undo of a kept habit stays kept', () => {
    expect(reviewStatusAfterUndo('pending')).toBe('pending')
    expect(reviewStatusAfterUndo('kept')).toBe('kept')
    expect(reviewStatusAfterUndo('removed')).toBe('kept')
    expect(reviewStatusAfterUndo(null)).toBe('kept')
  })
})

describe('24h review default', () => {
  it('names the window and the default in one place', () => {
    expect(HABIT_REVIEW.windowMs).toBe(24 * 60 * 60 * 1000)
    expect(HABIT_REVIEW.defaultDecision).toBe('kept')
  })

  it('leaves a pending habit alone until the window has passed, then keeps it', () => {
    expect(habitReviewStatusAt({ status: 'pending', learnedAt: LEARNED, now: BEFORE })).toBe('pending')
    expect(habitReviewStatusAt({ status: 'pending', learnedAt: LEARNED, now: AT_WINDOW })).toBe('kept')
    expect(habitReviewStatusAt({ status: 'pending', learnedAt: LEARNED, now: AFTER })).toBe('kept')
    expect(unansweredReviewCutoff(AT_WINDOW)).toBe(LEARNED)
  })

  it('does not drop a habit the person already kept, or revive one they removed', () => {
    expect(habitReviewStatusAt({ status: 'kept', learnedAt: LEARNED, now: AFTER })).toBe('kept')
    expect(habitReviewStatusAt({ status: 'removed', learnedAt: LEARNED, now: AFTER })).toBe('removed')
  })

  it('stays pending when the clock is unreadable', () => {
    expect(habitReviewStatusAt({ status: 'pending', learnedAt: 'not-a-date', now: AFTER })).toBe('pending')
    expect(habitReviewStatusAt({ status: 'pending', learnedAt: LEARNED, now: 'not-a-date' })).toBe('pending')
  })

  it('shows the card once the window has passed, and hides it after an answer or a dismiss', () => {
    const due = {
      runAt: LEARNED,
      learnedSomething: true,
      now: AT_WINDOW,
      answered: false,
      dismissed: false,
    }
    expect(reviewCardDue(due)).toBe(true)
    expect(reviewCardDue({ ...due, now: BEFORE })).toBe(false)
    expect(reviewCardDue({ ...due, learnedSomething: false })).toBe(false)
    expect(reviewCardDue({ ...due, answered: true })).toBe(false)
    expect(reviewCardDue({ ...due, dismissed: true })).toBe(false)
  })

  it('lists only habits from that run that nobody has decided', () => {
    const habits = [
      { id: 'new', rule_text: 'Use a carousel.', source: 'dreamed', created_at: LEARNED, conversation_id: null, review_status: 'kept' as const, decided_by: null },
      { id: 'chosen', rule_text: 'Keep captions short.', source: 'explicit', created_at: LEARNED, conversation_id: null, review_status: 'kept' as const, decided_by: 'user-1' },
      { id: 'gone', rule_text: 'Old line.', source: 'passive', created_at: LEARNED, conversation_id: null, review_status: 'removed' as const, decided_by: null },
      { id: 'other', rule_text: 'Not in this run.', source: 'dreamed', created_at: LEARNED, conversation_id: null, review_status: 'pending' as const, decided_by: null },
    ]
    const card = buildHabitReviewCard({
      run: {
        id: 'run-1',
        created_at: LEARNED,
        added: [{ id: 'new', rule_text: 'Use a carousel.' }, { id: 'chosen', rule_text: 'Keep captions short.' }, { id: 'gone', rule_text: 'Old line.' }],
        added_count: 3,
      },
      habits,
      now: AT_WINDOW,
    })
    expect(card).toEqual({ run_id: 'run-1', habits: [habits[0]] })
    expect(buildHabitReviewCard({
      run: { id: 'run-1', created_at: LEARNED, added: habits.map((habit) => ({ id: habit.id, rule_text: habit.rule_text })), review_prompt_dismissed_at: AT_WINDOW },
      habits,
      now: AFTER,
    })).toBeNull()
  })
})

describe('learning run diff', () => {
  it('returns the added, merged, and dropped habits stored on the run', () => {
    const diff = readPreferenceRunDiff({
      added: [
        { id: 'a', rule_text: '  Use a carousel.  ', signature: 'carousel' },
        { id: '', rule_text: 'skip' },
      ],
      merged: [
        {
          reason: 'exact',
          kept: { id: 'k', rule_text: 'Open with the fact.' },
          dropped: { id: 'd', rule_text: 'Open with the fact' },
        },
        { reason: 'semantic', kept: { id: 'only' } },
      ],
      dropped: [
        { id: 'x', rule_text: 'One-off aside.', reason: 'one_off' },
        { id: 'y', rule_text: '   ', reason: 'cap' },
      ],
    })
    expect(diff.added).toEqual([{ id: 'a', rule_text: 'Use a carousel.' }])
    expect(diff.merged).toEqual([{
      reason: 'exact',
      kept: { id: 'k', rule_text: 'Open with the fact.' },
      dropped: { id: 'd', rule_text: 'Open with the fact' },
    }])
    expect(diff.dropped).toEqual([{ id: 'x', rule_text: 'One-off aside.', reason: 'one_off' }])
  })

  it('treats a count-only run as an empty diff', () => {
    expect(readPreferenceRunDiff({ added: 2, merged: 1, dropped: 4 })).toEqual({
      added: [],
      merged: [],
      dropped: [],
    })
  })
})
