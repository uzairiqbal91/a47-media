import type { HabitReviewStatus } from './types'

/**
 * How long a new habit waits for a person, and what we record if nobody answers.
 * The Learned panel shows one card once this window has passed.
 */
export const HABIT_REVIEW = {
  windowMs: 24 * 60 * 60 * 1000,
  defaultDecision: 'kept',
} as const

export type HabitReviewDecision = 'keep' | 'remove'

export function parseHabitReviewStatus(value: unknown): HabitReviewStatus {
  switch (value) {
    case 'pending':
    case 'kept':
    case 'removed':
      return value
    default:
      return 'kept'
  }
}

/** A person chose keep or remove. Removed stays removed until Undo. */
export function transitionHabitReview(
  current: HabitReviewStatus,
  decision: HabitReviewDecision,
): HabitReviewStatus {
  switch (decision) {
    case 'keep':
      return current === 'removed' ? 'removed' : 'kept'
    case 'remove':
      return 'removed'
    default: {
      const _exhaustive: never = decision
      return _exhaustive
    }
  }
}

/** Undo puts a pending habit back in the review list. Anything else returns as kept. */
export function reviewStatusAfterUndo(previous: HabitReviewStatus | null | undefined): 'pending' | 'kept' {
  return previous === 'pending' ? 'pending' : 'kept'
}

/**
 * Pending habits become the default decision once the window has passed.
 * Kept and removed rows are left as the person or an earlier run recorded them.
 */
export function habitReviewStatusAt(input: {
  status: HabitReviewStatus
  learnedAt: string
  now: string
}): HabitReviewStatus {
  if (input.status !== 'pending') return input.status
  const learned = Date.parse(input.learnedAt)
  const now = Date.parse(input.now)
  if (!Number.isFinite(learned) || !Number.isFinite(now)) return 'pending'
  if (now - learned >= HABIT_REVIEW.windowMs) return HABIT_REVIEW.defaultDecision
  return 'pending'
}

export function unansweredReviewCutoff(now: string): string | null {
  const ms = Date.parse(now)
  if (!Number.isFinite(ms)) return null
  return new Date(ms - HABIT_REVIEW.windowMs).toISOString()
}

export function reviewCardDue(input: {
  runAt: string
  learnedSomething: boolean
  now: string
  answered: boolean
  dismissed: boolean
}): boolean {
  if (!input.learnedSomething || input.answered || input.dismissed) return false
  const runAt = Date.parse(input.runAt)
  const now = Date.parse(input.now)
  if (!Number.isFinite(runAt) || !Number.isFinite(now)) return false
  return now - runAt >= HABIT_REVIEW.windowMs
}

export interface RunDiffHabit {
  id: string
  rule_text: string
}

export interface RunDiffMerge {
  reason: string | null
  kept: RunDiffHabit
  dropped: RunDiffHabit
}

export interface RunDiffDrop extends RunDiffHabit {
  reason: string | null
}

function habitRef(value: unknown): RunDiffHabit | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { id?: unknown; rule_text?: unknown }
  if (typeof record.id !== 'string' || !record.id) return null
  if (typeof record.rule_text !== 'string') return null
  const rule = record.rule_text.trim()
  if (!rule) return null
  return { id: record.id, rule_text: rule }
}

/** Habits named on a learning-run row. Counts stay separate so a short list cannot hide a larger total. */
export function readPreferenceRunDiff(run: {
  added?: unknown
  merged?: unknown
  dropped?: unknown
}): { added: RunDiffHabit[]; merged: RunDiffMerge[]; dropped: RunDiffDrop[] } {
  const added = Array.isArray(run.added)
    ? run.added.flatMap((item) => {
        const habit = habitRef(item)
        return habit ? [habit] : []
      })
    : []

  const merged = Array.isArray(run.merged)
    ? run.merged.flatMap((item) => {
        if (!item || typeof item !== 'object') return []
        const record = item as { reason?: unknown; kept?: unknown; dropped?: unknown }
        const kept = habitRef(record.kept)
        const dropped = habitRef(record.dropped)
        if (!kept || !dropped) return []
        return [{
          reason: typeof record.reason === 'string' ? record.reason : null,
          kept,
          dropped,
        }]
      })
    : []

  const dropped = Array.isArray(run.dropped)
    ? run.dropped.flatMap((item) => {
        const habit = habitRef(item)
        if (!habit) return []
        const reason =
          item && typeof item === 'object' && typeof (item as { reason?: unknown }).reason === 'string'
            ? (item as { reason: string }).reason
            : null
        return [{ ...habit, reason }]
      })
    : []

  return { added, merged, dropped }
}

export interface ReviewCardHabit {
  id: string
  rule_text: string
  source: string
  created_at: string
  conversation_id: string | null
  review_status: HabitReviewStatus
  decided_by: string | null
}

/**
 * One card for the latest run that learned something, 24h later, until the
 * person answers or dismisses it. Habits a person already decided are omitted.
 */
export function buildHabitReviewCard<T extends ReviewCardHabit>(input: {
  run: {
    id: string
    created_at: string
    added?: unknown
    added_count?: number
    review_prompt_answered_at?: string | null
    review_prompt_dismissed_at?: string | null
  } | null
  habits: T[]
  now: string
}): { run_id: string; habits: T[] } | null {
  const run = input.run
  if (!run?.id) return null
  const diff = readPreferenceRunDiff({ added: run.added })
  const learnedSomething = diff.added.length > 0 || (typeof run.added_count === 'number' && run.added_count > 0)
  if (!reviewCardDue({
    runAt: run.created_at,
    learnedSomething,
    now: input.now,
    answered: Boolean(run.review_prompt_answered_at),
    dismissed: Boolean(run.review_prompt_dismissed_at),
  })) {
    return null
  }
  if (diff.added.length === 0) return null
  const byId = new Map(input.habits.map((habit) => [habit.id, habit]))
  const habits: T[] = []
  for (const item of diff.added) {
    const habit = byId.get(item.id)
    if (!habit || habit.decided_by) continue
    if (habit.review_status !== 'pending' && habit.review_status !== 'kept') continue
    habits.push(habit)
  }
  if (habits.length === 0) return null
  return { run_id: run.id, habits }
}
