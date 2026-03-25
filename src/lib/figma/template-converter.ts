/**
 * Template Converter: Figma plugin JSON → Supabase DB
 *
 * Orchestrates: flattenPluginJson() → detectLayers() → upload assets → DB insert
 * Runs server-side in the /api/figma/convert route.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { flattenPluginJson } from './flatten-plugin-json'
import { detectLayers, type DetectedLayer, type DetectedAsset } from './layer-detector'

interface PluginFrame {
  name: string
  id: string
  type: string
  width: number
  height: number
  background?: any[]
  children: any[]
  framePreview?: string
  [key: string]: any
}

interface PluginJson {
  plugin_version?: string
  export_date?: string
  source_file?: string
  pages: {
    name: string
    id: string
    frames: PluginFrame[]
  }[]
}

interface ConvertedTemplate {
  id: string
  name: string
  layerCount: number
  inputFieldCount: number
}

export interface ConvertResult {
  templates: ConvertedTemplate[]
  warnings: string[]
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'template'
}

function rgbaToHex(color: { r: number; g: number; b: number; a?: number }): string {
  const r = Math.round(color.r * 255)
  const g = Math.round(color.g * 255)
  const b = Math.round(color.b * 255)
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`
}

function extractBackground(frame: PluginFrame): {
  type: 'solid' | 'gradient' | 'none'
  color?: string
  stops?: { position: number; color: string }[]
} {
  const bg = frame.background || frame.fills
  if (!bg || !Array.isArray(bg) || bg.length === 0) return { type: 'none' }

  // Check for gradient
  const gradFill = bg.find((f: any) =>
    f.type === 'GRADIENT_LINEAR' || f.type === 'GRADIENT_RADIAL' || f.type === 'GRADIENT_ANGULAR'
  )
  if (gradFill?.gradientStops) {
    return {
      type: 'gradient',
      stops: gradFill.gradientStops.map((s: any) => ({
        position: s.position ?? 0,
        color: s.color ? rgbaToHex(s.color) : '#000000',
      })),
    }
  }

  // Check for solid
  const solidFill = bg.find((f: any) => f.type === 'SOLID' && f.color)
  if (solidFill) {
    return { type: 'solid', color: rgbaToHex(solidFill.color) }
  }

  return { type: 'none' }
}

async function resolveBase64(
  serviceClient: SupabaseClient,
  base64OrStaged: string,
): Promise<Buffer> {
  // If the client pre-uploaded to staging, download from storage
  if (base64OrStaged.startsWith('__staged__:')) {
    const storagePath = base64OrStaged.replace('__staged__:', '')
    const { data, error } = await serviceClient.storage
      .from('figma_templates')
      .download(storagePath)

    if (error || !data) {
      throw new Error(`Failed to download staged file ${storagePath}: ${error?.message}`)
    }

    const arrayBuffer = await data.arrayBuffer()
    return Buffer.from(arrayBuffer)
  }

  // Otherwise it's inline base64
  let b64 = base64OrStaged
  if (b64.includes(',')) b64 = b64.split(',')[1]
  return Buffer.from(b64, 'base64')
}

async function uploadAsset(
  serviceClient: SupabaseClient,
  userId: string,
  templateId: string,
  asset: DetectedAsset,
): Promise<string | null> {
  try {
    const buffer = await resolveBase64(serviceClient, asset.base64)
    const filePath = `${userId}/${templateId}/assets/${asset.layerKey}.png`

    const { error } = await serviceClient.storage
      .from('figma_templates')
      .upload(filePath, buffer, {
        contentType: 'image/png',
        upsert: true,
      })

    if (error) {
      console.error(`[template-converter] Failed to upload asset ${asset.layerKey}:`, error.message)
      return null
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    return `${supabaseUrl}/storage/v1/object/public/figma_templates/${filePath}`
  } catch (err) {
    console.error(`[template-converter] Asset upload error for ${asset.layerKey}:`, err)
    return null
  }
}

async function uploadPreview(
  serviceClient: SupabaseClient,
  userId: string,
  templateId: string,
  base64Preview: string,
): Promise<string | null> {
  try {
    const buffer = await resolveBase64(serviceClient, base64Preview)
    const filePath = `${userId}/${templateId}/preview.png`

    const { error } = await serviceClient.storage
      .from('figma_templates')
      .upload(filePath, buffer, {
        contentType: 'image/png',
        upsert: true,
      })

    if (error) {
      console.error(`[template-converter] Failed to upload preview:`, error.message)
      return null
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    return `${supabaseUrl}/storage/v1/object/public/figma_templates/${filePath}`
  } catch (err) {
    console.error(`[template-converter] Preview upload error:`, err)
    return null
  }
}

export async function convertFigmaToTemplate(
  pluginJson: PluginJson,
  userId: string,
  serviceClient: SupabaseClient,
): Promise<ConvertResult> {
  const warnings: string[] = []
  const templates: ConvertedTemplate[] = []

  // Debug: log raw children structure BEFORE flattening to see nesting + clipsContent
  function logChildTree(children: any[], indent = 0) {
    for (const c of children) {
      const prefix = '  '.repeat(indent)
      const hasClip = c.clipsContent ? ' [CLIPS]' : ''
      const childCount = c.children?.length ? ` (${c.children.length} children)` : ''
      const fills = c.fills?.map((f: any) => f.type).join(',') || ''
      console.log(`${prefix}[raw-pre-flatten] "${c.name}" type=${c.type} pos=(${c.x},${c.y}) size=${c.width}x${c.height}${hasClip}${childCount} fills=[${fills}]`)
      if (c.children?.length) logChildTree(c.children, indent + 1)
    }
  }
  for (const page of pluginJson.pages) {
    for (const frame of page.frames) {
      console.log(`[raw-pre-flatten] Frame "${frame.name}" ${frame.width}x${frame.height} clipsContent=${frame.clipsContent}`)
      logChildTree(frame.children)
    }
  }

  // Flatten nested frames
  const { pluginJson: flattened } = flattenPluginJson(pluginJson)

  if (!flattened?.pages) {
    return { templates: [], warnings: ['No pages found in plugin JSON'] }
  }

  for (const page of flattened.pages) {
    for (const frame of page.frames) {
      try {
        // Detect layers
        const { layers: detectedLayers, assets, warnings: detectionWarnings } =
          detectLayers(frame.children, frame.width, frame.height)

        warnings.push(...detectionWarnings)

        if (detectedLayers.length === 0) {
          warnings.push(`Frame "${frame.name}" has no detectable layers, skipping`)
          continue
        }

        // Generate unique slug
        const baseSlug = slugify(frame.name)
        const timestamp = Date.now()
        const slug = `${baseSlug}-${timestamp}`

        // Extract background
        const background = extractBackground(frame)

        // Insert template row (use service client to bypass RLS for server-side insert)
        const { data: templateRow, error: insertError } = await serviceClient
          .from('figma_templates')
          .insert({
            publisher_id: userId,
            name: frame.name,
            template_slug: slug,
            width: frame.width,
            height: frame.height,
            background_type: background.type,
            background_color: background.color || null,
            background_stops: background.stops || null,
          })
          .select('id')
          .single()

        if (insertError || !templateRow) {
          console.error(`[template-converter] Failed to insert template "${frame.name}":`, insertError)
          warnings.push(`Failed to save template "${frame.name}": ${insertError?.message}`)
          continue
        }

        const templateId = templateRow.id

        // Upload assets in parallel
        const assetUrlMap = new Map<string, string>()
        if (assets.length > 0) {
          const uploadResults = await Promise.all(
            assets.map(async (asset) => {
              const url = await uploadAsset(serviceClient, userId, templateId, asset)
              return { layerKey: asset.layerKey, url }
            })
          )
          for (const { layerKey, url } of uploadResults) {
            if (url) assetUrlMap.set(layerKey, url)
          }
        }

        // Upload frame preview (thumbnail for template cards)
        let previewUrl: string | null = null
        if (frame.framePreview) {
          previewUrl = await uploadPreview(serviceClient, userId, templateId, frame.framePreview)

          // Also upload as composite.png — the full Figma composite used for rendering base.
          // This survives editor auto-capture which overwrites preview.png.
          try {
            const compBuffer = await resolveBase64(serviceClient, frame.framePreview)
            const compPath = `${userId}/${templateId}/composite.png`
            await serviceClient.storage
              .from('figma_templates')
              .upload(compPath, compBuffer, { contentType: 'image/png', upsert: true })
          } catch (compErr) {
            console.warn('[template-converter] Composite upload warning:', compErr)
          }
        }

        // Update preview URL on template
        if (previewUrl) {
          await serviceClient
            .from('figma_templates')
            .update({ preview_url: previewUrl })
            .eq('id', templateId)
        }

        // Insert layer rows
        const layerRows = detectedLayers.map((layer: DetectedLayer, index: number) => ({
          template_id: templateId,
          layer_key: layer.layerKey,
          layer_order: index,
          name: layer.name,
          layer_type: layer.type,
          x: layer.x,
          y: layer.y,
          width: layer.width,
          height: layer.height,
          opacity: layer.opacity,
          rotation: layer.rotation,
          visible: layer.visible,
          requires_input: layer.requiresInput,
          input_name: layer.inputName || null,
          asset_url: assetUrlMap.get(layer.layerKey) || null,
          clip_mask_url: null,
          clip_bounds: layer.clipBounds || null,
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
          console.error(`[template-converter] Failed to insert layers for "${frame.name}":`, layersError)
          warnings.push(`Failed to save layers for "${frame.name}": ${layersError.message}`)
          // Clean up the template row since layers failed
          await serviceClient.from('figma_templates').delete().eq('id', templateId)
          continue
        }

        const inputCount = detectedLayers.filter(l => l.requiresInput).length

        templates.push({
          id: templateId,
          name: frame.name,
          layerCount: detectedLayers.length,
          inputFieldCount: inputCount,
        })

        console.log(`[template-converter] Created template "${frame.name}" (${templateId}): ${detectedLayers.length} layers, ${inputCount} inputs`)
      } catch (err) {
        console.error(`[template-converter] Error processing frame "${frame.name}":`, err)
        warnings.push(`Error processing frame "${frame.name}": ${err instanceof Error ? err.message : 'Unknown error'}`)
      }
    }
  }

  return { templates, warnings }
}
