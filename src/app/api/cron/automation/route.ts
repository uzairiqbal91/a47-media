/**
 * Automation execution endpoint.
 * Triggered by Vercel Cron (defined in vercel.json), every minute.
 *
 * Agent-driven engine (dashboard-consolidation Phase 2, U10): each due automation runs the workspace
 * agent headless via `runWorkspaceAgentTurn`, against the workspace's own approved brand identity, and
 * drops ONE unpublished draft into the workspace content feed for review. The legacy article-selection
 * + lens + format pipeline (`executeAutomation`) is retired.
 *
 * Re-fire protection (KTD4): `getDueAutomations` dedupes ONLY on `last_run_at`. The CRON stamps
 * `last_run_at` at CLAIM TIME, before invoking the runner, and stores the
 * automation id on the task. `run_count` moves only when a run actually starts.
 * A run that starts rings when that task completes or fails. A run that
 * parks before the workflow starts rings immediately, so the owner is not
 * left with silence. Either way the row is not re-selected on the next tick.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 * All DB operations use createServiceClient() to bypass RLS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getDueAutomations } from '@/lib/automation/scheduler'
import { CRON_CLAIM_GRACE_MS, noteSlotWaiting, settleSlotNoteOnClaim } from '@/lib/automation/slot-note'
import { runWorkspaceAgentTurn, DEFAULT_AGENT_TURN_CAPS } from '@/lib/automation/agent-runner'
import { notifyAutomationOutcome } from '@/lib/automation/notify'
import { isEvergreenBeat } from '@/lib/automation/evergreen-beat'
import { isVariety } from '@/lib/automation/variety'
import { readAutomationOutput, resolveAdPage } from '@/lib/automation/output-type'
import {
  AD_NO_PRODUCT_LINK_MESSAGE,
  AD_NO_WORKSPACE_MESSAGE,
  assessAdUsage,
  executeAdAutomation,
  noteAdRun,
  OWNER_CANNOT_GENERATE_MESSAGE,
  pauseRefusedAutomation,
  POST_NO_INSTRUCTION_MESSAGE,
  POST_NO_WORKSPACE_MESSAGE,
  refuseAdAutomation,
  retryWaitingAdAutomations,
  waitForVideoSlot,
} from '@/lib/automation/run-ad'
import { executeStoryAutomation } from '@/lib/automation/run-story'
import { findWorkspaceMasterLensId, NO_HOUSE_LENS_MESSAGE } from '@/lib/lens/approved-lens'
import { ownerMayRun } from '@/lib/automation/owner-may-run'

// 300: the per-run wall-clock cap is sized well under this, so the cron's sequential loop over
// multiple due automations makes progress within one function invocation.
export const maxDuration = 300

// Whole-cycle budget: stop CLAIMING new runs once one more full turn (maxWallClockMs) can't finish
// under the 300s function ceiling (15s reserved for pre/post-flight DB work). Without this, 2+
// automations due in the same minute sum past 300s and the invocation is hard-killed mid-turn.
const CRON_TIME_BUDGET_MS = 285_000
/**
 * ENG-2397: a story run writes an episode with the text model, copies brand photos and uploads
 * their faces (up to PORTRAIT_UPLOAD_CALL_BUDGET_MS) before the video starts. It is only claimed
 * with this much of the cycle left, so it is never cut off after the claim.
 */
const STORY_RUN_RESERVE_MS = 150_000

interface AutomationRunSummary {
  automationId: string
  ok: boolean
  status?: string
  reason?: string
}

export async function GET(request: NextRequest) {
  try {
    // Auth: verify Vercel Cron secret
    const cronSecret = process.env.CRON_SECRET
    const authHeader = request.headers.get('authorization')
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const client = await createServiceClient()
    console.log('[AutomationExecute] Starting execution cycle')

    const cycleStart = Date.now()
    const hasTime = () => Date.now() - cycleStart + DEFAULT_AGENT_TURN_CAPS.maxWallClockMs <= CRON_TIME_BUDGET_MS
    const hasStoryTime = () => Date.now() - cycleStart + STORY_RUN_RESERVE_MS <= CRON_TIME_BUDGET_MS

    // 1. ENG-2243: ad runs that were refused by the "videos at once" limit and are due to try again.
    // First, because they have waited longest.
    const results: AutomationRunSummary[] = await retryWaitingAdAutomations(client, {
      hasTime,
      hasStoryTime,
      onStarted: (row) => countActualRun(client, row.id, row.run_count),
    })

    // 2. Find automations due to run
    const dueAutomations = await getDueAutomations(client)
    console.log(`[AutomationExecute] Found ${dueAutomations.length} automation(s) due to run`)

    if (dueAutomations.length === 0 && results.length === 0) {
      return NextResponse.json({ success: true, executed: 0, message: 'No automations due' })
    }

    // 3. Execute each due automation sequentially, as its owner.
    for (const automation of dueAutomations) {
      const instruction =
        typeof automation.selection_criteria?.instruction === 'string'
          ? automation.selection_criteria.instruction.trim()
          : ''
      const workspaceId = automation.client_workspace_id
      const output = readAutomationOutput(automation)
      // Ads and story videos take a full turn budget even before the generation starts.
      const takesATurn = (output.type === 'ad' || output.type === 'story')
        ? Boolean(workspaceId)
        : Boolean(instruction && workspaceId)
      let resolvedProductUrl = output.type === 'ad' ? output.productUrl : ''
      if (output.type === 'ad' && workspaceId && !output.productUrl) {
        const page = await resolveAdPage(client, workspaceId, '')
        if (!page.ok && page.reason === 'unread') {
          console.warn(`[AutomationExecute] Brand page unreadable for automation ${automation.id}; retrying next tick`)
          results.push({ automationId: automation.id, ok: false, reason: 'page_unreadable' })
          await noteSlotWaiting(client, automation, 'page_unreadable')
          continue
        }
        if (page.ok) resolvedProductUrl = page.url
      }

      // Whole-cycle budget: for a row that will run, don't even claim it if a full turn can't finish
      // inside the function ceiling — leave it UNSTAMPED so the next minute's tick picks it up.
      // Later rows would also exceed, so stop the cycle. (Deferring an already-claimed row would
      // strand it: stamped-but-not-run → not re-selected until its next natural schedule window.)
      if (takesATurn && !hasTime()) {
        console.log(
          '[AutomationExecute] Time budget reached; deferring remaining due automations to the next tick',
        )
        // ENG-2438: each row left for the next minute says why, in case its window closes first.
        for (const deferred of dueAutomations.slice(dueAutomations.indexOf(automation))) {
          await noteSlotWaiting(client, deferred, 'no_time')
        }
        break
      }
      if (takesATurn && output.type === 'story' && !hasStoryTime()) {
        // Unclaimed, so the next minute's tick runs it; shorter runs after it may still fit.
        console.log(`[AutomationExecute] Not enough time left for story ${automation.id}; next tick`)
        results.push({ automationId: automation.id, ok: false, reason: 'deferred_no_time' })
        await noteSlotWaiting(client, automation, 'no_time')
        continue
      }

      // ENG-2377: the owner must still be allowed to make content in this workspace. Read BEFORE the claim:
      // a failed read runs nothing and leaves the row for the next minute.
      let ownerRefused = false
      if (takesATurn && workspaceId) {
        const allowed = await ownerMayRun(client, automation.publisher_id, workspaceId)
        if (allowed === 'unreadable') {
          console.warn(`[AutomationExecute] Owner access unreadable for automation ${automation.id}; retrying next tick`)
          results.push({ automationId: automation.id, ok: false, reason: 'owner_access_unreadable' })
          await noteSlotWaiting(client, automation, 'owner_access_unreadable')
          continue
        }
        ownerRefused = allowed === 'review_only'
      }

      // ENG-2094: a post needs the workspace's House Lens. Read it BEFORE the claim: a failed read
      // leaves the row unstamped so the next minute retries, rather than losing the day's run.
      let postHasNoLens = false
      if (output.type === 'post' && instruction && workspaceId && !ownerRefused) {
        const lens = await findWorkspaceMasterLensId(client, workspaceId)
        if (!lens.ok) {
          console.warn(`[AutomationExecute] House Lens unreadable for automation ${automation.id}; retrying next tick`)
          results.push({ automationId: automation.id, ok: false, reason: 'house_lens_unreadable' })
          await noteSlotWaiting(client, automation, 'house_lens_unreadable')
          continue
        }
        postHasNoLens = !lens.lensId
      }

      // CLAIM atomically (CAS on last_run_at). A plain unconditional stamp let two overlapping cron
      // invocations (Vercel does NOT serialize crons) each run the SAME row from their own stale
      // getDueAutomations snapshot → duplicate drafts + double credit spend. Updating only while
      // last_run_at is still the value we observed makes exactly one invocation win the row; the loser
      // updates zero rows and skips. Stamping happens for skipped rows too so a malformed legacy row
      // isn't re-selected every minute.
      const observedLastRun = automation.last_run_at ?? null
      const claimedAt = new Date()
      let claimQuery = client
        .from('automations')
        .update({ last_run_at: claimedAt.toISOString() })
        .eq('id', automation.id)
      claimQuery =
        observedLastRun === null
          ? claimQuery.is('last_run_at', null)
          : claimQuery.eq('last_run_at', observedLastRun)
      const { data: claimedRows, error: claimError } = await claimQuery.select('id')

      if (claimError) {
        console.error(`[AutomationExecute] Failed to claim automation ${automation.id}:`, claimError)
        results.push({ automationId: automation.id, ok: false, reason: 'claim_error' })
        continue
      }
      if (!claimedRows || claimedRows.length === 0) {
        // Another concurrent tick already claimed this row this window — never double-run it.
        results.push({ automationId: automation.id, ok: false, reason: 'already_claimed' })
        continue
      }
      // ENG-2438: a slot that waited says it started late, and why. Later skip notes overwrite this.
      await settleSlotNoteOnClaim(client, automation, claimedAt, CRON_CLAIM_GRACE_MS)

      if (ownerRefused) {
        console.warn(`[AutomationExecute] Pausing automation ${automation.id}: its owner is review-only`)
        await pauseRefusedAutomation(client, {
          automationId: automation.id,
          ownerUserId: automation.publisher_id,
          name: automation.name,
          message: OWNER_CANNOT_GENERATE_MESSAGE,
        })
        results.push({ automationId: automation.id, ok: false, reason: 'owner_review_only' })
        continue
      }

      // Skip legacy / malformed rows the new engine can't run (already claimed above, so they aren't
      // re-selected every minute): no instruction, or no workspace to run the agent against. Written as
      // the explicit disjunction (not `!runnable`) so TypeScript narrows `workspaceId` to non-null below.
      if (output.type === 'post' && (!instruction || !workspaceId)) {
        const reason = !instruction ? 'no_instruction' : 'no_workspace'
        console.warn(
          `[AutomationExecute] Skipping automation ${automation.id}: ${reason === 'no_instruction' ? 'no instruction' : 'no workspace'}`,
        )
        await noteAdRun(client, automation.id, reason === 'no_instruction' ? POST_NO_INSTRUCTION_MESSAGE : POST_NO_WORKSPACE_MESSAGE)
        results.push({
          automationId: automation.id,
          ok: false,
          reason,
        })
        continue
      }
      if ((output.type === 'ad' || output.type === 'story') && !workspaceId) {
        await noteAdRun(client, automation.id, AD_NO_WORKSPACE_MESSAGE)
        results.push({ automationId: automation.id, ok: false, reason: 'no_workspace' })
        continue
      }

      // Story videos don't need a product link
      if (output.type === 'ad' && workspaceId) {
        if (!resolvedProductUrl) {
          await noteAdRun(client, automation.id, AD_NO_PRODUCT_LINK_MESSAGE)
          results.push({ automationId: automation.id, ok: false, reason: 'no_product_link' })
          continue
        }
        try {
          const usage = await assessAdUsage(client, {
            workspaceId,
            ownerUserId: automation.publisher_id,
            cents: output.confirmedRunCents,
          })
          if (!usage.ok) {
            await refuseAdAutomation(client, {
              automationId: automation.id,
              ownerUserId: automation.publisher_id,
              name: automation.name,
              decision: usage,
            })
            // Already claimed, so a failed check is not retried every minute.
            // Out of usage also pauses the row, so the next scheduled day does not loop.
            results.push({ automationId: automation.id, ok: false, reason: usage.kind })
          } else if (output.confirmedRunCents == null) {
            results.push({ automationId: automation.id, ok: false, reason: 'unpriced' })
          } else {
            const started = await executeAdAutomation(client, {
              automationId: automation.id,
              ownerUserId: automation.publisher_id,
              workspaceId,
              name: automation.name,
              publisherId: usage.publisherId,
              claimedAt: new Date().toISOString(),
              fields: { ...output, productUrl: resolvedProductUrl, confirmedRunCents: output.confirmedRunCents },
              billing: usage.billing,
            })
            if (started.ok) {
              await countActualRun(client, automation.id, automation.run_count)
              results.push({ automationId: automation.id, ok: true, status: 'started' })
            } else if (started.videoLimit) {
              // ENG-2243: no free video slot. It tries again in a few minutes (step 1 of a later tick).
              const wait = await waitForVideoSlot(client, {
                automationId: automation.id,
                ownerUserId: automation.publisher_id,
                name: automation.name,
                claimedAt: started.claimedAt,
              })
              results.push({
                automationId: automation.id,
                ok: false,
                reason: wait.waiting ? 'waiting_for_video_slot' : 'video_slot_gave_up',
              })
            } else {
              results.push({ automationId: automation.id, ok: false, reason: 'ad_failed' })
            }
          }
        } catch (err) {
          // refuseAdAutomation and executeAdAutomation each write the one bell.
          // A throw here must not write a second row.
          console.error(`[AutomationExecute] Ad run threw for automation ${automation.id}:`, err)
          results.push({ automationId: automation.id, ok: false, reason: 'infra_error' })
        }
        continue
      }

      // Story videos: character-driven path (no product page, brand photos as references).
      if (output.type === 'story' && workspaceId) {
        try {
          const usage = await assessAdUsage(client, {
            workspaceId,
            ownerUserId: automation.publisher_id,
            cents: output.confirmedRunCents,
          })
          if (!usage.ok) {
            await refuseAdAutomation(client, {
              automationId: automation.id,
              ownerUserId: automation.publisher_id,
              name: automation.name,
              decision: usage,
            })
            results.push({ automationId: automation.id, ok: false, reason: usage.kind })
          } else if (output.confirmedRunCents == null) {
            results.push({ automationId: automation.id, ok: false, reason: 'unpriced' })
          } else {
            const started = await executeStoryAutomation(client, {
              automationId: automation.id,
              ownerUserId: automation.publisher_id,
              workspaceId,
              name: automation.name,
              publisherId: usage.publisherId,
              claimedAt: new Date().toISOString(),
              fields: {
                ...output,
                instruction: instruction ?? output.instruction,
                confirmedRunCents: output.confirmedRunCents,
              },
              billing: usage.billing,
            })
            if (started.ok) {
              await countActualRun(client, automation.id, automation.run_count)
              results.push({ automationId: automation.id, ok: true, status: 'started' })
            } else if (started.videoLimit) {
              const wait = await waitForVideoSlot(client, {
                automationId: automation.id,
                ownerUserId: automation.publisher_id,
                name: automation.name,
                claimedAt: started.claimedAt,
              })
              results.push({
                automationId: automation.id,
                ok: false,
                reason: wait.waiting ? 'waiting_for_video_slot' : 'video_slot_gave_up',
              })
            } else {
              results.push({ automationId: automation.id, ok: false, reason: 'story_failed' })
            }
          }
        } catch (err) {
          console.error(`[AutomationExecute] Story run threw for automation ${automation.id}:`, err)
          results.push({ automationId: automation.id, ok: false, reason: 'infra_error' })
        }
        continue
      }

      if (!instruction || !workspaceId) {
        const reason = !instruction ? 'no_instruction' : 'no_workspace'
        await noteAdRun(client, automation.id, reason === 'no_instruction' ? POST_NO_INSTRUCTION_MESSAGE : POST_NO_WORKSPACE_MESSAGE)
        results.push({
          automationId: automation.id,
          ok: false,
          reason,
        })
        continue
      }

      // ENG-2094: no House Lens (read before the claim, above) means this post can never write a
      // draft. It is claimed, so it isn't re-selected every minute; pause it and tell the owner once.
      if (postHasNoLens) {
        console.warn(`[AutomationExecute] Pausing automation ${automation.id}: no House Lens`)
        await pauseRefusedAutomation(client, {
          automationId: automation.id,
          ownerUserId: automation.publisher_id,
          name: automation.name,
          message: NO_HOUSE_LENS_MESSAGE,
        })
        results.push({ automationId: automation.id, ok: false, reason: 'no_house_lens' })
        continue
      }

      // Per-item guard: one automation's unexpected throw (a transient pooler error in the runner's
      // pre-flight, etc.) must not abandon every automation queued after it this tick.
      try {
        const outcome = await runWorkspaceAgentTurn({
          workspaceId,
          ownerUserId: automation.publisher_id,
          instruction,
          serviceClient: client,
          automationId: automation.id,
          startedBy: { via: 'schedule' },
          evergreenBeat: isEvergreenBeat(automation.selection_criteria),
          variety: isVariety(automation.selection_criteria),
        })

        // A parked start (needs_reconciliation) rings here. The finish bell sees that row and stays quiet.
        await notifyAutomationOutcome(client, {
          automationId: automation.id,
          ownerUserId: automation.publisher_id,
          automationName: automation.name,
          outcome,
        })
        if (outcome.ok) await countActualRun(client, automation.id, automation.run_count)

        results.push(
          outcome.ok
            ? { automationId: automation.id, ok: true, status: outcome.status }
            : { automationId: automation.id, ok: false, reason: outcome.reason },
        )
      } catch (err) {
        console.error(`[AutomationExecute] Run threw for automation ${automation.id}:`, err)
        results.push({ automationId: automation.id, ok: false, reason: 'infra_error' })
      }
    }

    const successCount = results.filter((r) => r.ok && (r.status === 'queued' || r.status === 'started')).length
    console.log(`[AutomationExecute] Cycle complete: ${successCount}/${results.length} durable turn(s) queued`)

    return NextResponse.json({
      success: true,
      executed: results.length,
      succeeded: successCount,
      results,
    })
  } catch (error) {
    console.error('[AutomationExecute] Fatal error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

async function countActualRun(
  client: Awaited<ReturnType<typeof createServiceClient>>,
  automationId: string,
  runCount: number | null | undefined,
): Promise<void> {
  const { error } = await client
    .from('automations')
    .update({ run_count: (runCount ?? 0) + 1 })
    .eq('id', automationId)
  if (error) console.error(`[AutomationExecute] run count was not saved for ${automationId}:`, error.message)
}
