'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { SlideStrip } from './SlideStrip'
import { EditorCanvas } from './EditorCanvas'
import { PropertiesPanel } from './PropertiesPanel'
import { EditorToolbar } from './EditorToolbar'
import type { CarouselStructure, CarouselCopy, CarouselSlideCopy, SlideLayerOverride } from '@/types/database'

/** Fonts used by carousel templates — self-hosted from VPS to match ComfyUI exactly.
 *  @font-face declarations are in globals.css with family names suffixed " Carousel". */
const CAROUSEL_FONTS = [
  { family: 'Saira SemiCondensed Carousel', weight: '500' },
  { family: 'Saira SemiCondensed Carousel', weight: '600' },
  { family: 'Saira SemiCondensed Carousel', weight: '700' },
  { family: 'Saira SemiCondensed Carousel', weight: '800' },
  { family: 'Montserrat Carousel', weight: '500' },
  { family: 'Montserrat Carousel', weight: '600' },
  { family: 'Montserrat Carousel', weight: '700' },
]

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

  // Phase 4: Font preloading
  const [fontsReady, setFontsReady] = useState(false)

  // Phase 5: Text-free background images (one per slide)
  const [textFreeUrls, setTextFreeUrls] = useState<Record<number, string>>({})
  const textFreeFetchingRef = useRef<Set<number>>(new Set())
  const textFreeFailedRef = useRef<Set<number>>(new Set())
  const abortControllersRef = useRef<Map<number, AbortController>>(new Map())

  // Phase 4: Preload carousel fonts via document.fonts API
  useEffect(() => {
    const loads = CAROUSEL_FONTS.map(f =>
      document.fonts.load(`${f.weight} 48px "${f.family}"`)
    )
    Promise.all(loads)
      .then(() => setFontsReady(true))
      .catch(() => setFontsReady(true)) // proceed even if some fail
  }, [])

  // Phase 5: Fetch text-free background for current slide
  const fetchTextFreeBg = useCallback(async (slideIndex: number) => {
    const slide = carouselCopy.slides[slideIndex]
    if (!slide) return

    // Skip end slides (not editable)
    const structure = carouselStructure.slides[slideIndex]
    if (structure?.slide_type === 'end_slide') return

    // Already have it, already fetching, or previously failed
    if (textFreeUrls[slideIndex]) return
    if (textFreeFetchingRef.current.has(slideIndex)) return
    if (textFreeFailedRef.current.has(slideIndex)) {
      console.log('[CarouselEditor] Skipping text-free fetch for slide', slideIndex, '(previously failed — set image_url to retry)')
      return
    }

    // Skip if template requires image_url but slide doesn't have one
    // requires_image can be boolean true or string "True" from DB
    // image_url can be at slide level (from SlideEditModal) or in content (from content route injection)
    const needsImage = structure?.requires_image === true || structure?.requires_image === 'True' as unknown
    const slideImageUrl = slide.image_url || slide.content?.image_url
    if (!slideImageUrl && needsImage) {
      console.log('[CarouselEditor] Skipping text-free fetch for slide', slideIndex, '— no image_url (generate one first)')
      textFreeFailedRef.current.add(slideIndex)
      return
    }

    // Abort any previous fetch for this slide
    abortControllersRef.current.get(slideIndex)?.abort()
    const controller = new AbortController()
    abortControllersRef.current.set(slideIndex, controller)
    textFreeFetchingRef.current.add(slideIndex)

    try {
      // Resolve image_url from slide-level or content-level
      const resolvedImageUrl = slide.image_url || slide.content?.image_url
      console.log('[CarouselEditor] Fetching text-free BG for slide', slideIndex, 'template:', slide.template_id, 'has image_url:', !!resolvedImageUrl)

      // Merge image_url into inputs so the VPS render gets it
      const inputs = { ...slide.content }
      if (resolvedImageUrl && !inputs.image_url) {
        inputs.image_url = resolvedImageUrl
      }

      const res = await fetch(`/api/carousel/${runId}/render-slide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slidePosition: slideIndex,
          templateId: slide.template_id,
          inputs,
          omit_text: true,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        console.error('[CarouselEditor] Text-free BG fetch failed:', res.status, errData.error || '')
        textFreeFailedRef.current.add(slideIndex)
        return
      }

      const data = await res.json()
      if (data.image_url) {
        console.log('[CarouselEditor] Text-free BG ready for slide', slideIndex)
        setTextFreeUrls(prev => ({ ...prev, [slideIndex]: data.image_url }))
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.error('[CarouselEditor] Text-free BG fetch error:', err)
      textFreeFailedRef.current.add(slideIndex)
    } finally {
      textFreeFetchingRef.current.delete(slideIndex)
      abortControllersRef.current.delete(slideIndex)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carouselCopy.slides, carouselStructure.slides, runId, textFreeUrls])

  // Trigger text-free BG fetch when selecting a slide
  useEffect(() => {
    fetchTextFreeBg(selectedSlideIndex)
  }, [selectedSlideIndex, fetchTextFreeBg])

  // Cleanup abort controllers on unmount
  useEffect(() => {
    const controllers = abortControllersRef.current
    return () => {
      controllers.forEach(c => c.abort())
      controllers.clear()
    }
  }, [])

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

  // Live text mode: show Konva-rendered text when we have a text-free BG and fonts are ready
  const currentTextFreeUrl = textFreeUrls[selectedSlideIndex]
  const isLiveTextMode = fontsReady && !!currentTextFreeUrl && !isEndSlide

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

    // When image_url is set, clear failed cache so text-free BG fetch retries
    if (key === 'image_url') {
      textFreeFailedRef.current.delete(selectedSlideIndex)
      // Also clear cached text-free URL since the image changed
      setTextFreeUrls(prev => {
        const updated = { ...prev }
        delete updated[selectedSlideIndex]
        return updated
      })
    }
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
            imageUrl={isLiveTextMode ? currentTextFreeUrl! : imageUrls[selectedSlideIndex]}
            slideIndex={selectedSlideIndex}
            templateId={currentSlide?.template_id ?? ''}
            slideContent={currentSlide?.content ?? {}}
            layerOverrides={currentSlide?.layer_overrides}
            selectedLayer={selectedLayer}
            onLayerChange={handleLayerChange}
            onLayerSelect={setSelectedLayer}
            isLiveTextMode={isLiveTextMode}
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
