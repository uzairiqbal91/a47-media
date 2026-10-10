/**
 * ENG-1171 — watch ONE contender for the morning's videos, in its own server slot, and judge it
 * against the brand on what it shows.
 *
 * The same steps a reel starts with (download, check, keep, watch), so the chosen ones are made
 * without paying for any of it twice: the kept download, the watch's reading and its trim are on the
 * candidate row, and `prepareReel` reads them. The watch call carries the brand-fit brief
 * (`brand-fit.ts`) — one video upload answers both "where is the best 15–60 s" and "does this belong
 * on this brand".
 *
 * Not charged to the client's usage: only a MADE reel is (4 cents, `prepareReel`). Every vendor cost
 * is recorded and named on the row, and counts toward the $2-per-client-per-day video cap.
 *
 * Fails closed: a clip that could not be watched, or whose brand verdict is missing, is never a fit.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { isApifyQuotaError, reportApifyQuotaExhausted } from '@/lib/ops/apify-quota'
import { deleteVideoFromStorage, type StorageProvider } from '@/lib/storage/upload-video'

import { candidateCostRows, claimCandidate, getHunt, updateCandidate, type CandidateStatus, type VideoCandidateRow } from './candidate-store'
import { findCleanCopy, planAroundClutter, type CleanPlan } from './clean-copy'
import { probeMedia } from './compose-seventy-thirty'
import { PREPARE_BUDGET_MS, apifyRef, downloadFailureSentence, keepSource } from './prepare-reel'
import { REEL_MAX_SOURCE_SECONDS, REEL_MIN_SOURCE_SECONDS, watchReel, type ReelCostRef } from './reel-watch'

import { overVideoBudget, videoSpendForDay, VIDEO_DAILY_CAP_USD } from './video-budget'
import { checkOverlayText, mergeClutter } from './overlay-text-check'

/** What has to fit after the download: the watch (≤120 s) and the writes. */
const AFTER_DOWNLOAD_MS = 140_000
const DOWNLOAD_RETRY_NEEDS_MS = 200_000
const WATCH_RETRY_MIN_MS = 60_000
/** Re-watching a clean copy for its own trim needs this much. */
const REWATCH_NEEDS_MS = 60_000
/** ENG-1201 — the overlay check (three frames, one call) and the steps after it. */
const OVERLAY_CHECK_NEEDS_MS = 90_000

export const NOT_JUDGED_REASON = 'We could not judge whether this video fits the brand, so it is not used.'

export type VetOutcome =
  | { status: Extract<CandidateStatus, 'fit' | 'unfit' | 'failed' | 'skipped'>; candidateId: string; planId: string; reason: string | null }
  | { status: 'not_claimed'; candidateId: string }

export async function vetCandidate(
  service: SupabaseClient,
  candidateId: string,
  now = new Date(),
  options: { deadlineMs?: number } = {},
): Promise<VetOutcome> {
  const deadline = options.deadlineMs ?? Date.now() + PREPARE_BUDGET_MS
  const timeLeft = () => deadline - Date.now()
  const candidate = await claimCandidate(service, candidateId, now)
  if (!candidate) return { status: 'not_claimed', candidateId }

  const costRefs: ReelCostRef[] = []
  let kept: { source_storage_path: string; source_storage_provider: string; source_video_url: string } | null = null
  const saveCosts = () => updateCandidate(service, candidate.id, { cost_refs: candidateCostRows(costRefs) }).catch(() => false)
  const finish = async (status: 'unfit' | 'failed' | 'skipped', reason: string): Promise<VetOutcome> => {
    // A download nobody will use is not kept.
    if (kept) await deleteVideoFromStorage(kept.source_storage_path, kept.source_storage_provider as StorageProvider, service).catch(() => undefined)
    await updateCandidate(service, candidate.id, {
      status,
      reason,
      cost_refs: candidateCostRows(costRefs),
      source_storage_path: null,
      source_storage_provider: null,
      source_video_url: null,
      watched_at: new Date().toISOString(),
    }, 'watching')
    return { status, candidateId: candidate.id, planId: candidate.plan_id, reason }
  }

  let workDir: string | null = null
  try {
    const hunt = await getHunt(service, candidate.plan_id)
    if (!hunt || hunt.stage !== 'watching') return finish('skipped', 'Today\'s videos were already chosen.')
    if (overVideoBudget(await videoSpendForDay(service, candidate.client_workspace_id, candidate.plan_date))) {
      return finish('skipped', `Today's video budget ($${VIDEO_DAILY_CAP_USD}) for this client is used up.`)
    }

    const target = classifyReelSourceUrl(candidate.post_url)
    if (!target.ok || target.platform === 'youtube') return finish('failed', 'That post link could not be read as a video.')
    workDir = await mkdtemp(join(tmpdir(), `vet-${candidate.id.slice(0, 8)}-`))
    const sink = { service, workspaceId: candidate.client_workspace_id, actorUserId: hunt.brief.ownerUserId }

    // 1 — the clip. A plain vendor failure is retried once, as a reel's is.
    const download = async () => {
      const result = await acquireSocialVideo(target, { destDir: workDir!, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink })
        .catch((error: unknown) => ({ ok: false as const, code: 'indeterminate' as const, reason: error instanceof Error ? error.message : String(error) }))
      // An X download is free (no vendor run): nothing to count, and never an unknown.
      if (target.platform !== 'x') costRefs.push(apifyRef(result))
      await saveCosts()
      return result
    }
    let acquired = await download()
    if (!acquired.ok && acquired.code === 'vendor_error' && timeLeft() > DOWNLOAD_RETRY_NEEDS_MS) acquired = await download()
    if (!acquired.ok) {
      if (isApifyQuotaError(acquired.reason)) await reportApifyQuotaExhausted(service, acquired.reason)
      return finish('failed', downloadFailureSentence(acquired.code, acquired.reason))
    }

    // 2 — what the file really is.
    const probed = await probeMedia(acquired.path)
    if (probed.durationSeconds == null || probed.width == null || probed.height == null) {
      return finish('failed', 'The downloaded file could not be read as a video.')
    }
    if (!probed.hasAudio) return finish('skipped', 'This clip has no sound, so it is not used.')
    if (probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return finish('skipped', 'This video is over 5 minutes long, so it is not used.')
    if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS) return finish('skipped', 'This video is too short to make a reel from.')

    // 3 — kept, so the reel is made from it without a second download.
    kept = await keepSource(service, hunt.brief.ownerUserId, `vet-src-${candidate.id}-${randomUUID()}`, acquired.path)
    // On the row at once, so a slot that dies from here on leaves a file the sweep can find and delete.
    if (kept) await updateCandidate(service, candidate.id, kept, 'watching').catch(() => false)

    // 4 — watch: the trim, and the brand verdict.
    if (timeLeft() < AFTER_DOWNLOAD_MS) return finish('failed', 'Watching this video took too long, so it was stopped.')
    const watched = await watchReel({
      service,
      workspaceId: candidate.client_workspace_id,
      actorUserId: hunt.brief.ownerUserId,
      videoPath: acquired.path,
      durationSeconds: probed.durationSeconds,
      bytes: acquired.bytes,
      account: candidate.account,
      platform: candidate.platform,
      caption: acquired.caption ?? candidate.caption,
      seedTranscript: acquired.seedTranscript ?? null,
      brandFit: hunt.brief.brandFit,
      mayRetry: () => timeLeft() > WATCH_RETRY_MIN_MS + 20_000,
      attemptTimeoutMs: () => Math.min(120_000, timeLeft() - 20_000),
    })
    costRefs.push(...watched.costRefs)
    await saveCosts()
    // ENG-1229 — the watch's times ran past the clip's end even after a re-ask: no trim to trust.
    if (watched.held) return finish('skipped', watched.held)
    if (!watched.analysis) return finish('failed', 'The video could not be watched, so it is not used.')
    const fit = watched.fit ?? null
    if (!fit) return finish('failed', NOT_JUDGED_REASON)

    const status: 'fit' | 'unfit' = fit.fits ? 'fit' : 'unfit'
    if (status === 'unfit') return finish('unfit', fit.reason)

    // 5 — ENG-1173: always the cleanest copy. A fit with clutter in its window is searched for on X
    //     and TikTok; a clean copy of the same footage replaces it (credited to the ORIGINAL creator);
    //     otherwise its clutter is cropped off or cut, or the clip is dropped with the reason.
    let window = watched.window
    let analysis: Record<string, unknown> = { ...watched.analysis }
    let facts = { seconds: probed.durationSeconds, width: probed.width, height: probed.height, caption: acquired.caption ?? candidate.caption }
    // ENG-1201 — a stricter second look at three frames for text an editor added (the watch can miss
    // a creator's caption); what it finds joins the clutter the plan below crops off or drops for.
    const clutter = timeLeft() > OVERLAY_CHECK_NEEDS_MS
      ? mergeClutter(watched.analysis.clutter ?? [], await checkOverlayText({ service, workspaceId: candidate.client_workspace_id, actorUserId: hunt.brief.ownerUserId, videoPath: acquired.path, window, workDir: workDir!, costRefs, account: candidate.account }))
      : watched.analysis.clutter ?? []
    analysis.clutter = clutter
    let plan: CleanPlan = planAroundClutter(clutter, watched.analysis.keepClear, window, probed.durationSeconds)
    if (plan.kind !== 'clean' && overVideoBudget(await videoSpendForDay(service, candidate.client_workspace_id, candidate.plan_date))) {
      // No money left to look for a copy: crop or drop as planned.
    } else if (plan.kind !== 'clean') {
      const copy = await findCleanCopy({
        service,
        workspaceId: candidate.client_workspace_id,
        actorUserId: hunt.brief.ownerUserId,
        original: {
          postUrl: candidate.post_url,
          account: candidate.account,
          platform: candidate.platform,
          postedAt: candidate.posted_at,
          path: acquired.path,
          durationSeconds: probed.durationSeconds,
          caption: facts.caption ?? '',
          storyPoint: watched.analysis.story_point,
        },
        workDir: workDir!,
        timeLeft,
        costRefs,
        onCost: saveCosts,
      }).catch(() => null)
      await saveCosts()
      const probedCopy = copy ? await probeMedia(copy.path).catch(() => null) : null
      // A copy outside the reel's length rules would only be skipped when the reel is made.
      const copyProbe = probedCopy?.durationSeconds && probedCopy.durationSeconds >= REEL_MIN_SOURCE_SECONDS && probedCopy.durationSeconds <= REEL_MAX_SOURCE_SECONDS && probedCopy.hasAudio ? probedCopy : null
      const rewatched = copy && copyProbe?.durationSeconds && copyProbe.width && copyProbe.height && timeLeft() > REWATCH_NEEDS_MS
        ? await watchReel({
          service,
          workspaceId: candidate.client_workspace_id,
          actorUserId: hunt.brief.ownerUserId,
          videoPath: copy.path,
          durationSeconds: copyProbe.durationSeconds,
          bytes: copy.bytes,
          account: copy.account,
          platform: candidate.platform,
          caption: copy.caption,
          attemptTimeoutMs: () => Math.min(90_000, timeLeft() - 20_000),
          mayRetry: () => false,
        })
        : null
      if (rewatched) {
        costRefs.push(...rewatched.costRefs)
        await saveCosts()
      }
      // The copy may still carry something the comparison missed: it is planned like any clip, and
      // adopted only when that leaves it at least as usable as the original (never clean → dropped).
      const copyPlan = copy && copyProbe?.durationSeconds && rewatched?.analysis
        ? planAroundClutter(rewatched.analysis.clutter ?? [], rewatched.analysis.keepClear, rewatched.window, copyProbe.durationSeconds)
        : null
      if (copy && copyProbe?.durationSeconds && copyProbe.width && copyProbe.height && rewatched?.analysis && copyPlan && copyPlan.kind !== 'drop') {
        const copyKept = await keepSource(service, hunt.brief.ownerUserId, `vet-src-${candidate.id}-${randomUUID()}`, copy.path)
        // The row points at the new file BEFORE the old one is deleted, so a slot that dies in
        // between leaves a file the sweep can find, never a row pointing at nothing.
        if (copyKept && await updateCandidate(service, candidate.id, copyKept, 'watching').catch(() => false)) {
          if (kept) await deleteVideoFromStorage(kept.source_storage_path, kept.source_storage_provider as StorageProvider, service).catch(() => undefined)
          kept = copyKept
          window = rewatched.window
          facts = { seconds: copyProbe.durationSeconds, width: copyProbe.width, height: copyProbe.height, caption: copy.caption }
          analysis = {
            ...rewatched.analysis,
            clean_copy: { post_url: copy.postUrl, account: copy.account },
            credit: { account: copy.creditAccount, post_url: copy.creditPostUrl, platform: copy.creditPlatform },
          }
          plan = copyPlan
        } else if (copyKept) {
          await deleteVideoFromStorage(copyKept.source_storage_path, copyKept.source_storage_provider as StorageProvider, service).catch(() => undefined)
        }
      }
    }
    // Whether or not a copy was looked for (no money left, no time, none found), the plan holds.
    if (plan.kind === 'drop') return finish('unfit', plan.reason)
    if (plan.kind === 'trim') window = { ...window, startSeconds: plan.startSeconds, adjustments: [...window.adjustments, 'started after the clutter'] }
    if (plan.kind === 'crop') analysis = { ...analysis, clean_plan: plan }

    const written = await updateCandidate(service, candidate.id, {
      status,
      reason: null,
      fit: { fits: fit.fits, score: fit.score, reason: fit.reason, hard_rule: fit.hardRule, viral_score: fit.viralScore },
      analysis,
      window_start: window.startSeconds,
      window_end: window.endSeconds,
      window_reason: window.reason,
      trim_checked: window.trimChecked,
      trim_adjustments: window.adjustments,
      source_seconds: facts.seconds,
      source_width: facts.width,
      source_height: facts.height,
      source_caption: facts.caption,
      ...(kept ?? {}),
      cost_refs: candidateCostRows(costRefs),
      watched_at: new Date().toISOString(),
    } satisfies Partial<VideoCandidateRow>, 'watching')
    // The hunt gave up on it while it was being watched: its download is not kept.
    if (!written && kept) await deleteVideoFromStorage(kept.source_storage_path, kept.source_storage_provider as StorageProvider, service).catch(() => undefined)
    return { status, candidateId: candidate.id, planId: candidate.plan_id, reason: fit.reason }
  } catch (error) {
    console.error('[vet-candidate] failed', { candidateId: candidate.id, error: error instanceof Error ? error.message : String(error) })
    return finish('failed', 'The video could not be watched, so it is not used.')
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
