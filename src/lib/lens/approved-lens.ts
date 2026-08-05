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
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { assembleLensText } from '@/lib/lens/lens-assembly'

/** A `lens_versions` row, in the shape every approved-lens reader needs. */
export interface ApprovedLensVersion {
  id: string
  version_number: number
  is_definitive: boolean | null
  lens_type: string | null
  json_payload: Record<string, unknown> | null
}

export type ApprovedLensResolution =
  /** A promoted version — the approved lens, whether or not it is also the current draft. */
  | { outcome: 'definitive'; version: ApprovedLensVersion }
  /** No promoted version is possible for this lens, so the newest current draft IS its voice. */
  | { outcome: 'newest_current'; version: ApprovedLensVersion }
  /** A master lens with no promoted version yet. Named, not silently served as approved. */
  | { outcome: 'awaiting_promotion'; version: null }
  /** The lens has no versions at all, or the read failed. */
  | { outcome: 'none'; version: null }

const VERSION_COLUMNS = 'id, version_number, is_definitive, lens_type, json_payload'

/**
 * Resolve the approved version of `lensId`.
 *
 * Never throws — a read error resolves to `none`, matching the never-throwing contract of the
 * agent's brand-identity loader, which is one of the two callers.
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

  if (definitive.error) return { outcome: 'none', version: null }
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

  if (current.error) return { outcome: 'none', version: null }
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
    console.error('[approved-lens] loadRunLensText failed; angle selection runs unbranded', {
      runId,
      err,
    })
    return ''
  }
}
