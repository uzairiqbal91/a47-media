import { publicBaseUrl } from '@/lib/net/public-base-url'

/** Staff actions only. The automatic burn of a held post is the route's own scheduled GET (ENG-1520). */
export type ShowcaseLogoJob =
  | { op: 'publish-held'; id: string; actorId: string; title?: string }
  | { op: 'promote'; input: Record<string, unknown> }

export function showcaseLogoWorkerUrl(): string {
  // Staging leaves PUBLIC_BASE_URL empty. A deployment URL is behind Vercel protection and
  // refuses this call. REEL_PREP_BASE_URL is the public host already set for that case.
  const explicit = process.env.PUBLIC_BASE_URL ?? process.env.NEXT_PUBLIC_APP_URL
  const reelPrep = process.env.REEL_PREP_BASE_URL?.trim()
  if (!explicit && reelPrep) return `${reelPrep.replace(/\/$/, '')}/api/internal/showcase-logo`
  return `${publicBaseUrl()}/api/internal/showcase-logo`
}

/** Ask the one lambda that has the ffmpeg binary to burn the logo. */
export async function postShowcaseLogoJob(
  job: ShowcaseLogoJob,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  const secret = process.env.CRON_SECRET
  if (!secret) throw new Error('CRON_SECRET is not set — cannot reach the showcase logo worker')
  const response = await fetchImpl(showcaseLogoWorkerUrl(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${secret}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(job),
    signal: AbortSignal.timeout(280_000),
  })
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    const message = typeof payload.error === 'string' ? payload.error : `Showcase logo worker failed (${response.status})`
    throw new Error(message)
  }
  return payload
}
