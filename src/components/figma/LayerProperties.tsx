'use client'

import type { Layer, LayerType } from '@/lib/figma/types'
import { cn } from '@/lib/utils'
import { X } from 'lucide-react'
import { SeedreamImageField } from '@/components/carousel/SeedreamImageField'

interface LayerPropertiesProps {
  layer: Layer | null
  onUpdate: (id: string, updates: Partial<Layer>) => void
  onClose?: () => void
  /** In carousel mode, hide template-editing fields (type selector, automation, variable name, font family, word limits) */
  mode?: 'template' | 'carousel'
}

/** Parse a number input value, returning fallback for empty/NaN */
function parseNum(value: string, fallback: number): number {
  if (value === '' || value === '-') return fallback
  const n = Number(value)
  return Number.isNaN(n) ? fallback : n
}

/** Parse an optional number input — empty string → undefined */
function parseOptionalNum(value: string): number | undefined {
  if (value === '') return undefined
  const n = Number(value)
  return Number.isNaN(n) || n < 0 ? undefined : n
}

export function LayerProperties({ layer, onUpdate, onClose, mode = 'template' }: LayerPropertiesProps) {
  const isCarousel = mode === 'carousel'
  if (!layer) {
    return (
      <div className="w-[240px] bg-card border-l flex flex-col shrink-0 h-full">
        <div className="p-3 border-b flex items-center justify-between">
          <h3 className="text-xs font-semibold text-foreground">Properties</h3>
          {onClose && (
            <button onClick={onClose} className="lg:hidden text-muted-foreground hover:text-foreground p-0.5">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <p className="text-xs text-muted-foreground text-center">
            Select a layer to edit properties
          </p>
        </div>
      </div>
    )
  }

  const update = (updates: Partial<Layer>) => onUpdate(layer.id, updates)

  const inputClass = 'w-full px-2.5 py-1.5 border rounded-lg text-foreground text-xs focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent bg-background'
  const labelClass = 'block text-[10px] font-semibold text-muted-foreground uppercase tracking-wide'
  const sectionClass = 'space-y-2'

  const getTypeBadgeStyle = (type: LayerType) => {
    switch (type) {
      case 'text': return 'bg-primary/10 text-primary'
      case 'image': return 'bg-green-50 text-green-700'
      case 'decorative': return 'bg-muted text-muted-foreground'
      case 'overlay': return 'bg-editorial-callout text-editorial-teal'
      case 'shape': return 'bg-orange-50 text-orange-700'
    }
  }

  return (
    <div className="w-[240px] bg-card border-l flex flex-col shrink-0 overflow-hidden h-full">
      {/* Header */}
      <div className="p-3 border-b flex items-center justify-between">
        <h3 className="text-xs font-semibold text-foreground truncate">{layer.name}</h3>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={cn('text-[10px] px-1.5 py-0.5 rounded-full', getTypeBadgeStyle(layer.type))}>
            {layer.type}
          </span>
          {onClose && (
            <button onClick={onClose} className="lg:hidden text-muted-foreground hover:text-foreground p-0.5">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Type Selection (template mode only) */}
        {!isCarousel && (
          <div className={sectionClass}>
            <label className={labelClass}>Type</label>
            <select
              value={layer.type}
              onChange={(e) => update({ type: e.target.value as LayerType })}
              className={inputClass}
            >
              <option value="text">Text Input</option>
              <option value="image">Image Placeholder</option>
              <option value="decorative">Decorative</option>
            </select>
          </div>
        )}

        {/* Position & Size */}
        <div className={sectionClass}>
          <label className={labelClass}>Position</label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-muted-foreground/60 mb-0.5">X</label>
              <input
                type="number"
                value={layer.x ?? 0}
                onChange={(e) => update({ x: parseNum(e.target.value, 0) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Y</label>
              <input
                type="number"
                value={layer.y ?? 0}
                onChange={(e) => update({ y: parseNum(e.target.value, 0) })}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        <div className={sectionClass}>
          <label className={labelClass}>Size</label>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] text-muted-foreground/60 mb-0.5">W</label>
              <input
                type="number"
                min={0}
                value={layer.width ?? 0}
                onChange={(e) => update({ width: parseNum(e.target.value, 0) })}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] text-muted-foreground/60 mb-0.5">H</label>
              <input
                type="number"
                min={0}
                value={layer.height ?? 0}
                onChange={(e) => update({ height: parseNum(e.target.value, 0) })}
                className={inputClass}
              />
            </div>
          </div>
        </div>

        {/* Rotation */}
        <div className={sectionClass}>
          <label className={labelClass}>Rotation</label>
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={layer.rotation ?? 0}
              onChange={(e) => update({ rotation: parseNum(e.target.value, 0) })}
              className={cn(inputClass, 'flex-1')}
            />
            <span className="text-[10px] text-muted-foreground shrink-0">deg</span>
          </div>
        </div>

        {/* Opacity */}
        <div className={sectionClass}>
          <label className={labelClass}>Opacity</label>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round((layer.opacity ?? 1) * 100)}
              onChange={(e) => update({ opacity: Number(e.target.value) / 100 })}
              className="flex-1 h-1.5 accent-primary cursor-pointer"
            />
            <span className="text-[10px] text-foreground font-mono w-8 text-right">
              {Math.round((layer.opacity ?? 1) * 100)}%
            </span>
          </div>
        </div>

        {/* Automation (template mode only) */}
        {!isCarousel && layer.type !== 'decorative' && (
          <div className={sectionClass}>
            <label className={labelClass}>Automation</label>
            <button
              type="button"
              onClick={() => {
                if (layer.requiresInput) {
                  update({ requiresInput: false, inputName: undefined })
                } else {
                  update({
                    requiresInput: true,
                    inputName: layer.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
                  })
                }
              }}
              className={cn(
                'w-full h-8 px-3 text-xs gap-1.5 flex items-center justify-center rounded-lg transition-colors',
                layer.requiresInput
                  ? 'bg-primary/10 text-primary hover:bg-primary/20'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted border'
              )}
            >
              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
              </svg>
              {layer.requiresInput ? 'Automated' : 'Enable Automation'}
            </button>

            {layer.requiresInput && (
              <div className="mt-2">
                <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Variable Name</label>
                <div className="relative">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground/60 font-mono">
                    {'{{'}
                  </span>
                  <input
                    value={layer.inputName || ''}
                    onChange={(e) => update({
                      inputName: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_')
                    })}
                    placeholder="variable_name"
                    className={cn(inputClass, 'px-6 font-mono')}
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground/60 font-mono">
                    {'}}'}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Text Content */}
        {layer.type === 'text' && (
          <div className={sectionClass}>
            <label className={labelClass}>Text Content</label>
            <textarea
              value={layer.textContent || ''}
              onChange={(e) => update({ textContent: e.target.value })}
              placeholder="Enter text content..."
              rows={3}
              className={cn(inputClass, 'resize-none')}
            />
          </div>
        )}

        {/* Text-specific fields */}
        {layer.type === 'text' && (
          <>
            {/* Font */}
            <div className={sectionClass}>
              <label className={labelClass}>Font</label>
              <div className={isCarousel ? 'grid grid-cols-2 gap-1.5' : 'grid grid-cols-3 gap-1.5'}>
                {!isCarousel && (
                  <div>
                    <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Family</label>
                    <input
                      value={layer.fontFamily || 'Inter'}
                      onChange={(e) => update({ fontFamily: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Weight</label>
                  <select
                    value={layer.fontWeight ?? 400}
                    onChange={(e) => update({ fontWeight: Number(e.target.value) })}
                    className={inputClass}
                  >
                    {[100, 200, 300, 400, 500, 600, 700, 800, 900].map(w => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Size</label>
                  <input
                    type="number"
                    min={1}
                    value={layer.fontSize ?? 16}
                    onChange={(e) => update({ fontSize: parseNum(e.target.value, 16) })}
                    className={inputClass}
                  />
                </div>
              </div>
            </div>

            {/* Text Color */}
            <div className={sectionClass}>
              <label className={labelClass}>Text Color</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={layer.textColor || '#111827'}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className="w-7 h-7 rounded border cursor-pointer p-0 shrink-0"
                />
                <input
                  value={layer.textColor || '#111827'}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className={cn(inputClass, 'flex-1 font-mono')}
                />
              </div>
            </div>

            {/* Background Color */}
            <div className={sectionClass}>
              <label className={labelClass}>Background Color</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={layer.fillColor || '#ffffff'}
                  onChange={(e) => update({ fillColor: e.target.value })}
                  className="w-7 h-7 rounded border cursor-pointer p-0 shrink-0"
                />
                <input
                  value={layer.fillColor || ''}
                  onChange={(e) => update({ fillColor: e.target.value || undefined })}
                  placeholder="None"
                  className={cn(inputClass, 'flex-1 font-mono')}
                />
                {layer.fillColor && (
                  <button
                    type="button"
                    onClick={() => update({ fillColor: undefined })}
                    className="text-[10px] text-muted-foreground hover:text-destructive px-1"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Corner Radius */}
            <div className={sectionClass}>
              <label className={labelClass}>Corner Radius</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  value={layer.borderRadius ?? 0}
                  onChange={(e) => update({ borderRadius: parseNum(e.target.value, 0) })}
                  className={cn(inputClass, 'flex-1')}
                />
                <span className="text-[10px] text-muted-foreground shrink-0">px</span>
              </div>
            </div>

            {/* Text Alignment */}
            <div className={sectionClass}>
              <label className={labelClass}>Alignment</label>
              <div className="flex gap-0.5">
                {(['left', 'center', 'right'] as const).map(align => (
                  <button
                    key={align}
                    type="button"
                    onClick={() => update({ textAlign: align })}
                    className={cn(
                      'flex-1 py-1.5 text-[10px] rounded-md border transition-colors',
                      (layer.textAlign || 'left') === align
                        ? 'bg-primary/10 border-primary text-primary'
                        : 'border bg-background text-muted-foreground hover:bg-muted'
                    )}
                  >
                    {align.charAt(0).toUpperCase() + align.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            {/* Line Height & Letter Spacing */}
            <div className="grid grid-cols-2 gap-2">
              <div className={sectionClass}>
                <label className={labelClass}>Line Height</label>
                <input
                  type="number"
                  min={0.5}
                  max={5}
                  step={0.1}
                  value={layer.lineHeight ?? 1.2}
                  onChange={(e) => update({ lineHeight: parseNum(e.target.value, 1.2) })}
                  className={inputClass}
                />
              </div>
              <div className={sectionClass}>
                <label className={labelClass}>Letter Spacing</label>
                <input
                  type="number"
                  step={0.1}
                  value={layer.letterSpacing ?? 0}
                  onChange={(e) => update({ letterSpacing: parseNum(e.target.value, 0) })}
                  className={inputClass}
                />
              </div>
            </div>

            {/* Word / char limits (template mode only) */}
            {!isCarousel && <div className={sectionClass}>
              <label className={labelClass}>Word / Char Limits</label>
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Min W</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.minWords ?? ''}
                    onChange={(e) => update({ minWords: parseOptionalNum(e.target.value) })}
                    placeholder="—"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Max W</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxWords ?? ''}
                    onChange={(e) => update({ maxWords: parseOptionalNum(e.target.value) })}
                    placeholder="—"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-muted-foreground/60 mb-0.5">Max Ch</label>
                  <input
                    type="number"
                    min={0}
                    value={layer.maxCharacters ?? ''}
                    onChange={(e) => update({ maxCharacters: parseOptionalNum(e.target.value) })}
                    placeholder="—"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>}
          </>
        )}

        {/* Image layer fields */}
        {layer.type === 'image' && (
          isCarousel ? (
            /* Carousel mode: full image picker with Current / AI Generate / Upload tabs */
            <SeedreamImageField
              currentImageUrl={layer.assetUrl || null}
              onImageSelect={(url) => update({ assetUrl: url })}
              compact
            />
          ) : (
            /* Template mode: simple URL input */
            <div className={sectionClass}>
              <label className={labelClass}>Image URL</label>
              <input
                value={layer.assetUrl || ''}
                onChange={(e) => update({ assetUrl: e.target.value })}
                placeholder="https://example.com/image.png"
                className={cn(inputClass, 'font-mono')}
              />
              {layer.assetUrl && (
                <div className="mt-1.5 rounded-lg border overflow-hidden bg-muted/30">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={layer.assetUrl}
                    alt={layer.name}
                    className="w-full max-h-24 object-contain"
                  />
                </div>
              )}
            </div>
          )
        )}

        {/* Decorative fill color */}
        {layer.type === 'decorative' && (
          <div className={sectionClass}>
            <label className={labelClass}>Fill Color</label>
            <div className="flex items-center gap-1.5">
              <input
                type="color"
                value={layer.fillColor || '#ffffff'}
                onChange={(e) => update({ fillColor: e.target.value })}
                className="w-7 h-7 rounded border cursor-pointer p-0 shrink-0"
              />
              <input
                value={layer.fillColor || ''}
                onChange={(e) => update({ fillColor: e.target.value || undefined })}
                placeholder="None"
                className={cn(inputClass, 'flex-1 font-mono')}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
