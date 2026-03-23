'use client'

import { useRef, useState, useEffect } from 'react'
import { CanvasPreview } from './CanvasPreview'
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

  // Single canvas at native resolution
  const padding = 40
  const availableW = containerSize.w - padding * 2
  const availableH = containerSize.h - padding * 2

  const scaleW = availableW / width
  const scaleH = availableH / height
  const uniformScale = Math.max(0.05, Math.min(scaleW, scaleH, 1))

  return (
    <div
      ref={containerRef}
      className="flex-1 relative overflow-x-auto overflow-y-hidden min-w-0"
      style={{
        backgroundColor: '#e5e5e5',
        backgroundImage: 'radial-gradient(circle, rgba(0,0,0,0.06) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
      }}
    >
      {/* Single canvas centered */}
      <div className="min-w-full min-h-full flex items-center justify-center">
        <div
          style={{
            width: width * uniformScale,
            height: height * uniformScale,
            boxShadow: '0 2px 20px rgba(0,0,0,0.08), 0 8px 40px rgba(0,0,0,0.06)',
            borderRadius: 6,
            overflow: 'hidden',
            position: 'relative',
          }}
        >
          <div
            style={{
              width,
              height,
              transform: `scale(${uniformScale})`,
              transformOrigin: 'top left',
            }}
          >
            <CanvasPreview
              width={width}
              height={height}
              layers={layers}
              selectedLayerId={selectedLayerId}
              onSelectLayer={onSelectLayer}
              onUpdateLayer={onUpdateLayer}
              background={background}
              zoom={uniformScale}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
