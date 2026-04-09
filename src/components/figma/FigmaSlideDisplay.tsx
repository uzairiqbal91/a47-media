'use client'

/**
 * Renders a single Figma template slide using KonvaTemplateRenderer.
 * Fetches template data from DB, maps carousel_copy content to layer values,
 * and renders the full template design (background + images + text + decoratives).
 *
 * Used in FinalContentDisplay for Figma template mode carousels.
 */

import { useState, useEffect, useRef, useMemo, forwardRef, useImperativeHandle } from 'react'
import { createClient } from '@/lib/supabase/client'
import { mapDbToTemplate } from '@/lib/figma/types'
import type { DbFigmaTemplate, DbFigmaTemplateLayer, FigmaCanvasTemplate } from '@/lib/figma/types'
import { normalizeFigmaSlideContent } from '@/lib/figma/content-mapper'
import dynamic from 'next/dynamic'
import type { KonvaTemplateRendererHandle } from './KonvaTemplateRenderer'

const KonvaTemplateRenderer = dynamic(
  () => import('./KonvaTemplateRenderer').then(m => ({ default: m.KonvaTemplateRenderer })),
  { ssr: false }
)

export interface FigmaSlideDisplayHandle {
  exportPng: (pixelRatio?: number) => string | null
}

interface FigmaSlideDisplayProps {
  templateId: string
  slideContent: Record<string, string>
  sourceImageUrl?: string
  /** Container width to fit the slide into */
  containerWidth: number
}

// Cache templates in memory to avoid re-fetching between slides.
// TTL: 1 minute. Max 50 entries (LRU eviction by insertion order).
const CACHE_TTL_MS = 60 * 1000 // 1 minute — short TTL so new templates take effect quickly
const CACHE_MAX_SIZE = 50
const templateCache = new Map<string, { template: FigmaCanvasTemplate; cachedAt: number }>()

function getCachedTemplate(id: string): FigmaCanvasTemplate | undefined {
  const entry = templateCache.get(id)
  if (!entry) return undefined
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    templateCache.delete(id)
    return undefined
  }
  return entry.template
}

function setCachedTemplate(id: string, template: FigmaCanvasTemplate) {
  // Evict oldest if at capacity
  if (templateCache.size >= CACHE_MAX_SIZE) {
    const firstKey = templateCache.keys().next().value
    if (firstKey) templateCache.delete(firstKey)
  }
  templateCache.set(id, { template, cachedAt: Date.now() })
}

export const FigmaSlideDisplay = forwardRef<FigmaSlideDisplayHandle, FigmaSlideDisplayProps>(
  function FigmaSlideDisplay({ templateId, slideContent, sourceImageUrl, containerWidth }, ref) {
  const [template, setTemplate] = useState<FigmaCanvasTemplate | null>(
    getCachedTemplate(templateId) || null
  )
  const [loading, setLoading] = useState(!getCachedTemplate(templateId))
  const [error, setError] = useState<string | null>(null)
  const rendererRef = useRef<KonvaTemplateRendererHandle>(null)

  // Expose exportPng to parent via ref
  useImperativeHandle(ref, () => ({
    exportPng(pixelRatio?: number) {
      return rendererRef.current?.exportPng(pixelRatio) ?? null
    },
  }))

  useEffect(() => {
    const cached = getCachedTemplate(templateId)
    if (cached) {
      setTemplate(cached)
      setLoading(false)
      return
    }

    let cancelled = false

    async function fetchTemplate() {
      try {
        const supabase = createClient()
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(templateId)

        let tplRow: DbFigmaTemplate | null = null
        let layerTable = 'figma_template_layers'

        // 1. Try figma_templates by UUID
        if (isUuid) {
          const { data } = await supabase.from('figma_templates').select('*').eq('id', templateId).single()
          tplRow = data as DbFigmaTemplate | null
        }

        // 2. Try figma_templates by slug
        if (!tplRow) {
          const { data } = await supabase.from('figma_templates').select('*').eq('template_slug', templateId).single()
          tplRow = data as DbFigmaTemplate | null
        }

        // 3. Try system_templates by slug (A47 defaults)
        if (!tplRow) {
          const { data } = await supabase.from('system_templates').select('*').eq('template_slug', templateId).single()
          if (data) {
            tplRow = { ...data, publisher_id: '00000000-0000-0000-0000-000000000000' } as DbFigmaTemplate
            layerTable = 'system_template_layers'
          }
        }

        // 4. Try system_templates by UUID
        if (!tplRow && isUuid) {
          const { data } = await supabase.from('system_templates').select('*').eq('id', templateId).single()
          if (data) {
            tplRow = { ...data, publisher_id: '00000000-0000-0000-0000-000000000000' } as DbFigmaTemplate
            layerTable = 'system_template_layers'
          }
        }

        if (cancelled) return

        if (!tplRow) {
          setError(`Template not found: ${templateId}`)
          setLoading(false)
          return
        }

        const { data: layerData, error: lErr } = await supabase
          .from(layerTable)
          .select('*')
          .eq('template_id', tplRow.id)
          .order('layer_order', { ascending: true })

        if (lErr) {
          setError(`Layers not found: ${lErr.message}`)
          setLoading(false)
          return
        }

        const mapped = mapDbToTemplate(tplRow, (layerData || []) as DbFigmaTemplateLayer[])

        setCachedTemplate(templateId, mapped)
        setTemplate(mapped)
        setLoading(false)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load template')
          setLoading(false)
        }
      }
    }

    fetchTemplate()
    return () => { cancelled = true }
  }, [templateId])

  // Normalize slide content field names to match template layer inputNames.
  // Must be called before early returns to satisfy Rules of Hooks.
  // (handles AI returning "body" when template expects "body_text", etc.)
  const normalizedContent = useMemo(() => {
    if (!template) return slideContent

    const inputLayers = template.layers
      .filter(l => l.requiresInput && l.inputName)
      .map(l => ({
        input_name: l.inputName!,
        requires_input: true,
        layer_type: l.type,
      } as unknown as DbFigmaTemplateLayer))

    return normalizeFigmaSlideContent(slideContent, inputLayers)
  }, [slideContent, template])

  // Default to 4:5 portrait ratio for loading/error states (matches 1080x1350 carousel template)
  const placeholderHeight = Math.round(containerWidth * (5 / 4))

  if (loading) {
    return (
      <div
        className="flex items-center justify-center bg-muted/30 rounded-lg"
        style={{ width: containerWidth, height: placeholderHeight }}
      >
        <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    )
  }

  if (error || !template) {
    return (
      <div
        className="flex items-center justify-center bg-muted/30 rounded-lg text-sm text-muted-foreground"
        style={{ width: containerWidth, height: placeholderHeight }}
      >
        Template unavailable
      </div>
    )
  }

  // Build values map: layer.id → content value
  //
  // For exactly 2 text input layers: smart placement based on visual hierarchy.
  //   1. If one has fillColor → shorter text (headline) goes to the fillColor layer
  //   2. Otherwise → shorter text (headline) goes to the BIGGER font layer
  // This ensures headline always renders in the visually prominent position,
  // regardless of how the template's inputNames are labeled.
  // For 1 or 3+ text layers: direct inputName mapping.
  const values: Record<string, string> = {}
  let imageMapped = false

  const textEntries: { layer: typeof template.layers[0]; content: string }[] = []
  for (const layer of template.layers) {
    if (layer.type === 'text' && layer.requiresInput && layer.inputName) {
      const value = normalizedContent[layer.inputName]
      if (value) textEntries.push({ layer, content: value })
    }
  }

  if (textEntries.length === 2) {
    // Identify shorter (headline) and longer (body) content
    const [shorter, longer] = textEntries[0].content.length <= textEntries[1].content.length
      ? [textEntries[0].content, textEntries[1].content]
      : [textEntries[1].content, textEntries[0].content]

    const withFill = textEntries.find(e => e.layer.fillColor)
    const withoutFill = textEntries.find(e => !e.layer.fillColor)

    if (withFill && withoutFill) {
      // Colored container = headline position
      values[withFill.layer.id] = shorter
      values[withoutFill.layer.id] = longer
    } else {
      // No fillColor distinction — bigger font = headline position
      const bigger = textEntries[0].layer.fontSize! >= (textEntries[1].layer.fontSize || 0)
        ? textEntries[0] : textEntries[1]
      const smaller = bigger === textEntries[0] ? textEntries[1] : textEntries[0]
      values[bigger.layer.id] = shorter
      values[smaller.layer.id] = longer
    }
  } else {
    for (const entry of textEntries) {
      values[entry.layer.id] = entry.content
    }
  }

  for (const layer of template.layers) {
    if (layer.type === 'image') {
      if (layer.requiresInput) {
        const url = (layer.inputName ? normalizedContent[layer.inputName] : undefined)
          || normalizedContent['image']
          || normalizedContent.image_url
          || sourceImageUrl
          || ''
        if (url) { values[layer.id] = url; imageMapped = true }
      }
    }
  }
  // Fallback: if no requiresInput image layer was found, apply sourceImageUrl
  // to the first image layer (covers templates with non-input background images)
  if (!imageMapped && sourceImageUrl) {
    const firstImageLayer = template.layers.find(l => l.type === 'image')
    if (firstImageLayer) values[firstImageLayer.id] = sourceImageUrl
  }

  // Scale template to container
  const aspectRatio = template.width / template.height
  const displayWidth = containerWidth
  const displayHeight = Math.round(containerWidth / aspectRatio)

  return (
    <div style={{ width: displayWidth, height: displayHeight }}>
      <KonvaTemplateRenderer
        ref={rendererRef}
        width={template.width}
        height={template.height}
        layers={template.layers}
        values={values}
        background={template.background}
        containerWidth={displayWidth}
        containerHeight={displayHeight}
        interactive={false}
      />
    </div>
  )
})
