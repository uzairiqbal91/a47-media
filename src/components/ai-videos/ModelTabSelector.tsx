'use client'

import { useState, useRef, useEffect } from 'react'
import { cn } from '@/lib/utils'
import {
  AI_VIDEO_MODELS,
  getVideoModelSelection,
  getVisibleModelGroups,
  providerLabel,
  resolveVideoModelId,
  type ModelId,
  type VideoModelGroup,
} from '@/lib/ai/ai-video-models'

interface ModelTabSelectorProps {
  selectedModel: ModelId
  onSelect: (model: ModelId) => void
}

const MODEL_GROUPS = getVisibleModelGroups()

/** Provider badge color */
function providerColor(provider: string) {
  switch (provider) {
    case 'byteplus': return 'bg-blue-500/10 text-blue-600'
    case 'dashscope': return 'bg-editorial-callout text-editorial-teal'
    case 'google': return 'bg-violet-500/10 text-violet-600' // Gemini's blue-purple brand; distinct from BytePlus blue
    case 'kling': return 'bg-green-500/10 text-green-600' // Kling's green brand; distinct from DashScope teal
    default: return 'bg-muted text-muted-foreground'
  }
}


export function ModelTabSelector({ selectedModel, onSelect }: ModelTabSelectorProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const selected = AI_VIDEO_MODELS[selectedModel]
  const selectedPresentation = getVideoModelSelection(selectedModel)
  const selectedGroup = MODEL_GROUPS.find(group => group.family === selectedPresentation.family)
  const selectedVariant = selectedGroup?.variants.find(variant => variant.version === selectedPresentation.version)
  const selectedIsVisible = selectedGroup?.models.includes(selectedModel) ?? false

  function selectFamily(group: VideoModelGroup) {
    // `|| !selectedIsVisible` is the escape hatch, not a redundancy. A retry pins a hidden
    // historical model (Seedance 1.5, HappyHorse 1.0); its Version and Mode controls are
    // suppressed because the version is not offered, so re-picking the family is the ONLY way
    // back to that family's current model. Without this the operator is stranded on — and
    // charged for — the deprecated model, since this dropdown is the form's one model surface.
    if (group.family !== selectedPresentation.family || !selectedIsVisible) {
      onSelect(group.models[0])
    }
    setOpen(false)
  }

  function selectVersion(version: string) {
    const variant = selectedGroup?.variants.find(item => item.version === version)
    if (!variant) return
    const matchingMode = variant.modes.find(item => item.mode === selectedPresentation.mode)
    const mode = (matchingMode ?? variant.modes[0]).mode
    const resolved = resolveVideoModelId(selectedPresentation.family, version, mode)
    if (resolved && resolved !== selectedModel) onSelect(resolved)
  }

  function selectMode(mode: typeof selectedPresentation.mode) {
    const resolved = resolveVideoModelId(selectedPresentation.family, selectedPresentation.version, mode)
    if (resolved && resolved !== selectedModel) onSelect(resolved)
  }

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
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Choose video model family"
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors',
          'bg-background hover:border-primary/50',
          open ? 'border-primary ring-2 ring-primary/20' : 'border-input'
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-medium text-foreground truncate">
            {selectedPresentation.familyLabel} · {selectedPresentation.version} · {selectedPresentation.modeLabel}
          </span>
          <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium', providerColor(selected.provider))}>
            {providerLabel(selected.provider)}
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
        <div
          role="listbox"
          aria-label="Video model families"
          className="absolute z-50 mt-1 max-h-[min(24rem,60vh)] w-full overflow-y-auto rounded-lg border border-border bg-card"
        >
          {/* Rows are distinguished by the primary (rust) active marker, not by a per-family
              hue: DESIGN.md keeps rust as the only saturated accent, so a blue/violet/green
              family palette would be the first SaaS colour in the UI — and the neutral family
              would have collided with the row hover tint anyway. */}
          {MODEL_GROUPS.map(group => {
            const isActive = selectedPresentation.family === group.family
            return (
              <button
                key={group.family}
                type="button"
                role="option"
                aria-selected={isActive}
                onClick={() => selectFamily(group)}
                className={cn(
                  'flex w-full items-center justify-between gap-3 border-b border-border px-3 py-2.5 text-left transition-colors last:border-b-0',
                  isActive ? 'bg-primary/5 text-foreground' : 'text-foreground/80 hover:bg-muted/50',
                )}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <span
                    aria-hidden="true"
                    className={cn('h-2 w-2 shrink-0 rounded-full', isActive ? 'bg-primary' : 'bg-transparent')}
                  />
                  {group.label}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {group.models.length} {group.models.length === 1 ? 'option' : 'options'}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {!selectedIsVisible && (
        <p className="mt-2 text-xs text-muted-foreground">
          Historical model — available for this retry, but not for new generations.
        </p>
      )}

      {selectedIsVisible && selectedGroup && selectedGroup.variants.length > 1 && (
        <div className="mt-3" aria-label="Video model version">
          <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Version</p>
          <div className="flex flex-wrap gap-1">
            {selectedGroup.variants.map(variant => (
              <span key={variant.version} className="inline-flex pt-1.5">
                <span className="relative inline-flex">
                  {selectedGroup.family === 'seedance' && variant.version === '2.5' && (
                    <span className="absolute left-full top-0 z-10 flex min-w-7 -translate-x-1/2 -translate-y-1/2 rotate-45 items-center justify-center rounded-sm bg-red-600 px-1.5 py-0.5 text-center text-[8px] font-bold leading-none text-white shadow-sm">
                      HOT
                    </span>
                  )}
                  <button
                    type="button"
                    aria-pressed={variant.version === selectedPresentation.version}
                    onClick={() => selectVersion(variant.version)}
                    className={cn(
                      'rounded-md border px-2.5 py-1 text-xs transition-colors',
                      variant.version === selectedPresentation.version
                        ? 'border-primary bg-primary/5 text-primary'
                        : 'border-border text-muted-foreground hover:border-primary/50 hover:text-foreground',
                    )}
                  >
                    {variant.version}
                  </button>
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {selectedIsVisible && selectedVariant && selectedVariant.modes.length > 1 && (
        <div className="mt-3" aria-label="Video generation mode">
          <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Mode</p>
          <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
            {selectedVariant.modes.map(option => (
              <button
                key={option.mode}
                type="button"
                aria-pressed={option.modelId === selectedModel}
                onClick={() => selectMode(option.mode)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  option.modelId === selectedModel
                    ? 'bg-card text-foreground ring-1 ring-border'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* The registry `description` carries the caveats that decide the choice — Turbo has no
          first/last frame, Gemini caps at ~10s/720p, Motion Control bills by output. The flat
          dropdown this picker replaced was the only surface that rendered it; grouping by
          family removed the row it lived on, so it moves here, pinned to the resolved model. */}
      {selected.description && (
        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          {selected.label} — {selected.description}
        </p>
      )}
    </div>
  )
}
