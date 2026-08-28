'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { ChatPanel } from './ChatPanel'

const DEFAULT_WIDTH_PCT = 38
const MIN_WIDTH_PCT = 24
const MAX_WIDTH_PCT = 55
const STORAGE_KEY = 'a47.workspace.chatWidthPct'

function clampWidthPct(value: number): number {
  return Math.min(MAX_WIDTH_PCT, Math.max(MIN_WIDTH_PCT, value))
}

function readStoredWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_WIDTH_PCT
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return DEFAULT_WIDTH_PCT
    return clampWidthPct(parsed)
  } catch {
    return DEFAULT_WIDTH_PCT
  }
}

function persistWidth(widthPct: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(widthPct))
  } catch {
    // ignore quota / private-mode failures
  }
}

/**
 * Wrapper that keeps ChatPanel mounted across tab navigation.
 * Hidden via CSS when on non-chat tabs (Library, Brand, etc.)
 * to prevent losing conversation state and aborting SSE streams.
 *
 * On the chat tab, width is drag-resizable and remembered in localStorage.
 */
export function ChatPanelWrapper({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname()
  const isOnChatTab = pathname === `/w/${workspaceId}`
  const [widthPct, setWidthPct] = useState(DEFAULT_WIDTH_PCT)
  const [dragging, setDragging] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const widthRef = useRef(widthPct)

  useEffect(() => {
    const stored = readStoredWidth()
    widthRef.current = stored
    setWidthPct(stored)
  }, [])

  useEffect(() => {
    widthRef.current = widthPct
  }, [widthPct])

  useEffect(() => {
    if (!dragging) return

    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onPointerMove = (event: PointerEvent) => {
      const parent = panelRef.current?.parentElement
      if (!parent) return
      const rect = parent.getBoundingClientRect()
      if (rect.width <= 0) return
      const next = clampWidthPct(((event.clientX - rect.left) / rect.width) * 100)
      widthRef.current = next
      setWidthPct(next)
    }

    const onPointerUp = () => {
      setDragging(false)
      persistWidth(widthRef.current)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)

    return () => {
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [dragging])

  return (
    <div
      ref={panelRef}
      /*
        ENG-436 R22 — hidden below `lg` even on the chat tab, so the feed gets the whole phone
        screen instead of sharing it with a panel that cannot be usefully resized by thumb.
        It still MOUNTS: whether the chat should stop mounting on a phone (its conversation fetch
        still runs) is release 2's call, and changing that here would silently alter what the page
        loads on every phone visit.
      */
      className={isOnChatTab ? 'relative flex-shrink-0 hidden lg:block' : 'hidden'}
      style={isOnChatTab ? { width: `${widthPct}%` } : undefined}
    >
      <ChatPanel />
      {isOnChatTab && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize chat panel"
          aria-valuemin={MIN_WIDTH_PCT}
          aria-valuemax={MAX_WIDTH_PCT}
          aria-valuenow={Math.round(widthPct)}
          tabIndex={0}
          onPointerDown={(event) => {
            // Only primary button / touch; ignore right-click.
            if (event.button !== 0) return
            event.preventDefault()
            setDragging(true)
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 5 : 2
            if (event.key === 'ArrowLeft') {
              event.preventDefault()
              setWidthPct((prev) => {
                const next = clampWidthPct(prev - step)
                persistWidth(next)
                return next
              })
            } else if (event.key === 'ArrowRight') {
              event.preventDefault()
              setWidthPct((prev) => {
                const next = clampWidthPct(prev + step)
                persistWidth(next)
                return next
              })
            } else if (event.key === 'Home') {
              event.preventDefault()
              setWidthPct(MIN_WIDTH_PCT)
              persistWidth(MIN_WIDTH_PCT)
            } else if (event.key === 'End') {
              event.preventDefault()
              setWidthPct(MAX_WIDTH_PCT)
              persistWidth(MAX_WIDTH_PCT)
            } else {
              return
            }
          }}
          className={[
            'absolute inset-y-0 right-0 z-10 w-1.5 translate-x-1/2 cursor-col-resize touch-none',
            'after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2',
            dragging
              ? 'after:bg-primary'
              : 'after:bg-transparent hover:after:bg-black/20 focus-visible:after:bg-primary',
          ].join(' ')}
        />
      )}
    </div>
  )
}
