import { videoStillFromOptions } from '@/lib/ai/video-still'
import {
  fetchOwnedImagePreview,
  type ImagePreviewFetch,
  type McpImageBlock,
} from '@/lib/mcp/image-preview'

/**
 * Resolve a cheap poster URL for an owned video.
 * Prefer an explicit poster, then first-frame / i2v input images already stored on the job.
 * Never invent a poster or run a paid generate. MCP has no video content type.
 * Callers turn this URL into an MCP image block via fetchOwnedImagePreview.
 */
export function resolveVideoPosterUrl(
  options: unknown,
  posterUrl?: string | null,
): string | null {
  const explicit = typeof posterUrl === 'string' ? posterUrl.trim() : ''
  if (explicit) return explicit

  if (!options || typeof options !== 'object' || Array.isArray(options)) return null
  const opts = options as Record<string, unknown>

  for (const key of [
    'firstFrameUrl',
    'imgUrl',
    'img_url',
    'imageUrl',
    'inputImageUrl',
  ] as const) {
    const value = opts[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }

  if (Array.isArray(opts.references)) {
    for (const ref of opts.references) {
      if (!ref || typeof ref !== 'object' || Array.isArray(ref)) continue
      const row = ref as Record<string, unknown>
      const role = typeof row.role === 'string' ? row.role : typeof row.type === 'string' ? row.type : ''
      if (role !== 'first_frame') continue
      const url = typeof row.url === 'string' ? row.url.trim() : ''
      if (url) return url
    }
  }

  return videoStillFromOptions(options)
}

/**
 * Download a poster for an MCP `image` content block after ownership is confirmed.
 * Fail-open: null image means text + video link only.
 */
export async function fetchOwnedVideoPosterPreview(
  posterUrl: string,
  options?: {
    fetchImpl?: ImagePreviewFetch
    maxBytes?: number
  },
): Promise<{ image: McpImageBlock | null; note?: string }> {
  return fetchOwnedImagePreview(posterUrl, options)
}
