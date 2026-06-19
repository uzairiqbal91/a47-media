'use client'

import type { ReactNode } from 'react'

// Shared wrapper for Story Studio canvas nodes (adapted from the ai-flow
// NodeShell, re-themed to the editorial design tokens). `tone` drives the ring +
// badge; node components map their domain status onto it.

export type NodeTone = 'idle' | 'active' | 'done' | 'error' | 'stale'

const RING: Record<NodeTone, string> = {
  idle: 'ring-border',
  active: 'ring-primary animate-pulse',
  done: 'ring-primary/60',
  error: 'ring-destructive',
  stale: 'ring-amber-500/70',
}

const BADGE: Record<NodeTone, string> = {
  idle: '',
  active: 'bg-primary/15 text-primary',
  done: 'bg-primary/15 text-primary',
  error: 'bg-destructive/15 text-destructive',
  stale: 'bg-amber-500/15 text-amber-700',
}

interface Props {
  title: string
  icon?: ReactNode
  tone?: NodeTone
  badge?: string | null
  errorMessage?: string
  children?: ReactNode
  /** Tailwind width (nodes vary: shots wider than beats). Default w-64. */
  className?: string
  /** Fill the node's full (resized) size — root becomes a flex column. */
  fill?: boolean
  /** Extra content before the header (e.g. NodeResizer). */
  beforeHeader?: ReactNode
}

export function NodeShell({ title, icon, tone = 'idle', badge, errorMessage, children, className = 'w-64', fill = false, beforeHeader }: Props) {
  return (
    <div className={`${className} ${fill ? 'flex h-full w-full flex-col' : ''} rounded-lg border border-border bg-card text-card-foreground ring-1 ${RING[tone]} shadow-sm`}>
      {beforeHeader}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        <span className="flex-1 truncate text-[11px] font-semibold uppercase tracking-wide text-foreground">{title}</span>
        {badge && <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${BADGE[tone]}`}>{badge}</span>}
      </div>
      <div className={`space-y-2 p-3 ${fill ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
        {children}
        {tone === 'error' && errorMessage && <p className="break-words text-xs text-destructive">{errorMessage}</p>}
      </div>
    </div>
  )
}
