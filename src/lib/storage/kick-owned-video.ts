const ACCEPT_MS = 20_000
const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** This app's own origin. The public app URL wins. A deployment host is the fallback. */
export function internalAppUrl(path: string): string | null {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, '')
  const vercelHost = process.env.VERCEL_URL?.trim().replace(/\/$/, '')
  const vercel = vercelHost
    ? (vercelHost.startsWith('http://') || vercelHost.startsWith('https://') ? vercelHost : `https://${vercelHost}`)
    : ''
  const origin = configured || vercel
  if (!origin) return null
  const suffix = path.startsWith('/') ? path : `/${path}`
  return `${origin}${suffix}`
}

async function postInternal(path: string, id: string): Promise<void> {
  if (!GENERATION_ID.test(id)) return
  const secret = process.env.CRON_SECRET
  if (!secret) return
  const url = internalAppUrl(path)
  if (!url) {
    console.error('[owned-video] no app url', path)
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
