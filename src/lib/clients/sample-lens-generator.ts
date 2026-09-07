import { callOpenRouter, SAMPLE_EXTRACTION_PROMPT } from '@/lib/ai'
import {
  parseMarkdownToLensData,
  validateLensData,
} from '@/lib/lens/lens-parser'
import {
  insertLensVersion,
  upsertLensForType,
} from '@/lib/clients/lens-persistence'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Business logic for generating a Sample House Lens for a client workspace.
 * Pulled out of the route handler so it can be unit-tested without a
 * NextRequest. The route does auth + staff gate, this does everything else.
 */

const MIN_SAMPLE_COUNT = 3
const MIN_SAMPLE_LENGTH = 100
const SAMPLE_LENS_MAX_TOKENS = 8192
const SAMPLE_LENS_TEMPERATURE = 0.7
/**
 * B3 / api-009: route declares `maxDuration = 180`. Default
 * `callOpenRouter` would do `180s × 3 = 540s`; Vercel kills at 180s and the
 * client sees a generic 504 with no AI surfacing. One retry at 160s keeps us
 * under the ceiling with headroom for the response decode + persist round-trip.
 */
const SAMPLE_LENS_TIMEOUT_MS = 160_000
const SAMPLE_LENS_MAX_RETRIES = 1

export type GenerateSampleLensInput = {
  client: SupabaseClient
  workspaceId: string
  workspaceName: string
  /** Acting staff user id — recorded on `lenses.publisher_id` + `lens_versions.created_by`. */
  userId: string
  samples: unknown
}

export type GenerateSampleLensResult =
  | {
      ok: true
      status: 201
      body: {
        lens_id: string
        version_id: string
        version_number: number
        json_payload: Record<string, unknown>
      }
    }
  | {
      ok: false
      // 400 = bad body; 422 = AI output failed shape validation (permanent,
      // do NOT retry — B3 / api-010); 500 = transient AI/network failure
      status: 400 | 422 | 500
      body: {
        error: string
        missing?: string[]
        detail?: string
        details?: { missing?: string[] }
      }
    }

/**
 * Validate the request body, call the AI, parse + validate the output, and
 * persist as a new Sample Lens version. Returns a discriminated result that
 * the route handler maps to `NextResponse.json(...)`.
 */
export async function generateSampleLensForClient(
  input: GenerateSampleLensInput
): Promise<GenerateSampleLensResult> {
  const { client, workspaceId, workspaceName, userId, samples } = input

  // ─── Body validation ───
  if (!Array.isArray(samples)) {
    return {
      ok: false,
      status: 400,
      body: { error: `At least ${MIN_SAMPLE_COUNT} samples required` },
    }
  }

  const validSamples = samples
    .map(s => (typeof s === 'string' ? s.trim() : ''))
    .filter(s => s.length >= MIN_SAMPLE_LENGTH)

  if (validSamples.length < MIN_SAMPLE_COUNT) {
    return {
      ok: false,
      status: 400,
      body: {
        error: `Each sample must be at least ${MIN_SAMPLE_LENGTH} characters; need at least ${MIN_SAMPLE_COUNT} valid samples`,
      },
    }
  }

  // ─── AI call ───
  const userPrompt = buildSampleUserPrompt(workspaceName, validSamples)

  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(SAMPLE_EXTRACTION_PROMPT, userPrompt, {
      maxTokens: SAMPLE_LENS_MAX_TOKENS,
      temperature: SAMPLE_LENS_TEMPERATURE,
      timeout: SAMPLE_LENS_TIMEOUT_MS,
      maxRetries: SAMPLE_LENS_MAX_RETRIES,
      tag: 'onboarding.sample-lens',
    })
  } catch (err) {
    return {
      ok: false,
      status: 500,
      body: {
        error: 'AI generation failed',
        detail: (err as Error).message,
      },
    }
  }

  // ─── Parse + validate the 6-section markdown ───
  const lensData = parseMarkdownToLensData(aiOutput)
  const validation = validateLensData(lensData)
  if (!validation.isValid) {
    // B3 / api-010: permanent validation failures return 422 — clients
    // should NOT retry. Keep legacy `missing` for backcompat with any caller
    // still reading the flat shape, but new callers should consume
    // `details.missing`.
    return {
      ok: false,
      status: 422,
      body: {
        error: 'validation_error',
        missing: validation.missingFields,
        details: { missing: validation.missingFields },
      },
    }
  }

  // ─── Persist ───
  const { lensId } = await upsertLensForType(client, {
    workspaceId,
    workspaceName,
    lensType: 'sample',
    createdByUserId: userId,
  })

  const totalWords = validSamples.reduce(
    (sum, s) => sum + s.split(/\s+/).filter(Boolean).length,
    0
  )

  const jsonPayload: Record<string, unknown> = {
    ...lensData,
    extraction_method: 'samples',
    sample_count: validSamples.length,
    total_words_analyzed: totalWords,
    avg_words_per_sample: Math.round(totalWords / validSamples.length),
    extracted_at: new Date().toISOString(),
    // Keep the raw markdown so U10's UI can render via GuideRenderer without
    // re-stitching from the structured fields.
    sample_lens_md: aiOutput,
  }

  const version = await insertLensVersion(client, {
    lensId,
    jsonPayload,
    createdByUserId: userId,
    lensType: 'sample',
  })

  // B3 / api-002: new row creation returns 201 (matches editorial-guideline
  // generate). Callers use `res.ok` so 200 → 201 is non-breaking.
  return {
    ok: true,
    status: 201,
    body: {
      lens_id: lensId,
      version_id: version.versionId,
      version_number: version.versionNumber,
      json_payload: version.jsonPayload,
    },
  }
}

/**
 * Build the user prompt for the SAMPLE_EXTRACTION_PROMPT system message.
 * Mirrors the shape used by `/api/lens/generate-from-samples` so prompt
 * behaviour stays consistent across operator + client pipelines.
 */
function buildSampleUserPrompt(
  workspaceName: string,
  samples: string[]
): string {
  return `Analyze the following content samples to create a House Lens for "${workspaceName}".

**SAMPLES PROVIDED: ${samples.length}**

${samples
  .map(
    (sample, i) => `
═══════════════════════════════════════════════
SAMPLE ${i + 1}:
═══════════════════════════════════════════════

${sample}
`
  )
  .join('\n')}

═══════════════════════════════════════════════

Now perform the comprehensive 4-dimensional analysis (sentence-level, word-level, paragraph structure, narrative arc) and generate the complete House Lens in the specified markdown format with all 6 sections.`
}
