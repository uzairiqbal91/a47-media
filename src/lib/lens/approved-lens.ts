/**
 * ONE definition of "the approved lens" (U3 · R25, R26, KTD9).
 *
 * ─── The window the two readers disagreed in ───
 *
 * `is_definitive` and `is_current` are independent columns. Promotion sets the flag on a version;
 * a later re-generate inserts a NEW current version and leaves the promoted one behind. So between
 * a re-generate and the next promotion, the approved version is not the current one — and the two
 * readers answered differently:
 *
 *   - `orchestrator.prepareRun` filtered `is_current = true AND is_definitive = true` through an
 *     inner join and `.single()`. Zero rows match in that window, so it threw "House Lens not found
 *     or archived" — a workspace with a perfectly good approved lens simply could not generate.
 *   - `brand-identity.loadCurrentLensVersion` filtered `is_current = true`, then preferred a
 *     definitive row among the results. The promoted row is not in that set, so it fell through to
 *     the newest current version and served the agent an UNAPPROVED DRAFT as the client's voice.
 *
 * One refuses, the other over-serves, on the same data, in the same window.
 *
 * The export routes have resolved this correctly all along — they filter on `is_definitive` and
 * document why the currency filter must be excluded ("The promoted row may NOT be the current draft
 * if a regenerate happened after promotion — we still serve the promoted one"). This module is that
 * rule, made shared and given the one arm the export routes do not need.
 *
 * ─── Why there is a fallback at all (KTD9) ───
 *
 * `promote_master_to_definitive` refuses any version whose `lens_type` is not `master`, so a lens
 * built from sample and Q&A versions can never hold a definitive one. Personal workspaces run on
 * exactly those. A definitive-only rule would therefore blank their brand voice entirely — which
 * is why the fallback is keyed on "this lens can never HAVE a definitive version", not on "this
 * lens does not have one right now". A master lens awaiting promotion is a distinct, named
 * outcome; it is not quietly served as though it were approved.
 *
 * ─── Why a read failure is its own outcome ───
 *
 * Same principle one step further. `none` (this lens has no versions) and `error` (we could not
 * find out) are different facts, and they were originally the same value. `prepareRun` rendered
 * the pair as "House Lens not found or archived", which sent an operator hunting for a deleted
 * lens that was sitting right there and hid the fact that retrying was the correct response to
 * one of the two. The resolver still never throws — both callers depend on that — but the caller
 * can now tell the difference, and the brand-document path raises an ops alert on `error` only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { assembleLensText } from '@/lib/lens/lens-assembly'
import { queryInChunks } from '@/lib/db/query-in-chunks'
import { reportBrandVoiceFailure } from '@/lib/ops/report-brand-voice-failure'

/**
 * A `lens_versions` row, in the shape every approved-lens reader needs.
 *
 * The `writer_*` columns ride along because the confirmed writing constraints live ON this row (U1,
 * KTD1) and every caller here is already loading it. Selecting them with the row rather than in a
 * second query is what makes `resolveWriterConstraints` a pure function of the version — and a
 * version-keyed read is KTD5 obtained structurally rather than by remembering to filter correctly.
 */
export interface ApprovedLensVersion {
  id: string
  version_number: number
  is_definitive: boolean | null
  lens_type: string | null
  json_payload: Record<string, unknown> | null
  /** Row creation time — the onboarding Definitive badge renders the promoted version's date. */
  created_at?: string | null
  writer_target_article_words?: number | null
  /** §15 U9 — the confirmed ARTICLE word band. Both nullable; both must be in every select. */
  writer_article_min_words?: number | null
  writer_article_max_words?: number | null
  writer_max_sentence_words?: number | null
  writer_max_paragraph_sentences?: number | null
  writer_max_paragraph_words?: number | null
  writer_forbid_body_questions?: boolean | null
  writer_forbid_body_exclamations?: boolean | null
  writer_opening_summary_enabled?: boolean | null
  writer_opening_summary_bullet_count?: number | null
  writer_opening_summary_max_words_per_bullet?: number | null
  writer_research_posture?: 'evergreen' | 'current_news' | null
  writer_constraints_confirmed_at?: string | null
  writer_constraints_confirmed_by?: string | null
  writer_constraints_confirmed_by_name?: string | null
}

export type ApprovedLensResolution =
  /** A promoted version — the approved lens, whether or not it is also the current draft. */
  | { outcome: 'definitive'; version: ApprovedLensVersion }
  /** No promoted version is possible for this lens, so the newest current draft IS its voice. */
  | { outcome: 'newest_current'; version: ApprovedLensVersion }
  /** A master lens with no promoted version yet. Named, not silently served as approved. */
  | { outcome: 'awaiting_promotion'; version: null }
  /** The lens genuinely has no versions at all. An ordinary state, not a failure. */
  | { outcome: 'none'; version: null }
  /**
   * The read itself failed. Distinct from `none` on purpose: a transient database error and a
   * lens that does not exist are different facts about the world, and collapsing them made
   * `prepareRun` tell the operator "House Lens not found or archived" — true of neither — while
   * leaving no trace that anything had failed.
   */
  | { outcome: 'error'; version: null }

/**
 * The shared column list, including the confirmed writer constraints.
 *
 * ─── Why these are spelled out rather than composed from `WRITER_CONSTRAINT_COLUMNS` ───
 *
 * `supabase-js` parses the select string AT THE TYPE LEVEL. Composing `WRITER_CONSTRAINT_COLUMNS`
 * in was the first attempt and `tsc` rejected it — every row in this module degraded to
 * `GenericStringError` and the casts below stopped meaning anything. That is the better outcome: a
 * type checker refusing beats a silently untyped read. (Even `'a, b' + 'c, d'` of two literals is
 * not parseable to it, which is why this is one unbroken string rather than a wrapped concatenation.)
 *
 * The copy is therefore deliberate, and it is BOUND — `writer-constraints.test.ts` asserts that
 * every name in `WRITER_CONSTRAINT_COLUMNS` appears in this literal and in each of pipeline.ts's
 * three selects. A column added to the constant without being added here fails the suite, which is
 * the property composition would have given for free.
 */
const VERSION_COLUMNS =
  'id, version_number, is_definitive, lens_type, json_payload, created_at, writer_target_article_words, writer_article_min_words, writer_article_max_words, writer_max_sentence_words, writer_max_paragraph_sentences, writer_max_paragraph_words, writer_forbid_body_questions, writer_forbid_body_exclamations, writer_opening_summary_enabled, writer_opening_summary_bullet_count, writer_opening_summary_max_words_per_bullet, writer_research_posture, writer_constraints_confirmed_at, writer_constraints_confirmed_by, writer_constraints_confirmed_by_name'

/**
 * Resolve the approved version of `lensId`.
 *
 * Never throws, matching the never-throwing contract of the agent's brand-identity loader, which is
 * one of the two callers. A read error resolves to `error` — NOT to `none`: those are different
 * facts, and collapsing them made `prepareRun` report a transient failure as "House Lens not found
 * or archived". Callers that render an outcome to a human must keep them apart.
 */
export async function resolveApprovedLensVersion(
  client: SupabaseClient,
  lensId: string,
): Promise<ApprovedLensResolution> {
  // 1. The promoted version. NO currency filter — that is the whole point (see module header).
  //    U1's partial unique index `lens_versions_one_definitive_per_lens` makes "at most one" a
  //    database fact rather than a convention, so `maybeSingle()` is safe rather than optimistic.
  const definitive = await client
    .from('lens_versions')
    .select(VERSION_COLUMNS)
    .eq('lens_id', lensId)
    .eq('is_definitive', true)
    .maybeSingle()

  if (definitive.error) {
    console.error('[approved-lens] definitive version read failed', {
      lensId,
      error: definitive.error.message,
    })
    return { outcome: 'error', version: null }
  }
  if (definitive.data) {
    return { outcome: 'definitive', version: definitive.data as ApprovedLensVersion }
  }

  // 2. No promoted version. Whether that is "not yet" or "never" is decided by the lens's TYPE.
  //    `is_current` is scoped per (lens_id, lens_type), so one lens can carry up to three current
  //    rows; a lens that has master versions always has a current one among them, which makes this
  //    single read enough to answer both questions.
  const current = await client
    .from('lens_versions')
    .select(VERSION_COLUMNS)
    .eq('lens_id', lensId)
    .eq('is_current', true)

  if (current.error) {
    console.error('[approved-lens] current version read failed', {
      lensId,
      error: current.error.message,
    })
    return { outcome: 'error', version: null }
  }
  const rows = (current.data ?? []) as ApprovedLensVersion[]
  if (rows.length === 0) return { outcome: 'none', version: null }

  if (rows.some((r) => r.lens_type === 'master')) {
    // A master lens can be promoted, so an unpromoted one is awaiting approval — not approved.
    // Serving its newest draft here is precisely what made the agent speak in an unapproved voice.
    return { outcome: 'awaiting_promotion', version: null }
  }

  // Sample/Q&A only: no promoted version is reachable, so the newest current draft IS the voice.
  // Max `version_number` and not "the first row" — the old `firstOrSelf` picked arbitrarily.
  const newest = rows.reduce(
    (best, r) => (r.version_number > best.version_number ? r : best),
    rows[0],
  )
  return { outcome: 'newest_current', version: newest }
}

/**
 * The BATCHED definitive arm of the rule above (U15 · ENG-251) — same rule, many lenses.
 *
 * This is `resolveApprovedLensVersion`'s step 1 and nothing else: the promoted version, filtered
 * on `is_definitive` with NO currency filter, at most one per lens by U1's partial unique index.
 * It exists because the Mission Control roster needs the answer for every live client at once and
 * a per-lens `resolveApprovedLensVersion` loop is an N+1 on the most-visited staff page. It is
 * DOCUMENTED as an arm, not a fork: if the definitive rule ever changes, it changes in both places
 * or the roster and the writer disagree about which version is approved — the exact divergence the
 * single resolver exists to prevent. The fallback arms (newest_current / awaiting_promotion) are
 * deliberately absent: the roster's consumers only ask about promoted versions.
 *
 * One unbroken literal, same reason as `VERSION_COLUMNS` above (supabase-js parses select strings
 * at the type level; composition degrades every row type). `lens_id` rides along to key rows back
 * to their lens; `json_payload` is deliberately ABSENT — this arm answers confirmation questions,
 * not prose questions, and hauling every client's full lens document into a roster render is the
 * cost that would make someone "optimize" this read into a wrong one later.
 */
export const DEFINITIVE_BATCH_COLUMNS =
  'lens_id, id, version_number, writer_target_article_words, writer_article_min_words, writer_article_max_words, writer_max_sentence_words, writer_max_paragraph_sentences, writer_max_paragraph_words, writer_forbid_body_questions, writer_forbid_body_exclamations, writer_opening_summary_enabled, writer_opening_summary_bullet_count, writer_opening_summary_max_words_per_bullet, writer_research_posture, writer_constraints_confirmed_at, writer_constraints_confirmed_by, writer_constraints_confirmed_by_name'

export interface DefinitiveVersionsByLens {
  /** The definitive `lens_versions` row per lens id, writer columns riding along. */
  byLensId: Map<string, Record<string, unknown>>
  /**
   * Lens ids whose chunk read FAILED. Failure is tracked per chunk membership, not globally: the
   * callback knows exactly which ids it was asking about, so a healthy chunk's answers stay
   * provable while only the failed chunk's lenses degrade. Callers must render these as
   * unknown, never as "no promoted version" — absence of an answer is not an answer of absence.
   */
  failedLensIds: Set<string>
}

/** Never throws; a failed chunk lands its ids in `failedLensIds` rather than poisoning the load. */
export async function loadDefinitiveVersionsForLenses(
  client: SupabaseClient,
  lensIds: string[],
): Promise<DefinitiveVersionsByLens> {
  const byLensId = new Map<string, Record<string, unknown>>()
  const failedLensIds = new Set<string>()
  if (lensIds.length === 0) return { byLensId, failedLensIds }

  await queryInChunks(lensIds, async (chunk) => {
    const { data, error } = await client
      .from('lens_versions')
      .select(DEFINITIVE_BATCH_COLUMNS)
      .in('lens_id', chunk)
      .eq('is_definitive', true)
    if (error) {
      console.error('[approved-lens] batched definitive read failed for a chunk', {
        chunkSize: chunk.length,
        error: error.message,
      })
      for (const id of chunk) failedLensIds.add(id)
      return []
    }
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const lensId = row.lens_id
      // First wins — "at most one" is a database fact (the partial unique index), so a second row
      // per lens is unreachable in correct data; tolerating it beats throwing over it.
      if (typeof lensId === 'string' && !byLensId.has(lensId)) byLensId.set(lensId, row)
    }
    return []
  })

  return { byLensId, failedLensIds }
}

/**
 * The workspace's master lens ID — the one lookup every workspace-scoped reader of the approved
 * MASTER lens starts from (U12 review · ENG-256).
 *
 * ─── Why the lens ROW, not `client_workspaces.lens_id` and not the current version ───
 *
 * Two wrong keys were in circulation:
 *
 *   1. `workspace.lens_id` is a denormalised pointer resolved separately from everything else —
 *      the onboarding page's writer-constraints card already refuses to trust it ("a pair that can
 *      disagree"), yet the guideline routes were resolving the voice through it.
 *   2. "The current master version's lens id" requires a CURRENT master row to exist. The
 *      master-lens saver documents its own stranding window (three PostgREST calls, no
 *      transaction: a process death after the `is_current` clear leaves a lens with a Definitive
 *      version and NO current row). In that window generation still serves the approved voice —
 *      but any reader keyed on the current row goes dark.
 *
 * The lens ROW — `lenses` by `(client_workspace_id, lens_type='master')`, non-archived — exists
 * independently of both, so this is the key all three workspace surfaces (guideline generate,
 * question generator, onboarding badge) now share.
 *
 * Three-way result, same discipline as everything else in this module: `lensId: null` means the
 * workspace genuinely has no master lens; `ok: false` means we could not find out — and callers
 * must keep those apart (a failed read rendered as "no lens" sends an operator hunting for a lens
 * that is sitting right there).
 */
export type WorkspaceMasterLensRef =
  | { ok: true; lensId: string | null; lensName?: string | null }
  | { ok: false }

/** ENG-2094: what a post run in a workspace with no House Lens is told. Retrying cannot fix it. */
export const NO_HOUSE_LENS_MESSAGE = 'This workspace has no House Lens yet. Finish Brand Setup first.'

/** ENG-2094: the read that failed, which a retry can fix. */
export const HOUSE_LENS_UNREADABLE_MESSAGE = 'House Lens could not be read just now. Try again in a moment.'

export async function findWorkspaceMasterLensId(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceMasterLensRef> {
  const { data, error } = await client
    .from('lenses')
    .select('id, name')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', 'master')
    .is('archived_at', null)
    .maybeSingle()

  if (error) {
    console.error('[approved-lens] workspace master lens lookup failed', {
      workspaceId,
      error: error.message,
    })
    return { ok: false }
  }
  const lens = data as { id?: string; name?: string | null } | null
  return {
    ok: true,
    lensId: lens?.id ?? null,
    lensName: lens?.name ?? null,
  }
}

/**
 * The assembled lens text for a run, resolved from the version the run is pinned to.
 *
 * A run's `lens_version_id` is fixed at `prepareRun` and IS the approved version as of that moment,
 * so this reads the run's own version rather than re-resolving from the lens — re-resolving could
 * hand a mid-run promotion a different voice than the one the angles were generated against.
 *
 * Returns `''` when the run, its version, or its payload is missing, because the one caller
 * (`selectAngle` on the chat path) previously passed a literal `''` and its downstream prompt
 * tolerates an empty brand block. This must not throw: an angle-selection step is a durable effect,
 * and failing it over a lens read would strand a paid run over branding.
 */
export async function loadRunLensText(client: SupabaseClient, runId: string): Promise<string> {
  try {
    const { data, error } = await client
      .from('runs')
      // `lens_type` is required by `assembleLens` — the full-document key is `<lens_type>_lens_md`,
      // and a row without the column throws rather than degrading to the reconstruction unnoticed.
      .select('lens_versions!runs_lens_version_id_fkey (id, lens_type, json_payload)')
      .eq('id', runId)
      .maybeSingle()

    if (error || !data) return ''
    const raw = (data as { lens_versions?: unknown }).lens_versions
    const version = (Array.isArray(raw) ? raw[0] : raw) as
      | { lens_type?: string | null; json_payload?: Record<string, unknown> | null }
      | null
      | undefined
    if (!version) return ''
    return assembleLensText(version, '')
  } catch (err) {
    // ERROR PATH ONLY. The `!data` / `!version` branches above are legitimate absence — a run with
    // no lens is an ordinary state and must not raise an alert. This branch is different: the read
    // or the assembly actually failed, which since U2 includes the deliberately loud
    // `LensBudgetExceededError` and the missing-`lens_type` programming error. Returning '' here is
    // still right (an angle-selection step is a durable effect; failing it over branding would
    // strand a paid run) — but returning it SILENTLY would turn the loud check back into a quiet
    // one, one layer up, which is the failure this whole plan exists to close.
    console.error('[approved-lens] loadRunLensText failed; angle selection runs unbranded', {
      runId,
      err,
    })
    await reportBrandVoiceFailure(client, {
      dedupeKey: runId,
      message: 'Lens read/assembly failed; angle selection ran with no brand voice',
      context: { runId, surface: 'loadRunLensText', error: err instanceof Error ? err.message : String(err) },
    }).catch(() => {})
    return ''
  }
}
