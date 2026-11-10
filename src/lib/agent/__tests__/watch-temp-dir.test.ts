/**
 * ENG-1929 — a killed watch never runs its `finally`, so its temp folder is swept by the next watch.
 */
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { STALE_WATCH_DIR_MS, sweepStaleWatchDirs, WATCH_TEMP_PREFIX } from '@/lib/agent/watch-temp-dir'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'eng-1929-sweep-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function folder(name: string, ageMs: number): Promise<void> {
  const path = join(root, name)
  await mkdir(path)
  await writeFile(join(path, 'source.mp4'), 'bytes')
  const at = new Date(Date.now() - ageMs)
  await utimes(path, at, at)
}

describe('sweepStaleWatchDirs', () => {
  it('removes watch folders older than ten minutes and nothing else', async () => {
    await folder(`${WATCH_TEMP_PREFIX}killed`, STALE_WATCH_DIR_MS + 60_000)
    await folder(`${WATCH_TEMP_PREFIX}running`, 30_000)
    await folder('someone-elses-old-folder', STALE_WATCH_DIR_MS * 10)
    await writeFile(join(root, `${WATCH_TEMP_PREFIX}a-file`), 'not a folder')

    expect(await sweepStaleWatchDirs(root)).toBe(1)
    expect((await readdir(root)).sort()).toEqual([`${WATCH_TEMP_PREFIX}a-file`, `${WATCH_TEMP_PREFIX}running`, 'someone-elses-old-folder'])
  })

  it('never throws, even when the folder cannot be read', async () => {
    expect(await sweepStaleWatchDirs(join(root, 'missing'))).toBe(0)
  })
})
