import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_KIT_BUCKET } from './mirror-images'

/**
 * ENG-710 — the safety net under a bulk removal.
 *
 * "Remove source" and "Remove all uploads" delete their ROWS inside the request and their storage
 * OBJECTS after the response (`after()`), so a slow bucket can never turn a finished removal into
 * a 504. That trailing delete can still be cut short — the function's budget, a storage error, a
 * cold instance dying — and what it leaves behind is an object nobody can see: not on the Look
 * screen, not in any selection, just billed. This sweep collects them.
 *
 * ─── What an orphan is ───
 *
 * Every object in `brand-kit-assets` is written by `persistAsset`'s callers (the mirror, the
 * upload POST, the promote route) at `<workspace>/<brand kit>/<sha1>.<ext>`, and each has a
 * `brand_kit_assets` row with that `storage_path`. An object with no row is an orphan — PROVIDED
 * it is old enough. The writers upload the object BEFORE they insert the row, so a fresh object
 * with no row yet is a mirror in flight, not an orphan; `olderThanMs` keeps the sweep off it.
 *
 * ─── Bounded, best-effort ───
 *
 * Runs from the `ingest-reconcile` cron. It walks the bucket (workspace folders → kit folders →
 * objects), which is a few dozen list calls today, and deletes at most `maxDeletes` per tick so a
 * bad day cannot pin the cron. Never throws: a reconcile that fails because a sweep failed would
 * strand stuck scrapes over an accounting chore.
 */

const PAGE = 1000
/** A writer uploads, then inserts its row; half an hour is far past any mirror's lifetime. */
export const ORPHAN_MIN_AGE_MS = 30 * 60 * 1000
export const ORPHAN_MAX_DELETES_PER_SWEEP = 500

export type OrphanSweepResult = Readonly<{
  /** Objects looked at. */
  scanned: number
  /** Objects with no row, old enough, and deleted. */
  deleted: number
  /** Objects with no row and old enough that the delete call failed on. */
  failed: number
  /** The walk ran out of its budget; the rest of the bucket waits for the next tick. */
  timedOut?: true
  /** Set when the sweep could not even start (bucket listing or the row read failed). */
  error?: string
}>

type StorageEntry = { name: string; created_at?: string | null; updated_at?: string | null }

/** Rows come back in pages of this many; PostgREST's own cap is 1,000, so a page never silently truncates. */
const ROW_PAGE = 1000

/**
 * The set of every `storage_path` a row names, or an error — never a partial set.
 *
 * Keyset pages (`id > last`), not offsets: a row inserted while the read is under way shifts an
 * offset window, so one old row is read twice and another never — and the never-read row's
 * object would be deleted as an orphan. A keyset window cannot shift. The exact count is read
 * FIRST, so a row inserted during the read can only make `seen` exceed it; anything short means
 * a page was lost and nothing may be deleted.
 */
async function readKnownPaths(client: SupabaseClient): Promise<{ paths: Set<string> } | { error: string }> {
  const { count, error: countError } = await client
    .from('brand_kit_assets')
    .select('id', { count: 'exact', head: true })
  if (countError) return { error: `could not count asset rows: ${countError.message}` }
  const expected = count ?? 0

  const paths = new Set<string>()
  let seen = 0
  let lastId: string | null = null
  for (;;) {
    let query = client
      .from('brand_kit_assets')
      .select('id, storage_path')
      .order('id', { ascending: true })
      .limit(ROW_PAGE)
    if (lastId !== null) query = query.gt('id', lastId)
    const { data, error } = await query
    if (error) return { error: `could not read asset rows: ${error.message}` }
    const page = (data ?? []) as Array<{ id: string; storage_path: string | null }>
    seen += page.length
    for (const row of page) if (row.storage_path) paths.add(row.storage_path)
    if (page.length < ROW_PAGE) break
    lastId = page[page.length - 1].id
  }
  if (seen < expected) {
    // Either a page was lost, or rows were deleted while the read was under way (a "Remove
    // source" mid-tick). Both are told apart by the next tick: the second heals itself.
    return { error: `asset rows read short (${seen} of ${expected}) — a lost page, or rows removed during the read; nothing deleted this tick` }
  }
  return { paths }
}

/** Storage's list is one level deep: an entry with no dot in its name is a folder. */
async function listFolder(client: SupabaseClient, prefix: string): Promise<StorageEntry[] | null> {
  const entries: StorageEntry[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await client.storage.from(BRAND_KIT_BUCKET).list(prefix, { limit: PAGE, offset })
    if (error) {
      console.error(`[brand-asset-orphans] could not list "${prefix || '/'}":`, error.message)
      return null
    }
    entries.push(...((data ?? []) as StorageEntry[]))
    if (!data || data.length < PAGE) break
  }
  return entries
}

/** A sweep stops walking the bucket after this long; what it has found by then is still deleted. */
export const ORPHAN_SWEEP_BUDGET_MS = 60 * 1000

export async function sweepOrphanedBrandAssetObjects(
  client: SupabaseClient,
  options: { olderThanMs?: number; maxDeletes?: number; budgetMs?: number; now?: Date; startAt?: number } = {},
): Promise<OrphanSweepResult> {
  const olderThanMs = options.olderThanMs ?? ORPHAN_MIN_AGE_MS
  const maxDeletes = options.maxDeletes ?? ORPHAN_MAX_DELETES_PER_SWEEP
  const cutoff = (options.now ?? new Date()).getTime() - olderThanMs
  // A wall-clock budget, checked between list calls: a Storage API that answers slowly must not
  // hold the cron this runs from past its own deadline. "Never throws" has to include "returns".
  const deadline = Date.now() + (options.budgetMs ?? ORPHAN_SWEEP_BUDGET_MS)
  const outOfTime = () => Date.now() > deadline
  try {
    // Every path a row names. PAGED: PostgREST caps one read at 1,000 rows and says nothing when
    // it does, and a truncated list of known paths would make every row past the cap look like an
    // orphan — the sweep would then delete live pictures. The count is read first and the pages
    // must add up to it; if they do not, nothing is deleted this tick.
    const known = await readKnownPaths(client)
    if ('error' in known) {
      // Said out loud: a sweep that comes back with an error every tick and deletes nothing is
      // invisible from the cron's JSON, which nobody reads.
      console.error('[brand-asset-orphans] no sweep this tick:', known.error)
      return { scanned: 0, deleted: 0, failed: 0, error: known.error }
    }

    const listedWorkspaces = await listFolder(client, '')
    if (listedWorkspaces === null) return { scanned: 0, deleted: 0, failed: 0, error: 'could not list the bucket' }
    // Start somewhere different each tick. The list is sorted by name, so a walk that runs out
    // of budget always stops at about the same place — and everything after it would never be
    // visited. The tick NUMBER (every ten minutes since the epoch) walks the start through every
    // folder in turn with no state to keep; the minute of the hour would not — on a */10 cron it
    // takes six values, and `minute % N` is 0 for every N that divides 10.
    const folders = listedWorkspaces.filter((ws) => ws.name && !ws.name.includes('.'))
    const tick = Math.floor((options.now ?? new Date()).getTime() / (10 * 60 * 1000))
    const start = folders.length > 0 ? (options.startAt ?? tick) % folders.length : 0
    const workspaces = [...folders.slice(start), ...folders.slice(0, start)]

    let scanned = 0
    const orphans: string[] = []
    let timedOut = false
    for (const ws of workspaces) {
      if (orphans.length >= maxDeletes || (timedOut = outOfTime())) break
      if (!ws.name || ws.name.includes('.')) continue
      const kits = await listFolder(client, ws.name)
      if (kits === null) continue
      for (const kit of kits) {
        if (orphans.length >= maxDeletes || (timedOut = outOfTime())) break
        if (!kit.name || kit.name.includes('.')) continue
        const prefix = `${ws.name}/${kit.name}`
        const objects = await listFolder(client, prefix)
        if (objects === null) continue
        for (const object of objects) {
          if (!object.name || !object.name.includes('.')) continue
          scanned += 1
          const path = `${prefix}/${object.name}`
          if (known.paths.has(path)) continue
          // Age is the LATEST write, not the first: every writer uploads with `upsert: true` to a
          // content-addressed path, and an upsert onto an existing object keeps its `created_at`.
          // A re-mirrored image whose row is not in yet must count as fresh. No timestamp at all
          // is "too young to judge": deleting on a missing fact is how a mirror in flight gets
          // destroyed.
          const stamps = [object.created_at, object.updated_at]
            .map((s) => (s ? new Date(s).getTime() : Number.NaN))
            .filter((t) => Number.isFinite(t))
          if (stamps.length === 0 || Math.max(...stamps) > cutoff) continue
          orphans.push(path)
          if (orphans.length >= maxDeletes) break
        }
      }
    }

    let deleted = 0
    let failed = 0
    for (let i = 0; i < orphans.length; i += 100) {
      const chunk = orphans.slice(i, i + 100)
      // The evidence is up to a minute old by now. A source re-added during the walk upserts onto
      // the very path listed as an orphan and inserts a fresh row; deleting on the old evidence
      // would leave that row pointing at nothing — and one unsignable path takes the whole Look
      // screen down. Re-read the rows for this chunk right before the delete, as the trailing
      // delete does; a failed re-read leaves the chunk for the next tick.
      const { data: reused, error: rereadError } = await client
        .from('brand_kit_assets')
        .select('storage_path')
        .in('storage_path', chunk)
      if (rereadError) {
        failed += chunk.length
        console.error('[brand-asset-orphans] could not re-check rows before a delete; chunk left for the next tick:', rereadError.message)
        continue
      }
      const live = new Set(((reused ?? []) as Array<{ storage_path: string | null }>).map((r) => r.storage_path))
      const batch = chunk.filter((path) => !live.has(path))
      if (batch.length === 0) continue
      const { error } = await client.storage.from(BRAND_KIT_BUCKET).remove(batch)
      if (error) {
        failed += batch.length
        console.error('[brand-asset-orphans] remove failed:', error.message)
      } else {
        deleted += batch.length
      }
    }
    if (deleted > 0 || failed > 0 || timedOut) {
      console.log(`[brand-asset-orphans] scanned ${scanned}, deleted ${deleted}, failed ${failed}${timedOut ? ', out of time before the whole bucket was walked' : ''}`)
    }
    return { scanned, deleted, failed, ...(timedOut ? { timedOut: true } : {}) }
  } catch (e) {
    console.error('[brand-asset-orphans] sweep threw; nothing more deleted this tick:', (e as Error).message)
    return { scanned: 0, deleted: 0, failed: 0, error: (e as Error).message }
  }
}
