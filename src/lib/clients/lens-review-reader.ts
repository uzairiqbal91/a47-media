/**
 * ENG-404 U12/U13 (R25) — reading review runs back.
 *
 * Split from the engine so the read path carries no OpenRouter import: the panel and the review card
 * are ordinary page reads, and pulling the model client into them costs a cold start for nothing.
 *
 * ─── What actually authorises these reads ───
 *
 * NOT row-level security. Every caller today arrives through `createStaffWorkspaceSession`, whose
 * `client` is a SERVICE client with RLS bypassed — staff access having already been verified at the
 * route. The tables' SELECT policies exist for direct client-side reads and are not what protects
 * these two functions.
 *
 * So the workspace filter IS the boundary, and both functions take `workspaceId` and apply it. An
 * earlier revision let `getLensReviewRun` take a bare run id: under a service client that reads any
 * client's stored quotes given only a guessable-shaped uuid, and U13's apply path is exactly the
 * kind of caller that would have passed one straight through from a request body.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { LensReviewCategory, LensReviewEvidence } from './lens-review-engine'

export interface LensReviewFindingRow {
  id: string
  category: LensReviewCategory
  summary: string
  evidence: LensReviewEvidence[]
  proposedRewrite: string | null
  outcome: 'accepted' | 'accepted_edited' | 'rejected' | null
  editedRewrite: string | null
  decidedBy: string | null
  decidedAt: string | null
}

export interface LensReviewRunRow {
  id: string
  lensId: string
  lensVersionId: string
  trigger: 'auto' | 'on_demand'
  status: 'running' | 'completed' | 'failed'
  failureReason: string | null
  model: string | null
  startedAt: string
  finishedAt: string | null
  walkthroughFinishedAt: string | null
  appliedLensVersionId: string | null
  findings: LensReviewFindingRow[]
}

/** How many runs the card shows. The newest is the one an operator acts on; the rest are history. */
const RUN_LIMIT = 20

export async function listLensReviewRuns(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LensReviewRunRow[]> {
  const { data, error } = await client
    .from('lens_review_runs')
    .select(
      'id, lens_id, lens_version_id, trigger, status, failure_reason, model, started_at, '
      + 'finished_at, walkthrough_finished_at, applied_lens_version_id, '
      + 'lens_review_findings(id, category, summary, evidence, proposed_rewrite, outcome, '
      + 'edited_rewrite, decided_by, decided_at, created_at)',
    )
    .eq('client_workspace_id', workspaceId)
    .order('started_at', { ascending: false })
    .limit(RUN_LIMIT)

  if (error) {
    // An empty list would read as "this lens has never been reviewed" — a claim about the client's
    // setup rather than about our read. Throw so the caller shows an error state instead.
    throw new Error(`lens review read failed: ${error.message}`)
  }

  return ((data ?? []) as unknown as RawRun[]).map(mapRun)
}

/**
 * One run, or null — scoped to the workspace the caller was authorised for.
 *
 * `workspaceId` is required, not optional. Used by U13's apply path to re-read the operator's
 * decisions before writing a new lens version, and that path takes its run id from a request.
 */
export async function getLensReviewRun(
  client: SupabaseClient,
  workspaceId: string,
  runId: string,
): Promise<LensReviewRunRow | null> {
  const { data, error } = await client
    .from('lens_review_runs')
    .select(
      'id, lens_id, lens_version_id, trigger, status, failure_reason, model, started_at, '
      + 'finished_at, walkthrough_finished_at, applied_lens_version_id, '
      + 'lens_review_findings(id, category, summary, evidence, proposed_rewrite, outcome, '
      + 'edited_rewrite, decided_by, decided_at, created_at)',
    )
    .eq('id', runId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`lens review read failed: ${error.message}`)
  return data ? mapRun(data as unknown as RawRun) : null
}

interface RawFinding {
  id: string
  category: string
  summary: string
  evidence: unknown
  proposed_rewrite: string | null
  outcome: string | null
  edited_rewrite: string | null
  decided_by: string | null
  decided_at: string | null
  created_at: string
}

interface RawRun {
  id: string
  lens_id: string
  lens_version_id: string
  trigger: string
  status: string
  failure_reason: string | null
  model: string | null
  started_at: string
  finished_at: string | null
  walkthrough_finished_at: string | null
  applied_lens_version_id: string | null
  lens_review_findings: RawFinding[] | null
}

function mapRun(row: RawRun): LensReviewRunRow {
  const findings = (row.lens_review_findings ?? [])
    // Stable order: findings are inserted in one batch, so `created_at` ties. The id breaks the tie
    // so an operator who reopens a half-finished walk-through sees the same cards in the same order.
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map(
      (f): LensReviewFindingRow => ({
        id: f.id,
        category: f.category as LensReviewCategory,
        summary: f.summary,
        evidence: Array.isArray(f.evidence) ? (f.evidence as LensReviewEvidence[]) : [],
        proposedRewrite: f.proposed_rewrite,
        outcome: f.outcome as LensReviewFindingRow['outcome'],
        editedRewrite: f.edited_rewrite,
        decidedBy: f.decided_by,
        decidedAt: f.decided_at,
      }),
    )

  return {
    id: row.id,
    lensId: row.lens_id,
    lensVersionId: row.lens_version_id,
    trigger: row.trigger as 'auto' | 'on_demand',
    status: row.status as 'running' | 'completed' | 'failed',
    failureReason: row.failure_reason,
    model: row.model,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    walkthroughFinishedAt: row.walkthrough_finished_at,
    appliedLensVersionId: row.applied_lens_version_id,
    findings,
  }
}
