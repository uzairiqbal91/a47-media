'use client'

import { useState, useCallback, useEffect, useRef, useMemo, createRef } from 'react'
import dynamic from 'next/dynamic'
import { SlideStrip } from './SlideStrip'
import { TemplatePicker } from './TemplatePicker'
import { CarouselEditorToolbar } from './CarouselEditorToolbar'
import { LayerList } from '@/components/figma/LayerList'
import { LayerProperties } from '@/components/figma/LayerProperties'
import type { KonvaTemplateRendererHandle } from '@/components/figma/KonvaTemplateRenderer'
import { FigmaSlideDisplay } from '@/components/figma/FigmaSlideDisplay'
import type { FigmaSlideDisplayHandle } from '@/components/figma/FigmaSlideDisplay'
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

/** Common content key aliases grouped by semantic role.
 *  When switching templates, if the new template expects a key not in content,
 *  try aliases from the same group. */
const CONTENT_KEY_ALIASES: string[][] = [
  ['headline', 'title', 'heading', 'main_text', 'header'],
  ['body_text', 'body', 'description', 'content_text'],
  ['subtitle', 'subheadline', 'sub_title', 'secondary_text'],
  ['banner_text', 'banner', 'tag', 'category', 'label'],
  ['credit', 'source', 'attribution', 'a47_news'],
  ['quote_text', 'quote', 'pull_quote'],
  ['speaker_name', 'author_name', 'name'],
  ['speaker_title', 'author_title', 'designation'],
  ['date', 'timestamp', 'time'],
]

function findContentAlias(content: Record<string, any>, targetKey: string): string | undefined {
  for (const group of CONTENT_KEY_ALIASES) {
    if (group.includes(targetKey)) {
      for (const alias of group) {
        if (alias !== targetKey && content[alias] && typeof content[alias] === 'string') {
          return content[alias]
        }
      }
    }
  }
  return undefined
}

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
  const [showOffscreenRenderers, setShowOffscreenRenderers] = useState(false)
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

  // Abort controller for in-flight template fetches (prevents race on rapid clicks)
  const templateFetchAbortRef = useRef<AbortController | null>(null)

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

  // Offscreen FigmaSlideDisplay refs for exporting ALL slides at full resolution during ZIP download.
  // The main KonvaTemplateRenderer only renders the selected slide — these offscreen renderers
  // handle the non-selected slides so the ZIP contains full compositions (not raw images).
  const exportRefsRef = useRef<React.RefObject<FigmaSlideDisplayHandle | null>[]>([])
  if (isFigmaMode && exportRefsRef.current.length !== carouselCopy.slides.length) {
    exportRefsRef.current = carouselCopy.slides.map(() => createRef<FigmaSlideDisplayHandle>())
  }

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

    // Sync back to carousel copy — use functional updater to read LATEST slide
    // (avoids stale closure overwriting pending image URL updates from handleLayerUpdate)
    if (currentTemplate) {
      setCarouselCopy(cc => {
        const latestSlide = cc.slides[selectedSlideIndex]
        if (!latestSlide) return cc
        const updatedSlide = layersToCarouselSlide(newLayers, latestSlide, currentTemplate)
        return {
          ...cc,
          slides: cc.slides.map((s, i) => i === selectedSlideIndex ? updatedSlide : s),
        }
      })
    }
  }, [selectedSlideIndex, currentTemplate])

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
    // Sync current layers back to carousel copy before switching
    // Use functional updater to read LATEST slide (avoids stale closure losing image URLs)
    const layers = slideLayersRef.current[selectedSlideIndex]
    if (currentTemplate && layers) {
      setCarouselCopy(cc => {
        const latestSlide = cc.slides[selectedSlideIndex]
        if (!latestSlide) return cc
        const updatedSlide = layersToCarouselSlide(layers, latestSlide, currentTemplate)
        return {
          ...cc,
          slides: cc.slides.map((s, i) => i === selectedSlideIndex ? updatedSlide : s),
        }
      })
    }

    setSelectedSlideIndex(index)
    setSelectedLayerId(null)
  }, [selectedSlideIndex, currentTemplate])

  // --- Change template for current slide ---
  const handleChangeTemplate = useCallback(async (newTemplateId: string) => {
    // Guard: skip if clicking the same template
    if (currentSlide?.template_id === newTemplateId) return

    // Cancel any in-flight template fetch (prevents race on rapid clicks)
    templateFetchAbortRef.current?.abort()
    const abortController = new AbortController()
    templateFetchAbortRef.current = abortController

    try {
      // Fetch full template if not already in map
      let newTemplate = templatesMap[newTemplateId]
      if (!newTemplate) {
        newTemplate = await getTemplate(newTemplateId)
        // Check if this fetch was superseded by a newer click
        if (abortController.signal.aborted) return
        setTemplatesMap(prev => ({ ...prev, [newTemplateId]: newTemplate! }))
      }

      // Update slide's template_id, clear overrides, and map content keys
      setCarouselCopy(cc => {
        const slide = cc.slides[selectedSlideIndex]
        if (!slide) return cc

        // Copy content and map keys to match new template's inputNames
        const content = { ...slide.content }
        const newTextLayers = newTemplate!.layers.filter(
          l => l.type === 'text' && l.inputName && l.requiresInput
        )
        for (const layer of newTextLayers) {
          if (!content[layer.inputName!]) {
            const aliasValue = findContentAlias(content, layer.inputName!)
            if (aliasValue) content[layer.inputName!] = aliasValue
          }
        }

        return {
          ...cc,
          slides: cc.slides.map((s, i) =>
            i === selectedSlideIndex
              ? { ...s, template_id: newTemplateId, layer_overrides: {}, content }
              : s
          ),
        }
      })

      // Clear cached layers so useEffect re-initializes from new template
      // Eagerly update ref to prevent stale initialization
      setSlideLayers(prev => {
        const next = { ...prev }
        delete next[selectedSlideIndex]
        return next
      })
      slideLayersRef.current = { ...slideLayersRef.current }
      delete slideLayersRef.current[selectedSlideIndex]

      // Clear undo/redo stacks for this slide (both refs and state)
      undoStacksRef.current = { ...undoStacksRef.current, [selectedSlideIndex]: [] }
      redoStacksRef.current = { ...redoStacksRef.current, [selectedSlideIndex]: [] }
      setUndoStacks(prev => ({ ...prev, [selectedSlideIndex]: [] }))
      setRedoStacks(prev => ({ ...prev, [selectedSlideIndex]: [] }))

      // Mark modified & deselect layer
      setModifiedSlides(prev => new Set(prev).add(selectedSlideIndex))
      setSelectedLayerId(null)
    } catch (err) {
      console.error('[CarouselEditor] Template change failed:', err)
    }
  }, [selectedSlideIndex, templatesMap, currentSlide?.template_id])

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
      let dataUrl: string | null = null

      // Try Konva export first (full rendered slide with latest edits)
      if (rendererRef.current && canRenderLayers) {
        dataUrl = rendererRef.current.exportPng(1)
      }

      // Try offscreen FigmaSlideDisplay renderer
      if (!dataUrl && isFigmaMode && exportRefsRef.current[selectedSlideIndex]?.current) {
        dataUrl = exportRefsRef.current[selectedSlideIndex].current!.exportPng(1)
      }

      if (dataUrl) {
        const link = document.createElement('a')
        link.href = dataUrl
        link.download = `slide-${selectedSlideIndex + 1}.png`
        document.body.appendChild(link)
        link.click()
        document.body.removeChild(link)
        return
      }

      // Fallback to generated image URL
      const url = imageUrls[selectedSlideIndex]
      if (!url) return
      const res = await fetch(url)
      const blob = await res.blob()
      const blobUrl = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      link.download = `slide-${selectedSlideIndex + 1}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    } catch (err) {
      console.error('[CarouselEditor] Download error:', err)
    } finally {
      setIsDownloading(false)
    }
  }, [selectedSlideIndex, imageUrls, canRenderLayers, isFigmaMode])

  const handleDownloadAll = useCallback(async () => {
    setIsDownloading(true)
    try {
      // Mount offscreen renderers for non-selected slides, wait for them to paint
      if (isFigmaMode) {
        setShowOffscreenRenderers(true)
        await new Promise(resolve => setTimeout(resolve, 1500))
      }

      const JSZip = (await import('jszip')).default
      const zip = new JSZip()

      for (let i = 0; i < carouselCopy.slides.length; i++) {
        try {
          // For the currently-selected slide, use the live Konva renderer (has latest edits)
          if (i === selectedSlideIndex && rendererRef.current && canRenderLayers) {
            const dataUrl = rendererRef.current.exportPng(1)
            if (dataUrl) {
              const base64 = dataUrl.split(',')[1]
              zip.file(`slide-${i + 1}.png`, base64, { base64: true })
              continue
            }
          }

          // For other slides in Figma mode, use offscreen FigmaSlideDisplay renderers
          if (isFigmaMode && exportRefsRef.current[i]?.current) {
            const dataUrl = exportRefsRef.current[i].current!.exportPng(1)
            if (dataUrl) {
              const base64 = dataUrl.split(',')[1]
              zip.file(`slide-${i + 1}.png`, base64, { base64: true })
              continue
            }
          }

          // Fallback: use the image URL (pre-composed or raw)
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
      setShowOffscreenRenderers(false)
      setIsDownloading(false)
    }
  }, [imageUrls, runId, carouselCopy.slides.length, selectedSlideIndex, canRenderLayers, isFigmaMode])

  // --- Build values map for KonvaTemplateRenderer ---
  // Maps layer.id → image URL for image input layers so the renderer
  // treats them as user input images (cover-cropped, not stretched).
  //
  // Priority chain (highest to lowest):
  // 1. content[inputName] — per-layer Seedream image OR user-replaced image
  //    (render-figma-slides saves Seedream here; handleLayerUpdate also writes user images here)
  // 2. content['image'] — generic Seedream image for system templates (inputName=null)
  // 3. content.image_url — backward-compat Seedream image
  // 4. imageUrls[i] — composed slide from generated_image_urls (last resort)
  //
  // NOTE: slide.image_url is NOT used here because the AI content route sets it to the
  // article's image_scrape_url, which would override Seedream-generated images.
  // User-replaced images are written to BOTH content[inputName] and slide.image_url
  // by handleLayerUpdate, so content[inputName] already captures user overrides.
  const values = useMemo(() => {
    if (!currentSlide) return {}
    const v: Record<string, string> = {}
    const layers = currentLayers.length > 0 ? currentLayers : (currentTemplate?.layers ?? [])
    for (const layer of layers) {
      if (layer.type === 'image') {
        // Look up image URL for ALL image layers (not just requiresInput)
        // AI-generated templates may omit requiresInput but still need images
        const imageUrl = (layer.inputName ? currentSlide.content?.[layer.inputName] : undefined)
          || currentSlide.content?.['image']
          || currentSlide.content?.image_url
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
      if (layer?.type === 'image') {
        // Store the user's image URL in slide.image_url AND content so it persists on save/reload
        const newImageUrl = updates.assetUrl
        const inputKey = layer.inputName || 'image'
        setCarouselCopy(cc => ({
          ...cc,
          slides: cc.slides.map((s, i) =>
            i === selectedSlideIndex
              ? {
                  ...s,
                  image_url: newImageUrl,
                  content: { ...s.content, [inputKey]: newImageUrl, image_url: newImageUrl },
                }
              : s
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
  // Uses same priority as values map: content-level URLs first (Seedream / user-replaced).
  const displaySelectedLayer = useMemo(() => {
    if (!selectedLayer || selectedLayer.type !== 'image') {
      return selectedLayer
    }
    const displayUrl = (selectedLayer.inputName ? currentSlide?.content?.[selectedLayer.inputName] : undefined)
      || currentSlide?.content?.['image']
      || currentSlide?.content?.image_url
      || imageUrls[selectedSlideIndex]
      || ''
    return { ...selectedLayer, assetUrl: displayUrl }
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

      {/* Offscreen FigmaSlideDisplay renderers for ZIP export (full resolution).
          Only mounted during ZIP download to avoid wasting memory on idle editors. */}
      {isFigmaMode && showOffscreenRenderers && (
        <div className="fixed -left-[9999px] top-0" aria-hidden="true">
          {carouselCopy.slides.map((slide, i) => (
            <FigmaSlideDisplay
              key={`export-${i}-${slide.template_id}`}
              ref={exportRefsRef.current[i]}
              templateId={slide.template_id}
              slideContent={slide.content || {}}
              sourceImageUrl={slide.content?.image_url || slide.content?.['image']}
              containerWidth={1080}
            />
          ))}
        </div>
      )}
    </div>
  )
}
