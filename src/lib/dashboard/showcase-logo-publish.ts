import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  burnShowcaseLogo,
  extractShowcaseFrame,
  showcaseLogoChoice,
  showcaseLogoReady,
  showcaseVideoSize,
} from '@/lib/dashboard/showcase-logo-exec'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'

/**
 * Same hosts as `isAllowedVideoUrl`. Copied here so the logo route does not import the provider client.
 * A suffix matches the hostname or a subdomain, the same way the provider check does.
 */
const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'ark-content-generation-ap-southeast-1.bytepluses.com',
  'volces.com',
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',
  'tos-s-drcn-cn.cloud.huawei.com',
  'oss-accelerate.aliyuncs.com',
  'oss-cn-shanghai.aliyuncs.com',
  'files2.heygen.ai',
  'resource2.heygen.ai',
  'generativelanguage.googleapis.com',
  'klingai.com',
  'kechuangai.com',
  'fal.media',
  'cloudfront.net',
  'higgsfield.ai',
] as const

function hostnameOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
    return parsed.hostname.toLowerCase()
  } catch {
    return null
  }
}

function ownStorageHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!raw) return null
  try {
    return new URL(raw).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Our project storage, or a known video CDN. Anything else is refused before fetch. */
export function showcaseVideoUrlAllowed(url: string): boolean {
  const host = hostnameOf(url)
  if (!host) return false
  const own = ownStorageHost()
  if (own && host === own) return true
  return ALLOWED_VIDEO_HOSTS.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

const CLAIM_MS = 6 * 60 * 1000

export type StoredLogoRow = {
  id: string
  final_video_url?: string | null
  reviewed_by?: string | null
  model_key?: string | null
  logo_corner?: unknown
  logo_width_ratio?: unknown
  logo_margin_px?: unknown
}

function clip(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Showcase recreation failed'
  return message.slice(0, 200)
}

async function fetchAllowedVideo(url: string): Promise<Buffer> {
  let current = url
  for (let hop = 0; hop < 3; hop += 1) {
    if (!showcaseVideoUrlAllowed(current)) throw new Error('Showcase video URL is not on an allowed host')
    const response = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(120_000) })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) throw new Error('Showcase video URL redirected')
      current = new URL(location, current).toString()
      continue
    }
    if (!response.ok) throw new Error(`Could not read the 1080p file (${response.status})`)
    return Buffer.from(await response.arrayBuffer())
  }
  throw new Error('Showcase video URL redirected too many times')
}

async function readStoredVideo(service: SupabaseClient, url: string): Promise<Buffer> {
  if (!showcaseVideoUrlAllowed(url)) throw new Error('Showcase video URL is not on an allowed host')
  const own = ownStorageHost()
  const host = hostnameOf(url)
  if (own && host === own) {
    const marker = '/ai_videos/'
    const index = url.indexOf(marker)
    if (index >= 0) {
      const objectPath = decodeURIComponent(url.slice(index + marker.length).split('?')[0])
      const downloaded = await service.storage.from('ai_videos').download(objectPath)
      if (!downloaded.error && downloaded.data) return Buffer.from(await downloaded.data.arrayBuffer())
    }
  }
  return fetchAllowedVideo(url)
}

/**
 * Burn the stored logo plan onto a held 1080p file and publish it to Home.
 * Runs only where `showcaseFfmpegPath()` can see the staged binary.
 */
export async function publishStoredShowcaseLogo(
  service: SupabaseClient,
  row: StoredLogoRow,
  ffmpegPath?: string | null,
): Promise<'published' | 'waiting'> {
  const plan = showcaseLogoReady(row)
  if (!plan || !row.final_video_url?.startsWith('https://') || !row.reviewed_by) return 'waiting'
  const staleBefore = new Date(Date.now() - CLAIM_MS).toISOString()
  const claimed = await service
    .from('showcase_intake')
    .update({ generation_claimed_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'held')
    .or(`generation_claimed_at.is.null,generation_claimed_at.lt."${staleBefore}"`)
    .select('id')
    .maybeSingle()
  if (claimed.error) throw new Error('Unable to claim the showcase logo')
  if (!claimed.data) return 'waiting'
  try {
    const video = await readStoredVideo(service, row.final_video_url)
    const burned = await burnShowcaseLogo({
      video,
      corner: plan.corner,
      widthRatio: plan.widthRatio,
      marginPx: plan.marginPx,
      modelKey: row.model_key,
      ffmpegPath,
    })
    const stored = await uploadVideoToStorage(burned, row.reviewed_by, `${row.id}-logo`, service, true)
    let posterUrl: string | undefined
    try {
      const frame = await extractShowcaseFrame(burned, 0.5, ffmpegPath)
      const framePath = `showcase/${row.id}-frame.jpg`
      const uploaded = await service.storage.from('ai-generated-images').upload(framePath, frame, { contentType: 'image/jpeg', upsert: true })
      if (!uploaded.error) {
        posterUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai-generated-images/${framePath}`
      }
    } catch {
      // frame fallback preserves existing poster path
    }
    const { data, error } = await service
      .from('showcase_intake')
      .update({
        status: 'published',
        owned_video_url: stored.videoUrl,
        ...(posterUrl ? { owned_poster_path: posterUrl } : {}),
        generation_error: null,
        generation_claimed_at: null,
      })
      .eq('id', row.id)
      .eq('status', 'held')
      .select('id')
      .maybeSingle()
    if (error || !data) return 'waiting'
    return 'published'
  } catch (error) {
    console.error('[showcase-logo] burn failed', { id: row.id, error: clip(error) })
    await service
      .from('showcase_intake')
      .update({ generation_error: clip(error), generation_claimed_at: null })
      .eq('id', row.id)
      .eq('status', 'held')
    return 'waiting'
  }
}

export async function publishStoredShowcaseLogoById(
  service: SupabaseClient,
  id: string,
  ffmpegPath?: string | null,
): Promise<'published' | 'waiting'> {
  const { data, error } = await service
    .from('showcase_intake')
    .select('id, final_video_url, reviewed_by, model_key, logo_corner, logo_width_ratio, logo_margin_px')
    .eq('id', id)
    .eq('status', 'held')
    .maybeSingle()
  if (error || !data) return 'waiting'
  return publishStoredShowcaseLogo(service, data as StoredLogoRow, ffmpegPath)
}

/** Staff "Burn Logo & Publish to Home" for a held 1080p row. */
export async function publishHeldShowcaseInline(
  service: SupabaseClient,
  id: string,
  actorId: string,
  ffmpegPath: string,
  title?: string,
): Promise<{ success: true; id: string; ownedVideoUrl: string }> {
  try {
    return await publishHeldShowcaseOnce(service, id, actorId, ffmpegPath, title)
  } catch (error) {
    try {
      await service
        .from('showcase_intake')
        .update({ generation_error: clip(error), generation_claimed_at: null })
        .eq('id', id)
        .eq('status', 'held')
    } catch {
      // The original burn error is the one the caller should see.
    }
    throw error
  }
}

async function publishHeldShowcaseOnce(
  service: SupabaseClient,
  id: string,
  actorId: string,
  ffmpegPath: string,
  title?: string,
): Promise<{ success: true; id: string; ownedVideoUrl: string }> {
  const { data, error } = await service
    .from('showcase_intake')
    .select('id, status, model_key, final_video_url, settings, title, prompt')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) throw new Error('Showcase post not found')
  if (data.status !== 'held' || !data.final_video_url) {
    throw new Error('Showcase post is not waiting in held status with a 1080p video')
  }
  const videoBuffer = await readStoredVideo(service, data.final_video_url)
  const settings = (data.settings || {}) as Record<string, unknown>
  const dir = await mkdtemp(join(tmpdir(), 'showcase-held-probe-'))
  let probedWidth = typeof settings.width === 'number' ? settings.width : 1920
  let probedHeight = typeof settings.height === 'number' ? settings.height : 1080
  try {
    const probePath = join(dir, 'in.mp4')
    await writeFile(probePath, videoBuffer)
    const probed = await showcaseVideoSize(probePath, ffmpegPath)
    probedWidth = probed.width
    probedHeight = probed.height
  } catch {
    // Settings stay the fallback when the file cannot be measured.
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  const logoPlan = showcaseLogoChoice({
    width: probedWidth,
    height: probedHeight,
    aspectRatio: typeof settings.aspectRatio === 'string' ? settings.aspectRatio : null,
  })
  const burnedVideo = await burnShowcaseLogo({
    video: videoBuffer,
    corner: logoPlan.logo_corner,
    widthRatio: logoPlan.logo_width_ratio,
    marginPx: logoPlan.logo_margin_px,
    modelKey: data.model_key || undefined,
    ffmpegPath,
  })
  const posterFrame = await extractShowcaseFrame(burnedVideo, 0.5, ffmpegPath)
  const videoStoragePath = `showcase/${data.id}-owned.mp4`
  const posterStoragePath = `showcase/${data.id}-poster.jpg`
  const uploadVideo = await service.storage.from('ai_videos').upload(videoStoragePath, burnedVideo, {
    contentType: 'video/mp4',
    upsert: true,
  })
  if (uploadVideo.error) throw new Error(`Failed to upload burned video: ${uploadVideo.error.message}`)
  const uploadPoster = await service.storage.from('ai_videos').upload(posterStoragePath, posterFrame, {
    contentType: 'image/jpeg',
    upsert: true,
  })
  if (uploadPoster.error) throw new Error(`Failed to upload poster frame: ${uploadPoster.error.message}`)
  const ownedVideoUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${videoStoragePath}`
  const ownedPosterPath = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${posterStoragePath}`
  const nowIso = new Date().toISOString()
  const { error: updateError } = await service
    .from('showcase_intake')
    .update({
      status: 'published',
      title: title?.trim() || data.title,
      owned_video_url: ownedVideoUrl,
      owned_poster_path: ownedPosterPath,
      logo_corner: logoPlan.logo_corner,
      logo_width_ratio: logoPlan.logo_width_ratio,
      logo_margin_px: logoPlan.logo_margin_px,
      reviewed_by: actorId,
      reviewed_at: nowIso,
      source_published_at: nowIso,
      generation_error: null,
      generation_claimed_at: null,
    })
    .eq('id', data.id)
  if (updateError) throw new Error(`Failed to publish showcase post: ${updateError.message}`)
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  return { success: true, id: data.id, ownedVideoUrl }
}
