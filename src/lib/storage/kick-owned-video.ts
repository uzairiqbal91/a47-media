import { callbackUrl } from '@/lib/net/public-base-url'

const ACCEPT_MS = 20_000
const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function postInternal(path: string, id: string): Promise<void> {
  if (!GENERATION_ID.test(id)) return
  const secret = process.env.CRON_SECRET
  if (!secret) return
  let url: string
  try {
    url = callbackUrl(path)
  } catch (error) {
    console.error('[owned-video] no callback', path, error instanceof Error ? error.message : 'unknown')
    return
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${secret}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id }),
      signal: AbortSignal.timeout(ACCEPT_MS),
    })
    if (!response.ok) {
      console.error('[owned-video] handoff refused', path, id, response.status)
    }
  } catch (error) {
    console.error('[owned-video] handoff', path, id, error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * Ask the long copy route to accept the job. The webhook only waits for that
 * acceptance. The copy itself runs on the route that has time for the download.
 */
export function handOffOwnedVideo(id: string): Promise<void> {
  return postInternal('/api/internal/owned-video', id)
}

/** Ask the caption route to accept the encode. Callers do not wait for ffmpeg. */
export function requestCaptionBurn(id: string): Promise<void> {
  return postInternal('/api/internal/ad-captions', id)
}
