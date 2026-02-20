'use client'

import { useCallback } from 'react'
import { Layer } from '@/lib/figma/types'
import { LayerRow } from './LayerRow'
import { Button } from '@/components/ui/LegacyButton'

interface LayerListProps {
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string) => void
  onUpdateLayer: (id: string, updates: Partial<Layer>) => void
  onReorderLayers: (layers: Layer[]) => void
  onSave: () => void
  isSaving: boolean
}

export function LayerList({
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  onReorderLayers,
  onSave,
  isSaving,
}: LayerListProps) {
  const textInputCount = layers.filter(l => l.type === 'text' && l.requiresInput).length
  const imageCount = layers.filter(l => l.type === 'image' && l.requiresInput).length
  const decorativeCount = layers.filter(l => l.type === 'decorative').length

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
    <div className="w-full lg:w-[400px] bg-white rounded-xl border border-neutral-200 flex flex-col h-full">
      {/* Header */}
      <div className="p-4 border-b border-neutral-200 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold text-neutral-900">Layers</h2>
          <span className="px-2 py-0.5 bg-brand/10 text-brand text-xs font-semibold rounded-full">
            {layers.length}
          </span>
        </div>
      </div>

      {/* Layer list */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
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

      {/* Footer */}
      <div className="p-4 border-t border-neutral-200 space-y-4">
        <p className="text-xs text-neutral-500">
          {textInputCount} text input{textInputCount !== 1 ? 's' : ''}, {imageCount} image placeholder{imageCount !== 1 ? 's' : ''}, {decorativeCount} decorative
        </p>
        <Button
          variant="secondary"
          size="md"
          onClick={onSave}
          disabled={isSaving}
          fullWidth
        >
          {isSaving ? 'Saving...' : 'Save Template'}
        </Button>
      </div>
    </div>
  )
}
