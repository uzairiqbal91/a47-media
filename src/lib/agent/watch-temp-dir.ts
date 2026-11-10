/**
 * ENG-1929 — the temp folder a watch works in, and the sweep that removes ones a killed watch left.
 *
 * A watch removes its folder in a `finally`, which never runs when the function is killed (a
 * timeout, an out-of-memory crash). Servers are reused, so those folders — up to ~200 MB each —
 * piled up until a later watch failed with "disk full". Every new folder is made AFTER a sweep of
 * `a47-watch-*` folders older than {@link STALE_WATCH_DIR_MS}. No watch can live that long (the
 * function's own ceiling is 300 s), so the sweep never touches a folder still in use.
 *
 * Node-only: reached from `watch-video-run.ts` and `prepare-video.ts`, never the workflow graph.
 */
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const WATCH_TEMP_PREFIX = 'a47-watch-'
/** Older than this, a watch folder belongs to a watch that was killed. */
export const STALE_WATCH_DIR_MS = 10 * 60_000

/** Remove `a47-watch-*` folders under `root` last changed more than {@link STALE_WATCH_DIR_MS} ago. Never throws. */
export async function sweepStaleWatchDirs(root: string = tmpdir(), now: number = Date.now()): Promise<number> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return 0
  }
  let removed = 0
  for (const name of names) {
    if (!name.startsWith(WATCH_TEMP_PREFIX)) continue
    const path = join(root, name)
    try {
      const info = await stat(path)
      if (!info.isDirectory() || now - info.mtimeMs < STALE_WATCH_DIR_MS) continue
      await rm(path, { recursive: true, force: true })
      removed += 1
    } catch {
      // Another watch removed it first, or it is not ours to remove: either way, not this watch's problem.
    }
  }
  return removed
}

/** A fresh `a47-watch-*` folder, made after the stale ones are swept. */
export async function makeWatchTempDir(): Promise<string> {
  const removed = await sweepStaleWatchDirs()
  if (removed > 0) console.warn(`[watch_video] removed ${removed} temp folder(s) left by a killed watch`)
  return mkdtemp(join(tmpdir(), WATCH_TEMP_PREFIX))
}
