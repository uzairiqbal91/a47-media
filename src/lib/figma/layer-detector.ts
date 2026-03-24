/**
 * TypeScript port of VPS layer_detector.py
 *
 * Classifies flattened Figma plugin nodes into typed template layers.
 * Input: PluginChild[] from flattenPluginJson()
 * Output: DetectedLayer[] + asset extraction list
 */

import type { LayerType } from './types'

// --- Types ---

interface PluginChild {
  name: string
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  fills?: any[]
  opacity?: number
  rotation?: number
  visible?: boolean
  children?: PluginChild[]
  exportedImage?: string   // base64 PNG from Figma plugin
  layerPreview?: string    // base64 preview
  cornerRadius?: number
  border_radius?: number
  _flattenedFrame?: boolean
  _fillColor?: string
  fill_color?: string
  _convertedLine?: boolean
  _clipBounds?: { x: number; y: number; width: number; height: number }
  relativeTransform?: number[][]
  strokes?: any[]
  strokeWeight?: number
  style?: any
  characters?: string
  [key: string]: any
}

export interface DetectedLayer {
  layerKey: string
  name: string
  type: LayerType
  x: number
  y: number
  width: number
  height: number
  opacity: number
  rotation: number
  visible: boolean
  requiresInput: boolean
  inputName?: string
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: 'left' | 'center' | 'right'
  lineHeight?: number
  letterSpacing?: number
  textContent?: string
  minWords?: number
  maxWords?: number
  maxCharacters?: number
  clipBounds?: { x: number; y: number; width: number; height: number }
}

export interface DetectedAsset {
  layerKey: string
  base64: string
}

export interface DetectionResult {
  layers: DetectedLayer[]
  assets: DetectedAsset[]
  warnings: string[]
}

// --- Name patterns for input classification ---

const NAME_PATTERNS: [RegExp, string][] = [
  [/headline|title|heading/i, 'headline'],
  [/subtitle|subhead|sub_title|sub_head/i, 'subtitle'],
  [/banner|breaking/i, 'banner_text'],
  [/quote[_ ]?text|pull[_ ]?quote/i, 'quote_text'],
  [/speaker[_ ]?name|author[_ ]?name/i, 'speaker_name'],
  [/speaker[_ ]?title|author[_ ]?title|designation/i, 'speaker_title'],
  [/credit|source|attribution/i, 'credit'],
  [/cta|call[_ ]?to[_ ]?action|button/i, 'cta_text'],
  [/date|timestamp/i, 'date'],
  [/body[_ ]?text|description|paragraph|content/i, 'body_text'],
]

// --- Helpers ---

function rgbaToHex(color: { r: number; g: number; b: number; a?: number }): string {
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

/** Like rgbaToHex but preserves alpha — returns rgba() when alpha < 1 */
function rgbaToColor(color: { r: number; g: number; b: number; a?: number }): string {
  const a = color.a ?? 1
  if (a >= 1) return rgbaToHex(color)
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `rgba(${r},${g},${b},${parseFloat(a.toFixed(3))})`
}

function hasImageFill(node: PluginChild): boolean {
  return !!node.fills?.some((f: any) => f.type === 'IMAGE')
}

function hasGradientFill(node: PluginChild): boolean {
  return !!node.fills?.some((f: any) =>
    f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL' || f.type === 'GRADIENT_ANGULAR'
  )
}

function hasSolidFill(node: PluginChild): boolean {
  return !!node.fills?.some((f: any) => f.type === 'SOLID' && f.color)
}

function extractTextColor(node: PluginChild): string | undefined {
  const solidFill = node.fills?.find((f: any) => f.type === 'SOLID' && f.color)
  if (solidFill) return rgbaToHex(solidFill.color)
  return undefined
}

function extractGradientStops(node: PluginChild): { position: number; color: string }[] | undefined {
  const gradFill = node.fills?.find((f: any) =>
    f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL' || f.type === 'GRADIENT_ANGULAR'
  )
  if (!gradFill?.gradientStops) return undefined
  return gradFill.gradientStops.map((s: any) => ({
    position: s.position ?? 0,
    color: s.color ? rgbaToColor(s.color) : '#000000',
  }))
}

function matchNamePattern(name: string): string | null {
  for (const [pattern, inputName] of NAME_PATTERNS) {
    if (pattern.test(name)) return inputName
  }
  return null
}

function sanitizeKey(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_')
}

function estimateWordLimits(
  width: number,
  height: number,
  fontSize: number,
): { minWords: number; maxWords: number; maxCharacters: number } {
  // Rough estimation based on box area and font size
  const avgCharWidth = fontSize * 0.55
  const lineHeight = fontSize * 1.3
  const charsPerLine = Math.max(1, Math.floor(width / avgCharWidth))
  const lines = Math.max(1, Math.floor(height / lineHeight))
  const maxChars = charsPerLine * lines
  const maxWords = Math.max(1, Math.floor(maxChars / 5.5))
  const minWords = Math.max(1, Math.floor(maxWords * 0.3))
  return { minWords, maxWords, maxCharacters: maxChars }
}

// --- Detection logic ---

function detectTextLayer(
  node: PluginChild,
  allTextNodes: PluginChild[],
  frameWidth: number,
  frameHeight: number,
): DetectedLayer {
  const name = node.name || 'text'
  const patternMatch = matchNamePattern(name)

  // Font info
  const style = node.style || {}
  const fontFamily = style.fontFamily || node.fontFamily || 'Inter'
  const fontWeight = style.fontWeight || node.fontWeight || 400
  const fontSize = style.fontSize || node.fontSize || 16
  const lineHeight = style.lineHeightPx
    ? style.lineHeightPx / fontSize
    : (style.lineHeight || undefined)
  const letterSpacing = style.letterSpacing || node.letterSpacing || undefined

  // Text alignment
  let textAlign: 'left' | 'center' | 'right' = 'left'
  const align = style.textAlignHorizontal || node.textAlignHorizontal
  if (align === 'CENTER') textAlign = 'center'
  else if (align === 'RIGHT') textAlign = 'right'

  // Text color
  const textColor = extractTextColor(node)

  // Fill color (for text on colored background, from flatten)
  const fillColor = node.fill_color || node._fillColor || undefined
  const borderRadius = node.cornerRadius || node.border_radius || undefined

  // Text content
  const textContent = node.characters || node.name || ''

  // Input classification via name pattern or font size rank
  let inputName = patternMatch
  if (!inputName) {
    // Rank by font size among all text nodes
    const fontSizes = allTextNodes
      .map(n => (n.style?.fontSize || n.fontSize || 16))
      .sort((a, b) => b - a)
    const uniqueSizes = Array.from(new Set(fontSizes))
    const rank = uniqueSizes.indexOf(fontSize)

    if (rank === 0 && uniqueSizes.length > 1) inputName = 'headline'
    else if (rank === 1 && uniqueSizes.length > 2) inputName = 'subtitle'
    else if (rank === uniqueSizes.length - 1 && fontSize < 20) inputName = 'credit'
    else inputName = 'body_text'
  }

  // Determine if this should be user-fillable
  const isStatic = name.toLowerCase().includes('[static]')
  const requiresInput = !isStatic

  // Word limits
  const limits = estimateWordLimits(node.width, node.height, fontSize)

  return {
    layerKey: sanitizeKey(node.id),
    name,
    type: 'text',
    x: Math.round(node.x),
    y: Math.round(node.y),
    width: Math.round(node.width),
    height: Math.round(node.height),
    opacity: node.opacity ?? 1,
    rotation: node.rotation ?? 0,
    visible: node.visible !== false,
    requiresInput,
    inputName: requiresInput ? inputName : undefined,
    fillColor,
    borderRadius,
    fontFamily,
    fontWeight,
    fontSize,
    textColor,
    textAlign,
    lineHeight,
    letterSpacing,
    textContent,
    minWords: limits.minWords,
    maxWords: limits.maxWords,
    maxCharacters: limits.maxCharacters,
    clipBounds: node._clipBounds || undefined,
  }
}

function detectOtherLayer(
  node: PluginChild,
  frameWidth: number,
  frameHeight: number,
): { layer: DetectedLayer; asset?: DetectedAsset } {
  const name = node.name || 'layer'
  const isStaticMarked = name.toLowerCase().includes('[static]')
  const isLogoLike = name.toLowerCase().includes('logo') ||
    (node.width < 200 && node.height < 200 && (node.exportedImage || node.layerPreview))

  const frameArea = frameWidth * frameHeight
  const layerArea = node.width * node.height
  const coverageRatio = layerArea / frameArea

  // Image layer: has IMAGE fill and is large enough
  if (hasImageFill(node) && node.width > 200 && node.height > 200 && !isStaticMarked) {
    // Keep original Figma position/size — renderer clips to canvas bounds
    // Extract default image preview so the template shows the original Figma design
    const base64 = node.exportedImage || node.layerPreview || undefined
    const asset = base64 ? { layerKey: sanitizeKey(node.id), base64 } : undefined

    return {
      layer: {
        layerKey: sanitizeKey(node.id),
        name,
        type: 'image',
        x: Math.round(node.x),
        y: Math.round(node.y),
        width: Math.round(node.width),
        height: Math.round(node.height),
        opacity: node.opacity ?? 1,
        rotation: node.rotation ?? 0,
        visible: node.visible !== false,
        requiresInput: true,
        inputName: matchNamePattern(name) || 'image',
        clipBounds: node._clipBounds || undefined,
      },
      asset,
    }
  }

  // Overlay: gradient fill covering significant area, or solid fill covering >30%
  if (
    !isStaticMarked &&
    !isLogoLike &&
    coverageRatio > 0.3 &&
    (hasGradientFill(node) || (hasSolidFill(node) && node._flattenedFrame !== true))
  ) {
    const gradientStops = extractGradientStops(node)
    const fillColor = node._fillColor || node.fill_color || undefined
    if (gradientStops || (fillColor && coverageRatio > 0.5)) {
      // Also store exported image as asset so CSS renderer can show it
      const base64 = node.exportedImage || node.layerPreview || undefined
      const asset = base64 ? { layerKey: sanitizeKey(node.id), base64 } : undefined

      return {
        layer: {
          layerKey: sanitizeKey(node.id),
          name,
          type: 'overlay',
          x: Math.round(node.x),
          y: Math.round(node.y),
          width: Math.round(node.width),
          height: Math.round(node.height),
          opacity: node.opacity ?? 1,
          rotation: node.rotation ?? 0,
          visible: node.visible !== false,
          requiresInput: false,
          gradientStops,
          fillColor: !gradientStops ? fillColor : undefined,
          clipBounds: node._clipBounds || undefined,
        },
        asset,
      }
    }
  }

  // Shape: flattened frame or rectangle with solid fill (banner bar, button, etc.)
  if (node._flattenedFrame || node._convertedLine || (
    hasSolidFill(node) && !hasImageFill(node) && !hasGradientFill(node)
  )) {
    const fillColor = node._fillColor || node.fill_color || undefined
    if (fillColor) {
      // Store exported image as asset for CSS renderer fallback
      const base64 = node.exportedImage || node.layerPreview || undefined
      const asset = base64 ? { layerKey: sanitizeKey(node.id), base64 } : undefined

      return {
        layer: {
          layerKey: sanitizeKey(node.id),
          name,
          type: 'shape',
          x: Math.round(node.x),
          y: Math.round(node.y),
          width: Math.round(node.width),
          height: Math.round(node.height),
          opacity: node.opacity ?? 1,
          rotation: node.rotation ?? 0,
          visible: node.visible !== false,
          requiresInput: false,
          fillColor,
          borderRadius: node.cornerRadius || node.border_radius || undefined,
          clipBounds: node._clipBounds || undefined,
        },
        asset,
      }
    }
  }

  // Decorative: everything else (vectors, small images, logos, composites)
  const base64 = node.exportedImage || node.layerPreview || undefined
  const asset = base64 ? { layerKey: sanitizeKey(node.id), base64 } : undefined

  return {
    layer: {
      layerKey: sanitizeKey(node.id),
      name,
      type: 'decorative',
      x: Math.round(node.x),
      y: Math.round(node.y),
      width: Math.round(node.width),
      height: Math.round(node.height),
      opacity: node.opacity ?? 1,
      rotation: node.rotation ?? 0,
      visible: node.visible !== false,
      requiresInput: false,
      clipBounds: node._clipBounds || undefined,
    },
    asset,
  }
}

// --- Main entry point ---

export function detectLayers(
  children: PluginChild[],
  frameWidth: number,
  frameHeight: number,
): DetectionResult {
  const warnings: string[] = []
  const layers: DetectedLayer[] = []
  const assets: DetectedAsset[] = []
  const usedInputNames = new Set<string>()

  // Separate text and non-text nodes
  const textNodes = children.filter(c => c.type === 'TEXT')
  const otherNodes = children.filter(c => c.type !== 'TEXT')

  // Process text layers
  for (const node of textNodes) {
    if (node.visible === false) continue
    if (node.width < 5 || node.height < 5) continue

    const layer = detectTextLayer(node, textNodes, frameWidth, frameHeight)

    // Deduplicate input names
    if (layer.inputName) {
      let finalName = layer.inputName
      let counter = 2
      while (usedInputNames.has(finalName)) {
        finalName = `${layer.inputName}_${counter}`
        counter++
      }
      layer.inputName = finalName
      usedInputNames.add(finalName)
    }

    layers.push(layer)
  }

  // Process non-text layers
  for (const node of otherNodes) {
    if (node.visible === false) continue
    if (node.width < 2 || node.height < 2) continue

    const result = detectOtherLayer(node, frameWidth, frameHeight)

    // Deduplicate input names for image layers
    if (result.layer.inputName) {
      let finalName = result.layer.inputName
      let counter = 2
      while (usedInputNames.has(finalName)) {
        finalName = `${result.layer.inputName}_${counter}`
        counter++
      }
      result.layer.inputName = finalName
      usedInputNames.add(finalName)
    }

    layers.push(result.layer)
    if (result.asset) assets.push(result.asset)
  }

  // Sort by original child order (z-index)
  const childIndexMap = new Map<string, number>()
  children.forEach((c, i) => childIndexMap.set(sanitizeKey(c.id), i))
  layers.sort((a, b) => (childIndexMap.get(a.layerKey) ?? 0) - (childIndexMap.get(b.layerKey) ?? 0))

  if (layers.length === 0) {
    warnings.push('No layers detected in frame')
  }

  return { layers, assets, warnings }
}
