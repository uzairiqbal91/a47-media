'use client'

import { useState, useRef, useCallback, useMemo } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog'
import { Loader2, Pencil } from 'lucide-react'
import { SeedreamImageField } from './SeedreamImageField'
import type { CarouselSlideStructure, CarouselSlideCopy } from '@/types/database'

interface FieldLimits {
  min_words: number
  max_words: number
  max_characters?: number
}

interface SlideEditModalProps {
  isOpen: boolean
  onClose: () => void
  slidePosition: number
  slideStructure: CarouselSlideStructure
  slideCopy: CarouselSlideCopy
  currentImageUrl: string
  templateLimits: Record<string, FieldLimits> | null
  runId: string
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
  error: 'text-destructive',
}

export function SlideEditModal({
  isOpen,
  onClose,
  slidePosition,
  slideStructure,
  slideCopy,
  currentImageUrl,
  templateLimits,
  runId,
  onSlideUpdated,
}: SlideEditModalProps) {
  // Local editable state — initialized from slideCopy.content
  const [editedFields, setEditedFields] = useState<Record<string, string>>(() => ({
    ...slideCopy.content,
  }))
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null)
  const [isRendering, setIsRendering] = useState(false)
  const [renderError, setRenderError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  // Track dirty state for confirmation dialog
  const isDirty = useMemo(() => {
    const fieldsChanged = Object.keys(editedFields).some(
      key => editedFields[key] !== slideCopy.content[key]
    )
    return fieldsChanged || generatedImageUrl !== null
  }, [editedFields, slideCopy.content, generatedImageUrl])

  // Check if any field exceeds limits
  const hasErrors = useMemo(() => {
    if (!templateLimits) return false
    return Object.entries(editedFields).some(([key, value]) => {
      if (SKIP_FIELDS.has(key)) return false
      return getFieldStatus(value, templateLimits[key]) === 'error'
    })
  }, [editedFields, templateLimits])

  // Editable text fields (exclude image_url and non-string fields)
  const textFields = useMemo(() => {
    return Object.entries(editedFields).filter(
      ([key]) => key !== 'image_url'
    )
  }, [editedFields])

  const handleFieldChange = useCallback((key: string, value: string) => {
    setEditedFields(prev => ({ ...prev, [key]: value }))
  }, [])

  const handleImageSelect = useCallback((url: string) => {
    setGeneratedImageUrl(url)
  }, [])

  const handleRenderSlide = useCallback(async () => {
    setIsRendering(true)
    setRenderError(null)

    const controller = new AbortController()
    abortRef.current = controller

    try {
      // Build inputs for VPS render
      const inputs: Record<string, string> = { ...editedFields }
      if (generatedImageUrl) {
        inputs.image_url = generatedImageUrl
      }

      const res = await fetch(`/api/carousel/${runId}/render-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slidePosition,
          templateId: slideCopy.template_id,
          inputs,
        }),
        signal: controller.signal,
      })

      const data = await res.json()

      if (!res.ok) {
        setRenderError(data.error || 'Re-render failed')
        return
      }

      // Build updated slide copy
      const updatedCopy: CarouselSlideCopy = {
        ...slideCopy,
        content: { ...editedFields },
        word_counts: Object.fromEntries(
          Object.entries(editedFields).map(([k, v]) => [k, countWords(v)])
        ),
      }
      if (generatedImageUrl) {
        updatedCopy.image_url = generatedImageUrl
      }

      onSlideUpdated(slidePosition, data.image_url, updatedCopy)
      onClose()
    } catch (err: any) {
      if (err?.name === 'AbortError') return
      setRenderError('Network error. Please try again.')
    } finally {
      setIsRendering(false)
      abortRef.current = null
    }
  }, [editedFields, generatedImageUrl, runId, slidePosition, slideCopy, onSlideUpdated, onClose])

  const handleClose = useCallback(() => {
    if (isRendering) {
      abortRef.current?.abort()
    }
    if (isDirty && !isRendering) {
      if (!confirm('You have unsaved changes. Discard them?')) return
    }
    onClose()
  }, [isDirty, isRendering, onClose])

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) handleClose() }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil className="w-4 h-4" />
            Edit Slide {slidePosition + 1}
            <span className="text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full font-medium">
              {slideStructure.slide_type}
            </span>
          </DialogTitle>
          <DialogDescription>
            Edit text fields and image, then re-render to update this slide.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-4">
          {/* Left: Current rendered preview + image generation */}
          <div className="space-y-4">
            <div>
              <p className="text-sm font-medium text-muted-foreground mb-2">Current Rendered Slide</p>
              <div className="rounded-lg overflow-hidden border bg-muted">
                <img
                  src={currentImageUrl}
                  alt={`Slide ${slidePosition + 1}`}
                  className="w-full h-auto"
                />
              </div>
            </div>

            {/* Image generation for slides that require images */}
            {slideStructure.requires_image && (
              <SeedreamImageField
                currentImageUrl={slideCopy.image_url || slideCopy.content.image_url || null}
                onImageSelect={handleImageSelect}
              />
            )}
          </div>

          {/* Right: Text fields */}
          <div className="space-y-4">
            <p className="text-sm font-medium text-muted-foreground">Text Fields</p>
            {textFields.map(([key, value]) => {
              const limits = templateLimits?.[key]
              const status = SKIP_FIELDS.has(key) ? 'ok' : getFieldStatus(value, limits)
              const words = countWords(value)
              const chars = value.length

              return (
                <div key={key}>
                  <label className="text-sm font-medium text-foreground capitalize">
                    {key.replace(/_/g, ' ')}
                  </label>
                  {value.length > 60 || key === 'body' ? (
                    <textarea
                      value={value}
                      onChange={e => handleFieldChange(key, e.target.value)}
                      className={`w-full mt-1 px-3 py-2 text-sm rounded-lg border bg-background resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                        status === 'error' ? 'border-destructive/20 focus:ring-ring' : ''
                      }`}
                      rows={3}
                      disabled={isRendering}
                    />
                  ) : (
                    <input
                      type="text"
                      value={value}
                      onChange={e => handleFieldChange(key, e.target.value)}
                      className={`w-full mt-1 px-3 py-2 text-sm rounded-lg border bg-background focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                        status === 'error' ? 'border-destructive/20 focus:ring-ring' : ''
                      }`}
                      disabled={isRendering}
                    />
                  )}
                  {/* Counters */}
                  {limits && !SKIP_FIELDS.has(key) && (
                    <div className="flex gap-3 mt-1">
                      {limits.max_characters && (
                        <span className={`text-xs ${statusColors[status]}`}>
                          {chars}/{limits.max_characters} chars
                        </span>
                      )}
                      <span className={`text-xs ${statusColors[status]}`}>
                        {words}/{limits.max_words} words
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {/* Error message */}
        {renderError && (
          <div className="rounded-lg bg-destructive/5 border border-destructive/20 px-3 py-2">
            <p className="text-sm text-destructive">{renderError}</p>
          </div>
        )}

        <DialogFooter>
          <button
            onClick={handleClose}
            disabled={isRendering}
            className="px-4 py-2 text-sm font-medium text-foreground bg-muted hover:bg-muted/80 rounded-lg transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            onClick={handleRenderSlide}
            disabled={isRendering || hasErrors}
            className="px-4 py-2 text-sm font-semibold text-white bg-primary hover:bg-primary/90 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isRendering ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Re-rendering...
              </>
            ) : (
              'Re-render Slide'
            )}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
