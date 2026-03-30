'use client'

import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import dynamic from 'next/dynamic'
import { SlideStrip } from './SlideStrip'
import { TemplatePicker } from './TemplatePicker'
import { CarouselEditorToolbar } from './CarouselEditorToolbar'
import { LayerList } from '@/components/figma/LayerList'
import { LayerProperties } from '@/components/figma/LayerProperties'
import type { KonvaTemplateRendererHandle } from '@/components/figma/KonvaTemplateRenderer'
import { carouselSlideToLayers, layersToCarouselSlide } from '@/lib/carousel/carousel-layer-bridge'
import { getTemplate } from '@/lib/figma/api'
import { getFormatPresets } from '@/lib/figma/format-presets'
import type { FormatPreset } from '@/lib/figma/format-presets'
import type { Layer } from '@/lib/figma/types'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'
import type { CarouselStructure, CarouselCopy } from '@/types/database'

// Dynamic import prevents react-konva/konva from loading during SSR (they access window/document)
const KonvaTemplateRenderer = dynamic(
  () => import('@/components/figma/KonvaTemplateRenderer').then(mod => ({
    default: mod.KonvaTemplateRenderer,
  })),
  { ssr: false },
)

interface CarouselEditorProps {
  runId: string
  contentOutputId: string
  carouselStructure: CarouselStructure
  carouselCopy: CarouselCopy
  generatedImageUrls: string[]
  /** Map from template_id (slug or UUID) → FigmaCanvasTemplate */
  templates: Record<string, FigmaCanvasTemplate>
}

export function CarouselEditor({
  runId,
  contentOutputId,
  carouselStructure,
  carouselCopy: initialCopy,
  generatedImageUrls: initialUrls,
  templates,
}: CarouselEditorProps) {
  // --- State ---
  const [templatesMap, setTemplatesMap] = useState<Record<string, FigmaCanvasTemplate>>(templates)
  const [selectedSlideIndex, setSelectedSlideIndex] = useState(0)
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
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isDownloading, setIsDownloading] = useState(false)
  const [showLayers, setShowLayers] = useState(true)
  const [showProperties, setShowProperties] = useState(true)
  const [selectedFormatId, setSelectedFormatId] = useState('original')
  const [thumbnailOverrides, setThumbnailOverrides] = useState<Record<number, string>>({})

  // Undo/redo per slide: layers state per slide index
  const [slideLayers, setSlideLayers] = useState<Record<number, Layer[]>>({})
  const [undoStacks, setUndoStacks] = useState<Record<number, Layer[][]>>({})
  const [redoStacks, setRedoStacks] = useState<Record<number, Layer[][]>>({})

  // Refs keep the latest values available synchronously for undo/redo
  // and updateLayer without stale closures or nested setState.
  const slideLayersRef = useRef(slideLayers)
  slideLayersRef.current = slideLayers
  const undoStacksRef = useRef(undoStacks)
  undoStacksRef.current = undoStacks
  const redoStacksRef = useRef(redoStacks)
  redoStacksRef.current = redoStacks

  // Dynamic import loses forwardRef typing — use a callback ref to capture the handle
  const rendererRef = useRef<KonvaTemplateRendererHandle | null>(null)
  const rendererCallbackRef = useCallback((node: any) => {
    rendererRef.current = node
  }, [])
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 })
  const thumbnailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // --- Derived ---
  const currentSlide = carouselCopy.slides[selectedSlideIndex]
  const currentTemplate = currentSlide ? templatesMap[currentSlide.template_id] : null
  const currentLayers = slideLayers[selectedSlideIndex] ?? []
  const selectedLayer = currentLayers.find(l => l.id === selectedLayerId) ?? null
  const hasLayers = (currentTemplate?.layers?.length ?? 0) > 0
  // Figma-mode carousels have raw per-slide Seedream images stored in content.
  // Non-Figma (old) carousels only have composed images (text baked in) in
  // generated_image_urls — rendering layers on top would duplicate text.
  const isFigmaMode = !!(initialCopy as any).figma_template_mode
  // Only render editable layers when we have raw source images (Figma mode)
  const canRenderLayers = hasLayers && isFigmaMode

  const formats = useMemo(
    () => currentTemplate ? getFormatPresets(currentTemplate.width, currentTemplate.height) : getFormatPresets(1080, 1350),
    [currentTemplate],
  )
  const selectedFormat = formats.find(f => f.id === selectedFormatId) ?? formats[0]
  const canvasWidth = selectedFormat?.width ?? 1080
  const canvasHeight = selectedFormat?.height ?? 1350

  // --- Initialize layers from carousel copy + template ---
  useEffect(() => {
    if (!currentSlide || !currentTemplate) return
    // Use ref to avoid slideLayers in deps (writing to it would cause infinite loop)
    const existing = slideLayersRef.current[selectedSlideIndex]
    if (existing && existing.length > 0) return // already initialized

    const layers = carouselSlideToLayers(currentSlide, currentTemplate)
    setSlideLayers(prev => ({ ...prev, [selectedSlideIndex]: layers }))
  }, [selectedSlideIndex, currentSlide, currentTemplate])

  // --- Container resize observer ---
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setContainerSize({ w: rect.width, h: rect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // --- Update layer (with undo support) ---
  const updateLayer = useCallback((layerId: string, updates: Partial<Layer>) => {
    const old = slideLayersRef.current[selectedSlideIndex] ?? []
    const newLayers = old.map(l => l.id === layerId ? { ...l, ...updates } : l)

    // Push old state to undo, clear redo (eagerly update refs)
    const newUndoStack = [...(undoStacksRef.current[selectedSlideIndex] ?? []).slice(-49), old]
    undoStacksRef.current = { ...undoStacksRef.current, [selectedSlideIndex]: newUndoStack }
    setUndoStacks(us => ({ ...us, [selectedSlideIndex]: newUndoStack }))
    redoStacksRef.current = { ...redoStacksRef.current, [selectedSlideIndex]: [] }
    setRedoStacks(rs => ({ ...rs, [selectedSlideIndex]: [] }))

    // Update layers (eagerly update ref for rapid sequential calls)
    slideLayersRef.current = { ...slideLayersRef.current, [selectedSlideIndex]: newLayers }
    setSlideLayers(prev => ({ ...prev, [selectedSlideIndex]: newLayers }))

    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))

    // Sync back to carousel copy
    if (currentSlide && currentTemplate) {
      const updatedSlide = layersToCarouselSlide(newLayers, currentSlide, currentTemplate)
      setCarouselCopy(cc => ({
        ...cc,
        slides: cc.slides.map((s, i) => i === selectedSlideIndex ? updatedSlide : s),
      }))
    }
  }, [selectedSlideIndex, currentSlide, currentTemplate])

  // --- Reorder layers ---
  const reorderLayers = useCallback((newLayers: Layer[]) => {
    const old = slideLayersRef.current[selectedSlideIndex] ?? []

    // Push old state to undo, clear redo (eagerly update refs)
    const newUndoStack = [...(undoStacksRef.current[selectedSlideIndex] ?? []).slice(-49), old]
    undoStacksRef.current = { ...undoStacksRef.current, [selectedSlideIndex]: newUndoStack }
    setUndoStacks(us => ({ ...us, [selectedSlideIndex]: newUndoStack }))
    redoStacksRef.current = { ...redoStacksRef.current, [selectedSlideIndex]: [] }
    setRedoStacks(rs => ({ ...rs, [selectedSlideIndex]: [] }))

    slideLayersRef.current = { ...slideLayersRef.current, [selectedSlideIndex]: newLayers }
    setSlideLayers(prev => ({ ...prev, [selectedSlideIndex]: newLayers }))
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
  }, [selectedSlideIndex])

  // --- Undo / Redo ---
  const canUndo = (undoStacks[selectedSlideIndex]?.length ?? 0) > 0
  const canRedo = (redoStacks[selectedSlideIndex]?.length ?? 0) > 0

  const undo = useCallback(() => {
    const stack = undoStacksRef.current[selectedSlideIndex] ?? []
    if (stack.length === 0) return

    const previous = stack[stack.length - 1]
    const current = slideLayersRef.current[selectedSlideIndex] ?? []

    // Pop from undo (eagerly update ref)
    const newUndoStack = stack.slice(0, -1)
    undoStacksRef.current = { ...undoStacksRef.current, [selectedSlideIndex]: newUndoStack }
    setUndoStacks(us => ({ ...us, [selectedSlideIndex]: newUndoStack }))

    // Push current to redo (eagerly update ref)
    const newRedoStack = [current, ...(redoStacksRef.current[selectedSlideIndex] ?? [])]
    redoStacksRef.current = { ...redoStacksRef.current, [selectedSlideIndex]: newRedoStack }
    setRedoStacks(rs => ({ ...rs, [selectedSlideIndex]: newRedoStack }))

    // Restore previous layers
    slideLayersRef.current = { ...slideLayersRef.current, [selectedSlideIndex]: previous }
    setSlideLayers(prev => ({ ...prev, [selectedSlideIndex]: previous }))
  }, [selectedSlideIndex])

  const redo = useCallback(() => {
    const stack = redoStacksRef.current[selectedSlideIndex] ?? []
    if (stack.length === 0) return

    const next = stack[0]
    const current = slideLayersRef.current[selectedSlideIndex] ?? []

    // Pop from redo (eagerly update ref)
    const newRedoStack = stack.slice(1)
    redoStacksRef.current = { ...redoStacksRef.current, [selectedSlideIndex]: newRedoStack }
    setRedoStacks(rs => ({ ...rs, [selectedSlideIndex]: newRedoStack }))

    // Push current to undo (eagerly update ref)
    const newUndoStack = [...(undoStacksRef.current[selectedSlideIndex] ?? []), current]
    undoStacksRef.current = { ...undoStacksRef.current, [selectedSlideIndex]: newUndoStack }
    setUndoStacks(us => ({ ...us, [selectedSlideIndex]: newUndoStack }))

    // Restore next layers
    slideLayersRef.current = { ...slideLayersRef.current, [selectedSlideIndex]: next }
    setSlideLayers(prev => ({ ...prev, [selectedSlideIndex]: next }))
  }, [selectedSlideIndex])

  // --- Thumbnail capture after edits ---
  useEffect(() => {
    if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current)
    thumbnailTimerRef.current = setTimeout(() => {
      if (rendererRef.current) {
        const dataUrl = rendererRef.current.exportPng(0.15)
        if (dataUrl) {
          setThumbnailOverrides(prev => ({ ...prev, [selectedSlideIndex]: dataUrl }))
        }
      }
    }, 500)
    return () => {
      if (thumbnailTimerRef.current) clearTimeout(thumbnailTimerRef.current)
    }
  }, [currentLayers, selectedSlideIndex])

  // --- Keyboard shortcuts ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
        if ((e.ctrlKey || e.metaKey) && e.key === 's') {
          e.preventDefault()
          handleSave()
        }
        return
      }

      const isMod = e.ctrlKey || e.metaKey

      if (isMod && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        undo()
        return
      }
      if (isMod && e.key === 'z' && e.shiftKey) {
        e.preventDefault()
        redo()
        return
      }
      if (isMod && e.key === 's') {
        e.preventDefault()
        handleSave()
        return
      }
      if (e.key === 'Escape') {
        setSelectedLayerId(null)
        return
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && selectedLayerId) {
        e.preventDefault()
        const layer = currentLayers.find(l => l.id === selectedLayerId)
        if (!layer || layer.locked) return
        const step = e.shiftKey ? 10 : 1
        const updates: Partial<Layer> = {}
        switch (e.key) {
          case 'ArrowUp': updates.y = layer.y - step; break
          case 'ArrowDown': updates.y = layer.y + step; break
          case 'ArrowLeft': updates.x = layer.x - step; break
          case 'ArrowRight': updates.x = layer.x + step; break
        }
        updateLayer(selectedLayerId, updates)
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo, selectedLayerId, currentLayers, updateLayer])

  // --- Slide navigation ---
  const handleSlideSelect = useCallback((index: number) => {
    // Sync current layers back to carousel copy before switching (use ref for latest state)
    const layers = slideLayersRef.current[selectedSlideIndex]
    if (currentSlide && currentTemplate && layers) {
      const updatedSlide = layersToCarouselSlide(layers, currentSlide, currentTemplate)
      setCarouselCopy(cc => ({
        ...cc,
        slides: cc.slides.map((s, i) => i === selectedSlideIndex ? updatedSlide : s),
      }))
    }

    setSelectedSlideIndex(index)
    setSelectedLayerId(null)
  }, [selectedSlideIndex, currentSlide, currentTemplate])

  // --- Change template for current slide ---
  const handleChangeTemplate = useCallback(async (newTemplateId: string) => {
    // Fetch full template if not already in map
    if (!templatesMap[newTemplateId]) {
      const tpl = await getTemplate(newTemplateId)
      setTemplatesMap(prev => ({ ...prev, [newTemplateId]: tpl }))
    }

    // Update slide's template_id and clear overrides
    setCarouselCopy(cc => ({
      ...cc,
      slides: cc.slides.map((s, i) =>
        i === selectedSlideIndex
          ? { ...s, template_id: newTemplateId, layer_overrides: {} }
          : s
      ),
    }))

    // Clear cached layers so useEffect re-initializes from new template
    setSlideLayers(prev => {
      const next = { ...prev }
      delete next[selectedSlideIndex]
      return next
    })

    // Clear undo/redo stacks for this slide
    setUndoStacks(prev => ({ ...prev, [selectedSlideIndex]: [] }))
    setRedoStacks(prev => ({ ...prev, [selectedSlideIndex]: [] }))

    // Mark modified & deselect layer
    setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
    setSelectedLayerId(null)
  }, [selectedSlideIndex, templatesMap])

  // --- Save ---
  const handleSave = useCallback(async () => {
    setIsSaving(true)
    try {
      // Sync all slide layers back to carousel copy
      const currentSlideLayers = slideLayersRef.current
      const updatedCopy = { ...carouselCopy }
      for (const [idxStr, layers] of Object.entries(currentSlideLayers)) {
        const idx = Number(idxStr)
        const slide = updatedCopy.slides[idx]
        const tpl = slide ? templatesMap[slide.template_id] : null
        if (slide && tpl && layers) {
          updatedCopy.slides[idx] = layersToCarouselSlide(layers, slide, tpl)
        }
      }

      // Capture rendered PNG for the current slide (full Konva export with template + layers)
      const renderedPngs: Record<number, string> = {}
      if (rendererRef.current && canRenderLayers) {
        const dataUrl = rendererRef.current.exportPng(1)
        if (dataUrl) {
          renderedPngs[selectedSlideIndex] = dataUrl
        }
      }

      const res = await fetch(`/api/carousel/${runId}/save-overrides`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slides: updatedCopy.slides,
          rendered_pngs: Object.keys(renderedPngs).length > 0 ? renderedPngs : undefined,
        }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        console.error('[CarouselEditor] Save failed:', data.error)
        alert(`Save failed: ${data.error || 'Unknown error'}`)
      } else {
        const data = await res.json().catch(() => ({}))
        setModifiedSlides(new Set())
        setCarouselCopy(updatedCopy)

        // Update imageUrls with server-returned URLs (includes uploaded rendered PNGs)
        if (data.generated_image_urls) {
          setImageUrls(data.generated_image_urls)
        }
      }
    } catch (err) {
      console.error('[CarouselEditor] Save error:', err)
      alert('Failed to save changes')
    } finally {
      setIsSaving(false)
    }
  }, [carouselCopy, templatesMap, runId, selectedSlideIndex, canRenderLayers])

  // --- Download ---
  // Export the full rendered slide from Konva (includes template + layers + images).
  // Falls back to generated image URL if Konva renderer is not available.
  const handleDownloadSlide = useCallback(async () => {
    setIsDownloading(true)
    try {
      let blobUrl: string | null = null

      // Try Konva export first (full rendered slide)
      if (rendererRef.current && canRenderLayers) {
        const dataUrl = rendererRef.current.exportPng(1)
        if (dataUrl) {
          const res = await fetch(dataUrl)
          const blob = await res.blob()
          blobUrl = URL.createObjectURL(blob)
        }
      }

      // Fallback to generated image URL
      if (!blobUrl) {
        const url = imageUrls[selectedSlideIndex]
        if (!url) return
        const res = await fetch(url)
        const blob = await res.blob()
        blobUrl = URL.createObjectURL(blob)
      }

      const link = document.createElement('a')
      link.href = blobUrl
      link.download = `slide-${selectedSlideIndex + 1}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      setTimeout(() => URL.revokeObjectURL(blobUrl!), 1000)
    } catch (err) {
      console.error('[CarouselEditor] Download error:', err)
    } finally {
      setIsDownloading(false)
    }
  }, [selectedSlideIndex, imageUrls, canRenderLayers])

  const handleDownloadAll = useCallback(async () => {
    setIsDownloading(true)
    try {
      const JSZip = (await import('jszip')).default
      const zip = new JSZip()

      for (let i = 0; i < carouselCopy.slides.length; i++) {
        try {
          // For the current slide with Konva renderer, export the full render
          if (i === selectedSlideIndex && rendererRef.current && canRenderLayers) {
            const dataUrl = rendererRef.current.exportPng(1)
            if (dataUrl) {
              const res = await fetch(dataUrl)
              const blob = await res.blob()
              zip.file(`slide-${i + 1}.png`, blob)
              continue
            }
          }

          // For other slides, use the image URLs (save first to get rendered versions)
          const url = imageUrls[i]
          if (!url) continue
          const response = await fetch(url)
          const blob = await response.blob()
          zip.file(`slide-${i + 1}.png`, blob)
        } catch {
          // Skip if fetch fails
        }
      }

      const content = await zip.generateAsync({ type: 'blob' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(content)
      link.download = `carousel-${runId}.zip`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(link.href)
    } catch (err) {
      console.error('[CarouselEditor] ZIP download error:', err)
      alert('Failed to create ZIP')
    } finally {
      setIsDownloading(false)
    }
  }, [imageUrls, runId, carouselCopy.slides.length, selectedSlideIndex, canRenderLayers])

  // --- Build values map for KonvaTemplateRenderer ---
  // Maps layer.id → image URL for image input layers so the renderer
  // treats them as user input images (cover-cropped, not stretched).
  //
  // For Figma-mode carousels: raw Seedream images are stored per-layer in
  // content[inputName] by render-figma-slides. Use those instead of
  // imageUrls[i] (which are COMPOSED slides with text baked in).
  const values = useMemo(() => {
    if (!currentSlide) return {}
    const v: Record<string, string> = {}
    const layers = currentLayers.length > 0 ? currentLayers : (currentTemplate?.layers ?? [])
    for (const layer of layers) {
      if (layer.type === 'image' && layer.requiresInput) {
        // Prefer raw per-layer image from content (set by render-figma-slides).
        // render-figma-slides stores images at content[inputName || 'image'].
        // System templates may have inputName = undefined, so also check 'image' key.
        const rawLayerImage = (layer.inputName ? currentSlide.content?.[layer.inputName] : undefined)
          || currentSlide.content?.['image']
          || currentSlide.content?.image_url
        const imageUrl = rawLayerImage
          || currentSlide.image_url
          || imageUrls[selectedSlideIndex]
        if (imageUrl) v[layer.id] = imageUrl
      }
    }
    return v
  }, [currentSlide, currentLayers, currentTemplate, imageUrls, selectedSlideIndex])

  // --- Wrapper for layer updates in carousel mode ---
  // Intercepts assetUrl changes on image layers: instead of overwriting the template's
  // mask/clip PNG, redirects the new URL to slide.image_url so the values map picks it up.
  const handleLayerUpdate = useCallback((layerId: string, updates: Partial<Layer>) => {
    if (updates.assetUrl !== undefined) {
      const layer = currentLayers.find(l => l.id === layerId)
      if (layer?.type === 'image' && layer.requiresInput) {
        // Store the user's image URL in slide.image_url AND imageUrls for this slide
        const newImageUrl = updates.assetUrl
        setCarouselCopy(cc => ({
          ...cc,
          slides: cc.slides.map((s, i) =>
            i === selectedSlideIndex ? { ...s, image_url: newImageUrl } : s
          ),
        }))
        // Also update imageUrls so the values map picks up the new image immediately
        setImageUrls(prev => {
          const next = [...prev]
          next[selectedSlideIndex] = newImageUrl
          return next
        })
        setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
        // Strip assetUrl from updates so the template mask isn't overwritten
        const { assetUrl: _, ...rest } = updates
        if (Object.keys(rest).length > 0) {
          updateLayer(layerId, rest)
        }
        return
      }
    }
    updateLayer(layerId, updates)
  }, [currentLayers, selectedSlideIndex, updateLayer])

  // For carousel image layers, show the current image (generated or user-provided)
  // instead of the template's assetUrl (mask/clip PNG) in the properties panel.
  const displaySelectedLayer = useMemo(() => {
    if (!selectedLayer || selectedLayer.type !== 'image' || !selectedLayer.requiresInput) {
      return selectedLayer
    }
    const userImageUrl = imageUrls[selectedSlideIndex]
      || currentSlide?.image_url
      || currentSlide?.content?.image_url
      || ''
    return { ...selectedLayer, assetUrl: userImageUrl }
  }, [selectedLayer, currentSlide, imageUrls, selectedSlideIndex])

  // --- Inverse coordinate conversion for adapted formats ---
  // When rendering at a different format (e.g. 1080x1080 from native 1080x1350),
  // the renderer adapts layer positions. Drag events report adapted coordinates,
  // so we must convert back to native before storing.
  const handleRendererLayerChange = useCallback((layerId: string, updates: Partial<Layer>) => {
    if (currentTemplate && (canvasWidth !== currentTemplate.width || canvasHeight !== currentTemplate.height)) {
      const invX = currentTemplate.width / canvasWidth
      const invY = currentTemplate.height / canvasHeight
      const converted = { ...updates }
      if (converted.x !== undefined) converted.x = Math.round(converted.x * invX)
      if (converted.y !== undefined) converted.y = Math.round(converted.y * invY)
      if (converted.width !== undefined) converted.width = Math.round(converted.width * invX)
      if (converted.height !== undefined) converted.height = Math.round(converted.height * invY)
      updateLayer(layerId, converted)
    } else {
      updateLayer(layerId, updates)
    }
  }, [updateLayer, currentTemplate, canvasWidth, canvasHeight])

  return (
    <div className="flex flex-col h-screen bg-background">
      {/* Top toolbar */}
      <CarouselEditorToolbar
        runId={runId}
        slideIndex={selectedSlideIndex}
        totalSlides={carouselCopy.slides.length}
        canvasWidth={canvasWidth}
        canvasHeight={canvasHeight}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={undo}
        onRedo={redo}
        onPrevSlide={() => handleSlideSelect(Math.max(0, selectedSlideIndex - 1))}
        onNextSlide={() => handleSlideSelect(Math.min(carouselCopy.slides.length - 1, selectedSlideIndex + 1))}
        showLayers={showLayers}
        showProperties={showProperties}
        onToggleLayers={() => setShowLayers(v => !v)}
        onToggleProperties={() => setShowProperties(v => !v)}
        formats={formats}
        selectedFormatId={selectedFormatId}
        onFormatChange={setSelectedFormatId}
        onDownloadSlide={handleDownloadSlide}
        onDownloadAll={handleDownloadAll}
        onSave={handleSave}
        isSaving={isSaving}
        isDownloading={isDownloading}
      />

      {/* Main editor area */}
      <div className="flex-1 flex min-h-0">
        {/* Left: Layer List (hidden for A47 system templates with 0 layers) */}
        {showLayers && canRenderLayers && (
          <div className="w-[200px] border-r bg-card shrink-0 overflow-hidden h-full">
            <LayerList
              layers={currentLayers}
              selectedLayerId={selectedLayerId}
              onSelectLayer={(id) => {
                setSelectedLayerId(id)
                if (id) setShowProperties(true)
              }}
              onUpdateLayer={handleLayerUpdate}
              onReorderLayers={reorderLayers}
            />
          </div>
        )}

        {/* Center: Canvas + SlideStrip */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Canvas viewport */}
          {/* Konva renderer only when we have editable layers (Figma-mode with layers). */}
          {/* Falls back to composed image for non-Figma carousels or 0-layer templates (end slides). */}
          <div
            ref={containerRef}
            className="flex-1 relative overflow-hidden min-w-0 flex items-center justify-center"
            style={{
              backgroundColor: '#e5e5e5',
              backgroundImage: 'radial-gradient(circle, rgba(0,0,0,0.06) 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          >
            {canRenderLayers && currentTemplate && containerSize.w > 0 && containerSize.h > 0 ? (
              <KonvaTemplateRenderer
                ref={rendererCallbackRef}
                width={canvasWidth}
                height={canvasHeight}
                nativeWidth={currentTemplate.width}
                nativeHeight={currentTemplate.height}
                layers={currentLayers}
                values={values}
                background={currentTemplate.background}
                containerWidth={containerSize.w}
                containerHeight={containerSize.h}
                interactive
                selectedLayerId={selectedLayerId}
                onLayerSelect={setSelectedLayerId}
                onLayerChange={handleRendererLayerChange}
              />
            ) : imageUrls[selectedSlideIndex] ? (
              /* No editable layers: show the composed image */
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={imageUrls[selectedSlideIndex]}
                alt={`Slide ${selectedSlideIndex + 1}`}
                className="max-w-full max-h-full object-contain rounded-lg shadow-md"
                style={{ maxHeight: 'calc(100% - 16px)' }}
              />
            ) : null}
          </div>

          {/* Horizontal slide strip */}
          <SlideStrip
            imageUrls={imageUrls}
            slides={carouselStructure.slides}
            selectedIndex={selectedSlideIndex}
            modifiedSlides={modifiedSlides}
            onSlideSelect={handleSlideSelect}
            thumbnailOverrides={thumbnailOverrides}
          />
        </div>

        {/* Right: Layer Properties / Template Picker */}
        {showProperties && (
          displaySelectedLayer ? (
            <LayerProperties
              layer={displaySelectedLayer}
              onUpdate={handleLayerUpdate}
              onClose={() => setShowProperties(false)}
              mode="carousel"
            />
          ) : (
            <div className="w-[240px] bg-card border-l flex flex-col shrink-0 h-full">
              <div className="p-3 border-b">
                <h3 className="text-xs font-semibold text-foreground">Template</h3>
              </div>
              <TemplatePicker
                currentTemplateId={currentSlide?.template_id}
                onSelect={handleChangeTemplate}
              />
            </div>
          )
        )}
      </div>
    </div>
  )
}
