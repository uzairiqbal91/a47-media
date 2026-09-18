/**
 * The four writing constraints an operator CONFIRMED for a client (U2 · R1, R4, R6).
 *
 * Both directions live here — the write the confirmation route issues, and the read both consumers
 * resolve through — because two stores is the shape that made an approval-void a complete no-op
 * elsewhere in this codebase, and a test mocking one consumer's read proved nothing about the other
 * (KTD4).
 *
 * ─── What "confirmed" buys, and what it costs to get wrong ───
 *
 * `deriveConstraintsFromLens` recovers these four numbers by matching regexes against LLM-written
 * prose. Four review rounds on PR #526 failed to make that work: 24 of 45 realistic lens lines
 * produce a wrong answer, five of them printing a hard limit the client never stated under a heading
 * asserting the client's own lens stated it. The root cause is not a missing pattern — a regex
 * lexicon is being asked to decide SCOPE, whether a cue governs a particular number, which regexes
 * cannot express.
 *
 * That was survivable while nothing consumed the values. The enforcement plan removes the
 * survivability: its four counting rules rewrite copy against these thresholds, so a
 * `max_sentence_words: 8` recovered from a headline rule stops being a bad suggestion and becomes an
 * instruction to rewrite every sentence that client publishes to eight words. So a person confirms
 * (KD2). Extraction still runs — it PRE-FILLS the card so the operator corrects rather than types —
 * and it never reaches a consumer (R5).
 *
 * ─── Version binding is the row itself (KTD1, KTD5) ───
 *
 * The record lives on the `lens_versions` row, so "which prose was confirmed" cannot drift: it is
 * that row's identity. `master-lens-saver` builds a fresh payload naming each preserved key
 * individually, so a `json_payload` field would be dropped on every lens edit — and adding a
 * preserve line would carry values onto prose they were never confirmed against. Those are R4's two
 * failure directions, and they are the bidirectional divergence ENG-173 removed from this same
 * table. Columns give R4 by construction: an edit inserts a new version whose columns are NULL.
 *
 * Every read here is pinned to a VERSION, never to a lens. "Confirmed values exist for a version of
 * this lens" must not clear a question about *this* version — the same distinction that already
 * governs how definitive-ness is read.
 *
 * ─── The database guard does NOT constrain this module (KTD3) ───
 *
 * Callers reach {@link recordConfirmedConstraints} with a **service-role** client, including
 * `session.client`, because `createStaffWorkspaceSession` itself opens with `createServiceClient()`.
 * The migration's `auth.role() IS DISTINCT FROM 'service_role'` predicate therefore never fires on
 * this path. The guard's job is to refuse a token-bearing workspace owner writing these columns
 * directly through PostgREST — `lens_versions` carries a blanket grant and its UPDATE policy has a
 * `USING` with no `WITH CHECK`, so every column is client-writable unless a trigger names it.
 *
 * So the scoping below — lens-belongs-to-workspace, then `lens_id` + `lens_type` re-pinned on the
 * UPDATE itself — is the ONLY control on this path. Review it as if the trigger did not exist.
 */

import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  HOUSE_DEFAULT_CONSTRAINTS,
  HOUSE_RESOLVED_CONSTRAINTS,
  PLAUSIBLE_ARTICLE_WORDS,
  PLAUSIBLE_PARAGRAPH_SENTENCES,
  PLAUSIBLE_PARAGRAPH_WORDS,
  PLAUSIBLE_OPENING_SUMMARY_WORDS,
  type ArticleRequirements,
  PLAUSIBLE_SENTENCE_WORDS,
  suggestedArticleWordBand,
  type ResearchPosture,
  type DerivedConstraints,
  type ResolvedWriterConstraints,
} from '@/lib/lens/writer-constraints'
import type {
  GuidelineCountableLimits,
  GuidelineLimit,
} from './guideline-countable-limits'

/**
 * The current constraint values an operator supplies. Nothing else — every attribution field is
 * server-derived.
 *
 * `forbid…`, not `allow…`, matching {@link DerivedConstraints} and the column names 1:1. There is no
 * polarity flip anywhere between the column and the rendered block, which is deliberate: an
 * inversion is a one-character defect that reads as correct and produces the exact opposite
 * instruction.
 */
export interface WriterConstraintValues {
  maxSentenceWords: number
  maxParagraphSentences: number
  maxParagraphWords: number
  forbidBodyQuestions: boolean
  forbidBodyExclamations: boolean
  openingSummaryEnabled: boolean
  openingSummaryBulletCount: number
  openingSummaryMaxWordsPerBullet: number
  researchPosture: ResearchPosture
  /**
   * The confirmed ARTICLE word band (§15 U9), or nulls for "this publication states no length".
   *
   * Both bounds are optional on the request and default to null, so a confirmation written before
   * these columns existed — and a card the operator did not touch — clears nothing and confirms
   * nothing. A band is only in force once a person put a number in it.
   */
  articleMinWords: number | null
  articleMaxWords: number | null
}

/** The four fields the original confirmation flow stored before article requirements existed. */
export interface LegacyWriterConstraintValues {
  maxSentenceWords: number
  maxParagraphSentences: number
  forbidBodyQuestions: boolean
  forbidBodyExclamations: boolean
}

interface WriterConstraintConfirmationAttribution {
  versionId: string
  versionNumber: number
  confirmedAt: string
  confirmedByName: string | null
}

/**
 * The confirmed ARTICLE word band, read as its OWN all-or-nothing group (§15 U9 step 2).
 *
 * ⚠ DELIBERATELY NOT PART OF THE FIVE MIGRATED FIELDS. `readConfirmationFromRow` reads those five
 * as one group that THROWS on a mixed set. Every already-confirmed row on production has the five
 * present and these two NULL, so folding them in would make every live confirmation "mixed" and
 * break generation for every confirmed client the moment the columns landed — with locally passing
 * tests, because the fixtures are fully populated. Its own group, its own rule.
 */
export interface ConfirmedArticleWordBand {
  articleMinWords: number | null
  articleMaxWords: number | null
}

/** A current confirmation: every writing and article-requirement field was reviewed together. */
export interface ConfirmedWriterConstraints extends WriterConstraintValues {
  confirmationCoverage: 'complete'
  versionId: string
  versionNumber: number
  confirmedAt: string
  confirmedByName: string | null
}

/**
 * A confirmation written before the article-requirement columns were added.
 *
 * Its four stored decisions remain authoritative. The absent fields are intentionally not filled
 * from house defaults: doing so under the old person's timestamp would manufacture an approval.
 */
export interface LegacyConfirmedWriterConstraints
  extends LegacyWriterConstraintValues,
    WriterConstraintConfirmationAttribution,
    ConfirmedArticleWordBand {
  confirmationCoverage: 'legacy'
}

export type WriterConstraintsConfirmation =
  | ConfirmedWriterConstraints
  | LegacyConfirmedWriterConstraints

/** The promoted writer version and how much of its constraint schema a person reviewed. */
export interface AppliedWriterConstraints {
  versionId: string | null
  confirmationCoverage: WriterConstraintsConfirmation['confirmationCoverage'] | null
  /**
   * The article word band on the PROMOTED version — the one generation actually judges against.
   *
   * Its own field rather than a re-read of `confirmationCoverage`, because the band is its own
   * group: a legacy confirmation has `coverage: 'legacy'` and may still carry a band, and a
   * `complete` one may carry none. The band-arming question (ENG-317 KTD4) is "would confirming
   * put a cap on a client who has none in force", and only this field answers it.
   *
   * `null` means no band, or that we could not find out — the card treats both as "ask", on the
   * same fail-toward-consent discipline as {@link confirmingWouldArmRequirements}.
   */
  articleBand?: { min: number | null; max: number | null } | null
}

/**
 * Would confirming ARM a length cap for this client? (ENG-317 R7, KTD4)
 *
 * A SECOND predicate beside {@link confirmingWouldArmRequirements}, never a widening of it. They
 * ask about different behaviours: that one is the paragraph/summary structure checker, this one is
 * the word band the length check counts against. Folding the band into that predicate would make
 * one tick cover two consequences, which is how a consent prompt becomes a formality.
 *
 * Reads the PROMOTED version's band (the version generation reads), not the draft the card shows —
 * the warning must describe what generation would actually judge. `applied` null or missing means
 * the promoted-version read failed, which resolves TRUE: arming a cap on the strength of a read
 * that did not work is the outcome the prompt exists to prevent.
 *
 * `bandBeingWritten` is the draft: a confirm that writes no band arms nothing, so there is nothing
 * to disclose.
 */
export function confirmingWouldArmArticleBand(
  applied: AppliedWriterConstraints | null | undefined,
  bandBeingWritten: { min: number | null; max: number | null },
): boolean {
  if (bandBeingWritten.min === null && bandBeingWritten.max === null) return false
  if (!applied) return true
  const band = applied.articleBand
  return !band || (band.min === null && band.max === null)
}

/**
 * Would confirming ARM the article-requirements checker for this client? (ENG-326 R11, KTD6)
 *
 * ─── WHY THIS QUESTION NEEDS ITS OWN CONSENT ───
 *
 * The five migrated fields are a CAPABILITY SWITCH: their presence — not their value — selects a
 * code path. {@link resolveWriterConstraints} attaches `articleRequirements` only when coverage is
 * `complete`, and that field is what makes the pipeline check paragraph length, opening summaries and
 * bullet caps on every future article. So one click on "Confirm constraints" writes five numbers AND
 * starts a checker that has never run for this client. On 2026-08-17 that combination destroyed three
 * of Daman Markets' articles in thirteen minutes.
 *
 * ─── WHY `confirmationCoverage !== 'complete'` AND NOT `confirmed === null` ───
 *
 * A LEGACY confirmation is non-null and NOT armed: it predates the migrated columns, so all five are
 * NULL and the checker does not run. Daman was exactly that — a real confirmation on record, with the
 * checker dormant. Testing for "no confirmation" would have shown no consent prompt to the one class
 * of client where confirming changes behaviour.
 *
 * A NULL or missing `applied` means the promoted-version read failed. That resolves TRUE — ask for
 * consent — because the alternative is arming a checker on the strength of a read that did not work.
 */
export function confirmingWouldArmRequirements(
  applied: AppliedWriterConstraints | null | undefined,
): boolean {
  return applied?.confirmationCoverage !== 'complete'
}

/**
 * The read's THREE-way result (KTD7).
 *
 * `unconfirmed` and `read_failed` are different answers and must not be collapsed. House defaults
 * are a real answer for an unconfirmed client (R6); a failed read is not, and rendering it as "not
 * confirmed" beside an action whose write is an unconditional UPDATE offers the operator a button
 * that would overwrite a real record the page merely failed to load.
 */
/**
 * The stored target length on the row that was read, on EVERY arm (ENG-317 R1 read side).
 *
 * On every arm because the target has nothing to do with confirmation: it is seeded from the
 * client's own samples, so an `unconfirmed` version carries one just as often as a `confirmed` one.
 * Putting it only on the confirmed arm would leave the card's target box empty for exactly the 8 of
 * 9 clients this feature exists for.
 *
 * `read_failed` carries `null` and means nothing — the caller must not render a target from a read
 * that did not work.
 */
export type LoadConfirmedConstraintsResult =
  | {
      status: 'confirmed'
      constraints: WriterConstraintsConfirmation
      targetArticleWords: number | null
    }
  | { status: 'unconfirmed'; targetArticleWords: number | null }
  | { status: 'read_failed'; error: string; targetArticleWords: null }

export type RecordConfirmedConstraintsResult =
  | { status: 'ok'; constraints: ConfirmedWriterConstraints }
  | { status: 'not_found' }
  | { status: 'lens_workspace_mismatch' }

/**
 * ONE column list, used by the read AND by the write.
 *
 * A widened write cannot outrun the read: `buildConfirmationPatch` builds its payload from these
 * names, and a test asserts every key it emits appears here. A column the write set and the read
 * did not select would be a value stored, guarded, and invisible to both consumers — which looks
 * exactly like an unconfirmed client and is the failure this constant exists to make impossible.
 *
 * `id` and `version_number` ride along because a confirmation is only meaningful with the version
 * it was made against, and re-fetching that separately is a second query that can disagree.
 */
export const WRITER_CONSTRAINT_COLUMNS = [
  // Length is in this list so a select that omits it fails LOUDLY in `resolveWriterConstraints`
  // rather than resolving every client to "no stated length" — the silent-house-default failure the
  // list's own comment describes. It is NOT written by `buildConfirmationPatch`: the confirmation
  // card owns the four voice rules, while length is seeded from samples and edited on its own route.
  'writer_target_article_words',
  // §15 U9 — the CONFIRMED article word band, the thing `validateArticleLength` counts against.
  // Distinct from the target above: a target is what we ask the writer for, a band is what we check
  // the finished piece against. Written by `buildConfirmationPatch` (unlike the target) because a
  // band that refuses a client's article IS an attestation — somebody has to have agreed to it.
  'writer_article_min_words',
  'writer_article_max_words',
  'writer_max_sentence_words',
  'writer_max_paragraph_sentences',
  'writer_max_paragraph_words',
  'writer_forbid_body_questions',
  'writer_forbid_body_exclamations',
  'writer_opening_summary_enabled',
  'writer_opening_summary_bullet_count',
  'writer_opening_summary_max_words_per_bullet',
  'writer_research_posture',
  'writer_constraints_confirmed_at',
  'writer_constraints_confirmed_by',
  'writer_constraints_confirmed_by_name',
] as const

/**
 * Columns in the list above that a CONFIRMATION does not write.
 *
 * Read and selected like every other, but set on its own path: a confirmation is a person vouching
 * for the four voice rules that rewrite prose, while article length is seeded from the client's own
 * samples and merely shapes a prompt line. Writing it under the confirmation's attribution columns
 * would make an unconfirmed lens read as confirmed.
 *
 * Declared here rather than as a literal in the test so the exemption is ONE fact both halves see —
 * a new column added to `WRITER_CONSTRAINT_COLUMNS` and forgotten in `buildConfirmationPatch` still
 * fails the guard, because it will not be in this list.
 */
export const COLUMNS_NOT_WRITTEN_BY_CONFIRMATION = ['writer_target_article_words'] as const

/** The `select()` string, version identity first. */
export const WRITER_CONSTRAINT_SELECT = ['id', 'version_number', ...WRITER_CONSTRAINT_COLUMNS].join(
  ', ',
)

/**
 * The row patch a confirmation writes.
 *
 * Split out of {@link recordConfirmedConstraints} so its KEYS are inspectable without a database —
 * that is what lets a unit test prove the write cannot name a column the read does not select.
 * Every attribution field is derived here from the server's own state; the caller supplies the
 * constraint values and the recorder's identity, never a timestamp.
 */
export function buildConfirmationPatch(
  values: WriterConstraintValues,
  attribution: { confirmedByUserId: string; confirmedByName: string | null },
): Record<string, unknown> {
  return {
    writer_max_sentence_words: values.maxSentenceWords,
    writer_max_paragraph_sentences: values.maxParagraphSentences,
    writer_max_paragraph_words: values.maxParagraphWords,
    writer_forbid_body_questions: values.forbidBodyQuestions,
    writer_forbid_body_exclamations: values.forbidBodyExclamations,
    writer_opening_summary_enabled: values.openingSummaryEnabled,
    writer_opening_summary_bullet_count: values.openingSummaryBulletCount,
    writer_opening_summary_max_words_per_bullet: values.openingSummaryMaxWordsPerBullet,
    writer_research_posture: values.researchPosture,
    writer_article_min_words: values.articleMinWords,
    writer_article_max_words: values.articleMaxWords,
    writer_constraints_confirmed_at: new Date().toISOString(),
    writer_constraints_confirmed_by: attribution.confirmedByUserId,
    writer_constraints_confirmed_by_name: attribution.confirmedByName,
  }
}

/**
 * Validate operator-supplied values against the plausibility bands, and reject rather than store.
 *
 * The bands are imported, never restated: they are the same numbers the extraction uses to throw
 * out an implausible match, and two copies of "plausible" is two definitions that drift.
 *
 * Rejecting is the point. Storing an out-of-band value and clamping it later would put a number in
 * front of the writer that neither the client nor the operator chose, which is the class of defect
 * this whole unit exists to remove.
 */
export type ValidateResult =
  | { ok: true; values: WriterConstraintValues }
  | { ok: false; error: string }

export function validateWriterConstraintValues(input: {
  maxSentenceWords?: unknown
  maxParagraphSentences?: unknown
  maxParagraphWords?: unknown
  forbidBodyQuestions?: unknown
  forbidBodyExclamations?: unknown
  openingSummaryEnabled?: unknown
  openingSummaryBulletCount?: unknown
  openingSummaryMaxWordsPerBullet?: unknown
  researchPosture?: unknown
  articleMinWords?: unknown
  articleMaxWords?: unknown
}): ValidateResult {
  const band = (
    raw: unknown,
    label: string,
    bounds: { min: number; max: number },
  ): { ok: true; value: number } | { ok: false; error: string } => {
    // `Number.isInteger` rather than `Number.isFinite`: 12.5 words per sentence is not a limit
    // anyone can count against, and JSON will happily carry it. A string is refused outright rather
    // than coerced — `Number('')` is 0 and `Number(' 8 ')` is 8, so coercion here would silently
    // accept two shapes the card never sends.
    if (typeof raw !== 'number' || !Number.isInteger(raw)) {
      return { ok: false, error: `${label} must be a whole number` }
    }
    if (raw < bounds.min || raw > bounds.max) {
      return { ok: false, error: `${label} must be between ${bounds.min} and ${bounds.max}` }
    }
    return { ok: true, value: raw }
  }

  const words = band(input.maxSentenceWords, 'maxSentenceWords', PLAUSIBLE_SENTENCE_WORDS)
  if (!words.ok) return words
  const sentences = band(
    input.maxParagraphSentences,
    'maxParagraphSentences',
    PLAUSIBLE_PARAGRAPH_SENTENCES,
  )
  if (!sentences.ok) return sentences
  const paragraphWords = band(input.maxParagraphWords, 'maxParagraphWords', PLAUSIBLE_PARAGRAPH_WORDS)
  if (!paragraphWords.ok) return paragraphWords
  const openingSummaryWords = band(
    input.openingSummaryMaxWordsPerBullet,
    'openingSummaryMaxWordsPerBullet',
    PLAUSIBLE_OPENING_SUMMARY_WORDS,
  )
  if (!openingSummaryWords.ok) return openingSummaryWords

  if (typeof input.forbidBodyQuestions !== 'boolean') {
    return { ok: false, error: 'forbidBodyQuestions must be true or false' }
  }
  if (typeof input.forbidBodyExclamations !== 'boolean') {
    return { ok: false, error: 'forbidBodyExclamations must be true or false' }
  }
  if (typeof input.openingSummaryEnabled !== 'boolean') {
    return { ok: false, error: 'openingSummaryEnabled must be true or false' }
  }
  if (typeof input.openingSummaryBulletCount !== 'number' || !Number.isInteger(input.openingSummaryBulletCount)) {
    return { ok: false, error: 'openingSummaryBulletCount must be a whole number' }
  }
  if (input.openingSummaryEnabled && input.openingSummaryBulletCount !== 3) {
    return { ok: false, error: 'openingSummaryBulletCount must be exactly 3 when openingSummaryEnabled' }
  }
  if (input.researchPosture !== 'evergreen' && input.researchPosture !== 'current_news') {
    return { ok: false, error: 'researchPosture must be evergreen or current_news' }
  }

  // The article band (§15 U9). BOTH bounds are optional and default to null — a card the operator
  // did not fill in confirms no band, which is a real answer meaning "this publication states no
  // length". Rejected rather than clamped, on the same reasoning as every band above: storing a
  // number nobody chose, under a heading that will shortly claim this publication asked for it, is
  // the defect confirmation exists to remove.
  const optionalBand = (
    raw: unknown,
    label: string,
  ): { ok: true; value: number | null } | { ok: false; error: string } => {
    if (raw === undefined || raw === null) return { ok: true, value: null }
    const checked = band(raw, label, PLAUSIBLE_ARTICLE_WORDS)
    return checked.ok ? { ok: true, value: checked.value } : checked
  }
  const articleMin = optionalBand(input.articleMinWords, 'articleMinWords')
  if (!articleMin.ok) return articleMin
  const articleMax = optionalBand(input.articleMaxWords, 'articleMaxWords')
  if (!articleMax.ok) return articleMax
  // A floor above the cap is a band no article can satisfy: every piece violates, forever, and the
  // operator clears each one by hand. The database refuses it too — this is the message that says
  // WHY, rather than a 23514 surfacing as a 500.
  if (articleMin.value !== null && articleMax.value !== null && articleMin.value > articleMax.value) {
    return { ok: false, error: 'articleMinWords must not exceed articleMaxWords' }
  }

  return {
    ok: true,
    values: {
      maxSentenceWords: words.value,
      maxParagraphSentences: sentences.value,
      maxParagraphWords: paragraphWords.value,
      forbidBodyQuestions: input.forbidBodyQuestions,
      forbidBodyExclamations: input.forbidBodyExclamations,
      openingSummaryEnabled: input.openingSummaryEnabled,
      openingSummaryBulletCount: input.openingSummaryBulletCount,
      openingSummaryMaxWordsPerBullet: openingSummaryWords.value,
      researchPosture: input.researchPosture,
      articleMinWords: articleMin.value,
      articleMaxWords: articleMax.value,
    },
  }
}

/**
 * Verify the lens is a MASTER lens belonging to THIS workspace before touching it.
 *
 * `lensId` comes off the URL and a staff session is is_staff-WIDE, so it proves the caller may act
 * on the workspace, not that the lens has anything to do with it. The sibling promotion route
 * shipped without this check and had to have it added in U9a.
 */
async function assertLensBelongsToWorkspace(
  client: SupabaseClient,
  lensId: string,
  workspaceId: string,
): Promise<boolean> {
  const { data, error } = await client
    .from('lenses')
    .select('id, client_workspace_id, lens_type')
    .eq('id', lensId)
    .is('archived_at', null)
    .maybeSingle()

  if (error) throw new Error(`lens lookup failed for ${lensId}: ${error.message}`)
  const lens = data as { client_workspace_id?: string | null; lens_type?: string | null } | null
  return Boolean(lens && lens.client_workspace_id === workspaceId && lens.lens_type === 'master')
}

/**
 * Record the four confirmed values against ONE master version.
 *
 * The returned record is parsed from the row the database now holds, not from the values that were
 * sent: asserting against the derivation that produced a value proves the two are linked, never that
 * either is right.
 */
export async function recordConfirmedConstraints(
  client: SupabaseClient,
  params: {
    workspaceId: string
    lensId: string
    versionId: string
    values: WriterConstraintValues
    confirmedByUserId: string
    confirmedByName: string | null
    /**
     * Target article length, when the operator edited it in the same card.
     *
     * `undefined` leaves the stored value alone (the common case: someone confirmed the four voice
     * rules and did not touch length). `null` clears it back to "no stated length". A number sets it.
     *
     * It rides in the SAME update as the confirmation so one card save is one write — a second
     * statement could half-apply — but it is NOT part of {@link buildConfirmationPatch}, and that
     * separation is deliberate. A confirmation is a person vouching for the four voice rules that
     * rewrite prose. Length is seeded from the client's own samples and merely shapes a prompt; it
     * carries no attribution columns and must never make an unconfirmed lens read as confirmed.
     */
    targetArticleWords?: number | null
  },
): Promise<RecordConfirmedConstraintsResult> {
  if (!(await assertLensBelongsToWorkspace(client, params.lensId, params.workspaceId))) {
    return { status: 'lens_workspace_mismatch' }
  }

  const { data, error } = await client
    .from('lens_versions')
    .update({
      ...buildConfirmationPatch(params.values, {
        confirmedByUserId: params.confirmedByUserId,
        confirmedByName: params.confirmedByName,
      }),
      ...(params.targetArticleWords === undefined
        ? {}
        : { writer_target_article_words: params.targetArticleWords }),
    })
    .eq('id', params.versionId)
    // Scoped to the verified lens AND to master, so a version id from another lens cannot be
    // confirmed by naming this workspace's lens in the URL. This is the re-pin KTD3 leaves
    // standing as the only control on the service-role path.
    .eq('lens_id', params.lensId)
    .eq('lens_type', 'master')
    .select(WRITER_CONSTRAINT_SELECT)
    .maybeSingle()

  if (error) {
    throw new Error(
      `writer-constraints write failed for version ${params.versionId}: ${error.message}`,
    )
  }
  if (!data) return { status: 'not_found' }

  const parsed = readConfirmationFromRow(data as unknown as Record<string, unknown>)
  if (!parsed || parsed.confirmationCoverage !== 'complete') {
    // The row came back from the write we just issued, so this is unreachable through any sanctioned
    // path — and if it ever fires, reporting success would tell the operator a confirmation exists
    // that the read half cannot see. Loud beats plausible.
    throw new Error(
      `writer-constraints write for version ${params.versionId} returned a row the reader does not ` +
        `recognise as confirmed — the write and read halves have diverged`,
    )
  }
  return { status: 'ok', constraints: parsed }
}

/**
 * The confirmation on ONE version, or the fact that there is none — or that we could not find out.
 *
 * Pinned to `versionId` (KTD5). There is deliberately no "most recent confirmation on this lens"
 * variant: that question answers about a DIFFERENT version's prose, and answering it here is how a
 * value confirmed against v2 would end up presented as covering v3.
 *
 * Never throws — the onboarding page must not lose its whole screen because this read failed — but
 * it does not silently answer `unconfirmed` either. That collapse is the failure recorded in
 * `docs/solutions/conventions/a-never-throwing-catch-turns-a-fail-loud-guard-back-into-a-silent-failure.md`.
 */
export async function loadConfirmedConstraints(
  client: SupabaseClient,
  versionId: string,
): Promise<LoadConfirmedConstraintsResult> {
  let data: unknown
  try {
    const res = await client
      .from('lens_versions')
      .select(WRITER_CONSTRAINT_SELECT)
      .eq('id', versionId)
      .maybeSingle()
    if (res.error) return { status: 'read_failed', error: res.error.message, targetArticleWords: null }
    data = res.data
  } catch (err) {
    return { status: 'read_failed', error: (err as Error).message, targetArticleWords: null }
  }

  // A missing ROW is not a failed read: the caller asked about a version id, and "no such version"
  // is an answer. It is also not a confirmation, which is all the caller needs from it.
  if (!data) return { status: 'unconfirmed', targetArticleWords: null }

  // Read BEFORE the confirmation decode, and re-band-checked by the same reader the pipeline uses.
  // The select already fetched the column (`WRITER_CONSTRAINT_COLUMNS` names it); until now the
  // decode simply dropped it, which is why the card had nothing to show.
  const targetArticleWords = readTargetArticleWords(data as Record<string, unknown>)

  try {
    const parsed = readConfirmationFromRow(data as Record<string, unknown>)
    return parsed
      ? { status: 'confirmed', constraints: parsed, targetArticleWords }
      : { status: 'unconfirmed', targetArticleWords }
  } catch (err) {
    console.error('[writer-constraints] confirmation row could not be decoded', {
      versionId,
      error: (err as Error).message,
    })
    return { status: 'read_failed', error: (err as Error).message, targetArticleWords: null }
  }
}

/**
 * Resolve what a consumer should USE, from a `lens_versions` row already in hand.
 *
 * This is the resolver KTD4 names, and it takes a ROW rather than an id on purpose: the pipeline has
 * already loaded the version it is generating from, so resolving from that row costs no query and —
 * more importantly — makes KTD5 structural. There is no id to key wrongly, because the row IS the
 * version.
 *
 * ─── Why a row missing the columns THROWS rather than falling back ───
 *
 * If a `select()` were narrowed and stopped naming these columns, the keys would simply be absent
 * and every client on earth would quietly resolve to house defaults — a confirmed publication's
 * limits silently replaced by ours, with nothing in the output saying so. That is precisely the
 * "gate cleared by evidence about a different thing" shape this repo keeps rediscovering. The state
 * is unreachable in correct code (the selects are literals, and a structural test pins them), so a
 * throw here costs nothing and is the difference between a red test and a silent loss.
 *
 * A NULL row is different and legitimate: a run with no lens at all resolves to house defaults, the
 * same answer `assembleLensText` gives that case.
 */
/**
 * The stored target length, or null for every shape that is not a usable number.
 *
 * Re-checks the plausibility band on READ, not only on write. The column carries a CHECK constraint
 * and the API route bounds its input, but this value reaches a prompt, and a band enforced in two
 * places that both run is cheaper than discovering a hand-run `UPDATE` put 40,000 in front of a
 * writer. Out of band degrades to "no stated length", which is a state every reader already handles.
 */
function readTargetArticleWords(record: Record<string, unknown>): number | null {
  const raw = record.writer_target_article_words
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const rounded = Math.round(raw)
  if (rounded < PLAUSIBLE_ARTICLE_WORDS.min || rounded > PLAUSIBLE_ARTICLE_WORDS.max) return null
  return rounded
}

/**
 * ENG-513 — the research posture the writer runs with for a workspace, read ONCE for both callers.
 *
 * Master lens → its approved version → `resolveWriterConstraints(...).researchPosture`; `current_news`
 * when the workspace has no master lens, no approved version, or a version that names none. A read
 * that fails is returned as `ok: false` and named by step, because the two callers disagree on what
 * to do with it: the research handler (`resolveResearchPosture`) turns it into a retryable 503 —
 * a wrong posture there changes what ships — while the onboarding topic picker checks as news,
 * because nothing ships from that screen. The rule itself must not be spelled twice; the last time
 * it was (`first-topics.ts`, round 1 of #991) it was already one step behind.
 */
export type WorkspaceResearchPostureRead =
  | { ok: true; posture: ResearchPosture }
  | { ok: false; step: 'master_lens' | 'approved_version' }

export async function readWorkspaceResearchPosture(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceResearchPostureRead> {
  const masterLens = await findWorkspaceMasterLensId(client, workspaceId)
  if (!masterLens.ok) return { ok: false, step: 'master_lens' }
  if (!masterLens.lensId) return { ok: true, posture: 'current_news' }
  const approved = await resolveApprovedLensVersion(client, masterLens.lensId)
  if (approved.outcome === 'error') return { ok: false, step: 'approved_version' }
  if (!approved.version) return { ok: true, posture: 'current_news' }
  return { ok: true, posture: resolveWriterConstraints(approved.version).researchPosture ?? 'current_news' }
}

export function resolveWriterConstraints(row: unknown): ResolvedWriterConstraints {
  if (row === null || row === undefined) return HOUSE_RESOLVED_CONSTRAINTS

  const record = row as Record<string, unknown>
  // `id` and `version_number` are checked alongside the shared column list because
  // `readConfirmationFromRow` reads them too. They are not IN `WRITER_CONSTRAINT_COLUMNS` — they
  // ride along in each select string — so without naming them here a select that dropped one would
  // fall through to the reader's type check and resolve to house defaults SILENTLY.
  for (const column of ['id', 'version_number', ...WRITER_CONSTRAINT_COLUMNS]) {
    if (!Object.prototype.hasOwnProperty.call(record, column)) {
      throw new Error(
        `resolveWriterConstraints received a lens_versions row without '${column}'. The select that ` +
          `loaded it must name 'id', 'version_number' and every column in ` +
          `WRITER_CONSTRAINT_COLUMNS, or every client silently resolves to house defaults.`,
      )
    }
  }

  const parsed = readConfirmationFromRow(record)
  // An UNCONFIRMED lens still carries its measured length. Returning the bare house constant here
  // would discard a value that has nothing to do with confirmation — length is seeded from the
  // client's own samples, so it is known long before anyone confirms the four voice rules.
  if (!parsed) {
    const targetArticleWords = readTargetArticleWords(record)
    return targetArticleWords === null
      ? HOUSE_RESOLVED_CONSTRAINTS
      : { ...HOUSE_RESOLVED_CONSTRAINTS, targetArticleWords }
  }

  const resolved: ResolvedWriterConstraints = {
    constraints: toDerivedConstraints(parsed),
    provenance: 'confirmed',
    confirmationCoverage: parsed.confirmationCoverage,
    confirmedForVersionId: parsed.versionId,
    targetArticleWords: readTargetArticleWords(record),
  }
  // §15 U9 — the band rides on ANY confirmation coverage, legacy included, because it is read as
  // its own group. A client who confirmed the four voice rules in June and a word band today has
  // both in force; making the band wait for a `complete` confirmation would silently check nothing.
  if (parsed.articleMinWords !== null || parsed.articleMaxWords !== null) {
    resolved.articleLength = { min: parsed.articleMinWords, max: parsed.articleMaxWords }
  }
  if (parsed.confirmationCoverage === 'complete') {
    resolved.articleRequirements = toArticleRequirements(parsed)
    resolved.researchPosture = parsed.researchPosture
  }
  return resolved
}

/**
 * The confirmed four, in the shape both consumers already speak.
 *
 * The exemptions are `null` and that is not a shortfall to be fixed later. The confirmed constraint
 * is about BODY text — `rhetorical_questions_in_body` — so "forbidden in body" is the whole of what
 * an operator confirmed. Extraction's carve-outs ("only in the closing engagement prompt") are a
 * guess at where the device IS allowed, which is a different question and one nobody confirmed.
 *
 * `derivedFields` is empty for the same reason: these values did not come from a regex, and putting
 * the field names in there would invite a reader to conclude they did.
 */
function toDerivedConstraints(confirmed: WriterConstraintsConfirmation): DerivedConstraints {
  return {
    maxSentenceWords: confirmed.maxSentenceWords,
    maxParagraphSentences: confirmed.maxParagraphSentences,
    forbidBodyQuestions: confirmed.forbidBodyQuestions,
    forbidBodyExclamations: confirmed.forbidBodyExclamations,
    questionExemption: null,
    exclamationExemption: null,
    derivedFields: [],
  }
}

function toArticleRequirements(confirmed: ConfirmedWriterConstraints): ArticleRequirements {
  return {
    maxParagraphWords: confirmed.maxParagraphWords,
    openingSummary: {
      enabled: confirmed.openingSummaryEnabled,
      bulletCount: confirmed.openingSummaryBulletCount,
      maxWordsPerBullet: confirmed.openingSummaryMaxWordsPerBullet,
    },
  }
}

/**
 * ONE definition of "this row carries a confirmation", used by the read, the write's read-back, and
 * the resolver.
 *
 * A timestamp plus the original four fields is a safe legacy confirmation. The five migrated fields
 * must be either all NULL (legacy coverage) or all present and well-typed (complete coverage). A
 * mixed row throws rather than guessing that the newer values were approved or silently replacing
 * an older confirmation with house defaults.
 */
function readConfirmationFromRow(row: Record<string, unknown>): WriterConstraintsConfirmation | null {
  const confirmedAt = row.writer_constraints_confirmed_at

  // NULL is the ordinary, silent answer: this version was never confirmed. Everything else is an
  // anomaly and gets logged, including a NON-STRING timestamp — a `Date` here means the row came
  // from a raw driver rather than through PostgREST, and the early return that used to swallow it
  // would have turned "the caller loaded this row the wrong way" into "this client is unconfirmed",
  // which reads as normal and downgrades a real confirmation in silence.
  if (confirmedAt === null || confirmedAt === undefined) return null

  const words = row.writer_max_sentence_words
  const sentences = row.writer_max_paragraph_sentences
  const paragraphWords = row.writer_max_paragraph_words
  const questions = row.writer_forbid_body_questions
  const exclamations = row.writer_forbid_body_exclamations
  const openingSummaryEnabled = row.writer_opening_summary_enabled
  const openingSummaryBulletCount = row.writer_opening_summary_bullet_count
  const openingSummaryMaxWordsPerBullet = row.writer_opening_summary_max_words_per_bullet
  const researchPosture = row.writer_research_posture
  // The version's own identity is checked with the rest, not asserted. `id` and `version_number`
  // are not in `WRITER_CONSTRAINT_COLUMNS` — they ride along in the select strings — so the
  // resolver's presence loop cannot cover them, and a select that named the shared constraint
  // columns while omitting `version_number` produced a `ConfirmedWriterConstraints` whose
  // `versionNumber` was `undefined` behind a `number`. That is a type lie regardless of whether
  // today's readers happen to use the field.
  const versionId = row.id
  const versionNumber = row.version_number

  if (
    typeof confirmedAt !== 'string' ||
    confirmedAt.length === 0 ||
    typeof words !== 'number' ||
    typeof sentences !== 'number' ||
    typeof questions !== 'boolean' ||
    typeof exclamations !== 'boolean' ||
    typeof versionId !== 'string' ||
    versionId.length === 0 ||
    typeof versionNumber !== 'number'
  ) {
    console.error(
      '[writer-constraints] confirmation row is partial or wrongly typed — treating as unconfirmed',
      {
        versionId,
        versionNumber,
        confirmedAt,
        words,
        sentences,
        questions,
        exclamations,
      },
    )
    return null
  }

  const attribution: WriterConstraintConfirmationAttribution = {
    versionId,
    versionNumber,
    confirmedAt,
    confirmedByName: (row.writer_constraints_confirmed_by_name as string | null) ?? null,
  }
  const legacyValues: LegacyWriterConstraintValues = {
    maxSentenceWords: words,
    maxParagraphSentences: sentences,
    forbidBodyQuestions: questions,
    forbidBodyExclamations: exclamations,
  }

  // ─── The ARTICLE BAND: its own all-or-nothing group (§15 U9) ───
  //
  // Read BEFORE the five-field group and independently of it, so a row confirmed months ago (five
  // present, band NULL) stays a valid `complete` confirmation. Both null → no band confirmed. A
  // mixed or wrongly-typed pair is treated as NO BAND rather than thrown: a band's only power is
  // to refuse an article at publish, and refusing every article of a client whose row is half
  // written is a worse answer than checking nothing. That asymmetry with the five is deliberate —
  // the five are attestations the writer acts on, this is a check the gate acts on.
  const rawMin = row.writer_article_min_words
  const rawMax = row.writer_article_max_words
  const articleBand: ConfirmedArticleWordBand = {
    articleMinWords: typeof rawMin === 'number' && Number.isFinite(rawMin) ? Math.round(rawMin) : null,
    articleMaxWords: typeof rawMax === 'number' && Number.isFinite(rawMax) ? Math.round(rawMax) : null,
  }
  if (
    articleBand.articleMinWords !== null
    && articleBand.articleMaxWords !== null
    && articleBand.articleMinWords > articleBand.articleMaxWords
  ) {
    // Unsatisfiable by construction. The database refuses it, so reaching here means the row
    // predates the CHECK — drop the band rather than block every article this client ever writes.
    console.error('[writer-constraints] article word band has a floor above its cap; ignoring it', {
      versionId,
      min: articleBand.articleMinWords,
      max: articleBand.articleMaxWords,
    })
    articleBand.articleMinWords = null
    articleBand.articleMaxWords = null
  }

  const migratedValues = [
    paragraphWords,
    openingSummaryEnabled,
    openingSummaryBulletCount,
    openingSummaryMaxWordsPerBullet,
    researchPosture,
  ]
  if (migratedValues.every((value) => value === null)) {
    return {
      ...legacyValues,
      ...attribution,
      ...articleBand,
      confirmationCoverage: 'legacy',
    }
  }

  if (
    typeof paragraphWords !== 'number' ||
    typeof openingSummaryEnabled !== 'boolean' ||
    typeof openingSummaryBulletCount !== 'number' ||
    typeof openingSummaryMaxWordsPerBullet !== 'number' ||
    (researchPosture !== 'evergreen' && researchPosture !== 'current_news')
  ) {
    throw new Error(
      `lens version ${versionId} has a mixed or wrongly typed set of migrated writer-constraint fields`,
    )
  }

  return {
    ...legacyValues,
    ...attribution,
    ...articleBand,
    confirmationCoverage: 'complete',
    maxParagraphWords: paragraphWords,
    openingSummaryEnabled,
    openingSummaryBulletCount,
    openingSummaryMaxWordsPerBullet,
    researchPosture,
  }
}

/**
 * What the card should show in its inputs before anything is confirmed.
 *
 * Extraction where it matched, house defaults where it did not — and `derivedFields` says which is
 * which, so the card can mark the values worth checking hardest. This is the ONLY place extraction's
 * output is allowed to travel to; the dotted edge in the plan's design diagram is this function
 * having no counterpart on the consumer side.
 */
export function prefillFromExtraction(
  extracted: DerivedConstraints | null,
  /**
   * The countable limits stated in the client's own §15 (R4, F3).
   *
   * OUTRANKS the lens extraction wherever it states a value, and the precedence is the point: the
   * lens extraction is a regex over synthesised prose that is wrong on 24 of 45 realistic lines,
   * while this is the client writing their own rule in their own document. Where §15 states
   * nothing, the extraction (then the house default) fills in exactly as before.
   *
   * It still only PRE-FILLS. Nothing here is in force until a person confirms it.
   */
  stated?: GuidelineCountableLimits | null,
  /**
   * The measured average length of the client's OWN samples, from `seedTargetFromSampleAverage`.
   *
   * ENG-477. Andre, sixth run-through: *"For the writing constraints part, it should have
   * placeholders already in the box, as guided by the sample articles themselves, so that the user
   * doesn't have to type in the wording on their own."* The shortest/longest boxes were the two
   * that came up blank, because the band had no source but §15.
   *
   * Passing it seeds the band through {@link suggestedArticleWordBand} — a helper written for
   * exactly this job in ENG-317 and never wired to anything until now.
   *
   * ⚠ This does NOT contradict the "no house default for the band" rule below it. That rule exists
   * because a band the client never agreed to would hold them to a word cap on a gate that refuses
   * publishing. A number derived from three pieces of their own writing is not a house default —
   * it is evidence about this client, of exactly the kind the target is already seeded from. And it
   * still only PRE-FILLS: the band reaches nothing until a person clicks confirm, which is once
   * again an explicit act.
   *
   * Omit it and the band stays null, which is what every caller did before this existed.
   */
  sampleAverageWords?: number | null,
): WriterConstraintValues {
  const source = extracted ?? HOUSE_DEFAULT_CONSTRAINTS
  const from = (limit: GuidelineLimit | null | undefined, fallback: number): number =>
    limit ? limit.value : fallback
  // Their own §15 outranks it, for the reason `stated` documents: that is the client writing their
  // own rule, and this is arithmetic over three samples.
  const seeded = suggestedArticleWordBand(sampleAverageWords)
  return {
    maxSentenceWords: from(stated?.maxSentenceWords, source.maxSentenceWords),
    maxParagraphSentences: from(stated?.maxParagraphSentences, source.maxParagraphSentences),
    maxParagraphWords: from(stated?.maxParagraphWords, 100),
    forbidBodyQuestions: source.forbidBodyQuestions,
    forbidBodyExclamations: source.forbidBodyExclamations,
    openingSummaryEnabled: false,
    openingSummaryBulletCount: 3,
    openingSummaryMaxWordsPerBullet: from(stated?.openingSummaryMaxWordsPerBullet, 35),
    researchPosture: 'evergreen',
    // NO house default for the band: an unstated band with no samples behind it is `null`, which
    // checks nothing. Filling one in from a house number would hold a client to a word cap they
    // never agreed to, on a gate that refuses publishing — the `HOUSE_DEFAULT_CONSTRAINTS` mistake
    // in the one place it would actually cost a client.
    //
    // Their §15 first, then a band measured off their own samples, then nothing. See
    // `sampleAverageWords` for why the middle step is evidence rather than a default.
    articleMinWords: stated?.articleMinWords?.value ?? seeded?.min ?? null,
    articleMaxWords: stated?.articleMaxWords?.value ?? seeded?.max ?? null,
  }
}

/**
 * ENG-404 — the writer constraints a REGENERATED master version inherits.
 *
 * Sibling of `targetToCarryForward`, and deliberately the same shape: prefer the row being
 * superseded, fall back to the version currently in force, answer "nothing" rather than raise.
 *
 * ─── Why a regenerate carries these at all ───
 *
 * It did not, by an explicit decision recorded in `master-lens-generator.ts`: the band and the
 * attestation were "attestations about prose this row does not contain". That reads as the cautious
 * choice and is the opposite of one. `HOUSE_DEFAULT_CONSTRAINTS` sets `forbidBodyQuestions` and
 * `forbidBodyExclamations` to FALSE and states no band, so dropping the attestation does not
 * withhold a rule — it DISARMS one, silently, for a client who had agreed to it.
 *
 * The distinction: these attestations are about the client's CONTENT, not about the lens document.
 * "Articles run 500-700 words" does not stop being the agreement because the voice guide was
 * re-synthesised.
 *
 * ─── All fourteen move together ───
 *
 * `resolveWriterConstraints` keys on `writer_constraints_confirmed_at`. Carrying a band without its
 * attestation yields a band nothing enforces; carrying an attestation without its band claims
 * somebody agreed to nothing. `writer_target_article_words` is NOT in here — it has its own
 * resolver (`targetToCarryForward`) with its own fallback, and the caller merges the two.
 */
export async function constraintsToCarryForward(
  client: SupabaseClient,
  params: {
    lensId: string
    /** The row being superseded, as already read by the producer — no extra query in the common case. */
    replacedVersion: Record<string, unknown> | null | undefined
  },
): Promise<Record<string, unknown>> {
  const fromReplaced = pickConstraintColumns(params.replacedVersion)
  if (fromReplaced) return fromReplaced

  // Never throws: a failed read here must not take down a lens generation. The resolver's own
  // contract is to answer `error` rather than raise, and no constraints is the honest answer —
  // the alternative is inventing an attestation, which is the thing this must never do.
  try {
    const approved = await resolveApprovedLensVersion(client, params.lensId)
    if (approved.outcome === 'definitive' || approved.outcome === 'newest_current') {
      return pickConstraintColumns(approved.version as unknown as Record<string, unknown>) ?? {}
    }
  } catch (err) {
    console.error('[lens-writer-constraints] carry-forward fallback failed', {
      lensId: params.lensId,
      error: err instanceof Error ? err.message : String(err),
    })
  }
  return {}
}

/**
 * The carried columns from one row, or null when that row carries no confirmation.
 *
 * Gated on the attestation rather than on any single value being present: a row with a stray band
 * and no `confirmed_at` was never agreed to by anyone, and copying it forward would manufacture an
 * agreement out of a leftover.
 */
function pickConstraintColumns(
  row: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!row) return null
  if (row.writer_constraints_confirmed_at == null) return null

  const out: Record<string, unknown> = {}
  for (const col of WRITER_CONSTRAINT_COLUMNS) {
    if (COLUMNS_NOT_WRITTEN_BY_CONFIRMATION.includes(col as never)) continue
    out[col] = row[col] ?? null
  }
  return out
}

/**
 * Has a person confirmed this client's writing limits? (ENG-477)
 *
 * ─── Why this is a named function and not an expression at the call site ───
 *
 * Because the obvious expression is wrong, and it was wrong in production. The onboarding page
 * gated on `Boolean(applied)`, reading {@link AppliedWriterConstraints} as "the limits are
 * confirmed". It is not: `applied` is non-null whenever the approved-version READ SUCCEEDED,
 * including for a workspace with no promoted version and no confirmation anywhere. So the gate was
 * open from the moment the page could resolve a lens.
 *
 * Andre found it from the far side: *"the editorial rule has not been written, and the writing
 * limits have not even been confirmed yet. But yet I could still go over to the next article."*
 *
 * The attestation is the only thing that answers this. `loadConfirmedConstraints` returns it under
 * `status: 'confirmed'`, and {@link WriterConstraintsState} carries it as `confirmed` — non-null
 * exactly when a person clicked. Anything else is a different question wearing this one's clothes.
 *
 * ─── A failed read answers FALSE ───
 *
 * `ok: false` means we could not find out. That resolves to "not confirmed", because the gate on
 * the other side of this answer takes a client live, and "we could not find out" must never open
 * it. Same fail-toward-safety discipline as {@link confirmingWouldArmRequirements}, in the opposite
 * direction — that one asks for consent when unsure, this one withholds a release when unsure.
 *
 * Structurally typed so the page can call it without value-importing the card component.
 */
export function constraintsAreConfirmed(
  state: { ok: false } | { ok: true; confirmed: unknown } | null | undefined,
): boolean {
  if (!state || !state.ok) return false
  return state.confirmed != null
}
