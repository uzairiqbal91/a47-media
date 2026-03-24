/**
 * Pre-processes Figma plugin JSON to flatten nested frames into top-level children
 * with absolute coordinates. This fixes the VPS issue where nested frame children
 * get relative coordinates instead of absolute ones.
 *
 * Example: Frame 1 at (60, 933) contains "BREAKING NEWS" text at relative (10, 6).
 * After flattening:
 *   - Frame 1 becomes a decorative rectangle at (60, 933) with its fill color
 *   - "BREAKING NEWS" text moves to absolute position (70, 939)
 */

interface PluginChild {
  name: string
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  fills?: any[]
  children?: PluginChild[]
  [key: string]: any
}

interface PluginFrame {
  name: string
  id: string
  type: string
  width: number
  height: number
  background?: any[]
  children: PluginChild[]
  framePreview?: string
  [key: string]: any
}

interface PluginJson {
  plugin_version?: string
  export_date?: string
  source_file?: string
  pages: {
    name: string
    id: string
    frames: PluginFrame[]
  }[]
}

function rgbaToHex(color: { r: number; g: number; b: number; a?: number }): string {
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

function flattenChildren(
  children: PluginChild[],
  parentX: number,
  parentY: number,
  /** Clip bounds inherited from a parent FRAME with clipsContent */
  inheritedClipBounds?: { x: number; y: number; width: number; height: number },
): PluginChild[] {
  const result: PluginChild[] = []

  for (const child of children) {
    let absX = parentX + child.x
    let absY = parentY + child.y

    // Handle relativeTransform with Y-flip (e.g. gradient overlay flipped vertically)
    // Transform [[1,0,x],[0,-1,y]] means y-flip: actual render position = y - height
    const rt = child.relativeTransform
    if (rt && Array.isArray(rt) && rt[1]?.[1] === -1) {
      absY = parentY + child.y - child.height
    }

    // Determine clip bounds: if this child is inside a clipping container, inherit the bounds.
    // Layers will carry _clipBounds so the renderer can clip them to the container.
    const clipBounds = inheritedClipBounds

    if (child.type === 'FRAME' && child.children && child.children.length > 0) {
      // If this frame clips its children, pass its bounds as clip bounds to children
      const frameClipBounds = child.clipsContent
        ? { x: absX, y: absY, width: child.width, height: child.height }
        : clipBounds
      // This is a nested frame (like the red banner "Frame 1" or button "Frame 2")
      const solidFill = child.fills?.find(
        (f: any) => f.type === 'SOLID' && f.color
      )
      const hasGradientFill = child.fills?.some(
        (f: any) => f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL' || f.type === 'GRADIENT_ANGULAR'
      )
      const hasVisibleFill = !!solidFill || hasGradientFill

      if (hasVisibleFill) {
        const fillHex = solidFill ? rgbaToHex(solidFill.color) : undefined

        // If frame has a single TEXT child and a solid fill, merge into one text layer with background color
        const textChildren = child.children.filter((c: any) => c.type === 'TEXT')
        if (solidFill && textChildren.length === 1 && child.children.length === 1) {
          const textChild = textChildren[0]
          // Merge: use parent frame's position/size, child's text properties
          result.push({
            ...textChild,
            name: textChild.name || child.name,
            id: textChild.id,
            x: absX,
            y: absY,
            width: child.width,
            height: child.height,
            // Carry the fill color so it renders as background (both formats for VPS + internal)
            fill_color: fillHex,
            _fillColor: fillHex,
            // Carry corner radius from parent frame
            cornerRadius: child.cornerRadius,
            border_radius: child.cornerRadius || undefined,
            // Keep the frame's preview since it shows text + background together
            layerPreview: child.layerPreview,
            exportedImage: child.exportedImage,
          })
        } else {
          // Multiple children, gradient fill, or non-text: emit frame as rectangle + flatten children
          result.push({
            name: child.name,
            id: child.id,
            type: 'RECTANGLE',
            x: absX,
            y: absY,
            width: child.width,
            height: child.height,
            fills: child.fills,
            visible: child.visible !== false,
            opacity: child.opacity ?? 1,
            rotation: child.rotation ?? 0,
            cornerRadius: child.cornerRadius,
            border_radius: child.cornerRadius || undefined,
            strokes: child.strokes,
            strokeWeight: child.strokeWeight,
            layerPreview: child.layerPreview,
            exportedImage: child.exportedImage,
            _flattenedFrame: true,
            fill_color: fillHex,
            _fillColor: fillHex,
          })
          const flatChildren = flattenChildren(child.children, absX, absY, frameClipBounds)
          result.push(...flatChildren)
        }
      } else if (child.layerPreview || child.exportedImage) {
        // Frame without fill but with a preview image.
        // Check if children are mixed types (image + vector/shape) — if so, split
        // them into separate layers so they can be moved independently in the editor.
        // Pure composites like logos (all vectors, no images) stay as-is.
        const hasTextChild = child.children.some((c: any) => c.type === 'TEXT')
        const hasImageChild = child.children.some((c: any) =>
          c.fills?.some((f: any) => f.type === 'IMAGE')
        )
        const hasVectorOrShape = child.children.some((c: any) =>
          c.type === 'VECTOR' || c.type === 'ELLIPSE' || c.type === 'STAR' || c.type === 'POLYGON' ||
          c.type === 'BOOLEAN_OPERATION' ||
          (c.type === 'RECTANGLE' && c.fills?.some((f: any) => f.type === 'SOLID') && !c.fills?.some((f: any) => f.type === 'IMAGE'))
        )

        if (hasTextChild || (hasImageChild && hasVectorOrShape)) {
          // Mixed content (image + vector, or has text) — flatten to separate layers
          const flatChildren = flattenChildren(child.children, absX, absY, frameClipBounds)
          result.push(...flatChildren)
        } else {
          // Pure composite (all vectors = logo, or single image) — keep as-is
          result.push({
            ...child,
            x: absX,
            y: absY,
            ...(frameClipBounds ? { _clipBounds: frameClipBounds } : {}),
          })
        }
      } else {
        // Frame without fill or preview — just flatten children
        const flatChildren = flattenChildren(child.children, absX, absY, frameClipBounds)
        result.push(...flatChildren)
      }
    } else if (child.type === 'GROUP' && child.children && child.children.length > 0) {
      if (child.exportedImage || child.layerPreview) {
        // Group has a pre-rendered image. Check if it contains mixed types
        // (image + vector/shape) — split them so each is an independent layer.
        const hasImageChild = child.children.some((c: any) =>
          c.fills?.some((f: any) => f.type === 'IMAGE')
        )
        const hasVectorOrShape = child.children.some((c: any) =>
          c.type === 'VECTOR' || c.type === 'ELLIPSE' || c.type === 'STAR' || c.type === 'POLYGON' ||
          c.type === 'BOOLEAN_OPERATION' || c.type === 'TEXT' ||
          (c.type === 'RECTANGLE' && c.fills?.some((f: any) => f.type === 'SOLID') && !c.fills?.some((f: any) => f.type === 'IMAGE'))
        )

        if (hasImageChild && hasVectorOrShape) {
          // Mixed content — flatten children into separate layers
          const flatChildren = flattenChildren(child.children, absX, absY, clipBounds)
          result.push(...flatChildren)
        } else {
          // Pure composite (all same type) — keep as single layer
          const { children: _stripped, ...rest } = child
          result.push({
            ...rest,
            type: 'RECTANGLE',
            x: absX,
            y: absY,
            ...(clipBounds ? { _clipBounds: clipBounds } : {}),
          })
        }
      } else {
        // Group without exported image — flatten children only
        const flatChildren = flattenChildren(child.children, absX, absY, clipBounds)
        result.push(...flatChildren)
      }
    } else if (child.type === 'LINE') {
      // Convert LINE to a thin RECTANGLE so VPS can handle it
      // Lines have strokes instead of fills, and height=0
      const stroke = child.strokes?.find((s: any) => s.type === 'SOLID' && s.color)
      const strokeWeight = child.strokeWeight || 1
      const fillHex = stroke ? rgbaToHex(stroke.color) : '#000000'
      result.push({
        ...child,
        type: 'RECTANGLE',
        x: absX,
        y: absY - Math.floor(strokeWeight / 2),
        height: strokeWeight,
        fills: stroke ? [{ type: 'SOLID', color: stroke.color, opacity: stroke.opacity ?? 1 }] : [],
        _fillColor: fillHex,
        _convertedLine: true,
        ...(clipBounds ? { _clipBounds: clipBounds } : {}),
      })
    } else {
      // Regular layer (TEXT, RECTANGLE, VECTOR, etc.) — just update coordinates
      const updated: PluginChild = {
        ...child,
        x: absX,
        y: absY,
      }
      // Extract fill color for solid-fill shapes (rectangles, vectors)
      if (child.type !== 'TEXT' && child.fills && child.fills.length > 0) {
        const solidFill = child.fills.find((f: any) => f.type === 'SOLID' && f.color)
        if (solidFill) {
          updated._fillColor = rgbaToHex(solidFill.color)
        }
      }
      // Carry clip bounds from parent clipping container
      if (clipBounds) {
        updated._clipBounds = clipBounds
      }
      result.push(updated)
    }
  }

  return result
}

export interface FlattenResult {
  pluginJson: PluginJson
  /** Map of layer ID → background fill color (hex) for merged text+frame layers */
  fillColorMap: Record<string, string>
  /** Map of layer ID → border radius (px) for flattened frames with corner radius */
  borderRadiusMap: Record<string, number>
}

/**
 * Flatten nested frames in Figma plugin JSON so all children have
 * absolute coordinates relative to the top-level frame.
 * Also returns fillColorMap and borderRadiusMap for post-processing.
 */
export function flattenPluginJson(pluginJson: PluginJson): FlattenResult {
  const fillColorMap: Record<string, string> = {}
  const borderRadiusMap: Record<string, number> = {}

  if (!pluginJson?.pages) return { pluginJson, fillColorMap, borderRadiusMap }

  const result: PluginJson = {
    ...pluginJson,
    pages: pluginJson.pages.map(page => ({
      ...page,
      frames: page.frames.map(frame => {
        const flatChildren = flattenChildren(frame.children, 0, 0)
        console.log(
          `[flattenPluginJson] Frame "${frame.name}": ${frame.children.length} children → ${flatChildren.length} flattened layers`
        )
        for (const child of flatChildren) {
          console.log(
            `  [flatten] "${child.name}" type=${child.type} pos=(${child.x}, ${child.y}) size=${child.width}x${child.height}${child._fillColor ? ` fillColor=${child._fillColor}` : ''}${child.cornerRadius ? ` cornerRadius=${child.cornerRadius}` : ''}${child._clipBounds ? ` clipBounds=(${child._clipBounds.x},${child._clipBounds.y},${child._clipBounds.width}x${child._clipBounds.height})` : ''}`
          )
          if (child._fillColor) {
            fillColorMap[child.id] = child._fillColor
          }
          if (child.cornerRadius) {
            borderRadiusMap[child.id] = child.cornerRadius
          }
        }
        return {
          ...frame,
          children: flatChildren,
        }
      }),
    })),
  }

  return { pluginJson: result, fillColorMap, borderRadiusMap }
}
