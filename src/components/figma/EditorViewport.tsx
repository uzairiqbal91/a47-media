'use client'

import { useRef, useState, useEffect } from 'react'
import { KonvaTemplateRenderer } from './KonvaTemplateRenderer'
import type { Layer } from '@/lib/figma/types'

interface EditorViewportProps {
  /** Original template width */
  width: number
  /** Original template height */
  height: number
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  onUpdateLayer: (id: string, updates: Partial<Layer>) => void
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
}

export function EditorViewport({
  width,
  height,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  background,
}: EditorViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 })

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

  return (
    <div
      ref={containerRef}
      className="flex-1 relative overflow-hidden min-w-0"
      style={{
        backgroundColor: '#e5e5e5',
        backgroundImage: 'radial-gradient(circle, rgba(0,0,0,0.06) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      }}
    >
      {containerSize.w > 0 && containerSize.h > 0 && (
        <KonvaTemplateRenderer
          width={width}
          height={height}
          layers={layers}
          values={{}}
          background={background}
          containerWidth={containerSize.w}
          containerHeight={containerSize.h}
          interactive
          selectedLayerId={selectedLayerId}
          onLayerSelect={onSelectLayer}
          onLayerChange={onUpdateLayer}
        />
      )}
    </div>
  )
}
