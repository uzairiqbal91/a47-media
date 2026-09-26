import { SEEDREAM_ENDPOINT, SEEDREAM_PRO_MODEL, isAllowedImageHost } from './ai-image-models'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

export class SeedreamTargetedEditError extends Error {
  constructor(message: string, readonly outcome: 'rejected' | 'unknown') {
    super(message)
    this.name = 'SeedreamTargetedEditError'
  }
}

export function requireSeedreamTargetedEditApiKey(
  environment: Record<string, string | undefined> = process.env,
): string {
  const apiKey = environment.BYTEPLUS_MODELARK_API_KEY || environment.ARK_API_KEY || environment.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('Seedream targeted editing is not configured')
  return apiKey
}

export async function submitSeedreamTargetedEdit(input: {
  sourceUrl: string
  prompt: string
  size: string
  timeoutMs?: number
}): Promise<{ url: string; model?: string }> {
  const apiKey = requireSeedreamTargetedEditApiKey()
  let response: Response
  try {
    response = await fetch(SEEDREAM_ENDPOINT, {
      method: 'POST',
      signal: AbortSignal.timeout(input.timeoutMs ?? 210_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: SEEDREAM_PRO_MODEL,
        prompt: input.prompt,
        image: await studioUrlForVendorFetch(input.sourceUrl),
        size: input.size,
        response_format: 'url',
        output_format: 'png',
        watermark: false,
      }),
    })
  } catch (error) {
    throw new SeedreamTargetedEditError(
      `Seedream edit submission outcome is unknown: ${error instanceof Error ? error.message : String(error)}`,
      'unknown',
    )
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => 'Unknown error')
    const definitive = response.status >= 400 && response.status < 500 && ![408, 409, 425, 429].includes(response.status)
    throw new SeedreamTargetedEditError(
      `Seedream targeted edit error ${response.status}: ${detail.slice(0, 300)}`,
      definitive ? 'rejected' : 'unknown',
    )
  }
  const body = await response.json() as { data?: Array<{ url?: string }>; model?: string }
  const url = body.data?.[0]?.url
  if (!url || !isAllowedImageHost(url)) throw new SeedreamTargetedEditError('Seedream returned an invalid result URL', 'unknown')
  return { url, model: body.model }
}
