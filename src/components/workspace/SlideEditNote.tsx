'use client'

/**
 * ENG-2010 — the Library card's line about single-slide picture edits: "Changing slide 2…" while one
 * runs, then whether the edited slide is showing. Its own line, under the summary, so the summary and
 * a "Reject & fix it" line stay readable.
 */
import { Check, Loader2, TriangleAlert } from 'lucide-react'

import { cn } from '@/lib/utils'
import { slideEditLine, slideEditNoteTone, type SlideEditCard } from '@/lib/content/slide-edit-card'

export function SlideEditNote({
  item,
  className,
}: {
  item: { reviewStatus: string; slideEdit?: SlideEditCard | null }
  className?: string
}) {
  const text = slideEditLine(item)
  if (!text || !item.slideEdit) return null
  const tone = slideEditNoteTone(item.slideEdit)
  const Icon = tone === 'working' ? Loader2 : tone === 'success' ? Check : TriangleAlert
  return (
    <p
      data-testid="slide-edit-note"
      aria-live="polite"
      className={cn(
        'type-micro flex items-start gap-1',
        tone === 'working' && 'text-muted-foreground',
        tone === 'success' && 'text-success',
        tone === 'warning' && 'text-warning',
        tone === 'danger' && 'text-destructive',
        className,
      )}
    >
      <Icon aria-hidden className={cn('mt-px h-3 w-3 shrink-0', tone === 'working' && 'animate-spin')} />
      <span>{text}</span>
    </p>
  )
}
