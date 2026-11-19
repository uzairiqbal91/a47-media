/**
 * The storage links a post hands to the posting vendor.
 *
 * Preview links and these links are not the same set. A preview can sign a slide for the
 * person looking at it, then the confirm path used to send the stored public pointer.
 * Private buckets answer that pointer with "Bucket not found", and the vendor reports
 * a bare Invalid Request. Both the content publisher and the ad publisher call this module.
 */

import type { PostType } from '@/lib/social/posting-registry'
import { safeFetch } from '@/lib/net/safe-fetch'
import { sanitizeErrorForUser } from '@/lib/social/post-helpers'
import { redactVendorLog } from '@/lib/social/postforme-client'

/**
 * How long a signed storage link handed to the vendor stays valid.
 * One setting for content posts and ad posts. Six hours covers the vendor's fetch and a retry.
 * Playback links keep their own shorter life.
 */
export const VENDOR_MEDIA_TTL_SECONDS = 6 * 60 * 60

const PROBE_TIMEOUT_MS = 4_000

const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  x: 'X',
  linkedin: 'LinkedIn',
}

export type VendorMediaNoun = 'slides' | 'video' | 'picture' | 'media'

const SIGNING_FAILURE = /failed to sign media url for posting|cannot prepare media: storage path is missing/i

export function vendorPlatformLabel(platform?: string | null): string {
  if (!platform) return 'The network'
  return PLATFORM_LABELS[platform.toLowerCase()] ?? 'The network'
}

export function vendorMediaNoun(postType: PostType): VendorMediaNoun {
  switch (postType) {
    case 'carousel':
    case 'multi_photo':
    case 'multi_image_li':
      return 'slides'
    case 'video':
    case 'reel':
    case 'video_tweet':
      return 'video'
    case 'single_photo':
    case 'single_image':
    case 'single_image_li':
    case 'image_tweet':
      return 'picture'
    case 'text':
    case 'text_thread':
    case 'blog_post':
      return 'media'
    default: {
      const _exhaustive: never = postType
      return _exhaustive
    }
  }
}

export function vendorMediaUnreadable(platformLabel: string, noun: VendorMediaNoun): string {
  const what = noun === 'slides' ? 'the slides'
    : noun === 'video' ? 'the video'
    : noun === 'picture' ? 'the picture'
    : 'the media'
  return `${platformLabel} couldn't load ${what}. Nothing was posted.`
}

/** A stored public pointer for one of our buckets. The vendor cannot fetch it once the bucket is private. */
export function isOurPublicStorageUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (!parsed.pathname.includes('/object/public/')) return false
    const host = parsed.hostname
    return host.endsWith('.supabase.co') || host.endsWith('.supabase.in') || host === 'localhost' || host === '127.0.0.1'
  } catch {
    return false
  }
}

/** A signed storage link the vendor can fetch: `/object/sign/` plus a token. */
export function isSignedVendorUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.pathname.includes('/object/sign/') && parsed.searchParams.has('token')
  } catch {
    return false
  }
}

/**
 * Post for Me's bare "Invalid Request". A longer one ("caption is too long") stays on the
 * caption check. The bare one is a vendor rejection. Instagram's auth table matches the
 * word "invalid", so this stays distinct from a disconnected account.
 */
export function isBareVendorInvalidRequest(raw: string): boolean {
  const text = raw.replace(/^Post for Me API error:\s*/i, '').trim().toLowerCase().replace(/[.!]+$/, '')
  return text === 'invalid request'
}

function redactedDetails(details: readonly string[] | undefined): string[] {
  return (details ?? []).map((item) => redactVendorLog(item).trim()).filter(Boolean)
}

const REPLY_DETAIL_COUNT = 4
const REPLY_DETAIL_CHARS = 300

/** The reply names the problem. It does not repeat a host or an object path. */
function withoutUrls(value: string): string {
  return value
    .replace(/https?:\/\/[^\s)'"]+/gi, '')
    .replace(/(?:[a-z0-9-]+\.)*supabase\.co(?:\/[^\s)'"]*)?/gi, '')
    .replace(/storage\/v1\/[^\s)'"]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.;,])/g, '$1')
    .trim()
}

function cappedDetails(details: readonly string[]): string[] {
  const kept: string[] = []
  let used = 0
  for (const item of details) {
    if (kept.length >= REPLY_DETAIL_COUNT) break
    const separator = kept.length === 0 ? 0 : 2
    if (used + separator + item.length > REPLY_DETAIL_CHARS) {
      const room = REPLY_DETAIL_CHARS - used - separator
      if (room > 0) kept.push(item.slice(0, room).trim())
      break
    }
    kept.push(item)
    used += separator + item.length
  }
  return kept.filter(Boolean)
}

function vendorRejected(platform: string | null | undefined, details: readonly string[]): string {
  const label = vendorPlatformLabel(platform)
  const visible = cappedDetails(details)
  if (visible.length > 0) return `${label} rejected the post: ${visible.join('; ')}. Nothing was posted.`
  return `${label} rejected the post. Nothing was posted.`
}

export function postingFailureForPerson(
  raw: string,
  input: { platform?: string | null; hadMedia: boolean; noun: VendorMediaNoun; details?: readonly string[] },
): string {
  if (SIGNING_FAILURE.test(raw)) {
    return vendorMediaUnreadable(vendorPlatformLabel(input.platform), input.noun)
  }
  const details = cappedDetails(redactedDetails(input.details).map(withoutUrls).filter(Boolean))
  if (input.hadMedia && isBareVendorInvalidRequest(raw)) return vendorRejected(input.platform, details)
  const plain = withoutUrls(sanitizeErrorForUser(redactVendorLog(raw), input.platform))
  const missing = details.filter((item) => !plain.includes(item))
  if (missing.length === 0) return plain
  return `${plain} ${cappedDetails(missing).join('; ')}`
}

export function vendorMediaUrls(items: ReadonlyArray<{ url: string; thumbnail_url?: string | null }>): string[] {
  const urls: string[] = []
  for (const item of items) {
    if (item.url) urls.push(item.url)
    if (item.thumbnail_url) urls.push(item.thumbnail_url)
  }
  return urls
}

function urlForLog(url: string): string {
  try {
    const parsed = new URL(url)
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return url.slice(0, 160)
  }
}

type Probe = 'ok' | 'dead' | 'unsupported'

async function probeOnce(url: string, method: 'HEAD' | 'GET'): Promise<Probe> {
  try {
    const response = await safeFetch(url, {
      method,
      headers: method === 'GET' ? { Range: 'bytes=0-0' } : undefined,
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    })
    if (response.ok || response.status === 206) return 'ok'
    if (method === 'HEAD' && (response.status === 405 || response.status === 501)) return 'unsupported'
    return 'dead'
  } catch {
    return 'unsupported'
  }
}

/**
 * The same check the preview uses, pointed at the URL that will be sent.
 * HEAD first. A signed storage URL that answers and is not ok is a real miss.
 * A CDN that rejects HEAD still gets one ranged GET.
 */
export async function vendorUrlFetchable(url: string): Promise<boolean> {
  const head = await probeOnce(url, 'HEAD')
  if (head === 'ok') return true
  if (head === 'dead' && isSignedVendorUrl(url)) return false
  return (await probeOnce(url, 'GET')) === 'ok'
}

/**
 * Refuse before the vendor is called when a URL we are about to send cannot be fetched.
 * `failure` is the sentence the person sees. The address is logged without its token.
 */
export async function assertVendorMediaFetchable(urls: readonly string[], failure: string): Promise<void> {
  for (const url of urls) {
    if (!url) continue
    if (isOurPublicStorageUrl(url) || !(await vendorUrlFetchable(url))) {
      console.error('[vendor-media] media was not fetchable, so nothing was posted', { url: urlForLog(url) })
      throw new Error(failure)
    }
  }
}
