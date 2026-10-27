'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen } from 'lucide-react'

import { useWorkspace } from './WorkspaceProvider'
import { LearnedHabitList, type LearnedHabitRow } from './LearnedHabitList'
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
}

function countOf(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return Array.isArray(value) ? value.length : 0
}

function readLastRun(data: unknown): LastRunSummary | null {
  if (!data || typeof data !== 'object') return null
  const run = (data as { last_run?: unknown }).last_run
  if (!run || typeof run !== 'object') return null
  const record = run as { kind?: unknown; added?: unknown; merged?: unknown; dropped?: unknown }
  switch (record.kind) {
    case 'explicit':
    case 'passive':
    case 'dream':
    case 'scan':
      return {
        kind: record.kind,
        added: countOf(record.added),
        merged: countOf(record.merged),
        dropped: countOf(record.dropped),
      }
    default:
      return null
  }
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
        setError(typeof data.error === 'string' ? data.error : 'Could not load habits')
        return
      }
      setHabits(Array.isArray(data.preferences) ? data.preferences : [])
      setLastRun(readLastRun(data))
    } catch {
      setHabits([])
      setLastRun(null)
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
  const visibleCount = habits === null
    ? null
    : habits.filter((habit) => !pendingIds.has(habit.id)).length
  const label = visibleCount === null ? 'Learned' : `Learned (${visibleCount})`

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
                  <p className="mt-2 font-sans text-xs text-muted-foreground">
                    {lastRunLabel(lastRun.kind)}: {lastRun.added} added, {lastRun.merged} merged, {lastRun.dropped} dropped.
                  </p>
                ) : null}
              </div>
              <LearnedHabitList
                workspaceId={workspace.id}
                habits={habits ?? []}
                loading={loading}
                error={error}
                canRemove={!isExternalUser}
                onRemoved={(id) => setHabits((current) => current?.filter((habit) => habit.id !== id) ?? current)}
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
