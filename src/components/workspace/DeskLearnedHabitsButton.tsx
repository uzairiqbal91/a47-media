'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen } from 'lucide-react'
import { toast } from 'sonner'

import { readPreferenceRunDiff, type RunDiffDrop, type RunDiffHabit, type RunDiffMerge } from '@/lib/chat-preferences/review'
import { useWorkspace } from './WorkspaceProvider'
import { LearnedHabitList, type LearnedHabitRow } from './LearnedHabitList'
import { HabitReview, type HabitReviewCard } from './HabitReview'
import { useHabitRemoval } from './habit-removal'

interface PanelAnchor {
  top: number
  right: number
}

interface LastRunSummary {
  kind: string
  added: number
  merged: number
  dropped: number
  addedHabits: RunDiffHabit[]
  mergedHabits: RunDiffMerge[]
  droppedHabits: RunDiffDrop[]
}

function countOf(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return Array.isArray(value) ? value.length : 0
}

function summaryCount(count: unknown, list: unknown): number {
  if (typeof count === 'number' && Number.isFinite(count)) return count
  return countOf(list)
}

function readLastRun(data: unknown): LastRunSummary | null {
  if (!data || typeof data !== 'object') return null
  const run = (data as { last_run?: unknown }).last_run
  if (!run || typeof run !== 'object') return null
  const record = run as {
    kind?: unknown
    added?: unknown
    merged?: unknown
    dropped?: unknown
    added_count?: unknown
    merged_count?: unknown
    dropped_count?: unknown
  }
  const diff = readPreferenceRunDiff(record)
  switch (record.kind) {
    case 'explicit':
    case 'passive':
    case 'dream':
    case 'scan':
      return {
        kind: record.kind,
        added: summaryCount(record.added_count, record.added),
        merged: summaryCount(record.merged_count, record.merged),
        dropped: summaryCount(record.dropped_count, record.dropped),
        addedHabits: diff.added,
        mergedHabits: diff.merged,
        droppedHabits: diff.dropped,
      }
    default:
      return null
  }
}

function readReviewCard(data: unknown): HabitReviewCard | null {
  if (!data || typeof data !== 'object') return null
  const card = (data as { review_card?: unknown }).review_card
  if (!card || typeof card !== 'object') return null
  const record = card as { run_id?: unknown; habits?: unknown }
  if (typeof record.run_id !== 'string' || !Array.isArray(record.habits)) return null
  const habits = record.habits.filter((item): item is LearnedHabitRow => {
    if (!item || typeof item !== 'object') return false
    const habit = item as LearnedHabitRow
    return typeof habit.id === 'string' && typeof habit.rule_text === 'string'
  })
  if (habits.length === 0) return null
  return { run_id: record.run_id, habits }
}

function lastRunLabel(kind: string): string {
  switch (kind) {
    case 'explicit':
      return 'Last time you told it'
    case 'passive':
      return 'Last time it learned in chat'
    case 'dream':
      return 'Last overnight run'
    case 'scan':
      return 'Last check of all chats'
    default:
      return 'Last learning run'
  }
}

export function DeskLearnedHabitsButton() {
  const { workspace, isExternalUser, requestChatOpen } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [habits, setHabits] = useState<LearnedHabitRow[] | null>(null)
  const [lastRun, setLastRun] = useState<LastRunSummary | null>(null)
  const [reviewCard, setReviewCard] = useState<HabitReviewCard | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const removal = useHabitRemoval(workspace.id, (id) => {
    setHabits((current) => current?.filter((habit) => habit.id !== id) ?? current)
  })

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/clients/${workspace.id}/chat-preferences`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setHabits([])
        setLastRun(null)
        setReviewCard(null)
        setError(typeof data.error === 'string' ? data.error : 'Could not load habits')
        return
      }
      setHabits(Array.isArray(data.preferences) ? data.preferences : [])
      setLastRun(readLastRun(data))
      setReviewCard(readReviewCard(data))
    } catch {
      setHabits([])
      setLastRun(null)
      setReviewCard(null)
      setError('Could not load habits')
    } finally {
      setLoading(false)
    }
  }, [workspace.id])

  useEffect(() => {
    void load()
  }, [load])

  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect()
      if (!rect) return
      setAnchor({
        top: rect.bottom + 4,
        right: Math.max(12, window.innerWidth - rect.right),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-sonner-toaster]')) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pendingIds = new Set(removal.pending.map((item) => item.id))
  const visibleCard = reviewCard
    ? { ...reviewCard, habits: reviewCard.habits.filter((habit) => !pendingIds.has(habit.id)) }
    : null
  const cardIds = new Set((visibleCard?.habits ?? []).map((habit) => habit.id))
  const pendingReview = (habits ?? []).filter(
    (habit) => habit.review_status === 'pending' && !pendingIds.has(habit.id) && !cardIds.has(habit.id),
  )
  const visibleCount = habits === null
    ? null
    : habits.filter((habit) => !pendingIds.has(habit.id)).length
  const label = visibleCount === null ? 'Learned' : `Learned (${visibleCount})`

  const postReview = async (body: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/clients/${workspace.id}/chat-preferences/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(typeof data.error === 'string' ? data.error : 'Could not save the review')
        return false
      }
      return true
    } catch {
      toast.error('Could not save the review')
      return false
    }
  }

  const markKept = (ids: Set<string>) => {
    setHabits((current) => current?.map((habit) => (
      ids.has(habit.id) ? { ...habit, review_status: 'kept' as const } : habit
    )) ?? current)
    setReviewCard((current) => {
      if (!current) return current
      const next = current.habits.filter((habit) => !ids.has(habit.id))
      return next.length > 0 ? { ...current, habits: next } : null
    })
  }

  const keepHabit = (id: string) => {
    void postReview({ action: 'keep', ids: [id] }).then((ok) => {
      if (ok) markKept(new Set([id]))
    })
  }

  const keepAllPending = () => {
    const ids = new Set(pendingReview.map((habit) => habit.id))
    void postReview({ action: 'keep_all' }).then((ok) => {
      if (ok) markKept(ids)
    })
  }

  const answerCard = (runId: string) => {
    const ids = new Set((reviewCard?.habits ?? []).filter((habit) => habit.review_status === 'pending').map((habit) => habit.id))
    void postReview({ action: 'answer', run_id: runId }).then((ok) => {
      if (!ok) return
      markKept(ids)
      setReviewCard(null)
    })
  }

  const dismissCard = (runId: string) => {
    void postReview({ action: 'dismiss', run_id: runId }).then((ok) => {
      if (ok) setReviewCard(null)
    })
  }

  const dropHabit = (id: string) => {
    setHabits((current) => current?.filter((habit) => habit.id !== id) ?? current)
    setReviewCard((current) => {
      if (!current) return current
      const next = current.habits.filter((habit) => habit.id !== id)
      return next.length > 0 ? { ...current, habits: next } : null
    })
  }

  return (
    <div className="relative flex-shrink-0" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="flex h-11 items-center gap-1 rounded-md px-2 font-sans text-xs text-foreground hover:bg-muted/50 lg:h-7"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="What this desk has learned"
        title="What this desk has learned"
        onClick={() => {
          setOpen((current) => !current)
          void load()
        }}
      >
        <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="whitespace-nowrap">{label}</span>
      </button>
      {open && anchor && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              role="dialog"
              aria-label="What this desk has learned"
              className="w-[min(32rem,calc(100vw-1.5rem))] max-h-[min(70vh,36rem)] overflow-y-auto rounded-lg border bg-card p-4 shadow-lg"
              style={{ position: 'fixed', top: anchor.top, right: anchor.right, zIndex: 80 }}
            >
              <div className="mb-3 pr-2">
                <h2 className="font-heading text-base text-foreground">What this desk has learned</h2>
                <p className="mt-1 font-sans text-xs text-muted-foreground">
                  Lines in the prompt are the ones the agent sees next (up to 8, you told it first, 1,200 characters).
                </p>
                {lastRun ? (
                  <div className="mt-2 space-y-2">
                    <p className="font-sans text-xs text-muted-foreground">
                      {lastRunLabel(lastRun.kind)}: {lastRun.added} added, {lastRun.merged} merged, {lastRun.dropped} dropped.
                    </p>
                    <RunDiffGroup title="Added" lines={lastRun.addedHabits.map((habit) => habit.rule_text)} />
                    <RunDiffGroup
                      title="Merged"
                      lines={lastRun.mergedHabits.map((merge) => `${merge.kept.rule_text} (dropped ${merge.dropped.rule_text})`)}
                    />
                    <RunDiffGroup title="Dropped" lines={lastRun.droppedHabits.map((habit) => habit.rule_text)} />
                  </div>
                ) : null}
              </div>
              <HabitReview
                pending={pendingReview}
                card={visibleCard}
                canEdit={!isExternalUser}
                reviewing={reviewing}
                onToggle={() => setReviewing((current) => !current)}
                onKeep={keepHabit}
                onKeepAll={keepAllPending}
                onRemove={(habit) => removal.schedule(habit)}
                onAnswerCard={answerCard}
                onDismissCard={dismissCard}
              />
              <LearnedHabitList
                workspaceId={workspace.id}
                habits={(habits ?? []).filter((habit) => !cardIds.has(habit.id))}
                loading={loading}
                error={error}
                canRemove={!isExternalUser}
                onRemoved={dropHabit}
                onOpenSource={(conversationId) => {
                  requestChatOpen({
                    conversationId,
                    title: 'Source chat',
                    archived: false,
                    canReply: true,
                    messageId: null,
                  })
                  setOpen(false)
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  )
}

function RunDiffGroup({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <section className="space-y-1">
      <h3 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <ul className="space-y-1">
        {lines.map((line, index) => (
          <li key={`${title}-${index}`} className="font-sans text-xs text-foreground">{line}</li>
        ))}
      </ul>
    </section>
  )
}
