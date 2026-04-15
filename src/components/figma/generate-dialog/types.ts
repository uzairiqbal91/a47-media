import type { BrandProfile, GeneratedTemplate } from '@/lib/figma/template-generation'

export type { BrandProfile, GeneratedTemplate }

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
}

export interface SystemTemplate {
  id: string
  name: string
  slug: string
  width: number
  height: number
  backgroundColor: string | null
  previewUrl: string | null
  layerCount: number
}

export type Step = 'analyzing' | 'brand-preview' | 'generating' | 'preview-select' | 'no-brand'
export type GenerationMode = 'ai' | 'base'

export interface TemplateOptions {
  includeHeadline: boolean
  includeBody: boolean
  includeCaption: boolean
  templateCount: number
  contentTone: 'bold' | 'minimal' | 'editorial' | 'playful'
  logoPosition: string
  headlineColor: string
  descriptionColor: string
  headlineFontSize: number
  descriptionFontSize: number
  accentColor: string
}

export const DEFAULT_OPTIONS: TemplateOptions = {
  includeHeadline: true,
  includeBody: true,
  includeCaption: false,
  templateCount: 3,
  contentTone: 'bold',
  logoPosition: 'top-left',
  headlineColor: '#FFFFFF',
  descriptionColor: '#FFFFFF',
  headlineFontSize: 80,
  descriptionFontSize: 32,
  accentColor: '#FF3C51',
}
