/**
 * GPT Image provider wrapper.
 * Calls the selected OpenRouter GPT Image model through the dedicated Images API and normalises the response
 * to { buffer, contentType } for upload via image-storage.ts.
 */

import {
  GPT_IMAGE_2_OPENROUTER_MODEL,
  GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
  callOpenRouterImageGen,
  type OpenRouterGptImageModel,
} from './openrouter'
import type { GptImage2Quality, GptImage2Size, GptImageModelId } from './ai-image-models'
import { assertLiveVendorCallsAllowed } from '@/lib/ops/preview-vendor-safety'

const OPENROUTER_MODEL_BY_IMAGE_ID: Record<GptImageModelId, OpenRouterGptImageModel> = {
  'gpt-image-2': GPT_IMAGE_2_OPENROUTER_MODEL,
  'gpt-image-2.5-flare': GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
  'gpt-image-2.5-sunburst': GPT_IMAGE_25_SUNBURST_OPENROUTER_MODEL,
}

export async function generateGptImage(
  prompt: string,
  model: GptImageModelId,
  quality: GptImage2Quality = 'medium',
  aspectRatio: GptImage2Size = '1:1',
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>,
): Promise<{ buffer: Buffer; contentType: string }> {
  assertLiveVendorCallsAllowed('openrouter')
  const { base64Data, mimeType } = await callOpenRouterImageGen(prompt, {
    model: OPENROUTER_MODEL_BY_IMAGE_ID[model],
    quality,
    aspectRatio,
    referenceImageBase64s,
  })

  validateBase64Image(base64Data, mimeType)

  return { buffer: Buffer.from(base64Data, 'base64'), contentType: mimeType }
}

export async function generateGptImage2(
  prompt: string,
  quality: GptImage2Quality = 'medium',
  aspectRatio: GptImage2Size = '1:1',
  referenceImageBase64s?: Array<{ base64: string; mimeType: string }>,
): Promise<{ buffer: Buffer; contentType: string }> {
  return generateGptImage(prompt, 'gpt-image-2', quality, aspectRatio, referenceImageBase64s)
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
  const header = Buffer.from(base64Data.slice(0, 24), 'base64')
  const isPng = header[0] === 0x89 && header[1] === 0x50
  const isJpeg = header[0] === 0xff && header[1] === 0xd8
  // WEBP: bytes 0-3 = "RIFF", bytes 8-11 = "WEBP"
  const isWebp =
    header.length > 11 &&
    header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46 &&
    header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50
  if (!isPng && !isJpeg && !isWebp) {
    throw new Error('Provider image failed magic-byte check')
  }
}
