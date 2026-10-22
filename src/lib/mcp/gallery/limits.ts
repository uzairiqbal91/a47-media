import { checkRateLimit } from '@/lib/api/rate-limit'
import { GALLERY_RATE_MAX, GALLERY_RATE_WINDOW_MS } from '@/lib/mcp/gallery/constants'

export function galleryCallAllowed(publisherId: string, bucket: 'page' | 'refresh'): boolean {
  return checkRateLimit(
    `mcp-gallery:${bucket}:${publisherId}`,
    GALLERY_RATE_MAX,
    GALLERY_RATE_WINDOW_MS,
  ).allowed
}

/** App-only status polls. Separate bucket from gallery paging. */
export function statusCallAllowed(publisherId: string): boolean {
  return checkRateLimit(
    `mcp-generation-status:${publisherId}`,
    GALLERY_RATE_MAX,
    GALLERY_RATE_WINDOW_MS,
  ).allowed
}

/** Reference card pages. Separate from the browse gallery. */
export function referenceCallAllowed(publisherId: string): boolean {
  return checkRateLimit(
    `mcp-reference-images:${publisherId}`,
    GALLERY_RATE_MAX,
    GALLERY_RATE_WINDOW_MS,
  ).allowed
}
