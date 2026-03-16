'use client'

import { useState } from 'react'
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
  const [isExpanded, setIsExpanded] = useState(false)

  const isVisible = layer.visible !== false
  const isLocked = layer.locked === true

  const getTypeColor = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-primary'
      case 'image': return 'bg-green-500'
      case 'decorative': return 'bg-muted-foreground/60'
    }
  }

  const getTypeBadgeStyle = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-primary/10 text-primary'
      case 'image': return 'bg-green-50 text-green-700'
      case 'decorative': return 'bg-muted text-muted-foreground'
    }
  }

  const getTypeLabel = (type: LayerType) => {
    switch (type) {
      case 'text': return 'Text Input'
      case 'image': return 'Image'
      case 'decorative': return 'Decorative'
    }
  }

  const inputClass = 'w-full px-3 py-2 border border rounded-xl text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent'
  const labelClass = 'block text-[10px] font-semibold text-muted-foreground'

  return (
    <div
      className={cn(
        'border rounded-xl transition-all duration-200',
        isSelected
          ? 'border-primary bg-primary/5'
          : 'border bg-white hover:border',
        !isVisible && 'opacity-50'
      )}
    >
      <div className="flex items-center gap-3 p-4">
        {/* Move up / down buttons */}
        <div className="flex flex-col shrink-0">
          <button
            type="button"
            disabled={isFirst}
            onClick={(e) => { e.stopPropagation(); onMoveUp() }}
            className="text-muted-foreground/60 hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed p-0.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
            </svg>
          </button>
          <button
            type="button"
            disabled={isLast}
            onClick={(e) => { e.stopPropagation(); onMoveDown() }}
            className="text-muted-foreground/60 hover:text-foreground disabled:opacity-25 disabled:cursor-not-allowed p-0.5"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        </div>

        {/* Visibility toggle */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onUpdate({ visible: !isVisible }) }}
          className={cn(
            'shrink-0 p-1 rounded transition-colors',
            isVisible ? 'text-foreground hover:text-muted-foreground' : 'text-muted-foreground/40 hover:text-muted-foreground'
          )}
          title={isVisible ? 'Hide layer' : 'Show layer'}
        >
          {isVisible ? (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
            </svg>
          )}
        </button>

        {/* Lock toggle */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onUpdate({ locked: !isLocked }) }}
          className={cn(
            'shrink-0 p-1 rounded transition-colors',
            isLocked ? 'text-amber-500 hover:text-amber-600' : 'text-muted-foreground/40 hover:text-muted-foreground'
          )}
          title={isLocked ? 'Unlock layer' : 'Lock layer'}
        >
          {isLocked ? (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          ) : (
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
            </svg>
          )}
        </button>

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
              className="bg-transparent border-none h-auto p-0 text-sm font-medium text-foreground focus:outline-none focus:ring-0 w-full"
            />
            {layer.type === 'text' && layer.textContent && (
              <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                {layer.textContent}
              </p>
            )}
          </div>

          <span className={cn('text-xs px-2 py-1 rounded-full shrink-0', getTypeBadgeStyle(layer.type))}>
            {getTypeLabel(layer.type)}
          </span>

          <button type="button" className="h-6 w-6 shrink-0 text-muted-foreground/60 hover:text-muted-foreground flex items-center justify-center">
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
                  ? 'bg-primary/10 text-primary hover:bg-primary/20'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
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
        <div className="px-4 pb-4 pt-2 space-y-4 border-t border transition-all duration-200">
          {/* Type Selection */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-muted-foreground">Type</label>
            <select
              value={layer.type}
              onChange={(e) => onUpdate({ type: e.target.value as LayerType })}
              className="w-full px-4 py-3 border border rounded-xl text-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent text-sm"
            >
              <option value="text">Text Input</option>
              <option value="image">Image Placeholder</option>
              <option value="decorative">Decorative</option>
            </select>
          </div>

          {/* Automation Settings */}
          {layer.type !== 'decorative' && layer.requiresInput && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted-foreground">Variable Name</label>
              <div className="flex-1 relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground/60 font-mono">
                  {'{{'}
                </span>
                <input
                  value={layer.inputName || ''}
                  onChange={(e) => onUpdate({
                    inputName: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_')
                  })}
                  placeholder="variable_name"
                  className="w-full px-8 py-3 border border rounded-xl text-foreground font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground/60 font-mono">
                  {'}}'}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground">
                {layer.type === 'text'
                  ? 'This variable will replace the text content when rendering.'
                  : 'This variable will accept an image URL when rendering.'}
              </p>
            </div>
          )}

          {/* Text Content */}
          {layer.type === 'text' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted-foreground">Text Content</label>
              <textarea
                value={layer.textContent || ''}
                onChange={(e) => onUpdate({ textContent: e.target.value })}
                placeholder="Enter text content..."
                rows={2}
                className="w-full px-4 py-3 border border rounded-xl text-foreground text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
              />
              <p className="text-[10px] text-muted-foreground">
                The text displayed on this layer. Edit here to preview changes on the canvas.
              </p>
            </div>
          )}

          {/* Text-specific fields */}
          {layer.type === 'text' && (
            <>
              {/* Font Family, Weight, Size */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground">Font</label>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className={labelClass}>Family</label>
                    <input
                      value={layer.fontFamily || 'Inter'}
                      onChange={(e) => onUpdate({ fontFamily: e.target.value })}
                      placeholder="Inter"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Weight</label>
                    <select
                      value={layer.fontWeight || 400}
                      onChange={(e) => onUpdate({ fontWeight: parseInt(e.target.value) })}
                      className={inputClass}
                    >
                      {[100, 200, 300, 400, 500, 600, 700, 800, 900].map(w => (
                        <option key={w} value={w}>{w}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass}>Size</label>
                    <input
                      type="number"
                      min={1}
                      value={layer.fontSize || 16}
                      onChange={(e) => onUpdate({ fontSize: parseInt(e.target.value) || 16 })}
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>

              {/* Text Color */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground">Text Color</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={layer.textColor || '#111827'}
                    onChange={(e) => onUpdate({ textColor: e.target.value })}
                    className="w-8 h-8 rounded border border cursor-pointer p-0"
                  />
                  <input
                    value={layer.textColor || '#111827'}
                    onChange={(e) => onUpdate({ textColor: e.target.value })}
                    placeholder="#111827"
                    className={cn(inputClass, 'flex-1 font-mono')}
                  />
                </div>
              </div>

              {/* Background Color */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground">Background Color</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={layer.fillColor || '#ffffff'}
                    onChange={(e) => onUpdate({ fillColor: e.target.value })}
                    className="w-8 h-8 rounded border border cursor-pointer p-0"
                  />
                  <input
                    value={layer.fillColor || ''}
                    onChange={(e) => onUpdate({ fillColor: e.target.value || undefined })}
                    placeholder="None"
                    className={cn(inputClass, 'flex-1 font-mono')}
                  />
                  {layer.fillColor && (
                    <button
                      type="button"
                      onClick={() => onUpdate({ fillColor: undefined })}
                      className="text-xs text-muted-foreground hover:text-destructive px-2 py-1"
                      title="Remove background"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Corner Radius */}
              <div className="space-y-2">
                <label className={labelClass}>Corner Radius</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    value={layer.borderRadius || 0}
                    onChange={(e) => onUpdate({ borderRadius: parseInt(e.target.value) || 0 })}
                    className={cn(inputClass, 'flex-1')}
                  />
                  <span className="text-xs text-muted-foreground shrink-0">px</span>
                </div>
              </div>

              {/* Text Alignment */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-muted-foreground">Text Alignment</label>
                <div className="flex gap-1">
                  {(['left', 'center', 'right'] as const).map(align => (
                    <button
                      key={align}
                      type="button"
                      onClick={() => onUpdate({ textAlign: align })}
                      className={cn(
                        'flex-1 py-2 text-xs rounded-lg border transition-colors',
                        (layer.textAlign || 'left') === align
                          ? 'bg-primary/10 border-primary text-primary'
                          : 'border bg-white text-muted-foreground hover:bg-muted'
                      )}
                    >
                      {align.charAt(0).toUpperCase() + align.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Line Height & Letter Spacing */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <label className={labelClass}>Line Height</label>
                  <input
                    type="number"
                    min={0.5}
                    max={5}
                    step={0.1}
                    value={layer.lineHeight ?? 1.2}
                    onChange={(e) => onUpdate({ lineHeight: parseFloat(e.target.value) || 1.2 })}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-2">
                  <label className={labelClass}>Letter Spacing</label>
                  <input
                    type="number"
                    step={0.1}
                    value={layer.letterSpacing ?? 0}
                    onChange={(e) => onUpdate({ letterSpacing: parseFloat(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Word / char limits */}
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-2">
                  <label className={labelClass}>Min Words</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.minWords || 0}
                    onChange={(e) => onUpdate({ minWords: parseInt(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-2">
                  <label className={labelClass}>Max Words</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxWords || 0}
                    onChange={(e) => onUpdate({ maxWords: parseInt(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
                <div className="space-y-2">
                  <label className={labelClass}>Max Chars</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxCharacters || 0}
                    onChange={(e) => onUpdate({ maxCharacters: parseInt(e.target.value) || 0 })}
                    className={inputClass}
                  />
                </div>
              </div>
            </>
          )}

          {/* Image layer fields */}
          {layer.type === 'image' && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted-foreground">Image URL</label>
              <input
                value={layer.assetUrl || ''}
                onChange={(e) => onUpdate({ assetUrl: e.target.value })}
                placeholder="https://example.com/image.png"
                className={cn(inputClass, 'font-mono')}
              />
              {layer.assetUrl && (
                <div className="mt-2 rounded-lg border border overflow-hidden bg-muted/30">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={layer.assetUrl}
                    alt={layer.name}
                    className="w-full max-h-32 object-contain"
                  />
                </div>
              )}
            </div>
          )}

          {/* Decorative layer info */}
          {layer.type === 'decorative' && layer.fillColor && (
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted-foreground">Fill Color</label>
              <div className="flex items-center gap-2">
                <div
                  className="w-8 h-8 rounded border border"
                  style={{ backgroundColor: layer.fillColor }}
                />
                <span className={cn('text-xs font-mono text-muted-foreground')}>{layer.fillColor}</span>
              </div>
            </div>
          )}

          {/* Position fields */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-muted-foreground">Position & Size</label>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground/60 mb-1">X</label>
                <input
                  type="number"
                  value={layer.x}
                  onChange={(e) => onUpdate({ x: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border rounded-lg text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground/60 mb-1">Y</label>
                <input
                  type="number"
                  value={layer.y}
                  onChange={(e) => onUpdate({ y: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border rounded-lg text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground/60 mb-1">Width</label>
                <input
                  type="number"
                  value={layer.width}
                  onChange={(e) => onUpdate({ width: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border rounded-lg text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground/60 mb-1">Height</label>
                <input
                  type="number"
                  value={layer.height}
                  onChange={(e) => onUpdate({ height: parseInt(e.target.value) || 0 })}
                  className="w-full px-2 py-2 border border rounded-lg text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                />
              </div>
            </div>
          </div>

          {/* Rotation */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-muted-foreground">Rotation</label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={layer.rotation || 0}
                onChange={(e) => onUpdate({ rotation: parseFloat(e.target.value) || 0 })}
                className={cn(inputClass, 'flex-1')}
              />
              <span className="text-xs text-muted-foreground shrink-0">deg</span>
            </div>
          </div>

          {/* Opacity slider */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-muted-foreground">Opacity</label>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(layer.opacity * 100)}
                onChange={(e) => onUpdate({ opacity: parseInt(e.target.value) / 100 })}
                className="flex-1 h-2 accent-primary cursor-pointer"
              />
              <span className="text-xs text-foreground font-mono w-10 text-right">
                {Math.round(layer.opacity * 100)}%
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
