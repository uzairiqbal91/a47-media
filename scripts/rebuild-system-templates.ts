/**
 * Rebuild system templates from actual Figma JSON exports.
 *
 * Deletes all existing system_templates + system_template_layers,
 * then re-processes each Figma JSON through the flatten → detect pipeline
 * with exact n8n text limits.
 *
 * Usage: npx tsx scripts/rebuild-system-templates.ts
 *
 * Requires .env.local with NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { flattenPluginJson } from '../src/lib/figma/flatten-plugin-json'
import { detectLayers, type DetectedLayer, type DetectedAsset } from '../src/lib/figma/layer-detector'
import type { PluginJson } from '../src/lib/figma/types'

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

const FIGMA_DIR = '/Users/mac/Downloads/a47-figma-templates'
const STORAGE_BUCKET = 'figma_templates'
const STORAGE_PREFIX = 'system'

// ---------------------------------------------------------------------------
// Frame name → slug mapping
// ---------------------------------------------------------------------------

const FRAME_TO_SLUG: Record<string, string | string[]> = {
  'Breaking News - Text': 'breaking_news_text',
  'Breaking News - Sad': 'breaking_news_sad',
  'Breaking News - Neutral': 'breaking_news_neutral',
  'Breaking News - Shape': 'breaking_news_shape',
  'News Carousel - 1': 'news_carousel_1',
  'News Carousel - 2': 'news_carousel_2',
  'News Carousel - 3': 'news_carousel_3',
  'News Carousel - 4': 'news_carousel_4',
  'News Carousel - 5': 'news_carousel_5',
  'News Carousel - 6': 'news_carousel_6',
  'Lifestyle Carousel - 1': 'lifestyle_1',
  'Lifestyle Carousel - 2': 'lifestyle_2',
  'Timeline Carousel - 1': 'timeline_1',
  'Timeline Carousel - 2': 'timeline_2',
  'Timeline Carousel - 3': 'timeline_3',
  'Timeline Carousel - 4': 'timeline_4',
  'Carousel Circle Shape - 1': 'circle_shape_1',
  'Carousel Circle Shape - 2': 'circle_shape_2',
  'Carousel Circle Shape - 3': 'circle_shape_3',
  'Carousel Circle Shape - 4': 'circle_shape_4',
  'Weather Update - Color Overlay': 'weather_color_overlay',
  'Instagram post - 9': 'instagram_post_9',
  'Instagram post - 12': 'instagram_post_12',
  'End Slide': ['end_slide_1', 'end_slide_2', 'end_slide_3', 'end_slide_4'],
}

// ---------------------------------------------------------------------------
// n8n text limits per slug per field
// ---------------------------------------------------------------------------

interface TextLimits {
  minWords: number
  maxWords: number
  maxChars: number
}

const N8N_TEXT_LIMITS: Record<string, Record<string, TextLimits>> = {
  breaking_news_text: {
    headline: { minWords: 8, maxWords: 12, maxChars: 79 },
    banner_text: { minWords: 1, maxWords: 3, maxChars: 13 },
  },
  breaking_news_sad: {
    headline: { minWords: 8, maxWords: 12, maxChars: 79 },
    banner_text: { minWords: 1, maxWords: 3, maxChars: 13 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  breaking_news_neutral: {
    headline: { minWords: 8, maxWords: 12, maxChars: 70 },
    banner_text: { minWords: 1, maxWords: 3, maxChars: 13 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  breaking_news_shape: {
    headline: { minWords: 8, maxWords: 12, maxChars: 70 },
    banner_text: { minWords: 1, maxWords: 3, maxChars: 13 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  news_carousel_1: {
    headline: { minWords: 10, maxWords: 18, maxChars: 94 },
    subtitle: { minWords: 3, maxWords: 6, maxChars: 19 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  news_carousel_2: {
    headline: { minWords: 25, maxWords: 40, maxChars: 186 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  news_carousel_3: {
    headline: { minWords: 7, maxWords: 11, maxChars: 62 },
    quote_text: { minWords: 15, maxWords: 19, maxChars: 116 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  news_carousel_4: {
    subtitle: { minWords: 4, maxWords: 8, maxChars: 37 },
    headline: { minWords: 62, maxWords: 66, maxChars: 379 },
  },
  news_carousel_5: {
    headline: { minWords: 35, maxWords: 50, maxChars: 240 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  news_carousel_6: {
    headline: { minWords: 35, maxWords: 50, maxChars: 257 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  lifestyle_1: {
    headline: { minWords: 8, maxWords: 14, maxChars: 61 },
    subtitle: { minWords: 20, maxWords: 35, maxChars: 140 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  lifestyle_2: {
    quote_text: { minWords: 15, maxWords: 40, maxChars: 213 },
    speaker_name: { minWords: 1, maxWords: 4, maxChars: 10 },
    speaker_title: { minWords: 2, maxWords: 6, maxChars: 16 },
  },
  timeline_1: {
    headline: { minWords: 6, maxWords: 10, maxChars: 46 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  timeline_2: {
    headline: { minWords: 20, maxWords: 40, maxChars: 195 },
    date: { minWords: 2, maxWords: 3, maxChars: 8 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  timeline_3: {
    headline: { minWords: 20, maxWords: 40, maxChars: 195 },
    date: { minWords: 2, maxWords: 3, maxChars: 8 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  timeline_4: {
    headline: { minWords: 20, maxWords: 40, maxChars: 195 },
    date: { minWords: 2, maxWords: 3, maxChars: 8 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  circle_shape_1: {
    headline: { minWords: 3, maxWords: 7, maxChars: 21 },
    subtitle: { minWords: 6, maxWords: 10, maxChars: 43 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  circle_shape_2: {
    subtitle: { minWords: 1, maxWords: 4, maxChars: 10 },
    headline: { minWords: 47, maxWords: 51, maxChars: 285 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  circle_shape_3: {
    subtitle: { minWords: 1, maxWords: 5, maxChars: 22 },
    headline: { minWords: 47, maxWords: 51, maxChars: 303 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  circle_shape_4: {
    subtitle: { minWords: 1, maxWords: 4, maxChars: 12 },
    headline: { minWords: 82, maxWords: 86, maxChars: 530 },
  },
  weather_color_overlay: {
    headline: { minWords: 6, maxWords: 10, maxChars: 56 },
    banner_text: { minWords: 1, maxWords: 4, maxChars: 14 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  instagram_post_9: {
    headline: { minWords: 2, maxWords: 5, maxChars: 25 },
    subtitle: { minWords: 10, maxWords: 20, maxChars: 120 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  instagram_post_12: {
    headline: { minWords: 2, maxWords: 5, maxChars: 25 },
    subtitle: { minWords: 30, maxWords: 60, maxChars: 350 },
    credit: { minWords: 1, maxWords: 4, maxChars: 17 },
  },
  end_slide_1: {
    headline: { minWords: 8, maxWords: 15, maxChars: 52 },
    cta_text: { minWords: 4, maxWords: 8, maxChars: 33 },
  },
  end_slide_2: {
    headline: { minWords: 8, maxWords: 15, maxChars: 52 },
    cta_text: { minWords: 4, maxWords: 8, maxChars: 33 },
  },
  end_slide_3: {
    headline: { minWords: 8, maxWords: 15, maxChars: 52 },
    cta_text: { minWords: 4, maxWords: 8, maxChars: 33 },
  },
  end_slide_4: {
    headline: { minWords: 8, maxWords: 15, maxChars: 52 },
    cta_text: { minWords: 4, maxWords: 8, maxChars: 33 },
  },
}

// ---------------------------------------------------------------------------
// Background extraction (same as template-converter.ts)
// ---------------------------------------------------------------------------

function extractBackground(frame: any): {
  type: 'solid' | 'gradient' | 'none'
  color?: string
  stops?: { position: number; color: string }[]
} {
  const bg = frame.background || frame.fills
  if (!bg || !Array.isArray(bg) || bg.length === 0) return { type: 'none' }

  const gradFill = bg.find(
    (f: any) =>
      f.type === 'GRADIENT_LINEAR' ||
      f.type === 'GRADIENT_RADIAL' ||
      f.type === 'GRADIENT_ANGULAR',
  )
  if (gradFill?.gradientStops) {
    return {
      type: 'gradient',
      stops: gradFill.gradientStops.map((s: any) => ({
        position: s.position ?? 0,
        color: s.color
          ? `rgba(${Math.round(s.color.r * 255)},${Math.round(s.color.g * 255)},${Math.round(s.color.b * 255)},${s.color.a ?? 1})`
          : '#000000',
      })),
    }
  }

  const solidFill = bg.find((f: any) => f.type === 'SOLID' && f.color)
  if (solidFill) {
    const c = solidFill.color
    const hex =
      '#' +
      [c.r, c.g, c.b]
        .map((v: number) =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    return { type: 'solid', color: hex }
  }

  return { type: 'none' }
}

// ---------------------------------------------------------------------------
// Input name remapping
// ---------------------------------------------------------------------------

/**
 * After detectLayers, validate detected inputName values match the n8n field
 * set for the slug. If they don't, remap based on font-size ranking.
 */
function remapInputNames(
  layers: DetectedLayer[],
  slug: string,
): string[] {
  const warnings: string[] = []
  const limits = N8N_TEXT_LIMITS[slug]
  if (!limits) return warnings

  const expectedFields = new Set(Object.keys(limits))
  const textLayers = layers.filter(l => l.type === 'text' && l.requiresInput)

  // Check which expected fields are already correctly assigned
  const assignedFields = new Set(textLayers.map(l => l.inputName).filter(Boolean))
  const missingFields = Array.from(expectedFields).filter(f => !assignedFields.has(f))
  const extraFields = textLayers.filter(l => l.inputName && !expectedFields.has(l.inputName))

  if (missingFields.length === 0) return warnings // All good

  // Sort unmatched layers by font size descending for ranking
  const unmatchedBySize = [...extraFields].sort(
    (a, b) => (b.fontSize ?? 0) - (a.fontSize ?? 0),
  )

  // Sort missing fields by their expected role:
  // headline > subtitle > quote_text > banner_text > body_text > speaker_name > speaker_title > cta_text > date > credit
  const fieldPriority: Record<string, number> = {
    headline: 0,
    subtitle: 1,
    quote_text: 2,
    banner_text: 3,
    body_text: 4,
    speaker_name: 5,
    speaker_title: 6,
    cta_text: 7,
    date: 8,
    credit: 9,
  }
  const sortedMissing = [...missingFields].sort(
    (a, b) => (fieldPriority[a] ?? 99) - (fieldPriority[b] ?? 99),
  )

  // Assign missing fields to unmatched layers by size rank
  for (let i = 0; i < sortedMissing.length && i < unmatchedBySize.length; i++) {
    const layer = unmatchedBySize[i]
    const newName = sortedMissing[i]
    warnings.push(`  Remap: "${layer.inputName}" → "${newName}" (layer "${layer.name}", fontSize=${layer.fontSize})`)
    layer.inputName = newName
  }

  // If we still have missing fields, check if any non-input text layers could be promoted
  const stillMissing = sortedMissing.slice(unmatchedBySize.length)
  if (stillMissing.length > 0) {
    warnings.push(`  WARNING: Could not map fields: ${stillMissing.join(', ')}`)
  }

  return warnings
}

// ---------------------------------------------------------------------------
// Asset upload
// ---------------------------------------------------------------------------

async function uploadAssetBuffer(
  slug: string,
  layerKey: string,
  base64: string,
  filename: string,
): Promise<string | null> {
  let b64 = base64
  if (b64.includes(',')) b64 = b64.split(',')[1]
  const buffer = Buffer.from(b64, 'base64')

  const filePath = `${STORAGE_PREFIX}/${slug}/assets/${filename}`

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(filePath, buffer, {
      contentType: 'image/png',
      upsert: true,
    })

  if (error) {
    console.error(`  Failed to upload asset ${layerKey}: ${error.message}`)
    return null
  }

  return `${SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKET}/${filePath}`
}

async function uploadPreview(
  slug: string,
  base64: string,
): Promise<string | null> {
  let b64 = base64
  if (b64.includes(',')) b64 = b64.split(',')[1]
  const buffer = Buffer.from(b64, 'base64')

  const filePath = `${STORAGE_PREFIX}/${slug}/preview.png`

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(filePath, buffer, {
      contentType: 'image/png',
      upsert: true,
    })

  if (error) {
    console.error(`  Failed to upload preview: ${error.message}`)
    return null
  }

  return `${SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKET}/${filePath}`
}

// ---------------------------------------------------------------------------
// Apply text limits from n8n
// ---------------------------------------------------------------------------

function applyTextLimits(layers: DetectedLayer[], slug: string): void {
  const limits = N8N_TEXT_LIMITS[slug]
  if (!limits) return

  for (const layer of layers) {
    if (layer.type !== 'text' || !layer.inputName) continue
    const fieldLimits = limits[layer.inputName]
    if (!fieldLimits) continue

    layer.minWords = fieldLimits.minWords
    layer.maxWords = fieldLimits.maxWords
    layer.maxCharacters = fieldLimits.maxChars
  }
}

// ---------------------------------------------------------------------------
// Process a single template
// ---------------------------------------------------------------------------

interface TemplateResult {
  slug: string
  name: string
  layerCount: number
  textFields: string[]
  assetsUploaded: number
  warnings: string[]
}

async function processTemplate(
  pluginJson: PluginJson,
  slug: string,
  assetUrlCache?: Map<string, string>,
): Promise<TemplateResult> {
  const warnings: string[] = []
  const frame = pluginJson.pages[0].frames[0]

  // Flatten
  const { pluginJson: flattened } = flattenPluginJson(pluginJson)
  const flatFrame = flattened.pages[0].frames[0]

  // Detect layers
  const { layers, assets, warnings: detectionWarnings } = detectLayers(
    flatFrame.children,
    flatFrame.width,
    flatFrame.height,
  )
  warnings.push(...detectionWarnings)

  // Remap input names to match n8n fields
  const remapWarnings = remapInputNames(layers, slug)
  warnings.push(...remapWarnings)

  // Apply n8n text limits
  applyTextLimits(layers, slug)

  // Extract background
  const background = extractBackground(frame)

  // Upload assets (reuse from cache for end_slide duplicates)
  const assetUrlMap = new Map<string, string>()
  let assetsUploaded = 0

  for (const asset of assets) {
    if (assetUrlCache?.has(asset.layerKey)) {
      // Reuse URL from first end_slide
      assetUrlMap.set(asset.layerKey, assetUrlCache.get(asset.layerKey)!)
      continue
    }

    const url = await uploadAssetBuffer(slug, asset.layerKey, asset.base64, `${asset.layerKey}.png`)
    if (url) {
      assetUrlMap.set(asset.layerKey, url)
      assetUrlCache?.set(asset.layerKey, url)
      assetsUploaded++
    }
  }

  // Upload preview
  let previewUrl: string | null = null
  if (frame.framePreview) {
    if (assetUrlCache?.has('__preview__')) {
      previewUrl = assetUrlCache.get('__preview__')!
    } else {
      previewUrl = await uploadPreview(slug, frame.framePreview)
      assetUrlCache?.set('__preview__', previewUrl || '')
    }
  }

  // Insert template row
  const { data: templateRow, error: insertError } = await supabase
    .from('system_templates')
    .insert({
      name: frame.name,
      template_slug: slug,
      width: frame.width,
      height: frame.height,
      background_type: background.type,
      background_color: background.color || null,
      background_stops: background.stops || null,
      preview_url: previewUrl,
    })
    .select('id')
    .single()

  if (insertError || !templateRow) {
    throw new Error(`Failed to insert template "${slug}": ${insertError?.message}`)
  }

  const templateId = templateRow.id

  // Build layer rows
  const layerRows = layers.map((layer: DetectedLayer, index: number) => ({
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
    clip_mask_url:
      layer.requiresInput && layer.type === 'image'
        ? assetUrlMap.get(layer.layerKey) || null
        : null,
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
    min_words: layer.minWords ?? null,
    max_words: layer.maxWords ?? null,
    max_characters: layer.maxCharacters ?? null,
  }))

  const { error: layersError } = await supabase
    .from('system_template_layers')
    .insert(layerRows)

  if (layersError) {
    // Clean up template row
    await supabase.from('system_templates').delete().eq('id', templateId)
    throw new Error(`Failed to insert layers for "${slug}": ${layersError.message}`)
  }

  const textFields = layers
    .filter(l => l.type === 'text' && l.requiresInput && l.inputName)
    .map(l => `${l.inputName}(${l.minWords}-${l.maxWords}w/${l.maxCharacters}c)`)

  return {
    slug,
    name: frame.name,
    layerCount: layers.length,
    textFields,
    assetsUploaded,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Figma JSON files to process
// ---------------------------------------------------------------------------

const FILES_TO_PROCESS: { file: string; expectedFrame: string }[] = [
  { file: 'breaking-news/breaking-news-2.json', expectedFrame: 'Breaking News - Text' },
  { file: 'breaking-news/breaking-news-3.json', expectedFrame: 'Breaking News - Sad' },
  { file: 'breaking-news/breaking-news-4.json', expectedFrame: 'Breaking News - Neutral' },
  { file: 'breaking-news/breaking-news-1.json', expectedFrame: 'Breaking News - Shape' },
  { file: 'news-report/news-report-1.json', expectedFrame: 'News Carousel - 1' },
  { file: 'news-report/news-report-2.json', expectedFrame: 'News Carousel - 2' },
  { file: 'news-report/news-report-3.json', expectedFrame: 'News Carousel - 3' },
  { file: 'news-report/news-report-4.json', expectedFrame: 'News Carousel - 4' },
  { file: 'news-report/news-report-7.json', expectedFrame: 'News Carousel - 5' },
  { file: 'news-report/news-report-6.json', expectedFrame: 'News Carousel - 6' },
  { file: 'life-style/life-style-3.json', expectedFrame: 'Lifestyle Carousel - 1' },
  { file: 'life-style/life-style-2.json', expectedFrame: 'Lifestyle Carousel - 2' },
  { file: 'timeline/timeline-1.json', expectedFrame: 'Timeline Carousel - 1' },
  { file: 'timeline/timeline-4.json', expectedFrame: 'Timeline Carousel - 2' },
  { file: 'timeline/timeline-3.json', expectedFrame: 'Timeline Carousel - 3' },
  { file: 'timeline/timeline-2.json', expectedFrame: 'Timeline Carousel - 4' },
  { file: 'shapes/shape-6.json', expectedFrame: 'Carousel Circle Shape - 1' },
  { file: 'shapes/shape-5.json', expectedFrame: 'Carousel Circle Shape - 2' },
  { file: 'shapes/shape-4.json', expectedFrame: 'Carousel Circle Shape - 3' },
  { file: 'shapes/shape-3.json', expectedFrame: 'Carousel Circle Shape - 4' },
  { file: 'weather-update/weather-update-1.json', expectedFrame: 'Weather Update - Color Overlay' },
  { file: 'weather-update/weather-update-6.json', expectedFrame: 'Instagram post - 9' },
  { file: 'weather-update/weather-update-5.json', expectedFrame: 'Instagram post - 12' },
  // End Slide processed separately (1 file → 4 templates)
  { file: 'news-report/news-report-5.json', expectedFrame: 'End Slide' },
]

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('=== Rebuild System Templates ===\n')

  // Step 1: Delete existing system templates (cascade deletes layers too)
  console.log('Deleting existing system templates...')
  const { error: delLayersErr } = await supabase
    .from('system_template_layers')
    .delete()
    .neq('id', '00000000-0000-0000-0000-000000000000') // match all rows
  if (delLayersErr) {
    console.error('Failed to delete layers:', delLayersErr.message)
  }

  const { error: delTemplatesErr } = await supabase
    .from('system_templates')
    .delete()
    .neq('id', '00000000-0000-0000-0000-000000000000') // match all rows
  if (delTemplatesErr) {
    console.error('Failed to delete templates:', delTemplatesErr.message)
  }
  console.log('Deleted existing data.\n')

  // Step 2: Clean up old system assets in storage
  console.log('Cleaning up old storage assets...')
  const { data: existingFiles } = await supabase.storage
    .from(STORAGE_BUCKET)
    .list(STORAGE_PREFIX, { limit: 1000 })

  if (existingFiles && existingFiles.length > 0) {
    // List and remove subdirectories
    for (const item of existingFiles) {
      if (item.id === null || item.name === '.emptyFolderPlaceholder') continue
      const { data: subFiles } = await supabase.storage
        .from(STORAGE_BUCKET)
        .list(`${STORAGE_PREFIX}/${item.name}`, { limit: 1000 })
      if (subFiles) {
        for (const subItem of subFiles) {
          if (subItem.name === 'assets') {
            const { data: assetFiles } = await supabase.storage
              .from(STORAGE_BUCKET)
              .list(`${STORAGE_PREFIX}/${item.name}/assets`, { limit: 1000 })
            if (assetFiles && assetFiles.length > 0) {
              const paths = assetFiles.map(f => `${STORAGE_PREFIX}/${item.name}/assets/${f.name}`)
              await supabase.storage.from(STORAGE_BUCKET).remove(paths)
            }
          } else {
            await supabase.storage
              .from(STORAGE_BUCKET)
              .remove([`${STORAGE_PREFIX}/${item.name}/${subItem.name}`])
          }
        }
      }
    }
  }
  console.log('Storage cleanup done.\n')

  // Step 3: Process each template
  const results: TemplateResult[] = []
  let errorCount = 0

  for (const { file, expectedFrame } of FILES_TO_PROCESS) {
    const filePath = path.join(FIGMA_DIR, file)
    if (!fs.existsSync(filePath)) {
      console.error(`SKIP: File not found: ${file}`)
      errorCount++
      continue
    }

    const raw = fs.readFileSync(filePath, 'utf-8')
    const pluginJson: PluginJson = JSON.parse(raw)
    const frameName = pluginJson.pages[0].frames[0].name

    if (frameName !== expectedFrame) {
      console.error(`SKIP: ${file} has frame "${frameName}", expected "${expectedFrame}"`)
      errorCount++
      continue
    }

    const slugOrSlugs = FRAME_TO_SLUG[frameName]
    if (!slugOrSlugs) {
      console.log(`SKIP: No slug mapping for "${frameName}"`)
      continue
    }

    if (Array.isArray(slugOrSlugs)) {
      // End Slide: create multiple templates from same JSON
      console.log(`Processing: ${frameName} → ${slugOrSlugs.length} templates`)
      const assetCache = new Map<string, string>()

      for (const slug of slugOrSlugs) {
        try {
          const result = await processTemplate(pluginJson, slug, assetCache)
          results.push(result)
          console.log(`  ✓ ${slug}: ${result.layerCount} layers, ${result.assetsUploaded} assets`)
          if (result.warnings.length > 0) {
            result.warnings.forEach(w => console.log(`    ${w}`))
          }
        } catch (err) {
          console.error(`  ✗ ${slug}: ${err instanceof Error ? err.message : err}`)
          errorCount++
        }
      }
    } else {
      // Single template
      const slug = slugOrSlugs
      console.log(`Processing: ${frameName} → ${slug}`)
      try {
        const result = await processTemplate(pluginJson, slug)
        results.push(result)
        console.log(`  ✓ ${result.layerCount} layers, ${result.assetsUploaded} assets`)
        if (result.warnings.length > 0) {
          result.warnings.forEach(w => console.log(`    ${w}`))
        }
      } catch (err) {
        console.error(`  ✗ ${err instanceof Error ? err.message : err}`)
        errorCount++
      }
    }
  }

  // Step 4: Summary
  console.log('\n=== Summary ===\n')
  console.log(
    `${'Slug'.padEnd(28)} ${'Layers'.padEnd(8)} ${'Assets'.padEnd(8)} Text Fields`,
  )
  console.log('-'.repeat(100))

  for (const r of results) {
    console.log(
      `${r.slug.padEnd(28)} ${String(r.layerCount).padEnd(8)} ${String(r.assetsUploaded).padEnd(8)} ${r.textFields.join(', ')}`,
    )
  }

  console.log('-'.repeat(100))
  console.log(`Total: ${results.length} templates created, ${errorCount} errors`)

  // Verify DB counts
  const { count: tplCount } = await supabase
    .from('system_templates')
    .select('*', { count: 'exact', head: true })

  const { count: layerCount } = await supabase
    .from('system_template_layers')
    .select('*', { count: 'exact', head: true })

  console.log(`\nDB verification: ${tplCount} templates, ${layerCount} layers`)

  if (errorCount > 0) {
    process.exit(1)
  }
}

main().catch(err => {
  console.error('Fatal error:', err)
  process.exit(1)
})
