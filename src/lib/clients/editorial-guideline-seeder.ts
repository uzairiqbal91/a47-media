import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  wrapDocumentContent,
  wrapUserContent,
  PromptDocumentBudgetError,
} from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import {
  applyResearchSections,
  researchPromptBlock,
  type BrandResearch,
} from './guideline-research'
import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
import { validateGuidelinePayload, type ValidatorTypeMismatch } from './editorial-guideline-validator'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'
import type { SectionDescriptor } from './editorial-guideline-schema'

/**
 * Business logic for `POST /api/clients/[workspaceId]/editorial-guideline/generate` (U5).
 *
 * Runs the Config Seeder (src/lib/ai/prompt-assets/config-seeder.md + runtime
 * OUTPUT_OVERRIDE) over the Definitive Master Lens, sample inputs, lens
 * onboarding interview, and client metadata. Emits a structured payload
 * conforming to U2's EditorialGuidelinePayload shape.
 *
 * Seeder-prompt-alignment choice (Option A): the doc-authored Config Seeder
 * prompt instructs the model to emit a MARKDOWN editorial guideline, while
 * U2's payload is JSON. Rather than rewriting the source-of-truth prose, the
 * prompt loader appends an OUTPUT_OVERRIDE block that re-declares the
 * expected JSON shape. This file therefore consumes the prompt-loader's
 * pre-wrapped output and runs the U3 validator on the parsed JSON.
 *
 * Pure of side effects beyond the LLM call. The route layer is responsible
 * for calling upsertEditorialGuideline + insertGuidelineVersion on a
 * \`status: 'ok'\` result.
 *
 * Per-route auth + Master-Lens-Definitive precheck happen in the route
 * (defense-in-depth from the UI gate). This orchestrator trusts that its
 * caller has already verified the precondition.
 *
 * Retry posture: maxRetries: 1 per
 * \`docs/solutions/performance-issues/retry-amplification-timeout-enhance-prompt.md\`.
 */

const SEEDER_MAX_TOKENS = 12288
const SEEDER_TEMPERATURE = 0.4
const SEEDER_TIMEOUT_MS = 280_000
const SEEDER_MAX_RETRIES = 1

/** Per-input character caps for the wrapped context blocks. Tuned to keep
 *  the full user prompt comfortably under Claude's context window even when
 *  every input is at its cap.
 *
 *  The master lens is NOT in this list (U13 · ENG-257). It is a lens DOCUMENT,
 *  so it rides `wrapDocumentContent` under the assembly's derived
 *  `LENS_DOCUMENT_MAX_CHARS` — a flat 20,000 here sat 3% above the longest
 *  live document and `sanitizeForPrompt` would have sliced the crossing off
 *  silently, while its whitespace collapse flattened the markdown structure
 *  on every run (D8). */
const SAMPLE_INPUTS_MAX_CHARS = 50_000
const LENS_INTERVIEW_MAX_CHARS = 100_000
const CLIENT_METADATA_MAX_CHARS = 5_000

export type SeederResult =
  | {
      status: 'ok'
      payload: EditorialGuidelinePayload
    }
  /** The Master Lens document is over its derived budget (U13 round 2): a typed refusal the
   *  route maps to an actionable 4xx — never an escaped `PromptDocumentBudgetError` 500. */
  | { status: 'document_too_long'; tag: string; actualChars: number; maxChars: number }
  | { status: 'ai_error'; message: string }
  | {
      status: 'validation_error'
      missing: string[]
      extra: string[]
      typeMismatches: ValidatorTypeMismatch[]
    }

export interface SeederParams {
  workspaceId: string
  masterLensMarkdown: string
  sampleInputs: unknown
  lensInterview: {
    transcript: string | null
    answers: unknown
  }
  clientMetadata: unknown
  createdByUserId: string
  sections: ReadonlyArray<SectionDescriptor>
  /**
   * Brand research from the ingestion pipeline (U17). Optional: a guideline seeded with NO
   * research still drafts from samples + interview, exactly as before — the research is a
   * better starting point, not a prerequisite.
   *
   * It goes INTO the prompt (a voice section written in ignorance of the brand's actual tone is
   * worse than useless) but the research-owned sections are written deterministically from it AFTER the model, not
   * copied by it. See `guideline-research.ts`.
   */
  research?: BrandResearch
}

export async function generateEditorialGuidelineDraft(
  client: SupabaseClient,
  params: SeederParams,
): Promise<SeederResult> {
  void client
  void params.workspaceId
  void params.createdByUserId

  // ─── 1. Build wrapped user-content blocks ───
  // The master lens is a DOCUMENT: same corpus rule as ENG-170 — the drafter reads the string
  // the system stores. `wrapDocumentContent` keeps every byte (no whitespace collapse, no
  // slice), strips wrapper tags to a fixed point, and THROWS over the assembly's derived
  // budget rather than trimming the tail off in silence. On THIS contract that throw is a typed
  // refusal (every other failure here is a status; an over-long document must not be the one
  // that escapes as a route 500 — U13 round 2).
  let masterLensBlock: string
  try {
    masterLensBlock = wrapDocumentContent(
      'master_lens',
      params.masterLensMarkdown ?? '',
      LENS_DOCUMENT_MAX_CHARS,
    )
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
  const sampleInputsBlock = wrapUserContent(
    'sample_inputs',
    safeJsonStringify(params.sampleInputs),
    SAMPLE_INPUTS_MAX_CHARS,
  )
  const lensInterviewBlock = wrapUserContent(
    'lens_interview',
    `${params.lensInterview.transcript ?? ''}\n---\n${safeJsonStringify(params.lensInterview.answers)}`,
    LENS_INTERVIEW_MAX_CHARS,
  )
  const clientMetadataBlock = wrapUserContent(
    'client_metadata',
    safeJsonStringify(params.clientMetadata),
    CLIENT_METADATA_MAX_CHARS,
  )
  const sectionSpecBlock = wrapUserContent(
    'section_spec',
    safeJsonStringify(buildSpecCatalogue(params.sections)),
    50_000,
  )

  // Research is derived from third-party accounts and pages — untrusted at the root, even
  // after the vision extractor scrubbed it. Wrapped, stripped, labelled as data.
  const researchBlock = params.research
    ? wrapUserContent('scraped_content', researchPromptBlock(params.research), 6_000)
    : ''

  const userPrompt = `MASTER_HOUSE_LENS, REFERENCE_SAMPLES (as sample_inputs), INTERVIEW_TRANSCRIPTS (as lens_interview), and CLIENT_METADATA follow. SECTION_SPEC enumerates the exact field keys you must emit under each section.

${masterLensBlock}

${sampleInputsBlock}

${lensInterviewBlock}

${clientMetadataBlock}
${researchBlock ? `\n${researchBlock}\n` : ''}
${sectionSpecBlock}

Now emit the editorial guideline as a single JSON object per OUTPUT_OVERRIDE. JSON only.`

  // ─── 2. Call AI ───
  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(CONFIG_SEEDER_PROMPT, userPrompt, {
      maxTokens: SEEDER_MAX_TOKENS,
      temperature: SEEDER_TEMPERATURE,
      timeout: SEEDER_TIMEOUT_MS,
      maxRetries: SEEDER_MAX_RETRIES,
    })
  } catch (err) {
    return { status: 'ai_error', message: (err as Error).message }
  }

  // ─── 3. Parse JSON ───
  const parsed = parseAIResponse<EditorialGuidelinePayload>(aiOutput)
  if (!parsed || typeof parsed !== 'object') {
    return {
      status: 'ai_error',
      message: 'Config Seeder returned a non-JSON response.',
    }
  }

  // ─── 3b. Overlay the research section (U17) ───
  //
  // BEFORE validation, so the validator sees a complete payload. ENG-241 deleted §16–§19, so this
  // no longer overlays scraped data at all — it normalises §17.competitors to "confirm me". The
  // `params.research` gate is kept exactly as it was: it no longer selects for anything the
  // overlay uses, but removing it would re-mark competitors on research-less seeds too.
  const withResearch = params.research ? applyResearchSections(parsed) : parsed

  // ─── 4. Validate against U2 spec ───
  const validation = validateGuidelinePayload(withResearch, params.sections)
  if (!validation.valid) {
    return {
      status: 'validation_error',
      missing: validation.missing,
      extra: validation.extra,
      typeMismatches: validation.typeMismatches,
    }
  }

  return { status: 'ok', payload: withResearch }
}

/**
 * JSON stringify that never throws on cycles / non-serialisable values.
 * The Config Seeder is given as much grounded input as we can hand it; we
 * never want a stray Date or non-serialisable object on the workspace row
 * to block the run entirely.
 */
function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value ?? null, null, 2)
  } catch {
    return 'null'
  }
}

/**
 * Compact field catalogue that mirrors the U2 spec. We hand this to the model
 * so it knows the EXACT field keys + control kinds expected under each
 * section without having to import the TS module. Keeps the prompt
 * deterministic across spec revisions.
 */
function buildSpecCatalogue(sections: ReadonlyArray<SectionDescriptor>) {
  return sections.map(section => ({
    section_id: section.id,
    number: section.number,
    title: section.title,
    kind: section.kind,
    fields: section.fields.map(field => ({
      key: field.key,
      label: field.label,
      control: field.control,
      ...(field.helperText ? { helperText: field.helperText } : {}),
      ...(field.defaultMarker ? { defaultMarker: field.defaultMarker } : {}),
      ...(field.alwaysMarker ? { alwaysMarker: field.alwaysMarker } : {}),
      ...(field.selectOptions
        ? { selectOptions: field.selectOptions.map(opt => opt.value) }
        : {}),
    })),
  }))
}
