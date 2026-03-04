'use client'

import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { SlideStrip } from './SlideStrip'
import { EditorCanvas } from './EditorCanvas'
import { PropertiesPanel } from './PropertiesPanel'
import { EditorToolbar } from './EditorToolbar'
import type { CarouselStructure, CarouselCopy, CarouselSlideCopy, SlideLayerOverride } from '@/types/database'

interface FieldLimits {
  min_words: number
  max_words: number
  max_characters?: number
}

interface CarouselEditorProps {
  runId: string
  contentOutputId: string
  carouselStructure: CarouselStructure
  carouselCopy: CarouselCopy
  generatedImageUrls: string[]
  templateLimits: Record<string, Record<string, FieldLimits>>
}

export function CarouselEditor({
  runId,
  contentOutputId,
  carouselStructure,
  carouselCopy: initialCopy,
  generatedImageUrls: initialUrls,
  templateLimits,
}: CarouselEditorProps) {
  const [selectedSlideIndex, setSelectedSlideIndex] = useState(0)
  const [carouselCopy, setCarouselCopy] = useState<CarouselCopy>(initialCopy)
  const [imageUrls, setImageUrls] = useState<string[]>(initialUrls)
  const [modifiedSlides, setModifiedSlides] = useState<Set<number>>(new Set())
  const [selectedLayer, setSelectedLayer] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  // Navigation guard: warn about unsaved changes
  useEffect(() => {
    if (modifiedSlides.size === 0) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [modifiedSlides.size])

  const currentSlide = carouselCopy.slides[selectedSlideIndex]
  const currentStructure = carouselStructure.slides[selectedSlideIndex]
  const isEndSlide = currentStructure?.slide_type === 'end_slide'

  const handleSlideSelect = useCallback((index: number) => {
    setSelectedSlideIndex(index)
    setSelectedLayer(null) // deselect layer when switching slides
  }, [])

  const handleFieldChange = useCallback((key: string, value: string) => {
    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => {
        if (i !== selectedSlideIndex) return slide
        return {
          ...slide,
          content: { ...slide.content, [key]: value },
        }
      }),
    }))
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
  }, [selectedSlideIndex])

  const handleLayerChange = useCallback((layerName: string, override: SlideLayerOverride) => {
    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => {
        if (i !== selectedSlideIndex) return slide
        return {
          ...slide,
          layer_overrides: {
            ...slide.layer_overrides,
            [layerName]: {
              ...slide.layer_overrides?.[layerName],
              ...override,
            },
          },
        }
      }),
    }))
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
  }, [selectedSlideIndex])

  const handleSlideUpdated = useCallback((position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => {
    setImageUrls(prev => {
      const updated = [...prev]
      updated[position] = newImageUrl
      return updated
    })
    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => i === position ? newCopy : slide),
    }))
    setModifiedSlides(prev => {
      const updated = new Set(prev)
      updated.delete(position)
      return updated
    })
  }, [])

  const handleResetSlide = useCallback(() => {
    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => {
        if (i !== selectedSlideIndex) return slide
        return {
          ...initialCopy.slides[i],
        }
      }),
    }))
    setModifiedSlides(prev => {
      const updated = new Set(prev)
      updated.delete(selectedSlideIndex)
      return updated
    })
    setSelectedLayer(null)
  }, [selectedSlideIndex, initialCopy])

  const handleSave = useCallback(async () => {
    setIsSaving(true)
    try {
      const res = await fetch(`/api/carousel/${runId}/save-overrides`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slides: carouselCopy.slides }),
      })
      if (res.ok) {
        setModifiedSlides(new Set())
      } else {
        const data = await res.json().catch(() => ({}))
        alert(data.error || 'Failed to save changes')
      }
    } catch {
      alert('Network error. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }, [runId, carouselCopy.slides])

  return (
    <div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8">
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-3 border-b bg-white/80 backdrop-blur-sm flex-shrink-0">
        <Link
          href={`/dashboard/history/${runId}`}
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Carousel
        </Link>
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">
            Slide {selectedSlideIndex + 1} of {carouselCopy.slides.length}
          </span>
        </div>
      </div>

      {/* Main editor area */}
      <div className="flex flex-1 min-h-0">
        {/* Left: Slide Strip */}
        <SlideStrip
          imageUrls={imageUrls}
          slides={carouselStructure.slides}
          selectedIndex={selectedSlideIndex}
          modifiedSlides={modifiedSlides}
          onSlideSelect={handleSlideSelect}
        />

        {/* Center: Canvas */}
        <div className="flex-1 flex flex-col min-w-0">
          <EditorCanvas
            imageUrl={imageUrls[selectedSlideIndex]}
            slideIndex={selectedSlideIndex}
            templateId={currentSlide?.template_id ?? ''}
            slideContent={currentSlide?.content ?? {}}
            layerOverrides={currentSlide?.layer_overrides}
            selectedLayer={selectedLayer}
            onLayerChange={handleLayerChange}
            onLayerSelect={setSelectedLayer}
          />

          {/* Bottom toolbar */}
          <EditorToolbar
            onReset={handleResetSlide}
            onSave={handleSave}
            isModified={modifiedSlides.has(selectedSlideIndex)}
            isEndSlide={isEndSlide}
            hasAnyModifications={modifiedSlides.size > 0}
            isSaving={isSaving}
          />
        </div>

        {/* Right: Properties Panel */}
        <PropertiesPanel
          slide={currentSlide}
          slideStructure={currentStructure}
          templateLimits={templateLimits[currentSlide?.template_id] ?? null}
          isEndSlide={isEndSlide}
          isRendering={false}
          runId={runId}
          slidePosition={selectedSlideIndex}
          onFieldChange={handleFieldChange}
          onSlideUpdated={handleSlideUpdated}
        />
      </div>
    </div>
  )
}
