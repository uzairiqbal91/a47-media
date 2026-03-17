'use client'

import { useRef, useState, useEffect } from 'react'
import { CanvasPreview } from './CanvasPreview'
import type { Layer } from '@/lib/figma/types'
import type { AspectPreset } from './EditorToolbar'
import { ASPECT_PRESETS } from './EditorToolbar'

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
  /** Active format labels, e.g. ['9x16', '1x1'] */
  activeFormats: string[]
}

export function EditorViewport({
  width,
  height,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  background,
  activeFormats,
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

  // Build list of canvases — all share the native template height,
  // width varies by aspect ratio. This keeps them the same height side-by-side.
  const presets = activeFormats
    .map(label => ASPECT_PRESETS.find(p => p.label === label))
    .filter((p): p is AspectPreset => !!p)

  // If no formats selected, show the native template size
  const canvases = presets.length === 0
    ? [{ label: 'Native', w: width, h: height }]
    : presets.map(p => {
        // Keep native height, compute width from aspect ratio
        const aspectRatio = p.w / p.h
        return { label: p.label, w: Math.round(height * aspectRatio), h: height }
      })

  // Compute scale so all canvases fit side by side.
  // Find the tallest canvas — that drives the height constraint.
  const padding = 40
  const gap = 5
  const availableW = containerSize.w - padding * 2
  const availableH = containerSize.h - padding * 2 - 24 // 24px for labels

  const maxH = Math.max(...canvases.map(c => c.h))
  const totalUnscaledW = canvases.reduce((sum, c) => sum + c.w, 0)
  const totalGaps = (canvases.length - 1) * gap

  // Scale so: all widths fit horizontally, tallest canvas fits vertically
  const scaleW = (availableW - totalGaps) / totalUnscaledW
  const scaleH = availableH / maxH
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
      {/* Canvases centered, scrollable horizontally when panels squeeze space */}
      <div
        className="min-w-full min-h-full flex items-end justify-center pb-10 pt-6"
        style={{ gap }}
      >
        {canvases.map((canvas) => (
          <div key={canvas.label} className="flex flex-col items-center gap-1.5">
            {/* Format label above canvas */}
            {canvases.length > 1 && (
              <span className="text-[10px] font-medium text-muted-foreground/50 uppercase tracking-wider">
                {canvas.label}
              </span>
            )}
            {/* Scaled canvas with shadow */}
            <div
              style={{
                width: canvas.w * uniformScale,
                height: canvas.h * uniformScale,
                boxShadow: '0 2px 20px rgba(0,0,0,0.08), 0 8px 40px rgba(0,0,0,0.06)',
                borderRadius: 6,
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: canvas.w,
                  height: canvas.h,
                  transform: `scale(${uniformScale})`,
                  transformOrigin: 'top left',
                }}
              >
                <CanvasPreview
                  width={canvas.w}
                  height={canvas.h}
                  nativeWidth={width}
                  nativeHeight={height}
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
        ))}
      </div>
    </div>
  )
}
