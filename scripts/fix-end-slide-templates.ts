/**
 * Replace end_slide system templates with the exact layers from an existing
 * figma_template (the user's working End Slide template).
 *
 * Usage: npx tsx scripts/fix-end-slide-templates.ts
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing env vars')
  process.exit(1)
}

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const END_SLIDE_SLUGS = ['end_slide_1', 'end_slide_2', 'end_slide_3', 'end_slide_4']
const SOURCE_TEMPLATE_ID = 'b91b34a6-dc02-458f-a9ca-940e2907f667'
const SOURCE_PREVIEW =
  'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/figma_templates/df3e06de-549e-4568-90bd-865d0c83d7f8/b91b34a6-dc02-458f-a9ca-940e2907f667/preview.png?v=1774962293432'

async function main() {
  // Fetch source layers from figma_template_layers
  const { data: sourceLayers, error: fetchErr } = await sb
    .from('figma_template_layers')
    .select('*')
    .eq('template_id', SOURCE_TEMPLATE_ID)
    .order('layer_order')

  if (fetchErr || !sourceLayers) {
    console.error('Failed to fetch source layers:', fetchErr?.message)
    process.exit(1)
  }
  console.log('Source layers fetched:', sourceLayers.length)

  for (const slug of END_SLIDE_SLUGS) {
    // Get existing system template
    const { data: existing } = await sb
      .from('system_templates')
      .select('id')
      .eq('template_slug', slug)
      .single()

    if (!existing) {
      console.error('No system template found for:', slug)
      continue
    }

    // Delete existing layers
    const { error: delErr } = await sb
      .from('system_template_layers')
      .delete()
      .eq('template_id', existing.id)

    if (delErr) {
      console.error(slug + ': Failed to delete old layers:', delErr.message)
      continue
    }

    // Update template metadata
    const { error: updErr } = await sb
      .from('system_templates')
      .update({
        name: 'End Slide',
        background_type: 'gradient',
        background_color: null,
        background_stops: [
          { color: '#0a0a1f', position: 0 },
          { color: '#040416', position: 1 },
        ],
        preview_url: SOURCE_PREVIEW,
      })
      .eq('id', existing.id)

    if (updErr) {
      console.error(slug + ': Failed to update template:', updErr.message)
      continue
    }

    // Insert layers copied from source (same asset URLs, same everything)
    const newLayers = sourceLayers.map((l) => ({
      template_id: existing.id,
      layer_key: l.layer_key,
      layer_order: l.layer_order,
      name: l.name,
      layer_type: l.layer_type,
      x: l.x,
      y: l.y,
      width: l.width,
      height: l.height,
      opacity: l.opacity,
      rotation: l.rotation,
      visible: l.visible,
      requires_input: l.requires_input,
      input_name: l.input_name,
      asset_url: l.asset_url,
      clip_mask_url: l.clip_mask_url,
      fill_color: l.fill_color,
      border_radius: l.border_radius,
      gradient_stops: l.gradient_stops,
      font_family: l.font_family,
      font_weight: l.font_weight,
      font_size: l.font_size,
      text_color: l.text_color,
      text_align: l.text_align,
      line_height: l.line_height,
      letter_spacing: l.letter_spacing,
      text_content: l.text_content,
      min_words: l.min_words,
      max_words: l.max_words,
      max_characters: l.max_characters,
    }))

    const { error: insertErr } = await sb
      .from('system_template_layers')
      .insert(newLayers)

    if (insertErr) {
      console.error(slug + ': Failed to insert layers:', insertErr.message)
    } else {
      console.log(slug + ': Updated with ' + newLayers.length + ' layers')
    }
  }

  // Verify
  console.log('\nVerification:')
  for (const slug of END_SLIDE_SLUGS) {
    const { data: t } = await sb
      .from('system_templates')
      .select('id')
      .eq('template_slug', slug)
      .single()

    if (!t) continue

    const { count } = await sb
      .from('system_template_layers')
      .select('*', { count: 'exact', head: true })
      .eq('template_id', t.id)

    const { data: textLayers } = await sb
      .from('system_template_layers')
      .select('input_name')
      .eq('template_id', t.id)
      .eq('requires_input', true)

    const fields = (textLayers || []).map((l) => l.input_name).join(', ')
    console.log(slug + ': ' + count + ' layers, fields=[' + fields + ']')
  }
}

main().catch((err) => {
  console.error('Fatal:', err)
  process.exit(1)
})
