/**
 * Backfill script: Generate AI-polished section tags for existing definitive lenses.
 *
 * Usage: npx tsx src/scripts/backfill-lens-tags.ts
 *
 * Requires OPENROUTER_API_KEY and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
 * environment variables (or a .env.local file).
 */

import { createClient } from '@supabase/supabase-js'
import 'dotenv/config'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !OPENROUTER_API_KEY) {
  console.error('Missing required env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENROUTER_API_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

const TAG_EXTRACTION_PROMPT = `You are a tag extraction specialist. Given a House Lens with 6 content sections, extract 2-3 short, descriptive keyword tags for each section.

Rules:
- Each tag must be 1-4 words (max 30 characters)
- Tags should capture the essence of the section — the most distinctive, identifying aspects
- Use concrete, specific labels (not generic words like "good" or "important")
- For tone/style sections, use descriptive adjectives (e.g. "Conversational", "Data-Driven")
- For audience sections, describe WHO they are (e.g. "Tech Executives", "Startup Founders")
- For topics, name the actual subject areas (e.g. "AI Regulation", "Climate Policy")
- For goals, describe the intended outcome (e.g. "Thought Leadership", "Drive Decisions")

Return ONLY a valid JSON object with this exact structure — no markdown, no explanation:
{
  "brand_voice": ["tag1", "tag2"],
  "target_audience": ["tag1", "tag2"],
  "topics_covered": ["tag1", "tag2"],
  "tone_style": ["tag1", "tag2"],
  "editorial_perspective": ["tag1", "tag2"],
  "content_goals": ["tag1", "tag2"]
}`

async function generateTags(payload: any): Promise<Record<string, string[]> | null> {
  const userPrompt = `Extract tags from this House Lens:

# Brand Voice & Personality
${payload.brand_voice || '(empty)'}

# Target Audience
${payload.target_audience || '(empty)'}

# Topics Covered
${payload.topics_covered || '(empty)'}

# Tone & Style
${payload.tone_style || '(empty)'}

# Editorial Perspective
${payload.editorial_perspective || '(empty)'}

# Content Goals
${payload.content_goals || '(empty)'}`

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': APP_URL,
      'X-Title': 'Lens Tag Backfill',
    },
    body: JSON.stringify({
      model: 'anthropic/claude-sonnet-4.5',
      messages: [
        { role: 'system', content: TAG_EXTRACTION_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 512,
    }),
  })

  if (!response.ok) return null

  const data = await response.json()
  const content = data.choices[0]?.message?.content
  if (!content) return null

  // Extract JSON from response
  const jsonMatch = content.match(/\{[\s\S]*\}/)
  if (!jsonMatch) return null

  try {
    const tags = JSON.parse(jsonMatch[0])
    // Validate and sanitize
    const validKeys = ['brand_voice', 'target_audience', 'topics_covered', 'tone_style', 'editorial_perspective', 'content_goals']
    for (const key of validKeys) {
      if (!Array.isArray(tags[key])) {
        tags[key] = []
      } else {
        tags[key] = tags[key].slice(0, 3).map((t: any) => String(t).substring(0, 30))
      }
    }
    return tags
  } catch {
    return null
  }
}

async function main() {
  console.log('Fetching definitive lens versions without tags...')

  const { data: versions, error } = await supabase
    .from('lens_versions')
    .select('id, json_payload')
    .eq('is_definitive', true)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Failed to fetch versions:', error)
    process.exit(1)
  }

  // Filter to only those without section_tags
  const toBackfill = versions?.filter(v => v.json_payload && !v.json_payload.section_tags) || []

  console.log(`Found ${toBackfill.length} versions to backfill (out of ${versions?.length || 0} total definitive versions)`)

  if (toBackfill.length === 0) {
    console.log('Nothing to do.')
    return
  }

  let success = 0
  let failed = 0

  for (const version of toBackfill) {
    const payload = version.json_payload
    console.log(`  Processing version ${version.id}...`)

    const tags = await generateTags(payload)
    if (!tags) {
      console.log(`    FAILED — skipping`)
      failed++
      continue
    }

    // Merge section_tags into existing json_payload
    const updatedPayload = { ...payload, section_tags: tags }

    const { error: updateError } = await supabase
      .from('lens_versions')
      .update({ json_payload: updatedPayload })
      .eq('id', version.id)

    if (updateError) {
      console.log(`    UPDATE FAILED: ${updateError.message}`)
      failed++
    } else {
      console.log(`    OK — ${Object.values(tags).flat().length} tags generated`)
      success++
    }

    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 500))
  }

  console.log(`\nDone! ${success} updated, ${failed} failed.`)
}

main().catch(console.error)
