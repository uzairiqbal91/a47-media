'use client'

import React, { useRef, useState, useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { KonvaCanvas } from './KonvaCanvasWrapper'
import type { SlideLayerOverride } from '@/types/database'
import type { TemplateLayerDef } from '@/lib/carousel/template-layers'

interface EditorCanvasProps {
  imageUrl: string
  slideIndex: number
  templateId: string
  slideContent: Record<string, string>
  layerOverrides: Record<string, SlideLayerOverride> | undefined
  selectedLayer: string | null
  onLayerChange: (layerName: string, override: SlideLayerOverride) => void
  onLayerSelect: (layerName: string | null) => void
  isLiveTextMode: boolean
  isLoadingTextFree?: boolean
  onThumbnailUpdate?: (dataUrl: string) => void
  /** Override layers from Figma DB (bypasses hardcoded TEMPLATE_LAYERS) */
  figmaTemplateLayers?: TemplateLayerDef[]
}

export const EditorCanvas = React.memo(function EditorCanvas({
  imageUrl,
  slideIndex,
  templateId,
  slideContent,
  layerOverrides,
  selectedLayer,
  onLayerChange,
  onLayerSelect,
  isLiveTextMode,
  isLoadingTextFree,
  onThumbnailUpdate,
  figmaTemplateLayers,
}: EditorCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ width: 600, height: 750 })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    let timer: ReturnType<typeof setTimeout> | null = null
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        if (width > 0 && height > 0) {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => setContainerSize({ width, height }), 100)
        }
      }
    })

    observer.observe(el)
    return () => {
      if (timer) clearTimeout(timer)
      observer.disconnect()
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className="relative flex-1 flex items-center justify-center bg-muted/20 p-4 min-h-0 overflow-hidden"
    >
      {isLoadingTextFree && (
        <div className="absolute top-6 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2 bg-black/60 text-white text-xs px-3 py-1.5 rounded-full backdrop-blur-sm">
          <Loader2 className="w-3 h-3 animate-spin" />
          Preparing live edit...
        </div>
      )}
      <KonvaCanvas
        key={`${templateId}-${slideIndex}`}
        imageUrl={imageUrl}
        templateId={templateId}
        slideContent={slideContent}
        layerOverrides={layerOverrides}
        containerWidth={containerSize.width - 32}
        containerHeight={containerSize.height - 32}
        onLayerChange={onLayerChange}
        onLayerSelect={onLayerSelect}
        selectedLayer={selectedLayer}
        isLiveTextMode={isLiveTextMode}
        onThumbnailUpdate={onThumbnailUpdate}
        figmaTemplateLayers={figmaTemplateLayers}
      />
    </div>
  )
})
