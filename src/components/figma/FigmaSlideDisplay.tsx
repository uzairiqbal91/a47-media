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
// TTL: 5 minutes. Max 50 entries (LRU eviction by insertion order).
const CACHE_TTL_MS = 5 * 60 * 1000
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

        const [tRes, lRes] = await Promise.all([
          supabase.from('figma_templates').select('*').eq('id', templateId).single(),
          supabase.from('figma_template_layers').select('*').eq('template_id', templateId).order('layer_order', { ascending: true }),
        ])

        if (cancelled) return

        if (tRes.error || !tRes.data) {
          setError(`Template not found: ${templateId}`)
          setLoading(false)
          return
        }
        if (lRes.error) {
          setError(`Layers not found: ${lRes.error.message}`)
          setLoading(false)
          return
        }

        const mapped = mapDbToTemplate(
          tRes.data as DbFigmaTemplate,
          (lRes.data || []) as DbFigmaTemplateLayer[]
        )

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

  if (loading) {
    return (
      <div
        className="flex items-center justify-center bg-muted/30 rounded-lg"
        style={{ width: containerWidth, height: containerWidth }}
      >
        <div className="animate-spin w-6 h-6 border-2 border-primary border-t-transparent rounded-full" />
      </div>
    )
  }

  if (error || !template) {
    return (
      <div
        className="flex items-center justify-center bg-muted/30 rounded-lg text-sm text-muted-foreground"
        style={{ width: containerWidth, height: containerWidth }}
      >
        Template unavailable
      </div>
    )
  }

  // Build values map: layer.id → content value
  const values: Record<string, string> = {}
  for (const layer of template.layers) {
    if (layer.type === 'text' && layer.requiresInput && layer.inputName) {
      const value = normalizedContent[layer.inputName]
      if (value) values[layer.id] = value
    }
    if (layer.type === 'image' && layer.requiresInput) {
      const layerSpecificUrl = layer.inputName ? normalizedContent[layer.inputName] : undefined
      const url = layerSpecificUrl || sourceImageUrl || normalizedContent.image_url || ''
      if (url) values[layer.id] = url
    }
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
