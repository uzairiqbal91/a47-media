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
  return dispatch(reelIds, (reelId) => ({ reelId }))
}

/** ENG-1171 — hand each morning video contender to its own slot to be downloaded and watched. */
export async function dispatchCandidateVets(candidateIds: readonly string[]): Promise<{ started: string[]; failed: string[] }> {
  return dispatch(candidateIds, (candidateId) => ({ candidateId }))
}

/** ENG-1178 — make a slideshow of an approved carousel in a slot of its own (ffmpeg). */
export async function dispatchSlideshow(carouselId: string, workspaceId: string, ownerUserId: string, conversationId?: string | null, planItemId?: string | null): Promise<{ started: string[]; failed: string[] }> {
  // ENG-1197 — a morning slideshow names its carousel's plan item: its compute counts toward the day's cap.
  return dispatch([carouselId], (slideshowCarouselId) => ({ slideshowCarouselId, workspaceId, ownerUserId, ...(conversationId ? { conversationId } : {}), ...(planItemId ? { planItemId } : {}) }))
}

/** ENG-1179 — cut a reel to 4:5 and make it slide 1 of an approved carousel, in a slot of its own (ffmpeg). */
export async function dispatchVideoCarousel(carouselId: string, reelPieceId: string, workspaceId: string, ownerUserId: string): Promise<{ started: string[]; failed: string[] }> {
  return dispatch([carouselId], (videoCarouselOf) => ({ videoCarouselOf, reelPieceId, workspaceId, ownerUserId }))
}

/** ENG-1198 — the morning's paired clip made into slide 1 of its approved carousel, in a slot of its own. */
export async function dispatchVideoCarouselFromCandidate(carouselId: string, candidateId: string, workspaceId: string, ownerUserId: string, planItemId: string): Promise<{ started: string[]; failed: string[] }> {
  return dispatch([carouselId], (videoCarouselFromCandidate) => ({ videoCarouselFromCandidate, candidateId, workspaceId, ownerUserId, planItemId }))
}

/** ENG-1182 — a chat reel's find step (search, watch, choose) or make step, each in a slot of its own. */
export async function dispatchChatReel(reelId: string, step: 'find' | 'make'): Promise<{ started: string[]; failed: string[] }> {
  return dispatch([reelId], (chatReelId) => ({ chatReelId, step }))
}

/** ENG-1269 — a style-matched video's background steps: plan (research and page words), hunt (clips, a few pages per slot). */
export async function dispatchStyledVideo(reelId: string, step: 'plan' | 'hunt' | 'make'): Promise<{ started: string[]; failed: string[] }> {
  return dispatch([reelId], (styledReelId) => ({ styledReelId, step }))
}

/** ENG-1172 — move a hunt on in a slot of its own (a hunt with no watch-list contender searches first). */
export async function dispatchHuntAdvance(planId: string): Promise<{ started: string[]; failed: string[] }> {
  return dispatch([planId], (huntPlanId) => ({ huntPlanId }))
}

async function dispatch(ids: readonly string[], body: (id: string) => Record<string, string>): Promise<{ started: string[]; failed: string[] }> {
  const secret = process.env.CRON_SECRET
  const started: string[] = []
  const failed: string[] = []
  if (!secret || ids.length === 0) return { started, failed: [...ids] }
  let url: string
  try {
    url = reelPrepUrl()
  } catch (error) {
    console.error('[reel-dispatch] no base URL; the per-minute sweep will pick these up', { error: (error as Error).message })
    return { started, failed: [...ids] }
  }
  await Promise.all(ids.map(async (id) => {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
        body: JSON.stringify(body(id)),
        signal: AbortSignal.timeout(HANDOFF_TIMEOUT_MS),
      })
      if (res.status === 202) started.push(id)
      else failed.push(id)
    } catch {
      failed.push(id)
    }
  }))
  if (failed.length > 0) console.warn('[reel-dispatch] hand-off failed; the per-minute sweep will retry', { failed })
  return { started, failed }
}
