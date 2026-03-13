import type { DraftFigmaTemplate, Layer, LayerType } from './types'

/**
 * Parse an SVG string (exported from Figma) into a DraftFigmaTemplate.
 * Runs client-side using DOMParser.
 */
export function parseSvgToTemplate(
  svgString: string,
  templateName: string
): { template: DraftFigmaTemplate; images: { layerId: string; dataUri: string }[] } {
  const parser = new DOMParser()
  const doc = parser.parseFromString(svgString, 'image/svg+xml')

  // Check for parse errors
  const parseError = doc.querySelector('parsererror')
  if (parseError) {
    throw new Error('Invalid SVG file: ' + parseError.textContent?.slice(0, 200))
  }

  const svgEl = doc.documentElement
  const width = parseFloat(svgEl.getAttribute('width') || '0') || parseViewBoxDim(svgEl, 'width')
  const height = parseFloat(svgEl.getAttribute('height') || '0') || parseViewBoxDim(svgEl, 'height')

  if (!width || !height) {
    throw new Error('SVG has no width/height or viewBox')
  }

  // Build pattern-to-image map from <defs>
  const patternImageMap = buildPatternImageMap(doc)

  // Find the main content group (first <g> child) or use root children
  const mainGroup = svgEl.querySelector(':scope > g') || svgEl
  const offsetX = mainGroup === svgEl ? 0 : parseTranslateX(mainGroup)
  const offsetY = mainGroup === svgEl ? 0 : parseTranslateY(mainGroup)

  const layers: Layer[] = []
  const images: { layerId: string; dataUri: string }[] = []
  let layerIndex = 0

  // Process children
  const children = mainGroup === svgEl
    ? Array.from(svgEl.children).filter(el => el.tagName !== 'defs' && el.tagName !== 'style')
    : Array.from(mainGroup.children)

  for (const child of children) {
    const result = classifyElement(child, patternImageMap, layerIndex, offsetX, offsetY)
    if (result) {
      layers.push(result.layer)
      if (result.imageData) {
        images.push({ layerId: result.layer.id, dataUri: result.imageData })
      }
      layerIndex++
    }
  }

  // Detect background from first large rect covering most of the canvas
  let background: DraftFigmaTemplate['background'] | undefined
  if (layers.length > 0) {
    const first = layers[0]
    if (
      first.type === 'decorative' &&
      first.fillColor &&
      first.width >= width * 0.9 &&
      first.height >= height * 0.9
    ) {
      background = { type: 'solid', color: first.fillColor }
      // Remove it from layers since it's now the background
      layers.shift()
    }
  }

  const template: DraftFigmaTemplate = {
    id: crypto.randomUUID(),
    name: templateName,
    width: Math.round(width),
    height: Math.round(height),
    background,
    layers,
  }

  return { template, images }
}

// --- Internal helpers ---

function parseViewBoxDim(svgEl: Element, dim: 'width' | 'height'): number {
  const vb = svgEl.getAttribute('viewBox')
  if (!vb) return 0
  const parts = vb.split(/[\s,]+/).map(Number)
  return dim === 'width' ? (parts[2] || 0) : (parts[3] || 0)
}

function parseTranslateX(el: Element): number {
  const t = el.getAttribute('transform') || ''
  const m = t.match(/translate\(\s*([-\d.]+)/)
  return m ? parseFloat(m[1]) : 0
}

function parseTranslateY(el: Element): number {
  const t = el.getAttribute('transform') || ''
  const m = t.match(/translate\(\s*[-\d.]+[\s,]+([-\d.]+)/)
  return m ? parseFloat(m[1]) : 0
}

/**
 * Build a map: pattern ID → { dataUri, width, height }
 * SVG images use fill="url(#patternN)" referencing <defs><pattern><image>
 */
function buildPatternImageMap(doc: Document): Map<string, { dataUri: string; width: number; height: number }> {
  const map = new Map<string, { dataUri: string; width: number; height: number }>()
  const patterns = doc.querySelectorAll('defs pattern')

  for (const pattern of Array.from(patterns)) {
    const id = pattern.getAttribute('id')
    if (!id) continue

    const img = pattern.querySelector('image')
    if (!img) continue

    const href = img.getAttribute('href') || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
    if (!href) continue

    const imgWidth = parseFloat(img.getAttribute('width') || '0')
    const imgHeight = parseFloat(img.getAttribute('height') || '0')

    map.set(id, { dataUri: href, width: imgWidth, height: imgHeight })
  }

  return map
}

interface ClassifyResult {
  layer: Layer
  imageData?: string
}

function classifyElement(
  el: Element,
  patternImageMap: Map<string, { dataUri: string; width: number; height: number }>,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult | null {
  const tag = el.tagName.toLowerCase()

  if (tag === 'rect') {
    return classifyRect(el, patternImageMap, index, parentOffsetX, parentOffsetY)
  }

  if (tag === 'path') {
    return classifyPath(el, index, parentOffsetX, parentOffsetY)
  }

  if (tag === 'text') {
    return classifyTextElement(el, index, parentOffsetX, parentOffsetY)
  }

  if (tag === 'image') {
    return classifyImageElement(el, index, parentOffsetX, parentOffsetY)
  }

  if (tag === 'g') {
    return classifyGroup(el, patternImageMap, index, parentOffsetX, parentOffsetY)
  }

  if (tag === 'circle' || tag === 'ellipse' || tag === 'polygon' || tag === 'line') {
    return classifySimpleShape(el, tag, index, parentOffsetX, parentOffsetY)
  }

  return null
}

function classifyRect(
  el: Element,
  patternImageMap: Map<string, { dataUri: string; width: number; height: number }>,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult | null {
  const x = parseFloat(el.getAttribute('x') || '0') + parentOffsetX
  const y = parseFloat(el.getAttribute('y') || '0') + parentOffsetY
  const w = parseFloat(el.getAttribute('width') || '0')
  const h = parseFloat(el.getAttribute('height') || '0')

  if (w === 0 || h === 0) return null

  const fill = el.getAttribute('fill') || ''
  const patternMatch = fill.match(/url\(#(.+?)\)/)

  if (patternMatch) {
    const patternId = patternMatch[1]
    const patternData = patternImageMap.get(patternId)

    if (patternData) {
      const isLargeImage = patternData.width > 200 || patternData.height > 200 || (w > 200 && h > 200)
      const layerType: LayerType = isLargeImage ? 'image' : 'decorative'
      const layerId = `svg_layer_${index}`

      return {
        layer: {
          id: layerId,
          name: isLargeImage ? `Image ${index + 1}` : `Icon ${index + 1}`,
          type: layerType,
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(w),
          height: Math.round(h),
          opacity: parseFloat(el.getAttribute('opacity') || '1'),
          requiresInput: isLargeImage,
          inputName: isLargeImage ? `image_${index}` : undefined,
          assetUrl: patternData.dataUri,
        },
        imageData: patternData.dataUri,
      }
    }
  }

  // Solid fill rect → decorative shape
  const fillColor = parseFillColor(el)
  return {
    layer: {
      id: `svg_layer_${index}`,
      name: `Shape ${index + 1}`,
      type: 'decorative',
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(w),
      height: Math.round(h),
      opacity: parseFloat(el.getAttribute('opacity') || '1'),
      requiresInput: false,
      fillColor: fillColor || undefined,
    },
  }
}

function classifyPath(
  el: Element,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult | null {
  const d = el.getAttribute('d') || ''
  if (!d) return null

  // Count M commands to distinguish text glyphs from simple shapes
  const mCommands = (d.match(/M/gi) || []).length
  const fill = el.getAttribute('fill') || ''
  const fillColor = parseFillColor(el)

  // Text heuristic: multiple M commands (glyph outlines) + colored fill
  const isLikelyText = mCommands >= 3 && fill !== 'none'

  if (isLikelyText) {
    const bbox = computePathBBox(d)
    return {
      layer: {
        id: `svg_layer_${index}`,
        name: `Text ${index + 1}`,
        type: 'text',
        x: Math.round(bbox.x + parentOffsetX),
        y: Math.round(bbox.y + parentOffsetY),
        width: Math.round(bbox.width),
        height: Math.round(bbox.height),
        opacity: parseFloat(el.getAttribute('opacity') || '1'),
        requiresInput: true,
        inputName: `text_${index}`,
        textContent: `Text ${index + 1}`,
        textColor: fillColor || '#000000',
        fontSize: Math.round(bbox.height * 0.8),
      },
    }
  }

  // Simple decorative path
  const bbox = computePathBBox(d)
  return {
    layer: {
      id: `svg_layer_${index}`,
      name: `Path ${index + 1}`,
      type: 'decorative',
      x: Math.round(bbox.x + parentOffsetX),
      y: Math.round(bbox.y + parentOffsetY),
      width: Math.round(bbox.width),
      height: Math.round(bbox.height),
      opacity: parseFloat(el.getAttribute('opacity') || '1'),
      requiresInput: false,
      fillColor: fillColor || undefined,
    },
  }
}

function classifyTextElement(
  el: Element,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult {
  const x = parseFloat(el.getAttribute('x') || '0') + parentOffsetX
  const y = parseFloat(el.getAttribute('y') || '0') + parentOffsetY
  const textContent = el.textContent?.trim() || `Text ${index + 1}`
  const fillColor = parseFillColor(el)
  const fontSize = parseFloat(el.getAttribute('font-size') || '16')
  const fontFamily = el.getAttribute('font-family') || undefined
  const fontWeight = parseInt(el.getAttribute('font-weight') || '400', 10)

  // Approximate width/height from text content and font size
  const estimatedWidth = textContent.length * fontSize * 0.6
  const estimatedHeight = fontSize * 1.4

  return {
    layer: {
      id: `svg_layer_${index}`,
      name: textContent.slice(0, 40),
      type: 'text',
      x: Math.round(x),
      y: Math.round(y - fontSize),  // SVG text y is baseline
      width: Math.round(estimatedWidth),
      height: Math.round(estimatedHeight),
      opacity: parseFloat(el.getAttribute('opacity') || '1'),
      requiresInput: true,
      inputName: `text_${index}`,
      textContent,
      textColor: fillColor || '#000000',
      fontSize: Math.round(fontSize),
      fontFamily,
      fontWeight: isNaN(fontWeight) ? 400 : fontWeight,
    },
  }
}

function classifyImageElement(
  el: Element,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult | null {
  const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
  if (!href) return null

  const x = parseFloat(el.getAttribute('x') || '0') + parentOffsetX
  const y = parseFloat(el.getAttribute('y') || '0') + parentOffsetY
  const w = parseFloat(el.getAttribute('width') || '0')
  const h = parseFloat(el.getAttribute('height') || '0')
  const isLarge = w > 200 || h > 200
  const layerId = `svg_layer_${index}`

  return {
    layer: {
      id: layerId,
      name: isLarge ? `Image ${index + 1}` : `Icon ${index + 1}`,
      type: isLarge ? 'image' : 'decorative',
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(w),
      height: Math.round(h),
      opacity: parseFloat(el.getAttribute('opacity') || '1'),
      requiresInput: isLarge,
      inputName: isLarge ? `image_${index}` : undefined,
      assetUrl: href,
    },
    imageData: href.startsWith('data:') ? href : undefined,
  }
}

function classifyGroup(
  el: Element,
  patternImageMap: Map<string, { dataUri: string; width: number; height: number }>,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult | null {
  // Parse group transform offset
  const gx = parseTranslateX(el) + parentOffsetX
  const gy = parseTranslateY(el) + parentOffsetY

  // If group has a clip-path with a rect and a fill pattern, treat as image
  const children = Array.from(el.children)
  if (children.length === 1) {
    const child = children[0]
    const result = classifyElement(child, patternImageMap, index, gx, gy)
    if (result) return result
  }

  // Multi-child group: try to classify as a compound element
  // Check for common pattern: rect background + path text
  if (children.length >= 2) {
    // Just treat as decorative with bounding box of children
    const bbox = computeGroupBBox(children, gx, gy)
    if (bbox.width > 0 && bbox.height > 0) {
      return {
        layer: {
          id: `svg_layer_${index}`,
          name: `Group ${index + 1}`,
          type: 'decorative',
          x: Math.round(bbox.x),
          y: Math.round(bbox.y),
          width: Math.round(bbox.width),
          height: Math.round(bbox.height),
          opacity: parseFloat(el.getAttribute('opacity') || '1'),
          requiresInput: false,
        },
      }
    }
  }

  return null
}

function classifySimpleShape(
  el: Element,
  tag: string,
  index: number,
  parentOffsetX: number,
  parentOffsetY: number,
): ClassifyResult {
  let x = 0, y = 0, w = 0, h = 0

  if (tag === 'circle') {
    const cx = parseFloat(el.getAttribute('cx') || '0')
    const cy = parseFloat(el.getAttribute('cy') || '0')
    const r = parseFloat(el.getAttribute('r') || '0')
    x = cx - r; y = cy - r; w = r * 2; h = r * 2
  } else if (tag === 'ellipse') {
    const cx = parseFloat(el.getAttribute('cx') || '0')
    const cy = parseFloat(el.getAttribute('cy') || '0')
    const rx = parseFloat(el.getAttribute('rx') || '0')
    const ry = parseFloat(el.getAttribute('ry') || '0')
    x = cx - rx; y = cy - ry; w = rx * 2; h = ry * 2
  }

  const fillColor = parseFillColor(el)

  return {
    layer: {
      id: `svg_layer_${index}`,
      name: `Shape ${index + 1}`,
      type: 'decorative',
      x: Math.round(x + parentOffsetX),
      y: Math.round(y + parentOffsetY),
      width: Math.round(w),
      height: Math.round(h),
      opacity: parseFloat(el.getAttribute('opacity') || '1'),
      requiresInput: false,
      fillColor: fillColor || undefined,
    },
  }
}

function parseFillColor(el: Element): string | null {
  const fill = el.getAttribute('fill')
  if (!fill || fill === 'none' || fill.startsWith('url(')) return null
  return fill
}

/**
 * Compute approximate bounding box from SVG path M/L/C coordinates.
 */
function computePathBBox(d: string): { x: number; y: number; width: number; height: number } {
  const coords: { x: number; y: number }[] = []
  // Match absolute coordinates after M, L, C, S, Q, T commands
  const regex = /([MLCSQT])\s*([-\d.]+)[\s,]+([-\d.]+)/gi
  let match: RegExpExecArray | null

  while ((match = regex.exec(d)) !== null) {
    coords.push({ x: parseFloat(match[2]), y: parseFloat(match[3]) })
  }

  if (coords.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const c of coords) {
    if (c.x < minX) minX = c.x
    if (c.y < minY) minY = c.y
    if (c.x > maxX) maxX = c.x
    if (c.y > maxY) maxY = c.y
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function computeGroupBBox(
  children: Element[],
  offsetX: number,
  offsetY: number,
): { x: number; y: number; width: number; height: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity

  for (const child of children) {
    const tag = child.tagName.toLowerCase()
    let cx = 0, cy = 0, cw = 0, ch = 0

    if (tag === 'rect') {
      cx = parseFloat(child.getAttribute('x') || '0')
      cy = parseFloat(child.getAttribute('y') || '0')
      cw = parseFloat(child.getAttribute('width') || '0')
      ch = parseFloat(child.getAttribute('height') || '0')
    } else if (tag === 'path') {
      const d = child.getAttribute('d') || ''
      const bb = computePathBBox(d)
      cx = bb.x; cy = bb.y; cw = bb.width; ch = bb.height
    }

    if (cw > 0 && ch > 0) {
      if (cx + offsetX < minX) minX = cx + offsetX
      if (cy + offsetY < minY) minY = cy + offsetY
      if (cx + offsetX + cw > maxX) maxX = cx + offsetX + cw
      if (cy + offsetY + ch > maxY) maxY = cy + offsetY + ch
    }
  }

  if (minX === Infinity) return { x: offsetX, y: offsetY, width: 0, height: 0 }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}
