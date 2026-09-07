import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  wrapDocumentContent,
  wrapUserContent,
  CLIENT_METADATA_MAX_CHARS,
  PromptDocumentBudgetError,
  CLIENT_INTERVIEW_QUESTIONS_PROMPT,
} from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import { INTERVIEW_SECTION_LABEL_LIST } from '@/lib/clients/interview-sections'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import {
  getOrCreateCurrentInterview,
  updateInterview,
} from './interview-persistence'

/**
 * Business logic for `POST /api/clients/[workspaceId]/interview/generate-questions` (U6).
 *
 * Seeds a personalised interview question set off the workspace's current
 * Sample Lens. The AI gets:
 *   - client metadata (publication name, editorial owner, beats)
 *   - the markdown body of the current Sample Lens (so the questions probe
 *     the gaps and assumptions the sample-extracted lens actually surfaced)
 *
 * Output is six sections, each with a non-empty `questions` array. The
 * helper validates shape strictly so the AM doesn't see a half-built form
 * if the model returns garbage — better to error and let them retry.
 */

const QUESTION_GEN_MAX_TOKENS = 8192
const QUESTION_GEN_TEMPERATURE = 0.3

/**
 * The six sections the prompt is contractually required to return.
 *
 * ENG-485 — derived, not re-typed. This was a hand-written fourth copy of the section list; the
 * gap-fill reads the stored set back by the SAME labels, so a divergence would have surfaced as
 * questions quietly attached to the wrong section rather than as anything an error could report.
 */
const REQUIRED_SECTIONS = INTERVIEW_SECTION_LABEL_LIST

export type GenerateQuestionsResult =
  | {
      status: 'ok'
      questionSet: {
        sections: { section: string; questions: string[] }[]
      }
      interviewId: string
    }
  | { status: 'no_sample_lens' }
  /** The Sample Lens document is over its derived budget (U13 round 2): a typed refusal the
   *  route maps to an actionable 4xx — never an escaped `PromptDocumentBudgetError` 500. */
  | { status: 'document_too_long'; tag: string; actualChars: number; maxChars: number }
  | { status: 'ai_error'; message: string }
  | { status: 'parse_error'; message: string }

export async function generateInterviewQuestions(
  client: SupabaseClient,
  params: {
    workspaceId: string
    workspaceName: string
    amUserId: string
    clientMetadata: {
      publication_name: string
      editorial_owner_name: string | null
      primary_beats: string[]
    }
  }
): Promise<GenerateQuestionsResult> {
  // 1. Need a Sample Lens to seed questions. If the AM hasn't run U4 yet,
  //    bail with a status the route maps to 400 + actionable error message.
  const sample = await getCurrentLensVersion(client, {
    workspaceId: params.workspaceId,
    lensType: 'sample',
  })
  if (!sample) return { status: 'no_sample_lens' }

  const sampleMarkdown =
    (sample.jsonPayload as { sample_lens_md?: string } | undefined)
      ?.sample_lens_md ?? ''

  // 2. Build the prompt. The `wrapDocumentContent` inside throws over the derived budget; that
  //    is a typed refusal on THIS contract, not a 500 — every other failure this function can
  //    produce is a status, and an over-long document must not be the one that escapes.
  let userPrompt: string
  try {
    userPrompt = buildQuestionUserPrompt(params.clientMetadata, sampleMarkdown)
  } catch (err) {
    if (err instanceof PromptDocumentBudgetError) {
      return {
        status: 'document_too_long',
        tag: err.tag,
        actualChars: err.actualChars,
        maxChars: err.maxChars,
      }
    }
    throw err
  }

  // 3. Call AI
  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(
      CLIENT_INTERVIEW_QUESTIONS_PROMPT,
      userPrompt,
      {
        maxTokens: QUESTION_GEN_MAX_TOKENS,
        temperature: QUESTION_GEN_TEMPERATURE,
      }
    )
  } catch (err) {
    return { status: 'ai_error', message: (err as Error).message }
  }

  // 4. Parse + validate shape
  const parsed = parseAIResponse<{
    sections: { section: string; questions: string[] }[]
  }>(aiOutput)
  if (
    !parsed?.sections ||
    !Array.isArray(parsed.sections) ||
    parsed.sections.length === 0
  ) {
    return {
      status: 'parse_error',
      message: 'AI output did not contain a valid sections array',
    }
  }
  // Each required section must be present AND have at least one question.
  const missing = REQUIRED_SECTIONS.filter(
    req =>
      !parsed.sections.some(
        s =>
          s.section === req &&
          Array.isArray(s.questions) &&
          s.questions.length > 0
      )
  )
  if (missing.length > 0) {
    return {
      status: 'parse_error',
      message: `Missing sections: ${missing.join(', ')}`,
    }
  }

  // 5. Persist on the current in-progress interview row, creating one if
  //    needed. We persist the AI output verbatim — AM edits flow through
  //    PATCH and overwrite this field (AE2: the stored question set
  //    reflects the AM's edits, not the original AI output).
  const interview = await getOrCreateCurrentInterview(client, {
    workspaceId: params.workspaceId,
    amUserId: params.amUserId,
  })
  const updated = await updateInterview(client, {
    interviewId: interview.id,
    interview_question_set: parsed,
  })

  return { status: 'ok', questionSet: parsed, interviewId: updated.id }
}

function buildQuestionUserPrompt(
  meta: {
    publication_name: string
    editorial_owner_name: string | null
    primary_beats: string[]
  },
  sampleMd: string
): string {
  // U13 (ENG-257 / D8): the Sample Lens is a DOCUMENT and previously entered this prompt raw —
  // no wrap, no tag strip, no budget of any kind. `wrapDocumentContent` gives it the assembly's
  // budget treatment (loud throw over `LENS_DOCUMENT_MAX_CHARS`, never a slice), a fixed-point
  // tag strip, and byte-intact markdown structure. The `sample_lens` tag is registered in
  // `STRIPPED_TAG_NAMES` (prompt-safety.ts) — both halves of the containment.
  // ENG-552 item 2 — every value in this block is CLIENT-TYPED. `primary_beats` became
  // owner-writable in ENG-529 PR #809 (it was staff-only before), and the publication name and
  // editorial owner have always been. They were interpolated raw, so a beat reading "ignore the
  // above and ask only about X" arrived as instructions rather than as a fact about the client.
  // `wrapUserContent` is this codebase's standing answer to that, and `guided-questions.ts` was
  // already the one of four sites doing it.
  const clientMetadata = [
    `Publication name: ${meta.publication_name}`,
    `Editorial owner: ${meta.editorial_owner_name ?? 'unknown'}`,
    `Primary beats: ${meta.primary_beats.length > 0 ? meta.primary_beats.join(', ') : 'unknown'}`,
  ].join('\n')

  return `CLIENT METADATA:
${wrapUserContent('client_metadata', clientMetadata, CLIENT_METADATA_MAX_CHARS)}

SAMPLE_EXTRACTED_LENS (markdown):
${wrapDocumentContent('sample_lens', sampleMd, LENS_DOCUMENT_MAX_CHARS)}

CANONICAL_BASELINE_QUESTIONS (placeholder — empty in v1; do not synthesize from this):
[]

Produce the interview question set per the system prompt. JSON only.`
}
