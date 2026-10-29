import 'server-only'
/**
 * ENG-1783 (round 2) — every video approved for the Creative Suite showcase (showcase_intake,
 * status 'published') also hangs on a47media.com/showcase (Andre, 29 Oct: automatic, mixed in, at the
 * end of the wall, kind of work "AI video"). The Suite keeps its files in private buckets, so each one
 * is copied and converted into the public portfolio bucket like a staff upload.
 *
 * Each run:
 *  - removes copies whose video is no longer approved (un-approved, taken down, or regenerated), row
 *    and files, so nothing un-approved stays reachable;
 *  - replaces a copy whose approved video changed, keeping its place, star and visibility;
 *  - adds newly approved videos at the end, a few per run.
 * A video that fails to copy is tried at most 3 times, an hour apart, until its video changes
 * (portfolio_suite_sync_skips), so a broken one never holds up the rest.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { showcaseStorageTarget } from '@/lib/dashboard/showcase-playback'
import { piecePaths, processVideo, type ProcessedPiece } from './media'
import { PORTFOLIO_BUCKET } from './pieces'
import { insertPortfolioPiece } from './store'

export const SUITE_WORK_TYPE = 'AI video'
const MAX_ATTEMPTS = 3
const RETRY_AFTER_MS = 60 * 60 * 1000

interface ApprovedSuiteVideo {
  id: string
  title: string
  owned_video_url: string
}

interface SuiteCopy {
  id: string
  source_intake_id: string
  source_video_url: string | null
  media_path: string
  loop_path: string | null
  poster_path: string
}

interface Skip {
  intake_id: string
  video_url: string
  attempts: number
  last_tried_at: string
}

export interface SuiteSyncResult {
  added: string[]
  replaced: string[]
  removed: string[]
  failed: string[]
  waiting: number
  /** Set when the Suite showcase could not be read at all (e.g. an environment without it). */
  error?: string
}

async function removeFiles(service: SupabaseClient, paths: (string | null)[]): Promise<void> {
  const keep = paths.filter((p): p is string => Boolean(p))
  if (keep.length === 0) return
  const { error } = await service.storage.from(PORTFOLIO_BUCKET).remove(keep)
  if (error) console.warn('[portfolio] old Suite copy files not removed:', error.message)
}

/** Download the approved Suite video and convert it into new files under `pieces/{fileId}/`. */
async function convert(service: SupabaseClient, video: ApprovedSuiteVideo, fileId: string): Promise<ProcessedPiece> {
  const target = showcaseStorageTarget(video.owned_video_url)
  if (!target) throw new Error('no stored video')
  const { data: blob, error } = await service.storage.from(target.bucket).download(target.path)
  if (error || !blob) throw new Error(`the Suite video could not be read: ${error?.message ?? 'empty'}`)
  const workDir = await mkdtemp(join(tmpdir(), `portfolio-suite-${fileId.slice(0, 8)}-`))
  try {
    const source = join(workDir, 'source.mp4')
    await writeFile(source, Buffer.from(await blob.arrayBuffer()))
    try {
      return await processVideo(service, fileId, workDir, source)
    } catch (err) {
      // Some files may already be saved: a failed copy leaves nothing public behind.
      const paths = piecePaths(fileId, 'video')
      await removeFiles(service, [paths.media, paths.loop, paths.poster])
      throw err
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function addCopy(service: SupabaseClient, video: ApprovedSuiteVideo): Promise<void> {
  const id = randomUUID()
  const piece = await convert(service, video, id)
  const saved = await insertPortfolioPiece(service, {
    id,
    title: video.title.trim().slice(0, 120) || 'Made on A47',
    description: '',
    work_type: SUITE_WORK_TYPE,
    kind: piece.kind,
    media_path: piece.mediaPath,
    loop_path: piece.loopPath,
    poster_path: piece.posterPath,
    width: piece.width,
    height: piece.height,
    duration_seconds: piece.durationSeconds,
    source_intake_id: video.id,
    source_video_url: video.owned_video_url,
  }).catch(async (err) => {
    await removeFiles(service, [piece.mediaPath, piece.loopPath, piece.posterPath])
    throw err
  })
  // A parallel run copied it first: these files are spare.
  if (saved === 'exists') await removeFiles(service, [piece.mediaPath, piece.loopPath, piece.posterPath])
}

/** The approved video changed: new files under a new path (old URLs are cached a year), same piece. */
async function replaceCopy(service: SupabaseClient, copy: SuiteCopy, video: ApprovedSuiteVideo): Promise<void> {
  const piece = await convert(service, video, randomUUID())
  const { error } = await service
    .from('portfolio_pieces')
    .update({
      media_path: piece.mediaPath,
      loop_path: piece.loopPath,
      poster_path: piece.posterPath,
      width: piece.width,
      height: piece.height,
      duration_seconds: piece.durationSeconds,
      source_video_url: video.owned_video_url,
      updated_at: new Date().toISOString(),
    })
    .eq('id', copy.id)
  if (error) {
    await removeFiles(service, [piece.mediaPath, piece.loopPath, piece.posterPath])
    throw new Error(`the Suite copy could not be updated: ${error.message}`)
  }
  await removeFiles(service, [copy.media_path, copy.loop_path, copy.poster_path])
}

function skipped(skip: Skip | undefined, video: ApprovedSuiteVideo, now: number): boolean {
  if (!skip || skip.video_url !== video.owned_video_url) return false
  return skip.attempts >= MAX_ATTEMPTS || now - Date.parse(skip.last_tried_at) < RETRY_AFTER_MS
}

async function recordFailure(service: SupabaseClient, skip: Skip | undefined, video: ApprovedSuiteVideo, err: unknown): Promise<void> {
  const attempts = skip && skip.video_url === video.owned_video_url ? skip.attempts + 1 : 1
  const { error } = await service.from('portfolio_suite_sync_skips').upsert({
    intake_id: video.id,
    video_url: video.owned_video_url,
    attempts,
    last_error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
    last_tried_at: new Date().toISOString(),
  })
  if (error) console.warn('[portfolio] Suite copy failure not recorded:', error.message)
}

/** Bring the showcase in line with what is approved on Showcase review; at most `limit` copies made. */
export async function syncSuitePieces(service: SupabaseClient, opts: { limit: number }): Promise<SuiteSyncResult> {
  const result: SuiteSyncResult = { added: [], replaced: [], removed: [], failed: [], waiting: 0 }

  const { data: approvedRows, error } = await service
    .from('showcase_intake')
    .select('id, title, owned_video_url')
    .eq('status', 'published')
    .order('reviewed_at', { ascending: true, nullsFirst: true })
  if (error) return { ...result, error: error.message }
  const approved = new Map(
    ((approvedRows ?? []) as (Omit<ApprovedSuiteVideo, 'owned_video_url'> & { owned_video_url: string | null })[])
      .filter((v): v is ApprovedSuiteVideo => Boolean(showcaseStorageTarget(v.owned_video_url)))
      .map((v) => [v.id, v]),
  )

  const { data: copyRows, error: copyError } = await service
    .from('portfolio_pieces')
    .select('id, source_intake_id, source_video_url, media_path, loop_path, poster_path')
    .not('source_intake_id', 'is', null)
  if (copyError) return { ...result, error: copyError.message }
  const copies = (copyRows ?? []) as SuiteCopy[]

  // No longer approved at all: off the page, files and all.
  for (const copy of copies.filter((c) => !approved.has(c.source_intake_id))) {
    const { error: deleteError } = await service.from('portfolio_pieces').delete().eq('id', copy.id)
    if (deleteError) {
      console.error(`[portfolio] un-approved Suite copy ${copy.id} not removed:`, deleteError.message)
      continue
    }
    await removeFiles(service, [copy.media_path, copy.loop_path, copy.poster_path])
    result.removed.push(copy.source_intake_id)
  }

  const { data: skipRows } = await service.from('portfolio_suite_sync_skips').select('intake_id, video_url, attempts, last_tried_at')
  const skips = new Map(((skipRows ?? []) as Skip[]).map((s) => [s.intake_id, s]))
  const byIntake = new Map(copies.map((c) => [c.source_intake_id, c]))
  const now = Date.now()
  const work = [...approved.values()].filter((v) => byIntake.get(v.id)?.source_video_url !== v.owned_video_url)
  const ready = work.filter((v) => !skipped(skips.get(v.id), v, now))
  const batch = ready.slice(0, opts.limit)
  result.waiting = ready.length - batch.length

  for (const video of batch) {
    const copy = byIntake.get(video.id)
    try {
      if (copy) {
        await replaceCopy(service, copy, video)
        result.replaced.push(video.id)
      } else {
        await addCopy(service, video)
        result.added.push(video.id)
      }
      if (skips.has(video.id)) await service.from('portfolio_suite_sync_skips').delete().eq('intake_id', video.id)
    } catch (err) {
      console.error(`[portfolio] Suite video ${video.id} not copied:`, err instanceof Error ? err.message : err)
      await recordFailure(service, skips.get(video.id), video, err)
      result.failed.push(video.id)
    }
  }
  return result
}
