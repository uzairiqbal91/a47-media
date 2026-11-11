import { SEEDREAM_ENDPOINT, SEEDREAM_PRO_MODEL, isAllowedImageHost } from './ai-image-models'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

export class SeedreamTargetedEditError extends Error {
  /**
   * ENG-2027 — `contentRefused`: Seedream answered and declined on content grounds (its
   * `…SensitiveContentDetected` / policy codes, e.g. a copyright filter on a real news photo).
   * Only these edits go on to the fallback editors; every other refusal ends the edit as before.
   */
  constructor(message: string, readonly outcome: 'rejected' | 'unknown', readonly contentRefused = false) {
    super(message)
    this.name = 'SeedreamTargetedEditError'
  }
}

/** ENG-2027 — BytePlus's content-policy refusal codes (input or output picture, or the prompt). */
const SEEDREAM_CONTENT_REFUSAL = /SensitiveContentDetected|PolicyViolation/

export function isSeedreamContentRefusal(status: number, detail: string): boolean {
  return status === 400 && SEEDREAM_CONTENT_REFUSAL.test(detail)
}

export function requireSeedreamTargetedEditApiKey(
  environment: Record<string, string | undefined> = process.env,
): string {
  const apiKey = environment.BYTEPLUS_MODELARK_API_KEY || environment.ARK_API_KEY || environment.BYTEPLUS_API_KEY
  if (!apiKey) throw new Error('Seedream targeted editing is not configured')
  return apiKey
}

/**
 * The edit's source picture as Seedream may fetch it (ENG-1305 / ENG-588): a slide in `A47` or a
 * private Studio picture gets a 1-hour signed link. Call it BEFORE marking the edit sent: a link that
 * cannot be signed means nothing was sent, so the edit is refused (its reservation released), never
 * marked "outcome unknown" (which holds the charge).
 */
export async function seedreamEditSourceForVendor(sourceUrl: string): Promise<string> {
  try {
    return await studioUrlForVendorFetch(sourceUrl)
  } catch (error) {
    throw new SeedreamTargetedEditError(
      `The picture could not be prepared for Seedream, so nothing was sent: ${error instanceof Error ? error.message : String(error)}`,
      'rejected',
    )
  }
}

/** `vendorSourceUrl` is what {@link seedreamEditSourceForVendor} returned: it is sent as is. */
export async function submitSeedreamTargetedEdit(input: {
  vendorSourceUrl: string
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
        image: input.vendorSourceUrl,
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
      definitive && isSeedreamContentRefusal(response.status, detail),
    )
  }
  const body = await response.json() as { data?: Array<{ url?: string }>; model?: string }
  const url = body.data?.[0]?.url
  if (!url || !isAllowedImageHost(url)) throw new SeedreamTargetedEditError('Seedream returned an invalid result URL', 'unknown')
  return { url, model: body.model }
}
