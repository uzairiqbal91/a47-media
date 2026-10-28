'use client'

import { habitSourceBadge, type LearnedHabitRow } from './LearnedHabitList'

export interface HabitReviewCard {
  run_id: string
  habits: LearnedHabitRow[]
}

export function HabitReview({
  pending,
  card,
  canEdit,
  reviewing,
  onToggle,
  onKeep,
  onKeepAll,
  onRemove,
  onAnswerCard,
  onDismissCard,
}: {
  pending: LearnedHabitRow[]
  card: HabitReviewCard | null
  canEdit: boolean
  reviewing: boolean
  onToggle: () => void
  onKeep: (id: string) => void
  onKeepAll: () => void
  onRemove: (habit: LearnedHabitRow) => void
  onAnswerCard: (runId: string) => void
  onDismissCard: (runId: string) => void
}) {
  if (!canEdit) return null
  const pendingCount = pending.length
  return (
    <div className="mb-4 space-y-3">
      {card && card.habits.length > 0 ? (
        <section
          aria-label="Check what was learned"
          className="space-y-2 rounded-md border border-border bg-muted/40 p-3"
        >
          <h3 className="font-sans text-sm text-foreground">Check what was learned</h3>
          <p className="font-sans text-xs text-muted-foreground">
            These were learned at least 24 hours ago. With no answer, they stay. Remove any you do not want.
          </p>
          <ul className="space-y-2">
            {card.habits.map((habit) => (
              <ReviewRow key={habit.id} habit={habit} onKeep={onKeep} onRemove={onRemove} />
            ))}
          </ul>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="font-sans text-xs text-foreground underline decoration-border underline-offset-2"
              onClick={() => onAnswerCard(card.run_id)}
            >
              Keep all
            </button>
            <button
              type="button"
              className="font-sans text-xs text-muted-foreground hover:text-foreground"
              onClick={() => onDismissCard(card.run_id)}
            >
              Dismiss
            </button>
          </div>
        </section>
      ) : null}
      <div>
        <button
          type="button"
          className="font-sans text-xs text-foreground underline decoration-border underline-offset-2"
          aria-expanded={reviewing}
          onClick={onToggle}
        >
          {pendingCount > 0 ? `Review (${pendingCount})` : 'Review'}
        </button>
        {reviewing ? (
          pendingCount === 0 ? (
            <p className="mt-2 font-sans text-sm text-muted-foreground">Nothing new to review.</p>
          ) : (
            <div className="mt-2 space-y-2">
              <ul className="space-y-2">
                {pending.map((habit) => (
                  <ReviewRow key={habit.id} habit={habit} onKeep={onKeep} onRemove={onRemove} />
                ))}
              </ul>
              <button
                type="button"
                className="font-sans text-xs text-foreground underline decoration-border underline-offset-2"
                onClick={onKeepAll}
              >
                Keep all
              </button>
            </div>
          )
        ) : null}
      </div>
    </div>
  )
}

function ReviewRow({
  habit,
  onKeep,
  onRemove,
}: {
  habit: LearnedHabitRow
  onKeep: (id: string) => void
  onRemove: (habit: LearnedHabitRow) => void
}) {
  const badge = habitSourceBadge(habit.source)
  const pending = habit.review_status === 'pending'
  return (
    <li className="space-y-1.5 rounded-md border border-border bg-card p-3">
      <p className="font-sans text-sm text-foreground">{habit.rule_text}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={badge.className}>{badge.label}</span>
        <span className="flex items-center gap-3">
          {pending ? (
            <button
              type="button"
              className="font-sans text-xs text-foreground underline decoration-border underline-offset-2"
              onClick={() => onKeep(habit.id)}
            >
              Keep
            </button>
          ) : null}
          <button
            type="button"
            className="font-sans text-xs text-muted-foreground hover:text-foreground"
            onClick={() => onRemove(habit)}
          >
            Remove
          </button>
        </span>
      </div>
    </li>
  )
}
