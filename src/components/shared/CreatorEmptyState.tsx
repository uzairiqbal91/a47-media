'use client'

import { SearchX, Sparkles } from 'lucide-react'
import { PlainButton } from '@/components/ui/plain-button'

type EmptyKind = 'empty' | 'no-results'

const copy: Record<EmptyKind, { title: string; description: string; action: string }> = {
  empty: {
    title: 'Nothing here yet',
    description: 'Your creations will appear here after you make something.',
    action: 'Create something',
  },
  'no-results': {
    title: 'No creations match',
    description: 'Try changing your search or filters.',
    action: 'Clear filters',
  },
}

export function CreatorEmptyState({ kind, onAction, title, description, actionLabel }: { kind: EmptyKind; onAction: () => void; title?: string; description?: string; actionLabel?: string }) {
  const state = { ...copy[kind], title: title ?? copy[kind].title, description: description ?? copy[kind].description, action: actionLabel ?? copy[kind].action }
  const Icon = kind === 'empty' ? Sparkles : SearchX
  return (
    <div className="border border-border bg-card px-5 py-16 text-center">
      <Icon className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
      <h2 className="mt-3 text-base font-medium text-foreground">{state.title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{state.description}</p>
      <PlainButton type="button" onClick={onAction} className="mt-4 min-h-11 rounded-sm border border-border px-4 text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {state.action}
      </PlainButton>
    </div>
  )
}
