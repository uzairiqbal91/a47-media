// In-memory per-user rate limiter for the free Story Studio LLM routes
// (mirrors the upload-video route's approach; per-instance on serverless,
// which is an accepted approximation — credits gate the paid routes).

const WINDOW_MS = 60 * 60 * 1000

const buckets = new Map<string, number[]>()

export function checkStoryLlmRateLimit(userId: string): { allowed: boolean; limit: number } {
  const limit = parseInt(process.env.MAX_STORY_LLM_PER_HOUR ?? '30', 10) || 30
  const now = Date.now()
  const stamps = (buckets.get(userId) ?? []).filter(t => now - t < WINDOW_MS)
  if (stamps.length >= limit) {
    buckets.set(userId, stamps)
    return { allowed: false, limit }
  }
  stamps.push(now)
  buckets.set(userId, stamps)
  return { allowed: true, limit }
}
