'use client'

import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { cn } from '@/lib/utils'
import {
  AI_VIDEO_MODELS,
  getVisibleProviderGroups,
  modelIdForPickerProduct,
  pickerSelectionLabel,
  providerLabel,
  HIDDEN_VIDEO_MODEL_UNAVAILABLE,
  type ModelId,
} from '@/lib/ai/ai-video-models'

export type VideoModelSelection = ModelId | 'auto'

interface ModelTabSelectorProps {
  selectedModel: VideoModelSelection
  onSelect: (model: VideoModelSelection) => void
  showAuto?: boolean
  autoEnabled?: boolean
  /** New Direction closed row: product name only. Fish's panel has no vendor mark. */
  hideProvider?: boolean
}

const PROVIDER_GROUPS = getVisibleProviderGroups()
const VISIBLE_MODEL_IDS = PROVIDER_GROUPS.flatMap(group => group.products.flatMap(product => product.models))

const AUTO_MODEL = {
  label: 'Auto',
  provider: '',
  description: 'Chooses the model and settings for you.',
}

export function ModelTabSelector({ selectedModel, onSelect, showAuto = true, autoEnabled = true, hideProvider = false }: ModelTabSelectorProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const selected = selectedModel === 'auto' ? AUTO_MODEL : AI_VIDEO_MODELS[selectedModel]
  const selectedLabel = selectedModel === 'auto' ? AUTO_MODEL.label : pickerSelectionLabel(selectedModel)
  const selectedIsVisible = selectedModel === 'auto' || VISIBLE_MODEL_IDS.includes(selectedModel)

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
      <button
        type="button"
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Choose video model"
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors lg:rounded-lg',
          'bg-background hover:border-primary/50',
          open ? 'border-primary ring-2 ring-primary/20' : 'border-input'
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {!hideProvider && (selectedModel === 'auto'
            ? <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-border bg-card"><Sparkles className="h-4 w-4 text-primary" aria-hidden="true" /></span>
            : <ProviderMark provider={selected.provider} />)}
          <span className="text-sm font-medium text-foreground truncate">
            {selectedLabel}
          </span>
          {!hideProvider && (selectedModel === 'auto' ? selected.provider : providerLabel(selected.provider)) && (
            <span className="shrink-0 text-[10px] font-medium text-muted-foreground">
              {selectedModel === 'auto' ? selected.provider : providerLabel(selected.provider)}
            </span>
          )}
        </div>
        <ChevronDown
          aria-hidden="true"
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Video models"
          className="absolute z-50 mt-1 max-h-[min(24rem,60vh)] w-full overflow-y-auto rounded-2xl border border-border bg-card lg:rounded-lg"
        >
          {showAuto && <button
            type="button"
            role="option"
            aria-selected={selectedModel === 'auto'}
            disabled={!autoEnabled}
            onClick={() => {
              if (!autoEnabled) return
              onSelect('auto')
              setOpen(false)
            }}
            className={cn(
              'w-full flex items-start gap-3 border-b border-border px-3 py-2.5 text-left transition-colors',
              selectedModel === 'auto' ? 'bg-primary/5' : 'hover:bg-muted/50',
            )}
          >
            <div className="pt-1 shrink-0"><div className={cn('h-2 w-2 rounded-full', selectedModel === 'auto' ? 'bg-primary' : 'bg-transparent')} /></div>
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-border bg-card">
              <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className={cn('text-sm font-medium', selectedModel === 'auto' ? 'text-foreground' : 'text-foreground/80')}>{AUTO_MODEL.label}</span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{AUTO_MODEL.description}</p>
            </div>
          </button>}
          {PROVIDER_GROUPS.map(group => (
            <div key={group.provider} role="group" aria-label={group.label}>
              <div className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-border bg-muted/80 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {group.provider === 'higgsfield' ? <ProviderMark provider={group.provider} className="h-4 w-4" /> : null}
                {group.label}
              </div>
              {group.products.map(product => {
                const isActive = selectedModel !== 'auto' && product.models.includes(selectedModel)
                return (
                  <button
                    key={product.defaultModelId}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onClick={() => {
                      const next = modelIdForPickerProduct(product, selectedModel)
                      if (next !== selectedModel) onSelect(next)
                      setOpen(false)
                    }}
                    className={cn(
                      'w-full flex items-start gap-3 border-b border-border px-3 py-2.5 text-left transition-colors last:border-b-0',
                      isActive ? 'bg-primary/5' : 'hover:bg-muted/50',
                    )}
                  >
                    <div className="pt-1 shrink-0">
                      <div className={cn('h-2 w-2 rounded-full', isActive ? 'bg-primary' : 'bg-transparent')} />
                    </div>
                    <ProviderMark provider={product.provider} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className={cn('text-sm font-medium', isActive ? 'text-foreground' : 'text-foreground/80')}>
                          {product.label}
                        </span>
                        {product.models.includes('seedance-2-5') && (
                          <span className="shrink-0 rounded-sm bg-red-600 px-1.5 py-0.5 text-[8px] font-bold leading-none text-white">
                            HOT
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                        {product.description}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {!selectedIsVisible && (
        <p className="mt-2 text-xs text-muted-foreground">
          Historical model — {HIDDEN_VIDEO_MODEL_UNAVAILABLE.toLowerCase()}. Pick a current model to generate.
        </p>
      )}
    </div>
  )
}
