import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { DraftFigmaTemplate } from '@/lib/figma/types'

export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { template, images } = body as {
      template: DraftFigmaTemplate
      images: { layerId: string; dataUri: string }[]
    }

    if (!template || !template.layers || !template.width || !template.height) {
      return NextResponse.json({ error: 'Invalid template data' }, { status: 400 })
    }

    const warnings: string[] = []
    const serviceClient = await createServiceClient()

    // Generate slug
    const slug = template.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'template'
    const templateSlug = `${slug}-${Date.now()}`

    // Insert template row
    const bgType = template.background?.type === 'solid' ? 'solid'
      : template.background?.type === 'gradient' ? 'gradient' : 'none'

    const { data: templateRow, error: insertError } = await serviceClient
      .from('figma_templates')
      .insert({
        publisher_id: user.id,
        name: template.name,
        template_slug: templateSlug,
        width: template.width,
        height: template.height,
        background_type: bgType,
        background_color: template.background?.color || null,
        background_stops: template.background?.stops || null,
      })
      .select('id')
      .single()

    if (insertError || !templateRow) {
      console.error('[SVG Convert] Failed to insert template:', insertError)
      return NextResponse.json({ error: 'Failed to save template' }, { status: 500 })
    }

    const templateId = templateRow.id

    // Upload embedded images to Supabase storage
    const imageUrlMap = new Map<string, string>()
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''

    for (const img of images) {
      try {
        const { buffer, contentType, ext } = decodeDataUri(img.dataUri)
        const storagePath = `${user.id}/${templateId}/assets/${img.layerId}.${ext}`

        const { error: uploadError } = await serviceClient.storage
          .from('figma_templates')
          .upload(storagePath, buffer, { contentType, upsert: true })

        if (uploadError) {
          console.error(`[SVG Convert] Image upload failed for ${img.layerId}:`, uploadError)
          warnings.push(`Failed to upload image for layer ${img.layerId}`)
          continue
        }

        const publicUrl = `${supabaseUrl}/storage/v1/object/public/figma_templates/${storagePath}`
        imageUrlMap.set(img.layerId, publicUrl)
      } catch (err) {
        console.error(`[SVG Convert] Image decode failed for ${img.layerId}:`, err)
        warnings.push(`Failed to process image for layer ${img.layerId}`)
      }
    }

    // Insert layer rows
    const layerRows = template.layers.map((layer, index) => ({
      template_id: templateId,
      layer_key: layer.id,
      layer_order: index,
      name: layer.name,
      layer_type: layer.type,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      opacity: layer.opacity ?? 1,
      rotation: layer.rotation ?? 0,
      visible: layer.visible !== false,
      requires_input: layer.requiresInput ?? false,
      input_name: layer.inputName || null,
      asset_url: imageUrlMap.get(layer.id) || (layer.assetUrl?.startsWith('data:') ? null : layer.assetUrl) || null,
      clip_mask_url: null,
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
      min_words: layer.minWords || null,
      max_words: layer.maxWords || null,
      max_characters: layer.maxCharacters || null,
    }))

    const { error: layersError } = await serviceClient
      .from('figma_template_layers')
      .insert(layerRows)

    if (layersError) {
      console.error('[SVG Convert] Failed to insert layers:', layersError)
      // Clean up template row
      await serviceClient.from('figma_templates').delete().eq('id', templateId)
      return NextResponse.json({ error: 'Failed to save template layers' }, { status: 500 })
    }

    const inputCount = template.layers.filter(l => l.requiresInput).length

    return NextResponse.json({
      templates_created: 1,
      templates: [{
        id: templateId,
        name: template.name,
        layerCount: template.layers.length,
        inputFieldCount: inputCount,
      }],
      warnings,
    })
  } catch (error) {
    console.error('[SVG Convert] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

function decodeDataUri(dataUri: string): { buffer: Buffer; contentType: string; ext: string } {
  const match = dataUri.match(/^data:([^;]+);base64,(.+)$/)
  if (!match) {
    throw new Error('Invalid data URI')
  }

  const contentType = match[1]
  const base64Data = match[2]
  const buffer = Buffer.from(base64Data, 'base64')

  const extMap: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
  }
  const ext = extMap[contentType] || 'png'

  return { buffer, contentType, ext }
}
