'use client'

import { useState } from 'react'
import { Layer, LayerType } from '@/lib/figma/types'
import { cn } from '@/lib/utils/cn'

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
  const [isExpanded, setIsExpanded] = useState(false)

  const getTypeColor = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-brand'
      case 'image': return 'bg-green-500'
      case 'decorative': return 'bg-neutral-400'
    }
  }

  const getTypeBadgeStyle = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-brand/10 text-brand'
      case 'image': return 'bg-green-50 text-green-700'
      case 'decorative': return 'bg-neutral-100 text-neutral-600'
    }
  }

  const getTypeLabel = (type: LayerType) => {
    switch (type) {
      case 'text': return 'Text Input'
      case 'image': return 'Image'
      case 'decorative': return 'Decorative'
    }
  }

  return (
    <div
      className={cn(
        'border rounded-xl transition-all duration-200',
        isSelected
          ? 'border-brand bg-brand-surface'
          : 'border-neutral-200 bg-white hover:border-neutral-300'
      )}
    >
      <div className="flex items-center gap-3 p-4">
        {/* Move up / down buttons */}
        <div className="flex flex-col shrink-0">
          <button
            type="button"
            disabled={isFirst}
            onClick={(e) => { e.stopPropagation(); onMoveUp() }}
            className="text-neutral-400 hover:text-neutral-700 disabled:opacity-25 disabled:cursor-not-allowed p-0.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
            </svg>
          </button>
          <button
            type="button"
            disabled={isLast}
            onClick={(e) => { e.stopPropagation(); onMoveDown() }}
            className="text-neutral-400 hover:text-neutral-700 disabled:opacity-25 disabled:cursor-not-allowed p-0.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        <div
          onClick={(e) => {
            if ((e.target as HTMLElement).closest('button, input, select, textarea')) return
            onSelect()
            setIsExpanded(!isExpanded)
          }}
          className="flex-1 flex items-center gap-3 cursor-pointer min-w-0"
        >
          <div className={cn('w-2.5 h-2.5 rounded-full shrink-0', getTypeColor(layer.type))} />

          <div className="flex-1 min-w-0">
            <input
              value={layer.name}
              onChange={(e) => onUpdate({ name: e.target.value })}
              onClick={(e) => e.stopPropagation()}
              className="bg-transparent border-none h-auto p-0 text-sm font-medium text-neutral-900 focus:outline-none focus:ring-0 w-full"
            />
            {layer.type === 'text' && layer.textContent && (
              <p className="text-[10px] text-neutral-500 truncate mt-0.5">
                {layer.textContent}
              </p>
            )}
          </div>

          <span className={cn('text-xs px-2 py-1 rounded-full shrink-0', getTypeBadgeStyle(layer.type))}>
            {getTypeLabel(layer.type)}
          </span>

          <button type="button" className="h-6 w-6 shrink-0 text-neutral-400 hover:text-neutral-600 flex items-center justify-center">
            {isExpanded ? (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            )}
          </button>
        </div>

        {layer.type !== 'decorative' && (
          <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                if (layer.requiresInput) {
                  onUpdate({ requiresInput: false, inputName: undefined })
                } else {
                  onUpdate({
                    requiresInput: true,
                    inputName: layer.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
                  })
                }
              }}
              className={cn(
                'h-7 px-2 text-xs gap-1 flex items-center rounded-lg transition-colors',
                layer.requiresInput
                  ? 'bg-brand/10 text-brand hover:bg-brand/20'
                  : 'text-neutral-500 hover:text-neutral-700 hover:bg-neutral-100'
              )}
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              {layer.requiresInput ? 'Automated' : 'Automate'}
            </button>
          </div>
        )}
      </div>

      {/* Expanded content */}
      {isExpanded && (
        <div className="px-4 pb-4 pt-2 space-y-4 border-t border-neutral-200 transition-all duration-200">
          {/* Type Selection */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-neutral-500">Type</label>
            <select
              value={layer.type}
              onChange={(e) => onUpdate({ type: e.target.value as LayerType })}
              className="w-full px-4 py-3 border border-neutral-300 rounded-xl text-neutral-900 focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent text-sm"
            >
              <option value="text">Text Input</option>
              <option value="image">Image Placeholder</option>
              <option value="decorative">Decorative</option>
            </select>
          </div>

          {/* Automation Settings */}
          {layer.type !== 'decorative' && layer.requiresInput && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-500">Variable Name</label>
              <div className="flex-1 relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400 font-mono">
                  {'{{'}
                </span>
                <input
                  value={layer.inputName || ''}
                  onChange={(e) => onUpdate({
                    inputName: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_')
                  })}
                  placeholder="variable_name"
                  className="w-full px-8 py-3 border border-neutral-300 rounded-xl text-neutral-900 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-neutral-400 font-mono">
                  {'}}'}
                </span>
              </div>
              <p className="text-[10px] text-neutral-500">
                {layer.type === 'text'
                  ? 'This variable will replace the text content when rendering.'
                  : 'This variable will accept an image URL when rendering.'}
              </p>
            </div>
          )}

          {/* Text Content */}
          {layer.type === 'text' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-500">Text Content</label>
              <textarea
                value={layer.textContent || ''}
                onChange={(e) => onUpdate({ textContent: e.target.value })}
                placeholder="Enter text content..."
                rows={2}
                className="w-full px-4 py-3 border border-neutral-300 rounded-xl text-neutral-900 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
              />
              <p className="text-[10px] text-neutral-500">
                The text displayed on this layer. Edit here to preview changes on the canvas.
              </p>
            </div>
          )}

          {/* Text-specific fields */}
          {layer.type === 'text' && (
            <>
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-neutral-500">Font</label>
                <div className="font-mono text-xs text-neutral-600 bg-neutral-50 rounded-xl p-3 border border-neutral-200">
                  {layer.fontFamily || 'Inter'}, {layer.fontWeight || 400}, {layer.fontSize || 16}px
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-2">
                  <label className="block text-[10px] font-semibold text-neutral-500">Min Words</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.minWords || 0}
                    onChange={(e) => onUpdate({ minWords: parseInt(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-xl text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block text-[10px] font-semibold text-neutral-500">Max Words</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxWords || 0}
                    onChange={(e) => onUpdate({ maxWords: parseInt(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-xl text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  />
                </div>
                <div className="space-y-2">
                  <label className="block text-[10px] font-semibold text-neutral-500">Max Chars</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxCharacters || 0}
                    onChange={(e) => onUpdate({ maxCharacters: parseInt(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border border-neutral-300 rounded-xl text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                  />
                </div>
              </div>
            </>
          )}

          {/* Position fields */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-neutral-500">Position & Size</label>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-neutral-400 mb-1">X</label>
                <input
                  type="number"
                  value={layer.x}
                  onChange={(e) => onUpdate({ x: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border-neutral-300 rounded-lg text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-neutral-400 mb-1">Y</label>
                <input
                  type="number"
                  value={layer.y}
                  onChange={(e) => onUpdate({ y: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border-neutral-300 rounded-lg text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-neutral-400 mb-1">Width</label>
                <input
                  type="number"
                  value={layer.width}
                  onChange={(e) => onUpdate({ width: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border-neutral-300 rounded-lg text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-neutral-400 mb-1">Height</label>
                <input
                  type="number"
                  value={layer.height}
                  onChange={(e) => onUpdate({ height: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border-neutral-300 rounded-lg text-neutral-900 text-xs focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
              </div>
            </div>
          </div>

          {/* Opacity display */}
          <div className="flex items-center justify-between text-xs">
            <span className="text-neutral-500">Opacity</span>
            <span className="text-neutral-900 font-mono">{Math.round(layer.opacity * 100)}%</span>
          </div>
        </div>
      )}
    </div>
  )
}
