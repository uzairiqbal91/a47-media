'use client'

import { useState, useRef, useEffect } from 'react'
import { cn } from '@/lib/utils'
import { AI_IMAGE_MODELS, type ImageModelId } from '@/lib/ai/ai-image-models'

interface Props {
  selectedModel: ImageModelId
  onSelect: (model: ImageModelId) => void
}

const MODEL_ORDER: ImageModelId[] = ['seedream', 'seedream-pro', 'gpt-image-2', 'nano-banana-pro']

function providerColor(provider: string) {
  switch (provider) {
    case 'BytePlus': return 'bg-blue-500/10 text-blue-600'
    case 'OpenAI': return 'bg-emerald-500/10 text-emerald-600'
    case 'Google': return 'bg-amber-500/10 text-amber-600'
    default: return 'bg-muted text-muted-foreground'
  }
}

export function ImageModelSelector({ selectedModel, onSelect }: Props) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const selected = AI_IMAGE_MODELS[selectedModel]

  // Close on outside click
  useEffect(() => {
    if (!open) return
    function handleClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [open])

  // Close on Escape
  useEffect(() => {
    if (!open) return
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open])

  return (
    <div ref={containerRef} className="relative">
      {/* Trigger */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors',
          'bg-background hover:border-primary/50',
          open ? 'border-primary ring-2 ring-primary/20' : 'border-input',
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium text-foreground truncate">{selected.label}</span>
          <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium', providerColor(selected.provider))}>
            {selected.provider}
          </span>
        </div>
        <svg
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          fill="none" viewBox="0 0 24 24" stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute z-50 mt-1 w-full rounded-lg border border-border bg-background shadow-lg overflow-hidden">
          {MODEL_ORDER.map(id => {
            const model = AI_IMAGE_MODELS[id]
            const isActive = selectedModel === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => { onSelect(id); setOpen(false) }}
                className={cn(
                  'w-full flex items-start gap-3 px-3 py-2.5 text-left transition-colors',
                  isActive ? 'bg-primary/5' : 'hover:bg-muted/50',
                )}
              >
                <div className="pt-1 shrink-0">
                  <div className={cn(
                    'h-2 w-2 rounded-full',
                    isActive ? 'bg-primary' : 'bg-transparent',
                  )} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cn('text-sm font-medium', isActive ? 'text-foreground' : 'text-foreground/80')}>
                      {model.label}
                    </span>
                    <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium', providerColor(model.provider))}>
                      {model.provider}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                    {model.description}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
