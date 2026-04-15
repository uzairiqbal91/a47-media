import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  insertFigmaTemplate,
  MAX_LAYERS_PER_TEMPLATE,
  type InsertFigmaTemplateLayer,
} from '@/lib/figma/insertFigmaTemplate'
import { validateAssetUrl } from '@/lib/figma/template-generation'

export const maxDuration = 15

interface IncomingLayer {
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
  letterSpacing?: number
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  textContent?: string
  assetUrl?: string
  maxWords?: number
  maxCharacters?: number
  rotation?: number
}

/**
 * POST /api/figma/save-generated-template
 * Saves a user-selected AI-generated template to the database.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { name, width, height, background, layers } = body as {
      name: string
      width: number
      height: number
      background?: { type: string; color?: string }
      layers: IncomingLayer[]
    }

    if (!name || !width || !height || !layers || !Array.isArray(layers)) {
      return NextResponse.json(
        { error: 'Missing required fields: name, width, height, layers' },
        { status: 400 },
      )
    }
    if (layers.length > MAX_LAYERS_PER_TEMPLATE) {
      return NextResponse.json(
        { error: `Too many layers (max ${MAX_LAYERS_PER_TEMPLATE})` },
        { status: 400 },
      )
    }

    const mappedLayers: InsertFigmaTemplateLayer[] = layers.map((layer, index) => ({
      name: layer.name,
      layer_type: layer.type,
      layer_order: index,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      opacity: layer.opacity ?? 1,
      rotation: layer.rotation || 0,
      visible: true,
      requires_input: layer.type === 'image' || layer.type === 'text' ? true : !!layer.requiresInput,
      input_name: layer.type === 'image' ? (layer.inputName || 'image') : (layer.inputName || null),
      // Reject any URL that doesn't pass the SSRF allowlist.
      asset_url: validateAssetUrl(layer.assetUrl) ? layer.assetUrl! : null,
      fill_color: layer.fillColor || null,
      border_radius: layer.borderRadius || null,
      gradient_stops: layer.gradientStops || null,
      font_family: layer.fontFamily || null,
      font_weight: layer.fontWeight || null,
      font_size: layer.fontSize || null,
      text_color: layer.textColor || null,
      text_align: layer.textAlign || null,
      line_height: layer.lineHeight || null,
      letter_spacing: layer.letterSpacing || null,
      text_content: layer.textContent || null,
      max_words: layer.maxWords || null,
      max_characters: layer.maxCharacters || null,
    }))

    const result = await insertFigmaTemplate({
      publisherId: user.id,
      name,
      slugPrefix: 'ai-gen',
      width,
      height,
      backgroundType: background?.type,
      backgroundColor: background?.color || '#000000',
      layers: mappedLayers,
    })

    return NextResponse.json({
      success: true,
      templateId: result.templateId,
      templateSlug: result.templateSlug,
    })
  } catch (error) {
    console.error('[save-generated-template] Error:', error)
    const message = error instanceof Error ? error.message : 'Failed to save template'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
