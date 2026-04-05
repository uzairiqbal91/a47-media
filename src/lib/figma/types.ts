export type LayerType = 'text' | 'image' | 'decorative' | 'overlay' | 'shape'

/** Protocol prefix used by client-side image extraction → server-side resolution */
export const STAGED_PREFIX = '__staged__:'

// --- Shared Figma plugin JSON types (canonical definitions) ---

export interface FigmaFill {
  type: 'SOLID' | 'IMAGE' | 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR'
  color?: { r: number; g: number; b: number; a?: number }
  opacity?: number
  gradientStops?: { position: number; color: { r: number; g: number; b: number; a?: number } }[]
}

export interface PluginChild {
  name: string
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  fills?: FigmaFill[]
  opacity?: number
  rotation?: number
  visible?: boolean
  children?: PluginChild[]
  exportedImage?: string
  layerPreview?: string
  cornerRadius?: number
  border_radius?: number
  clipsContent?: boolean
  _flattenedFrame?: boolean
  _fillColor?: string
  fill_color?: string
  _convertedLine?: boolean
  _clipBounds?: { x: number; y: number; width: number; height: number }
  relativeTransform?: number[][]
  strokes?: FigmaFill[]
  strokeWeight?: number
  style?: {
    fontFamily?: string
    fontWeight?: number
    fontSize?: number
    lineHeightPx?: number
    lineHeight?: number
    letterSpacing?: number
    textAlignHorizontal?: string
  }
  characters?: string
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  letterSpacing?: number
  textAlignHorizontal?: string
}

export interface PluginFrame {
  name: string
  id: string
  type: string
  width: number
  height: number
  background?: FigmaFill[]
  fills?: FigmaFill[]
  children: PluginChild[]
  framePreview?: string
  clipsContent?: boolean
}

export interface PluginJson {
  plugin_version?: string
  export_date?: string
  source_file?: string
  pages: {
    name: string
    id: string
    frames: PluginFrame[]
  }[]
}

// --- Color utilities ---

export function rgbaToHex(color: { r: number; g: number; b: number; a?: number } | undefined): string {
  if (!color) return '#000000'
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

export function rgbaToColor(color: { r: number; g: number; b: number; a?: number } | undefined): string {
  if (!color) return '#000000'
  const a = color.a ?? 1
  if (a >= 1) return rgbaToHex(color)
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `rgba(${r},${g},${b},${parseFloat(a.toFixed(3))})`
}

// --- Clip bounds helper ---

export function computeClipArea(
  clipBounds: { x: number; y: number; width: number; height: number } | undefined,
  isAdapted: boolean,
  width: number,
  height: number,
  nw: number,
  nh: number,
): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = 0, y0 = 0, x1 = width, y1 = height
  if (clipBounds && isAdapted) {
    const cbScaleX = width / nw
    const cbScaleY = height / nh
    x0 = Math.round(clipBounds.x * cbScaleX)
    y0 = Math.round(clipBounds.y * cbScaleY)
    x1 = Math.round((clipBounds.x + clipBounds.width) * cbScaleX)
    y1 = Math.round((clipBounds.y + clipBounds.height) * cbScaleY)
  } else if (clipBounds) {
    x0 = clipBounds.x
    y0 = clipBounds.y
    x1 = clipBounds.x + clipBounds.width
    y1 = clipBounds.y + clipBounds.height
  }
  return { x0, y0, x1, y1 }
}

export interface Layer {
  id: string
  name: string
  type: LayerType
  x: number
  y: number
  width: number
  height: number
  opacity: number
  requiresInput: boolean
  inputName?: string
  assetUrl?: string
  // Clip mask URL for clipped images
  clipMaskUrl?: string
  // Clip bounds from parent FRAME with clipsContent (image shows only within these bounds)
  clipBounds?: { x: number; y: number; width: number; height: number }
  // Text content (the actual text displayed in the layer)
  textContent?: string
  // Text-specific
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  minWords?: number
  maxWords?: number
  maxCharacters?: number
  // Rotation in degrees (from Figma)
  rotation?: number
  // Value when filling
  value?: string
  // Visibility toggle (default true)
  visible?: boolean
  // Lock to prevent accidental edits (default false)
  locked?: boolean
  // Text alignment
  textAlign?: 'left' | 'center' | 'right'
  // Line height multiplier
  lineHeight?: number
  // Letter spacing in pixels
  letterSpacing?: number
  // Fill color for decorative/shape layers
  fillColor?: string
  // Corner radius in pixels
  borderRadius?: number
  // Gradient stops for overlay layers
  gradientStops?: { position: number; color: string }[]
}

/** Per-format layer overrides: formatLabel → layerId → partial layer props */
export type FormatOverrides = Record<string, Record<string, Partial<Layer>>>

export interface FigmaCanvasTemplate {
  id: string
  name: string
  /** Slug identifier for backward compat with hardcoded template_id references */
  templateSlug?: string
  width: number
  height: number
  previewUrl?: string
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
  layers: Layer[]
  /** Optional per-format layer overrides (e.g. different fontSize for 1x1 vs 9x16) */
  formatOverrides?: FormatOverrides
  createdAt: string
  updatedAt: string
  userId: string
}

export interface DraftFigmaTemplate {
  id: string
  name: string
  width: number
  height: number
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
  layers: Layer[]
}

// --- DB row types (match Supabase figma_templates / figma_template_layers) ---

export interface DbFigmaTemplate {
  id: string
  publisher_id: string
  name: string
  template_slug: string
  width: number
  height: number
  background_type: string
  background_color: string | null
  background_stops: { position: number; color: string }[] | null
  preview_url: string | null
  created_at: string
  updated_at: string
}

export interface DbFigmaTemplateLayer {
  id: string
  template_id: string
  layer_key: string
  layer_order: number
  name: string
  layer_type: string
  x: number
  y: number
  width: number
  height: number
  opacity: number
  rotation: number
  visible: boolean
  requires_input: boolean
  input_name: string | null
  asset_url: string | null
  clip_mask_url: string | null
  clip_bounds: { x: number; y: number; width: number; height: number } | null
  fill_color: string | null
  border_radius: number | null
  gradient_stops: { position: number; color: string }[] | null
  font_family: string | null
  font_weight: number | null
  font_size: number | null
  text_color: string | null
  text_align: string | null
  line_height: number | null
  letter_spacing: number | null
  text_content: string | null
  min_words: number | null
  max_words: number | null
  max_characters: number | null
}

/** Map DB rows to frontend FigmaCanvasTemplate */
export function mapDbToTemplate(
  row: DbFigmaTemplate,
  layerRows: DbFigmaTemplateLayer[],
): FigmaCanvasTemplate {
  const layers: Layer[] = layerRows
    .sort((a, b) => a.layer_order - b.layer_order)
    .map(lr => ({
      id: lr.layer_key,
      name: lr.name,
      type: (['text', 'image', 'decorative', 'overlay', 'shape'].includes(lr.layer_type) ? lr.layer_type : 'decorative') as LayerType,
      x: lr.x,
      y: lr.y,
      width: lr.width,
      height: lr.height,
      opacity: lr.opacity,
      rotation: lr.rotation,
      visible: lr.visible,
      requiresInput: lr.requires_input,
      inputName: lr.input_name ?? undefined,
      assetUrl: lr.asset_url ?? undefined,
      clipMaskUrl: lr.clip_mask_url ?? undefined,
      clipBounds: lr.clip_bounds ?? undefined,
      fillColor: lr.fill_color ?? undefined,
      borderRadius: lr.border_radius ?? undefined,
      gradientStops: lr.gradient_stops ?? undefined,
      fontFamily: lr.font_family ?? undefined,
      fontWeight: lr.font_weight ?? undefined,
      fontSize: lr.font_size ?? undefined,
      textColor: lr.text_color ?? undefined,
      textAlign: (lr.text_align as Layer['textAlign']) ?? undefined,
      lineHeight: lr.line_height ?? undefined,
      letterSpacing: lr.letter_spacing ?? undefined,
      textContent: lr.text_content ?? undefined,
      minWords: lr.min_words ?? undefined,
      maxWords: lr.max_words ?? undefined,
      maxCharacters: lr.max_characters ?? undefined,
    }))

  return {
    id: row.id,
    name: row.name,
    templateSlug: row.template_slug,
    width: row.width,
    height: row.height,
    previewUrl: row.preview_url ?? undefined,
    background: row.background_type !== 'none' ? {
      type: row.background_type,
      color: row.background_color ?? undefined,
      stops: row.background_stops ?? undefined,
    } : undefined,
    layers,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    userId: row.publisher_id,
  }
}
