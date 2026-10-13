import sharp from 'sharp'

/** Raw byte budget for one MCP image content block (~1 MB). */
export const MCP_IMAGE_PREVIEW_MAX_BYTES = 1_048_576

export const MCP_IMAGE_PREVIEW_TOO_LARGE = 'Preview too large; open the link.'

export type McpImageBlock = {
  data: string
  mimeType: string
}

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

export type ImagePreviewFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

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

async function shrinkToBudget(bytes: Buffer): Promise<McpImageBlock | null> {
  try {
    const out = await sharp(bytes)
      .rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer()
    if (out.byteLength > MCP_IMAGE_PREVIEW_MAX_BYTES) return null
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
): Promise<{ image: McpImageBlock } | { image: null; note?: string }> {
  const trimmed = url.trim()
  if (!trimmed) return { image: null }
  const maxBytes = options?.maxBytes ?? MCP_IMAGE_PREVIEW_MAX_BYTES
  const fetchImpl = options?.fetchImpl ?? fetch

  let response: Response
  try {
    response = await fetchImpl(trimmed, {
      redirect: 'follow',
      headers: { accept: 'image/*,*/*;q=0.8' },
    })
  } catch {
    return { image: null }
  }
  if (!response.ok) return { image: null }

  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes * 4) {
    return { image: null, note: MCP_IMAGE_PREVIEW_TOO_LARGE }
  }

  let buffer: Buffer
  try {
    const ab = await response.arrayBuffer()
    buffer = Buffer.from(ab)
  } catch {
    return { image: null }
  }
  if (buffer.byteLength === 0) return { image: null }

  const mime = normalizeMime(response.headers.get('content-type')) ?? sniffMime(buffer)
  if (!mime) return { image: null }

  if (buffer.byteLength <= maxBytes) {
    return { image: { data: buffer.toString('base64'), mimeType: mime } }
  }

  const shrunk = await shrinkToBudget(buffer)
  if (shrunk) return { image: shrunk }
  return { image: null, note: MCP_IMAGE_PREVIEW_TOO_LARGE }
}
