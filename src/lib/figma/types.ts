export type LayerType = 'text' | 'image' | 'decorative'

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
}

export interface FigmaCanvasTemplate {
  id: string
  name: string
  width: number
  height: number
  previewUrl?: string
  background?: {
    type: string
    color?: string
    stops?: { position: number; color: string }[]
  }
  layers: Layer[]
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
