import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { DbFigmaTemplate, DbFigmaTemplateLayer } from '@/lib/figma/types'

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

    // Fetch template (RLS ensures ownership)
    const { data: template, error: tplError } = await supabase
      .from('figma_templates')
      .select('*')
      .eq('id', id)
      .single()

    if (tplError || !template) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // Fetch layers
    const { data: layers, error: layersError } = await supabase
      .from('figma_template_layers')
      .select('*')
      .eq('template_id', id)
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

    // Update template metadata
    const metaUpdates: Record<string, any> = {}
    if (body.name) metaUpdates.name = body.name
    if (body.width) metaUpdates.width = body.width
    if (body.height) metaUpdates.height = body.height
    if (body.background_type) {
      metaUpdates.background_type = body.background_type
      metaUpdates.background_color = body.background_color || null
      metaUpdates.background_stops = body.background_stops || null
    }

    // Handle preview image upload (data URL → Supabase storage)
    if (body.preview_data_url && typeof body.preview_data_url === 'string') {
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
            // Add cache-busting param so browser fetches the updated preview
            metaUpdates.preview_url = `${supabaseUrl}/storage/v1/object/public/figma_templates/${filePath}?v=${Date.now()}`
          }
        }
      } catch (previewErr) {
        console.warn('[Figma Template PUT] Preview upload failed:', previewErr)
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

    // Update layers if provided
    if (body.layers && Array.isArray(body.layers)) {
      for (const layerUpdate of body.layers) {
        if (!layerUpdate.layer_key) continue

        const { error: layerError } = await supabase
          .from('figma_template_layers')
          .update({
            layer_order: layerUpdate.layer_order,
            layer_type: layerUpdate.layer_type,
            name: layerUpdate.name,
            x: layerUpdate.x,
            y: layerUpdate.y,
            width: layerUpdate.width,
            height: layerUpdate.height,
            opacity: layerUpdate.opacity,
            rotation: layerUpdate.rotation,
            visible: layerUpdate.visible,
            requires_input: layerUpdate.requires_input,
            input_name: layerUpdate.input_name,
            fill_color: layerUpdate.fill_color,
            clip_bounds: layerUpdate.clip_bounds,
            border_radius: layerUpdate.border_radius,
            gradient_stops: layerUpdate.gradient_stops,
            font_family: layerUpdate.font_family,
            font_weight: layerUpdate.font_weight,
            font_size: layerUpdate.font_size,
            text_color: layerUpdate.text_color,
            text_align: layerUpdate.text_align,
            line_height: layerUpdate.line_height,
            letter_spacing: layerUpdate.letter_spacing,
            text_content: layerUpdate.text_content,
            min_words: layerUpdate.min_words,
            max_words: layerUpdate.max_words,
            max_characters: layerUpdate.max_characters,
          })
          .eq('template_id', id)
          .eq('layer_key', layerUpdate.layer_key)

        if (layerError) {
          console.error(`[Figma Template PUT] Layer update error for ${layerUpdate.layer_key}:`, layerError)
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
