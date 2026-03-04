'use client'

import { useState, useCallback, useRef, useMemo } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { SeedreamImageField } from '@/components/carousel/SeedreamImageField'
import type { CarouselSlideStructure, CarouselSlideCopy } from '@/types/database'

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
  onFieldChange: (key: string, value: string) => void
  onSlideUpdated: (position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => void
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
  error: 'text-red-600',
}

export function PropertiesPanel({
  slide,
  slideStructure,
  templateLimits,
  isEndSlide,
  isRendering: externalIsRendering,
  runId,
  slidePosition,
  onFieldChange,
  onSlideUpdated,
}: PropertiesPanelProps) {
  const [isRendering, setIsRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const textFields = useMemo(() => {
    if (!slide?.content) return []
    return Object.entries(slide.content).filter(
      ([key]) => key !== 'image_url'
    )
  }, [slide?.content])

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
                          status === 'error' ? 'border-red-300 focus:ring-red-200' : ''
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
                          status === 'error' ? 'border-red-300 focus:ring-red-200' : ''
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
                <p className="text-xs text-red-600 mt-1.5">{renderError}</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
