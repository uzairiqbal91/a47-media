/**
 * Types for AI-generated template output (before it's persisted as DB rows).
 */

export interface BrandProfile {
  colors: string[]
  fonts: string[]
  logoUrl?: string
  layoutStyle?: string
  guidelines?: string
  typography?: string
  suggestedTone?: 'bold' | 'minimal' | 'editorial' | 'playful'
}

export interface GeneratedLayer {
  name: string
  type: string
  x: number
  y: number
  width: number
  height: number
  opacity?: number
  requiresInput?: boolean
  inputName?: string
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: string
  lineHeight?: number
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  textContent?: string
  assetUrl?: string
  maxWords?: number
  maxCharacters?: number
  rotation?: number
  letterSpacing?: number
}

export interface GeneratedTemplate {
  name: string
  width: number
  height: number
  background?: { type: string; color?: string }
  layers: GeneratedLayer[]
}
