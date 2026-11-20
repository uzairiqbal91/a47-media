import { NextRequest, NextResponse, after } from 'next/server'
import {
  CLIENT_OUT_OF_USAGE_CODE,
  CLIENT_OUT_OF_USAGE_QUESTION,
  CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE,
} from '@/lib/agent/client/chat-send-errors'
import { BRAND_RESEARCH_CENTS } from '@/lib/usage/prices'
import {
  asA47Paid,
  chargeWorkspaceUsage,
  noteWorkspaceOutOfUsageSafely,
  resolveWorkspaceBilling,
  workspaceCanPay,
  type WorkspaceBilling,
} from '@/lib/usage/workspace-billing'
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
  mergeEditorialContextIntoGuideline,
} from '@/lib/clients/guideline-research'
import { readIsProductBrand } from '@/lib/clients/product-brand-rules'
import {
  runBrandDeepResearch,
  type BrandResearchResult,
} from '@/lib/clients/brand-research-engine'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { researchAndMergeCompanyFacts } from '@/lib/clients/company-facts-merge'
import { runEditorialContextResearch } from '@/lib/clients/editorial-context-engine'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import { regenerateEditorialGuideline } from '@/lib/clients/guideline-regeneration'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'

/**
 * The Refresh — ENG-421 U11 (R17, R17a; KD5) — and the ONLY way deep research ever runs.
 *
 * ─── One press, two legs ───
 *
 * R17 makes this one action, not two controls: it RE-READS THE CURRENT LENS (rebuilding the
 * rulebook from the voice as it stands today) and then runs deep research on top of the rebuild.
 * The order is load-bearing. Research findings land `INFERRED_NEEDS_VALIDATION`, and a regeneration
 * carries forward only CONFIRMED research (KTD5) — so research-then-rebuild would destroy
 * everything the sweep just paid for, silently, every time.
 *
 * KD5 is the other half of the same decision: an ordinary lens save regenerates from stored inputs
 * and spends nothing on search. Research is expensive and its answers age slowly; tying it to every
 * edit would bill a client's competitive landscape for a typo fix.
 *
 * ─── Declines are recorded (R17) ───
 *
 * A sweep that changes nothing is a legitimate outcome, and it used to be indistinguishable from a
 * sweep that enriched everything: same status, same empty `error`. `decline_reason` names it, so an
 * operator pressing Refresh twice can tell "there is nothing new" from "this has been broken for a
 * month".
 *
 * POST kicks a run and returns immediately with a run id (fire-and-forget via `after()`, the same
 * pattern the reel routes use); GET polls the latest run. The work happens AFTER the response so it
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

/**
 * Three research legs run one after another inside the lease, and this is the ceiling they share.
 *
 * MEASURED before ENG-477's third leg shipped (prod `brand_research_runs`, 2026-09-02): 16
 * completed runs, mean **15.3s**, max **46.4s**, and not one row that never completed. That is two
 * legs. The editorial-context leg is the same shape as the other two — a bounded grounded search
 * plus a merge — so a worst case near 90s is roughly a third of this budget.
 *
 * Serial is therefore the right shape, and cheaper to be sure of than the alternative: legs 2 and 3
 * both merge into the SAME guideline through a CAS, so running them together would trade a timeout
 * risk that has never materialised for a merge collision that would be silent and real.
 *
 * If a run ever IS killed here it costs an operator six minutes, not a stuck client: the `running`
 * row stops blocking at `RUN_TTL_MS` and the panel renders it as stale from the same constant. What
 * would show this assumption breaking is a `brand_research_runs` row with a null `completed_at`,
 * which the query above found none of.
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
/**
 * Read the current guideline, apply ONE merge, and CAS it back.
 *
 * ENG-477 made the merge a parameter. There are three sweeps now — competitors (§17), company facts
 * (§20, which owns its own writer) and editorial context (§9/§14) — and the read-modify-CAS-write
 * around them is identical. A second copy of this function would be a second place for the CAS to
 * be got wrong, and the CAS is the part that already shipped a bug once (a 0-row match reading as
 * success, so a run reported findings it never wrote).
 *
 * Called sequentially, never concurrently: each call re-reads the current version, so the second
 * merge sees what the first wrote. Running them at once would make one of them a guaranteed
 * `cas_miss`.
 */
async function mergeIntoCurrentGuideline(
  client: SupabaseClient,
  workspaceId: string,
  merge: (payload: EditorialGuidelinePayload) => {
    payload: EditorialGuidelinePayload
    wroteFields: string[]
  },
  /** For the no-op log line, so it says which sweep declined and on what. */
  logContext: Record<string, unknown>,
): Promise<MergeOutcome> {
  const version = await getCurrentGuidelineVersion(client, { workspaceId })
  if (!version) return 'no_guideline'
  const payload = version.json_payload as unknown as EditorialGuidelinePayload
  if (!payload || typeof payload.sections !== 'object' || payload.sections === null) {
    return 'no_guideline'
  }

  const { payload: merged, wroteFields } = merge(payload)

  // A merge that wrote nothing must not touch the row. Both of the merge's guards decline in
  // ordinary operation — a sweep can find no competitors, and §17 is `confirmed by AM` on every
  // workspace whose operator has already reviewed it once — and persisting anyway would bump
  // `version` past `version_at_approval` on an identical payload. That lights the "Edited since
  // approval" banner and asks a human to re-approve a zero-byte diff. Distinct from `cas_miss`:
  // nothing was superseded and there is nothing to retry, so the run is honestly complete.
  if (wroteFields.length === 0) {
    console.info('[brand-research] sweep merged no fields — leaving the guideline untouched', {
      workspaceId,
      ...logContext,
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

/**
 * Leg 1 of the Refresh (R17): rebuild the rulebook from the voice as it stands right now.
 *
 * Goes through the SAME `regenerateEditorialGuideline` the lens-saved workflow and the generate
 * route use, so a Refresh and a save cannot produce different documents from the same lens.
 *
 * Never throws. A rebuild that could not run leaves the previous version in place, and the research
 * below still merges onto it — a client keeping last week's rulebook plus this week's research is a
 * worse outcome than both, and a better one than losing the run.
 */
async function rebuildFromCurrentLens(
  client: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    if (!lensRef.ok || !lensRef.lensId) return { ok: false, reason: 'no_master_lens' }

    const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
    if (resolution.outcome !== 'definitive') return { ok: false, reason: `lens_${resolution.outcome}` }

    const markdown = getMasterLensMarkdown(resolution.version)
    if (!markdown) return { ok: false, reason: 'lens_has_no_markdown' }

    const { data: workspaceRow } = await client
      .from('client_workspaces')
      .select('name, am_user_id, editorial_owner_name, interview_date, primary_beats')
      .eq('id', workspaceId)
      .maybeSingle()
    const workspace = workspaceRow as {
      name: string
      am_user_id: string | null
      editorial_owner_name: string | null
      interview_date: string | null
      primary_beats: string[] | null
    } | null
    if (!workspace) return { ok: false, reason: 'workspace_read_failed' }

    const rebuilt = await regenerateEditorialGuideline(client, {
      workspaceId,
      masterLensMarkdown: markdown,
      createdByUserId: actorUserId,
      clientMetadata: {
        name: workspace.name,
        am_user_id: workspace.am_user_id,
        editorial_owner_name: workspace.editorial_owner_name,
        interview_date: workspace.interview_date,
        primary_beats: workspace.primary_beats ?? [],
      },
      carryConfirmedResearch: true,
      trigger: 'operator',
    })

    return rebuilt.status === 'ok' ? { ok: true } : { ok: false, reason: rebuilt.status }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * WHY a completed run changed nothing (R17).
 *
 * The two answers an operator most needs to tell apart are "there is nothing new out there" and
 * "you have already confirmed all of this by hand" — the second is the steady state after one
 * review and would otherwise read, forever, as a dead button.
 */
function declineReason(result: BrandResearchResult): string {
  if (result.capped) return 'cost_capped'
  if (result.sources.length === 0) return 'no_sources'
  if (result.findings.competitors.length === 0 && result.findings.competitorPatterns.length === 0) {
    return 'no_new_findings'
  }
  return 'already_confirmed'
}

export async function POST(req: NextRequest, { params }: Params) {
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

  // ─── The precondition is a LENS, not a guideline (ENG-421 U11 / R17) ───
  //
  // It used to demand an existing guideline, which refused exactly the state the Rules chapter's
  // empty state sends an operator here to fix: "Refresh above builds them from this client's
  // voice." Leg 1 of the Refresh IS the build — it regenerates from the current lens — so a
  // workspace with a voice and no rules is the case this button most needs to serve.
  //
  // A workspace with no LENS is genuinely refused: there is nothing to build from, and research
  // would have nowhere to merge into.
  const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
  const hasLens =
    lensRef.ok
    && lensRef.lensId !== null
    && (await resolveApprovedLensVersion(client, lensRef.lensId)).outcome === 'definitive'
  if (!hasLens) {
    return NextResponse.json(
      {
        error: 'no_master_lens',
        detail: 'Build and apply this client’s voice guide before refreshing their rules.',
      },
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

  // ─── ENG-1144: who pays ───
  // A brand research re-run is 113 cents, charged to the client account. The client's FIRST brand
  // research is part of their first brand setup, which is free. Out of usage: staff are asked
  // "run anyway on A47?" (the re-send carries runOnA47) — nothing has started yet.
  const body = (await req.json().catch(() => null)) as { runOnA47?: unknown } | null
  let billing: WorkspaceBilling | null = null
  try {
    billing = await resolveWorkspaceBilling(client, { workspaceId, actorUserId: user.id })
    const { count: finishedRuns } = await client
      .from('brand_research_runs')
      .select('id', { count: 'exact', head: true })
      .eq('client_workspace_id', workspaceId)
      .eq('status', 'completed')
    if ((finishedRuns ?? 0) === 0) {
      billing = asA47Paid(billing, 'first_brand_setup')
    } else if (billing.paidBy === 'client' && !(await workspaceCanPay(client, billing, BRAND_RESEARCH_CENTS))) {
      await noteWorkspaceOutOfUsageSafely(client, billing, 'a brand research refresh')
      // ENG-2107: A47 never covers a customer's own brand, so there is nothing to ask.
      if (billing.selfServe === true) {
        return NextResponse.json(
          { error: CLIENT_OUT_OF_USAGE_CODE, detail: CUSTOMER_BRAND_OUT_OF_USAGE_NOTICE, canRunOnA47: false },
          { status: 402 },
        )
      }
      if (body?.runOnA47 !== true) {
        return NextResponse.json(
          { error: CLIENT_OUT_OF_USAGE_CODE, detail: CLIENT_OUT_OF_USAGE_QUESTION, canRunOnA47: true },
          { status: 402 },
        )
      }
      billing = asA47Paid(billing, 'staff_confirmed')
    }
  } catch (error) {
    console.error('[brand-research] billing check failed — running', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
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
          // ─── Leg 1 (R17): re-read the current lens ───
          //
          // BEFORE the research, always. A regeneration carries forward only CONFIRMED research
          // (KTD5), so rebuilding after the merge would throw away the findings this run just paid
          // for — and it would do it silently, because the rebuild reports success either way.
          const lensReread = await rebuildFromCurrentLens(client, workspaceId, user.id)

          // The `brand_kit_ingest_runs` lookup that used to sit here fetched the client's own
          // website URL to feed the engine's positioning pass. That pass is gone (competitors
          // only, 2026-08-10), so the query went with it rather than staying as a read whose
          // result nothing consumes.
          const result = await runBrandDeepResearch({ clientName })
          const outcome = await mergeIntoCurrentGuideline(
            client,
            workspaceId,
            (payload) => mergeDeepResearchIntoGuideline(payload, result.findings),
            { competitorsFound: result.findings.competitors.length },
          )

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

          /**
           * ENG-477 leg 4 — the sourcing and escalation context (§9, §14).
           *
           * Andre, sixth run-through: *"what are the other sections in the editorial guidelines
           * that can be supplemented by web research?"* These two are the remaining fields whose
           * answers are facts about the world rather than the client's own decisions. §15 is
           * deliberately excluded — see the engine's header.
           *
           * Same containment as the company-facts leg above, for the same reason: its failures are
           * RECORDED, never propagated. Everything it writes is inert until a human confirms it, so
           * a missed sweep costs an operator a re-click and a client nothing.
           *
           * The BEAT comes from the client's own voice guide. Without it the tier-1 question has no
           * market to be answered for, and a search for authoritative sources returns the global
           * wires for everybody — which is precisely the outcome §9's helper text warns against.
           */
          let context: Awaited<ReturnType<typeof runEditorialContextResearch>> | null = null
          let contextOutcome: MergeOutcome | null = null
          // ENG-2209 — a brand made in chat has product rules, with no §9 for tier-1 outlets and no
          // beat to research, so this paid sweep is skipped for it. When the origin cannot be read
          // it is skipped too: a re-click costs nothing, newsroom research on a product brand does.
          const productBrand = await readIsProductBrand(client, workspaceId)
          if (productBrand === false) {
            try {
              context = await runEditorialContextResearch({
                clientName,
                beat: await readClientBeat(client, workspaceId),
              })
              contextOutcome = await mergeIntoCurrentGuideline(
                client,
                workspaceId,
                (payload) => mergeEditorialContextIntoGuideline(payload, context!.findings),
                {
                  tierOneFound: context.findings.tierOneSources.length,
                  droppedForNoSource: context.droppedForNoSource,
                },
              )
            } catch (err) {
              console.error('[brand-research] editorial context threw', {
                workspaceId,
                runId,
                error: err instanceof Error ? err.message : String(err),
              })
            }
          } else {
            console.warn('[brand-research] editorial context skipped', {
              workspaceId,
              runId,
              reason: productBrand === null ? 'origin_unreadable' : 'product_brand',
            })
          }

          return { result, outcome, facts, lensReread, context, contextOutcome }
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
      const { result, outcome, facts, lensReread, context, contextOutcome } = locked.result
      void contextOutcome // recorded in the log above; the run's status is owned by the named sweep
      // Both spends land on the one run row: the operator pressed one button and should see one
      // cost, not a sweep's cost with a second one invisible behind it.
      const totalCost =
        result.costUsd
        + (facts?.status === 'merged' ? facts.costUsd : 0)
        // The context sweep's spend lands on the same row whether or not its merge wrote anything:
        // the searches ran, and an operator who pressed one button should see one total rather than
        // a cost with a third of it invisible behind it.
        + (context?.costUsd ?? 0)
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
          // R17. Only ever set on a run that COMPLETED and changed nothing; a failed run's story is
          // `error`. Recording both would let a reader show a decline reason for an outage.
          decline_reason: outcome === 'no_changes' ? declineReason(result) : null,
          sources: result.sources,
          cost_usd: totalCost,
          completed_at: new Date().toISOString(),
        })
        .eq('id', runId)

      // ENG-1144 — charged once the run has COMPLETED (a failed run costs the client nothing), to the
      // account decided before it started: free for the first, else the client (or A47 when staff
      // chose to run it on A47). The work is done, so an account that ran out meanwhile means A47 pays.
      if (billing && (outcome === 'merged' || outcome === 'no_changes')) {
        const charge = await chargeWorkspaceUsage(client, {
          billing,
          kind: 'brand_research',
          cents: BRAND_RESEARCH_CENTS,
          dedupeKey: `brand-research:${runId}`,
          description: 'Brand research re-run',
          relatedId: runId,
          whenOutOfUsage: 'a47',
        })
        if (charge.status === 'error') console.error('[brand-research] charge failed', { workspaceId, runId, error: charge.message })
      }

      if (!lensReread.ok) {
        // Not fatal, and not silent. The research still merged onto the version that was there; the
        // operator asked for a rebuild too and did not get one.
        console.error('[brand-research] the lens re-read leg did not complete', {
          workspaceId,
          runId,
          reason: lensReread.reason,
        })
      }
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

  // ─── The migration-order guard ───
  //
  // `decline_reason` was applied to prod on 2026-08-26 (`migrations/20260826_03_*`), so this
  // fallback should never fire there. It stays because a select naming a column the database does
  // not have 400s the WHOLE request — which would leave the Refresh control unable to show ANY
  // prior run, including failures. That is the failure mode on any environment restored from an
  // older snapshot, and a missing column should cost the decline reason, not the whole poll.
  const COLUMNS = 'id, status, sources, cost_usd, error, created_at, completed_at'
  let run: Record<string, unknown> | null = null
  const withDecline = await session.client
    .from('brand_research_runs')
    .select(`${COLUMNS}, decline_reason`)
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (withDecline.error) {
    console.warn(
      '[brand-research] decline_reason unavailable — is this database behind migrations/20260826_03_brand_research_decline_reason.sql?',
      { workspaceId, error: withDecline.error.message },
    )
    const fallback = await session.client
      .from('brand_research_runs')
      .select(COLUMNS)
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    run = (fallback.data as Record<string, unknown> | null) ?? null
  } else {
    run = (withDecline.data as Record<string, unknown> | null) ?? null
  }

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


/**
 * What this client covers, in a phrase — for the editorial-context sweep's queries.
 *
 * Read from the master lens's Topics Covered, which is the client's own account of their beat. Null
 * on any failure: the engine falls back to name-only queries, which find less and say so, rather
 * than searching for a beat we guessed.
 */
async function readClientBeat(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string | null> {
  try {
    const lens = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
    if (!lens) return null
    const markdown = getMasterLensMarkdown({ lens_type: 'master', json_payload: lens.jsonPayload })
    if (!markdown) return null
    const topics = parseMarkdownToLensData(markdown).topics_covered?.trim()
    if (!topics) return null
    // A section, flattened and capped. The engine sanitises and truncates it again before it
    // reaches a prompt; this keeps the query itself short enough to be a search rather than a essay.
    return topics.replace(/\s+/g, ' ').slice(0, 300)
  } catch {
    return null
  }
}
