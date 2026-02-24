/**
 * Backfill script: Generate AI card summaries for existing definitive lenses.
 *
 * Usage: npx tsx src/scripts/backfill-card-summary.ts
 *
 * Requires OPENROUTER_API_KEY and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
 * environment variables (or a .env.local file).
 */

import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
config({ path: '.env.local' })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !OPENROUTER_API_KEY) {
  console.error('Missing required env vars: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENROUTER_API_KEY')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

const CARD_SUMMARY_PROMPT = `You are a content strategist. Given a House Lens with 6 content sections, produce a concise card summary that lets a publisher identify this lens at a glance.

Generate exactly four fields:

1. **audience** — A short label (max 50 characters) describing who this lens speaks to. Be specific: "Parents & Young Families", "Tech Startup Founders", "Climate Policy Advocates". NOT generic labels like "General readers".

2. **tone** — A short label (max 50 characters) capturing the writing style. Use descriptive pairs: "Warm & Educational", "Sharp & Analytical", "Bold & Conversational". NOT single vague words like "Professional".

3. **topics** — 2-3 topic tags (max 30 characters each). Name the actual subject areas: "AI Ethics", "Urban Planning", "Early Childhood". NOT process words like "Content creation".

4. **summary** — 1-2 sentences (max 200 characters total) that capture the lens identity. What makes this lens distinctive? What kind of content does it produce? Be specific and vivid.

Return ONLY a valid JSON object — no markdown, no explanation:
{
  "audience": "concise audience label",
  "tone": "concise tone descriptor",
  "topics": ["Topic 1", "Topic 2", "Topic 3"],
  "summary": "One to two sentences capturing the lens identity."
}`

interface CardSummary {
  audience: string
  tone: string
  topics: string[]
  summary: string
}

async function generateCardSummary(payload: any): Promise<CardSummary | null> {
  const userPrompt = `Generate a card summary for this House Lens:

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
      'X-Title': 'Lens Card Summary Backfill',
    },
    body: JSON.stringify({
      model: 'anthropic/claude-sonnet-4.5',
      messages: [
        { role: 'system', content: CARD_SUMMARY_PROMPT },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      max_tokens: 256,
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
    const parsed = JSON.parse(jsonMatch[0])

    // Validate and truncate fields
    if (typeof parsed.audience !== 'string' || typeof parsed.tone !== 'string' ||
        !Array.isArray(parsed.topics) || typeof parsed.summary !== 'string') {
      return null
    }

    return {
      audience: parsed.audience.substring(0, 50),
      tone: parsed.tone.substring(0, 50),
      topics: parsed.topics.slice(0, 3).map((t: any) => String(t).substring(0, 30)),
      summary: parsed.summary.substring(0, 200),
    }
  } catch {
    return null
  }
}

async function main() {
  console.log('Fetching definitive lens versions without card_summary...')

  const { data: versions, error } = await supabase
    .from('lens_versions')
    .select('id, json_payload')
    .eq('is_definitive', true)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Failed to fetch versions:', error)
    process.exit(1)
  }

  // Filter to only those without card_summary
  const toBackfill = versions?.filter(v => v.json_payload && !v.json_payload.card_summary) || []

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

    const summary = await generateCardSummary(payload)
    if (!summary) {
      console.log(`    FAILED — skipping`)
      failed++
      continue
    }

    // Merge card_summary into existing json_payload
    const updatedPayload = { ...payload, card_summary: summary }

    const { error: updateError } = await supabase
      .from('lens_versions')
      .update({ json_payload: updatedPayload })
      .eq('id', version.id)

    if (updateError) {
      console.log(`    UPDATE FAILED: ${updateError.message}`)
      failed++
    } else {
      console.log(`    OK — "${summary.audience}" / "${summary.tone}" / ${summary.topics.length} topics`)
      success++
    }

    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 500))
  }

  console.log(`\nDone! ${success} updated, ${failed} failed.`)
}

main().catch(console.error)
