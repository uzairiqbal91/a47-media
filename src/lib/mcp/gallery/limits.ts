import { checkRateLimit } from '@/lib/api/rate-limit'
import { GALLERY_RATE_MAX, GALLERY_RATE_WINDOW_MS } from '@/lib/mcp/gallery/constants'

export function galleryCallAllowed(publisherId: string, bucket: 'page' | 'refresh'): boolean {
  return checkRateLimit(
    `mcp-gallery:${bucket}:${publisherId}`,
    GALLERY_RATE_MAX,
    GALLERY_RATE_WINDOW_MS,
  ).allowed
}
