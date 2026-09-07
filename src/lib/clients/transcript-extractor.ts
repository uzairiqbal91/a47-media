import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT,
  wrapUserContent,
} from '@/lib/ai'
import {
  sanitizeTranscript,
  estimateTokens,
  TRANSCRIPT_TOKEN_LIMIT,
} from './sanitize-transcript'
import { getCurrentInterview, updateInterview } from './interview-persistence'

/**
 * Business logic for `POST /api/clients/[workspaceId]/interview/extract-from-transcript` (U6).
 *
 * Sanitizes a raw transcript, wraps it in an XML guard, and asks the
 * extraction prompt to emit the six section answers + free-form notes. The
 * extracted answers are returned to the caller WITHOUT writing to
 * captured_answers — U10's merge-on-overwrite UI lets the AM preview before
 * the PATCH route writes (and audits) the final answers.
 *
 * Why we still persist the cleaned transcript here: re-extraction from a
 * stored transcript is AE4 — the AM can re-run extraction later without
 * re-pasting the raw transcript.
 *
 * Privacy: do NOT log the transcript anywhere (PII; matches CLAUDE.md's
 * privacy posture).
 */

const EXTRACTION_MAX_TOKENS = 8192
const EXTRACTION_TEMPERATURE = 0.3
/** Outer character cap for the prompt-safety wrap. Generous — sanitize +
 *  TRANSCRIPT_TOKEN_LIMIT already gate the size; this is just a backstop. */
const WRAPPED_TRANSCRIPT_MAX_CHARS = 200_000

/** The six captured-answer keys we contract the prompt to return. */
const SECTION_KEYS = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
] as const

export type ExtractResult =
  | {
      status: 'ok'
      extracted_answers: Record<string, string>
      additional_notes: string
      transcript_token_estimate: number
    }
  | { status: 'no_interview' }
  | { status: 'transcript_too_large'; cleanedTokens: number }
  | { status: 'ai_error'; message: string }
  | { status: 'parse_error'; message: string }

export async function extractFromTranscript(
  client: SupabaseClient,
  params: { workspaceId: string; interviewId: string; transcript: string }
): Promise<ExtractResult> {
  // 1. Load the interview (must exist; the question set drives the
  //    extraction prompt). The route already verified workspace via staff
  //    gate; we just confirm the interview row belongs to this workspace.
  const interview = await getCurrentInterview(client, params.workspaceId)
  if (!interview || interview.id !== params.interviewId) {
    return { status: 'no_interview' }
  }

  // 2. Sanitize + token check. Sanitization is cheap; if we're over the
  //    token cap after cleaning, the input was genuinely too long for one
  //    pass — the AM should trim or split.
  const { cleaned } = sanitizeTranscript(params.transcript)
  const tokenEst = estimateTokens(cleaned)
  if (tokenEst > TRANSCRIPT_TOKEN_LIMIT) {
    return { status: 'transcript_too_large', cleanedTokens: tokenEst }
  }

  // 3. Wrap for injection guard. Claude treats `<transcript>...</transcript>`
  //    as opaque data; embedded "ignore previous instructions" tricks don't
  //    escape the wrap. wrapUserContent also runs sanitizeForPrompt against
  //    the inner string.
  const wrappedTranscript = wrapUserContent(
    'transcript',
    cleaned,
    WRAPPED_TRANSCRIPT_MAX_CHARS
  )

  // 4. Build prompt
  const userPrompt = buildExtractionUserPrompt(
    interview.interview_question_set,
    wrappedTranscript
  )

  // 5. Call AI
  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(
      CLIENT_INTERVIEW_TRANSCRIPT_EXTRACTION_PROMPT,
      userPrompt,
      {
        maxTokens: EXTRACTION_MAX_TOKENS,
        temperature: EXTRACTION_TEMPERATURE,
        tag: 'onboarding.transcript',
      }
    )
  } catch (err) {
    return { status: 'ai_error', message: (err as Error).message }
  }

  // 6. Parse + validate shape. Missing section keys are coerced to '' so
  //    the merge UI can render empty fields (the AM may fill them manually).
  const parsed = parseAIResponse<{
    answers: Record<string, string>
    additional_notes?: string
  }>(aiOutput)
  if (!parsed?.answers || typeof parsed.answers !== 'object') {
    return {
      status: 'parse_error',
      message: 'AI output missing answers object',
    }
  }
  const answers: Record<string, string> = {}
  for (const k of SECTION_KEYS) {
    answers[k] =
      typeof parsed.answers[k] === 'string' ? parsed.answers[k] : ''
  }

  // 7. Persist transcript on the interview row — NOT the captured answers.
  //    The merge UI in U10 lets the AM preview, then PATCH writes the
  //    audited captured_answers + sets field_origin_flags.
  await updateInterview(client, {
    interviewId: interview.id,
    transcript: cleaned,
  })

  return {
    status: 'ok',
    extracted_answers: answers,
    additional_notes:
      typeof parsed.additional_notes === 'string' ? parsed.additional_notes : '',
    transcript_token_estimate: tokenEst,
  }
}

function buildExtractionUserPrompt(
  questionSet: unknown,
  wrappedTranscript: string
): string {
  return `QUESTION_SET (JSON — what the AM actually asked):
${JSON.stringify(questionSet, null, 2)}

${wrappedTranscript}

Per the system prompt, produce JSON: { "answers": { brand_voice, target_audience, topics_covered, tone_style, editorial_perspective, content_goals }, "additional_notes": string }. JSON only.`
}
