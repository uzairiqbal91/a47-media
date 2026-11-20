import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  wrapDocumentContent,
  wrapUserContent,
  CLIENT_METADATA_MAX_CHARS,
  PromptDocumentBudgetError,
} from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import {
  applyResearchSections,
  researchPromptBlock,
  type BrandResearch,
} from './guideline-research'
import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
import { PRODUCT_RULES_SEEDER_PROMPT } from '@/lib/ai/product-rules-seeder-prompt'
import { applyProductRuleDefaults } from './product-brand-rules'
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
/* `CLIENT_METADATA_MAX_CHARS` is imported from `prompt-safety`. It used to be a module-local 5,000
 * here while ENG-552 exported a 4,000 under the same name for the other three sites — two values,
 * one identifier, and a docblock claiming one declaration served all four. */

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
  /**
   * ENG-2209 — `'product'` for a brand made in chat: the product rules prompt, and the three default
   * product rules written in after the model. Pass `sections: PRODUCT_RULES_SECTION_SPEC` with it.
   * Absent for newsroom rules, which run exactly as before.
   */
  rulesTemplate?: 'product'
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
    const systemPrompt = params.rulesTemplate === 'product' ? PRODUCT_RULES_SEEDER_PROMPT : CONFIG_SEEDER_PROMPT
    aiOutput = await callOpenRouter(systemPrompt, userPrompt, {
      maxTokens: SEEDER_MAX_TOKENS,
      temperature: SEEDER_TEMPERATURE,
      timeout: SEEDER_TIMEOUT_MS,
      maxRetries: SEEDER_MAX_RETRIES,
      tag: 'onboarding.guideline-seeder',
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

  // ─── 3a. Re-qualify field keys the model shortened (ENG-374) ───
  //
  // Every field key in the spec is `section_<n>.<name>`, and it lives inside a map already keyed
  // `section_<n>` — so the prefix reads as redundant, and under a long prompt the model drops it,
  // emitting `{"section_15": {"fields": {"red_lines": ...}}}`. The validator then reports all 15
  // declared keys missing and the route 422s, on a run whose CONTENT was fine. Observed live on
  // the MENA Fintech workspace (2 of 2 runs) while a workspace with a shorter lens + transcript
  // still passed — i.e. it is prompt-length-sensitive drift, not a code change, so a prompt tweak
  // alone would be a coin flip. Restore the prefix here instead.
  //
  // Deliberately narrow, so this can only ever RENAME a key the spec already declares:
  //   - a key the spec declares is left alone;
  //   - a bare `<name>` is qualified ONLY when `<sectionId>.<name>` is declared AND absent, so a
  //     payload carrying both keeps the qualified one and the bare one still surfaces as `extra`;
  //   - anything else is untouched and still reported.
  // It cannot invent a field, and it cannot mask a genuinely wrong key.
  const shortened = qualifyShortenedFieldKeys(parsed, params.sections)
  const qualified = params.rulesTemplate === 'product' ? applyProductRuleDefaults(shortened) : shortened

  // ─── 3b. Overlay the research section (U17) ───
  //
  // BEFORE validation, so the validator sees a complete payload. ENG-241 deleted §16–§19, so this
  // no longer overlays scraped data at all — it normalises §17.competitors to "confirm me". The
  // `params.research` gate is kept exactly as it was: it no longer selects for anything the
  // overlay uses, but removing it would re-mark competitors on research-less seeds too.
  const withResearch = params.research ? applyResearchSections(qualified) : qualified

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
 * Restore `section_<n>.` prefixes the Config Seeder dropped from its field keys (ENG-374).
 *
 * See the call site for why the model drops them. Pure: returns a new payload and never mutates
 * the input. Runs BEFORE `applyResearchSections`, which reads `section_17.competitors` by its
 * qualified key and would otherwise blank a competitors list the model had actually filled in.
 */
function qualifyShortenedFieldKeys(
  payload: EditorialGuidelinePayload,
  sections: ReadonlyArray<SectionDescriptor>,
): EditorialGuidelinePayload {
  const sectionsMap = (payload as { sections?: unknown }).sections
  if (!sectionsMap || typeof sectionsMap !== 'object' || Array.isArray(sectionsMap)) {
    return payload
  }

  const nextSections: Record<string, unknown> = { ...(sectionsMap as Record<string, unknown>) }
  let changed = false

  for (const section of sections) {
    const sectionValue = nextSections[section.id]
    if (!sectionValue || typeof sectionValue !== 'object' || Array.isArray(sectionValue)) continue

    const fieldsValue = (sectionValue as { fields?: unknown }).fields
    if (!fieldsValue || typeof fieldsValue !== 'object' || Array.isArray(fieldsValue)) continue

    const fields = fieldsValue as Record<string, unknown>
    const declared = new Set(section.fields.map(f => f.key))
    const nextFields: Record<string, unknown> = {}
    let sectionChanged = false

    for (const [key, value] of Object.entries(fields)) {
      const promoted = `${section.id}.${key}`
      // `!(promoted in fields)` — never overwrite a key the model got right.
      if (!declared.has(key) && declared.has(promoted) && !(promoted in fields)) {
        nextFields[promoted] = value
        sectionChanged = true
      } else {
        nextFields[key] = value
      }
    }

    if (sectionChanged) {
      nextSections[section.id] = { ...(sectionValue as object), fields: nextFields }
      changed = true
    }
  }

  return changed ? { ...payload, sections: nextSections as EditorialGuidelinePayload['sections'] } : payload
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
