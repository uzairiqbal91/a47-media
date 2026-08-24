import { NextRequest, NextResponse, after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { renderGuidelineMarkdown } from '@/lib/clients/editorial-guideline-markdown-renderer'
import {
  mergeDeepResearchIntoGuideline,
} from '@/lib/clients/guideline-research'
import {
  runBrandDeepResearch,
  type BrandResearchResult,
} from '@/lib/clients/brand-research-engine'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { researchAndMergeCompanyFacts } from '@/lib/clients/company-facts-merge'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

/**
 * Brand deep-research — the staff-triggered, bounded, poll-based multi-source pass (O5, §D).
 *
 * POST kicks a run and returns immediately with a run id (fire-and-forget via `after()`, the same
 * pattern the reel routes use); GET polls the latest run. The work — competitor / audience /
 * positioning search + synthesis + merge into §17.competitors — happens AFTER the response so it
 * survives the 300s ceiling and a closed tab (the GET poll surfaces the result). Implemented on
 * Vercel async/poll, NOT the deferred durable runtime.
 *
 * Guardrails:
 *   - STAFF-ONLY (createStaffWorkspaceSession) — configuring a client is a staff action.
 *   - Cost-capped inside the engine (a hard bound on spend per click; that's why it's
 *     staff-triggered and re-runnable, not automatic).
 *   - Serialized: a recent 'running' run → 409 (synchronous), and the merge itself runs inside
 *     `withAdvisoryLock` (row-lease, 360s TTL — NOT pg_advisory_lock).
 *   - Never clobbers a human-confirmed field: the merge diffs on the StatusMarker.
 */

export const maxDuration = 300

// Matches the advisory-lock lease TTL: a 'running' row older than this is treated as abandoned
// (a crashed worker) and no longer blocks a fresh run.
const RUN_TTL_MS = 360_000

type Params = { params: Promise<{ workspaceId: string }> }

/** Did the research actually land on the guideline? Drives the run's terminal status. */
type MergeOutcome = 'merged' | 'no_changes' | 'no_guideline' | 'cas_miss'

/**
 * Re-read the current guideline version, merge the research into §17.competitors (respecting confirmed
 * markers), and CAS-update.
 *
 * ─── Never touches the approved snapshot (review #354) ───
 *
 * Research produces INFERRED_NEEDS_VALIDATION content, so it must not reach the agent unreviewed.
 * The earlier approach — flipping `is_approved = false` on merge — achieved that, but at a cost the
 * gate can't see: `requireOnboarded` keys only on `onboarding_status`, which this never touches. So
 * a staff member clicking "Run deep research" on a LIVE, onboarded client (berita ks) left the
 * workspace unlocked and the agent running with NO approved guideline at all — silently recreating
 * the exact bug this release exists to fix.
 *
 * Instead: leave `is_approved` and the approved `rendered_markdown` snapshot alone. The agent keeps
 * reading the last human-approved text (no blind window), the new findings land in `json_payload`
 * flagged for validation and show up in the Brand tab, and bumping `version` past
 * `version_at_approval` lights the "Recent changes are awaiting approval"
 * indicator so a human knows there is research to review. Approval re-renders and publishes it.
 *
 * For an unapproved DRAFT (the normal onboarding path) the render still refreshes — same rule as
 * the sibling saver: `rendered_markdown` mirrors the draft, never the approved snapshot.
 *
 * The render is guarded like the sibling sites: json_payload is the source of truth, so a render
 * throw must never discard a completed sweep.
 */
async function mergeResearchIntoCurrentGuideline(
  client: SupabaseClient,
  workspaceId: string,
  result: BrandResearchResult,
): Promise<MergeOutcome> {
  const version = await getCurrentGuidelineVersion(client, { workspaceId })
  if (!version) return 'no_guideline'
  const payload = version.json_payload as unknown as EditorialGuidelinePayload
  if (!payload || typeof payload.sections !== 'object' || payload.sections === null) {
    return 'no_guideline'
  }

  const { payload: merged, wroteFields } = mergeDeepResearchIntoGuideline(payload, result.findings)

  // A merge that wrote nothing must not touch the row. Both of the merge's guards decline in
  // ordinary operation — a sweep can find no competitors, and §17 is `confirmed by AM` on every
  // workspace whose operator has already reviewed it once — and persisting anyway would bump
  // `version` past `version_at_approval` on an identical payload. That lights the "Edited since
  // approval" banner and asks a human to re-approve a zero-byte diff. Distinct from `cas_miss`:
  // nothing was superseded and there is nothing to retry, so the run is honestly complete.
  if (wroteFields.length === 0) {
    console.info('[brand-research] sweep merged no fields — leaving the guideline untouched', {
      workspaceId,
      competitorsFound: result.findings.competitors.length,
    })
    return 'no_changes'
  }

  const updateFields: Record<string, unknown> = {
    json_payload: merged,
    version: version.version + 1,
  }
  // `=== false`, matching the saver: identical for any row the DB returns (the column is
  // NOT NULL), but fail-closed if `is_approved` ever falls out of getCurrentGuidelineVersion's
  // read — under drift this skips the render rather than writing one onto an approved row.
  if (version.is_approved === false) {
    try {
      updateFields.rendered_markdown = renderGuidelineMarkdown(merged)
    } catch (err) {
      console.warn(
        '[brand-research] renderGuidelineMarkdown threw — merging payload without a fresh render',
        { workspaceId, error: (err as Error).message },
      )
    }
  }

  // `.select()` is load-bearing: without it PostgREST returns `{ error: null }` for a 0-row match,
  // so a CAS miss (a human edited or approved mid-sweep) looked identical to success and the run
  // still reported 'completed — review the flagged §17 competitors' over findings that were never
  // written. Detect the miss the way the sibling saver/approve paths do, and tell the caller.
  const { data: updatedRows, error } = await client
    .from('editorial_guideline_versions')
    .update(updateFields)
    .eq('id', version.id)
    .eq('version', version.version)
    .eq('is_current', true)
    .select('id')

  if (error) {
    console.warn('[brand-research] merge update errored', { workspaceId, error: error.message })
    return 'cas_miss'
  }
  if (!updatedRows?.length) {
    console.warn('[brand-research] merge CAS missed (concurrent edit) — findings not applied', {
      workspaceId,
    })
    return 'cas_miss'
  }
  return 'merged'
}

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }
  const client = session.client

  // Research merges INTO the guideline — one must exist first (generated by the pipeline).
  const currentVersion = await getCurrentGuidelineVersion(client, { workspaceId })
  if (!currentVersion) {
    return NextResponse.json(
      { error: 'no_guideline', detail: 'Generate the editorial guideline before running research.' },
      { status: 400 },
    )
  }

  // Synchronous 409: a recent 'running' run blocks a second (the primary serialization gate).
  const cutoff = new Date(Date.now() - RUN_TTL_MS).toISOString()
  const { data: inflight } = await client
    .from('brand_research_runs')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'running')
    .gte('created_at', cutoff)
    .limit(1)
    .maybeSingle()
  if (inflight) {
    return NextResponse.json({ error: 'research_in_progress' }, { status: 409 })
  }

  const { data: run, error: insErr } = await client
    .from('brand_research_runs')
    .insert({
      client_workspace_id: workspaceId,
      actor_user_id: user.id,
      status: 'running',
    })
    .select('id')
    .single()
  if (insErr || !run) {
    console.error('[brand-research] failed to insert run row', { workspaceId, error: insErr?.message })
    return NextResponse.json({ error: 'Failed to start research' }, { status: 500 })
  }
  const runId = (run as { id: string }).id

  // `primary_beats` was read here to build a fourth "recent coverage" search query. That query is
  // gone with the rest of the non-competitor sweep, so the workspace read narrowed to the name —
  // and widened again by one for ENG-404: the company-facts pass searches the client's own site,
  // which is what makes its results about THIS company rather than about the name.
  const workspace = session.workspace as { name: string; website_url: string | null }
  const clientName = workspace.name
  const websiteUrl = workspace.website_url

  // Fire-and-forget: the sweep + merge run AFTER the response returns.
  after(async () => {
    try {
      const locked = await withAdvisoryLock(
        client,
        hashLockKey(`brand-research:${workspaceId}`),
        async () => {
          // The `brand_kit_ingest_runs` lookup that used to sit here fetched the client's own
          // website URL to feed the engine's positioning pass. That pass is gone (competitors
          // only, 2026-08-10), so the query went with it rather than staying as a read whose
          // result nothing consumes.
          const result = await runBrandDeepResearch({ clientName })
          const outcome = await mergeResearchIntoCurrentGuideline(client, workspaceId, result)

          // ENG-404 U10 — the client's OWN company facts, on the same click and under the same lock.
          //
          // Deliberately one button, not two. This sweep already owns the staff gate, the spend cap,
          // the lock that stops two runs colliding, and the run record the panel polls; a second
          // "research" control beside it inherited none of that and left an operator guessing which
          // one to press.
          //
          // Its failures are RECORDED, never propagated. The competitor sweep above is what this
          // run is named for, and losing a completed brand research because a separate fact search
          // timed out would be the tail wagging the dog. Everything it writes is inert until a human
          // confirms it, so a missed sweep costs an operator a re-click, not a client anything.
          let facts: Awaited<ReturnType<typeof researchAndMergeCompanyFacts>> | null = null
          try {
            facts = await researchAndMergeCompanyFacts(client, {
              workspaceId,
              clientName,
              websiteUrl: websiteUrl ?? null,
            })
            if (facts.status !== 'merged') {
              console.error('[brand-research] company facts did not merge', {
                workspaceId,
                runId,
                status: facts.status,
              })
            }
          } catch (err) {
            console.error('[brand-research] company facts threw', {
              workspaceId,
              runId,
              error: err instanceof Error ? err.message : String(err),
            })
          }

          return { result, outcome, facts }
        },
      )

      if (!locked.acquired) {
        await client
          .from('brand_research_runs')
          .update({ status: 'failed', error: 'lock_contention', completed_at: new Date().toISOString() })
          .eq('id', runId)
        return
      }

      // A sweep whose findings never reached the guideline is NOT a completed run. Reporting it as
      // one told staff to "review the flagged §17 competitors" that do not exist — and the pass is
      // cheap and idempotent, so surfacing it as failed gives them the retry the panel already
      // renders. `sources`/`cost_usd` are still recorded: the spend happened either way.
      //
      // `no_changes` is the exception, and it is NOT a failure: the sweep ran, and the merge
      // legitimately declined to write (no competitors found, or §17 already human-confirmed). A
      // retry would find the same thing, so calling it failed would send staff round a loop that
      // cannot converge. It completes with no error — the panel's copy is written to be true of a
      // sweep that changed nothing as well as one that did.
      const { result, outcome, facts } = locked.result
      // Both spends land on the one run row: the operator pressed one button and should see one
      // cost, not a sweep's cost with a second one invisible behind it.
      const totalCost = result.costUsd + (facts?.status === 'merged' ? facts.costUsd : 0)
      await client
        .from('brand_research_runs')
        .update({
          status: outcome === 'merged' || outcome === 'no_changes' ? 'completed' : 'failed',
          error:
            outcome === 'cas_miss'
              ? 'merge_superseded'
              : outcome === 'no_guideline'
                ? 'no_guideline'
                : null,
          sources: result.sources,
          cost_usd: totalCost,
          completed_at: new Date().toISOString(),
        })
        .eq('id', runId)
    } catch (err) {
      console.error('[brand-research] run failed', { workspaceId, runId, error: (err as Error).message })
      await client
        .from('brand_research_runs')
        .update({
          status: 'failed',
          error: (err as Error).message?.slice(0, 500) ?? 'unknown',
          completed_at: new Date().toISOString(),
        })
        .eq('id', runId)
    }
  })

  return NextResponse.json({ run_id: runId, status: 'running' }, { status: 202 })
}

/** GET — poll the latest research run for this workspace. */
export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const { data: run } = await session.client
    .from('brand_research_runs')
    .select('id, status, sources, cost_usd, error, created_at, completed_at')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!run) return NextResponse.json({ run: null })

  // Apply the POST's abandonment TTL on the READ path too. `after()` work can die without ever
  // writing a terminal status (a hard crash, or the 300s ceiling), stranding the row at 'running'
  // forever. POST already treats such a row as abandoned and lets a fresh run start — but the GET
  // reported it as live indefinitely, so the panel polled forever and kept its button disabled,
  // which meant the retry POST would have allowed could never be fired. One TTL, both paths.
  const row = run as { status: string; created_at: string }
  const stale =
    row.status === 'running' && Date.now() - Date.parse(row.created_at) > RUN_TTL_MS

  return NextResponse.json({ run: { ...row, stale } })
}
