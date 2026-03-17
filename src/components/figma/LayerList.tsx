'use client'

import { useCallback } from 'react'
import { Layer } from '@/lib/figma/types'
import { LayerRow } from './LayerRow'
import { X } from 'lucide-react'

interface LayerListProps {
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string) => void
  onUpdateLayer: (id: string, updates: Partial<Layer>) => void
  onReorderLayers: (layers: Layer[]) => void
  onClose?: () => void
}

export function LayerList({
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  onReorderLayers,
  onClose,
}: LayerListProps) {
  const textCount = layers.filter(l => l.type === 'text').length
  const imageCount = layers.filter(l => l.type === 'image').length
  const inputCount = layers.filter(l => l.requiresInput).length

  const handleMove = useCallback(
    (index: number, direction: 'up' | 'down') => {
      const target = direction === 'up' ? index - 1 : index + 1
      if (target < 0 || target >= layers.length) return

      const reordered = [...layers]
      const [moved] = reordered.splice(index, 1)
      reordered.splice(target, 0, moved)
      onReorderLayers(reordered)
    },
    [layers, onReorderLayers],
  )

  return (
    <div className="w-[200px] bg-card border-r flex flex-col shrink-0 overflow-hidden h-full">
      {/* Header */}
      <div className="px-3 py-2.5 border-b flex items-center justify-between">
        <h2 className="text-xs font-semibold text-foreground">Layers</h2>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-muted-foreground">
            {layers.length}
          </span>
          {/* Close button for mobile overlay */}
          {onClose && (
            <button
              onClick={onClose}
              className="lg:hidden text-muted-foreground hover:text-foreground p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Layer list */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
        {layers.map((layer, index) => (
          <LayerRow
            key={layer.id}
            layer={layer}
            isSelected={layer.id === selectedLayerId}
            isFirst={index === 0}
            isLast={index === layers.length - 1}
            onSelect={() => onSelectLayer(layer.id)}
            onUpdate={(updates) => onUpdateLayer(layer.id, updates)}
            onMoveUp={() => handleMove(index, 'up')}
            onMoveDown={() => handleMove(index, 'down')}
          />
        ))}
      </div>

      {/* Footer stats */}
      <div className="px-3 py-2 border-t">
        <p className="text-[10px] text-muted-foreground">
          {textCount} text, {imageCount} image, {inputCount} automated
        </p>
      </div>
    </div>
  )
}
