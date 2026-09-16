import { checkRateLimit, type RateLimitResult } from '@/lib/api/rate-limit'

/**
 * The per-operator research budget, owned in ONE place (ENG-573).
 *
 * Three callers use the key `research:topic:<userId>` — the wizard route (`/api/search/topic`),
 * the inline `research_topic` executor and the durable handler live chat runs. Until this module
 * existed each caller retyped `5` and `60_000`; now the number they enforce cannot drift apart.
 *
 * What the shared key does NOT give you: a cross-surface cap. The limiter is in-memory per process
 * (see `rate-limit.ts`), and the wizard route, the workflow step runtime and the effects executor
 * are different processes, so a burst is bounded on the warm instance that serves it — five wizard
 * calls and five chat research calls in the same minute are both allowed. A strict global cap
 * would need the DB or Redis; this is the documented no-new-infra guard.
 *
 * NOTE this counts CALLS, not fetches — one call carrying ten URLs plus their followed links is
 * twenty outbound requests, which is why `readOperatorUrls` carries its own fan-out bound (KTD25).
 */
export const RESEARCH_TOPIC_CALLS_PER_MINUTE = 5
export const RESEARCH_TOPIC_WINDOW_MS = 60_000

export function researchTopicRateLimitKey(userId: string): string {
  return `research:topic:${userId}`
}

/** Record one research call for `userId` and say whether it is within the minute's budget. */
export function checkResearchTopicRateLimit(userId: string): RateLimitResult {
  return checkRateLimit(
    researchTopicRateLimitKey(userId),
    RESEARCH_TOPIC_CALLS_PER_MINUTE,
    RESEARCH_TOPIC_WINDOW_MS,
  )
}
