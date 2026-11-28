'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { useViewport } from '@/hooks/useIsPhoneViewport'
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
 * Where ChatPanel mounts, and where it deliberately does not.
 *
 * DESKTOP is unchanged: the panel stays mounted across tab navigation, hidden via CSS on non-chat
 * tabs, because unmounting it would lose conversation state and abort an in-flight SSE stream. Its
 * width is drag-resizable and remembered in localStorage.
 *
 * PHONE (ENG-439 U5, R12) branches on the viewport HOOK rather than a `lg:` class
 * §14 and `useIsPhoneViewport`'s own header: a class only hides the panel, and a hidden chat still
 * mounts, still fetches its conversation list, and still polls for active tasks on every phone
 * visit. The gate waits for `isResolved`, not just `isPhone` — `isPhone` reads `false` for the
 * first client render, which is long enough to mount the very component R12 excludes and fire its
 * fetches.
 *
 * ─── The cost of unmounting, stated plainly (KTD4) ───
 *
 * On a phone, navigating away from the chat route ends an in-flight turn: the stream is aborted
 * with the component, and `useInFlightRunWatcher` adopts only runs that were already generating at
 * ITS mount, so a run started after that is never picked up. This was safe to do only because the
 * phone's Feed is the `/library` route, which reads the workspace's whole feed and does not depend
 * on `activeConversationId` — which only ChatPanel ever sets. Unmounting the chat while the feed
 * still depended on it would have emptied the feed instead.
 */
export function ChatPanelWrapper({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname()
  const { isPhone, isResolved } = useViewport()
  const isOnChatTab = pathname === `/w/${workspaceId}`
  const [widthPct, setWidthPct] = useState(DEFAULT_WIDTH_PCT)
  const [dragging, setDragging] = useState(false)
  const panelRef = useRef<HTMLElement>(null)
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

  // Before the hook resolves, mount nothing but keep the desktop column's width reserved, so the
  // page does not jump sideways when it does. A phone paints no chat column at all here, which is
  // what it will settle on anyway.
  if (!isResolved) {
    return isOnChatTab ? (
      <div className="relative hidden flex-shrink-0 lg:block" style={{ width: `${widthPct}%` }} />
    ) : null
  }

  // On a phone the chat IS the screen on its own route, and does not exist on any other.
  if (isPhone) {
    return isOnChatTab ? (
      // `mobile-nav-clearance` is NOT optional here. The page column used to carry it, but this route now
      // collapses that column (it renders nothing on a phone), so without this the composer — the one
      // control the whole release exists to reach — sits underneath the fixed MobileTabBar.
      // ENG-507 — a labelled region of the shell's `<main>`, as on a desktop.
      <section aria-label="Chat" className="flex min-w-0 flex-1 flex-col mobile-nav-clearance">
        <ChatPanel />
      </section>
    ) : null
  }

  // ENG-507 — the conversation: a labelled region of the shell's `<main>`, beside the Feed's `<aside>`.
  return (
    <section
      aria-label="Chat"
      ref={panelRef}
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
    </section>
  )
}
