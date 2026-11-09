/**
 * One owner for a video copy claim.
 *
 * A caption burn-in can reuse `openClaim`, `claimIsFresh`, and `claimOwnedBy`.
 * The reupload row uses `openReuploadRun` plus the compare-and-set helpers below.
 * Every later write matches `reupload_status = uploading` and this run's token.
 */
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteVideoFromStorage, type StorageProvider } from '@/lib/storage/upload-video'

/**
 * Longest `maxDuration` of a route that copies a provider video.
 * `/api/mcp` (link reads, the gallery, resize_ad) is 300s.
 * The reupload cron and `/api/v1/ai-videos/[id]` are 120s.
 */
export const REUPLOAD_CALLER_MAX_DURATION_MS = 300_000

/**
 * How long a copy may hold `reupload_status = uploading`.
 * One minute past the longest caller, so a live copy is not taken over.
 * This is strictly past the cron's 120s `maxDuration`.
 */
export const REUPLOAD_CLAIM_STALE_MS = REUPLOAD_CALLER_MAX_DURATION_MS + 60_000

/**
 * How long a finished video may still be copied from the provider.
 * The reupload cron and every read path share this. Past it, the row is failed
 * and no download starts.
 */
export const REUPLOAD_RETRY_WINDOW_MS = 12 * 60 * 60 * 1000

export function reuploadRetryOpen(completedAt: string | null | undefined, now = Date.now()): boolean {
  if (!completedAt) return true
  const completedMs = new Date(completedAt).getTime()
  if (Number.isNaN(completedMs)) return true
  return now - completedMs < REUPLOAD_RETRY_WINDOW_MS
}

export const REUPLOAD_UPLOADING = 'uploading' as const
export const REUPLOAD_COMPLETED = 'completed' as const
export const REUPLOAD_PENDING = 'pending' as const
export const REUPLOAD_FAILED = 'failed' as const

export type ClaimRun = {
  token: string
  claimedAt: string
}

export type ReuploadRun = ClaimRun & {
  /** Filename stem for this run only. A loser deletes this object, never another run's. */
  objectName: string
}

/** A new token. Caption burn-in can store `token` or `claimedAt` and compare with `claimOwnedBy`. */
export function openClaim(now = Date.now()): ClaimRun {
  return { token: randomUUID(), claimedAt: new Date(now).toISOString() }
}

export function openReuploadRun(rowId: string, now = Date.now()): ReuploadRun {
  const claim = openClaim(now)
  return { ...claim, objectName: `${rowId}-${claim.token}` }
}

/** True while the claim is still inside the shared stale window. A missing time is not fresh. */
export function claimIsFresh(claimedAt: string | null | undefined, now = Date.now()): boolean {
  if (!claimedAt) return false
  const claimedMs = Date.parse(claimedAt)
  if (!Number.isFinite(claimedMs)) return false
  return now - claimedMs < REUPLOAD_CLAIM_STALE_MS
}

/** True when the stored token is this run's token. */
export function claimOwnedBy(storedToken: string | null | undefined, token: string): boolean {
  return typeof storedToken === 'string' && storedToken.length > 0 && storedToken === token
}

export function reuploadClaimFields(run: ClaimRun): {
  reupload_status: typeof REUPLOAD_UPLOADING
  reupload_claim_token: string
  updated_at: string
} {
  return {
    reupload_status: REUPLOAD_UPLOADING,
    reupload_claim_token: run.token,
    updated_at: run.claimedAt,
  }
}

type ReleaseStatus = typeof REUPLOAD_PENDING | typeof REUPLOAD_FAILED

export function reuploadReleaseFields(next: ReleaseStatus): {
  reupload_status: ReleaseStatus
  reupload_claim_token: null
} {
  return { reupload_status: next, reupload_claim_token: null }
}

type OwnerQuery<Q> = {
  eq: (column: string, value: string) => Q
}

/** Compare-and-set filters: this run still holds `uploading`. */
export function bindReuploadOwner<Q extends OwnerQuery<Q>>(query: Q, token: string): Q {
  return query.eq('reupload_status', REUPLOAD_UPLOADING).eq('reupload_claim_token', token)
}

type SavedClip = {
  video_url: string
  storage_path: string
  storage_provider: string
  provider_video_url?: string
}

/** Write the stored file only while this run still holds the claim. */
export async function commitReuploadRun(
  client: SupabaseClient,
  rowId: string,
  token: string,
  saved: SavedClip,
): Promise<boolean> {
  const patch: {
    video_url: string
    storage_path: string
    storage_provider: string
    reupload_status: typeof REUPLOAD_COMPLETED
    reupload_completed_at: string
    reupload_claim_token: null
    provider_video_url?: string
  } = {
    video_url: saved.video_url,
    storage_path: saved.storage_path,
    storage_provider: saved.storage_provider,
    reupload_status: REUPLOAD_COMPLETED,
    reupload_completed_at: new Date().toISOString(),
    reupload_claim_token: null,
  }
  if (saved.provider_video_url) patch.provider_video_url = saved.provider_video_url
  const { data } = await bindReuploadOwner(
    client.from('ai_video_generations').update(patch).eq('id', rowId),
    token,
  ).select('id').maybeSingle()
  return Boolean(data)
}

/**
 * Move the row to pending or failed only while this run still holds the claim.
 * A newer run's token does not match, so this cannot clear a takeover.
 */
export async function releaseReuploadRun(
  client: SupabaseClient,
  rowId: string,
  token: string,
  next: ReleaseStatus,
  extra: { error_message?: string } = {},
): Promise<boolean> {
  const { data } = await bindReuploadOwner(
    client.from('ai_video_generations').update({
      ...reuploadReleaseFields(next),
      ...(extra.error_message ? { error_message: extra.error_message } : {}),
    }).eq('id', rowId),
    token,
  ).select('id').maybeSingle()
  return Boolean(data)
}

export type StaleReuploadClaim = {
  id: string
  token: string | null
  claimedAt: string
}

export async function listStaleReuploadClaims(
  client: SupabaseClient,
  now = Date.now(),
  limit = 50,
): Promise<StaleReuploadClaim[]> {
  const cutoff = new Date(now - REUPLOAD_CLAIM_STALE_MS).toISOString()
  const { data } = await client
    .from('ai_video_generations')
    .select('id, reupload_claim_token, updated_at')
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .lt('updated_at', cutoff)
    .limit(limit)
  return (data ?? []).flatMap((row) => {
    const id = typeof row.id === 'string' ? row.id : null
    const claimedAt = typeof row.updated_at === 'string' ? row.updated_at : null
    if (!id || !claimedAt) return []
    const token = typeof row.reupload_claim_token === 'string' ? row.reupload_claim_token : null
    return [{ id, token, claimedAt }]
  })
}

/**
 * Release one claim that was already observed as stale.
 * The token and the claim time must still match, so a takeover that replaced
 * them is left alone.
 */
export async function releaseObservedStaleClaim(
  client: SupabaseClient,
  observed: StaleReuploadClaim,
): Promise<boolean> {
  const selected = client
    .from('ai_video_generations')
    .update(reuploadReleaseFields(REUPLOAD_PENDING))
    .eq('id', observed.id)
    .eq('reupload_status', REUPLOAD_UPLOADING)
    .eq('updated_at', observed.claimedAt)
    .select('id')
  const owned = observed.token
    ? selected.eq('reupload_claim_token', observed.token)
    : selected.is('reupload_claim_token', null)
  const { data } = await owned.maybeSingle()
  return Boolean(data)
}

/**
 * Delete the file this run uploaded when the row does not point at it.
 * Never deletes a different path.
 */
export async function dropOwnUpload(
  client: SupabaseClient,
  rowId: string,
  uploaded: { storagePath: string; storageProvider: StorageProvider },
): Promise<void> {
  const { data } = await client
    .from('ai_video_generations')
    .select('storage_path')
    .eq('id', rowId)
    .maybeSingle()
  if (data?.storage_path === uploaded.storagePath) return
  await deleteVideoFromStorage(uploaded.storagePath, uploaded.storageProvider, client)
}
