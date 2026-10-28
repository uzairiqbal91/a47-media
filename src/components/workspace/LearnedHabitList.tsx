'use client'

import { useState } from 'react'
import { formatDistanceToNowStrict } from 'date-fns'

import { useHabitRemoval } from './habit-removal'

export interface LearnedHabitRow {
  id: string
  rule_text: string
  source: string
  created_at: string
  conversation_id: string | null
  in_prompt?: boolean
  review_status?: 'pending' | 'kept' | 'removed'
}

const BADGE_BASE = 'rounded-full px-2 py-0.5 font-sans type-micro'

/**
 * Each source keeps its own chip. Colours are existing tokens.
 * Text is at least 4.5:1 on the chip in light, and the chip still
 * separates from the card if the desk is in dark mode.
 */
export function habitSourceBadge(source: string): { label: string; className: string } {
  switch (source) {
    case 'explicit':
      return { label: 'You told it', className: `${BADGE_BASE} bg-primary text-primary-foreground` }
    case 'passive':
      return { label: 'Learned in chat', className: `${BADGE_BASE} bg-editorial-teal text-white ring-1 ring-inset ring-white` }
    case 'dreamed':
      return { label: 'Learned overnight', className: `${BADGE_BASE} bg-editorial-callout text-editorial-ink ring-1 ring-inset ring-editorial-ink` }
    case 'elicited':
      return { label: 'Asked in chat', className: `${BADGE_BASE} bg-editorial-callout text-editorial-teal ring-1 ring-inset ring-editorial-teal` }
    default:
      return { label: source, className: `${BADGE_BASE} bg-foreground text-background` }
  }
}

function relativeTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return formatDistanceToNowStrict(date, { addSuffix: true })
}

function fullTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' })
}

function groupHabits(habits: LearnedHabitRow[]): { inPrompt: LearnedHabitRow[]; saved: LearnedHabitRow[] } {
  return {
    inPrompt: habits.filter((habit) => habit.in_prompt === true),
    saved: habits.filter((habit) => habit.in_prompt !== true),
  }
}

export function LearnedHabitList({
  workspaceId,
  habits,
  loading,
  error,
  canRemove,
  onRemoved,
  onOpenSource,
}: {
  workspaceId: string
  habits: LearnedHabitRow[]
  loading: boolean
  error: string | null
  canRemove: boolean
  onRemoved: (id: string) => void
  onOpenSource?: (conversationId: string) => void
}) {
  const removal = useHabitRemoval(workspaceId, onRemoved)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const pendingIds = new Set(removal.pending.map((item) => item.id))
  const visible = habits.filter((habit) => !pendingIds.has(habit.id))
  const groups = groupHabits(visible)

  if (loading && habits.length === 0 && removal.pending.length === 0) {
    return <p className="font-sans text-sm text-muted-foreground">Loading…</p>
  }
  if (error && habits.length === 0) {
    return <p className="font-sans text-sm text-muted-foreground">{error}</p>
  }
  if (visible.length === 0 && removal.pending.length === 0) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        None yet. In chat, try “From now on, always default to LinkedIn carousel.”
      </p>
    )
  }

  return (
    <div className="space-y-4">
      {removal.pending.length > 0 && (
        <ul className="space-y-2">
          {removal.pending.map((item) => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2"
            >
              <p className="min-w-0 truncate font-sans text-sm text-muted-foreground">{item.ruleText}</p>
              <button
                type="button"
                className="shrink-0 font-sans text-xs text-foreground underline decoration-border underline-offset-2"
                onClick={() => removal.undo(item.id)}
              >
                Undo
              </button>
            </li>
          ))}
        </ul>
      )}
      <HabitGroup
        title="In the prompt"
        habits={groups.inPrompt}
        expanded={expanded}
        canRemove={canRemove}
        onToggle={(id) => setExpanded((current) => ({ ...current, [id]: !current[id] }))}
        onRemove={(habit) => removal.schedule(habit)}
        onOpenSource={onOpenSource}
      />
      <HabitGroup
        title="Saved, not used"
        habits={groups.saved}
        expanded={expanded}
        canRemove={canRemove}
        onToggle={(id) => setExpanded((current) => ({ ...current, [id]: !current[id] }))}
        onRemove={(habit) => removal.schedule(habit)}
        onOpenSource={onOpenSource}
      />
    </div>
  )
}

function HabitGroup({
  title,
  habits,
  expanded,
  canRemove,
  onToggle,
  onRemove,
  onOpenSource,
}: {
  title: string
  habits: LearnedHabitRow[]
  expanded: Record<string, boolean>
  canRemove: boolean
  onToggle: (id: string) => void
  onRemove: (habit: LearnedHabitRow) => void
  onOpenSource?: (conversationId: string) => void
}) {
  if (habits.length === 0) return null
  return (
    <section className="space-y-2">
      <h3 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="space-y-2">
        {habits.map((habit) => {
          const open = expanded[habit.id] === true
          const badge = habitSourceBadge(habit.source)
          return (
            <li key={habit.id} className="space-y-1.5 rounded-md border border-border p-3">
              <button
                type="button"
                className={`w-full text-left font-sans text-sm text-foreground ${open ? '' : 'line-clamp-2'}`}
                aria-expanded={open}
                onClick={() => onToggle(habit.id)}
              >
                {habit.rule_text}
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <span className={badge.className}>
                  {badge.label}
                </span>
                <time
                  dateTime={habit.created_at}
                  title={fullTime(habit.created_at)}
                  className="font-sans type-micro text-muted-foreground"
                >
                  {relativeTime(habit.created_at)}
                </time>
              </div>
              <div className="flex items-center justify-between gap-3">
                {habit.conversation_id && onOpenSource ? (
                  <button
                    type="button"
                    className="font-sans text-xs text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground"
                    onClick={() => onOpenSource(habit.conversation_id as string)}
                  >
                    Open source chat
                  </button>
                ) : (
                  <span />
                )}
                {canRemove && (
                  <button
                    type="button"
                    className="font-sans text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => onRemove(habit)}
                  >
                    Remove
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
