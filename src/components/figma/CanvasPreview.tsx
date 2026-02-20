'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Layer } from '@/lib/figma/types'

interface CanvasPreviewProps {
  width: number
  height: number
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string) => void
  onUpdateLayer?: (id: string, updates: Partial<Layer>) => void
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
}

export function CanvasPreview({
  width,
  height,
  layers,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer,
  background,
}: CanvasPreviewProps) {
  const normalizeFont = useCallback((name: string) => {
    return name.replace(/([a-z])([A-Z])/g, '$1 $2')
  }, [])

  // Dynamically load Google Fonts used by text layers
  useEffect(() => {
    const fontFamilies = Array.from(new Set(
      layers
        .filter(l => l.type === 'text' && l.fontFamily)
        .map(l => {
          const family = normalizeFont(l.fontFamily!).replace(/\s+/g, '+')
          const weight = l.fontWeight || 400
          return `family=${family}:wght@${weight}`
        })
    ))
    if (fontFamilies.length === 0) return

    const linkId = 'figma-google-fonts'
    const existing = document.getElementById(linkId)
    const href = `https://fonts.googleapis.com/css2?${fontFamilies.join('&')}&display=swap`

    if (existing) {
      if (existing.getAttribute('href') === href) return
      existing.remove()
    }

    const link = document.createElement('link')
    link.id = linkId
    link.rel = 'stylesheet'
    link.href = href
    document.head.appendChild(link)
  }, [layers, normalizeFont])

  const maxWidth = 800
  const maxHeight = 600
  const scale = Math.min(maxWidth / width, maxHeight / height, 1)
  const scaledWidth = width * scale
  const scaledHeight = height * scale

  // Drag state
  const [isDragging, setIsDragging] = useState(false)
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; layerX: number; layerY: number } | null>(null)
  const dragLayerIdRef = useRef<string | null>(null)
  const dragDistanceRef = useRef(0)

  const getLayerColor = (layer: Layer) => {
    switch (layer.type) {
      case 'text':
        return { fill: 'rgba(0, 115, 103, 0.12)', stroke: '#007367' }
      case 'image':
        return { fill: 'rgba(34, 197, 94, 0.12)', stroke: '#16a34a' }
      case 'decorative':
        return { fill: 'rgba(107, 114, 128, 0.1)', stroke: '#9CA3AF' }
    }
  }

  const bgStyle: React.CSSProperties = {}
  if (background?.type === 'solid' && background.color) {
    bgStyle.backgroundColor = background.color
  } else if (background?.type === 'gradient' && background.stops) {
    const stopStrings = background.stops.map(s => `${s.color} ${s.position * 100}%`)
    bgStyle.background = `linear-gradient(180deg, ${stopStrings.join(', ')})`
  } else {
    bgStyle.backgroundColor = '#F3F4F6'
  }

  // Drag handlers
  const handleMouseDown = useCallback((e: React.MouseEvent, layer: Layer) => {
    if (!onUpdateLayer) return
    e.preventDefault()
    e.stopPropagation()

    onSelectLayer(layer.id)
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      layerX: layer.x,
      layerY: layer.y,
    }
    dragLayerIdRef.current = layer.id
    dragDistanceRef.current = 0
    setIsDragging(true)
  }, [onSelectLayer, onUpdateLayer])

  useEffect(() => {
    if (!isDragging || !onUpdateLayer) return

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current || !dragLayerIdRef.current) return

      const deltaX = e.clientX - dragStartRef.current.mouseX
      const deltaY = e.clientY - dragStartRef.current.mouseY
      dragDistanceRef.current = Math.max(dragDistanceRef.current, Math.abs(deltaX) + Math.abs(deltaY))

      if (dragDistanceRef.current < 3) return

      const newX = Math.round(dragStartRef.current.layerX + deltaX / scale)
      const newY = Math.round(dragStartRef.current.layerY + deltaY / scale)
      onUpdateLayer(dragLayerIdRef.current, { x: newX, y: newY })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      dragStartRef.current = null
      dragLayerIdRef.current = null
    }

    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleMouseUp)

    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
    }
  }, [isDragging, scale, onUpdateLayer])

  return (
    <div className="flex-1 flex items-center justify-center p-6 bg-neutral-100 rounded-xl border border-neutral-200">
      <div
        className="relative overflow-hidden rounded-lg border border-neutral-300 transition-all duration-300"
        style={{
          width: scaledWidth,
          height: scaledHeight,
          ...bgStyle,
        }}
      >
        {layers.map((layer) => {
          const colors = getLayerColor(layer)
          const isSelected = layer.id === selectedLayerId
          const isBeingDragged = isDragging && dragLayerIdRef.current === layer.id

          return (
            <div
              key={layer.id}
              onMouseDown={(e) => handleMouseDown(e, layer)}
              onClick={() => {
                if (!onUpdateLayer) onSelectLayer(layer.id)
              }}
              className="absolute transition-all duration-150"
              style={{
                left: layer.x * scale,
                top: layer.y * scale,
                width: layer.width * scale,
                height: layer.height * scale,
                backgroundColor: layer.assetUrl ? 'transparent' : colors.fill,
                border: isSelected ? `2px solid ${colors.stroke}` : layer.assetUrl ? 'none' : `2px solid ${colors.stroke}`,
                borderRadius: 4,
                opacity: layer.opacity,
                boxShadow: isSelected ? `0 0 0 2px ${colors.stroke}` : 'none',
                transform: (layer.rotation && !layer.assetUrl) ? `rotate(${layer.rotation}deg)` : undefined,
                zIndex: 'auto',
                cursor: onUpdateLayer ? (isBeingDragged ? 'grabbing' : 'grab') : 'pointer',
                transition: isBeingDragged ? 'none' : 'box-shadow 0.15s, border 0.15s',
                userSelect: 'none',
              }}
            >
              {layer.type === 'text' ? (
                layer.textContent ? (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      alignItems: 'center',
                      padding: `${2 * scale}px ${4 * scale}px`,
                      fontFamily: normalizeFont(layer.fontFamily || 'Inter'),
                      fontWeight: layer.fontWeight || 400,
                      fontSize: `${(layer.fontSize || 16) * scale}px`,
                      lineHeight: 1.2,
                      color: layer.textColor || '#111827',
                      overflow: 'hidden',
                      pointerEvents: 'none',
                      wordBreak: 'break-word',
                    }}
                  >
                    {layer.textContent}
                  </div>
                ) : null
              ) : layer.assetUrl ? (
                <img
                  src={layer.assetUrl}
                  alt={layer.name}
                  draggable={false}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'fill',
                    pointerEvents: 'none',
                  }}
                />
              ) : null}
              {isSelected && (
                <span
                  className="absolute -top-5 left-0 text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap text-white"
                  style={{ backgroundColor: colors.stroke }}
                >
                  {layer.name}
                </span>
              )}
              {layer.requiresInput && (
                <span
                  className="absolute -top-5 right-0 text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap flex items-center gap-0.5 bg-primary text-white"
                >
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                    <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                  </svg>
                  {layer.inputName || 'input'}
                </span>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
