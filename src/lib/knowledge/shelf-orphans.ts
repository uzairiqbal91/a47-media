/**
 * ENG-1524 — sweep `client-knowledge` objects that no shelf item points to.
 *
 * A file lands in the bucket when the browser PUTs it to a signed URL, before `knowledge/finalize`
 * decides whether to keep it. A finalize that never runs, or dies mid-read, leaves the object behind,
 * and a private client file nobody can see must not live for ever. Unlike the chat buckets this one
 * is NOT swept by age: a shelf file is kept until its item is deleted. Only an object older than
 * {@link ORPHAN_GRACE_MS} (so an upload being finalized right now is safe) AND referenced by no row's
 * `storage_path` is removed.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { KNOWLEDGE_BUCKET } from './knowledge-shelf'

export const ORPHAN_GRACE_MS = 60 * 60 * 1000
const PAGE = 1000
const CHUNK = 100

export interface OrphanSweep {
  scanned: number
  deleted: number
  error?: string
}

export async function sweepOrphanShelfFiles(client: SupabaseClient, now: number, maxDeletes: number): Promise<OrphanSweep> {
  const storage = client.storage.from(KNOWLEDGE_BUCKET)
  const folders: string[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await storage.list('', { limit: PAGE, offset })
    if (error) return { scanned: 0, deleted: 0, error: error.message }
    for (const entry of data ?? []) if (entry.name && !entry.name.includes('.')) folders.push(entry.name)
    if (!data || data.length < PAGE) break
  }

  let scanned = 0
  const old: string[] = []
  for (const folder of folders) {
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await storage.list(folder, { limit: PAGE, offset })
      if (error || !data || data.length === 0) break
      for (const file of data) {
        scanned++
        const created = file.created_at ? Date.parse(file.created_at) : NaN
        if (Number.isFinite(created) && created < now - ORPHAN_GRACE_MS) old.push(`${folder}/${file.name}`)
      }
      if (data.length < PAGE) break
    }
  }

  let deleted = 0
  for (let i = 0; i < old.length && deleted < maxDeletes; i += CHUNK) {
    const chunk = old.slice(i, i + CHUNK)
    const { data: rows, error } = await client.from('workspace_knowledge_items').select('storage_path').in('storage_path', chunk)
    // A failed lookup proves nothing is unreferenced: skip the chunk rather than guess.
    if (error) return { scanned, deleted, error: error.message }
    const kept = new Set(((rows ?? []) as Array<{ storage_path: string | null }>).map((row) => row.storage_path))
    const orphans = chunk.filter((path) => !kept.has(path)).slice(0, maxDeletes - deleted)
    if (orphans.length === 0) continue
    const { error: removeError } = await storage.remove(orphans)
    if (removeError) {
      console.error('[knowledge-shelf-orphans] remove failed:', removeError.message)
      continue
    }
    deleted += orphans.length
  }
  return { scanned, deleted }
}
