'use client'

import React, { useRef, useState, useEffect, useCallback } from 'react'
import { Stage, Layer, Image as KonvaImage, Text, Rect, Transformer, Label, Tag } from 'react-konva'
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
  isLiveTextMode: boolean
}

/** Map CSS font-weight strings to Konva fontStyle values.
 *  Konva accepts numeric weights ('500', '600') in fontStyle — they pass through
 *  to ctx.font which the browser Canvas API interprets correctly. */
function toKonvaFontStyle(weight?: string): string {
  if (!weight) return 'normal'
  const w = weight.toLowerCase()
  // Pass numeric weights directly (500, 600, 700, 800)
  if (/^\d{3}$/.test(w)) return w
  if (w === 'bold') return '700'
  return 'normal'
}

/** Map template font family names to self-hosted carousel font families.
 *  We self-host the exact same .ttf files from the VPS so Konva text wrapping
 *  matches ComfyUI pixel-for-pixel. */
function toCarouselFontFamily(family?: string): string {
  if (!family) return 'Montserrat Carousel'
  if (family.toLowerCase().includes('saira')) return 'Saira SemiCondensed Carousel'
  if (family.toLowerCase().includes('montserrat')) return 'Montserrat Carousel'
  return family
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

/** Compute label Y position — above the layer, or inside if near top/bottom edge */
function getLabelY(layerY: number, layerHeight: number, labelOffset: number): number {
  // If label would go above canvas, position inside the layer top
  if (layerY - labelOffset < 0) return layerY + 4
  // If layer is near bottom edge, position inside the layer top
  if (layerY + layerHeight > CANVAS_HEIGHT - 20) return layerY + 4
  return layerY - labelOffset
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
  isLiveTextMode,
}: KonvaCanvasProps) {
  const stageRef = useRef<Konva.Stage>(null)
  const transformerRef = useRef<Konva.Transformer>(null)
  const layerNodeRefs = useRef<Map<string, Konva.Node>>(new Map())

  const [bgImage] = useImage(imageUrl)
  const [hoveredLayer, setHoveredLayer] = useState<string | null>(null)
  const layers = getTemplateLayers(templateId)

  // Scale to fit container while maintaining aspect ratio
  const scaleX = containerWidth / CANVAS_WIDTH
  const scaleY = containerHeight / CANVAS_HEIGHT
  const scale = Math.min(scaleX, scaleY, 1) // never scale up beyond 1:1

  const stageWidth = CANVAS_WIDTH * scale
  const stageHeight = CANVAS_HEIGHT * scale

  // Label offset in canvas coordinates (compensated for scale)
  const labelOffset = 24 / scale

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

  const handleMouseEnter = useCallback((layerName: string) => {
    setHoveredLayer(layerName)
    const stage = stageRef.current
    if (stage) stage.container().style.cursor = 'move'
  }, [])

  const handleMouseLeave = useCallback(() => {
    setHoveredLayer(null)
    const stage = stageRef.current
    if (stage) stage.container().style.cursor = 'default'
  }, [])

  /** Render outline rect + label for a layer */
  function renderLayerChrome(
    def: TemplateLayerDef,
    resolved: ReturnType<typeof resolveLayer>,
    isSelected: boolean,
    isHovered: boolean,
  ) {
    const labelY = getLabelY(resolved.y, resolved.height, labelOffset)
    const labelOpacity = isSelected ? 1 : isHovered ? 0.9 : 0.6

    return (
      <React.Fragment key={`chrome-${def.name}`}>
        {/* Always-visible outline */}
        <Rect
          x={resolved.x}
          y={resolved.y}
          width={resolved.width}
          height={resolved.height}
          stroke={
            isSelected
              ? '#007367'
              : isHovered
                ? 'rgba(0,115,103,0.5)'
                : 'rgba(0,115,103,0.15)'
          }
          strokeWidth={isSelected ? 2 : 1}
          dash={isSelected ? undefined : [6, 3]}
          fill={
            isSelected
              ? 'rgba(0,115,103,0.08)'
              : isHovered
                ? 'rgba(0,115,103,0.04)'
                : undefined
          }
          listening={false}
        />
        {/* Layer name label */}
        <Label
          x={resolved.x}
          y={labelY}
          opacity={labelOpacity}
          scaleX={1 / scale}
          scaleY={1 / scale}
          listening={false}
        >
          <Tag
            fill={isSelected ? '#007367' : 'rgba(0,115,103,0.75)'}
            cornerRadius={3}
          />
          <Text
            text={def.name}
            fontSize={11}
            fontFamily="Inter"
            fontStyle={isSelected ? 'bold' : 'normal'}
            fill="#fff"
            padding={3}
          />
        </Label>
      </React.Fragment>
    )
  }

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
              const isHovered = hoveredLayer === def.name

              if (def.type === 'text' && def.contentKey) {
                const text = slideContent[def.contentKey] ?? ''
                // In live text mode: render visible text with actual colors/fonts
                // In baked mode: transparent text for hit detection only
                const textFill = isLiveTextMode ? (def.defaultColor ?? '#FFFFFF') : 'transparent'
                const fontStyle = isLiveTextMode ? toKonvaFontStyle(def.defaultFontWeight) : 'normal'
                const fontFamily = isLiveTextMode ? toCarouselFontFamily(def.defaultFontFamily) : (def.defaultFontFamily ?? 'Inter')
                const lineHeight = isLiveTextMode && def.defaultLineHeight ? def.defaultLineHeight : undefined

                return (
                  <React.Fragment key={def.name}>
                    {/* Always-visible outline + label */}
                    {renderLayerChrome(def, resolved, isSelected, isHovered)}
                    <Text
                      ref={(node) => registerRef(def.name, node)}
                      x={resolved.x}
                      y={resolved.y}
                      width={resolved.width}
                      height={resolved.height}
                      text={text}
                      fontSize={resolved.fontSize ?? 48}
                      fontFamily={fontFamily}
                      fontStyle={fontStyle}
                      fill={textFill}
                      opacity={1}
                      align={def.defaultTextAlign ?? 'left'}
                      verticalAlign="top"
                      lineHeight={lineHeight}
                      draggable
                      onClick={() => onLayerSelect(def.name)}
                      onTap={() => onLayerSelect(def.name)}
                      onDragEnd={(e) => handleDragEnd(def.name, e)}
                      onTransformEnd={(e) => handleTransformEnd(def.name, e)}
                      onMouseEnter={() => handleMouseEnter(def.name)}
                      onMouseLeave={handleMouseLeave}
                    />
                  </React.Fragment>
                )
              }

              if (def.type === 'image' && def.imageSource === 'input') {
                return null
              }

              // Shape layers
              if (def.type === 'shape') {
                return (
                  <React.Fragment key={def.name}>
                    {renderLayerChrome(def, resolved, isSelected, isHovered)}
                    <Rect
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
                      onMouseEnter={() => handleMouseEnter(def.name)}
                      onMouseLeave={handleMouseLeave}
                    />
                  </React.Fragment>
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
