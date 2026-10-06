/**
 * ENG-1032 — make ONE morning video, in its own server slot, before the card goes out.
 *
 * Andre (5 Oct, ENG-1030): a video posts only after a person watches the FINISHED video. So it is
 * made during morning prep — download, watch and trim, write the headline, brand it, pick the cover,
 * store it — and the card shows the finished reel. Phase 0 measured ~50 s typical, ~80 s worst for
 * one video, so each video gets its own 5-minute slot and there is no video worker.
 *
 * The rules this enforces, each settled on 5 Oct:
 *  - the $2-per-client-per-day cap, from RECORDED costs, checked before any spend;
 *  - a failed download is retried once; a failed watch call is retried once (in `watchReel`);
 *  - a clip with no sound is skipped; a source over 5 minutes (or under 8 s) is skipped;
 *  - credit in the caption only — the reel carries none;
 *  - every cost is named on the row (`cost_refs`) so the cap and the audit read the ledger.
 *
 * A video that cannot be made is `failed` or `skipped` with a plain-English reason the card shows;
 * it is never silently swapped for something else. The item stays pending: confirmation holds it
 * until a person approves the finished video (`decideConfirmation`, ENG-1030).
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { acquireSocialVideo, classifyWatchUrl } from '@/lib/ingest/social-post-media'

import { DEFAULT_REEL_TEMPLATE, type ReelTemplateId } from './brand-reel-layout'
import { probeMedia } from './compose-seventy-thirty'
import { createClipReelContentOutput } from './create-reel-output'
import { loadReelBranding } from './reel-brand'
import { writeReelCopy } from './reel-copy'
import { pickCoverFrame } from './reel-cover'
import { REEL_MAX_SOURCE_SECONDS, REEL_MIN_SOURCE_SECONDS, watchReel, type ReelCostRef } from './reel-watch'
import { STORY_GONE_REASON, claimReel, costRefRows, updateReel, type EditorialReelRow } from './reel-store'
import { renderBrandReel } from './render-brand-reel'
import { deleteStoredReel, storeClipReel, type StoredReel } from './store-reel'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { overVideoBudget, videoSpendForDay, VIDEO_DAILY_CAP_USD } from './video-budget'

/** Vercel Fluid compute at 3009 MB, GB-seconds — the same rate the 70/30 compositor records. */
const COMPOSE_USD_PER_SECOND = 0.0000185 * 3
const GUIDELINES_MAX_CHARS = 3_000

/**
 * The slot is 300 s; this leaves room to record the outcome. A retry is only started while enough of
 * the slot is left for it AND the steps after it — a retry that the slot kills loses the costs it
 * caused and leaves the video stuck "making" (review of ENG-1032).
 */
export const PREPARE_BUDGET_MS = 280_000
/**
 * A download retry starts only when the first attempt failed fast (Phase 0's "fetch failed" came back
 * in seconds): 200 s left covers a second attempt that also fails fast plus watch, copy and compose.
 * A first attempt that hung for its full 75 s actor wait + 90 s download is not retried.
 */
const DOWNLOAD_RETRY_NEEDS_MS = 200_000
/** What has to fit AFTER the watch: one copy attempt (60 s), the compose (~60 s), cover + store (~30 s). */
const AFTER_WATCH_MS = 150_000
/** A watch retry starts only with at least this long for itself on top of what follows it. */
const WATCH_RETRY_MIN_MS = 60_000
/** A copy retry starts only with room for itself (60 s) and the compose, cover and store after it. */
const COPY_RETRY_NEEDS_MS = 150_000

export type PrepareReelOutcome =
  | { status: 'ready'; reelId: string; contentOutputId: string }
  | { status: 'skipped' | 'failed'; reelId: string; reason: string }
  | { status: 'not_claimed'; reelId: string }

interface ItemContext {
  ownerUserId: string
  brandName: string
  template: ReelTemplateId
  /** The story was dropped, or the day paused or cancelled: the video is not worth paying for. */
  storyGone: boolean
}

async function loadItemContext(service: SupabaseClient, reel: EditorialReelRow): Promise<ItemContext> {
  const [{ data: routine }, { data: workspace }, { data: item, error: itemError }] = await Promise.all([
    service.from('daily_plans').select('routine_id, editorial_routines(owner_user_id)').eq('id', reel.plan_id).maybeSingle(),
    service.from('client_workspaces').select('name').eq('id', reel.client_workspace_id).maybeSingle(),
    service.from('daily_plan_items').select('execution_status, decision').eq('id', reel.plan_item_id).maybeSingle(),
  ])
  const owner = (routine as { editorial_routines?: { owner_user_id?: string } | null } | null)?.editorial_routines?.owner_user_id
  if (!owner) throw new Error('the routine behind this video could not be read')
  // A failed read is an error (the video fails honestly and can be retried), never "the story was dropped".
  if (itemError) throw new Error(`the story behind this video could not be read: ${itemError.message}`)
  const story = item as { execution_status?: string; decision?: string | null } | null
  // ENG-1036 sets the brand's chosen template (through the brand-kit resolver, never a direct
  // `brand_kits` read — critical invariant); until then every reel uses template 1.
  return {
    ownerUserId: owner,
    brandName: (workspace as { name?: string } | null)?.name ?? 'this brand',
    template: DEFAULT_REEL_TEMPLATE as ReelTemplateId,
    // `swap` = a backup is standing in for this story, so its video is not wanted either.
    storyGone: !story || story.execution_status === 'cancelled' || story.decision === 'drop' || story.decision === 'swap',
  }
}

export async function prepareReel(
  service: SupabaseClient,
  reelId: string,
  now = new Date(),
  options: { deadlineMs?: number } = {},
): Promise<PrepareReelOutcome> {
  const deadline = options.deadlineMs ?? Date.now() + PREPARE_BUDGET_MS
  const timeLeft = () => deadline - Date.now()
  const reel = await claimReel(service, reelId, now)
  if (!reel) return { status: 'not_claimed', reelId }

  const costRefs: ReelCostRef[] = []
  let stored: StoredReel | null = null
  let ownerUserId: string | null = null
  const finish = async (status: 'skipped' | 'failed', reason: string): Promise<PrepareReelOutcome> => {
    if (stored) await removeStored(service, reel.id, stored)
    await updateReel(service, reel.id, { status, error: reason, cost_refs: costRefRows(costRefs) })
    return { status, reelId: reel.id, reason }
  }
  // Written after every paid step, so a slot that dies part-way leaves the costs it caused on the row
  // for the cap and the audit — never an empty list that reads as $0.
  const saveCosts = () => updateReel(service, reel.id, { cost_refs: costRefRows(costRefs) }).catch(() => undefined)

  let workDir: string | null = null
  try {
    // The cap, from what is already recorded today, BEFORE any spend.
    const spend = await videoSpendForDay(service, reel.client_workspace_id, reel.plan_date)
    if (overVideoBudget(spend)) {
      return finish('skipped', `Today's video budget ($${VIDEO_DAILY_CAP_USD}) for this client is used up.`)
    }
    workDir = await mkdtemp(join(tmpdir(), `reel-${reel.id.slice(0, 8)}-`))

    const context = await loadItemContext(service, reel)
    ownerUserId = context.ownerUserId
    if (context.storyGone) return finish('skipped', STORY_GONE_REASON)
    const sink = { service, workspaceId: reel.client_workspace_id, actorUserId: context.ownerUserId }

    // 1 — the clip. A plain vendor failure is retried once (Phase 0: an Instagram read that failed
    //     and then worked). An `indeterminate` run may still be running and charging, and an
    //     `unavailable` post is private or gone: neither is retried.
    const target = classifyWatchUrl(reel.source_post_url)
    if (!target.ok) return finish('failed', 'That post link could not be read as a video.')
    // A fetch that THROWS (a dataset read after a paid run) still cost a run: counted as unknown.
    const download = async () => {
      const result = await acquireSocialVideo(target, { destDir: workDir!, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink })
        .catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: error instanceof Error ? error.message : String(error) }))
      costRefs.push(apifyRef(result))
      await saveCosts()
      return result
    }
    let acquired = await download()
    if (!acquired.ok && acquired.code === 'vendor_error' && timeLeft() > DOWNLOAD_RETRY_NEEDS_MS) acquired = await download()
    if (!acquired.ok) return finish('failed', 'The video could not be downloaded from the post.')

    // 2 — what the file really is.
    const probed = await probeMedia(acquired.path)
    if (probed.durationSeconds == null || probed.width == null || probed.height == null) {
      return finish('failed', 'The downloaded file could not be read as a video.')
    }
    if (!probed.hasAudio) return finish('skipped', 'This clip has no sound, so it is not used.')
    if (probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return finish('skipped', 'This video is over 5 minutes long, so it is not used.')
    if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS) return finish('skipped', 'This video is too short to make a reel from.')
    await updateReel(service, reel.id, {
      source_seconds: probed.durationSeconds,
      source_width: probed.width,
      source_height: probed.height,
      source_caption: acquired.caption ?? reel.source_caption,
    })

    // 3 — watch and trim. Each attempt's timeout is sized from what is left of the slot, so the
    //     steps after it still fit; with no room for even one honest attempt, the video is stopped
    //     here rather than killed mid-step by the platform.
    if (timeLeft() < AFTER_WATCH_MS + WATCH_RETRY_MIN_MS) return finish('failed', 'Making this video took too long, so it was stopped.')
    const watched = await watchReel({
      service,
      workspaceId: reel.client_workspace_id,
      actorUserId: context.ownerUserId,
      videoPath: acquired.path,
      durationSeconds: probed.durationSeconds,
      bytes: acquired.bytes,
      account: reel.account,
      platform: reel.platform,
      caption: acquired.caption ?? reel.source_caption,
      seedTranscript: acquired.seedTranscript ?? null,
      mayRetry: () => timeLeft() > AFTER_WATCH_MS + WATCH_RETRY_MIN_MS,
      attemptTimeoutMs: () => Math.min(120_000, timeLeft() - AFTER_WATCH_MS),
    })
    costRefs.push(...watched.costRefs)
    await saveCosts()

    // 4 — headline and caption, in the brand's voice, credited in the caption.
    const identity = await loadBrandIdentity(reel.client_workspace_id, service).catch(() => null)
    const copy = await writeReelCopy({
      service,
      workspaceId: reel.client_workspace_id,
      actorUserId: context.ownerUserId,
      brand: {
        brandName: context.brandName,
        voiceBrief: identity?.lensVoiceBrief ?? null,
        guidelines: identity?.guidelines ? identity.guidelines.slice(0, GUIDELINES_MAX_CHARS) : null,
      },
      facts: {
        account: reel.account.replace(/^@+/, ''),
        platform: reel.platform,
        postCaption: acquired.caption ?? reel.source_caption ?? '',
        spokenWords: watched.analysis?.spoken_words ?? '',
        onScreenText: watched.analysis?.on_screen_text ?? '',
        englishTranslation: watched.analysis?.english_translation ?? '',
        storyPoint: watched.analysis?.story_point ?? '',
        language: watched.analysis?.language ?? 'unknown',
        hasOwnHeadline: watched.analysis?.has_own_headline ?? false,
      },
      mayRetry: () => timeLeft() > COPY_RETRY_NEEDS_MS,
    })
    costRefs.push(...copy.costRefs)
    await saveCosts()

    // 5 — the branded reel.
    const branding = await loadReelBranding(service, reel.client_workspace_id)
    const outPath = join(workDir, 'reel.mp4')
    const startedAt = Date.now()
    const rendered = await renderBrandReel({
      clipPath: acquired.path,
      workDir,
      outPath,
      sourceWidth: probed.width,
      sourceHeight: probed.height,
      startSeconds: watched.window.startSeconds,
      durationSeconds: watched.window.endSeconds - watched.window.startSeconds,
      template: context.template,
      branding,
      headline: copy.headline ?? '',
      keepClear: watched.analysis?.keepClear,
    })
    const composeRef = await recordComposeCost(service, {
      workspaceId: reel.client_workspace_id,
      ownerUserId: context.ownerUserId,
      externalId: `${reel.plan_item_id}:reel-compose:${reel.attempts}`,
      seconds: (Date.now() - startedAt) / 1000,
    })
    costRefs.push(composeRef)
    await saveCosts()

    // 6 — the cover: the sharpest frame of the finished reel (ENG-1040).
    const cover = await pickCoverFrame(outPath, rendered.durationSeconds, workDir)

    // 7 — store and record.
    stored = await storeClipReel({
      serviceClient: service,
      ownerUserId: context.ownerUserId,
      reelId: randomUUID(),
      videoPath: rendered.path,
      stillBytes: cover?.png ?? null,
    })
    const created = await createClipReelContentOutput(service, {
      workspaceId: reel.client_workspace_id,
      ownerUserId: context.ownerUserId,
      headline: copy.headline ?? reel.source_caption?.slice(0, 120) ?? 'Video',
      caption: copy.caption,
      // No news sources: a reposted video needs none (no 2-source rule), and the creator is credited
      // in the caption. Its class is therefore `creative`, never a social-only `factual_unverified`.
      sources: [],
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: rendered.durationSeconds,
      // Credit is in the caption only (Andre, 5 Oct): nothing is burned into the video.
      credit: '',
      footage: { source_post_url: reel.source_post_url, owner_handle: reel.account, licence_note: null },
      planItemId: reel.plan_item_id,
      language: 'en',
      ...(cover ? { coverSeconds: cover.seconds } : {}),
      platform: reel.platform,
    })
    if (!created.ok) return finish('failed', 'The finished video could not be saved.')
    // The saved piece now points at the files, so no later failure may delete them.
    const finished = stored
    stored = null

    // The reel is marked ready FIRST and the story linked LAST: a story that points at a video is
    // then always a ready one. A link that fails turns the reel back to failed.
    await updateReel(service, reel.id, {
      status: 'ready',
      error: null,
      window_start: watched.window.startSeconds,
      window_end: watched.window.endSeconds,
      window_reason: watched.window.reason,
      trim_checked: watched.window.trimChecked,
      trim_adjustments: watched.window.adjustments,
      analysis: watched.analysis as unknown as Record<string, unknown> | null,
      headline: copy.headline,
      caption: copy.caption,
      headline_note: copy.headline
        ? (rendered.headlineLeftOut ? headlineNote(rendered.headlineLeftOut) : null)
        : (copy.error ?? null),
      template: context.template,
      layout: { mode: rendered.layout.mode, shape: rendered.layout.shape, position: rendered.layout.headline?.position ?? null, logo: Boolean(rendered.layout.logo) },
      content_output_id: created.contentOutputId,
      video_url: finished.videoUrl,
      cover_url: finished.thumbnailUrl,
      cover_seconds: cover?.seconds ?? null,
      cost_refs: costRefRows(costRefs),
      made_at: new Date().toISOString(),
    })
    const { error: itemError } = await service
      .from('daily_plan_items')
      .update({ content_output_id: created.contentOutputId })
      .eq('id', reel.plan_item_id)
    if (itemError) {
      // The saved video stays (its content row points at it); the reel is failed so nothing offers
      // it for approval.
      return finish('failed', 'The finished video could not be attached to its story.')
    }
    return { status: 'ready', reelId: reel.id, contentOutputId: created.contentOutputId }
  } catch (error) {
    console.error('[prepare-reel] failed', { reelId: reel.id, owner: ownerUserId, error: error instanceof Error ? error.message : String(error) })
    return finish('failed', 'The video could not be made.')
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** One download attempt's cost: its run when it started one, else UNKNOWN — never zero. */
function apifyRef(acquired: object): ReelCostRef {
  const run = acquired as { runId?: string; costUsd?: number | null }
  return { provider: 'apify', externalId: run.runId ?? null, costUsd: run.costUsd ?? null, recorded: Boolean(run.runId) }
}

/** A stored video nothing will point at is deleted; a delete that fails is reported with its paths. */
async function removeStored(service: SupabaseClient, reelId: string, stored: StoredReel): Promise<void> {
  const removed = await deleteStoredReel(service, stored)
  if (removed.ok) return
  await reportOpsAlert(service, {
    kind: 'reel_storage_orphan',
    dedupeKey: reelId,
    message: 'A morning video failed after it was stored, and its files could not be deleted.',
    context: { reelId, paths: removed.paths, reason: removed.reason },
  })
}

function headlineNote(leftOut: 'no_clear_spot' | 'no_room' | 'too_long'): string {
  if (leftOut === 'no_clear_spot') return 'No headline: faces or the video\'s own text fill every spot it could go.'
  if (leftOut === 'too_long') return 'No headline: it was too long to fit without cutting it.'
  return 'No headline: there was no room for it.'
}

async function recordComposeCost(
  service: SupabaseClient,
  row: { workspaceId: string; ownerUserId: string; externalId: string; seconds: number },
): Promise<ReelCostRef> {
  const costUsd = Number((row.seconds * COMPOSE_USD_PER_SECOND).toFixed(6))
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: row.workspaceId,
    actor_user_id: row.ownerUserId,
    provider: 'ffmpeg',
    operation: 'reel_compose',
    cost_usd: costUsd,
    external_id: row.externalId,
  })
  const recorded = !error || error.code === '23505'
  if (!recorded) console.warn('[prepare-reel] compose cost ledger write failed:', error?.message)
  return { provider: 'ffmpeg', externalId: row.externalId, costUsd, recorded }
}
