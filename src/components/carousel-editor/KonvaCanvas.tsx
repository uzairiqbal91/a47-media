'use client'

import React, { useRef, useState, useEffect, useCallback } from 'react'
import { Stage, Layer, Image as KonvaImage, Text, Rect, Transformer } from 'react-konva'
import type Konva from 'konva'
import { CANVAS_WIDTH, CANVAS_HEIGHT, getTemplateLayers } from '@/lib/carousel/template-layers'
import type { TemplateLayerDef } from '@/lib/carousel/template-layers'
import type { SlideLayerOverride } from '@/types/database'

interface KonvaCanvasProps {
  imageUrl: string
  templateId: string
  slideContent: Record<string, string>
  layerOverrides: Record<string, SlideLayerOverride> | undefined
  containerWidth: number
  containerHeight: number
  onLayerChange: (layerName: string, override: SlideLayerOverride) => void
  onLayerSelect: (layerName: string | null) => void
  selectedLayer: string | null
}

/** Hook to load an image for Konva */
function useImage(src: string): [HTMLImageElement | undefined, 'loading' | 'loaded' | 'error'] {
  const [image, setImage] = useState<HTMLImageElement | undefined>()
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading')

  useEffect(() => {
    if (!src) return
    setStatus('loading')
    const img = new window.Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      setImage(img)
      setStatus('loaded')
    }
    img.onerror = () => setStatus('error')
    img.src = src
    return () => {
      img.onload = null
      img.onerror = null
    }
  }, [src])

  return [image, status]
}

/** Resolve a layer's effective position/size by merging defaults with overrides */
function resolveLayer(def: TemplateLayerDef, override?: SlideLayerOverride) {
  return {
    x: override?.x ?? def.defaultPosition.x,
    y: override?.y ?? def.defaultPosition.y,
    width: override?.width ?? def.defaultSize.width,
    height: override?.height ?? def.defaultSize.height,
    fontSize: override?.fontSize ?? def.defaultFontSize,
    opacity: override?.opacity ?? def.defaultOpacity ?? 1,
  }
}

export function KonvaCanvas({
  imageUrl,
  templateId,
  slideContent,
  layerOverrides,
  containerWidth,
  containerHeight,
  onLayerChange,
  onLayerSelect,
  selectedLayer,
}: KonvaCanvasProps) {
  const stageRef = useRef<Konva.Stage>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const layerNodeRefs = useRef<Map<string, Konva.Node>>(new Map())

  const [bgImage] = useImage(imageUrl)
  const layers = getTemplateLayers(templateId)

  // Scale to fit container while maintaining aspect ratio
  const scaleX = containerWidth / CANVAS_WIDTH
  const scaleY = containerHeight / CANVAS_HEIGHT
  const scale = Math.min(scaleX, scaleY, 1) // never scale up beyond 1:1

  const stageWidth = CANVAS_WIDTH * scale
  const stageHeight = CANVAS_HEIGHT * scale

  // Attach transformer to selected node
  useEffect(() => {
    const tr = transformerRef.current
    if (!tr) return

    if (selectedLayer) {
      const node = layerNodeRefs.current.get(selectedLayer)
      if (node) {
        tr.nodes([node])
        tr.getLayer()?.batchDraw()
        return
      }
    }
    tr.nodes([])
    tr.getLayer()?.batchDraw()
  }, [selectedLayer])

  const handleDragEnd = useCallback((layerName: string, e: Konva.KonvaEventObject<DragEvent>) => {
    const node = e.target
    onLayerChange(layerName, {
      x: Math.round(node.x()),
      y: Math.round(node.y()),
    })
  }, [onLayerChange])

  const handleTransformEnd = useCallback((layerName: string, e: Konva.KonvaEventObject<Event>) => {
    const node = e.target
    const scaleNodeX = node.scaleX()
    const scaleNodeY = node.scaleY()

    // Reset scale, bake into width/height (critical Konva pattern)
    node.scaleX(1)
    node.scaleY(1)

    onLayerChange(layerName, {
      x: Math.round(node.x()),
      y: Math.round(node.y()),
      width: Math.round(Math.max(5, node.width() * scaleNodeX)),
      height: Math.round(Math.max(5, node.height() * scaleNodeY)),
    })
  }, [onLayerChange])

  const handleStageClick = useCallback((e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    // Click on empty space deselects
    if (e.target === e.target.getStage()) {
      onLayerSelect(null)
    }
  }, [onLayerSelect])

  const registerRef = useCallback((name: string, node: Konva.Node | null) => {
    if (node) {
      layerNodeRefs.current.set(name, node)
    } else {
      layerNodeRefs.current.delete(name)
    }
  }, [])

  return (
    <div
      className="flex items-center justify-center"
      style={{ width: containerWidth, height: containerHeight }}
    >
      <Stage
        ref={stageRef}
        width={stageWidth}
        height={stageHeight}
        scaleX={scale}
        scaleY={scale}
        onClick={handleStageClick}
        onTap={handleStageClick}
        style={{ background: '#1a1a2e', borderRadius: 8, overflow: 'hidden' }}
      >
        {/* Background layer (non-interactive) */}
        <Layer>
          {bgImage && (
            <KonvaImage
              image={bgImage}
              x={0}
              y={0}
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              listening={false}
            />
          )}
        </Layer>

        {/* Interactive layers */}
        <Layer>
          {layers
            .filter(def => def.editable)
            .sort((a, b) => a.zIndex - b.zIndex)
            .map(def => {
              const resolved = resolveLayer(def, layerOverrides?.[def.name])
              const isSelected = selectedLayer === def.name

              if (def.type === 'text' && def.contentKey) {
                const text = slideContent[def.contentKey] ?? ''
                // Text is already rendered in the background image.
                // Konva layer is a transparent hit area for drag/resize,
                // with a dashed outline when selected.
                return (
                  <React.Fragment key={def.name}>
                    {/* Invisible text for hit detection + sizing */}
                    <Text
                      ref={(node) => registerRef(def.name, node)}
                      x={resolved.x}
                      y={resolved.y}
                      width={resolved.width}
                      height={resolved.height}
                      text={text}
                      fontSize={resolved.fontSize ?? 48}
                      fontFamily={def.defaultFontFamily ?? 'Inter'}
                      fill="transparent"
                      opacity={1}
                      align={def.defaultTextAlign ?? 'left'}
                      verticalAlign="top"
                      draggable
                      onClick={() => onLayerSelect(def.name)}
                      onTap={() => onLayerSelect(def.name)}
                      onDragEnd={(e) => handleDragEnd(def.name, e)}
                      onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                    />
                    {/* Dashed outline when selected */}
                    {isSelected && (
                      <Rect
                        x={resolved.x}
                        y={resolved.y}
                        width={resolved.width}
                        height={resolved.height}
                        stroke="#007367"
                        strokeWidth={2}
                        dash={[8, 4]}
                        fill="rgba(0, 115, 103, 0.08)"
                        listening={false}
                      />
                    )}
                  </React.Fragment>
                )
              }

              if (def.type === 'image' && def.imageSource === 'input') {
                // Image layers are shown via the background — skip to avoid double rendering
                return null
              }

              // Shape layers (gradients, overlays) — show as semi-transparent rect
              if (def.type === 'shape') {
                return (
                  <Rect
                    key={def.name}
                    ref={(node) => registerRef(def.name, node)}
                    x={resolved.x}
                    y={resolved.y}
                    width={resolved.width}
                    height={resolved.height}
                    opacity={resolved.opacity}
                    fill="transparent"
                    draggable
                    onClick={() => onLayerSelect(def.name)}
                    onTap={() => onLayerSelect(def.name)}
                    onDragEnd={(e) => handleDragEnd(def.name, e)}
                    onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                  />
                )
              }

              return null
            })}

          {/* Single transformer for selected node */}
          <Transformer
            ref={transformerRef}
            rotateEnabled={false}
            borderStroke="#007367"
            anchorStroke="#007367"
            anchorFill="#fff"
            anchorSize={10}
            anchorCornerRadius={2}
            boundBoxFunc={(_, newBox) => {
              // Minimum size constraint
              const minSize = 20
              if (newBox.width < minSize) newBox.width = minSize
              if (newBox.height < minSize) newBox.height = minSize
              return newBox
            }}
          />
        </Layer>
      </Stage>
    </div>
  )
}
