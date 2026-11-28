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
import { revalidateShowcaseHome } from '@/lib/dashboard/showcase-card-cache'
import { storeShowcaseCardMedia, withShowcaseCardMedia } from '@/lib/dashboard/showcase-card-media'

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

/**
 * How long a logo claim holds. Longer than the logo route's `maxDuration` (600s in
 * `src/app/api/internal/showcase-logo/route.ts`), so a claim never lapses while the run that took
 * it is still burning. Raise both together; route.test.ts checks they stay in step.
 */
export const SHOWCASE_LOGO_CLAIM_MS = 11 * 60 * 1000
const CLAIM_MS = SHOWCASE_LOGO_CLAIM_MS
/** A failed burn waits this long before the scheduled run tries the post again. */
const LOGO_RETRY_MS = 10 * 60 * 1000
/** After this many failed burns the post waits for staff "Burn Logo & Publish" (ENG-1520). */
export const LOGO_BURN_FAILURE_LIMIT = 3
/**
 * Held posts read per page, oldest review first. Stopped and backing-off posts stay `held`, so they
 * must not fill this page and hide a newer post that is ready.
 */
const LOGO_CANDIDATE_PAGE = 25
/** Stop scanning after this many held posts. A cron run stays one or a few indexed reads. */
const LOGO_CANDIDATE_SCAN = 200

export type StoredLogoRow = {
  id: string
  settings?: unknown
  final_video_url?: string | null
  owned_video_url?: string | null
  reviewed_by?: string | null
  model_key?: string | null
  generation_claimed_at?: string | null
  logo_corner?: unknown
  logo_width_ratio?: unknown
  logo_margin_px?: unknown
}

const LOGO_ROW_COLUMNS = 'id, settings, final_video_url, owned_video_url, reviewed_by, model_key, generation_claimed_at, logo_corner, logo_width_ratio, logo_margin_px'

function clip(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Showcase recreation failed'
  return message.slice(0, 200)
}

function settingsRecord(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : {}
}

/** Failed burns recorded on the post since its 1080p file was stored or staff last published it. */
export function logoBurnFailures(settings: unknown): { count: number; lastFailedAt: string | null } {
  const record = settingsRecord(settings)
  const count = typeof record.logoBurnFailures === 'number' && Number.isFinite(record.logoBurnFailures) ? record.logoBurnFailures : 0
  const lastFailedAt = typeof record.logoBurnFailedAt === 'string' ? record.logoBurnFailedAt : null
  return { count, lastFailedAt }
}

/** The settings without the failure count. Every other key is kept. */
export function withoutLogoBurnFailures<T extends Record<string, unknown>>(settings: T): T {
  const next = { ...settings }
  delete next.logoBurnFailures
  delete next.logoBurnFailedAt
  return next
}

/** False once the post failed LOGO_BURN_FAILURE_LIMIT times, and for LOGO_RETRY_MS after any failure. */
export function logoBurnDue(settings: unknown, now = Date.now()): boolean {
  const { count, lastFailedAt } = logoBurnFailures(settings)
  if (count >= LOGO_BURN_FAILURE_LIMIT) return false
  if (count === 0 || !lastFailedAt) return true
  const failedAt = Date.parse(lastFailedAt)
  return !Number.isFinite(failedAt) || now - failedAt >= LOGO_RETRY_MS
}

function claimedRecently(claimedAt: string | null | undefined, now: number): boolean {
  if (!claimedAt) return false
  const at = Date.parse(claimedAt)
  return Number.isFinite(at) && now - at < CLAIM_MS
}

function showcaseLogoCandidateReady(row: StoredLogoRow, now: number): boolean {
  return showcaseLogoReady(row) !== null
    && row.final_video_url?.startsWith('https://') === true
    && !row.owned_video_url?.startsWith('https://')
    && Boolean(row.reviewed_by)
    && !claimedRecently(row.generation_claimed_at, now)
    && logoBurnDue(row.settings, now)
}

/**
 * The held post the scheduled logo run should burn next, oldest review first: logo plan stored,
 * 1080p file stored, a staff owner, not on Home yet, not claimed by another run, and not stopped or backing off
 * after a failed burn. Nothing waiting is one read. A full page of stopped burns is skipped, so those
 * posts cannot block a newer one. Null when nothing in the scan is waiting.
 */
export async function nextShowcaseLogoPost(service: SupabaseClient, now = Date.now()): Promise<StoredLogoRow | null> {
  for (let from = 0; from < LOGO_CANDIDATE_SCAN; from += LOGO_CANDIDATE_PAGE) {
    const to = Math.min(from + LOGO_CANDIDATE_PAGE, LOGO_CANDIDATE_SCAN) - 1
    const { data, error } = await service
      .from('showcase_intake')
      .select(LOGO_ROW_COLUMNS)
      .eq('status', 'held')
      .not('logo_corner', 'is', null)
      .order('reviewed_at', { ascending: true })
      .range(from, to)
    if (error) throw new Error('Unable to read held showcase posts')
    const rows = (data ?? []) as StoredLogoRow[]
    const ready = rows.find((row) => showcaseLogoCandidateReady(row, now))
    if (ready) return ready
    if (rows.length < to - from + 1) return null
  }
  return null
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
 * Count one failed burn on the post (its other settings keys are kept) and release the claim.
 * The third failure says so on the review card and the scheduled run stops picking the post up.
 */
async function recordLogoBurnFailure(service: SupabaseClient, id: string, settings: unknown, reason: string): Promise<'waiting' | 'failed'> {
  const current = settingsRecord(settings)
  const count = logoBurnFailures(current).count + 1
  const stopped = count >= LOGO_BURN_FAILURE_LIMIT
  await service
    .from('showcase_intake')
    .update({
      settings: { ...current, logoBurnFailures: count, logoBurnFailedAt: new Date().toISOString() },
      generation_error: stopped ? `Logo failed ${LOGO_BURN_FAILURE_LIMIT} times: ${reason}` : reason,
      generation_claimed_at: null,
    })
    .eq('id', id)
    .eq('status', 'held')
  return stopped ? 'failed' : 'waiting'
}

/**
 * Burn the stored logo plan onto a held 1080p file and publish it to Home.
 * Runs only where `showcaseFfmpegPath()` can see the staged binary. `failed` means the post just
 * hit LOGO_BURN_FAILURE_LIMIT and now waits for staff.
 */
export async function publishStoredShowcaseLogo(
  service: SupabaseClient,
  row: StoredLogoRow,
  ffmpegPath?: string | null,
): Promise<'published' | 'waiting' | 'failed'> {
  const plan = showcaseLogoReady(row)
  if (!plan || !row.final_video_url?.startsWith('https://') || !row.reviewed_by) return 'waiting'
  const staleBefore = new Date(Date.now() - CLAIM_MS).toISOString()
  const claimed = await service
    .from('showcase_intake')
    .update({ generation_claimed_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'held')
    .or(`generation_claimed_at.is.null,generation_claimed_at.lt."${staleBefore}"`)
    .select('id, settings')
    .maybeSingle()
  if (claimed.error) throw new Error('Unable to claim the showcase logo')
  if (!claimed.data) return 'waiting'
  const claimedSettings = (claimed.data as { settings?: unknown }).settings ?? row.settings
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
    // ENG-1316 Part B: the light preview and still Home plays.
    const card = await storeShowcaseCardMedia(service, row.id, burned, ffmpegPath)
    const { data, error } = await service
      .from('showcase_intake')
      .update({
        status: 'published',
        owned_video_url: stored.videoUrl,
        ...(posterUrl ? { owned_poster_path: posterUrl } : {}),
        settings: withShowcaseCardMedia(settingsRecord(claimedSettings), card),
        generation_error: null,
        generation_claimed_at: null,
      })
      .eq('id', row.id)
      .eq('status', 'held')
      .select('id')
      .maybeSingle()
    if (error || !data) return 'waiting'
    revalidateShowcaseHome()
    return 'published'
  } catch (error) {
    console.error('[showcase-logo] burn failed', { id: row.id, error: clip(error) })
    return recordLogoBurnFailure(service, row.id, claimedSettings, clip(error))
  }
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
  const settings = settingsRecord(data.settings)
  if (logoBurnFailures(settings).count > 0) {
    // Staff asked for this burn: the scheduled run gets a fresh set of tries if it fails too.
    await service
      .from('showcase_intake')
      .update({ settings: withoutLogoBurnFailures(settings), generation_error: null })
      .eq('id', data.id)
      .eq('status', 'held')
  }
  const videoBuffer = await readStoredVideo(service, data.final_video_url)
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
  const card = await storeShowcaseCardMedia(service, data.id, burnedVideo, ffmpegPath)
  const nowIso = new Date().toISOString()
  const { error: updateError } = await service
    .from('showcase_intake')
    .update({
      status: 'published',
      title: title?.trim() || data.title,
      settings: withShowcaseCardMedia(withoutLogoBurnFailures(settings), card),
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
  revalidateShowcaseHome()
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')
  return { success: true, id: data.id, ownedVideoUrl }
}
