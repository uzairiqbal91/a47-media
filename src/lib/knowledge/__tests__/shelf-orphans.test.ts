/**
 * ENG-1524 — the orphan sweep removes only bucket files that are old AND on no shelf item.
 */
import { describe, expect, it } from 'vitest'

import { ORPHAN_GRACE_MS, sweepOrphanShelfFiles } from '../shelf-orphans'

const NOW = Date.parse('2026-10-21T12:00:00Z')
const old = new Date(NOW - ORPHAN_GRACE_MS - 60_000).toISOString()
const fresh = new Date(NOW - 60_000).toISOString()

function fakeClient(files: Record<string, Array<{ name: string; created_at: string }>>, referenced: string[], lookupError = false) {
  const removed: string[] = []
  const client = {
    storage: {
      from: () => ({
        list: async (prefix: string) => ({
          data: prefix === '' ? Object.keys(files).map((name) => ({ name })) : files[prefix] ?? [],
          error: null,
        }),
        remove: async (paths: string[]) => { removed.push(...paths); return { error: null } },
      }),
    },
    from: () => ({
      select: () => ({
        in: async (_col: string, paths: string[]) => (lookupError
          ? { data: null, error: { message: 'db down' } }
          : { data: referenced.filter((p) => paths.includes(p)).map((storage_path) => ({ storage_path })), error: null }),
      }),
    }),
  }
  return { client: client as never, removed }
}

describe('sweepOrphanShelfFiles', () => {
  it('removes an old file no item points to; keeps shelf files and uploads still being finished', async () => {
    const { client, removed } = fakeClient(
      { ws1: [{ name: 'kept.pdf', created_at: old }, { name: 'orphan.pdf', created_at: old }, { name: 'new.pdf', created_at: fresh }] },
      ['ws1/kept.pdf'],
    )
    expect(await sweepOrphanShelfFiles(client, NOW, 100)).toEqual({ scanned: 3, deleted: 1 })
    expect(removed).toEqual(['ws1/orphan.pdf'])
  })

  it('deletes nothing when it cannot check which files are on the shelf', async () => {
    const { client, removed } = fakeClient({ ws1: [{ name: 'a.pdf', created_at: old }] }, [], true)
    expect((await sweepOrphanShelfFiles(client, NOW, 100)).error).toBe('db down')
    expect(removed).toEqual([])
  })
})
