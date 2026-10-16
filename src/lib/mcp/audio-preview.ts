import {
  fitsEncodedPreviewBudget,
  readAllowlistedPreview,
  type PreviewFetch,
} from '@/lib/mcp/preview-fetch'

/** Encoded budget for one MCP audio content block (~2 MB of base64). Audio cannot be shrunk. */
export const MCP_AUDIO_PREVIEW_MAX_BYTES = 2_097_152

export const MCP_AUDIO_PREVIEW_TOO_LARGE = 'Preview too large; open the link.'

export type McpAudioBlock = {
  data: string
  mimeType: string
}

const ALLOWED_MIME = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'audio/x-flac',
])

/** Canonical MIME for MCP clients (mp3 / wav aliases → one form). */
function canonicalizeMime(mime: string): string {
  switch (mime) {
    case 'audio/mp3':
      return 'audio/mpeg'
    case 'audio/wave':
    case 'audio/x-wav':
      return 'audio/wav'
    case 'audio/x-flac':
      return 'audio/flac'
    default:
      return mime
  }
}

export type AudioPreviewFetch = PreviewFetch

function normalizeMime(value: string | null): string | null {
  if (!value) return null
  const mime = value.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!ALLOWED_MIME.has(mime)) return null
  return canonicalizeMime(mime)
}

function sniffMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 3
    && bytes[0] === 0x49
    && bytes[1] === 0x44
    && bytes[2] === 0x33
  ) {
    return 'audio/mpeg'
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
    return 'audio/mpeg'
  }
  if (
    bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x41
    && bytes[10] === 0x56
    && bytes[11] === 0x45
  ) {
    return 'audio/wav'
  }
  if (
    bytes.length >= 4
    && bytes[0] === 0x4f
    && bytes[1] === 0x67
    && bytes[2] === 0x67
    && bytes[3] === 0x53
  ) {
    return 'audio/ogg'
  }
  if (
    bytes.length >= 4
    && bytes[0] === 0x66
    && bytes[1] === 0x4c
    && bytes[2] === 0x61
    && bytes[3] === 0x43
  ) {
    return 'audio/flac'
  }
  // ISO BMFF (m4a / mp4 audio): ....ftyp
  if (
    bytes.length >= 8
    && bytes[4] === 0x66
    && bytes[5] === 0x74
    && bytes[6] === 0x79
    && bytes[7] === 0x70
  ) {
    return 'audio/mp4'
  }
  return null
}

/**
 * Download an owned audio URL for an MCP `audio` content block.
 * Call only after publisher ownership is confirmed. Fail-open: null means text+link only.
 */
export async function fetchOwnedAudioPreview(
  url: string,
  options?: {
    fetchImpl?: AudioPreviewFetch
    maxBytes?: number
  },
): Promise<{ audio: McpAudioBlock | null; note?: string }> {
  const trimmed = url.trim()
  if (!trimmed) return { audio: null }
  const maxBytes = options?.maxBytes ?? MCP_AUDIO_PREVIEW_MAX_BYTES
  const downloaded = await readAllowlistedPreview(trimmed, {
    fetchImpl: options?.fetchImpl,
    maxBytes,
    accept: 'audio/*,*/*;q=0.8',
  })
  if (!downloaded.ok) {
    if (downloaded.reason === 'too_large') return { audio: null, note: MCP_AUDIO_PREVIEW_TOO_LARGE }
    return { audio: null }
  }

  const buffer = downloaded.bytes
  const mime = normalizeMime(downloaded.contentType) ?? sniffMime(buffer)
  if (!mime) return { audio: null }
  if (!fitsEncodedPreviewBudget(buffer.byteLength, maxBytes)) {
    return { audio: null, note: MCP_AUDIO_PREVIEW_TOO_LARGE }
  }
  return { audio: { data: buffer.toString('base64'), mimeType: mime } }
}
