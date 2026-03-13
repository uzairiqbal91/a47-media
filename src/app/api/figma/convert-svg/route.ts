import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'
import type { DraftFigmaTemplate } from '@/lib/figma/types'
import { mapTemplateToBackend } from '@/lib/figma/api'
import type { FigmaCanvasTemplate } from '@/lib/figma/types'

export const maxDuration = 60

const FIGMA_API_URL = process.env.FIGMA_API_URL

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

    const templateId = template.id || crypto.randomUUID()
    const warnings: string[] = []

    // Upload embedded images to Supabase storage
    const serviceClient = await createServiceClient()
    const imageUrlMap = new Map<string, string>()

    for (const img of images) {
      try {
        const { buffer, contentType, ext } = decodeDataUri(img.dataUri)
        const storagePath = `${user.id}/${templateId}/${img.layerId}.${ext}`

        const { error: uploadError } = await serviceClient.storage
          .from('figma_templates')
          .upload(storagePath, buffer, {
            contentType,
            upsert: true,
          })

        if (uploadError) {
          console.error(`[SVG Convert] Image upload failed for ${img.layerId}:`, uploadError)
          warnings.push(`Failed to upload image for layer ${img.layerId}`)
          continue
        }

        const { data: { publicUrl } } = serviceClient.storage
          .from('figma_templates')
          .getPublicUrl(storagePath)

        imageUrlMap.set(img.layerId, publicUrl)
      } catch (err) {
        console.error(`[SVG Convert] Image decode failed for ${img.layerId}:`, err)
        warnings.push(`Failed to process image for layer ${img.layerId}`)
      }
    }

    // Replace base64 data URIs with Supabase public URLs in layers
    for (const layer of template.layers) {
      if (layer.assetUrl && imageUrlMap.has(layer.id)) {
        layer.assetUrl = imageUrlMap.get(layer.id)!
      } else if (layer.assetUrl?.startsWith('data:')) {
        // Data URI that wasn't in the images array — remove it to avoid bloating the DB
        delete layer.assetUrl
        warnings.push(`Layer "${layer.name}" had embedded image that was not uploaded`)
      }
    }

    // Convert to backend format using existing mapper
    const fullTemplate: FigmaCanvasTemplate = {
      ...template,
      id: templateId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      userId: user.id,
    }
    const backendData = mapTemplateToBackend(fullTemplate)

    // Store template via VPS backend if available, otherwise store directly in user_templates
    if (FIGMA_API_URL) {
      try {
        const storageConfig = {
          supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
          supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
          bucket: 'figma_templates',
          path_prefix: `${user.id}`,
        }

        const backendRes = await fetch(
          `${FIGMA_API_URL}/api/a47/templates/${encodeURIComponent(templateId)}`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              storage_config: storageConfig,
              updates: backendData,
            }),
          }
        )

        if (!backendRes.ok) {
          const errData = await backendRes.json().catch(() => ({}))
          console.error('[SVG Convert] VPS backend error:', errData)
          warnings.push('Template saved locally but VPS sync failed')
        }
      } catch (err) {
        console.error('[SVG Convert] VPS backend unreachable:', err)
        warnings.push('Template saved locally but VPS sync failed')
      }
    }

    // Insert ownership record in user_templates
    const { error: insertError } = await supabase
      .from('user_templates')
      .upsert({
        publisher_id: user.id,
        figma_template_id: templateId,
        name: template.name,
        preview_url: null,
        storage_bucket: 'figma_templates',
        template_data: backendData,
      }, { onConflict: 'publisher_id,figma_template_id' })

    if (insertError) {
      console.error('[SVG Convert] Failed to insert ownership:', insertError)
      return NextResponse.json({ error: 'Failed to save template' }, { status: 500 })
    }

    return NextResponse.json({
      templates_created: 1,
      templates: [{
        template_id: templateId,
        name: template.name,
        input_fields: backendData.input_fields || [],
        word_limits: backendData.word_limits || {},
      }],
      warnings,
    })
  } catch (error) {
    console.error('[SVG Convert] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * Decode a data URI into a Buffer + content type + file extension
 */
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
