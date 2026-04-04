'use client'

import { cn } from '@/lib/utils'
import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'

interface ModelTabSelectorProps {
  selectedModel: ModelId
  onSelect: (model: ModelId) => void
}

const MODEL_ORDER: ModelId[] = ['seedance-1-5', 'wan2.7-t2v', 'wan2.7-i2v', 'wan2.7-r2v']

export function ModelTabSelector({ selectedModel, onSelect }: ModelTabSelectorProps) {
  return (
    <div className="flex gap-1 p-1 bg-muted/50 rounded-lg">
      {MODEL_ORDER.map(id => {
        const model = AI_VIDEO_MODELS[id]
        const isActive = selectedModel === id
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            className={cn(
              'flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all',
              isActive
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {model.label}
          </button>
        )
      })}
    </div>
  )
}
