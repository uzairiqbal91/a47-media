/**
 * ENG-710 — the orphan sweep under a bulk removal: an object in `brand-kit-assets` with no
 * `brand_kit_assets` row is deleted — once it is old enough that it cannot be a mirror in flight.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ORPHAN_MIN_AGE_MS, sweepOrphanedBrandAssetObjects } from '../sweep-orphaned-brand-assets'

const NOW = new Date('2026-09-17T12:00:00.000Z')
const OLD = new Date(NOW.getTime() - ORPHAN_MIN_AGE_MS - 60_000).toISOString()
const FRESH = new Date(NOW.getTime() - 60_000).toISOString()

type Tree = Record<string, Array<{ name: string; created_at?: string | null; updated_at?: string | null }>>

/**
 * A bucket as a tree of prefixes → entries, plus the rows the database holds. The row read is
 * paged the way PostgREST pages: a count first, then `.range()` windows — and `capAt` truncates a
 * read the way a server that stops answering past row N would, silently.
 */
function fake(
  tree: Tree,
  rows: string[],
  options: { failList?: string; failRemove?: boolean; failRows?: boolean; capAt?: number; overstateCount?: number; rowsAtDeleteTime?: string[] } = {},
) {
  const removed: string[][] = []
  const listed: string[] = []
  const ranges: Array<[number, number]> = []
  const client = {
    from: () => ({
      select: (_cols: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.head) return Promise.resolve(options.failRows ? { count: null, error: { message: 'rows down' } } : { count: options.overstateCount ?? rows.length, error: null })
        // Keyset pages: `id > last`, ordered by id, `limit` rows. Rows are keyed by their index,
        // zero-padded so string order is numeric order. `capAt` makes the server stop answering
        // past row N, silently — the shape of a lost page.
        const keyed = rows.map((storage_path, i) => ({ id: String(i).padStart(6, '0'), storage_path }))
        let after: string | null = null
        let limit = Number.POSITIVE_INFINITY
        const q = {
          order: () => q,
          limit: (n: number) => { limit = n; return q },
          gt: (_col: string, value: string) => { after = value; return q },
          // The re-read right before a delete: which of these paths does a row name NOW?
          in: async (_col: string, paths: string[]) => {
            const liveNow = new Set([...rows, ...(options.rowsAtDeleteTime ?? [])])
            return { data: paths.filter((p) => liveNow.has(p)).map((storage_path) => ({ storage_path })), error: null }
          },
          then: (resolve: (v: unknown) => unknown) => {
            if (options.failRows) return resolve({ data: null, error: { message: 'rows down' } })
            const cap = options.capAt ?? Number.POSITIVE_INFINITY
            const from = after === null ? 0 : Number(after) + 1
            ranges.push([from, Math.min(from + limit, rows.length) - 1])
            const page = from >= cap ? [] : keyed.slice(from, Math.min(from + limit, cap))
            return resolve({ data: page, error: null })
          },
        }
        return q
      },
    }),
    storage: {
      from: () => ({
        list: async (prefix: string, { limit, offset }: { limit: number; offset: number }) => {
          listed.push(prefix)
          if (options.failList === prefix) return { data: null, error: { message: 'list down' } }
          return { data: (tree[prefix] ?? []).slice(offset, offset + limit), error: null }
        },
        remove: async (paths: string[]) => {
          removed.push(paths)
          return options.failRemove ? { error: { message: 'remove down' } } : { error: null }
        },
      }),
    },
  } as unknown as SupabaseClient
  return { client, removed, listed, ranges }
}

const TREE: Tree = {
  '': [{ name: 'ws-1' }, { name: 'ws-2' }, { name: '.emptyFolderPlaceholder' }],
  'ws-1': [{ name: 'kit-a' }],
  'ws-2': [{ name: 'kit-b' }],
  'ws-1/kit-a': [
    { name: 'kept.jpg', created_at: OLD },        // has a row
    { name: 'orphan-old.jpg', created_at: OLD },  // no row, old → delete
    { name: 'orphan-new.jpg', created_at: FRESH }, // no row, fresh → a mirror in flight, keep
    { name: 'no-stamp.jpg', created_at: null },    // no row, no timestamp → cannot judge, keep
  ],
  'ws-2/kit-b': [{ name: 'gone-too.png', created_at: OLD }],
}

describe('sweepOrphanedBrandAssetObjects', () => {
  it('deletes objects no row names, once they are old enough — and leaves the fresh and the unstamped alone', async () => {
    const { client, removed } = fake(TREE, ['ws-1/kit-a/kept.jpg'])

    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW })

    expect(result).toEqual({ scanned: 5, deleted: 2, failed: 0 })
    expect(removed.flat().sort()).toEqual(['ws-1/kit-a/orphan-old.jpg', 'ws-2/kit-b/gone-too.png'])
  })

  it('is a no-op on a bucket that matches its rows', async () => {
    const { client, removed } = fake(TREE, ['ws-1/kit-a/kept.jpg', 'ws-1/kit-a/orphan-old.jpg', 'ws-2/kit-b/gone-too.png'])
    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW })
    expect(result).toEqual({ scanned: 5, deleted: 0, failed: 0 })
    expect(removed).toEqual([])
  })

  it('stops at the per-sweep cap, so a bad day cannot pin the cron', async () => {
    const { client, removed } = fake(TREE, [])
    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW, maxDeletes: 1 })
    expect(result.deleted).toBe(1)
    expect(removed.flat()).toHaveLength(1)
  })

  it('reads the rows in pages, and refuses to delete anything when the pages come up short of the count', async () => {
    // 1,177 rows on production; PostgREST hands back 1,000 and says nothing. A sweep that took
    // that list as complete would delete the other 177 live pictures.
    const many = Array.from({ length: 1177 }, (_, i) => `ws-1/kit-a/row-${i}.jpg`)
    const tree: Tree = { '': [{ name: 'ws-1' }], 'ws-1': [{ name: 'kit-a' }], 'ws-1/kit-a': many.map((p) => ({ name: p.split('/')[2], created_at: OLD })) }

    const paged = fake(tree, many)
    const ok = await sweepOrphanedBrandAssetObjects(paged.client, { now: NOW })
    expect(ok).toEqual({ scanned: 1177, deleted: 0, failed: 0 })
    // Keyset: the second page starts after the last id of the first, not at an offset.
    expect(paged.ranges).toEqual([[0, 999], [1000, 1176]])

    // A page silently truncated (the count says 1,177, the rows stop at 1,000): fail closed.
    const truncated = fake(tree, many, { capAt: 1000, overstateCount: 1177 })
    const short = await sweepOrphanedBrandAssetObjects(truncated.client, { now: NOW })
    expect(short).toMatchObject({ deleted: 0, error: expect.stringMatching(/read short \(1000 of 1177\)/) })
    expect(truncated.removed).toEqual([])
  })

  it('starts its walk at a different workspace each tick, so a cut-off walk still reaches every folder in turn', async () => {
    const first = fake(TREE, [])
    await sweepOrphanedBrandAssetObjects(first.client, { now: NOW, startAt: 0 })
    expect(first.listed.slice(0, 3)).toEqual(['', 'ws-1', 'ws-1/kit-a'])

    const second = fake(TREE, [])
    await sweepOrphanedBrandAssetObjects(second.client, { now: NOW, startAt: 1 })
    expect(second.listed.slice(0, 3)).toEqual(['', 'ws-2', 'ws-2/kit-b'])

    // Left to the clock: consecutive ten-minute ticks start at consecutive folders, whatever the
    // folder count (the minute of the hour would not — `minute % 2` is 0 at :00, :10, :20 …).
    const t0 = new Date('2026-09-17T12:00:00.000Z')
    const t1 = new Date('2026-09-17T12:10:00.000Z')
    const tick0 = fake(TREE, [])
    const tick1 = fake(TREE, [])
    await sweepOrphanedBrandAssetObjects(tick0.client, { now: t0 })
    await sweepOrphanedBrandAssetObjects(tick1.client, { now: t1 })
    expect(new Set([tick0.listed[1], tick1.listed[1]])).toEqual(new Set(['ws-1', 'ws-2']))
  })

  it('re-checks the rows right before each delete: a picture re-added during the walk keeps its file', async () => {
    // The walk listed the object as an orphan; by the time the delete runs, a re-mirror has
    // inserted a row naming that very path.
    const { client, removed } = fake(TREE, ['ws-1/kit-a/kept.jpg'], { rowsAtDeleteTime: ['ws-1/kit-a/orphan-old.jpg'] })
    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW })
    expect(removed.flat()).toEqual(['ws-2/kit-b/gone-too.png'])
    expect(result).toMatchObject({ deleted: 1, failed: 0 })
  })

  it('stops walking when its budget is spent, deletes what it found, and says it ran out of time', async () => {
    const { client, removed, listed } = fake(TREE, [])
    // A budget that is already spent: the root is listed, then the walk stops before any workspace.
    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW, budgetMs: -1 })
    expect(result).toEqual({ scanned: 0, deleted: 0, failed: 0, timedOut: true })
    expect(listed).toEqual([''])
    expect(removed).toEqual([])
  })

  it('ages an object by its LATEST write: an upsert onto an old path counts as fresh', async () => {
    // A re-mirrored image lands on its content-addressed path with `upsert`, which keeps the
    // original `created_at`; its row is inserted moments later. In that gap it must not look old.
    const tree: Tree = {
      '': [{ name: 'ws-1' }], 'ws-1': [{ name: 'kit-a' }],
      'ws-1/kit-a': [
        { name: 're-mirrored.jpg', created_at: OLD, updated_at: FRESH },
        { name: 'truly-old.jpg', created_at: OLD, updated_at: OLD },
      ],
    }
    const { client, removed } = fake(tree, [])
    const result = await sweepOrphanedBrandAssetObjects(client, { now: NOW })
    expect(result).toEqual({ scanned: 2, deleted: 1, failed: 0 })
    expect(removed.flat()).toEqual(['ws-1/kit-a/truly-old.jpg'])
  })

  it('never throws: a bucket it cannot list, or rows it cannot read, come back as an error field', async () => {
    const noBucket = fake(TREE, [], { failList: '' })
    await expect(sweepOrphanedBrandAssetObjects(noBucket.client, { now: NOW })).resolves.toMatchObject({ deleted: 0, error: 'could not list the bucket' })
    const noRows = fake(TREE, [], { failRows: true })
    await expect(sweepOrphanedBrandAssetObjects(noRows.client, { now: NOW })).resolves.toMatchObject({ deleted: 0, error: expect.stringMatching(/rows down/) })
    // Without the rows it must not delete a thing: every object would look like an orphan.
    expect(noRows.removed).toEqual([])
  })

  it('a kit folder it cannot list is skipped, the rest is still swept; a failed remove is counted, not hidden', async () => {
    const skip = fake(TREE, [], { failList: 'ws-1/kit-a' })
    const skipped = await sweepOrphanedBrandAssetObjects(skip.client, { now: NOW })
    expect(skipped).toEqual({ scanned: 1, deleted: 1, failed: 0 })

    const bad = fake(TREE, ['ws-1/kit-a/kept.jpg'], { failRemove: true })
    const failed = await sweepOrphanedBrandAssetObjects(bad.client, { now: NOW })
    expect(failed).toEqual({ scanned: 5, deleted: 0, failed: 2 })
  })
})
