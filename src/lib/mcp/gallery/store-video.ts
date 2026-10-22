import type { SupabaseClient } from '@supabase/supabase-js'
import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import { isAllowedMediaPreviewUrl } from '@/lib/mcp/preview-fetch'
import { downloadAndUploadVideo } from '@/lib/storage/upload-video'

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
    const response = await fetch(url, {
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
    .select('id,publisher_id,status,video_url,provider_video_url,storage_path,reupload_status')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error || !data || data.status !== 'completed') return false
  // The reupload cron or the status check is copying this clip now (ENG-1497).
  if (data.reupload_status === 'uploading') return false
  const storagePath = typeof data.storage_path === 'string' ? data.storage_path : ''
  if (storagePath.startsWith(`${publisherId}/`)) return false

  const candidates = [data.provider_video_url, data.video_url].filter(
    (url): url is string => typeof url === 'string' && isAllowedClientVideoDownloadUrl(url),
  )
  for (const url of candidates) {
    if (!(await stillVideo(url))) continue
    const result = await downloadAndUploadVideo({
      videoUrl: url,
      publisherId,
      rowId: id,
      serviceClient: supabase,
      upsert: true,
    })
    if (!result.ok) continue
    const { error: updateError } = await supabase
      .from('ai_video_generations')
      .update({
        video_url: result.videoUrl,
        storage_path: result.storagePath,
        storage_provider: result.storageProvider,
        reupload_status: 'completed',
        reupload_completed_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('publisher_id', publisherId)
    if (!updateError) return true
  }
  return false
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
