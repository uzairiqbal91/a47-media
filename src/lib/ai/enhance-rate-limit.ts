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
