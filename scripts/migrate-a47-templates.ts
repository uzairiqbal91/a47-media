/**
 * Migration script: Insert all 21 A47 hardcoded carousel templates into
 * figma_templates + figma_template_layers database tables.
 *
 * Usage: npx tsx scripts/migrate-a47-templates.ts
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY env vars.
 * Uses service client to bypass RLS.
 *
 * Safe to re-run: uses upsert on (template_slug) for templates and
 * deletes+re-inserts layers for idempotency.
 */

import { createClient } from '@supabase/supabase-js'
import { TEMPLATE_LAYERS, CANVAS_WIDTH, CANVAS_HEIGHT } from '../src/lib/carousel/template-layers'
import type { TemplateLayerDef } from '../src/lib/carousel/template-layers'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

/** System publisher ID — we use a deterministic UUID for the "A47 System" user */
const SYSTEM_PUBLISHER_ID = '00000000-0000-0000-0000-000000000000'

const TEMPLATE_DISPLAY_NAMES: Record<string, string> = {
  breaking_news_text: 'Breaking News - Text Only',
  breaking_news_sad: 'Breaking News - Sad',
  breaking_news_neutral: 'Breaking News - Neutral',
  breaking_news_shape: 'Breaking News - Shape',
  news_carousel_1: 'News Carousel 1',
  news_carousel_2: 'News Carousel 2',
  news_carousel_4: 'News Carousel 4',
  news_carousel_5: 'News Carousel 5',
  news_carousel_6: 'News Carousel 6',
  lifestyle_1: 'Lifestyle 1',
  lifestyle_2: 'Lifestyle 2 - Quote',
  timeline_1: 'Timeline 1',
  timeline_2: 'Timeline 2',
  timeline_3: 'Timeline 3',
  timeline_4: 'Timeline 4',
  instagram_post_9: 'Instagram Post 9',
  instagram_post_12: 'Instagram Post 12',
  circle_shape_2: 'Circle Shape 2',
  circle_shape_3: 'Circle Shape 3',
  circle_shape_4: 'Circle Shape 4',
  weather_color_overlay: 'Weather - Color Overlay',
  end_slide_1: 'End Slide 1',
  end_slide_2: 'End Slide 2',
  end_slide_3: 'End Slide 3',
  end_slide_4: 'End Slide 4',
}

function layerTypeToDb(type: TemplateLayerDef['type']): string {
  // Map 'shape' TemplateLayerDef type to 'shape' DB layer_type
  return type
}

async function migrate() {
  console.log('Starting A47 template migration...')
  console.log(`Templates to migrate: ${Object.keys(TEMPLATE_LAYERS).length}`)

  let successCount = 0
  let errorCount = 0

  for (const [slug, layerDefs] of Object.entries(TEMPLATE_LAYERS)) {
    const displayName = TEMPLATE_DISPLAY_NAMES[slug] || slug.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())

    try {
      // Upsert the template (idempotent)
      const { data: template, error: tplError } = await supabase
        .from('figma_templates')
        .upsert(
          {
            publisher_id: SYSTEM_PUBLISHER_ID,
            name: displayName,
            template_slug: slug,
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            background_type: 'solid',
            background_color: '#12122E',
            is_system: true,
          },
          { onConflict: 'publisher_id,template_slug' }
        )
        .select('id')
        .single()

      if (tplError) {
        console.error(`  [ERROR] Template "${slug}": ${tplError.message}`)
        errorCount++
        continue
      }

      const templateId = template.id

      // Delete existing layers for this template (clean re-insert)
      await supabase
        .from('figma_template_layers')
        .delete()
        .eq('template_id', templateId)

      // Insert layers
      if (layerDefs.length > 0) {
        const layerRows = layerDefs.map((def, index) => ({
          template_id: templateId,
          layer_key: `${slug}_${def.name}`,
          layer_order: def.zIndex,
          name: def.name,
          layer_type: layerTypeToDb(def.type),
          x: def.defaultPosition.x,
          y: def.defaultPosition.y,
          width: def.defaultSize.width,
          height: def.defaultSize.height,
          opacity: def.defaultOpacity ?? 1.0,
          rotation: 0,
          visible: true,
          requires_input: def.editable && (def.contentKey != null || def.imageSource === 'input'),
          input_name: def.contentKey || null,
          asset_url: def.staticAssetUrl || null,
          fill_color: def.fillColor || null,
          border_radius: 0,
          font_family: def.defaultFontFamily || null,
          font_weight: def.defaultFontWeight ? parseInt(def.defaultFontWeight) || null : null,
          font_size: def.defaultFontSize || null,
          text_color: def.defaultColor || null,
          text_align: def.defaultTextAlign || null,
          line_height: def.defaultLineHeight || null,
          letter_spacing: null,
          text_content: null,
          min_words: null,
          max_words: null,
          max_characters: null,
        }))

        const { error: layerError } = await supabase
          .from('figma_template_layers')
          .insert(layerRows)

        if (layerError) {
          console.error(`  [ERROR] Layers for "${slug}": ${layerError.message}`)
          errorCount++
          continue
        }
      }

      console.log(`  [OK] ${displayName} (${slug}) — ${layerDefs.length} layers`)
      successCount++
    } catch (err) {
      console.error(`  [ERROR] ${slug}: ${err}`)
      errorCount++
    }
  }

  console.log(`\nMigration complete: ${successCount} succeeded, ${errorCount} failed`)
}

migrate().catch(console.error)
