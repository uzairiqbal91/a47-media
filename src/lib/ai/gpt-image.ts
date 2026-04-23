/**
 * GPT Image 2 provider wrapper.
 * Calls OpenRouter's openai/gpt-5.4-image-2 and normalises the response
 * to { buffer, contentType } for upload via image-storage.ts.
 */

import { GPT_IMAGE_2_OPENROUTER_MODEL, callOpenRouterImageGen } from './openrouter'
import type { GptImage2Quality, GptImage2Size } from './ai-image-models'

export async function generateGptImage2(
  prompt: string,
  quality: GptImage2Quality = 'medium',
  size: GptImage2Size = '1024x1024',
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>,
): Promise<{ buffer: Buffer; contentType: string }> {
  const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    quality,
    size,
    referenceImageBase64s,
  })

  validateBase64Image(base64Data, mimeType)

  return {
    buffer: Buffer.from(base64Data, 'base64'),
    contentType: mimeType,
  }
}

/** Guard against oversized or unexpected payloads from the provider. */
function validateBase64Image(base64Data: string, mimeType: string): void {
  const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unexpected image mimeType from provider: ${mimeType}`)
  }

  // Base64-encoded 20MB ~ 27.3MB string length
  const MAX_BASE64_CHARS = 28 * 1024 * 1024
  if (base64Data.length > MAX_BASE64_CHARS) {
    throw new Error('Provider returned image exceeding 20MB limit')
  }

  // Magic-byte check on first decoded bytes
  const header = Buffer.from(base64Data.slice(0, 16), 'base64')
  const isPng = header[0] === 0x89 && header[1] === 0x50
  const isJpeg = header[0] === 0xff && header[1] === 0xd8
  const isWebp = header.length > 9 && header[8] === 0x57 && header[9] === 0x45
  if (!isPng && !isJpeg && !isWebp) {
    throw new Error('Provider image failed magic-byte check')
  }
}
