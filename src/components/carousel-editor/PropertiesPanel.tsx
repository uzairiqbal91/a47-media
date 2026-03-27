'use client'

import React, { useState, useCallback, useRef, useMemo } from 'react'
import { Loader2, RefreshCw, Eye, EyeOff, Plus } from 'lucide-react'
import { SeedreamImageField } from '@/components/carousel/SeedreamImageField'
import type { CarouselSlideStructure, CarouselSlideCopy, SlideLayerOverride } from '@/types/database'

interface FieldLimits {
  min_words: number
  max_words: number
  max_characters?: number
}

interface PropertiesPanelProps {
  slide: CarouselSlideCopy
  slideStructure: CarouselSlideStructure
  templateLimits: Record<string, FieldLimits> | null
  isEndSlide: boolean
  isRendering: boolean
  runId: string
  slidePosition: number
  selectedLayer: string | null
  layerOverrides: Record<string, SlideLayerOverride> | undefined
  onFieldChange: (key: string, value: string) => void
  onSlideUpdated: (position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => void
  onLayerChange: (layerName: string, override: SlideLayerOverride) => void
  onAddCustomText: () => void
}

const SKIP_FIELDS = new Set(['credit', 'image_url'])

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

function getFieldStatus(value: string, limits: FieldLimits | undefined): 'ok' | 'warning' | 'error' {
  if (!limits) return 'ok'
  const chars = value.length
  const words = countWords(value)

  if (limits.max_characters && chars > limits.max_characters) return 'error'
  if (words > limits.max_words) return 'error'
  if (limits.max_characters && chars > limits.max_characters * 0.8) return 'warning'
  if (words > limits.max_words * 0.8) return 'warning'
  return 'ok'
}

const statusColors = {
  ok: 'text-green-600',
  warning: 'text-amber-600',
  error: 'text-destructive',
}

export const PropertiesPanel = React.memo(function PropertiesPanel({
  slide,
  slideStructure,
  templateLimits,
  isEndSlide,
  isRendering: externalIsRendering,
  runId,
  slidePosition,
  selectedLayer,
  layerOverrides,
  onFieldChange,
  onSlideUpdated,
  onLayerChange,
  onAddCustomText,
}: PropertiesPanelProps) {
  const [isRendering, setIsRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Collect content keys that belong to custom layers (exclude from regular text fields)
  const customContentKeys = useMemo(() => {
    if (!layerOverrides) return new Set<string>()
    return new Set(
      Object.values(layerOverrides)
        .filter(ov => ov.isCustom)
        .map(ov => ov.contentKey)
        .filter((k): k is string => !!k)
    )
  }, [layerOverrides])

  const textFields = useMemo(() => {
    if (!slide?.content) return []
    return Object.entries(slide.content).filter(
      ([key]) => key !== 'image_url' && !customContentKeys.has(key)
    )
  }, [slide?.content, customContentKeys])

  const hasErrors = useMemo(() => {
    if (!templateLimits || !slide?.content) return false
    return Object.entries(slide.content).some(([key, value]) => {
      if (SKIP_FIELDS.has(key)) return false
      return getFieldStatus(value, templateLimits[key]) === 'error'
    })
  }, [slide?.content, templateLimits])

  const handleRenderSlide = useCallback(async () => {
    setIsRendering(true)
    setRenderError(null)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const inputs: Record<string, string> = { ...slide.content }

      const res = await fetch(`/api/carousel/${runId}/render-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slidePosition,
          templateId: slide.template_id,
          inputs,
          layer_overrides: slide.layer_overrides ?? undefined,
        }),
        signal: controller.signal,
      })

      const data = await res.json()

      if (!res.ok) {
        setRenderError(data.error || 'Re-render failed')
        return
      }

      const updatedCopy: CarouselSlideCopy = {
        ...slide,
        content: { ...slide.content },
        word_counts: Object.fromEntries(
          Object.entries(slide.content).map(([k, v]) => [k, countWords(v)])
        ),
      }

      onSlideUpdated(slidePosition, data.image_url, updatedCopy)
      setRenderError(null)
    } catch (err: any) {
      if (err?.name === 'AbortError') return
      setRenderError('Network error. Please try again.')
    } finally {
      setIsRendering(false)
      abortRef.current = null
    }
  }, [slide, runId, slidePosition, onSlideUpdated])

  if (!slide) {
    return (
      <div className="w-[280px] flex-shrink-0 border-l bg-white p-4">
        <p className="text-sm text-muted-foreground">No slide selected</p>
      </div>
    )
  }

  return (
    <div className="w-[280px] flex-shrink-0 border-l bg-white overflow-y-auto">
      <div className="p-4 space-y-4">
        {/* Header */}
        <div>
          <h3 className="text-sm font-semibold text-foreground">Properties</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Slide {slidePosition + 1} — {slideStructure?.slide_type ?? 'content'}
          </p>
        </div>

        {/* Layer visibility toggle */}
        {selectedLayer && selectedLayer !== 'base_image' && (
          <div className="pt-2 border-t">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
              Selected Layer
            </p>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground capitalize">
                {selectedLayer.replace(/_/g, ' ')}
              </span>
              <button
                onClick={() => {
                  const isHidden = layerOverrides?.[selectedLayer]?.hidden
                  onLayerChange(selectedLayer, { hidden: !isHidden })
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  layerOverrides?.[selectedLayer]?.hidden
                    ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                    : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
                }`}
              >
                {layerOverrides?.[selectedLayer]?.hidden ? (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Show
                  </>
                ) : (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Hide
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Custom layer text editing */}
        {selectedLayer && layerOverrides?.[selectedLayer]?.isCustom && (() => {
          const ov = layerOverrides[selectedLayer]!
          const contentKey = ov.contentKey ?? selectedLayer
          const text = slide.content?.[contentKey] ?? ''
          return (
            <div className="pt-2 border-t space-y-2">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Custom Text
              </p>
              <textarea
                value={text}
                onChange={e => onFieldChange(contentKey, e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-md border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50"
                rows={3}
                placeholder="Enter text..."
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-muted-foreground block mb-0.5">Color</label>
                  <input
                    type="color"
                    value={ov.color ?? '#FFFFFF'}
                    onChange={e => onLayerChange(selectedLayer, { color: e.target.value })}
                    className="w-full h-7 rounded border cursor-pointer"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground block mb-0.5">Size</label>
                  <input
                    type="number"
                    value={ov.fontSize ?? 48}
                    onChange={e => onLayerChange(selectedLayer, { fontSize: parseInt(e.target.value) || 48 })}
                    className="w-full px-2 py-1 text-xs rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-primary/50"
                    min={12}
                    max={200}
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-muted-foreground block mb-0.5">Align</label>
                <div className="flex gap-1">
                  {(['left', 'center', 'right'] as const).map(align => (
                    <button
                      key={align}
                      onClick={() => onLayerChange(selectedLayer, { textAlign: align })}
                      className={`flex-1 px-2 py-1 text-[10px] rounded border transition-colors ${
                        (ov.textAlign ?? 'left') === align
                          ? 'bg-primary text-white border-primary'
                          : 'bg-gray-50 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      {align.charAt(0).toUpperCase() + align.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )
        })()}

        {isEndSlide ? (
          <p className="text-sm text-muted-foreground italic">
            End slide has no editable text fields.
          </p>
        ) : (
          <>
            {/* Text fields */}
            <div className="space-y-3">
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                Text Fields
              </p>
              {textFields.map(([key, value]) => {
                const limits = templateLimits?.[key]
                const status = SKIP_FIELDS.has(key) ? 'ok' : getFieldStatus(value, limits)
                const words = countWords(value)
                const chars = value.length

                return (
                  <div key={key}>
                    <label className="text-xs font-medium text-foreground capitalize block mb-1">
                      {key.replace(/_/g, ' ')}
                    </label>
                    {value.length > 40 || key === 'body' ? (
                      <textarea
                        value={value}
                        onChange={e => onFieldChange(key, e.target.value)}
                        className={`w-full px-2.5 py-1.5 text-xs rounded-md border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                          status === 'error' ? 'border-destructive/20 focus:ring-destructive/20' : ''
                        }`}
                        rows={3}
                        disabled={isRendering}
                      />
                    ) : (
                      <input
                        type="text"
                        value={value}
                        onChange={e => onFieldChange(key, e.target.value)}
                        className={`w-full px-2.5 py-1.5 text-xs rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                          status === 'error' ? 'border-destructive/20 focus:ring-destructive/20' : ''
                        }`}
                        disabled={isRendering}
                      />
                    )}
                    {limits && !SKIP_FIELDS.has(key) && (
                      <div className="flex gap-2 mt-0.5">
                        {limits.max_characters && (
                          <span className={`text-[10px] ${statusColors[status]}`}>
                            {chars}/{limits.max_characters} chars
                          </span>
                        )}
                        <span className={`text-[10px] ${statusColors[status]}`}>
                          {words}/{limits.max_words} words
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Add custom text layer */}
            <div className="pt-1">
              <button
                onClick={onAddCustomText}
                className="w-full px-3 py-1.5 text-xs font-medium text-primary border border-primary/30 hover:bg-primary/5 rounded-md transition-colors flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Text Box
              </button>
            </div>

            {/* AI Image Generation */}
            {slideStructure?.requires_image && (
              <div className="pt-2 border-t">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">
                  Slide Image
                </p>
                <SeedreamImageField
                  currentImageUrl={slide.content?.image_url ?? null}
                  onImageSelect={(url) => onFieldChange('image_url', url)}
                />
              </div>
            )}

            {/* Re-render button */}
            <div className="pt-2 border-t">
              <button
                onClick={handleRenderSlide}
                disabled={isRendering || hasErrors}
                className="w-full px-3 py-2 text-sm font-semibold text-white bg-primary hover:bg-primary/90 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isRendering ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Re-rendering...
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    Re-render Slide
                  </>
                )}
              </button>
              {renderError && (
                <p className="text-xs text-destructive mt-1.5">{renderError}</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
})
