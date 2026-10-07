'use client'

import { useState, useRef, useEffect } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { cn } from '@/lib/utils'
import { AI_IMAGE_MODELS, type ChoosableImageModelId, type ImageModelId, type ImageModelSelection } from '@/lib/ai/ai-image-models'

interface Props {
  selectedModel: ImageModelSelection
  onSelect: (model: ImageModelSelection) => void
}

const PROVIDER_GROUPS: { provider: string; ids: ChoosableImageModelId[] }[] = [
  { provider: 'BytePlus', ids: ['seedream', 'seedream-pro'] },
  { provider: 'OpenAI', ids: ['gpt-image-2.5-flare'] },
  { provider: 'Google', ids: ['nano-banana-flash', 'nano-banana-pro'] },
]

const GPT_IMAGE_25_SELECTOR_ID = 'gpt-image-2.5-flare'
const GPT_IMAGE_25_LABEL = 'GPT Image 2.5'
const GPT_IMAGE_25_DESCRIPTION = 'Choose the variant in Advanced settings.'

const AUTO_MODEL = {
  label: 'Auto',
  provider: '',
  description: 'Chooses the model and settings for you.',
}

function isGptImage25Selection(model: ImageModelSelection): boolean {
  return model === 'gpt-image-2.5-flare' || model === 'gpt-image-2.5-sunburst'
}

function AutoMark() {
  return (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-border bg-card">
      <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
    </span>
  )
}

export function ImageModelSelector({ selectedModel, onSelect }: Props) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const isSelectedGptImage25 = isGptImage25Selection(selectedModel)
  const selected = selectedModel === 'auto'
    ? AUTO_MODEL
    : AI_IMAGE_MODELS[isSelectedGptImage25 ? GPT_IMAGE_25_SELECTOR_ID : selectedModel]
  const selectedLabel = isSelectedGptImage25 ? GPT_IMAGE_25_LABEL : selected.label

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

  function selectModel(id: ImageModelId) {
    const isGptImage25 = id === GPT_IMAGE_25_SELECTOR_ID
    onSelect(isGptImage25 && isSelectedGptImage25 ? selectedModel : id)
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Choose image model"
        className={cn(
          'w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors lg:rounded-lg',
          'bg-background hover:border-primary/50',
          open ? 'border-primary ring-2 ring-primary/20' : 'border-input',
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {selectedModel === 'auto'
            ? <AutoMark />
            : <ProviderMark provider={selected.provider} />}
          <span className="text-sm font-medium text-foreground truncate">
            {selectedLabel}
          </span>
        </div>
        <ChevronDown
          aria-hidden="true"
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Image models"
          className="absolute z-50 mt-1 w-full overflow-hidden rounded-2xl border border-border bg-card lg:rounded-lg"
        >
          <ModelOption
            label={AUTO_MODEL.label}
            description={AUTO_MODEL.description}
            isActive={selectedModel === 'auto'}
            onClick={() => {
              onSelect('auto')
              setOpen(false)
            }}
          />
          {PROVIDER_GROUPS.map(group => (
            <div key={group.provider} role="group" aria-label={group.provider}>
              <div className="flex items-center gap-2 border-t border-border px-3 pb-1 pt-2.5">
                <ProviderMark provider={group.provider} />
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {group.provider}
                </span>
              </div>
              {group.ids.map(id => {
                const model = AI_IMAGE_MODELS[id]
                const isGptImage25 = id === GPT_IMAGE_25_SELECTOR_ID
                return (
                  <ModelOption
                    key={id}
                    label={isGptImage25 ? GPT_IMAGE_25_LABEL : model.label}
                    description={isGptImage25 ? GPT_IMAGE_25_DESCRIPTION : model.description}
                    provider={model.provider}
                    isActive={isGptImage25 ? isSelectedGptImage25 : selectedModel === id}
                    onClick={() => selectModel(id)}
                  />
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function ModelOption({
  label,
  description,
  provider,
  isActive,
  onClick,
}: {
  label: string
  description: string
  provider?: string
  isActive: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="option"
      aria-label={label}
      aria-selected={isActive}
      onClick={onClick}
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
      {provider ? <ProviderMark provider={provider} /> : <AutoMark />}
      <div className="min-w-0 flex-1">
        <span className={cn('text-sm font-medium', isActive ? 'text-foreground' : 'text-foreground/80')}>
          {label}
        </span>
        <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
          {description}
        </p>
      </div>
    </button>
  )
}
