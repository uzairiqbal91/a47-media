/**
 * ENG-1032 — start making each morning video in ITS OWN server slot.
 *
 * One video takes ~50 s typical, ~80 s worst (Phase 0); the morning run's own slot is shared by every
 * routine due that minute, so the videos cannot be made inside it. Each one is handed to
 * `/api/cron/editorial-reels` as a separate request, which answers at once and makes the video in
 * the background with a full 5-minute budget. The per-minute cron on the same route picks up any
 * video whose hand-off was lost.
 *
 * `REEL_PREP_BASE_URL` names the site's own address where `PUBLIC_BASE_URL` is not set (staging): a
 * Vercel deployment URL sits behind deployment protection and would refuse the call.
 */
import { publicBaseUrl } from '@/lib/net/public-base-url'

export const REEL_PREP_PATH = '/api/cron/editorial-reels'
const HANDOFF_TIMEOUT_MS = 10_000

export function reelPrepUrl(): string {
  const base = process.env.REEL_PREP_BASE_URL?.trim() || publicBaseUrl()
  return `${base.replace(/\/$/, '')}${REEL_PREP_PATH}`
}

export async function dispatchReelPrep(reelIds: readonly string[]): Promise<{ started: string[]; failed: string[] }> {
  const secret = process.env.CRON_SECRET
  const started: string[] = []
  const failed: string[] = []
  if (!secret || reelIds.length === 0) return { started, failed: [...reelIds] }
  let url: string
  try {
    url = reelPrepUrl()
  } catch (error) {
    console.error('[reel-dispatch] no base URL; the per-minute sweep will pick these up', { error: (error as Error).message })
    return { started, failed: [...reelIds] }
  }
  await Promise.all(reelIds.map(async (reelId) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ reelId }),
        signal: AbortSignal.timeout(HANDOFF_TIMEOUT_MS),
      })
      if (res.status === 202) started.push(reelId)
      else failed.push(reelId)
    } catch {
      failed.push(reelId)
    }
  }))
  if (failed.length > 0) console.warn('[reel-dispatch] hand-off failed; the per-minute sweep will retry', { failed })
  return { started, failed }
}
