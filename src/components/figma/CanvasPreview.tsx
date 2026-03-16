'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { Layer } from '@/lib/figma/types'

interface CanvasPreviewProps {
  width: number
  height: number
  layers: Layer[]
  selectedLayerId: string | null
  onSelectLayer: (id: string | null) => void
  onUpdateLayer?: (id: string, updates: Partial<Layer>) => void
  previewUrl?: string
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

  const maxWidth = 500
  const maxHeight = 700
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
        return { stroke: '#007367' }
      case 'image':
        return { stroke: '#16a34a' }
      case 'decorative':
      default:
        return { stroke: '#9CA3AF' }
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
    if (layer.locked) return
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

  // Escape key deselects the current layer
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedLayerId) {
        onSelectLayer(null)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [selectedLayerId, onSelectLayer])

  return (
    <div className="flex-1 flex items-center justify-center p-6 bg-muted rounded-xl border border">
      <div
        className="relative overflow-hidden rounded-lg border border transition-all duration-300"
        onClick={() => onSelectLayer(null)}
        style={{
          width: scaledWidth,
          height: scaledHeight,
          ...bgStyle,
        }}
      >
        {layers.map((layer, layerIndex) => {
          if (layer.visible === false) return null

          const colors = getLayerColor(layer)
          const isSelected = layer.id === selectedLayerId
          const isBeingDragged = isDragging && dragLayerIdRef.current === layer.id
          const isLocked = layer.locked === true
          const isTextEdited = layer.type === 'text' && layer.textContent !== layer.name

          // Large decorative/image layers (>50% of canvas area) pass through clicks
          // so they don't block text layers. Small decorative layers (lines, shapes)
          // remain interactive for click-to-select and drag.
          const layerArea = layer.width * layer.height
          const canvasArea = width * height
          const isLargeBackground = layer.type !== 'text' && !layer.requiresInput && layerArea > canvasArea * 0.5

          const cursor = isLocked
            ? 'default'
            : onUpdateLayer
              ? (isBeingDragged ? 'grabbing' : 'grab')
              : 'pointer'

          return (
            <div
              key={layer.id}
              onMouseDown={(e) => handleMouseDown(e, layer)}
              onClick={(e) => {
                e.stopPropagation()
                if (!onUpdateLayer) onSelectLayer(layer.id)
              }}
              className="absolute"
              style={{
                left: layer.x * scale,
                top: layer.y * scale,
                width: layer.width * scale,
                height: layer.height * scale,
                border: isSelected ? `2px solid ${colors.stroke}` : 'none',
                borderRadius: layer.borderRadius ? layer.borderRadius * scale : (isSelected ? 4 : 0),
                opacity: layer.opacity,
                boxShadow: isSelected ? `0 0 0 2px ${colors.stroke}` : 'none',
                transform: layer.rotation ? `rotate(${layer.rotation}deg)` : undefined,
                zIndex: isSelected && !isLargeBackground ? 1000 : layerIndex + 1,
                cursor,
                transition: isBeingDragged ? 'none' : 'box-shadow 0.15s',
                userSelect: 'none',
                // Large background layers pass clicks through to layers below
                pointerEvents: isLargeBackground ? 'none' : 'auto',
                // Fill color for decorative/shape layers (e.g. red banner background)
                backgroundColor: layer.fillColor || 'transparent',
              }}
            >
              {/* Asset image for non-text layers only (images, decorative logos, etc.) */}
              {layer.assetUrl && layer.type !== 'text' && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={layer.assetUrl}
                  alt={layer.name}
                  draggable={false}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'fill',
                    pointerEvents: 'none',
                  }}
                />
              )}

              {/* Live editable text — always rendered for text layers */}
              {layer.type === 'text' && layer.textContent && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: layer.textAlign === 'center' ? 'center' : 'flex-start',
                    justifyContent: layer.textAlign === 'center' ? 'center' : layer.textAlign === 'right' ? 'flex-end' : 'flex-start',
                    fontFamily: normalizeFont(layer.fontFamily || 'Inter'),
                    fontWeight: layer.fontWeight || 400,
                    fontSize: `${(layer.fontSize || 16) * scale}px`,
                    lineHeight: layer.lineHeight
                      ? (layer.lineHeight > 5 ? `${layer.lineHeight * scale}px` : layer.lineHeight)
                      : 1.2,
                    letterSpacing: layer.letterSpacing ? `${layer.letterSpacing * scale}px` : undefined,
                    textAlign: layer.textAlign || 'left',
                    color: layer.textColor || '#111827',
                    overflow: 'visible',
                    pointerEvents: 'none',
                    wordBreak: 'break-word',
                    whiteSpace: 'pre-wrap',
                  }}
                >
                  {layer.textContent}
                </div>
              )}

              {/* Selection label */}
              {isSelected && (
                <span
                  className="absolute -top-5 left-0 text-[10px] font-medium px-1.5 py-0.5 rounded whitespace-nowrap text-white"
                  style={{ backgroundColor: colors.stroke }}
                >
                  {layer.name?.slice(0, 20)}
                  {isLocked && ' (locked)'}
                </span>
              )}

              {/* Input indicator — only when selected */}
              {layer.requiresInput && isSelected && (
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
