'use client'

import { Layer, LayerType } from '@/lib/figma/types'
import { cn } from '@/lib/utils'

interface LayerRowProps {
  layer: Layer
  isSelected: boolean
  isFirst: boolean
  isLast: boolean
  onSelect: () => void
  onUpdate: (updates: Partial<Layer>) => void
  onMoveUp: () => void
  onMoveDown: () => void
}

export function LayerRow({
  layer,
  isSelected,
  isFirst,
  isLast,
  onSelect,
  onUpdate,
  onMoveUp,
  onMoveDown,
}: LayerRowProps) {
  const isVisible = layer.visible !== false
  const isLocked = layer.locked === true

  const getTypeColor = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-primary'
      case 'image': return 'bg-green-500'
      case 'decorative': return 'bg-muted-foreground/60'
    }
  }

  return (
    <div
      onClick={onSelect}
      className={cn(
        'flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer transition-colors group',
        isSelected
          ? 'bg-primary/10 text-foreground'
          : 'hover:bg-muted/50 text-foreground',
        !isVisible && 'opacity-40'
      )}
    >
      {/* Move up/down */}
      <div className="flex flex-col shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <button
          type="button"
          disabled={isFirst}
          onClick={(e) => { e.stopPropagation(); onMoveUp() }}
          className="text-muted-foreground/60 hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed p-0"
        >
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
          </svg>
        </button>
        <button
          type="button"
          disabled={isLast}
          onClick={(e) => { e.stopPropagation(); onMoveDown() }}
          className="text-muted-foreground/60 hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed p-0"
        >
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </button>
      </div>

      {/* Type dot */}
      <div className={cn('w-2 h-2 rounded-full shrink-0', getTypeColor(layer.type))} />

      {/* Name */}
      <span className="flex-1 text-xs font-medium truncate min-w-0">
        {layer.name}
      </span>

      {/* Input indicator */}
      {layer.requiresInput && (
        <svg className="w-3 h-3 text-primary shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
      )}

      {/* Visibility toggle */}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onUpdate({ visible: !isVisible }) }}
        className={cn(
          'shrink-0 p-0.5 rounded transition-colors',
          isVisible ? 'text-muted-foreground/60 hover:text-foreground' : 'text-muted-foreground/30 hover:text-muted-foreground'
        )}
        title={isVisible ? 'Hide layer' : 'Show layer'}
      >
        {isVisible ? (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
          </svg>
        ) : (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
          </svg>
        )}
      </button>

      {/* Lock toggle */}
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onUpdate({ locked: !isLocked }) }}
        className={cn(
          'shrink-0 p-0.5 rounded transition-colors',
          isLocked ? 'text-amber-500 hover:text-amber-600' : 'text-muted-foreground/30 hover:text-muted-foreground'
        )}
        title={isLocked ? 'Unlock layer' : 'Lock layer'}
      >
        {isLocked ? (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        ) : (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
          </svg>
        )}
      </button>
    </div>
  )
}
