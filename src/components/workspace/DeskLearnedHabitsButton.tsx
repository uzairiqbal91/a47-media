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

export function DeskLearnedHabitsButton() {
  const { workspace, isExternalUser, requestChatOpen } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [habits, setHabits] = useState<LearnedHabitRow[] | null>(null)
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
        setError(typeof data.error === 'string' ? data.error : 'Could not load habits')
        return
      }
      setHabits(Array.isArray(data.preferences) ? data.preferences : [])
    } catch {
      setHabits([])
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
                <h2 className="font-display text-base text-foreground">What this desk has learned</h2>
                <p className="mt-1 font-sans text-xs text-muted-foreground">
                  Lines in the prompt are the ones the agent sees next (up to 8, you told it first, 1,200 characters).
                </p>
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
