/**
 * The writer's search, for one rung of the recency ladder — spelled ONCE.
 *
 * ENG-513: the onboarding topic picker checked each angle with the bare search while the writer
 * searched the same topic with a score floor, a date window, the news index and ENG-704's
 * timeout-plus-retry. Two spellings of one argument list is how the picker came to offer stories the
 * writer then refused. Everything that decides what the provider RETURNS now lives here — the index,
 * the floor, the window's date floor, the timeout — and both callers spread it into their request.
 * `findVerifiedResearchSources` adds raw content because it reads the pages; the picker adds nothing
 * because it only counts sites.
 *
 * This module holds the two constants as well, because the picker's tests mock `research-topic.ts`
 * wholesale (the search is a network call) and must still run the REAL rung. `research-topic.ts`
 * re-exports both, so every existing import is unchanged.
 */
import type { WindowDays } from '@/lib/ai/recency-window'
import { windowStartDate } from '@/lib/ai/recency-window'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'

/**
 * The relevance floor applied ONLY on the `research_topic` path (`topic:'news'`). When a topic has no
 * genuine match, Tavily's `news` corpus still hands back the day's recent news; those filler results
 * carry a low `score`, so dropping everything below this floor removes them without an LLM call.
 * Deliberately conservative — a real match on `advanced` depth scores well above this, and if
 * measurement (U1/U2) shows the score isn't discriminating this floor is dropped and the judge carries
 * the load (a cost change, not a correctness change; see the plan's Assumptions). Brand deep-research
 * (`searchWeb`, `topic:'general'`) never applies it — its scores are calibrated differently and a
 * news-tuned floor would silently cut recall. Results with NO score are always kept.
 */
export const RESEARCH_SCORE_FLOOR = 0.3

/**
 * ENG-704 — the research path's own ceiling, and why it is not the shared 8 s.
 *
 * Measured 2026-09-16 19:08 UTC, the exact news request (`search_depth: advanced`,
 * `include_raw_content`, dated window): a FRESH query answered in 7.1–13.8 s (5 of 6 over 8 s,
 * English included); the same query moments later, from Tavily's cache, in 0.3–1.6 s. Under the 8 s
 * ceiling a fresh query — which every research call is — was reported `unavailable`, and
 * `unavailable` is the one status the ladder must not widen on (ENG-335: a DOWN provider), so the
 * run fell straight to the Grok fallback and its two social candidates. Four of four `research_topic`
 * calls on Berita KS that evening ended "temporarily unavailable" or "no reliable source" for topics
 * Berita Harian, Sinar Harian, FMT and Bernama had all covered.
 *
 * 20 s clears the slowest measured fresh answer with margin and sits well inside the callers' caps
 * (agent tool 180 s, Studio route 120 s, onboarding picker 240 s). Paired with ONE retry on timeout
 * (`retryOnTimeout`): the retry lands on the cache. Brand deep-research (`searchWeb`) keeps the 8 s
 * and no retry — it fans out across many queries within a budget this does not model.
 */
export const RESEARCH_TAVILY_TIMEOUT_MS = 20_000

export interface WriterSearchRung {
  /** `general` for an evergreen posture — its results carry no date, so a window cannot bind on them. */
  topic: 'general' | 'news'
  options: {
    /** News only: `general` scores are calibrated differently (see `RESEARCH_SCORE_FLOOR`). */
    scoreFloor?: number
    startDate: string | null
    timeoutMs: number
    retryOnTimeout: true
  }
}

export function writerSearchRung(
  posture: ResearchPosture,
  days: WindowDays,
  timezone: string,
  now: Date,
): WriterSearchRung {
  return {
    topic: posture === 'evergreen' ? 'general' : 'news',
    options: {
      ...(posture === 'current_news' ? { scoreFloor: RESEARCH_SCORE_FLOOR } : {}),
      startDate: windowStartDate(days, timezone, now),
      timeoutMs: RESEARCH_TAVILY_TIMEOUT_MS,
      retryOnTimeout: true,
    },
  }
}
