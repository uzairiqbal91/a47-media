import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  wrapUserContent,
  CLIENT_METADATA_MAX_CHARS,
  CLIENT_INTERVIEW_LENS_PROMPT,
} from '@/lib/ai'
import {
  parseMarkdownToLensData,
  validateLensData,
} from '@/lib/lens/lens-parser'
import { upsertLensForType, insertLensVersion } from './lens-persistence'
import { getCurrentInterview } from './interview-persistence'
import {
  INTERVIEW_SECTION_KEYS,
  missingInterviewSections,
} from './interview-sections'

/**
 * Business logic for `POST /api/clients/[workspaceId]/interview/generate-qa-lens` (U6).
 *
 * Takes the AM-captured interview answers and synthesises a Q&A House Lens
 * (markdown — same 6-section shape as the Sample Lens). Persists via
 * `lens-persistence` so the Q&A lens is just another `lens_versions` row
 * with `lens_type = 'qa'`; the Master Lens (U7) will merge sample + qa.
 *
 * Why we don't auto-promote: the AM may regenerate after editing answers,
 * and U7 explicitly picks the lens versions to merge. So this just writes
 * a new current version of the qa lens; nothing downstream auto-fires.
 */

const QA_LENS_MAX_TOKENS = 8192
const QA_LENS_TEMPERATURE = 0.7
/**
 * B3 / api-009: route declares `maxDuration = 180`. Without these caps,
 * `callOpenRouter` defaults are `180s × 3 = 540s` — Vercel kills at 180s and
 * the client sees a generic 504. One retry at 160s gives the response decode
 * + persistence step headroom.
 */
const QA_LENS_TIMEOUT_MS = 160_000
const QA_LENS_MAX_RETRIES = 1

/**
 * ENG-485 — the shared list, not a local copy.
 *
 * This gate is the one `fill-gap` has to agree with: it decides whether the chain builds a voice
 * guide or parks as `needs_input`. If its idea of "filled" ever diverged from the gap screen's, the
 * screen would report nothing missing, start a chain, and that chain would immediately park on a
 * section it still considered empty — a permanent spinner with the server insisting all is well.
 */
const SECTION_KEYS = INTERVIEW_SECTION_KEYS

export type GenerateQaLensResult =
  | {
      status: 'ok'
      lensId: string
      versionId: string
      versionNumber: number
      jsonPayload: Record<string, unknown>
    }
  | { status: 'no_interview' }
  | { status: 'incomplete_answers'; missing: string[] }
  | { status: 'ai_error'; message: string }
  | { status: 'validation_error'; missing: string[] }

export async function generateQaLensForClient(
  client: SupabaseClient,
  params: {
    workspaceId: string
    workspaceName: string
    createdByUserId: string
    clientMetadata: {
      publication_name: string
      editorial_owner_name: string | null
      primary_beats: string[]
    }
  }
): Promise<GenerateQaLensResult> {
  const interview = await getCurrentInterview(client, params.workspaceId)
  if (!interview) return { status: 'no_interview' }

  const captured = (interview.captured_answers ?? {}) as Record<string, unknown>
  const missing = missingInterviewSections(captured)
  if (missing.length > 0) {
    return { status: 'incomplete_answers', missing: [...missing] }
  }

  // Coerce — we know each key is a non-empty string after the gate above.
  const answers: Record<string, string> = {}
  for (const k of SECTION_KEYS) {
    answers[k] = captured[k] as string
  }
  const additionalNotes =
    typeof captured.additional_notes === 'string'
      ? (captured.additional_notes as string)
      : ''

  const userPrompt = buildQaUserPrompt(
    params.clientMetadata,
    answers,
    additionalNotes
  )

  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(
      CLIENT_INTERVIEW_LENS_PROMPT,
      userPrompt,
      {
        maxTokens: QA_LENS_MAX_TOKENS,
        temperature: QA_LENS_TEMPERATURE,
        timeout: QA_LENS_TIMEOUT_MS,
        maxRetries: QA_LENS_MAX_RETRIES,
      }
    )
  } catch (err) {
    return { status: 'ai_error', message: (err as Error).message }
  }

  // Parse the 6-section markdown. validateLensData reports missing sections
  // so the route can return a useful 500 with the gap list.
  const lensData = parseMarkdownToLensData(aiOutput)
  const validation = validateLensData(lensData)
  if (!validation.isValid) {
    return { status: 'validation_error', missing: validation.missingFields }
  }

  // Persist as a new lens_versions row with lens_type = 'qa'. version_number
  // increments per-(lens_id) — see lens-persistence.ts U4 tests.
  const { lensId } = await upsertLensForType(client, {
    workspaceId: params.workspaceId,
    workspaceName: params.workspaceName,
    lensType: 'qa',
    createdByUserId: params.createdByUserId,
  })

  const jsonPayload: Record<string, unknown> = {
    ...lensData,
    extraction_method: 'qa',
    extracted_at: new Date().toISOString(),
    // Keep the raw markdown so U10's UI can render via GuideRenderer without
    // re-stitching from the structured fields.
    qa_lens_md: aiOutput,
  }

  const version = await insertLensVersion(client, {
    lensId,
    jsonPayload,
    createdByUserId: params.createdByUserId,
    lensType: 'qa',
  })

  return {
    status: 'ok',
    lensId,
    versionId: version.versionId,
    versionNumber: version.versionNumber,
    jsonPayload: version.jsonPayload,
  }
}

function buildQaUserPrompt(
  meta: {
    publication_name: string
    editorial_owner_name: string | null
    primary_beats: string[]
  },
  answers: Record<string, string>,
  additionalNotes: string
): string {
  // ENG-552 item 2 — client-typed values, wrapped. See `interview-question-generator.ts` for why.
  const clientMetadata = [
    `Publication name: ${meta.publication_name}`,
    `Editorial owner: ${meta.editorial_owner_name ?? 'unknown'}`,
    `Primary beats: ${meta.primary_beats.length > 0 ? meta.primary_beats.join(', ') : 'unknown'}`,
  ].join('\n')

  return `CLIENT METADATA:
${wrapUserContent('client_metadata', clientMetadata, CLIENT_METADATA_MAX_CHARS)}

CAPTURED ANSWERS:
- Brand Voice & Personality: ${answers.brand_voice}
- Target Audience: ${answers.target_audience}
- Topics Covered: ${answers.topics_covered}
- Tone & Style: ${answers.tone_style}
- Editorial Perspective: ${answers.editorial_perspective}
- Content Goals: ${answers.content_goals}

ADDITIONAL NOTES:
${additionalNotes || '(none)'}

Now produce the 6-section House Lens markdown per the system prompt.`
}
