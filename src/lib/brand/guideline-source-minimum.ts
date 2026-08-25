/**
 * ENG-371 U2 — the §9 minimum-independent-sources number, read from the approved guideline.
 *
 * ─── WHY THIS READER EXISTS AT ALL ───
 *
 * `editorial_guideline_versions.json_payload` has carried a per-client "minimum independent sources
 * per story" since the guideline schema shipped, and NO enforcement code has ever read it. The
 * pipeline loads only the RENDERED markdown (`readApprovedEditorialGuideline`), which puts the
 * number in front of the writer as prose and in front of nothing that counts.
 *
 * ─── WHY THE MARKER GATE IS THE WHOLE POINT (KTD5) ───
 *
 * The field is SEEDED with `2` and a `DEFAULT_APPLIED` marker on every workspace. Measured on prod,
 * 2026-08-21: of the fourteen approved guidelines, thirteen carry exactly that seeded value and ONE
 * carries a human confirmation. Reading the value without its marker would hold thirteen clients to
 * a rule none of them agreed to, and would flag most of their articles on day one — which is how an
 * advisory signal becomes noise nobody reads.
 *
 * So: a number comes back ONLY for a confirmed marker. Everything else — the seeded default, a
 * missing section, a malformed payload, a read failure, no approved version — returns null, which
 * means "this client has no source rule" and never "use the house number". There is no house
 * number, deliberately.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

/** The §9 field key, spelled once. Its own section id is the prefix — the payload nests both. */
const SECTION_ID = 'section_9'
const FIELD_KEY = 'section_9.min_independent_sources'

/**
 * The two markers that mean a PERSON accepted this number for this publication.
 *
 * The other five (`INFERRED`, `INFERRED_NEEDS_VALIDATION`, `DEFAULT_APPLIED`, `NEEDS_INTERVIEW`,
 * `NEEDS_TECH`) all mean nobody has — an inference is a pre-fill, not an agreement. Listing the
 * confirmed pair rather than excluding `DEFAULT_APPLIED` is the fail-safe direction: a marker added
 * to the union in future defaults to NOT confirmed, so a new state cannot silently start flagging
 * client work.
 */
const CONFIRMED_MARKERS: ReadonlySet<StatusMarker> = new Set<StatusMarker>([
  'confirmed by AM',
  'confirmed by interview',
])

/** Is this the client's own rule, or the seeder's suggestion? */
export function isConfirmedMarker(marker: unknown): boolean {
  return typeof marker === 'string' && CONFIRMED_MARKERS.has(marker as StatusMarker)
}

/**
 * Pull the confirmed minimum out of a guideline payload, or null.
 *
 * Split from the query so the ENG-371 breach report can run the SAME extraction over rows it has
 * already fetched in bulk — one rule, so the live counter and the report cannot disagree about
 * whose minimum counts.
 *
 * A non-integer or non-positive value returns null rather than being rounded into a rule: the
 * validator already requires a finite number for this control, so anything else is a corrupt row,
 * and inventing a limit from one is exactly the failure the marker gate exists to prevent.
 */
export function confirmedSourceMinimumFromPayload(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return null
  const section = (sections as Record<string, unknown>)[SECTION_ID]
  if (!section || typeof section !== 'object') return null
  const fields = (section as { fields?: unknown }).fields
  if (!fields || typeof fields !== 'object') return null
  const field = (fields as Record<string, unknown>)[FIELD_KEY]
  if (!field || typeof field !== 'object') return null
  const { value, marker } = field as { value?: unknown; marker?: unknown }
  if (!isConfirmedMarker(marker)) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (!Number.isInteger(value) || value <= 0) return null
  return value
}

/**
 * The workspace's human-confirmed minimum independent sources per story, or null.
 *
 * Never throws and never alerts: this is an advisory count, and a guideline outage must cost the
 * flag, never the article. (`readApprovedEditorialGuideline` raises an ops alert on the same two
 * reads because it feeds the writer's brand document — losing that silently changes what ships.
 * Losing this silently changes nothing that ships.)
 */
export async function readConfirmedSourceMinimum(
  workspaceId: string,
  client: SupabaseClient,
): Promise<number | null> {
  if (!workspaceId) return null
  try {
    const guideline = await client
      .from('editorial_guidelines')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .is('archived_at', null)
      .maybeSingle()
    if (guideline.error) {
      console.warn('[writing-rule] editorial_guidelines read failed; no source minimum', {
        workspaceId,
        error: guideline.error.message,
      })
      return null
    }
    const guidelineId = (guideline.data as { id?: string } | null)?.id
    if (!guidelineId) return null

    // ENG-404 U9 (KD7, KTD7) — the CURRENT SAVED version, approved or not.
    //
    // This used to require `is_approved`, on the reasoning that "confirming a number is an approved
    // act". KD7 reverses that: an operator who edits a source minimum and does not re-approve got no
    // effect and no signal, which is the invisible-dead-edit bug wearing a different hat. The count
    // now follows the latest saved version, and the publish-time gate remains the backstop.
    //
    // A workspace that has confirmed NO minimum still yields none — `confirmedSourceMinimumFromPayload`
    // decides that from the payload, and liveness does not change what counts as confirmed.
    const version = await client
      .from('editorial_guideline_versions')
      .select('json_payload')
      .eq('editorial_guideline_id', guidelineId)
      .eq('is_current', true)
      .is('archived_at', null)
      .maybeSingle()
    if (version.error) {
      console.warn('[writing-rule] editorial_guideline_versions read failed; no source minimum', {
        workspaceId,
        error: version.error.message,
      })
      return null
    }
    const payload = (version.data as { json_payload?: unknown } | null)?.json_payload
    return confirmedSourceMinimumFromPayload(payload)
  } catch (error) {
    console.warn('[writing-rule] source-minimum read threw; no source minimum', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}
