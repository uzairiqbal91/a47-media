import type { DocumentFileType } from '@/types/brand-rag'

interface ExtractionResult {
  text: string
  metadata: Record<string, unknown>
}

const MAX_URL_BODY_SIZE = 5 * 1024 * 1024 // 5 MB

/** Block private/internal IPs to prevent SSRF */
function validateExternalURL(url: string): void {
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
    /^\[::1\]$/,
    /^0\./,
    /^metadata\.google\./,
  ]

  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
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
    default:
      throw new Error(`Unsupported file type: ${fileType}`)
  }
}

async function extractPDF(buffer: Buffer): Promise<ExtractionResult> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pdfParse = require('pdf-parse')
  const data = await pdfParse(buffer)
  return {
    text: data.text,
    metadata: {
      pages: data.numpages,
      info: data.info,
    },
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

async function extractYouTube(url: string): Promise<ExtractionResult> {
  const { YoutubeTranscript } = await import('youtube-transcript')
  const transcript = await YoutubeTranscript.fetchTranscript(url)

  const text = transcript.map((t: { text: string }) => t.text).join(' ')

  return {
    text,
    metadata: {
      source_url: url,
      segments: transcript.length,
    },
  }
}
