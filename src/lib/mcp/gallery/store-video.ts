import type { SupabaseClient } from '@supabase/supabase-js'
import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import { isAllowedMediaPreviewUrl } from '@/lib/mcp/preview-fetch'
import { safeFetch } from '@/lib/net/safe-fetch'
import { persistProviderVideo } from '@/lib/storage/persist-provider-video'
import { reuploadRetryOpen } from '@/lib/storage/reupload-claim'

/**
 * Provider CDNs are temporary. Volces signatures last about a day, and DashScope
 * signatures expire too. Copy a clip that still downloads into our video bucket
 * and play that signed file. A dead provider link cannot be rebuilt.
 */
const PROBE_TIMEOUT_MS = 8_000

type GalleryVideoRow = {
  id: string
  type: string
  status: string
  mediaUrl: string | null
}

async function stillVideo(url: string): Promise<boolean> {
  try {
    const response = await safeFetch(url, {
      method: 'GET',
      headers: { range: 'bytes=0-0' },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    const type = response.headers.get('content-type') ?? ''
    await response.body?.cancel().catch(() => undefined)
    return (response.ok || response.status === 206) && type.startsWith('video/')
  } catch {
    return false
  }
}

async function copyOne(
  supabase: SupabaseClient,
  publisherId: string,
  id: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('id,publisher_id,status,video_url,provider_video_url,storage_path,completed_at')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data || data.status !== 'completed') return false
  const storagePath = typeof data.storage_path === 'string' ? data.storage_path : ''
  if (storagePath.startsWith(`${publisherId}/`)) return false

  const completedAt = typeof data.completed_at === 'string' ? data.completed_at : null
  if (!reuploadRetryOpen(completedAt)) {
    await persistProviderVideo(supabase, id, { pastWindow: true })
    return false
  }

  const candidates = [data.provider_video_url, data.video_url].filter(
    (url): url is string => typeof url === 'string' && isAllowedClientVideoDownloadUrl(url),
  )
  let reachable = false
  for (const url of candidates) {
    if (await stillVideo(url)) {
      reachable = true
      break
    }
  }
  if (!reachable) return false

  const saved = await persistProviderVideo(supabase, id, { pastWindow: true })
  return saved.ok && !saved.alreadyStored
}

export async function storeReachableProviderVideos(
  supabase: SupabaseClient,
  publisherId: string,
  items: GalleryVideoRow[],
): Promise<string[]> {
  const saved: string[] = []
  for (const item of items) {
    if (item.type !== 'video' || item.status !== 'completed' || !item.mediaUrl) continue
    if (isAllowedMediaPreviewUrl(item.mediaUrl)) continue
    if (!isAllowedClientVideoDownloadUrl(item.mediaUrl)) continue
    if (await copyOne(supabase, publisherId, item.id)) saved.push(item.id)
  }
  return saved
}
