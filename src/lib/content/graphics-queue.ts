/**
 * The graphics queue worker (ENG-179 U2/U3/U6).
 *
 * ── Why this exists ──
 * A graphic takes ~3m41s. The function ceiling is 300s. Measured 2026-07-26: GPT Image 2 returned
 * its image and the function was killed holding it, twice. A killed function never writes its
 * terminal status, so the `runs` row stayed `generating` and the `agent_tasks` row `executing`, and
 * the chat route's three-concurrent-task cap counts exactly those — three stranded turns pinned a
 * workspace at its ceiling and every later message 429'd. Nothing cleared them without a hand edit.
 *
 * So the render came off the request. `generateContentForRun` now writes the row with its copy and
 * caption and leaves the run at `awaiting_image`; this drains that queue.
 *
 * ── The queue is the `runs` row (KTD1) ──
 * No new table. `ai-video-queue` established the pattern, and `/active-runs`, `useInFlightRunWatcher`
 * and the stranded-work reaper already read `runs.status`; a separate queue table would need all
 * three taught about it.
 *
 * ── The claim is the whole concurrency design (KTD2) ──
 * `update({status: rendering}).eq('id').eq('status', awaiting_image).select().maybeSingle()`, and a
 * null result means ANOTHER worker won — skip, do not render. Two ticks rendering one run is a
 * double image spend, so that one line carries the safety of this file. It is the shape
 * `submit-google-fallback.ts` uses for exactly the same reason.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  attachRenderedInfographic,
  generateInfographicImage,
  InfographicTooLargeError,
  isStorageSizeRejection,
} from '@/lib/content/infographic-image'
import { RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING } from '@/lib/content/graphics-queue-status'
import { sanitizeAdHocReferencePaths } from '@/lib/workspace/workspace-references'
import { readFormatIntent } from '@/lib/content/format-intent'
import { VALID_ASPECT_RATIOS } from '@/lib/wizard/format-config'
import { onContentEdited } from '@/lib/compliance/gate'
import type { InfographicImageMetadata } from '@/types/database'

/**
 * How many runs one tick may claim.
 *
 * A render is bounded at 270s by `generateInfographicImage`'s own deadlines and the route's
 * `maxDuration` is 300, so ONE render per tick is all that provably fits. The cron runs every
 * minute, so a backlog drains at one a minute rather than risking a second render being killed
 * mid-flight — which is the exact failure this queue exists to remove, reintroduced inside it.
 */
export const MAX_GRAPHICS_PER_TICK = 1

/**
 * Render attempts before a graphic is declared dead.
 *
 * Three, because the ladder inside `generateGraphicImage` already retries within one attempt: this
 * budget is for the outages a whole attempt can lose to (a provider 5xx streak, a killed function),
 * not for individual request flakes.
 */
export const MAX_GRAPHIC_ATTEMPTS = 3

export interface GraphicsQueueResult {
  /** Runs whose CAS claim we won and therefore rendered (or tried to). */
  claimed: number
  /** Renders that landed and completed their run. */
  rendered: number
  /** Failed attempts returned to `awaiting_image` with budget left. */
  requeued: number
  /** Runs that spent their budget (or were refused) and are now `failed`. */
  failed: number
  /** Rows another worker had already claimed — the CAS loser path. */
  skipped: number
  /**
   * Rows we claimed and rendered/failed, but whose TERMINAL write did not land.
   *
   * Deliberately not folded into `skipped`: that counter means "someone else owned this row and we
   * correctly did nothing", which is healthy, while this one means the queue is losing writes. A
   * single number covering both would trend as normal while the second cause grew.
   */
  unresolved: number
}

/** The queue bookkeeping we keep on `runs.metadata`. Service-role only: a BEFORE UPDATE trigger
 *  rejects any non-service-role write to `runs.metadata`, so a client cannot forge an attempt count. */
export interface GraphicsQueueMeta {
  attempts: number
  last_error?: string
  /**
   * When THIS render was claimed — the clock the stranded-render sweep measures against.
   *
   * `runs.created_at` cannot serve: a graphic that failed, sat failed for an hour and was then
   * retried by the operator would be older than any sensible window the instant it started
   * rendering, and the reaper would kill it mid-render on its very first tick. That is the
   * expensive failure direction — destroying work someone is waiting for — reached by measuring
   * the wrong thing.
   */
  rendering_started_at?: string
  /**
   * When the run last entered `awaiting_image` — the clock the stranded-queue sweep measures
   * against (ENG-184).
   *
   * Same failure class as `rendering_started_at`: a graphic created hours ago that was retried by
   * the operator re-enters the queue with a fresh stamp, and measuring `created_at` would kill
   * healthy work the moment the cron is merely slow.
   */
  queued_at?: string
  /**
   * When the drain last CLAIMED this run — the reaper's evidence that the queue is being served at
   * all (ENG-184), and the ONE key here that is deliberately STICKY.
   *
   * It exists because `rendering_started_at` cannot answer the question. Every write that ENDS a
   * render rebuilds `graphics_queue` from this whitelist and therefore erases that stamp — the
   * completion write, the terminal failure, and the requeue all drop it. A liveness probe reading it
   * is really asking "is something rendering in this exact instant", which a drain that is alive but
   * between renders answers NO — and renders that fail fast (a provider refusal, an oversized image,
   * a missing storyboard) leave no trace at all. The reaper would then declare a perfectly healthy
   * backlog stranded and fail work an operator is waiting for.
   *
   * So this one survives every transition (see `withQueueMeta`). It records that a claim HAPPENED,
   * not that one is in flight; freshness is the reaper's test, so an old value simply stops counting.
   */
  last_claim_at?: string
}

/**
 * The jsonb filter paths for the queue clocks, spelled ONCE for every module that filters on them.
 *
 * The terminal writes CAS on `QUEUED_AT_PATH` and the reaper's liveness probe filters on
 * `LAST_CLAIM_AT_PATH`, and postgrest-js appends a column string verbatim — so a typo does not error,
 * it silently matches no row and every reap becomes a no-op. Exported so the reaper route and the
 * tests use the same string rather than three copies of it.
 */
export const QUEUED_AT_PATH = 'metadata->graphics_queue->>queued_at'
export const LAST_CLAIM_AT_PATH = 'metadata->graphics_queue->>last_claim_at'

/**
 * The floor for a plausible queue clock, used as a SQL predicate.
 *
 * `->>` extracts ANY non-null jsonb scalar as text, and a jsonb comparison is lexicographic, so a
 * malformed value that sorts below a real ISO stamp (`'0000x'`, a bare number, `false`) would occupy
 * the stalest-first window every tick, be discarded by the JS parse check, and starve the genuine
 * stranded rows behind it — the strand this machinery exists to end, arriving through its own bound.
 * Excluding both ends in SQL means the bounded window is only ever spent on plausible candidates:
 * values below this sort out here, and values above it (anything starting with a letter, since digits
 * sort below letters in ASCII) fail the staleness upper bound.
 */
export const MIN_PLAUSIBLE_QUEUE_CLOCK = '2020-01-01T00:00:00.000Z'

export function readGraphicsQueueMeta(metadata: unknown): GraphicsQueueMeta {
  const m = (metadata ?? {}) as Record<string, unknown>
  const q = (m.graphics_queue ?? {}) as Record<string, unknown>
  const attempts = typeof q.attempts === 'number' && Number.isFinite(q.attempts) ? Math.max(0, Math.floor(q.attempts)) : 0
  const startedAt = typeof q.rendering_started_at === 'string' ? q.rendering_started_at : undefined
  const queuedAt = typeof q.queued_at === 'string' ? q.queued_at : undefined
  const lastClaimAt = typeof q.last_claim_at === 'string' ? q.last_claim_at : undefined
  return {
    attempts,
    ...(startedAt ? { rendering_started_at: startedAt } : {}),
    ...(queuedAt ? { queued_at: queuedAt } : {}),
    ...(lastClaimAt ? { last_claim_at: lastClaimAt } : {}),
  }
}

/**
 * Metadata patch for a run entering `awaiting_image`. Always stamps a fresh `queued_at` so the
 * stranded-queue sweep measures from THIS queue wait, not from when the run was first created.
 */
export function metadataForAwaitingImage(
  metadata: unknown,
  partial: { attempts?: number; last_error?: string } = {},
): Record<string, unknown> {
  const meta = readGraphicsQueueMeta(metadata)
  return withQueueMeta(metadata, {
    attempts: partial.attempts ?? meta.attempts,
    ...(partial.last_error !== undefined
      ? { last_error: partial.last_error }
      : meta.last_error
        ? { last_error: meta.last_error }
        : {}),
    queued_at: new Date().toISOString(),
  })
}

/**
 * Replace `metadata.graphics_queue` with `next`, carrying the sticky claim receipt forward.
 *
 * Everything in `GraphicsQueueMeta` is rebuilt from a whitelist here rather than merged, which is
 * correct for the per-attempt keys — dropping `rendering_started_at` when a run leaves `rendering` is
 * the point, and `graphics-queue.test.ts` asserts it. `last_claim_at` is the exception, and it is
 * enforced HERE rather than at each call site because there are five of them and the next one added
 * would silently erase the reaper's only evidence that the queue is being served.
 */
function withQueueMeta(metadata: unknown, next: GraphicsQueueMeta): Record<string, unknown> {
  const base = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {}
  const carriedClaim = next.last_claim_at ?? readGraphicsQueueMeta(metadata).last_claim_at
  return {
    ...base,
    graphics_queue: { ...next, ...(carriedClaim ? { last_claim_at: carriedClaim } : {}) },
  }
}

/**
 * Drain pending graphics. Safe to run concurrently with itself — every row is taken by CAS.
 *
 * Never throws: one bad run must not stop the tick from draining the next one, and a cron that 500s
 * is a cron nobody notices has stopped working.
 */
/**
 * ENG-624 — cheap existence probe before the wide queue select. Fail open toward work.
 */
export async function hasAwaitingGraphics(client: SupabaseClient): Promise<boolean> {
  const { data, error } = await client
    .from('runs')
    .select('id')
    .eq('status', RUN_STATUS_AWAITING_IMAGE)
    .limit(1)

  if (error) {
    console.error('[graphics-queue] idle probe failed:', error.message)
    return true
  }
  return (data?.length ?? 0) > 0
}

export async function drainGraphicsQueue(client: SupabaseClient): Promise<GraphicsQueueResult> {
  const result: GraphicsQueueResult = { claimed: 0, rendered: 0, requeued: 0, failed: 0, skipped: 0, unresolved: 0 }

  const { data: pending, error } = await client
    .from('runs')
    .select('id, status, metadata, client_workspace_id, automation_id, conversation_id, news_id')
    .eq('status', RUN_STATUS_AWAITING_IMAGE)
    .order('created_at', { ascending: true })
    .limit(MAX_GRAPHICS_PER_TICK)

  if (error) {
    console.error('[graphics-queue] queue read failed:', error.message)
    return result
  }
  if (!pending || pending.length === 0) return result

  for (const claimTarget of pending) {
    const meta = readGraphicsQueueMeta(claimTarget.metadata)
    const attempt = meta.attempts + 1
    const claimMetadata = withQueueMeta(claimTarget.metadata, {
      ...meta,
      rendering_started_at: new Date().toISOString(),
      // The drain's liveness receipt, stamped by the ONE statement that proves the queue is being
      // served. Unlike the line above it, this survives the render's outcome.
      last_claim_at: new Date().toISOString(),
    })
    // Every write BELOW the claim has to build on the claimed metadata, not on the snapshot this
    // iteration read before it. Building on the stale snapshot silently reverted the claim's own
    // bookkeeping — the completion write reinstated a `graphics_queue` with no `last_claim_at`, which
    // erased the reaper's only evidence that this queue is being served at all.
    const row = { ...claimTarget, metadata: claimMetadata as typeof claimTarget.metadata }

    // ── THE CLAIM (KTD2). A null result means a concurrent tick already moved this run out of
    // `awaiting_image`; rendering it anyway would spend a second image on one piece.
    //
    // The claim stamps `rendering_started_at` in the same statement, so the stranded-render sweep
    // measures from when THIS render began rather than from when the run was created (see
    // GraphicsQueueMeta) — one write, no window where the status says rendering and the clock does
    // not exist.
    //
    // The claim is inside its own try because this function's contract is that it NEVER throws: a
    // rejecting claim (a dropped connection, a PostgREST blip) would otherwise escape the try below
    // and 500 the whole cron — the one failure mode "a cron nobody notices has stopped working"
    // describes. A rejection is treated exactly like a lost claim: we did not win this row, so we do
    // not render it.
    let claimed: { id: string } | null = null
    try {
      const { data } = await client
        .from('runs')
        .update({
          status: RUN_STATUS_RENDERING,
          metadata: claimMetadata,
        })
        .eq('id', row.id)
        .eq('status', RUN_STATUS_AWAITING_IMAGE)
        .select('id')
        .maybeSingle()
      claimed = data as { id: string } | null
    } catch (claimError) {
      console.error(
        `[graphics-queue] claim threw for run ${row.id} (treated as a lost claim):`,
        claimError instanceof Error ? claimError.message : claimError,
      )
    }

    if (!claimed) {
      result.skipped++
      continue
    }
    result.claimed++

    let rendered = false
    try {
      await renderClaimedGraphic(client, row.id)
      rendered = true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // Some failures are VERDICTS, not outages, and retrying one spends another paid render to be
      // refused identically. Both known verdicts are terminal on their first occurrence:
      //   - a moderation refusal — the provider ladder already stopped rather than shopping the
      //     prompt onward;
      //   - an image too large for the storage bucket — same prompt, same model, same size.
      // Measured 2026-07-26 on production: an oversized graphic burned all three attempts before
      // failing, which is three image generations bought to learn what attempt one already knew.
      const terminal =
        err instanceof GraphicRefusedError ||
        err instanceof InfographicTooLargeError ||
        attempt >= MAX_GRAPHIC_ATTEMPTS
      if (terminal) {
        // Counted only when the write actually landed — the counter is what the cron logs and what a
        // monitor would trend, so it has to describe rows that really reached a terminal state.
        if (await failGraphicRun(client, row, message, attempt)) result.failed++
        else result.unresolved++
      } else {
        // CAS-confirmed like the terminal write beside it. Unchecked, a lost requeue counted as
        // `requeued` while the row stayed at `rendering` — the card would say "queued" for something
        // no tick can claim, and only the 30-minute sweep would notice.
        const { data: requeued } = await client
          .from('runs')
          .update({
            status: RUN_STATUS_AWAITING_IMAGE,
            metadata: metadataForAwaitingImage(row.metadata, { attempts: attempt, last_error: message.slice(0, 500) }),
          })
          .eq('id', row.id)
          .eq('status', RUN_STATUS_RENDERING)
          .select('id')
          .maybeSingle()
        if (requeued) {
          await patchInfographicMeta(client, row.id, { status: 'pending', attempts: attempt, error: null })
          result.requeued++
        } else {
          result.unresolved++
        }
      }
    }

    if (!rendered) continue

    // The completion write is OUTSIDE the render's try, and checked.
    //
    // Inside it, a rejecting write was caught by the render's own catch and treated as a failed
    // RENDER — so a graphic whose picture had already been attached was put back on the queue and
    // rendered a second time, paying twice for one piece. That is the exact double-spend the CAS
    // claim exists to prevent, arriving through the error handler instead.
    //
    // A lost write is therefore not fatal here: it leaves the row at `rendering` with its image
    // attached, and `resolveStrandedGraphicRun` recognises that state and completes it. The log is
    // how it stops being invisible in the meantime.
    try {
      const { error: completionError } = await client
        .from('runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          metadata: withQueueMeta(row.metadata, { attempts: attempt }),
        })
        .eq('id', row.id)
        .eq('status', RUN_STATUS_RENDERING)
      if (completionError) throw new Error(completionError.message)
      result.rendered++
    } catch (completionError) {
      console.error(
        `[graphics-queue] render landed but the completion write failed for run ${row.id} — the ` +
          `stranded-render sweep will reconcile it:`,
        completionError instanceof Error ? completionError.message : completionError,
      )
      result.unresolved++
    }
  }

  return result
}

/**
 * Review states an arriving picture must return to `draft` (the non-regulated publish gate).
 *
 * `draft` has nothing to void; re-drafting a `published` piece would misreport what is already live.
 * The same list `edit-text/route.ts` uses for the identical gap.
 */
const VOIDABLE_REVIEW_STATES = ['approved', 'pending_review', 'rejected']

/**
 * Return a decided piece to `draft` because its artwork is about to change (or just did).
 *
 * A CONDITIONAL write, never a decision made from a row read earlier: a render takes minutes, and
 * the approval this exists to void is most likely granted DURING those minutes — exactly the window
 * in which an earlier snapshot says `draft` while the row now says `approved`. `.in(...)` makes the
 * database evaluate the predicate against the row as it is at that instant, so a `draft` or
 * `published` row is untouched and no stale read can skip the one case that matters.
 *
 * Best-effort by contract: the caller must not fail an already-rendered graphic over it.
 */
async function voidLegacyApproval(client: SupabaseClient, outputId: string, runId: string): Promise<void> {
  const { error } = await client
    .from('content_outputs')
    .update({ review_status: 'draft' })
    .eq('id', outputId)
    .in('review_status', VOIDABLE_REVIEW_STATES)
  if (error) {
    // Loud, because losing it leaves a piece approved against artwork the approver did not see.
    console.error(`[graphics-queue] failed to void the legacy approval for run ${runId}:`, error.message)
  }
}

/** The provider refused this graphic on content grounds. Retrying cannot change that answer. */
export class GraphicRefusedError extends Error {}

/**
 * What the operator reads when a graphic never got picked up at all (ENG-184).
 *
 * Deliberately NOT `operatorFailureNotice`: every branch of that function is written around a render
 * that was attempted, and reusing it here produced *"the image render failed after 0 attempts"* —
 * a render that never started, reported as one that ran and failed zero times. It also appended
 * `Reason: <the internal cron diagnosis>`, telling a client's operator that our cron may be
 * misconfigured, and then repeated the retry instruction the shared tail already gives.
 *
 * The operational cause is not lost: it stays on `runs.skip_reason` and in the cron's own log, which
 * is where whoever debugs it looks. What reaches a person says only what they can act on.
 */
export function operatorQueueTimeoutNotice(): string {
  return (
    "I couldn't start that graphic — the image queue didn't pick it up in time." +
    '\n\nThe copy and caption are saved in your feed. You can retry the image from the card there, ' +
    'or ask me to try a different angle.'
  )
}

/**
 * What the operator reads in their chat when a graphic gives up.
 *
 * The raw reason is kept on the run and the card for whoever debugs it, but it does not belong in a
 * sentence addressed to a person: the first real production failure told an operator *"The object
 * exceeded the maximum allowed size"*, which names no object, no size and no next step.
 *
 * Known causes get plain English and, where one exists, an action worth taking. Anything unrecognised
 * keeps the raw text — a vague-but-honest message beats a confident wrong one, and an unmapped cause
 * is exactly the case where the detail is worth something.
 */
export function operatorFailureNotice(reason: string, attempt: number): string {
  const tail =
    '\n\nThe copy and caption are saved in your feed. You can retry the image from the card there, ' +
    'or ask me to try a different angle.'
  const tries = `${attempt} attempt${attempt === 1 ? '' : 's'}`
  const lower = reason.toLowerCase()

  if (lower.includes('storage limit') || isStorageSizeRejection(lower)) {
    return (
      "I couldn't produce that graphic — the finished image came out too large to store, even after " +
      'compression. Busy, high-contrast designs (thick outlines, big blocks of saturated colour) run ' +
      'largest. Asking for a simpler, flatter treatment usually fixes it.' +
      tail
    )
  }
  if (lower.includes('content-safety') || lower.includes('declined')) {
    return (
      "I couldn't produce that graphic — the image provider declined it on content-safety grounds. " +
      'Naming real people or describing graphic detail is the usual trigger; rephrasing the brief ' +
      'normally clears it.' +
      tail
    )
  }
  if (lower.includes('deadline') || lower.includes('timeout') || lower.includes('timed out')) {
    return (
      `I couldn't produce that graphic — the image generator ran out of time after ${tries}. ` +
      'That is usually a busy provider rather than anything wrong with your brief, so a retry often ' +
      'just works.' +
      tail
    )
  }
  return (
    `I couldn't produce that graphic — the image render failed after ${tries}.\n\nReason: ${reason}` +
    tail
  )
}

/**
 * Render the picture for a run this worker has ALREADY claimed, and attach it.
 *
 * Rebuilds the render context from the run itself (the same reads `generateContentForRun` did
 * inline), because a background worker has nothing in memory from the turn that queued it.
 */
async function renderClaimedGraphic(client: SupabaseClient, runId: string): Promise<void> {
  const { data: run, error: runError } = await client
    .from('runs')
    .select('id, metadata, client_workspace_id, automation_id, news_id, news!runs_news_id_fkey ( id, title, summary )')
    .eq('id', runId)
    .single()
  if (runError || !run) throw new Error(`Run not found: ${runError?.message || runId}`)

  const { data: storyboardArtifact, error: storyboardError } = await client
    .from('artifacts')
    .select('id, content')
    .eq('run_id', runId)
    .eq('artifact_type', 'storyboard')
    .order('created_at', { ascending: false })
    .limit(1)
    .single()
  if (storyboardError || !storyboardArtifact) throw new Error('Storyboard not found for a queued graphic.')

  const storyboard = storyboardArtifact.content as { graphic_structure?: unknown } | null
  const graphicStructure = storyboard?.graphic_structure
  if (!graphicStructure) throw new Error('Storyboard has no graphic_structure.')

  const { data: output, error: outputError } = await client
    .from('content_outputs')
    .select('id, infographic_image')
    .eq('run_id', runId)
    .eq('is_current', true)
    .maybeSingle()
  if (outputError) throw new Error(`Content output read failed: ${outputError.message}`)
  if (!output) throw new Error('No content_output to attach the graphic to.')

  const existing = (output.infographic_image ?? null) as InfographicImageMetadata | null
  await patchInfographicMeta(client, runId, { status: 'rendering' })

  // #069: aspect ratio from the automation config. Read HERE rather than at queue time — it is only
  // needed by the render, and doing it here keeps one more await off the chat turn.
  let aspectRatio = '9:16'
  if (run.automation_id) {
    const { data: automation } = await client
      .from('automations')
      .select('selection_criteria')
      .eq('id', run.automation_id)
      .single()
    const configuredRatio = (automation?.selection_criteria as { aspect_ratio?: string } | null)?.aspect_ratio
    if (configuredRatio && VALID_ASPECT_RATIOS.includes(configuredRatio)) {
      aspectRatio = configuredRatio
    }
  }

  const news = (Array.isArray(run.news) ? run.news[0] : run.news) as
    | { id?: string; title?: string; summary?: string }
    | null
  const intent = readFormatIntent(run.metadata)

  // Plan 2026-07-22-004 (R9): the ad-hoc chat attachment reaches the infographic too — read back off
  // the run (KTD2) and RE-VALIDATED against the run's own workspace, because `runs.metadata` carries
  // client-supplied history.
  const rendered = await generateInfographicImage({
    graphicStructure: graphicStructure as Parameters<typeof generateInfographicImage>[0]['graphicStructure'],
    newsTitle: news?.title || 'Untitled Article',
    newsSummary: news?.summary || '',
    ratio: aspectRatio,
    clientWorkspaceId: run.client_workspace_id ?? null,
    serviceClient: client,
    uploadClient: client,
    // Extensionless: the encoder picks `.png` or `.jpg` from what actually fits the bucket.
    storagePath: `${runId}/v1`,
    styleGuidance: intent?.description ?? existing?.style_guidance ?? undefined,
    adHocReferences: run.client_workspace_id
      ? sanitizeAdHocReferencePaths(
          (run.metadata as { ad_hoc_references?: unknown } | null)?.ad_hoc_references,
          run.client_workspace_id,
        )
      : undefined,
  })

  if (!rendered.ok) throw new GraphicRefusedError(rendered.message)

  // ENG-185: re-read before the attach. `existing` was read BEFORE the render, which takes minutes,
  // and `attachRenderedInfographic` rebuilds the column from it — including `caption: existing?.caption`.
  // The compliance gate writes that same caption (and its disclaimer block) at submit, so an operator
  // who submits while the picture is still rendering would have the injected disclaimer silently
  // reverted here. The gate re-reads before ITS write for the mirror-image reason; this is the other
  // direction of the same race. `existing` stays the source for the render inputs above, which are
  // what the render was actually performed against.
  const { data: preAttach, error: preAttachError } = await client
    .from('content_outputs')
    .select('infographic_image')
    .eq('id', output.id)
    .maybeSingle()
  if (preAttachError) {
    // Do NOT fail the render over a read blip — the picture is already paid for and attaching it
    // from the stale snapshot is the lesser harm. But say so: this is the one path that silently
    // restores the pre-disclaimer caption, i.e. the exact failure the re-read exists to prevent.
    console.error(
      `[graphics-queue] pre-attach re-read failed for output ${output.id}; attaching from the pre-render snapshot, so a concurrently injected disclaimer may be reverted:`,
      preAttachError.message,
    )
  }
  const currentMeta = ((preAttach?.infographic_image ?? existing) ?? null) as InfographicImageMetadata | null

  const attached = attachRenderedInfographic(currentMeta, rendered, {
    newsId: news?.id || currentMeta?.news_id || '',
    artifactId: storyboardArtifact.id,
    styleGuidance: intent?.description ?? currentMeta?.style_guidance ?? null,
  })

  // The picture arriving AFTER the row is what makes "approved, then the artwork changed" reachable
  // for the first time: before ENG-179 the row did not exist until the image did, so nobody could
  // approve a graphic that had no picture. Now the card is approvable the moment the copy lands
  // (`ContentFeedItem.tsx` offers Approve on a `draft` graphic with no gate on `graphicStatus`), and
  // the image can arrive minutes later.
  //
  // So the void happens on BOTH tracks, right after the attach:
  //   - non-regulated (the majority) → `content_outputs.review_status` back to `draft`, because that
  //     column is the only gate the publish route reads and `onContentEdited` never touches it. This
  //     mirrors `edit-text/route.ts`, where the identical gap was already found and fixed (R11/AE4).
  //   - regulated → `onContentEdited` below, which voids the `compliance_pieces` approval.
  //
  // The non-regulated void BRACKETS the attach — once before, once after — because a kill can land
  // between any two statements and the two orderings fail differently. Voiding only afterwards
  // leaves a kill-after-attach with an approval covering artwork nobody approved, which the publish
  // gate reads straight through. Voiding only beforehand misses an approval granted during the
  // render, the likeliest one of all. Both writes are conditional, so the pair costs one no-op
  // UPDATE on the normal path and the surviving window is a kill between two adjacent statements
  // with no approval change in between — which changes nothing.
  await voidLegacyApproval(client, output.id, runId)

  const { error: attachError } = await client
    .from('content_outputs')
    .update({ infographic_image: attached })
    .eq('id', output.id)
  if (attachError) throw new Error(`Failed to attach the graphic: ${attachError.message}`)

  // The second half of the bracket: an approval granted DURING the render — the likeliest one — did
  // not exist when the pre-attach void ran.
  await voidLegacyApproval(client, output.id, runId)

  // The compliance gate hashes the piece's MEDIA, and the picture arriving after an approval changes
  // exactly that. Voiding the approval is the honest answer — the approver signed off on an artifact
  // that no longer matches — and it is a strict no-op on the fresh draft that is the normal case.
  // Best-effort: the publish guard is fail-closed, so a blip leaves the piece unpublishable, never
  // wrongly publishable, and failing an already-rendered graphic over it is the worse outcome.
  try {
    await onContentEdited(client, output.id, null)
  } catch (gateError) {
    console.error(
      `[graphics-queue] compliance re-check failed for output ${output.id} (non-fatal):`,
      gateError instanceof Error ? gateError.message : gateError,
    )
  }
}

/**
 * Terminal failure: record the reason on the run and on the card, and tell the conversation that
 * asked for it (R7/R8, KTD7).
 *
 * The turn is long over by now, so the WORKER posts the chat message — `runs.conversation_id` is the
 * thread, and `agent_messages` is the same table the agent loop writes to.
 */
export async function failGraphicRun(
  client: SupabaseClient,
  row: { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
  message: string,
  attempt: number,
): Promise<boolean> {
  const reason = message.slice(0, 500)
  // CHECKED and CAS-confirmed, because everything below it is only correct if this write landed.
  // Unchecked, a failed run-update still patched the card to `failed` — and then the operator's
  // Retry, whose CAS is `failed → awaiting_image` on `runs.status`, silently no-ops against a row
  // that never left `rendering`. The button would appear to work and nothing would ever render.
  const { data: failed, error: failError } = await client
    .from('runs')
    .update({
      status: 'failed',
      skip_reason: `Graphic render failed: ${reason}`,
      metadata: withQueueMeta(row.metadata, { attempts: attempt, last_error: reason }),
    })
    .eq('id', row.id)
    .eq('status', RUN_STATUS_RENDERING)
    .select('id')
    .maybeSingle()

  if (failError) {
    console.error(`[graphics-queue] terminal-failure write failed for run ${row.id}:`, failError.message)
    return false
  }
  // Another writer (the stranded-render sweep, or a worker that finished in the same instant) already
  // moved this run out of `rendering`. Whoever won owns the card and the notice; a second one here
  // would overwrite a `completed` card with `failed` and post a duplicate message.
  if (!failed) return false

  await patchInfographicMeta(client, row.id, { status: 'failed', error: reason, attempts: attempt })

  // R5/R11 — CREDITS. Measured 2026-07-26: the pipeline formats (text, carousel, audio, image) are
  // NOT charged anywhere. `deduct_credits` is called by the AI-video, avatar, story-studio, reel,
  // ai-images and agent read/watch paths — never by `generateContentForRun`, `routeByFormat` or the
  // infographic renderer, whose only mentions of it are comments about OTHER callers' billing. So a
  // graphic that never renders has nothing to refund, and this failure path deliberately performs no
  // refund rather than calling a helper that would be dead code. The `credits (U3 / R5, R11)` block
  // in `graphics-queue.test.ts` pins that: if a charge is ever added to this path, the guard turns
  // red and the refund must be written with it.

  // ONE message per failed run, never one per section (a graphic is a single piece).
  await postGraphicFailureNotice(client, row, operatorFailureNotice(reason, attempt), attempt)

  return true
}

/**
 * Tell the conversation that asked for a graphic that it will not be arriving — the ONE writer of that
 * message, for both terminal paths.
 *
 * The cross-tenant check below is why this is shared rather than copied. `runs.conversation_id` is
 * server-set at INSERT, but unlike `client_workspace_id` and `metadata` it is NOT covered by the
 * `runs_block_workspace_reanchor` trigger, so an authenticated client can UPDATE it under
 * `runs_update_own`. Without the check, repointing it at another tenant's thread would make this
 * worker post attacker-influenced text into that thread — a service-role write, so RLS does not stop
 * it. A guard that decides whether a write crosses a tenancy boundary must exist once and be CALLED,
 * not mirrored per caller: the second copy is the one that later drifts.
 *
 * Never throws and never blocks the terminal write: the failed card in the feed is the primary
 * surface, and losing the chat notice is strictly better than leaving the run stuck mid-failure.
 */
async function postGraphicFailureNotice(
  client: SupabaseClient,
  row: { id: string; conversation_id?: string | null; client_workspace_id?: string | null },
  content: string,
  attempt: number,
): Promise<void> {
  if (!row.conversation_id || !row.client_workspace_id) return

  const { data: conversation } = await client
    .from('agent_conversations')
    .select('id')
    .eq('id', row.conversation_id)
    .eq('workspace_id', row.client_workspace_id)
    .maybeSingle()

  if (!conversation) {
    console.error(
      `[graphics-queue] skipped the failure notice for run ${row.id}: conversation ` +
        `${row.conversation_id} does not belong to workspace ${row.client_workspace_id}`,
    )
    return
  }

  const { error: messageError } = await client.from('agent_messages').insert({
    conversation_id: row.conversation_id,
    workspace_id: row.client_workspace_id,
    role: 'agent',
    message_type: 'text',
    content,
    metadata: { graphics_queue: { run_id: row.id, attempts: attempt } },
  })
  if (messageError) {
    console.error(`[graphics-queue] failure notice insert failed for run ${row.id}:`, messageError.message)
  }
}

/**
 * Resolve a graphic run the stranded-render sweep found parked in `rendering` (ENG-179 KTD4).
 *
 * This lives HERE, beside `failGraphicRun`, because the reaper and the worker are two writers of the
 * same terminal states and the review that caught this found them already disagreeing: the reaper
 * flipped `runs.status` alone, while every surface the operator actually looks at — the feed card,
 * the detail panel, the Retry button — reads `content_outputs.infographic_image.status`. A reaped
 * graphic therefore showed a permanent "Image queued…" spinner with no way to retry it, which is the
 * stranded-work class this whole change exists to remove, reintroduced inside its own safety net.
 * One writer, called by both, is what stops that recurring.
 *
 * It also answers a question the reaper cannot: whether the picture ALREADY LANDED. A render whose
 * image was attached but whose completion write was lost is not a failure — telling that operator to
 * pay for a re-render of work sitting in their feed is the expensive direction.
 */
export async function resolveStrandedGraphicRun(
  client: SupabaseClient,
  row: { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
  reason: string,
): Promise<'completed' | 'failed' | 'requeued' | 'skipped'> {
  const { data: output } = await client
    .from('content_outputs')
    .select('id, infographic_image')
    .eq('run_id', row.id)
    .eq('is_current', true)
    .maybeSingle()

  const image = (output?.infographic_image ?? null) as InfographicImageMetadata | null

  if (image?.image_url) {
    // The picture is there; only the status write was lost. Complete it, CAS'd on `rendering` so a
    // worker finishing in this same instant is never overwritten.
    const { data: completed } = await client
      .from('runs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', RUN_STATUS_RENDERING)
      .select('id')
      .maybeSingle()
    if (!completed) return 'skipped'
    if (image.status !== 'completed') {
      await patchInfographicMeta(client, row.id, { status: 'completed', error: null })
    }
    // Deliberately NO approval void here, and the asymmetry with the attach path is the point.
    //
    // Repeating it looked like cheap insurance against a worker killed between attaching the picture
    // and voiding — but the two windows are nothing alike. That gap is one statement wide. This
    // reconciliation runs up to 30 minutes after the artwork became visible, and in that time an
    // operator can legitimately look at the finished graphic and approve it. Voiding here would throw
    // that approval away and send them back to a piece they had already signed off, with no
    // explanation — reverting a decision made ABOUT the current artwork, which is the exact thing the
    // void exists to prevent, inverted. A rare stale approval is the cheaper failure.
    return 'completed'
  }

  // A killed function is EXACTLY what the attempt budget is for — it is the only failure this sweep
  // ever sees, and `MAX_GRAPHIC_ATTEMPTS`' own doc names it. Failing on the first kill spent all three
  // attempts on one unlucky tick and made the operator re-enqueue by hand; the drain loop would have
  // requeued the same failure. Same terminality test, so the two paths agree about how many tries a
  // graphic gets.
  const meta = readGraphicsQueueMeta(row.metadata)
  const attempt = meta.attempts + 1

  if (attempt < MAX_GRAPHIC_ATTEMPTS) {
    const { data: requeued } = await client
      .from('runs')
      .update({
        status: RUN_STATUS_AWAITING_IMAGE,
        metadata: metadataForAwaitingImage(row.metadata, { attempts: attempt, last_error: reason.slice(0, 500) }),
      })
      .eq('id', row.id)
      .eq('status', RUN_STATUS_RENDERING)
      .select('id')
      .maybeSingle()
    if (!requeued) return 'skipped'
    await patchInfographicMeta(client, row.id, { status: 'pending', attempts: attempt, error: null })
    return 'requeued'
  }

  const failed = await failGraphicRun(client, row, reason, attempt)
  return failed ? 'failed' : 'skipped'
}

/**
 * Resolve a graphic run the stranded-queue sweep found parked in `awaiting_image` (ENG-184).
 *
 * A disabled or misconfigured graphics cron leaves rows here forever and blocks automation's
 * in-progress guard. The terminal write belongs here beside `resolveStrandedGraphicRun` for the
 * same reason: one writer for both `runs.status` and the card's `infographic_image.status`.
 *
 * `observedQueuedAt` is the stamp the SWEEP read, and both terminal writes CAS on it as well as on
 * the status. Status alone is not enough: a drain tick can claim this row, fail fast and requeue it
 * with a FRESH `queued_at` between the sweep's read and its write, which lands the row back in
 * `awaiting_image` where a status-only CAS still matches — failing live retry work on the strength of
 * a clock that no longer exists. A jsonb path is a valid PostgREST filter key (postgrest-js appends
 * the column string verbatim), so the stale-snapshot case simply matches no row and returns
 * `'skipped'`.
 */
export async function resolveStrandedQueuedGraphicRun(
  client: SupabaseClient,
  row: { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
  observedQueuedAt: string,
  reason: string,
): Promise<'completed' | 'failed' | 'skipped' | 'unresolved'> {
  const { data: output } = await client
    .from('content_outputs')
    .select('id, infographic_image')
    .eq('run_id', row.id)
    .eq('is_current', true)
    .maybeSingle()

  const image = (output?.infographic_image ?? null) as InfographicImageMetadata | null
  const meta = readGraphicsQueueMeta(row.metadata)

  // `image_url` alone does not mean THIS attempt's picture is the answer. A `pending` card can carry a
  // URL two ways, and they want opposite outcomes:
  //
  //   - an OPERATOR RETRY (`requeueGraphicRun`) sets `pending` while leaving the previous render's URL
  //     in place. Completing on the URL alone answers a retry with the old artwork, counts it a
  //     success, and — since the Retry CAS requires `failed` — leaves no Retry button at all.
  //   - a WORKER REQUEUE after a successful attach (the attach landed, a post-attach write rejected)
  //     also shows `pending` with a URL, and that picture is real.
  //
  // Nothing on the card distinguishes them: `attempts` was tried and does not, because an operator
  // retry that the drain has already claimed and fast-fail-requeued arrives here with `attempts` at 1,
  // exactly like the second case. So `pending` decides, and the tie breaks toward the CHEAPER mistake:
  // failing a piece whose picture exists is visible and recoverable (the operator sees `failed`, the
  // copy is untouched, Retry works, at worst one wasted render), while completing a superseded retry is
  // a silent wrong answer with the recovery path removed. An ABSENT status still counts as landed — the
  // type documents it as the legacy-completed shape.
  const imageLanded = Boolean(image?.image_url) && image?.status !== 'pending'

  if (imageLanded) {
    const { data: completed, error: completeError } = await client
      .from('runs')
      .update({ status: 'completed', completed_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', RUN_STATUS_AWAITING_IMAGE)
      .eq(QUEUED_AT_PATH, observedQueuedAt)
      .select('id')
      .maybeSingle()
    // A rejected write and a lost CAS are different faults and must not share a counter: one means
    // another writer won the row (routine), the other means our own write is failing (not routine).
    if (completeError) {
      console.error(`[graphics-queue] queued-completion write failed for run ${row.id}:`, completeError.message)
      return 'unresolved'
    }
    if (!completed) return 'skipped'
    if (image?.status !== 'completed') {
      await patchInfographicMeta(client, row.id, { status: 'completed', error: null })
    }
    return 'completed'
  }

  return failQueuedGraphicRun(client, row, reason, meta.attempts, observedQueuedAt)
}

/** Terminal failure for a graphic stranded in `awaiting_image` — CAS'd on that status, not `rendering`. */
async function failQueuedGraphicRun(
  client: SupabaseClient,
  row: { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
  message: string,
  attempt: number,
  observedQueuedAt: string,
): Promise<'failed' | 'skipped' | 'unresolved'> {
  const reason = message.slice(0, 500)
  const { data: failed, error: failError } = await client
    .from('runs')
    .update({
      status: 'failed',
      // NOT "Graphic render failed" — nothing rendered. Mission Control shows `skip_reason` verbatim,
      // and a render that never started must not be reported as one that ran and failed.
      skip_reason: `Graphic never rendered: ${reason}`,
      metadata: withQueueMeta(row.metadata, { attempts: attempt, last_error: reason }),
    })
    .eq('id', row.id)
    .eq('status', RUN_STATUS_AWAITING_IMAGE)
    .eq(QUEUED_AT_PATH, observedQueuedAt)
    .select('id')
    .maybeSingle()

  if (failError) {
    console.error(`[graphics-queue] queued-terminal-failure write failed for run ${row.id}:`, failError.message)
    return 'unresolved'
  }
  if (!failed) return 'skipped'

  await patchInfographicMeta(client, row.id, { status: 'failed', error: reason, attempts: attempt })

  // Same one writer as the render-failure path, so the cross-tenant conversation check exists once.
  // Only the COPY differs here: nothing rendered, so the render-attempt framing would be a lie.
  await postGraphicFailureNotice(client, row, operatorQueueTimeoutNotice(), attempt)

  return 'failed'
}

/**
 * Patch the render-lifecycle fields on the row's `infographic_image` WITHOUT touching the caption.
 *
 * Read-modify-write rather than a blind overwrite, because the caption was written by a different
 * process minutes earlier and is the one field on this jsonb that cannot be recomputed here.
 */
async function patchInfographicMeta(
  client: SupabaseClient,
  runId: string,
  patch: Partial<InfographicImageMetadata>,
): Promise<void> {
  const { data: output } = await client
    .from('content_outputs')
    .select('id, infographic_image')
    .eq('run_id', runId)
    .eq('is_current', true)
    .maybeSingle()
  if (!output) return
  const existing = (output.infographic_image ?? {}) as InfographicImageMetadata
  const { error } = await client
    .from('content_outputs')
    .update({ infographic_image: { ...existing, ...patch } })
    .eq('id', output.id)
  if (error) console.error(`[graphics-queue] infographic_image patch failed for run ${runId}:`, error.message)
}

/**
 * Re-enqueue a failed graphic (R11 / AE6).
 *
 * The CAS on `failed` is what makes a double-click ONE new render: the second call finds the run
 * already back at `awaiting_image` and returns `requeued: false`. The attempt budget resets, because
 * a retry is new work the operator asked for, not a continuation of the exhausted one.
 */
export async function requeueGraphicRun(
  client: SupabaseClient,
  runId: string,
): Promise<{ requeued: boolean }> {
  const { data: run } = await client.from('runs').select('id, metadata, status').eq('id', runId).maybeSingle()
  if (!run) return { requeued: false }

  const { data: claimed } = await client
    .from('runs')
    .update({
      status: RUN_STATUS_AWAITING_IMAGE,
      skip_reason: null,
      completed_at: null,
      metadata: metadataForAwaitingImage(run.metadata, { attempts: 0 }),
    })
    .eq('id', runId)
    .eq('status', 'failed')
    .select('id')
    .maybeSingle()

  if (!claimed) return { requeued: false }

  await patchInfographicMeta(client, runId, { status: 'pending', error: null, attempts: 0 })
  return { requeued: true }
}
