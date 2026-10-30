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
 * is recorded and named on the row, and counts toward the per-client-per-day video cap ($2.50).
 *
 * Fails closed: a clip that could not be watched, or whose brand verdict is missing, is never a fit.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { addCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { isApifyQuotaError, reportApifyQuotaExhausted } from '@/lib/ops/apify-quota'
import { deleteVideoFromStorage, type StorageProvider } from '@/lib/storage/upload-video'

import { candidateCostRows, claimCandidate, getHunt, updateCandidate, type CandidateStatus, type VideoCandidateRow } from './candidate-store'
import { CLEAN_COPY_SLOT_BUDGET_MS, REPOST_FALLBACK_NOTE, REPOST_SKIPPED_REASON, cleanCopyNote, creditedHandles, isRepost, planAroundClutter, wantsCleanCopy, type CleanPlan, type CopyHuntReport } from './clean-copy'
import { findAndWatchCleanCopy } from './clean-copy-watch'
import { probeMedia } from './compose-seventy-thirty'
import { PREPARE_BUDGET_MS, apifyRef, downloadFailureSentence, keepSource, recordComposeCost } from './prepare-reel'
import { rebaseOntoCut, type KeptSource } from './keep-source'
import { REEL_MAX_SOURCE_SECONDS, REEL_MAX_WINDOW_SECONDS, REEL_MIN_SECONDS, REEL_MIN_SOURCE_SECONDS, watchReel, type ReelCostRef } from './reel-watch'
import { cleanByStored, storedBreaksOf } from './clip-edges'

import { overVideoBudget, videoSpendForDay, VIDEO_DAILY_CAP_USD } from './video-budget'
import { checkOverlayText, mergeClutter } from './overlay-text-check'
import { storeClipThumbnail } from './clip-thumbnail'

/** ENG-1617 — a stretched slot ends this long before the hunt's deadline (the verdict is written in time). */
const HUNT_DEADLINE_MARGIN_MS = 20_000
/** The hunt's own deadline (ms); none read: no stretch past the slot. */
function huntDeadline(hunt: { deadline_at?: string | null }): number {
  const at = hunt.deadline_at ? Date.parse(hunt.deadline_at) : Number.NaN
  return Number.isFinite(at) ? at : 0
}

/** What has to fit after the download: the watch (≤120 s) and the writes. */
const AFTER_DOWNLOAD_MS = 140_000
/** A YouTube download's file fetch after its run (`downloadYouTubeClip`: up to a minute). */
const YOUTUBE_FILE_FETCH_MS = 60_000
/** The least a YouTube download run is waited for (`downloadYouTubeClip` never waits less). */
const YOUTUBE_RUN_MIN_MS = 30_000
const DOWNLOAD_RETRY_NEEDS_MS = 200_000
const WATCH_RETRY_MIN_MS = 60_000
/** ENG-1201 — the overlay check (three frames, one call) and the steps after it. */
const OVERLAY_CHECK_NEEDS_MS = 90_000

export const NOT_JUDGED_REASON = 'We could not judge whether this video fits the brand, so it is not used.'

export type VetOutcome =
  | { status: Extract<CandidateStatus, 'fit' | 'unfit' | 'failed' | 'skipped'>; candidateId: string; planId: string; reason: string | null }
  | { status: 'not_claimed'; candidateId: string }

// ENG-1627 — every AI call watching a morning contender (the watch, the overlay check, the clean-copy
// compares) is recorded against its client and the morning run once the row is claimed: the slot runs
// in its own invocation, outside the morning's own scope.
export async function vetCandidate(
  ...args: Parameters<typeof vetCandidateInScope>
): ReturnType<typeof vetCandidateInScope> {
  return withCostAttribution(null, () => vetCandidateInScope(...args), args[1])
}

async function vetCandidateInScope(
  service: SupabaseClient,
  candidateId: string,
  now = new Date(),
  options: { deadlineMs?: number } = {},
): Promise<VetOutcome> {
  const slotStart = Date.now()
  let deadline = options.deadlineMs ?? slotStart + PREPARE_BUDGET_MS
  const timeLeft = () => deadline - Date.now()
  const candidate = await claimCandidate(service, candidateId, now)
  if (!candidate) return { status: 'not_claimed', candidateId }
  addCostAttribution(candidateId, { workspaceId: candidate.client_workspace_id })

  const costRefs: ReelCostRef[] = []
  let kept: KeptSource | null = null
  /** ENG-1230 — a download too large to keep whole is kept at the end, cut to its final window. */
  let keepLater: { path: string; seconds: number } | null = null
  const saveCosts = () => updateCandidate(service, candidate.id, { cost_refs: candidateCostRows(costRefs) }).catch(() => false)
  const dropKept = async (file: KeptSource | null) => {
    if (file) await deleteVideoFromStorage(file.source_storage_path, file.source_storage_provider as StorageProvider, service).catch(() => undefined)
  }
  /** ENG-1503 — the clip's still, once the watch has run (null before it, or when none could be made). */
  let thumbnail: Promise<string | null> = Promise.resolve(null)
  const finish = async (status: 'unfit' | 'failed' | 'skipped', reason: string, analysis?: Record<string, unknown>): Promise<VetOutcome> => {
    // A download nobody will use is not kept.
    await dropKept(kept)
    await updateCandidate(service, candidate.id, {
      status,
      reason,
      ...(analysis ? { analysis } : {}),
      thumbnail_url: await thumbnail,
      cost_refs: candidateCostRows(costRefs),
      source_storage_path: null,
      source_storage_provider: null,
      source_video_url: null,
      watched_at: new Date().toISOString(),
    }, 'watching')
    return { status, candidateId: candidate.id, planId: candidate.plan_id, reason }
  }

  let workDir: string | null = null
  // ENG-1582 — every exit below is `return await finish(...)`: a bare `return finish(...)` lets the
  // `finally` delete the work folder while the clip's still is being cut from it ("No preview").
  try {
    const hunt = await getHunt(service, candidate.plan_id)
    if (!hunt || hunt.stage !== 'watching') return await finish('skipped', 'Today\'s videos were already chosen.')
    addCostAttribution(candidateId, { runId: hunt.brief.runId ?? null, publisherId: hunt.brief.ownerUserId })
    if (overVideoBudget(await videoSpendForDay(service, candidate.client_workspace_id, candidate.plan_date))) {
      return await finish('skipped', `Today's video budget ($${VIDEO_DAILY_CAP_USD.toFixed(2)}) for this client is used up.`)
    }

    const target = classifyReelSourceUrl(candidate.post_url)
    if (!target.ok) return await finish('failed', 'That post link could not be read as a video.')
    // ENG-1617 — a YouTube download is a paid run that is waited for: its slot runs longer, as a
    // clean-copy hunt's does (inside the route's 450 s), never past the hunt's own deadline; with too
    // little time left for the run, its wait and its watch, it is not paid for at all.
    if (target.platform === 'youtube') {
      if (!options.deadlineMs) deadline = Math.max(deadline, Math.min(slotStart + CLEAN_COPY_SLOT_BUDGET_MS, huntDeadline(hunt) - HUNT_DEADLINE_MARGIN_MS))
      if (timeLeft() < AFTER_DOWNLOAD_MS + YOUTUBE_FILE_FETCH_MS + YOUTUBE_RUN_MIN_MS) return await finish('skipped', 'There was not enough time left this morning to download this YouTube video.')
    }
    workDir = await mkdtemp(join(tmpdir(), `vet-${candidate.id.slice(0, 8)}-`))
    // ENG-1141 — the hunt's spend is written against the morning run that started it.
    const link = { runId: hunt.brief.runId ?? null }
    const sink = { service, workspaceId: candidate.client_workspace_id, actorUserId: hunt.brief.ownerUserId, ...link }

    // 1 — the clip. A plain vendor failure is retried once, as a reel's is.
    const download = async () => {
      // ENG-1617 — a YouTube contender (the morning's first search tier) is downloaded, paid per second;
      // its wait ends with room to watch it.
      const result = await acquireSocialVideo(target, { destDir: workDir!, maxBytes: MAX_SOURCE_VIDEO_BYTES, sink, ...(target.platform === 'youtube' ? { allowYouTube: true, youtubeWaitMs: timeLeft() - AFTER_DOWNLOAD_MS - YOUTUBE_FILE_FETCH_MS } : {}) })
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
      return await finish('failed', downloadFailureSentence(acquired.code, acquired.reason))
    }

    // 2 — what the file really is.
    const probed = await probeMedia(acquired.path)
    if (probed.durationSeconds == null || probed.width == null || probed.height == null) {
      return await finish('failed', 'The downloaded file could not be read as a video.')
    }
    if (!probed.hasAudio) return await finish('skipped', 'This clip has no sound, so it is not used.')
    if (probed.durationSeconds > REEL_MAX_SOURCE_SECONDS) return await finish('skipped', 'This video is over 5 minutes long, so it is not used.')
    if (probed.durationSeconds < REEL_MIN_SOURCE_SECONDS) return await finish('skipped', 'This video is too short to make a reel from.')

    // 3 — kept, so the reel is made from it without a second download.
    const keeping = await keepSource(service, hunt.brief.ownerUserId, `vet-src-${candidate.id}-${randomUUID()}`, acquired.path)
    kept = keeping.kept
    // On the row at once, so a slot that dies from here on leaves a file the sweep can find and delete.
    if (kept) await updateCandidate(service, candidate.id, kept, 'watching').catch(() => false)
    // Too large for the bucket whole: kept once the watch has chosen its window, cut to it.
    else if (!keeping.kept && keeping.why === 'too_large') keepLater = { path: acquired.path, seconds: probed.durationSeconds }
    const recordKeep = (name: string) => async (seconds: number) => {
      costRefs.push(await recordComposeCost(service, { workspaceId: candidate.client_workspace_id, ownerUserId: hunt.brief.ownerUserId, externalId: name, seconds, planItemId: null, runId: link.runId }))
      await saveCosts()
    }

    // 4 — watch: the trim, and the brand verdict.
    if (timeLeft() < AFTER_DOWNLOAD_MS) return await finish('failed', 'Watching this video took too long, so it was stopped.')
    const watched = await watchReel({
      service,
      workspaceId: candidate.client_workspace_id,
      actorUserId: hunt.brief.ownerUserId,
      link,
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
      // ENG-1317 — the edges on clean breaks, leaving room for the overlay check and the keep.
      cleanEdgesBudgetMs: () => Math.min(45_000, timeLeft() - OVERLAY_CHECK_NEEDS_MS - 10_000),
    })
    costRefs.push(...watched.costRefs)
    await saveCosts()
    // ENG-1229 — the watch's times ran past the clip's end even after a re-ask: no trim to trust.
    if (watched.held) return await finish('skipped', watched.held)
    if (!watched.analysis) return await finish('failed', 'The video could not be watched, so it is not used.')
    // ENG-1503 — its still for the card's clip picker (one that did not fit is listed too), from this
    // download at its main moment, beside the checks below; every way out of here waits for it.
    thumbnail = storeClipThumbnail(service, {
      ownerUserId: hunt.brief.ownerUserId,
      candidateId: candidate.id,
      videoPath: acquired.path,
      atSeconds: watched.analysis.main_action_seconds ?? watched.window.startSeconds + 1,
      workDir: workDir!,
    })
    const fit = watched.fit ?? null
    if (!fit) return await finish('failed', NOT_JUDGED_REASON)

    const status: 'fit' | 'unfit' = fit.fits ? 'fit' : 'unfit'
    if (status === 'unfit') return await finish('unfit', fit.reason)

    // 5 — ENG-1173 / ENG-1617: always the cleanest copy. A fit with clutter in its window (a reposter's
    //     captions too) is searched for on X, YouTube and TikTok; a clean copy of the same footage
    //     replaces it (credited to the ORIGINAL creator); otherwise its clutter is cropped off or cut,
    //     or the clip is dropped with the reason.
    let window = watched.window
    let analysis: Record<string, unknown> = { ...watched.analysis }
    let facts = { seconds: probed.durationSeconds, width: probed.width, height: probed.height, caption: acquired.caption ?? candidate.caption }
    // ENG-1201 — a stricter second look at three frames for text an editor added (the watch can miss
    // a creator's caption); what it finds joins the clutter. ENG-1442 — only another outlet's logo or a
    // watermark is cropped off or dropped for; captions stay on the clip and switch our subtitles off.
    const clutter = timeLeft() > OVERLAY_CHECK_NEEDS_MS
      ? mergeClutter(watched.analysis.clutter ?? [], await checkOverlayText({ service, workspaceId: candidate.client_workspace_id, actorUserId: hunt.brief.ownerUserId, link, videoPath: acquired.path, window, workDir: workDir!, costRefs, account: candidate.account }))
      : watched.analysis.clutter ?? []
    analysis.clutter = clutter
    let plan: CleanPlan = planAroundClutter(clutter, watched.analysis.keepClear, window, probed.durationSeconds)
    // ENG-1617 — and a repost crediting its creator ("via @x"): the original is looked for even when the
    // repost looks clean, since it is used only through its original.
    const huntCopy = plan.kind !== 'clean' || wantsCleanCopy(clutter, window) || creditedHandles(acquired.caption ?? candidate.caption ?? '', candidate.account, { markedOnly: true }).length > 0
    let huntReport: CopyHuntReport | null = null
    let copyAdopted = false
    if (huntCopy && overVideoBudget(await videoSpendForDay(service, candidate.client_workspace_id, candidate.plan_date))) {
      // No money left to look for a copy: crop or drop as planned.
    } else if (huntCopy) {
      // ENG-1617 — the hunt gets a slot's full time (the search, the downloads, the copy's own watch),
      // never past the morning's own deadline (review: a verdict after it is thrown away, paid for).
      if (!options.deadlineMs) deadline = Math.max(deadline, Math.min(slotStart + CLEAN_COPY_SLOT_BUDGET_MS, huntDeadline(hunt) - HUNT_DEADLINE_MARGIN_MS))
      const report: CopyHuntReport = { checked: [] }
      const found = await findAndWatchCleanCopy({
        service,
        workspaceId: candidate.client_workspace_id,
        actorUserId: hunt.brief.ownerUserId,
        link,
        original: {
          postUrl: candidate.post_url,
          account: candidate.account,
          platform: candidate.platform,
          postedAt: candidate.posted_at,
          path: acquired.path,
          durationSeconds: probed.durationSeconds,
          caption: facts.caption ?? '',
          storyPoint: watched.analysis.story_point,
          width: probed.width,
          height: probed.height,
        },
        workDir: workDir!,
        timeLeft,
        costRefs,
        onCost: saveCosts,
        originalPlan: plan,
        report,
      }).catch(() => null)
      await saveCosts()
      // ENG-1617 — what the hunt searched and checked stays on the row, as evidence (whichever copy is used).
      huntReport = report
      if (found) {
        const { copy, probed: copyProbe, plan: copyPlan } = found
        const rewatched = { window: found.window, analysis: found.analysis }
        // ENG-1230 — the copy's final window is known here, so a copy too large to keep whole is kept
        // cut to it. It is adopted only once its file is kept; otherwise the original's plan holds.
        const copyName = `vet-src-${candidate.id}-${randomUUID()}`
        const copyFinal = copyPlan.kind === 'trim' ? { ...rewatched.window, startSeconds: copyPlan.startSeconds } : rewatched.window
        const copyKeeping = await keepSource(service, hunt.brief.ownerUserId, copyName, copy.path, {
          durationSeconds: copyProbe.durationSeconds,
          window: copyFinal,
          budgetMs: () => timeLeft() - 10_000,
          onCompute: recordKeep(copyName),
        })
        const copyKept = copyKeeping.kept
        // The row points at the new file BEFORE the old one is deleted, so a slot that dies in
        // between leaves a file the sweep can find, never a row pointing at nothing.
        if (copyKept && await updateCandidate(service, candidate.id, copyKept, 'watching').catch(() => false)) {
          await dropKept(kept)
          kept = copyKept
          keepLater = null
          let copyWindow = rewatched.window
          let copyAnalysis: Record<string, unknown> = {
            ...rewatched.analysis,
            clean_copy: { post_url: copy.postUrl, account: copy.account, platform: copy.platform, note: cleanCopyNote(copy, clutter, false) },
            credit: { account: copy.creditAccount, post_url: copy.creditPostUrl, platform: copy.creditPlatform },
          }
          let adopted: CleanPlan = copyPlan
          let copySeconds = copyProbe.durationSeconds
          if (copyKeeping.cut) {
            const cut = copyKeeping.cut
            // The plan moves with the copy too: a trim's start, and (ENG-1322) its blurred marks' times
            // (review of #1726: a cut copy kept patch times on the full copy's clock, never blurring).
            ;({ window: copyWindow, analysis: copyAnalysis } = rebaseOntoCut(copyWindow, { ...copyAnalysis, clean_plan: adopted }, cut))
            adopted = (copyAnalysis.clean_plan as CleanPlan | undefined) ?? adopted
            delete copyAnalysis.clean_plan
            copySeconds = cut.seconds
          }
          window = copyWindow
          facts = { seconds: copySeconds, width: copyProbe.width, height: copyProbe.height, caption: copy.caption }
          analysis = copyAnalysis
          plan = adopted
          copyAdopted = true
        } else {
          if (copyKept) await dropKept(copyKept)
          report.not_used = { post_url: copy.postUrl, reason: 'its file could not be stored' }
        }
      }
    }
    if (huntReport) analysis = { ...analysis, copy_hunt: huntReport }
    // ENG-1617 (Andre, 24 Oct) — a repost (another page's logo or watermark on it, or a caption crediting
    // someone else) whose clean original was not found is not used: no reposting the reposter.
    // ENG-1794 (Andre, 30 Oct: it cost 4 of 18 client mornings) — unless nothing else fits that morning:
    // it is kept as the fallback (`analysis.repost`), which the choice uses only then (`advanceVideoHunt`).
    // A newsroom's own clip is not a repost. What the hunt searched stays on the row either way.
    const postCaption = acquired.caption ?? candidate.caption ?? ''
    const fallback = !copyAdopted && isRepost(clutter, window, postCaption, candidate.account, watched.analysis.poster_kind)
    if (fallback) {
      if (plan.kind === 'drop') return await finish('unfit', REPOST_SKIPPED_REASON, analysis)
      analysis = { ...analysis, repost: { note: REPOST_FALLBACK_NOTE, credited: creditedHandles(postCaption, candidate.account, { markedOnly: true }) } }
    }
    // Whether or not a copy was looked for (no money left, no time, none found), the plan holds.
    if (plan.kind === 'drop') return await finish('unfit', plan.reason)
    // ENG-1317 — the later start lands on a clean break too (never earlier: the clutter must not show).
    if (plan.kind === 'trim') window = { ...window, ...cleanByStored({ ...window, startSeconds: plan.startSeconds }, storedBreaksOf(analysis), { duration: facts.seconds, min: REEL_MIN_SECONDS, max: REEL_MAX_WINDOW_SECONDS, floor: plan.startSeconds }), adjustments: [...window.adjustments, 'started after the clutter'] }
    if (plan.kind === 'crop' || plan.kind === 'blur') analysis = { ...analysis, clean_plan: plan }

    // ENG-1230 — a file too large to keep whole, kept now as a smaller copy cut to the final window;
    // every time on the row moves onto the copy.
    if (keepLater) {
      const name = `vet-src-${candidate.id}-${randomUUID()}`
      const late = await keepSource(service, hunt.brief.ownerUserId, name, keepLater.path, {
        durationSeconds: keepLater.seconds,
        window,
        budgetMs: () => timeLeft() - 10_000,
        onCompute: recordKeep(name),
      })
      if (late.kept) {
        kept = late.kept
        // On the row at once, so a slot that dies before the last write leaves a file the sweep can find.
        await updateCandidate(service, candidate.id, kept, 'watching').catch(() => false)
        if (late.cut) {
          ({ window, analysis } = rebaseOntoCut(window, analysis, late.cut))
          facts = { ...facts, seconds: late.cut.seconds }
        }
      }
    }
    // With no kept file the reel downloads the post again and makes it with no crop or cut: a clip
    // with clutter to remove is not used then (ENG-1173). A clean one may be, as before.
    if (!kept && plan.kind !== 'clean') {
      return await finish('skipped', keepLater
        ? 'This video is too large to store, so its clutter cannot be cropped or cut off; it is not used.'
        : 'This video could not be stored, so its clutter cannot be cropped or cut off; it is not used.', analysis)
    }
    // ENG-1794 (review) — a fallback is made only from its own kept file: downloaded again, it would be
    // watched again and lose whom it credits and why it was used.
    if (fallback && !kept) return await finish('unfit', REPOST_SKIPPED_REASON, analysis)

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
      thumbnail_url: await thumbnail,
      ...(kept ?? {}),
      cost_refs: candidateCostRows(costRefs),
      watched_at: new Date().toISOString(),
    } satisfies Partial<VideoCandidateRow>, 'watching')
    // The hunt gave up on it while it was being watched: its download is not kept.
    if (!written) await dropKept(kept)
    return { status, candidateId: candidate.id, planId: candidate.plan_id, reason: fit.reason }
  } catch (error) {
    console.error('[vet-candidate] failed', { candidateId: candidate.id, error: error instanceof Error ? error.message : String(error) })
    return await finish('failed', 'The video could not be watched, so it is not used.')
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
