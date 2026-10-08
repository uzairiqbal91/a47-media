import { isAllowedClientVideoDownloadUrl } from '@/lib/ai/ai-video-providers'
import { tosPublicHostname } from '@/lib/storage/tos-client'

/**
 * Hosts a download button can hand to `/api/media/download`.
 *
 * Own storage is the configured Supabase project host (not `*.supabase.co`) and the
 * exact BytePlus TOS host from the bucket and endpoint settings, including their
 * built-in fallbacks. Pending or failed re-uploads still point at the provider CDN
 * in the client video list (`*.volces.com`, `*.fal.media`, DashScope, Kling).
 * Images, heroes, carousels, voice, layers, and private-bucket signed URLs are on
 * the Supabase host. Third-party article photos are not.
 */
const SUPABASE_URL_ENV_KEYS = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_URL'] as const

export class MediaDownloadUrlRejected extends Error {
  constructor() {
    super('URL is not allowed')
    this.name = 'MediaDownloadUrlRejected'
  }
}

function configuredSupabaseHosts(): string[] {
  const hosts: string[] = []
  for (const key of SUPABASE_URL_ENV_KEYS) {
    const raw = process.env[key]?.trim()
    if (!raw) continue
    try {
      const parsed = new URL(raw)
      if (parsed.protocol !== 'https:') continue
      const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
      if (!host || host === 'localhost' || hosts.includes(host)) continue
      hosts.push(host)
    } catch {
      // A malformed env value allows nothing from that variable.
    }
  }
  return hosts
}

function isOwnSupabaseHost(hostname: string): boolean {
  return configuredSupabaseHosts().some((host) => hostname === host)
}

function isOwnTosHost(hostname: string): boolean {
  const host = tosPublicHostname()
  return host !== null && hostname === host
}

export function isAllowedMediaDownloadUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  if (parsed.port && parsed.port !== '443') return false
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '')
  if (!hostname) return false
  if (isOwnSupabaseHost(hostname)) return true
  if (isOwnTosHost(hostname)) return true
  return isAllowedClientVideoDownloadUrl(url)
}

export function assertAllowedMediaDownloadUrl(url: string): void {
  if (!isAllowedMediaDownloadUrl(url)) throw new MediaDownloadUrlRejected()
}
