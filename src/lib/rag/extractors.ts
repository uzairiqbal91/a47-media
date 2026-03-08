import type { DocumentFileType } from '@/types/brand-rag'
import { ExtractionError } from './errors'

interface ExtractionResult {
  text: string
  metadata: Record<string, unknown>
}

const MAX_URL_BODY_SIZE = 5 * 1024 * 1024 // 5 MB

const BLOCKED_SOCIAL_HOSTNAMES = ['instagram.com', 'tiktok.com']

/** Block private/internal IPs to prevent SSRF */
export function validateExternalURL(url: string): void {
  const parsed = new URL(url)

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported')
  }

  const hostname = parsed.hostname.toLowerCase()
  const blockedPatterns = [
    /^localhost$/,
    /^127\./,
    /^10\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^192\.168\./,
    /^169\.254\./,
    /^\[?::1\]?$/,                // IPv6 loopback
    /^\[?::ffff:/i,               // IPv4-mapped IPv6
    /^\[?fe80:/i,                 // IPv6 link-local
    /^\[?fc00:/i,                 // IPv6 unique local
    /^\[?fd[0-9a-f]{2}:/i,       // IPv6 unique local (fd00::/8)
    /^\[?::(?:\]|$)/,            // IPv6 unspecified
    /^0\./,
    /^0x/i,                       // Hex IP notation (e.g. 0x7f000001)
    /^\d+$/,                      // Decimal IP notation
    /^metadata\./i,               // Cloud metadata endpoints (GCP, AWS, Azure)
  ]

  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}

/**
 * Check if a URL is from a JS-rendered social media platform that can't be extracted.
 * Throws ExtractionError with BLOCKED_PLATFORM code if blocked.
 */
export function checkSocialMediaBlocklist(url: string): void {
  const hostname = new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  if (BLOCKED_SOCIAL_HOSTNAMES.some(blocked => hostname === blocked || hostname.endsWith(`.${blocked}`))) {
    throw new ExtractionError(
      `Blocked social media platform: ${hostname}`,
      'BLOCKED_PLATFORM',
      'This site requires JavaScript rendering and can\'t be extracted. Try copying the content and uploading as a PDF or DOCX instead.'
    )
  }
}

/**
 * Extract text from various document types.
 */
export async function extractText(
  fileType: DocumentFileType,
  input: Buffer | string
): Promise<ExtractionResult> {
  switch (fileType) {
    case 'pdf':
      return extractPDF(input as Buffer)
    case 'docx':
      return extractDOCX(input as Buffer)
    case 'url':
      return extractURL(input as string)
    case 'youtube':
      return extractYouTube(input as string)
    case 'pptx':
      return extractPPTX(input as Buffer)
    case 'image':
      return extractImage(input as Buffer, 'image')
    default:
      throw new Error(`Unsupported file type: ${fileType}`)
  }
}

async function extractPDF(buffer: Buffer): Promise<ExtractionResult> {
  // pdf-parse v2 uses a class-based API. Use require() (not import()) to ensure
  // correct CJS resolution inside Next.js server/after() context.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PDFParse } = require('pdf-parse') as {
    PDFParse: new (opts: { data: Buffer }) => {
      getText(): Promise<{ text: string; pages: unknown[]; total: number }>
      getInfo(): Promise<{ total: number; info?: unknown }>
      destroy(): Promise<void>
    }
  }
  const parser = new PDFParse({ data: buffer })
  try {
    const [textResult, infoResult] = await Promise.all([
      parser.getText(),
      parser.getInfo().catch(() => null),
    ])
    return {
      text: textResult.text ?? '',
      metadata: {
        pages: infoResult?.total ?? null,
        info: infoResult ?? null,
      },
    }
  } finally {
    await parser.destroy().catch(() => null)
  }
}


async function extractDOCX(buffer: Buffer): Promise<ExtractionResult> {
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ buffer })
  return {
    text: result.value,
    metadata: {
      messages: result.messages,
    },
  }
}

async function extractURL(url: string): Promise<ExtractionResult> {
  validateExternalURL(url)

  const response = await fetch(url, {
    headers: { 'User-Agent': 'A47-RAG-Bot/1.0' },
    signal: AbortSignal.timeout(15000),
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch URL: ${response.status} ${response.statusText}`)
  }

  // Stream response with size limit to prevent memory exhaustion
  const reader = response.body?.getReader()
  if (!reader) throw new Error('No response body')

  let totalSize = 0
  const chunks: Uint8Array[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    totalSize += value.length
    if (totalSize > MAX_URL_BODY_SIZE) {
      reader.cancel()
      throw new Error('URL response exceeds maximum allowed size (5 MB)')
    }
    chunks.push(value)
  }
  const html = new TextDecoder().decode(Buffer.concat(chunks))

  // Basic HTML to text extraction
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()

  return {
    text,
    metadata: {
      source_url: url,
      content_type: response.headers.get('content-type') || 'unknown',
    },
  }
}

async function extractPPTX(buffer: Buffer): Promise<ExtractionResult> {
  const JSZip = (await import('jszip')).default
  const zip = await JSZip.loadAsync(buffer)

  const slideTexts: string[] = []
  const imageEntries: Array<{ name: string; base64: string; mimeType: string }> = []

  const slideFiles = Object.keys(zip.files)
    .filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || '0')
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || '0')
      return numA - numB
    })

  for (const slidePath of slideFiles) {
    const xml = await zip.files[slidePath].async('string')
    const texts = Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g))
      .map(m => m[1].trim())
      .filter(Boolean)
    if (texts.length > 0) {
      const slideNum = slidePath.match(/slide(\d+)/)?.[1] || '?'
      slideTexts.push(`[Slide ${slideNum}]\n${texts.join(' ')}`)
    }
  }

  const mediaFiles = Object.keys(zip.files)
    .filter(f => /^ppt\/media\//.test(f) && /\.(png|jpg|jpeg|gif|bmp|webp)$/i.test(f))
    .slice(0, 10)

  for (const mediaPath of mediaFiles) {
    const data = await zip.files[mediaPath].async('base64')
    const ext = mediaPath.split('.').pop()?.toLowerCase() || 'png'
    const mimeMap: Record<string, string> = {
      png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
      gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp',
    }
    imageEntries.push({
      name: mediaPath.split('/').pop() || mediaPath,
      base64: data,
      mimeType: mimeMap[ext] || 'image/png',
    })
  }

  const text = slideTexts.join('\n\n')

  return {
    text,
    metadata: {
      slide_count: slideFiles.length,
      image_count: imageEntries.length,
      embedded_images: imageEntries,
    },
  }
}

function extractImage(buffer: Buffer, fileName: string): ExtractionResult {
  const base64 = buffer.toString('base64')
  const ext = fileName.split('.').pop()?.toLowerCase() || 'png'
  const mimeMap: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  }

  return {
    text: '',
    metadata: {
      image_base64: base64,
      image_mime_type: mimeMap[ext] || 'image/png',
      file_name: fileName,
    },
  }
}

async function extractYouTube(url: string): Promise<ExtractionResult> {
  try {
    const { YoutubeTranscript } = await import('youtube-transcript')
    const transcript = await YoutubeTranscript.fetchTranscript(url)

    if (!transcript || transcript.length === 0) {
      throw new ExtractionError(
        'YouTube transcript returned empty',
        'NO_CAPTIONS',
        "This video doesn't have captions or subtitles available. Only videos with captions are currently supported."
      )
    }

    const text = transcript.map((t: { text: string }) => t.text).join(' ')

    return {
      text,
      metadata: {
        source_url: url,
        segments: transcript.length,
      },
    }
  } catch (err) {
    // Re-throw our own ExtractionError
    if (err instanceof ExtractionError) throw err

    const message = err instanceof Error ? err.message.toLowerCase() : ''

    if (message.includes('disabled') || message.includes('no transcript') || message.includes('caption')) {
      throw new ExtractionError(
        `YouTube captions unavailable: ${message}`,
        'NO_CAPTIONS',
        "This video doesn't have captions or subtitles available. Only videos with captions are currently supported."
      )
    }

    if (message.includes('private') || message.includes('age') || message.includes('restricted')) {
      throw new ExtractionError(
        `YouTube video access restricted: ${message}`,
        'PRIVATE_VIDEO',
        "This video is private or age-restricted and can't be accessed."
      )
    }

    if (message.includes('not found') || message.includes('404') || message.includes('unavailable')) {
      throw new ExtractionError(
        `YouTube video not found: ${message}`,
        'NOT_FOUND',
        'This YouTube video could not be found. Check the URL and try again.'
      )
    }

    throw new ExtractionError(
      `YouTube extraction failed: ${message}`,
      'FETCH_FAILED',
      'Could not extract text from this YouTube video. Please try again later.'
    )
  }
}
