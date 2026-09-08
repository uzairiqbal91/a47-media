/**
 * ENG-404 U12 (R20, R21, R24, R25; KD12, KD15, KD18, KD22, KD23; KTD10) — the Master Lens review.
 *
 * ─── What this is for ───
 *
 * A Master Lens is synthesised from a client's writing samples and an interview, and then it is the
 * only voice instruction the writer ever sees. Nothing today reads it back against the material it
 * came from, so a Lens that contradicts itself, that states a rule the client's own writing
 * disproves, that quietly dropped something the client said, or that is too vague to act on, ships
 * and stays shipped. Every piece written under it inherits the fault.
 *
 * ─── The rule that makes the output trustworthy ───
 *
 * Every finding carries VERBATIM quotes, and every quote is checked against the source the model
 * named before ANY finding is stored. One unmatched quote fails the whole run.
 *
 * Failing the run rather than dropping the bad finding is deliberate. A model that fabricated one
 * quote was not reliably reading the document for the others, and a card that says "your lens says
 * X" is worth an operator's attention only while that has never once been false. Partial storage
 * would trade the feature's entire claim on their trust for one salvaged finding.
 *
 * ─── Advisory, always (R24) ───
 *
 * The review never blocks promotion and never blocks generation. It runs after the Lens exists, its
 * failures are recorded rather than propagated, and a client whose review failed is in exactly the
 * position they were in before this feature existed. That is why the auto-trigger swallows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouter } from '@/lib/ai'
import { LENS_REVIEW_PROMPT } from '@/lib/ai/lens-prompts'
import {
  changedLines,
  describeChangeScope,
  scopeFindingsToChange,
} from '@/lib/clients/lens-review-scope'
import { classifyEditorialGuidelineApproval } from '@/lib/brand/brand-identity'
import { getCurrentLensVersion } from './lens-persistence'

/**
 * KD23 — Opus 5, the same model as the claim-check judge.
 *
 * Chosen over Sonnet for one reason: `self_contradiction` requires holding a long document in mind
 * and noticing that two individually-reasonable passages cannot both be obeyed. That is the finding
 * an operator cannot produce by skimming, so it is the one worth paying for. The cost lands per
 * Master Lens CREATION, not per piece of content.
 */
export const LENS_REVIEW_MODEL = 'anthropic/claude-opus-5'

/**
 * Completion ceiling — and note it is roughly 16x the size of the answer, on purpose.
 *
 * MEASURED against a real client's lens (andre-trungphan, 47,838 input chars across the four
 * documents), calling Opus 5 twice with the same prompt:
 *
 *   maxTokens = 8,192  -> finish_reason 'length', content NULL,   completion_tokens 8,192
 *   maxTokens = 32,000 -> finish_reason 'stop',   content 2,030c, completion_tokens 12,389
 *
 * The answer is ~2k characters. The other ~10k tokens are the model THINKING, and `max_tokens`
 * bounds reasoning plus content for a reasoning model — so a ceiling sized from the output is a
 * ceiling below the requirement. At 8,192 the model spent its entire budget thinking and returned a
 * 200 with null content, which is the ENG-271 shape this codebase has already been bitten by once
 * (`openrouter.ts` logs it explicitly). Sizing this from "a findings array is small" was the same
 * mistake in a new place.
 *
 * 32,000 is ~2.6x the measured requirement. Do NOT tune it down toward the observed number: 12,389
 * is one reading on one lens, and a longer lens with more to say thinks for longer. Size from the
 * ceiling, never the mean.
 */
export const LENS_REVIEW_MAX_TOKENS = 32_000
/** Zero: this is a reading task with a right answer, not a generative one. */
const LENS_REVIEW_TEMPERATURE = 0
const LENS_REVIEW_TIMEOUT_MS = 280_000
const LENS_REVIEW_MAX_RETRIES = 1

/** A run left `running` past this is orphaned — the worker died mid-review (R25). */
export const STALE_LENS_REVIEW_MS = 30 * 60 * 1000

/** KD22 — stored quotes are client material; a year-old finding nobody acted on has no value. */
export const LENS_REVIEW_RETENTION_MONTHS = 12

export const LENS_REVIEW_CATEGORIES = [
  'self_contradiction',
  'sample_disproves',
  'interview_dropped',
  'too_vague',
  // ENG-391 — the Lens contradicting the client's EDITORIAL GUIDELINE, which is a different
  // document with a different author. See `editorial_guideline` in LENS_REVIEW_SOURCES below.
  'guideline_conflict',
] as const
export type LensReviewCategory = (typeof LENS_REVIEW_CATEGORIES)[number]

/**
 * The labelled blocks the model is given, and the only values `evidence.source` may take.
 *
 * ─── Why `editorial_guideline` is here (ENG-391) ───
 *
 * The other four are all descriptions of the client's VOICE, and a reviewer holding only those can
 * find a Lens that argues with itself. It cannot find a Lens that argues with the client's
 * operational RULES, because until now it was never shown them — and the writer prompt carries
 * BOTH documents on every run.
 *
 * Daman Markets is the live case. Their editorial guideline §15 says *"Do not use overly technical
 * language or jargon… explain what it means, such that it makes sense to a beginner-level reader"*.
 * Their Master Lens says the opposite five times, once by naming the exact five terms to leave
 * undefined. A writer handed a general rule and a specific counter-rule follows the specific one.
 * Nothing could see that, because the two halves were never read by the same reader.
 *
 * The conflict is not exotic: the "terms used without definition" line is written by our own lens
 * extractor from the client's samples, while the plain-language rule is typed by an operator into
 * a different form. Two authors, two documents, and — before this — no reader of both.
 */
export const LENS_REVIEW_SOURCES = [
  'master_lens',
  'sample_lens',
  'qa_lens',
  'interview_answers',
  'editorial_guideline',
] as const
export type LensReviewSource = (typeof LENS_REVIEW_SOURCES)[number]

export interface LensReviewEvidence {
  source: LensReviewSource
  quote: string
  /**
   * ENG-469 — a replacement for THIS passage, when the finding needs more than one changed.
   *
   * The finding-level `proposedRewrite` replaces `evidence[0]` and nothing else. That was a
   * deliberate safety property (the model nominates the passage it edits, rather than the apply
   * guessing) with an unexamined consequence: a finding routinely cites two or three passages, and
   * the second is often the OTHER HALF of the contradiction. Applying rewrote the first, the card
   * vanished marked `accepted`, and the conflict stayed live.
   *
   * Measured on Daman Markets 2026-08-31: an operator accepted all six findings and **four** left
   * their second passage untouched — including one still instructing the writer to end articles
   * with a source list, which gets the piece DISCARDED.
   *
   * So a passage that must also change carries its own replacement here. Same safety property —
   * the model still nominates every passage it edits, explicitly, one rewrite per passage.
   *
   * Only meaningful on `master_lens` entries: the other four sources are evidence ABOUT the client,
   * not documents we may edit. Enforced in {@link parseLensReviewFindings}.
   *
   * ABSENT means "this passage is fine as it is" — the common case, and the reason this is optional
   * rather than required. An empty string is rejected rather than treated as a deletion; deleting a
   * passage outright is not something to express by omission.
   */
  rewrite?: string
}

export interface LensReviewFinding {
  category: LensReviewCategory
  summary: string
  evidence: LensReviewEvidence[]
  proposedRewrite: string | null
}

export type LensReviewSourceTexts = Record<LensReviewSource, string>

export type LensReviewResult =
  | { status: 'ok'; runId: string; findings: LensReviewFinding[] }
  | { status: 'already_running' }
  | { status: 'no_master_lens' }
  | { status: 'failed'; runId: string | null; reason: string }

// ─────────────────────────────────────────────────────────────────────────────
// Loading the sources
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The five blocks the reviewer reads.
 *
 * `master_lens` is the version under review — passed in by id rather than re-derived, because the
 * on-demand path reviews the version the WRITER reads (KTD10) and the auto path reviews the version
 * just generated, and those are not always the same row.
 *
 * The other four are the current ones. A missing block is supplied as an empty string rather than
 * omitted: the model must still see the label, or "the interview said nothing about X" and "there
 * is no interview" become the same input, and it will report the second as `interview_dropped`.
 *
 * ─── The guideline is read through the resolver the WRITER uses (ENG-391, ENG-170) ───
 *
 * `classifyEditorialGuidelineApproval` is the same read as `loadApprovedEditorialGuideline` — the
 * one `prepareRun` calls to build `brand_context_cache` — differing only in that it never raises
 * the never-approved alert, which is right here: rendering a review is not a generation run
 * (ENG-316 · KTD1). Going through it rather than querying the table means the reviewer judges the
 * EXACT string the writer is handed. ENG-170 is the recorded case of a gate and a writer reading
 * two derivations of one document and silently disagreeing; a second query here would rebuild that.
 *
 * Note it deliberately returns the CURRENT SAVED guideline, not the last approved one (ENG-404):
 * an operator's unapproved edit is live to the writer, so it must be live to the reviewer too, or
 * the review would clear a conflict that is presently reaching the model.
 */
export async function loadLensReviewSources(
  client: SupabaseClient,
  params: { workspaceId: string; masterLensMarkdown: string },
): Promise<LensReviewSourceTexts> {
  const [sample, qa, interview, guideline] = await Promise.all([
    getCurrentLensVersion(client, { workspaceId: params.workspaceId, lensType: 'sample' }),
    getCurrentLensVersion(client, { workspaceId: params.workspaceId, lensType: 'qa' }),
    client
      .from('client_interviews')
      .select('captured_answers')
      .eq('client_workspace_id', params.workspaceId)
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    classifyEditorialGuidelineApproval(params.workspaceId, client),
  ])

  return {
    master_lens: params.masterLensMarkdown,
    sample_lens: readPayloadMarkdown(sample?.jsonPayload, 'sample_lens_md'),
    qa_lens: readPayloadMarkdown(qa?.jsonPayload, 'qa_lens_md'),
    interview_answers: renderInterviewAnswers(
      (interview.data as { captured_answers: unknown } | null)?.captured_answers,
    ),
    editorial_guideline: guideline.guideline?.markdown ?? '',
  }
}

function readPayloadMarkdown(payload: Record<string, unknown> | undefined, key: string): string {
  const v = payload?.[key]
  return typeof v === 'string' ? v : ''
}

/**
 * Interview answers as flat `question: answer` lines.
 *
 * The rendering matters more than it looks: this exact string is what evidence quotes are checked
 * against, so it must be STABLE and it must be what the model was shown. Nested objects are
 * JSON-stringified rather than flattened further — a quote from inside one still matches, and
 * inventing a prettier flattening would produce text the model saw but the checker rebuilt
 * differently.
 */
export function renderInterviewAnswers(captured: unknown): string {
  if (!captured || typeof captured !== 'object' || Array.isArray(captured)) return ''
  const lines: string[] = []
  for (const [key, value] of Object.entries(captured as Record<string, unknown>)) {
    if (value === null || value === undefined || value === '') continue
    const rendered =
      typeof value === 'string'
        ? value
        : Array.isArray(value)
          ? value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('; ')
          : typeof value === 'object'
            ? JSON.stringify(value)
            : String(value)
    lines.push(`${key}: ${rendered}`)
  }
  return lines.join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
// Parsing and evidence validation
// ─────────────────────────────────────────────────────────────────────────────

export class LensReviewParseError extends Error {}
export class LensReviewEvidenceError extends Error {}

/**
 * Strict parse. Anything unexpected throws — this NEVER salvages what it can.
 *
 * A malformed response means the model was not doing what it was asked; the findings that happen to
 * be well-formed inside a broken envelope carry no more authority than the broken part. Storing
 * them would let a degraded run look like a clean one.
 */
export function parseLensReviewFindings(raw: string | null): LensReviewFinding[] {
  // `callOpenRouter` is TYPED as returning a string and can return null in practice: OpenRouter
  // answers 200 with `message.content: null` when a reasoning model spends its whole budget
  // thinking (ENG-271, logged in `openrouter.ts`). Reaching `.trim()` on that threw
  // "Cannot read properties of null (reading 'trim')" — a TypeError stored as the run's failure
  // reason, which tells an operator nothing and reads like a code fault rather than a budget one.
  if (raw === null || raw === undefined) {
    throw new LensReviewParseError(
      'the model returned no content — it most likely spent its whole token budget reasoning '
      + '(finish_reason "length"); see LENS_REVIEW_MAX_TOKENS',
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(stripCodeFence(raw))
  } catch (err) {
    throw new LensReviewParseError(`response was not JSON: ${(err as Error).message}`)
  }

  const root = parsed as { findings?: unknown } | null
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new LensReviewParseError('response was not an object')
  }
  if (!Array.isArray(root.findings)) {
    throw new LensReviewParseError('response had no `findings` array')
  }

  return root.findings.map((entry, i) => {
    const f = entry as Record<string, unknown>
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      throw new LensReviewParseError(`finding ${i} was not an object`)
    }
    if (!LENS_REVIEW_CATEGORIES.includes(f.category as LensReviewCategory)) {
      throw new LensReviewParseError(`finding ${i} had unknown category "${String(f.category)}"`)
    }
    if (typeof f.summary !== 'string' || f.summary.trim() === '') {
      throw new LensReviewParseError(`finding ${i} had no summary`)
    }
    if (!Array.isArray(f.evidence) || f.evidence.length === 0) {
      // An unquotable finding is exactly what the prompt forbids, and the one thing an operator
      // cannot check. It fails the run rather than being stored as a bare assertion.
      throw new LensReviewParseError(`finding ${i} carried no evidence`)
    }

    const evidence = f.evidence.map((e, j) => {
      const ev = e as Record<string, unknown>
      if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
        throw new LensReviewParseError(`finding ${i} evidence ${j} was not an object`)
      }
      if (!LENS_REVIEW_SOURCES.includes(ev.source as LensReviewSource)) {
        throw new LensReviewParseError(
          `finding ${i} evidence ${j} named unknown source "${String(ev.source)}"`,
        )
      }
      if (typeof ev.quote !== 'string' || ev.quote.trim() === '') {
        throw new LensReviewParseError(`finding ${i} evidence ${j} had no quote`)
      }
      // ENG-469 — a per-passage replacement. Absent is the normal case ("this passage is fine").
      //
      // `null` counts as absent. A model told a field exists routinely emits an explicit null for
      // the case it was told to omit, and null here MEANS what absence means. Throwing on it would
      // fail the whole run — `LensReviewParseError` is caught by the runner, which marks the review
      // `failed` and discards every other finding — so reviews that pass today would start dying
      // wholesale over a field that carried no instruction. An empty STRING is still rejected:
      // that is a model trying to express a deletion by omission, which it may not do.
      if (ev.rewrite !== undefined && ev.rewrite !== null) {
        if (typeof ev.rewrite !== 'string' || ev.rewrite.trim() === '') {
          throw new LensReviewParseError(
            `finding ${i} evidence ${j} carried an empty rewrite — omit the field instead`,
          )
        }
        // The other four sources are evidence ABOUT the client (their samples, their interview,
        // their guideline). They are not ours to edit, and the apply path only ever writes the
        // lens. A rewrite attached to one of them is a model error worth failing on rather than
        // ignoring: silently dropping it would leave the operator believing it applied.
        if (ev.source !== 'master_lens') {
          throw new LensReviewParseError(
            `finding ${i} evidence ${j} proposed a rewrite for ${String(ev.source)}, `
            + 'which is not a document we may edit',
          )
        }
      }
      return {
        source: ev.source as LensReviewSource,
        quote: ev.quote,
        ...(typeof ev.rewrite === 'string' ? { rewrite: ev.rewrite } : {}),
      }
    })

    const rewrite = f.proposedRewrite
    const proposedRewrite = typeof rewrite === 'string' && rewrite.trim() !== '' ? rewrite : null

    // U13's apply path substitutes `proposedRewrite` for evidence[0] in the lens markdown. That
    // makes evidence[0] load-bearing: it decides WHICH of the client's words get overwritten.
    //
    // Enforced here rather than inferred at apply time. The alternative — "find the first
    // master_lens quote and hope that is the one" — is a guess about a destructive edit to a
    // client's voice document, and for a self_contradiction (two lens passages, one rewrite) it is
    // a coin flip. A finding that does not meet this cannot be applied safely, so it fails the run
    // instead of arriving at an operator with an apply button that would do the wrong thing.
    if (proposedRewrite && evidence[0].source !== 'master_lens') {
      throw new LensReviewParseError(
        `finding ${i} proposed a rewrite but its first evidence quote is from `
        + `${evidence[0].source}, not master_lens — there is nothing to replace`,
      )
    }

    return {
      category: f.category as LensReviewCategory,
      summary: f.summary,
      evidence,
      proposedRewrite,
    }
  })
}

/** ```json fences around an otherwise-valid body. Tolerated: it is packaging, not content. */
function stripCodeFence(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('```')) return trimmed
  return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim()
}

/**
 * Collapse whitespace runs to a single space, and nothing else.
 *
 * "Verbatim" has to survive line wrapping. The Lens is markdown, so a sentence the model quotes
 * correctly may sit across a newline in the source and arrive here with a space instead — a
 * difference that carries no meaning and would fail every long quote, making the whole check a
 * random failure generator rather than a fabrication detector.
 *
 * Nothing else is normalised. Case, punctuation, quote marks, dashes and digits must match exactly:
 * those are the parts a fabricated or "tidied" quote gets wrong, and softening any of them is how
 * this check quietly stops detecting anything.
 */
function normaliseForQuoteMatch(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Every quote must appear in the source it NAMED — not merely in some source.
 *
 * Matching against "any of the four" would catch fabrication but pass a finding that says "your
 * Lens says X" about words that are actually in the client's samples. The card would be a true
 * statement about the wrong document, which is a worse failure than a fabricated quote: it reads as
 * correct and sends the operator to edit a passage that does not exist.
 */
export function validateLensReviewEvidence(
  findings: LensReviewFinding[],
  sources: LensReviewSourceTexts,
): void {
  const normalised: Record<string, string> = {}
  for (const key of LENS_REVIEW_SOURCES) normalised[key] = normaliseForQuoteMatch(sources[key])

  for (const [i, finding] of findings.entries()) {
    for (const [j, ev] of finding.evidence.entries()) {
      const haystack = normalised[ev.source]
      const needle = normaliseForQuoteMatch(ev.quote)
      if (needle === '' || !haystack.includes(needle)) {
        throw new LensReviewEvidenceError(
          `finding ${i} evidence ${j}: quote does not appear in ${ev.source} — `
          + `"${ev.quote.slice(0, 120)}"`,
        )
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The run
// ─────────────────────────────────────────────────────────────────────────────

export interface RunLensReviewParams {
  workspaceId: string
  lensId: string
  lensVersionId: string
  masterLensMarkdown: string
  trigger: 'auto' | 'on_demand'
  /**
   * The version this one replaced, when there is one.
   *
   * ENG-477 — supplying it scopes the review to what the operator actually changed
   * (`lens-review-scope.ts`). Absent or null means an unscoped review of the whole document, which
   * is right for a first version and is what every caller did before this existed.
   */
  previousMasterLensMarkdown?: string | null
}

/**
 * Review one Master Lens version end to end.
 *
 * The run row is inserted BEFORE the model call, on purpose. If the worker dies mid-review the row
 * survives as `running` and the reaper can find and fail it; a row written only on success would
 * leave a crashed review indistinguishable from one that never started, and R25's badge would show
 * nothing at all rather than showing that something went wrong.
 *
 * `client` must be a SERVICE-ROLE client: both tables refuse `authenticated` writes.
 */
export async function runLensReview(
  client: SupabaseClient,
  params: RunLensReviewParams,
): Promise<LensReviewResult> {
  if (params.masterLensMarkdown.trim() === '') return { status: 'no_master_lens' }

  const insert = await client
    .from('lens_review_runs')
    .insert({
      client_workspace_id: params.workspaceId,
      lens_id: params.lensId,
      lens_version_id: params.lensVersionId,
      trigger: params.trigger,
      status: 'running',
      model: LENS_REVIEW_MODEL,
    })
    .select('id')
    .single()

  if (insert.error) {
    // 23505 is the one-running-per-lens index: a review is already in flight for this lens. Not an
    // error to report — the operator gets the one that is already running.
    if (insert.error.code === '23505') return { status: 'already_running' }
    return { status: 'failed', runId: null, reason: insert.error.message }
  }
  const runId = (insert.data as { id: string }).id

  try {
    const sources = await loadLensReviewSources(client, {
      workspaceId: params.workspaceId,
      masterLensMarkdown: params.masterLensMarkdown,
    })

    /**
     * What changed since the version this one replaced.
     *
     * Empty when there is no previous version, or when the edit added no new text — and empty means
     * NO scoping, so the review behaves exactly as it always did. See `lens-review-scope.ts` for
     * why this fails open.
     */
    const changed = params.previousMasterLensMarkdown
      ? changedLines(params.previousMasterLensMarkdown, params.masterLensMarkdown)
      : []

    const raw = await callOpenRouter(
      LENS_REVIEW_PROMPT,
      buildReviewUserPrompt(sources, describeChangeScope(changed)),
      {
      model: LENS_REVIEW_MODEL,
      maxTokens: LENS_REVIEW_MAX_TOKENS,
      temperature: LENS_REVIEW_TEMPERATURE,
      timeout: LENS_REVIEW_TIMEOUT_MS,
      maxRetries: LENS_REVIEW_MAX_RETRIES,
      responseFormat: { type: 'json_object' },
      tag: 'onboarding.lens-review',
      },
    )

    const parsedFindings = parseLensReviewFindings(raw)
    // Before ANY row is written. A finding that reaches the table has had its quotes checked.
    //
    // Validation runs on EVERYTHING the model returned, before scoping. A finding that quotes text
    // nobody was shown is a fabrication, and it must fail the run whether or not the scope would
    // have dropped it — a filter is not a substitute for the evidence check, and letting the two
    // swap places would make the run's integrity depend on what the operator happened to edit.
    validateLensReviewEvidence(parsedFindings, sources)

    const findings = scopeFindingsToChange(parsedFindings, changed)

    if (findings.length > 0) {
      const { error } = await client.from('lens_review_findings').insert(
        findings.map((f) => ({
          run_id: runId,
          category: f.category,
          summary: f.summary,
          evidence: f.evidence,
          proposed_rewrite: f.proposedRewrite,
        })),
      )
      if (error) throw new Error(`persisting findings failed: ${error.message}`)
    }

    await client
      .from('lens_review_runs')
      .update({ status: 'completed', finished_at: new Date().toISOString() })
      .eq('id', runId)

    return { status: 'ok', runId, findings }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    // Recorded, never thrown onward. The caller is a lens generation that already succeeded (R24).
    // The write itself is wrapped: we are already handling a failure, and letting the bookkeeping
    // throw here would replace a recorded failure with an unrecorded one AND propagate it.
    try {
      await client
        .from('lens_review_runs')
        .update({
          status: 'failed',
          failure_reason: reason.slice(0, 2000),
          finished_at: new Date().toISOString(),
        })
        .eq('id', runId)
    } catch (writeErr) {
      console.error('[lens-review] could not record the failure', {
        runId,
        reason,
        error: writeErr instanceof Error ? writeErr.message : String(writeErr),
      })
    }
    return { status: 'failed', runId, reason }
  }
}

function buildReviewUserPrompt(
  sources: LensReviewSourceTexts,
  changeScope: string | null,
): string {
  // The tags are the same labels `evidence.source` uses, so what the model was shown and what the
  // checker searches are named identically. Renaming one without the other silently fails every
  // quote from the renamed block.
  const blocks = LENS_REVIEW_SOURCES.map(
    (key) => `<${key}>\n${sources[key] || '(none supplied)'}\n</${key}>`,
  )

  // The scope goes LAST and outside the source tags. Inside one it would become quotable text that
  // `validateLensReviewEvidence` searches, and a model could then cite the instructions back as
  // evidence from the document.
  if (changeScope) blocks.push(changeScope)

  return blocks.join('\n\n')
}

/**
 * Fail runs whose worker died (R25).
 *
 * Without this a crashed review shows "in progress" forever, and — because of the
 * one-running-per-lens index — permanently blocks every future review of that lens. The badge and
 * the block are the same bug.
 */
export async function reapStaleLensReviews(
  client: SupabaseClient,
  opts: { olderThanMs?: number; now?: Date } = {},
): Promise<number> {
  const cutoff = new Date(
    (opts.now?.getTime() ?? Date.now()) - (opts.olderThanMs ?? STALE_LENS_REVIEW_MS),
  ).toISOString()

  const { data, error } = await client
    .from('lens_review_runs')
    .update({
      status: 'failed',
      failure_reason: 'Review did not finish — the worker stopped before recording a result.',
      finished_at: new Date().toISOString(),
    })
    .eq('status', 'running')
    .lt('started_at', cutoff)
    .select('id')

  if (error) {
    console.error('[lens-review] stale reaper failed', { error: error.message })
    return 0
  }
  return (data as unknown[] | null)?.length ?? 0
}

/**
 * Delete review runs past the retention window (KD22).
 *
 * Findings cascade from the run, so this one DELETE removes the stored quotes too. The quotes are a
 * client's own words about their own voice; holding them for a year after nobody acted on the
 * finding earns nothing and is the kind of quiet accumulation a client would be surprised by.
 *
 * Returns the number of runs removed. `client` must be service-role.
 */
export async function deleteExpiredLensReviews(
  client: SupabaseClient,
  opts: { retentionMonths?: number; now?: Date } = {},
): Promise<number> {
  const now = opts.now ?? new Date()
  const cutoff = new Date(now)
  // setUTCMonth handles the rollover (August minus 12 is last August), and reading the field back
  // rather than computing 365 days keeps this correct across a leap year.
  cutoff.setUTCMonth(cutoff.getUTCMonth() - (opts.retentionMonths ?? LENS_REVIEW_RETENTION_MONTHS))

  const { data, error } = await client
    .from('lens_review_runs')
    .delete()
    .lt('started_at', cutoff.toISOString())
    .select('id')

  if (error) {
    console.error('[lens-review] retention cleanup failed', { error: error.message })
    return 0
  }
  return (data as unknown[] | null)?.length ?? 0
}
