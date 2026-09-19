import { checkRateLimit, type RateLimitResult } from '@/lib/api/rate-limit'

/**
 * The per-operator research budget, owned in ONE place (ENG-573).
 *
 * The NUMBER and the WINDOW are owned here and read by every caller: the wizard route
 * (`/api/search/topic`) and the inline `research_topic` executor count with the per-process
 * limiter below on the key `research:topic:<userId>`; the durable handler live chat runs counts
 * in the database through `public.claim_research_call` (`research-call-ledger.ts`), because the
 * first production turn after the per-process limiter reached it fanned six calls across
 * instances and refused none. Until this module existed each caller retyped `5` and `60_000`.
 *
 * The per-process limiter (see `rate-limit.ts`) bounds a burst on the warm instance that serves
 * it and nothing more. So one operator has TWO budgets today: five chat research calls a minute
 * (database, every instance) and five wizard calls a minute per warm instance — the wizard is a
 * live operator surface, just not the chat, and it stays on the per-process counter for now.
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
