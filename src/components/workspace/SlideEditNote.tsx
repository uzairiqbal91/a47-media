'use client'

/**
 * ENG-2010 — the Library card's line about single-slide picture edits: "Changing slide 2…" while one
 * runs, then whether the edited slide is showing. Its own line, under the summary, so the summary and
 * a "Reject & fix it" line stay readable.
 */
import { Check, Loader2, TriangleAlert } from 'lucide-react'

import { cn } from '@/lib/utils'
import { slideEditLine, type SlideEditCard } from '@/lib/content/slide-edit-card'

export function SlideEditNote({
  item,
  className,
}: {
  item: { reviewStatus: string; slideEdit?: SlideEditCard | null }
  className?: string
}) {
  const text = slideEditLine(item)
  const state = item.slideEdit?.state
  if (!text || !state) return null
  const Icon = state === 'working' ? Loader2 : state === 'applied' ? Check : TriangleAlert
  return (
    <p
      data-testid="slide-edit-note"
      aria-live="polite"
      className={cn(
        'type-micro flex items-start gap-1',
        state === 'working' && 'text-muted-foreground',
        state === 'applied' && 'text-success',
        (state === 'kept' || state === 'stuck') && 'text-warning',
        state === 'failed' && 'text-destructive',
        className,
      )}
    >
      <Icon aria-hidden className={cn('mt-px h-3 w-3 shrink-0', state === 'working' && 'animate-spin')} />
      <span>{text}</span>
    </p>
  )
}
