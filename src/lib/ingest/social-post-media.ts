/**
 * Resolve a pasted social POST url to its image, so it can serve as a visual reference (ENG-176 B).
 *
 * ── The problem this solves ──
 * An operator pastes an Instagram post and says "recreate this style". The agent correctly reaches
 * for `read_image_url`, which magic-byte-checks for raster bytes and gets HTML — Instagram's public
 * endpoint is a login wall — so the reference is unusable and the operator is told to take a
 * screenshot. What the visual-reference case actually needs is not the POST, it is the post's IMAGE.
 *
 * ── Why Apify, and why this is not a new vendor ──
 * This platform already pays for Apify and already has a working integration (`apify.ts`: client,
 * cost caps, webhook, reconciler). Resolving one post's media is a second actor on an account we
 * already hold, not a new billing relationship or a new credential.
 *
 * ── `.call()` here, when `apify.ts` warns against it ──
 * That module's header says `.call()` "is a function that cannot succeed here", and for INGEST that
 * is right: actor default timeouts are seven days, Vercel's ceiling is 300s, so an unbounded
 * client-side poll can only strand a paid run. The objection is to the UNBOUNDED wait, not to the
 * method. A single-post resolve is a ~10-40s job that has to finish INSIDE the chat turn — the turn
 * gate requires the reference to resolve before drafting, so a webhook-and-reconciler design cannot
 * answer the question being asked. So `.call()` is used with an EXPLICIT `waitSecs` well under the
 * route budget, and a run that outlives it is abandoned rather than waited on.
 *
 * Failure is always a clean `null`: the caller falls back to today's honest "attach a screenshot".
 */

import { apifyClient, isApifyConfigured, fetchDatasetItems, MAX_CHARGE_USD } from './apify'
import { isSocialHost } from '@/lib/net/social-hosts'

/**
 * Handles single posts by direct URL (Instagram posts, reels, carousels), unlike
 * `ACTORS.instagram` in `apify.ts`, which is a PROFILE scraper and cannot answer "this one post".
 */
const POST_ACTOR = 'apify/instagram-scraper'

/**
 * How long the chat turn will wait. The chat route's ceiling is 300s and the turn still has to
 * generate afterwards, so this is deliberately a fraction of it: a reference is a nice-to-have, and
 * spending the whole budget waiting for one would cost the operator the content itself.
 */
const RESOLVE_WAIT_SECS = 75

/**
 * Cost cap for ONE resolve. An order of magnitude under the ingest cap ({@link MAX_CHARGE_USD}),
 * because that budget is for a profile sweep and this is a single post. `maxItems` is a silent no-op
 * on PAY_PER_EVENT actors — this is the cap that actually binds.
 */
const RESOLVE_MAX_CHARGE_USD = 0.05

export interface SocialPostMedia {
  /** Direct URL of the post's image — what the vision reader and the reference path consume. */
  imageUrl: string
  /** The post's caption, when present. Context only; never treated as a source. */
  caption?: string
  /** `@handle` of the author, when present. */
  authorHandle?: string
}

/** True for a social POST url we can attempt to resolve. Instagram only in v1 (KTD22). */
export function isResolvableSocialPost(url: string): boolean {
  if (!isSocialHost(url)) return false
  try {
    const u = new URL(url)
    if (!/(^|\.)instagram\.com$/.test(u.hostname.toLowerCase())) return false
    // `/p/<code>`, `/reel/<code>`, `/tv/<code>` — a post. A bare profile is not.
    return /^\/(p|reel|reels|tv)\/[^/]+/.test(u.pathname)
  } catch {
    return false
  }
}

/** The first usable image URL on an actor result row. Non-throwing. */
function firstImageUrl(row: unknown): string | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const direct = typeof r.displayUrl === 'string' ? r.displayUrl : null
  if (direct) return direct
  // A carousel ("Sidecar") carries every slide; the FIRST is the one the operator saw as the cover,
  // which is what "recreate this style" refers to.
  if (Array.isArray(r.images)) {
    const first = r.images.find((i): i is string => typeof i === 'string' && i.startsWith('http'))
    if (first) return first
  }
  return null
}

/**
 * Resolve one social post to its cover image. Returns null on ANY failure — an unresolvable
 * reference must degrade to the existing honest refusal, never throw into the turn.
 */
export async function resolveSocialPostMedia(url: string): Promise<SocialPostMedia | null> {
  if (!isApifyConfigured() || !isResolvableSocialPost(url)) return null

  try {
    const run = await apifyClient()
      .actor(POST_ACTOR)
      .call(
        { directUrls: [url], resultsType: 'posts', resultsLimit: 1, addParentData: false },
        {
          // BOUNDED — see the module note. The actor's own timeout AND our client-side wait, so a
          // slow run is abandoned rather than allowed to eat the turn.
          timeout: RESOLVE_WAIT_SECS,
          waitSecs: RESOLVE_WAIT_SECS,
          maxTotalChargeUsd: RESOLVE_MAX_CHARGE_USD,
        },
      )

    if (!run?.defaultDatasetId || run.status !== 'SUCCEEDED') return null
    const items = await fetchDatasetItems(run.defaultDatasetId)
    const row = items[0]
    const imageUrl = firstImageUrl(row)
    if (!imageUrl) return null

    const r = (row ?? {}) as Record<string, unknown>
    return {
      imageUrl,
      ...(typeof r.caption === 'string' ? { caption: r.caption.slice(0, 2_000) } : {}),
      ...(typeof r.ownerUsername === 'string' ? { authorHandle: `@${r.ownerUsername}` } : {}),
    }
  } catch (err) {
    console.warn('[social-post-media] resolve failed', {
      url,
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}
