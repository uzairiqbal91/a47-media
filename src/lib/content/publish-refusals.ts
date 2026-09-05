/**
 * ENG-298 U4 (R8/KTD5) — the ONE writer for `publish_refusals`.
 *
 * Every publish-gate refusal, on every refusing surface, leaves exactly one row here. That is the
 * whole feature: refusals are ephemeral strings today, so the two-week question R6 has to answer —
 * how often does the gate refuse editorial-backed work? — can only be estimated, and a rate nobody
 * can query is a rate nobody can act on.
 *
 * ── Three properties, each load-bearing ──
 *
 * 1. WRITE-ONLY. This module exports a writer and nothing else. No gate, publish path or
 *    precondition may read the table (KTD5), and there is deliberately no reader to import. An
 *    advisory record that acquires a reader becomes a gate nobody designed — and this one is
 *    written best-effort, so such a gate would be reading evidence that is allowed to be missing.
 *    `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-
 *    gate.md`. A test asserts the isolation; this comment is not the enforcement.
 *
 * 2. BEST-EFFORT, ALWAYS. Never throws, never changes the caller's response. A refusal is the
 *    SAFE outcome — the piece is already being blocked — so a logging failure must never convert a
 *    correct refusal into an error the operator reads as an outage, and must certainly never let a
 *    piece through. A missing table (the pre-DDL deploy window) lands on the same swallow.
 *
 * 3. WRITTEN AT THE REFUSAL SITE. Not upstream of it, not in the gate that computes the reason.
 *    The gate's verdict and the caller's refusal can diverge (a surface can compute a reason and
 *    then take a different path), and a record of "the gate said no" is not evidence that anything
 *    was refused. `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-
 *    gated.md`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The publish surfaces that can refuse. Nine today: three that gate through `sourcesGateReason`
 * and six that gate through `applyCaptionSources`.
 *
 * A closed union in TypeScript, but no CHECK constraint in the database — a new surface must never
 * fail its INSERT and silently lose the measurement it was added to provide. Six surfaces were
 * counted last time this list was drawn up and the seventh (WordPress) was the one missed.
 */
export type PublishRefusalSurface =
  | 'content_feed'
  | 'wordpress'
  | 'agent_publish_content'
  | 'social_post'
  | 'x_post'
  | 'linkedin_post_text'
  | 'linkedin_post_image'
  | 'linkedin_post_multi_image'
  // ENG-536 — the unattended Instagram publisher. A refusal here is not an operator's mistake and
  // not an agent's: it is a plan item the daily routine could not ship, and the R6 report has to be
  // able to separate that population from a person clicking Publish.
  | 'daily_routine'

/** Which gate refused. `sources` covers the class disposition and the empty-source refusals alike. */
export type PublishRefusalGate = 'sources' | 'claim_check'

export interface PublishRefusalRecord {
  surface: PublishRefusalSurface
  gate: PublishRefusalGate
  /** The refusal string the caller is about to return. Stored verbatim — it is the diagnosis. */
  reason?: string | null
  contentOutputId: string
  /** Server-owned workspace id. Never a request field. */
  workspaceId?: string | null
  contentClass?: string | null
  /**
   * The backing library article. Callers rarely hold it, so {@link recordPublishRefusal} resolves
   * it from the output's run when it is not supplied — see the note on that lookup.
   */
  newsId?: string | null
}

/**
 * Resolve the backing article id through `content_outputs.run_id → runs.news_id`.
 *
 * `content_outputs` has no `news_id` of its own, and `news_id` is the EDITORIAL-BACKED
 * DISCRIMINATOR the R6 report is defined on — a log that omitted it could count refusals but not
 * the population the report is about. One extra read, off the critical path, on a request that is
 * already being refused.
 */
async function resolveBackingNewsId(
  client: SupabaseClient,
  contentOutputId: string,
): Promise<string | null> {
  const { data } = await client
    .from('content_outputs')
    .select('run_id, runs(news_id)')
    .eq('id', contentOutputId)
    .maybeSingle()
  const runs = (data as { runs?: { news_id?: string | null } | { news_id?: string | null }[] } | null)?.runs
  const run = Array.isArray(runs) ? runs[0] : runs
  return run?.news_id ?? null
}

/**
 * Write one row for one refusal. Call it immediately before returning the refusal to the caller.
 *
 * Awaited rather than fired-and-forgotten: a serverless function can be frozen the instant its
 * response is returned, and an un-awaited insert on a refusal path is a row that lands sometimes.
 * The cost is one insert on a request that is already failing.
 */
export async function recordPublishRefusal(
  client: SupabaseClient,
  record: PublishRefusalRecord,
): Promise<void> {
  try {
    const newsId = record.newsId !== undefined
      ? record.newsId
      : await resolveBackingNewsId(client, record.contentOutputId)

    const { error } = await client.from('publish_refusals').insert({
      surface: record.surface,
      gate: record.gate,
      reason: record.reason ?? null,
      content_output_id: record.contentOutputId,
      workspace_id: record.workspaceId ?? null,
      news_id: newsId,
      content_class: record.contentClass ?? null,
    })
    if (error) {
      // Includes the missing-table case during the pre-DDL deploy window. One log line, no throw.
      console.error('[publish-refusals] refusal log insert failed (refusal unaffected):', error.message)
    }
  } catch (err) {
    // Absolute backstop: measurement must never break — or mask — the refusal it is measuring.
    console.error(
      '[publish-refusals] refusal log threw (refusal unaffected):',
      err instanceof Error ? err.message : err,
    )
  }
}
