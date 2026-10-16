import sharp from 'sharp'
import {
  fitsEncodedPreviewBudget,
  readAllowlistedPreview,
  type PreviewFetch,
} from '@/lib/mcp/preview-fetch'

/**
 * Encoded budget for one MCP image content block (~1 MB of base64).
 * The download may read more so a larger original can be shrunk, and that read has its own hard stop.
 */
export const MCP_IMAGE_PREVIEW_MAX_BYTES = 1_048_576

/** Hard stop on bytes read from storage. Never unbounded, including when content-length is missing. */
export const MCP_IMAGE_PREVIEW_DOWNLOAD_MAX_BYTES = 4_194_304

export function imagePreviewDownloadMax(encodedBudget: number): number {
  return Math.max(encodedBudget, Math.min(encodedBudget * 4, MCP_IMAGE_PREVIEW_DOWNLOAD_MAX_BYTES))
}

export const MCP_IMAGE_PREVIEW_TOO_LARGE = 'Preview too large; open the link.'

export type McpImageBlock = {
  data: string
  mimeType: string
}

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export type ImagePreviewFetch = PreviewFetch

function normalizeMime(value: string | null): string | null {
  if (!value) return null
  const mime = value.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!ALLOWED_MIME.has(mime)) return null
  return mime
}

function sniffMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 8
    && bytes[0] === 0x89
    && bytes[1] === 0x50
    && bytes[2] === 0x4e
    && bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (
    bytes.length >= 6
    && bytes[0] === 0x47
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x38
    && (bytes[4] === 0x39 || bytes[4] === 0x37)
    && bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  return null
}

async function shrinkToBudget(bytes: Buffer, maxBytes: number): Promise<McpImageBlock | null> {
  try {
    const out = await sharp(bytes)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
    if (!fitsEncodedPreviewBudget(out.byteLength, maxBytes)) return null
    return { data: out.toString('base64'), mimeType: 'image/webp' }
  } catch {
    return null
  }
}

/**
 * Download an owned image URL for an MCP `image` content block.
 * Call only after publisher ownership is confirmed. Fail-open: null means text+link only.
 */
export async function fetchOwnedImagePreview(
  url: string,
  options?: {
    fetchImpl?: ImagePreviewFetch
    maxBytes?: number
  },
): Promise<{ image: McpImageBlock | null; note?: string }> {
  const trimmed = url.trim()
  if (!trimmed) return { image: null }
  const maxBytes = options?.maxBytes ?? MCP_IMAGE_PREVIEW_MAX_BYTES
  const downloaded = await readAllowlistedPreview(trimmed, {
    fetchImpl: options?.fetchImpl,
    maxBytes: imagePreviewDownloadMax(maxBytes),
    accept: 'image/*,*/*;q=0.8',
  })
  if (!downloaded.ok) {
    if (downloaded.reason === 'too_large') return { image: null, note: MCP_IMAGE_PREVIEW_TOO_LARGE }
    return { image: null }
  }

  const buffer = downloaded.bytes
  const mime = normalizeMime(downloaded.contentType) ?? sniffMime(buffer)
  if (!mime) return { image: null }

  if (fitsEncodedPreviewBudget(buffer.byteLength, maxBytes)) {
    return { image: { data: buffer.toString('base64'), mimeType: mime } }
  }

  const shrunk = await shrinkToBudget(buffer, maxBytes)
  if (shrunk) return { image: shrunk }
  return { image: null, note: MCP_IMAGE_PREVIEW_TOO_LARGE }
}
