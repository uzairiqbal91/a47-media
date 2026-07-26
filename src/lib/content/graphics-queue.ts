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
}

export function readGraphicsQueueMeta(metadata: unknown): GraphicsQueueMeta {
  const m = (metadata ?? {}) as Record<string, unknown>
  const q = (m.graphics_queue ?? {}) as Record<string, unknown>
  const attempts = typeof q.attempts === 'number' && Number.isFinite(q.attempts) ? Math.max(0, Math.floor(q.attempts)) : 0
  const startedAt = typeof q.rendering_started_at === 'string' ? q.rendering_started_at : undefined
  return { attempts, ...(startedAt ? { rendering_started_at: startedAt } : {}) }
}

function withQueueMeta(metadata: unknown, next: GraphicsQueueMeta): Record<string, unknown> {
  const base = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>) : {}
  return { ...base, graphics_queue: next }
}

/**
 * Drain pending graphics. Safe to run concurrently with itself — every row is taken by CAS.
 *
 * Never throws: one bad run must not stop the tick from draining the next one, and a cron that 500s
 * is a cron nobody notices has stopped working.
 */
export async function drainGraphicsQueue(client: SupabaseClient): Promise<GraphicsQueueResult> {
  const result: GraphicsQueueResult = { claimed: 0, rendered: 0, requeued: 0, failed: 0, skipped: 0 }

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

  for (const row of pending) {
    const meta = readGraphicsQueueMeta(row.metadata)
    const attempt = meta.attempts + 1

    // ── THE CLAIM (KTD2). A null result means a concurrent tick already moved this run out of
    // `awaiting_image`; rendering it anyway would spend a second image on one piece.
    //
    // The claim stamps `rendering_started_at` in the same statement, so the stranded-render sweep
    // measures from when THIS render began rather than from when the run was created (see
    // GraphicsQueueMeta) — one write, no window where the status says rendering and the clock does
    // not exist.
    const { data: claimed } = await client
      .from('runs')
      .update({
        status: RUN_STATUS_RENDERING,
        metadata: withQueueMeta(row.metadata, { ...meta, rendering_started_at: new Date().toISOString() }),
      })
      .eq('id', row.id)
      .eq('status', RUN_STATUS_AWAITING_IMAGE)
      .select('id')
      .maybeSingle()

    if (!claimed) {
      result.skipped++
      continue
    }
    result.claimed++

    try {
      await renderClaimedGraphic(client, row.id)
      await client
        .from('runs')
        .update({
          status: 'completed',
          completed_at: new Date().toISOString(),
          metadata: withQueueMeta(row.metadata, { attempts: attempt }),
        })
        .eq('id', row.id)
        .eq('status', RUN_STATUS_RENDERING)
      result.rendered++
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // A moderation refusal is a VERDICT, not an outage: the provider ladder already stopped rather
      // than shopping the prompt onward, so retrying it just spends the budget to be refused twice
      // more. Terminal on the first occurrence.
      const terminal = err instanceof GraphicRefusedError || attempt >= MAX_GRAPHIC_ATTEMPTS
      if (terminal) {
        await failGraphicRun(client, row, message, attempt)
        result.failed++
      } else {
        await client
          .from('runs')
          .update({
            status: RUN_STATUS_AWAITING_IMAGE,
            metadata: withQueueMeta(row.metadata, { attempts: attempt, last_error: message.slice(0, 500) }),
          })
          .eq('id', row.id)
          .eq('status', RUN_STATUS_RENDERING)
        await patchInfographicMeta(client, row.id, { status: 'pending', attempts: attempt, error: null })
        result.requeued++
      }
    }
  }

  return result
}

/** The provider refused this graphic on content grounds. Retrying cannot change that answer. */
export class GraphicRefusedError extends Error {}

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
    storagePath: `${runId}/v1.png`,
    styleGuidance: intent?.description ?? existing?.style_guidance ?? undefined,
    adHocReferences: run.client_workspace_id
      ? sanitizeAdHocReferencePaths(
          (run.metadata as { ad_hoc_references?: unknown } | null)?.ad_hoc_references,
          run.client_workspace_id,
        )
      : undefined,
  })

  if (!rendered.ok) throw new GraphicRefusedError(rendered.message)

  const attached = attachRenderedInfographic(existing, rendered, {
    newsId: news?.id || existing?.news_id || '',
    artifactId: storyboardArtifact.id,
    styleGuidance: intent?.description ?? existing?.style_guidance ?? null,
  })

  const { error: attachError } = await client
    .from('content_outputs')
    .update({ infographic_image: attached })
    .eq('id', output.id)
  if (attachError) throw new Error(`Failed to attach the graphic: ${attachError.message}`)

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
async function failGraphicRun(
  client: SupabaseClient,
  row: { id: string; metadata: unknown; conversation_id?: string | null; client_workspace_id?: string | null },
  message: string,
  attempt: number,
): Promise<void> {
  const reason = message.slice(0, 500)
  await client
    .from('runs')
    .update({
      status: 'failed',
      skip_reason: `Graphic render failed: ${reason}`,
      metadata: withQueueMeta(row.metadata, { attempts: attempt, last_error: reason }),
    })
    .eq('id', row.id)
    .eq('status', RUN_STATUS_RENDERING)

  await patchInfographicMeta(client, row.id, { status: 'failed', error: reason, attempts: attempt })

  // R5/R11 — CREDITS. Measured 2026-07-26: the pipeline formats (text, carousel, audio, image) are
  // NOT charged anywhere. `deduct_credits` is called by the AI-video, avatar, story-studio, reel,
  // ai-images and agent read/watch paths — never by `generateContentForRun`, `routeByFormat` or the
  // infographic renderer, whose only mentions of it are comments about OTHER callers' billing. So a
  // graphic that never renders has nothing to refund, and this failure path deliberately performs no
  // refund rather than calling a helper that would be dead code. `graphics-queue-billing.test.ts`
  // pins that: if a charge is ever added to this path, the guard turns red and the refund must be
  // written with it.

  // ONE message per failed run, never one per section (a graphic is a single piece).
  if (row.conversation_id && row.client_workspace_id) {
    const { error: messageError } = await client.from('agent_messages').insert({
      conversation_id: row.conversation_id,
      workspace_id: row.client_workspace_id,
      role: 'agent',
      message_type: 'text',
      content:
        `I couldn't produce that graphic — the image render failed after ${attempt} attempt${attempt === 1 ? '' : 's'}. ` +
        `Reason: ${reason}\n\nThe copy and caption are saved in your feed; you can retry the image from the card there, or ask me to try a different angle.`,
      metadata: { graphics_queue: { run_id: row.id, attempts: attempt } },
    })
    if (messageError) {
      // Never fatal: the failed card in the feed is the primary surface, and losing the chat notice
      // is strictly better than leaving the run stuck mid-failure.
      console.error(`[graphics-queue] failure notice insert failed for run ${row.id}:`, messageError.message)
    }
  }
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
      metadata: withQueueMeta(run.metadata, { attempts: 0 }),
    })
    .eq('id', runId)
    .eq('status', 'failed')
    .select('id')
    .maybeSingle()

  if (!claimed) return { requeued: false }

  await patchInfographicMeta(client, runId, { status: 'pending', error: null, attempts: 0 })
  return { requeued: true }
}
