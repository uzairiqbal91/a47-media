/**
 * ENG-2419 (Andre, 27 Nov) — the daily removal of a style round's unsaved letters, 30 days after the
 * round's last activity. The deciding and removing is done by the database, one locked step per round
 * (`clean_up_style_round`, migration 20261127_01): which letters may go, which pictures and files nothing
 * else names, and the mark the Styles screen shows. This file only picks the rounds, calls that step, and
 * deletes from storage the files it queued (SQL cannot), then their queue rows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { UNSAVED_LETTER_KEEP_DAYS, UNSAVED_LETTER_REMOVED } from '@/lib/brand/style-generation-contract'

/** Storage takes at most this many paths per remove call. */
const REMOVE_CHUNK = 100
/** Queued files handled per pass. */
const FILES_PER_PASS = 1000

export interface StyleRoundCleanup {
  dryRun: boolean
  /** Rounds that lost (or, on a dry run, would lose) at least one letter. */
  rounds: number
  letters: number
  versions: number
  pictures: number
  /** Files queued for removal (on a dry run, that would be). */
  files: number
  /** Queued files deleted from storage this run (none on a dry run). */
  filesRemoved: number
  /** Rounds found that had moved on by the time their step ran (opened, painting, or nothing left). */
  skipped: number
  errors: string[]
}

type RoundOutcome = { skipped?: string; letters?: string[]; versions?: number; pictures?: number; files?: number }

export async function cleanUpUnsavedStyleLetters(
  service: SupabaseClient,
  options: { now?: Date; maxRounds?: number; dryRun?: boolean } = {},
): Promise<StyleRoundCleanup> {
  const now = options.now ?? new Date()
  const dryRun = options.dryRun ?? false
  const cutoff = new Date(now.getTime() - UNSAVED_LETTER_KEEP_DAYS * 86_400_000).toISOString()
  const total: StyleRoundCleanup = { dryRun, rounds: 0, letters: 0, versions: 0, pictures: 0, files: 0, filesRemoved: 0, skipped: 0, errors: [] }

  // Files an earlier run queued and could not delete go first. A row that fails is not tried again
  // in the same run.
  const failed = new Set<number>()
  if (!dryRun) await removeQueuedFiles(service, total, failed)

  const { data, error } = await service.rpc('style_rounds_to_clean', { p_cutoff: cutoff, p_limit: options.maxRounds ?? 25 })
  if (error) {
    total.errors.push(`could not find rounds to clean: ${error.message}`)
    return total
  }
  for (const { id } of (data ?? []) as Array<{ id: string }>) {
    const step = await service.rpc('clean_up_style_round', {
      p_generation_id: id,
      p_cutoff: cutoff,
      p_note: UNSAVED_LETTER_REMOVED,
      p_dry_run: dryRun,
    })
    // A failed round is left as it was (the step is all or nothing) for the next run; the rest go on.
    if (step.error) {
      total.errors.push(`${id}: ${step.error.message}`)
      continue
    }
    const outcome = (step.data ?? {}) as RoundOutcome
    if (outcome.skipped) {
      total.skipped += 1
      continue
    }
    total.rounds += 1
    total.letters += outcome.letters?.length ?? 0
    total.versions += outcome.versions ?? 0
    total.pictures += outcome.pictures ?? 0
    total.files += outcome.files ?? 0
  }

  if (!dryRun) await removeQueuedFiles(service, total, failed)
  return total
}

/**
 * Deletes queued files from storage, then their queue rows. A failure keeps the row for the next run
 * with one more attempt counted. Rows with the fewest attempts go first, so files that keep failing
 * never hold back newer ones.
 */
async function removeQueuedFiles(service: SupabaseClient, total: StyleRoundCleanup, failed: Set<number>): Promise<void> {
  const { data, error } = await service
    .from('style_round_file_removals')
    .select('id, bucket, path, attempts')
    .order('attempts', { ascending: true })
    .order('id', { ascending: true })
    .limit(FILES_PER_PASS)
  if (error) {
    total.errors.push(`could not read the files to remove: ${error.message}`)
    return
  }
  const rows = ((data ?? []) as Array<{ id: number; bucket: string; path: string; attempts: number }>).filter((row) => !failed.has(row.id))
  const byBucket = new Map<string, typeof rows>()
  for (const row of rows) byBucket.set(row.bucket, [...(byBucket.get(row.bucket) ?? []), row])
  for (const [bucket, queued] of byBucket) {
    for (let start = 0; start < queued.length; start += REMOVE_CHUNK) {
      const chunk = queued.slice(start, start + REMOVE_CHUNK)
      // A path already gone is not an error: storage answers with the ones it found.
      const removed = await service.storage.from(bucket).remove(chunk.map((row) => row.path))
      if (removed.error) {
        total.errors.push(`could not remove ${chunk.length} file(s) from ${bucket}: ${removed.error.message}`)
        for (const row of chunk) {
          failed.add(row.id)
          await service
            .from('style_round_file_removals')
            .update({ attempts: row.attempts + 1, last_error: removed.error.message.slice(0, 500) })
            .eq('id', row.id)
        }
        continue
      }
      const done = await service.from('style_round_file_removals').delete().in('id', chunk.map((row) => row.id))
      if (done.error) total.errors.push(`removed ${chunk.length} file(s) but could not clear their queue rows: ${done.error.message}`)
      total.filesRemoved += (removed.data ?? []).length
    }
  }
}
