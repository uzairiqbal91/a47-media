import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { DbFigmaTemplate, DbFigmaTemplateLayer, LayerType } from '@/lib/figma/types'

export const maxDuration = 30

// Max base64 preview size: 5MB encoded (~3.75MB decoded)
const MAX_PREVIEW_BASE64_LENGTH = 5 * 1024 * 1024

const VALID_LAYER_TYPES: LayerType[] = ['text', 'image', 'decorative', 'overlay', 'shape']
const VALID_TEXT_ALIGNS = ['left', 'center', 'right']
const VALID_BG_TYPES = ['none', 'solid', 'gradient']

/** Validate and sanitize a layer update object */
function validateLayerUpdate(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object' || !raw.layer_key || typeof raw.layer_key !== 'string') {
    return null
  }

  const update: Record<string, any> = {}

  // Numbers (coerce & validate)
  for (const key of ['layer_order', 'x', 'y', 'width', 'height', 'font_weight', 'font_size', 'border_radius', 'min_words', 'max_words', 'max_characters'] as const) {
    if (raw[key] !== undefined && raw[key] !== null) {
      const n = Number(raw[key])
      if (!Number.isFinite(n)) continue
      update[key] = Math.round(n)
    }
  }

  // Floats
  for (const key of ['opacity', 'rotation', 'line_height', 'letter_spacing'] as const) {
    if (raw[key] !== undefined && raw[key] !== null) {
      const n = Number(raw[key])
      if (!Number.isFinite(n)) continue
      update[key] = n
    }
  }

  // Booleans
  for (const key of ['visible', 'requires_input'] as const) {
    if (raw[key] !== undefined && raw[key] !== null) {
      update[key] = Boolean(raw[key])
    }
  }

  // Strings (sanitize)
  for (const key of ['name', 'input_name', 'fill_color', 'font_family', 'text_color', 'text_content'] as const) {
    if (raw[key] !== undefined) {
      update[key] = raw[key] === null ? null : String(raw[key]).slice(0, 10000)
    }
  }

  // Enum: layer_type
  if (raw.layer_type !== undefined) {
    if (VALID_LAYER_TYPES.includes(raw.layer_type)) {
      update.layer_type = raw.layer_type
    }
  }

  // Enum: text_align
  if (raw.text_align !== undefined) {
    if (raw.text_align === null || VALID_TEXT_ALIGNS.includes(raw.text_align)) {
      update.text_align = raw.text_align
    }
  }

  // JSONB fields (pass through if object/array/null)
  for (const key of ['clip_bounds', 'gradient_stops'] as const) {
    if (raw[key] !== undefined) {
      update[key] = (raw[key] === null || typeof raw[key] === 'object') ? raw[key] : null
    }
  }

  return Object.keys(update).length > 0 ? update : null
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    // Try user's figma_templates first (RLS ensures ownership)
    let template: DbFigmaTemplate | null = null
    let layerTable = 'figma_template_layers'

    const { data: userTpl } = await supabase
      .from('figma_templates')
      .select('*')
      .eq('id', id)
      .single()

    if (userTpl) {
      template = userTpl as DbFigmaTemplate
    } else {
      // Fallback: check system_templates (A47 defaults, readable by all authenticated users)
      const { data: sysTpl } = await supabase
        .from('system_templates')
        .select('*')
        .eq('id', id)
        .single()

      if (sysTpl) {
        template = { ...sysTpl, publisher_id: '00000000-0000-0000-0000-000000000000' } as DbFigmaTemplate
        layerTable = 'system_template_layers'
      }
    }

    if (!template) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // Fetch layers from the appropriate table
    const { data: layers, error: layersError } = await supabase
      .from(layerTable)
      .select('*')
      .eq('template_id', template.id)
      .order('layer_order', { ascending: true })

    if (layersError) {
      console.error('[Figma Template GET] Layers error:', layersError)
      return NextResponse.json({ error: 'Failed to fetch layers' }, { status: 500 })
    }

    return NextResponse.json({
      template: template as DbFigmaTemplate,
      layers: (layers || []) as DbFigmaTemplateLayer[],
    })
  } catch (error) {
    console.error('[Figma Template GET] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json()

    // Verify ownership via RLS select
    const { data: existing } = await supabase
      .from('figma_templates')
      .select('id')
      .eq('id', id)
      .single()

    if (!existing) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // Validate and build template metadata updates
    const metaUpdates: Partial<Pick<DbFigmaTemplate, 'name' | 'width' | 'height' | 'background_type' | 'background_color' | 'background_stops' | 'preview_url'>> = {}

    if (body.name && typeof body.name === 'string') {
      metaUpdates.name = body.name.slice(0, 200)
    }
    if (body.width && typeof body.width === 'number' && body.width > 0 && body.width <= 10000) {
      metaUpdates.width = Math.round(body.width)
    }
    if (body.height && typeof body.height === 'number' && body.height > 0 && body.height <= 10000) {
      metaUpdates.height = Math.round(body.height)
    }
    if (body.background_type && VALID_BG_TYPES.includes(body.background_type)) {
      metaUpdates.background_type = body.background_type
      metaUpdates.background_color = typeof body.background_color === 'string' ? body.background_color : null
      metaUpdates.background_stops = Array.isArray(body.background_stops) ? body.background_stops : null
    }

    // Handle preview image upload (data URL → Supabase storage)
    if (body.preview_data_url && typeof body.preview_data_url === 'string') {
      // Size check before decoding
      if (body.preview_data_url.length > MAX_PREVIEW_BASE64_LENGTH) {
        console.warn('[Figma Template PUT] Preview data URL too large, skipping')
      } else {
        try {
          const match = body.preview_data_url.match(/^data:([^;]+);base64,(.+)$/)
          if (match) {
            const buffer = Buffer.from(match[2], 'base64')
            const filePath = `${user.id}/${id}/preview.png`

            const { createServiceClient } = await import('@/lib/supabase/server')
            const serviceClient = await createServiceClient()
            const { error: uploadErr } = await serviceClient.storage
              .from('figma_templates')
              .upload(filePath, buffer, { contentType: 'image/png', upsert: true })

            if (!uploadErr) {
              const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
              metaUpdates.preview_url = `${supabaseUrl}/storage/v1/object/public/figma_templates/${filePath}?v=${Date.now()}`
            }
          }
        } catch (previewErr) {
          console.warn('[Figma Template PUT] Preview upload failed:', previewErr)
        }
      }
    }

    if (Object.keys(metaUpdates).length > 0) {
      const { error: updateError } = await supabase
        .from('figma_templates')
        .update(metaUpdates)
        .eq('id', id)

      if (updateError) {
        console.error('[Figma Template PUT] Update error:', updateError)
        return NextResponse.json({ error: 'Failed to update template' }, { status: 500 })
      }
    }

    // Update layers in parallel (not sequential)
    if (body.layers && Array.isArray(body.layers)) {
      const layerPromises = body.layers
        .map((raw: any) => {
          const validated = validateLayerUpdate(raw)
          if (!validated) return null
          return supabase
            .from('figma_template_layers')
            .update(validated)
            .eq('template_id', id)
            .eq('layer_key', raw.layer_key)
        })
        .filter(Boolean)

      const results = await Promise.all(layerPromises)
      for (const result of results) {
        if (result?.error) {
          console.error('[Figma Template PUT] Layer update error:', result.error)
        }
      }
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Figma Template PUT] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await params

    // Delete template (CASCADE will delete layers)
    const { error: deleteError } = await supabase
      .from('figma_templates')
      .delete()
      .eq('id', id)

    if (deleteError) {
      console.error('[Figma Template DELETE] Error:', deleteError)
      return NextResponse.json({ error: 'Failed to delete template' }, { status: 500 })
    }

    // Clean up storage assets
    try {
      const { data: files } = await supabase.storage
        .from('figma_templates')
        .list(`${user.id}/${id}`)

      if (files && files.length > 0) {
        const paths = files.map(f => `${user.id}/${id}/${f.name}`)
        await supabase.storage.from('figma_templates').remove(paths)
      }

      // Also try to clean up assets subfolder
      const { data: assetFiles } = await supabase.storage
        .from('figma_templates')
        .list(`${user.id}/${id}/assets`)

      if (assetFiles && assetFiles.length > 0) {
        const assetPaths = assetFiles.map(f => `${user.id}/${id}/assets/${f.name}`)
        await supabase.storage.from('figma_templates').remove(assetPaths)
      }
    } catch (storageErr) {
      console.warn('[Figma Template DELETE] Storage cleanup warning:', storageErr)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[Figma Template DELETE] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
