import type { NextResponse } from 'next/server'
import { checkDbRateLimit, rateLimitedResponse, type DbRateLimitWindow } from '@/lib/api/db-rate-limit'

/**
 * Per-user caps on the prompt Enhance button (ENG-1781). Each enhance is an OpenRouter call
 * (image enhance is free to the user), and a single one takes several seconds, so a person
 * clicking Enhance by hand stays far below these. They stop scripted loops, not normal use.
 * Image and video are counted separately.
 */
export const ENHANCE_PER_MINUTE = 20
export const ENHANCE_PER_DAY = 200

const ENHANCE_WINDOWS: DbRateLimitWindow[] = [
  { windowSeconds: 60, max: ENHANCE_PER_MINUTE },
  { windowSeconds: 86_400, max: ENHANCE_PER_DAY },
]

/** Returns the 429 to send when this user has enhanced too often, otherwise null. */
export async function enforceEnhanceRateLimit(userId: string, kind: 'image' | 'video'): Promise<NextResponse | null> {
  const result = await checkDbRateLimit(`enhance-${kind}:${userId}`, ENHANCE_WINDOWS)
  if (result.allowed) return null
  const message = result.window.windowSeconds >= 86_400
    ? `You've reached today's limit of ${ENHANCE_PER_DAY} prompt enhancements. You can enhance again in about ${Math.ceil(result.retryAfterSec / 3600)} hour(s).`
    : `You're enhancing prompts very quickly. Please wait ${result.retryAfterSec} seconds and try again.`
  return rateLimitedResponse(result.retryAfterSec, message)
}

/**
 * ENG-2488 — per-user caps on the editor's "rewrite this selection" button. Each rewrite is an
 * uncharged Sonnet call (up to 2,048 tokens out) paid by A47, so like Enhance it is capped per person,
 * in the database so the cap holds across serverless instances. A person rewriting by hand stays far
 * below these; they stop scripted loops. Like every database limit here it FAILS OPEN: a limiter
 * outage allows the rewrite rather than taking the editor down (`checkDbRateLimit`).
 */
export const REWRITE_PER_MINUTE = 20
export const REWRITE_PER_DAY = 200

const REWRITE_WINDOWS: DbRateLimitWindow[] = [
  { windowSeconds: 60, max: REWRITE_PER_MINUTE },
  { windowSeconds: 86_400, max: REWRITE_PER_DAY },
]

/** Returns the 429 to send when this user has rewritten too often, otherwise null. */
export async function enforceRewriteRateLimit(userId: string): Promise<NextResponse | null> {
  const result = await checkDbRateLimit(`ai-rewrite:${userId}`, REWRITE_WINDOWS)
  if (result.allowed) return null
  const message = result.window.windowSeconds >= 86_400
    ? `You've reached the limit of ${REWRITE_PER_DAY} AI rewrites in 24 hours. You can rewrite again in about ${Math.ceil(result.retryAfterSec / 3600)} hour(s).`
    : `You're rewriting very quickly. Please wait ${result.retryAfterSec} seconds and try again.`
  return rateLimitedResponse(result.retryAfterSec, message)
}

/**
 * ENG-2502 — per-person cap on the picture score when a chat attachment is promoted to the brand kit
 * (one uncharged Gemini Flash vision call, paid by A47). The sha1 dedupe only stops the same picture
 * twice. Over the cap the picture is still saved, unscored, and the background pass
 * (`/api/cron/brand-asset-text-density`) scores it later. Fails open like every database limit.
 */
export const BRAND_PICTURE_SCORE_PER_MINUTE = 20
export const BRAND_PICTURE_SCORE_PER_DAY = 200

const BRAND_PICTURE_SCORE_WINDOWS: DbRateLimitWindow[] = [
  { windowSeconds: 60, max: BRAND_PICTURE_SCORE_PER_MINUTE },
  { windowSeconds: 86_400, max: BRAND_PICTURE_SCORE_PER_DAY },
]

/** True when this person may have one more promoted picture scored now. */
export async function brandPictureScoreAllowed(userId: string): Promise<boolean> {
  return (await checkDbRateLimit(`brand-picture-score:${userId}`, BRAND_PICTURE_SCORE_WINDOWS)).allowed
}
