import { revalidateShowcaseHome } from '@/lib/dashboard/showcase-card-cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import { makeShowcaseCardFiles } from '@/lib/dashboard/showcase-logo-exec'
import { SHOWCASE_VIDEO_BUCKET, showcaseStorageTarget } from '@/lib/dashboard/showcase-playback'

/**
 * ENG-1316 Part B: the light files a Home card plays, kept in the post's `settings.card`.
 * No new column: `settings` is already read with every card.
 */
export type ShowcaseCardMedia = {
  /** 480p, 4 s, silent MP4 in `ai_videos`. */
  video: string
  /** WebP (or JPEG) still of the preview's first frame, in `ai_videos`. */
  poster: string
  /** The published video's own size, so Home keeps its ratio. */
  width: number
  height: number
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function readShowcaseCardMedia(settings: unknown): ShowcaseCardMedia | null {
  if (!settings || typeof settings !== 'object') return null
  const card = (settings as Record<string, unknown>).card
  if (!card || typeof card !== 'object') return null
  const { video, poster, width, height } = card as Record<string, unknown>
  if (typeof video !== 'string' || typeof poster !== 'string') return null
  if (showcaseStorageTarget(video)?.bucket !== SHOWCASE_VIDEO_BUCKET) return null
  if (showcaseStorageTarget(poster)?.bucket !== SHOWCASE_VIDEO_BUCKET) return null
  const w = positive(width)
  const h = positive(height)
  if (!w || !h) return null
  return { video, poster, width: w, height: h }
}

/**
 * The post's settings with this publish's card files. When none were made, any older ones are
 * dropped too: after Run Again or an unpublish the post has a new video, and Home must not play
 * the old one's card. Without files the full video plays and the backfill tries again.
 */
export function withShowcaseCardMedia(settings: Record<string, unknown>, card: ShowcaseCardMedia | null): Record<string, unknown> {
  const next = { ...settings }
  delete next.card
  delete next.cardError
  return card ? { ...next, card } : next
}

function objectUrl(path: string): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${SHOWCASE_VIDEO_BUCKET}/${path}`
}

/**
 * Make and store the card files for one post from its published (logo) video. Never throws: a post
 * without card files still plays its full video on Home, so a failure here must not stop a publish.
 */
export async function storeShowcaseCardMedia(
  service: SupabaseClient,
  id: string,
  video: Buffer,
  ffmpegPath?: string | null,
): Promise<ShowcaseCardMedia | null> {
  try {
    const files = await makeShowcaseCardFiles(video, ffmpegPath)
    const videoPath = `showcase/${id}-card.mp4`
    const posterPath = `showcase/${id}-card.${files.posterType === 'image/webp' ? 'webp' : 'jpg'}`
    const bucket = service.storage.from(SHOWCASE_VIDEO_BUCKET)
    const [storedVideo, storedPoster] = await Promise.all([
      bucket.upload(videoPath, files.video, { contentType: 'video/mp4', upsert: true, cacheControl: '31536000' }),
      bucket.upload(posterPath, files.poster, { contentType: files.posterType, upsert: true, cacheControl: '31536000' }),
    ])
    if (storedVideo.error || storedPoster.error) {
      throw new Error(storedVideo.error?.message ?? storedPoster.error?.message ?? 'upload failed')
    }
    return { video: objectUrl(videoPath), poster: objectUrl(posterPath), width: files.width, height: files.height }
  } catch (error) {
    console.warn('[showcase] card files not made', { id, error: error instanceof Error ? error.message : error })
    return null
  }
}

type BackfillRow = { id: string; settings: unknown; owned_video_url: string | null; final_video_url: string | null }

/**
 * One published post that has no card files yet, newest first. The scheduled logo run calls this
 * when no held post is waiting, so older posts get their light files one a minute. A post that fails
 * is marked `cardError` and skipped after that.
 */
export async function backfillOneShowcaseCard(
  service: SupabaseClient,
  ffmpegPath: string,
): Promise<{ id: string; outcome: 'made' | 'failed' } | null> {
  const { data, error } = await service
    .from('showcase_intake')
    .select('id, settings, owned_video_url, final_video_url')
    .eq('status', 'published')
    .is('settings->card', null)
    .is('settings->cardError', null)
    .order('reviewed_at', { ascending: false })
    .limit(1)
  if (error) throw new Error('Unable to read showcase posts for card files')
  const row = (data?.[0] ?? null) as BackfillRow | null
  if (!row) return null
  const settings = row.settings && typeof row.settings === 'object' ? row.settings as Record<string, unknown> : {}
  const source = [row.owned_video_url, row.final_video_url]
    .map((url) => showcaseStorageTarget(url))
    .find((target) => target?.bucket === SHOWCASE_VIDEO_BUCKET)
  let card: ShowcaseCardMedia | null = null
  if (source) {
    const downloaded = await service.storage.from(SHOWCASE_VIDEO_BUCKET).download(source.path)
    if (!downloaded.error && downloaded.data) {
      card = await storeShowcaseCardMedia(service, row.id, Buffer.from(await downloaded.data.arrayBuffer()), ffmpegPath)
    }
  }
  const next = card
    ? { ...settings, card }
    : { ...settings, cardError: source ? 'Card files could not be made' : 'No stored video to make card files from' }
  const { error: updateError } = await service
    .from('showcase_intake')
    .update({ settings: next })
    .eq('id', row.id)
    .eq('status', 'published')
  if (updateError) throw new Error('Unable to save showcase card files')
  if (card) revalidateShowcaseHome()
  return { id: row.id, outcome: card ? 'made' : 'failed' }
}
