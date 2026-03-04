'use client'

import { useRef, useState, useEffect } from 'react'
import { KonvaCanvas } from './KonvaCanvasWrapper'
import type { SlideLayerOverride } from '@/types/database'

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
}

export function EditorCanvas({
  imageUrl,
  slideIndex,
  templateId,
  slideContent,
  layerOverrides,
  selectedLayer,
  onLayerChange,
  onLayerSelect,
  isLiveTextMode,
}: EditorCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ width: 600, height: 750 })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        if (width > 0 && height > 0) {
          setContainerSize({ width, height })
        }
      }
    })

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={containerRef}
      className="flex-1 flex items-center justify-center bg-muted/20 p-4 min-h-0 overflow-hidden"
    >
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
      />
    </div>
  )
}
