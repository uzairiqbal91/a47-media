'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

/** How long Undo stays available before the habit is removed on the server. */
export const HABIT_UNDO_MS = 5000

/** Ink toast, cream type. Editorial tokens, not Sonner's pale default. */
export const HABIT_REMOVED_TOAST_STYLE = {
  background: 'var(--editorial-ink)',
  color: 'var(--editorial-bg)',
  border: '1px solid var(--editorial-ink)',
} as const

/** Rust Undo on that toast. White label, solid fill, so it reads as a button. */
export const HABIT_REMOVED_ACTION_STYLE = {
  background: 'var(--editorial-rust)',
  color: '#ffffff',
  border: '1px solid var(--editorial-rust-hover)',
  borderRadius: '6px',
  height: '28px',
  padding: '0 12px',
  fontWeight: 600,
} as const

interface PendingRemoval {
  id: string
  workspaceId: string
  ruleText: string
  reviewStatus: 'pending' | 'kept'
  timer: ReturnType<typeof setTimeout> | null
  undoRequested: boolean
  sending: boolean
}

interface Subscriber {
  workspaceId: string
  onRemoved: (id: string) => void
  bump: () => void
}

const pending = new Map<string, PendingRemoval>()
const subscribers = new Set<Subscriber>()

function emit() {
  for (const sub of subscribers) sub.bump()
}

export function undoHabitRemoval(id: string) {
  const item = pending.get(id)
  if (!item || item.undoRequested) return
  item.undoRequested = true
  if (item.timer) {
    clearTimeout(item.timer)
    item.timer = null
  }
  if (!item.sending) {
    pending.delete(id)
    emit()
  }
}

async function commitHabitRemoval(item: PendingRemoval) {
  if (item.undoRequested) {
    pending.delete(item.id)
    emit()
    return
  }
  item.sending = true
  item.timer = null
  const url = `/api/clients/${item.workspaceId}/chat-preferences/${item.id}`
  try {
    const res = await fetch(url, { method: 'DELETE' })
    const data = await res.json().catch(() => ({}))
    if (item.undoRequested) {
      if (res.ok) {
        await fetch(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ review_status: item.reviewStatus }),
        })
      }
      pending.delete(item.id)
      emit()
      return
    }
    if (!res.ok) {
      toast.error(typeof data.error === 'string' ? data.error : 'Could not remove habit')
      pending.delete(item.id)
      emit()
      return
    }
    pending.delete(item.id)
    for (const sub of subscribers) {
      if (sub.workspaceId === item.workspaceId) sub.onRemoved(item.id)
    }
    emit()
  } catch {
    if (!item.undoRequested) toast.error('Could not remove habit')
    pending.delete(item.id)
    emit()
  }
}

export function scheduleHabitRemoval(
  workspaceId: string,
  habit: { id: string; rule_text: string; review_status?: string | null },
) {
  if (pending.has(habit.id)) return
  const item: PendingRemoval = {
    id: habit.id,
    workspaceId,
    ruleText: habit.rule_text,
    reviewStatus: habit.review_status === 'pending' ? 'pending' : 'kept',
    timer: null,
    undoRequested: false,
    sending: false,
  }
  item.timer = setTimeout(() => {
    void commitHabitRemoval(item)
  }, HABIT_UNDO_MS)
  pending.set(habit.id, item)
  toast('Habit removed', {
    duration: HABIT_UNDO_MS,
    style: HABIT_REMOVED_TOAST_STYLE,
    actionButtonStyle: HABIT_REMOVED_ACTION_STYLE,
    action: { label: 'Undo', onClick: () => undoHabitRemoval(habit.id) },
  })
  emit()
}

export function pendingHabitRemovals(workspaceId: string): PendingRemoval[] {
  return [...pending.values()].filter((item) => item.workspaceId === workspaceId && !item.undoRequested)
}

export function resetHabitRemovalsForTests() {
  for (const item of pending.values()) {
    if (item.timer) clearTimeout(item.timer)
  }
  pending.clear()
  subscribers.clear()
}

export function useHabitRemoval(workspaceId: string, onRemoved?: (id: string) => void) {
  const [, setTick] = useState(0)
  const onRemovedRef = useRef(onRemoved)
  onRemovedRef.current = onRemoved

  useEffect(() => {
    const sub: Subscriber = {
      workspaceId,
      onRemoved: (id) => onRemovedRef.current?.(id),
      bump: () => setTick((n) => n + 1),
    }
    subscribers.add(sub)
    return () => {
      subscribers.delete(sub)
    }
  }, [workspaceId])

  const schedule = useCallback((habit: { id: string; rule_text: string; review_status?: string | null }) => {
    scheduleHabitRemoval(workspaceId, habit)
  }, [workspaceId])

  return {
    pending: pendingHabitRemovals(workspaceId),
    schedule,
    undo: undoHabitRemoval,
  }
}
