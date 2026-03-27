'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { SlideStrip } from './SlideStrip'
import { EditorCanvas } from './EditorCanvas'
import { PropertiesPanel } from './PropertiesPanel'
import { EditorToolbar } from './EditorToolbar'
import { FigmaSlideDisplay } from '@/components/figma/FigmaSlideDisplay'
import { getTemplateLayers } from '@/lib/carousel/template-layers'
import type { TemplateLayerDef } from '@/lib/carousel/template-layers'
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
  /** Layer definitions for Figma templates (overrides hardcoded TEMPLATE_LAYERS) */
  figmaTemplateLayers?: Record<string, TemplateLayerDef[]>
}

export function CarouselEditor({
  runId,
  contentOutputId,
  carouselStructure,
  carouselCopy: initialCopy,
  generatedImageUrls: initialUrls,
  templateLimits,
  figmaTemplateLayers,
}: CarouselEditorProps) {
  // Resolve template layers: prefer Figma DB layers, fall back to hardcoded
  const resolveTemplateLayers = useCallback((templateId: string) => {
    if (figmaTemplateLayers?.[templateId]) return figmaTemplateLayers[templateId]
    return getTemplateLayers(templateId)
  }, [figmaTemplateLayers])
  const [selectedSlideIndex, setSelectedSlideIndex] = useState(0)
  // Inject default banner_text for breaking_news templates that don't have it
  const [carouselCopy, setCarouselCopy] = useState<CarouselCopy>(() => ({
    ...initialCopy,
    slides: initialCopy.slides.map(slide => {
      if (slide.template_id?.startsWith('breaking_news_') && !slide.content?.banner_text) {
        return { ...slide, content: { ...slide.content, banner_text: 'BREAKING NEWS' } }
      }
      return slide
    }),
  }))
  const [imageUrls, setImageUrls] = useState<string[]>(initialUrls)
  const [modifiedSlides, setModifiedSlides] = useState<Set<number>>(new Set())
  const [selectedLayer, setSelectedLayer] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  // Phase 4: Font preloading
  const [fontsReady, setFontsReady] = useState(false)

  // Live thumbnail overrides: data URLs from Konva stage export
  const [thumbnailOverrides, setThumbnailOverrides] = useState<Record<number, string>>({})

  // Phase 5: Text-free background images (one per slide)
  const [textFreeUrls, setTextFreeUrls] = useState<Record<number, string>>({})
  const textFreeUrlsRef = useRef<Record<number, string>>({}) // ref mirror to avoid stale closures in pre-load queue
  const textFreeFetchingRef = useRef<Set<number>>(new Set())
  const textFreeFailedRef = useRef<Map<number, number>>(new Map()) // slideIndex → failedAt timestamp (retry after 30s)
  const abortControllersRef = useRef<Map<number, AbortController>>(new Map())
  const preloadPriorityRef = useRef<number | null>(null) // signal pre-load queue to yield for this slide
  // Stale text-free BGs: keep showing old BG in live mode while re-fetching new one
  const [staleTextFreeSlides, setStaleTextFreeSlides] = useState<Set<number>>(new Set())
  const baseImageRefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Keep textFreeUrlsRef in sync with state (avoids stale closures in pre-load queue)
  useEffect(() => { textFreeUrlsRef.current = textFreeUrls }, [textFreeUrls])

  // Phase 4: Preload carousel fonts via document.fonts API
  useEffect(() => {
    const loads = CAROUSEL_FONTS.map(f =>
      document.fonts.load(`${f.weight} 48px "${f.family}"`)
    )
    Promise.all(loads)
      .then(() => setFontsReady(true))
      .catch(() => setFontsReady(true)) // proceed even if some fail
  }, [])

  // Detect Figma template mode (VPS doesn't know about Figma UUID templates)
  const isFigmaMode = !!(carouselStructure as any)?.figma_template_mode

  // Phase 5: Fetch text-free background for current slide
  const fetchTextFreeBg = useCallback(async (slideIndex: number) => {
    const slide = carouselCopy.slides[slideIndex]
    if (!slide) return

    // Skip Figma mode — VPS doesn't render Figma templates; composed images are used directly
    if (isFigmaMode) return

    // Skip end slides (not editable)
    const structure = carouselStructure.slides[slideIndex]
    if (structure?.slide_type === 'end_slide') return

    // Already have it, already fetching, or previously failed
    if (textFreeUrlsRef.current[slideIndex]) return
    if (textFreeFetchingRef.current.has(slideIndex)) return
    const failedAt = textFreeFailedRef.current.get(slideIndex)
    if (failedAt !== undefined && Date.now() - failedAt < 30000) {
      console.log('[CarouselEditor] Skipping text-free fetch for slide', slideIndex, '(failed recently — retry after 30s)')
      return
    }

    // Skip if template requires image_url but slide doesn't have one
    // Check both: structure.requires_image from DB AND layer defs with imageSource: 'input'
    // (VPS workflow builder rejects templates with base_image layer when no image_url is provided)
    const needsImage = structure?.requires_image === true
      || structure?.requires_image === 'True' as unknown
      || resolveTemplateLayers(slide.template_id).some(l => l.type === 'image' && l.imageSource === 'input')
    const slideImageUrl = slide.image_url || slide.content?.image_url
    if (!slideImageUrl && needsImage) {
      console.log('[CarouselEditor] Skipping text-free fetch for slide', slideIndex, '— no image_url (generate one first)')
      textFreeFailedRef.current.set(slideIndex, Date.now())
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
          layer_overrides: slide.layer_overrides ?? undefined,
          omit_text: true,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        console.error('[CarouselEditor] Text-free BG fetch failed:', res.status, errData.error || '')
        textFreeFailedRef.current.set(slideIndex, Date.now())
        return
      }

      const data = await res.json()
      if (data.image_url) {
        console.log('[CarouselEditor] Text-free BG ready for slide', slideIndex)
        setTextFreeUrls(prev => ({ ...prev, [slideIndex]: data.image_url }))
        // Clear stale flag — fresh text-free BG has arrived
        setStaleTextFreeSlides(prev => {
          if (!prev.has(slideIndex)) return prev
          const updated = new Set(prev)
          updated.delete(slideIndex)
          return updated
        })
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') return
      console.error('[CarouselEditor] Text-free BG fetch error:', err)
      textFreeFailedRef.current.set(slideIndex, Date.now())
    } finally {
      textFreeFetchingRef.current.delete(slideIndex)
      abortControllersRef.current.delete(slideIndex)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carouselCopy.slides, carouselStructure.slides, runId, isFigmaMode])

  // Trigger text-free BG fetch when selecting a slide
  useEffect(() => {
    fetchTextFreeBg(selectedSlideIndex)
  }, [selectedSlideIndex, fetchTextFreeBg])

  // Pre-load queue: fetch text-free BGs for all slides sequentially after fonts are ready
  const fetchTextFreeBgRef = useRef(fetchTextFreeBg)
  useEffect(() => { fetchTextFreeBgRef.current = fetchTextFreeBg }, [fetchTextFreeBg])

  useEffect(() => {
    if (!fontsReady) return

    let cancelled = false
    const slides = carouselCopy.slides

    async function preloadAll() {
      // 1. Fetch current slide first (highest priority)
      if (cancelled) return
      await fetchTextFreeBgRef.current(selectedSlideIndex)

      // 2. Fetch remaining slides sequentially
      for (let i = 0; i < slides.length; i++) {
        if (cancelled) return
        if (i === selectedSlideIndex) continue // already done

        // Check for priority interruption — user selected a different slide
        const priority = preloadPriorityRef.current
        if (priority !== null && priority !== i) {
          // Yield: fetch the priority slide first, then resume
          preloadPriorityRef.current = null
          await fetchTextFreeBgRef.current(priority)
          if (cancelled) return
        }

        // Skip end slides
        const structure = carouselStructure.slides[i]
        if (structure?.slide_type === 'end_slide') continue

        // Skip slides with no text layers
        const templateId = slides[i]?.template_id
        if (templateId && resolveTemplateLayers(templateId).filter(l => l.type === 'text').length === 0) continue

        await fetchTextFreeBgRef.current(i)
      }
    }

    preloadAll()

    return () => { cancelled = true }
  // Only run once when fonts become ready — refs handle the rest
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fontsReady])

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

  // Loading state: fonts ready but text-free BG not yet available, OR stale (re-fetching after image change)
  const hasTextLayers = currentSlide?.template_id
    ? resolveTemplateLayers(currentSlide.template_id).some(l => l.type === 'text')
    : false
  const isCurrentSlideStale = staleTextFreeSlides.has(selectedSlideIndex)
  const isLoadingTextFree = fontsReady && (!currentTextFreeUrl || isCurrentSlideStale) && !isEndSlide && hasTextLayers

  const handleSlideSelect = useCallback((index: number) => {
    setSelectedSlideIndex(index)
    setSelectedLayer(null) // deselect layer when switching slides
    // Signal pre-load queue to prioritize this slide if not cached
    if (!textFreeUrlsRef.current[index]) {
      preloadPriorityRef.current = index
    }
  }, [])

  const handleFieldChange = useCallback((key: string, value: string) => {
    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => {
        if (i !== selectedSlideIndex) return slide
        const updated = { ...slide, content: { ...slide.content, [key]: value } }
        // When image_url changes, also clear base_image crop overrides (new image needs default crop)
        if (key === 'image_url' && slide.layer_overrides?.base_image) {
          const { base_image: _, ...restOverrides } = slide.layer_overrides
          updated.layer_overrides = Object.keys(restOverrides).length > 0 ? restOverrides : undefined
        }
        return updated
      }),
    }))
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))

    // When image_url is set, mark text-free BG stale and re-fetch
    if (key === 'image_url') {
      textFreeFailedRef.current.delete(selectedSlideIndex)
      textFreeFetchingRef.current.delete(selectedSlideIndex)
      setStaleTextFreeSlides(prev => new Set(prev).add(selectedSlideIndex))
      delete textFreeUrlsRef.current[selectedSlideIndex]
      queueMicrotask(() => fetchTextFreeBgRef.current(selectedSlideIndex))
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

    // When base_image position changes, debounce re-fetch the text-free BG
    // so the VPS-rendered preview reflects the new layout.
    // Note: banner_frame/logo drags do NOT trigger re-fetch (instant on canvas,
    // final position applied on "Re-render Slide" click)
    if (layerName === 'base_image') {
      if (baseImageRefetchTimerRef.current) clearTimeout(baseImageRefetchTimerRef.current)
      baseImageRefetchTimerRef.current = setTimeout(() => {
        baseImageRefetchTimerRef.current = null
        // Mark stale (keeps old BG visible), clear guards, and re-fetch
        setStaleTextFreeSlides(prev => new Set(prev).add(selectedSlideIndex))
        textFreeFailedRef.current.delete(selectedSlideIndex)
        textFreeFetchingRef.current.delete(selectedSlideIndex)
        delete textFreeUrlsRef.current[selectedSlideIndex]
        queueMicrotask(() => fetchTextFreeBgRef.current(selectedSlideIndex))
      }, 800)
    }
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
    // Invalidate text-free BG cache — slide was re-rendered with new content
    setTextFreeUrls(prev => {
      const updated = { ...prev }
      delete updated[position]
      return updated
    })
    textFreeFailedRef.current.delete(position)
    // Clear stale flag and live thumbnail — slide has a fresh baked render
    setStaleTextFreeSlides(prev => {
      if (!prev.has(position)) return prev
      const updated = new Set(prev)
      updated.delete(position)
      return updated
    })
    setThumbnailOverrides(prev => {
      const updated = { ...prev }
      delete updated[position]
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
    // Clear live thumbnail — slide was reset to original
    setThumbnailOverrides(prev => {
      const updated = { ...prev }
      delete updated[selectedSlideIndex]
      return updated
    })
  }, [selectedSlideIndex, initialCopy])

  const handleAddCustomText = useCallback(() => {
    // Generate unique layer name based on existing custom layers
    const currentSlide = carouselCopy.slides[selectedSlideIndex]
    const existingOverrides = currentSlide?.layer_overrides ?? {}
    const customCount = Object.values(existingOverrides).filter(o => o.isCustom).length
    const layerName = `custom_text_${customCount + 1}`
    const contentKey = layerName

    // Copy style from the template's headline layer (first text layer)
    const templateId = currentSlide?.template_id
    const templateTextLayer = templateId
      ? resolveTemplateLayers(templateId).find(l => l.type === 'text' && l.contentKey === 'headline')
      : null

    setCarouselCopy(prev => ({
      ...prev,
      slides: prev.slides.map((slide, i) => {
        if (i !== selectedSlideIndex) return slide
        return {
          ...slide,
          content: {
            ...slide.content,
            [contentKey]: 'New Text',
          },
          layer_overrides: {
            ...slide.layer_overrides,
            [layerName]: {
              isCustom: true,
              contentKey,
              x: 60,
              y: 600,
              width: 400,
              height: 100,
              fontSize: 48,
              fontFamily: templateTextLayer?.defaultFontFamily ?? 'Saira SemiCondensed',
              fontWeight: templateTextLayer?.defaultFontWeight ?? '700',
              color: templateTextLayer?.defaultColor ?? '#FFFFFF',
              textAlign: 'left',
              lineHeight: 1.2,
            },
          },
        }
      }),
    }))
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
    setSelectedLayer(layerName)
  }, [selectedSlideIndex, carouselCopy.slides])

  const handleThumbnailUpdate = useCallback((dataUrl: string) => {
    setThumbnailOverrides(prev => ({ ...prev, [selectedSlideIndex]: dataUrl }))
  }, [selectedSlideIndex])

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
          thumbnailOverrides={thumbnailOverrides}
        />

        {/* Center: Canvas */}
        <div className="flex-1 flex flex-col min-w-0">
          {isFigmaMode && currentSlide ? (
            <div className="relative flex-1 flex items-center justify-center bg-muted/20 p-4 min-h-0 overflow-hidden">
              <FigmaSlideDisplay
                templateId={currentSlide.template_id}
                slideContent={currentSlide.content || {}}
                sourceImageUrl={currentSlide.content?.image_url}
                containerWidth={500}
              />
            </div>
          ) : (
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
              isLoadingTextFree={isLoadingTextFree}
              onThumbnailUpdate={handleThumbnailUpdate}
              figmaTemplateLayers={currentSlide?.template_id ? figmaTemplateLayers?.[currentSlide.template_id] : undefined}
            />
          )}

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
          selectedLayer={selectedLayer}
          layerOverrides={currentSlide?.layer_overrides}
          onFieldChange={handleFieldChange}
          onSlideUpdated={handleSlideUpdated}
          onLayerChange={handleLayerChange}
          onAddCustomText={handleAddCustomText}
        />
      </div>
    </div>
  )
}
