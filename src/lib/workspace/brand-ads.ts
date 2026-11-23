/**
 * ENG-2116 — a brand's ads for its Ads page: the finished videos filed under this brand
 * (`client_workspace_id`), newest first, each with a short-lived play link, a download link and its ad
 * check. The page has already checked the viewer may open this brand (`requireClientViewer`).
 *
 * The file is the ad's captioned version once captions are burned in, the stored clip until then.
 *
 * ENG-2202 — the same page lists the pictures filed under this brand (`listBrandImages`): made in chat
 * with start_image for the brand, or moved in with my_brand fileImages. They can be viewed, downloaded
 * and posted (`/api/w/[workspaceId]/images/[id]/social`, through the Mission Control publisher).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { CAPTIONS_PENDING_NOTE, captionStorageTarget } from '@/lib/ads/burn-ad-captions'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { videoObjectPathForSign } from '@/lib/storage/studio-signed-playback'

export const BRAND_ADS_LIMIT = 30
const LINK_SECONDS = 60 * 60

export type BrandAdCheck = { passed: boolean; text: string }

export type BrandAd = {
  id: string
  createdAt: string
  durationSec: number | null
  /** Null while the file is still being saved or captioned. */
  playUrl: string | null
  downloadUrl: string | null
  check: BrandAdCheck | null
  /** A caption note to show ("still being added", "could not be added"), or null. */
  captionNote: string | null
  /** False while captions are still being added: posting waits for them. */
  postable: boolean
}

type AdRow = {
  id: string
  created_at: string
  publisher_id: string
  options: Record<string, unknown> | null
  storage_path: string | null
  storage_provider: string | null
  video_url: string | null
}

/** The stored file this ad plays and downloads, or null when it is not saved to our storage yet. */
export function brandAdFilePath(row: AdRow): string | null {
  const target = captionStorageTarget(row.options, row.storage_path)
  if (target.kind === 'file') return target.path.startsWith(`${row.publisher_id}/`) ? target.path : null
  if (target.kind === 'retry') return null
  if (row.storage_provider && row.storage_provider !== 'supabase') return null
  const path = videoObjectPathForSign(row)
  return path && path.startsWith(`${row.publisher_id}/`) ? path : null
}

/** The latest check result text stored by check_ad or the automatic check, read defensively. */
export function readCheck(value: unknown): BrandAdCheck | null {
  let record: unknown = value
  if (typeof value === 'string') {
    try { record = JSON.parse(value) } catch { return null }
  }
  if (!record || typeof record !== 'object') return null
  const text = (record as { text?: unknown }).text
  const overall = (record as { data?: { overall?: unknown } }).data?.overall
  if (typeof text !== 'string' || !text.trim()) return null
  return { passed: overall === 'pass', text: text.trim() }
}

async function latestChecks(service: SupabaseClient, ids: string[]): Promise<Map<string, BrandAdCheck>> {
  const checks = new Map<string, BrandAdCheck>()
  if (ids.length === 0) return checks
  const [manual, auto] = await Promise.all([
    service.from('check_ad_quotes').select('clip_id, clip_path, result_text, created_at')
      .in('clip_id', ids).eq('state', 'done').order('created_at', { ascending: true }),
    service.from('ad_auto_checks').select('generation_id, result, updated_at').in('generation_id', ids),
  ])
  // A failed read shows no check rather than breaking the page; the ads still list.
  for (const row of (manual.data ?? []) as Array<{ clip_id: string; clip_path: unknown; result_text: unknown }>) {
    // ENG-2222 — a staff Reel-mode check is stored in the same table under a `#reel` key
    // (`quoteClipPath` in check-ad.ts). It is not this ad's ad check, so it never shows here.
    if (typeof row.clip_path === 'string' && row.clip_path.endsWith('#reel')) continue
    const check = readCheck(row.result_text)
    if (check) checks.set(row.clip_id, check)
  }
  for (const row of (auto.data ?? []) as Array<{ generation_id: string; result: unknown }>) {
    const check = readCheck(row.result)
    if (check && !checks.has(row.generation_id)) checks.set(row.generation_id, check)
  }
  return checks
}

export async function listBrandAds(service: SupabaseClient, workspaceId: string): Promise<BrandAd[]> {
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, created_at, publisher_id, options, storage_path, storage_provider, video_url')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'completed')
    .not('video_url', 'is', null)
    .or('seedance_draft_role.is.null,seedance_draft_role.neq.preview')
    .order('created_at', { ascending: false })
    .limit(BRAND_ADS_LIMIT)
  if (error) throw new Error(`Brand ads read failed: ${error.message}`)
  const rows = (data ?? []) as AdRow[]
  const checks = await latestChecks(service, rows.map((row) => row.id))

  return Promise.all(rows.map(async (row) => {
    const path = brandAdFilePath(row)
    let playUrl: string | null = null
    let downloadUrl: string | null = null
    if (path) {
      const bucket = service.storage.from('ai_videos')
      const [play, download] = await Promise.all([
        bucket.createSignedUrl(path, LINK_SECONDS),
        bucket.createSignedUrl(path, LINK_SECONDS, { download: `ad-${row.id.slice(0, 8)}.mp4` }),
      ])
      playUrl = play.data?.signedUrl ?? null
      downloadUrl = download.data?.signedUrl ?? null
    }
    const duration = row.options?.duration
    const target = captionStorageTarget(row.options, row.storage_path)
    const captionNote = target.kind === 'file' ? target.note : null
    return {
      id: row.id,
      createdAt: row.created_at,
      durationSec: typeof duration === 'number' && duration > 0 ? duration : null,
      playUrl,
      downloadUrl,
      check: checks.get(row.id) ?? null,
      captionNote,
      postable: Boolean(path) && captionNote !== CAPTIONS_PENDING_NOTE,
    }
  }))
}

export const BRAND_IMAGES_LIMIT = 30

export type BrandImage = {
  id: string
  createdAt: string
  prompt: string
  /** Null when the file is not in our storage (it is then left without links). */
  viewUrl: string | null
  downloadUrl: string | null
  /** False while the file is not in our storage: posting waits for it. */
  postable: boolean
}

type ImageRow = { id: string; created_at: string; publisher_id: string; prompt: string | null; storage_path: string | null }

/** The stored picture's path, only inside its maker's own folder. */
export function brandImageFilePath(row: Pick<ImageRow, 'publisher_id' | 'storage_path'>): string | null {
  const path = typeof row.storage_path === 'string' ? row.storage_path.trim() : ''
  if (!path.startsWith(`${row.publisher_id}/`) || path.includes('..')) return null
  return path
}

/** ENG-2202 — the finished pictures filed under this brand, newest first, each with short-lived view and download links. */
export async function listBrandImages(service: SupabaseClient, workspaceId: string): Promise<BrandImage[]> {
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, created_at, publisher_id, prompt, storage_path')
    .eq('client_workspace_id', workspaceId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(BRAND_IMAGES_LIMIT)
  if (error) throw new Error(`Brand images read failed: ${error.message}`)
  const bucket = service.storage.from(AI_IMAGE_BUCKET)
  return Promise.all(((data ?? []) as ImageRow[]).map(async (row) => {
    const path = brandImageFilePath(row)
    let viewUrl: string | null = null
    let downloadUrl: string | null = null
    if (path) {
      const extension = /\.([a-z0-9]{2,5})$/i.exec(path)?.[1] ?? 'png'
      const [view, download] = await Promise.all([
        bucket.createSignedUrl(path, LINK_SECONDS),
        bucket.createSignedUrl(path, LINK_SECONDS, { download: `picture-${row.id.slice(0, 8)}.${extension}` }),
      ])
      viewUrl = view.data?.signedUrl ?? null
      downloadUrl = download.data?.signedUrl ?? null
    }
    return { id: row.id, createdAt: row.created_at, prompt: row.prompt?.trim() ?? '', viewUrl, downloadUrl, postable: Boolean(path) }
  }))
}

/** The brand's connected accounts the Ads page can post to (the platforms ad posting supports). */
export async function brandPostingAccounts(service: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await service
    .from('social_connections')
    .select('platform')
    .eq('client_workspace_id', workspaceId)
    .eq('connected', true)
    .in('platform', ['youtube', 'instagram', 'tiktok'])
  if (error) return []
  return [...new Set(((data ?? []) as Array<{ platform: string }>).map((row) => row.platform))]
}
