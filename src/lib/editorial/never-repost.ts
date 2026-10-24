/**
 * ENG-1172 (A2) — a brand's "never repost from" list (Andre, 9 Oct).
 *
 * An account here is never used for a morning video, from any source: the watch list, the X search
 * or the wider search. It sits beside the watch list's per-account "don't repost videos" switch
 * (ENG-1034), which only covers accounts ON the watch list; this one covers anyone. People add and
 * remove entries; nothing in the app adds one by itself. Service-role only: the route re-checks the
 * human.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

export const NEVER_REPOST_PLATFORMS = ['instagram', 'tiktok', 'x'] as const
export type NeverRepostPlatform = (typeof NEVER_REPOST_PLATFORMS)[number]
export const NEVER_REPOST_MAX = 200

export interface NeverRepostEntry {
  id: string
  platform: NeverRepostPlatform
  handle: string
  reason: string | null
  created_at: string
}

/** `@handle`, lowercase, from a handle or a profile/post link. Null when it is not a handle. */
export function normalizeNeverRepostHandle(raw: string): string | null {
  const bare = raw
    .trim()
    .replace(/^https?:\/\/(www\.|m\.|mobile\.)?(instagram\.com|tiktok\.com|x\.com|twitter\.com)\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    .replace(/^@+/, '')
    .toLowerCase()
  // A post link's first segment is not an account (`instagram.com/p/…`, `x.com/i/status/…`).
  if (RESERVED_FIRST_SEGMENTS.has(bare)) return null
  return /^[a-z0-9._]{1,60}$/.test(bare) ? `@${bare}` : null
}

const RESERVED_FIRST_SEGMENTS = new Set(['p', 'reel', 'reels', 'tv', 'i', 'status', 'video', 'explore', 'stories', 'search', 'hashtag', 'home'])

export const neverRepostInputSchema = z.object({
  platform: z.enum(NEVER_REPOST_PLATFORMS),
  handle: z.string().trim().min(1).max(200),
  reason: z.string().trim().max(300).optional(),
}).strict()

/** `platform:@handle` — what every reader matches against. */
export const neverRepostKey = (platform: string, handle: string) => `${platform}:${normalizeNeverRepostHandle(handle) ?? handle.toLowerCase()}`

export async function listNeverRepost(service: SupabaseClient, workspaceId: string): Promise<NeverRepostEntry[]> {
  const { data, error } = await service
    .from('editorial_never_repost')
    .select('id, platform, handle, reason, created_at')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(NEVER_REPOST_MAX)
  if (error) throw new Error(`editorial_never_repost read failed: ${error.message}`)
  return (data ?? []) as NeverRepostEntry[]
}

/**
 * The set the morning checks every video against. A read that FAILS throws: a takedown list that
 * could not be read is not an empty one, so the caller uses no video from outside the watch list.
 */
/**
 * ENG-1617 — whether an account is on the list. The list has no YouTube of its own: a YouTube channel
 * is blocked by its handle on any platform. PURE.
 */
export function isNeverRepost(keys: ReadonlySet<string>, platform: string, handle: string): boolean {
  return (platform === 'youtube' ? ['instagram', 'tiktok', 'x', 'youtube'] : [platform]).some((p) => keys.has(neverRepostKey(p, handle)))
}

export async function loadNeverRepostKeys(service: SupabaseClient, workspaceId: string): Promise<Set<string>> {
  const entries = await listNeverRepost(service, workspaceId)
  return new Set(entries.map((entry) => neverRepostKey(entry.platform, entry.handle)))
}

export async function addNeverRepost(
  service: SupabaseClient,
  input: { workspaceId: string; platform: NeverRepostPlatform; handle: string; reason?: string | null; addedBy: string },
): Promise<{ ok: true; entry: NeverRepostEntry } | { ok: false; reason: 'bad_handle' | 'full' }> {
  const handle = normalizeNeverRepostHandle(input.handle)
  if (!handle) return { ok: false, reason: 'bad_handle' }
  const { count } = await service.from('editorial_never_repost').select('id', { count: 'exact', head: true }).eq('client_workspace_id', input.workspaceId)
  if ((count ?? 0) >= NEVER_REPOST_MAX) return { ok: false, reason: 'full' }
  const { data, error } = await service
    .from('editorial_never_repost')
    .upsert({ client_workspace_id: input.workspaceId, platform: input.platform, handle, reason: input.reason ?? null, added_by: input.addedBy }, { onConflict: 'client_workspace_id,platform,handle' })
    .select('id, platform, handle, reason, created_at')
    .single()
  if (error) throw new Error(`editorial_never_repost write failed: ${error.message}`)
  return { ok: true, entry: data as NeverRepostEntry }
}

export async function removeNeverRepost(service: SupabaseClient, workspaceId: string, id: string): Promise<boolean> {
  const { data, error } = await service.from('editorial_never_repost').delete().eq('client_workspace_id', workspaceId).eq('id', id).select('id')
  if (error) throw new Error(`editorial_never_repost delete failed: ${error.message}`)
  return (data ?? []).length > 0
}
