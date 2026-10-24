/**
 * ENG-442 — reuse an equivalent recent research run instead of minting a near-identical `news` row.
 *
 * Production wrote four rows about one resignation in eleven hours, and #712 made the library a first
 * hop, so those four now surface to the next operator as four events. The commercial cost is the one
 * the ticket ranks first: two operators asking the same question get different sources.
 *
 * EVERY THRESHOLD HERE WAS MEASURED, NOT CHOSEN. `scripts/eng442-research-dedupe-measure.ts` replayed
 * 781 production research rows over 90 days and had a judge label 294 in-window pairs on the
 * operational question — "would serving A's saved article have been a correct answer to B?" The
 * headline results, all reproducible by re-running that script:
 *
 *   | rule                                        | correct | wrong |
 *   | normalised topic string / keyword overlap   |  37–44% | 55–113 |
 *   | topic meaning match alone                   |  43–48% |  50–95 |
 *   | meaning >= 0.95, not a sweep, not a beat    |  **97%** |   1 of 32 |
 *
 * The ticket proposed the first row of that table. It is worse than a coin flip, and not because the
 * threshold is wrong — because similarity is the wrong question to be asking on its own.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateEmbedding } from './embeddings'

/** Cosine similarity a candidate must clear. 0.95 scored 97% correct; 0.90 scored 91%. */
export const RESEARCH_REUSE_MIN_SIMILARITY = 0.95

/**
 * How long a saved run stays reusable, by posture (Andre, 2026-08-31).
 *
 * Six hours for news is tight on purpose. Production's own worst case is four calls in eleven hours
 * about a developing resignation; six hours reuses the clustered retries and still sends the
 * afternoon re-ask to a real search, because by then the story may have moved.
 */
export const RESEARCH_REUSE_WINDOW_HOURS: Record<'current_news' | 'evergreen', number> = {
  current_news: 6,
  evergreen: 30 * 24,
}

/**
 * A SWEEP asks for the day rather than for a subject: "biggest news today", "top stories this week".
 *
 * 27% of production research is this shape, and it is judged reusable 3 times in 110. Two sweeps
 * minutes apart have near-identical topic strings by construction and completely different articles,
 * which is why a similarity key fires hardest here and is wrong almost every time.
 *
 * Deliberately NARROW — a sweep announces itself, and anything naming a subject is caught by the beat
 * test below instead. Widening this would quietly shrink the population the 97% was measured over.
 */
const SWEEP_RE =
  /\b(biggest|top|latest|breaking|major|trending|round.?up)\b[\s\S]*\b(news|stories|headlines|developments|updates)\b|\bnews\s+(today|now|this\s+week)\b/i

/**
 * A BEAT asks for a standing subject area rather than an event: "MENA fintech news funding
 * regulatory developments", "South Asia diplomatic relations", "US blue chip stock market movements".
 *
 * This is the finding that took the rule from 76% to 97%, and it came from reading the pairs a pure
 * similarity key got WRONG. They were not near-misses: they scored 0.94–1.00, several were the
 * identical string, and they still were not reusable. A beat is a question whose answer is *whatever
 * happened lately*, so two runs legitimately return different stories — a sweep of one beat rather
 * than of the day.
 *
 * The test is a bare beat noun with NO event word anywhere in the ask. The event list is what keeps
 * "Federal Reserve interest rate decision August 2026" and "Loke resignation as Negri Sembilan DAP
 * chief" cacheable while excluding "Fed policy developments".
 *
 * FAILING TOWARD "not cacheable" is the safe direction and the reason both lists can stay short: a
 * beat wrongly classified as an event risks a wrong silent reuse, while an event wrongly classified
 * as a beat costs nothing but a search we would have run anyway.
 */
const BEAT_NOUN_RE =
  /\b(news|developments?|updates?|movements?|relations|performance|trends?|outlook|forecast|landscape|ecosystem|activity|headlines|stories|schedule|matches|highlights)\b/i
const EVENT_WORD_RE =
  /\b(decision|recall|transfer|resignation|resigns?|steps? down|verdict|ruling|launch(?:es|ed)?|acquisition|acquires?|merger|wins?|won|defeats?|appointed|announces?|announcement|deal|lawsuit|charged|arrested|dies|died|death|earthquake|collapse|crash|budget|election|results?)\b/i

export function isGenericSweep(topic: string): boolean {
  return SWEEP_RE.test(topic)
}

export function isStandingBeat(topic: string): boolean {
  return BEAT_NOUN_RE.test(topic) && !EVENT_WORD_RE.test(topic)
}

/**
 * Whether a run on this topic may ever be reused — as the ask now, or as a candidate later.
 *
 * The measured rule disqualifies a pair when EITHER side is a sweep or a beat, so this same verdict
 * is written onto the row at insert (`news.research_cacheable`) and re-checked for the incoming ask.
 * An empty topic is not cacheable: there is nothing to match on.
 */
export function isResearchCacheable(topic: string): boolean {
  const t = topic.trim()
  if (t.length === 0) return false
  return !isGenericSweep(t) && !isStandingBeat(t)
}

export interface ReusableResearch {
  newsId: string
  /** The operator who ran the original. Differs from the actor on a workspace-mate's row. */
  publisherId: string | null
  similarity: number
  date: string
}

/**
 * Find a saved run that answers this ask, or null.
 *
 * FAILS TOWARD A FRESH SEARCH, on every path. A missing embedding, an RPC error, an unclassifiable
 * topic — each returns null, and the caller researches exactly as it does today. The cost of a miss
 * is one search we would have run anyway; the cost of a wrong hit is a silently wrong article, so the
 * asymmetry is deliberate and every guard leans the same way.
 */
export async function findReusableResearch(params: {
  topic: string
  posture: 'current_news' | 'evergreen'
  actorUserId: string
  workspaceId?: string | null
  serviceClient: SupabaseClient
  /** The pasted URLs, when the operator supplied any. See `pinnedUrlsCovered` below. */
  sourceUrls?: string[]
  now?: Date
}): Promise<ReusableResearch | null> {
  if (!isResearchCacheable(params.topic)) return null

  const embedding = await embedTopic(params.topic)
  if (!embedding) return null

  const now = params.now ?? new Date()
  const since = new Date(now.getTime() - RESEARCH_REUSE_WINDOW_HOURS[params.posture] * 3600_000)

  const { data, error } = await params.serviceClient.rpc('find_reusable_research', {
    p_embedding: JSON.stringify(embedding),
    p_actor_user_id: params.actorUserId,
    p_workspace_id: params.workspaceId ?? null,
    p_since: since.toISOString(),
    p_min_similarity: RESEARCH_REUSE_MIN_SIMILARITY,
  })
  if (error) {
    console.warn('[research-cache] lookup failed, researching fresh:', error.message)
    return null
  }

  const candidates = (data ?? []) as Array<{
    news_id: string
    publisher_id: string | null
    similarity: number
    date: string
  }>
  for (const c of candidates) {
    // A PASTED-URL ask carries a second, stronger key that a plain topic ask does not: the URLs are
    // the operator's own input, known before any search. The candidate must already cite all of them,
    // or it is not an answer to this ask — it is an answer to a similar one that read other pages.
    // This is the ticket's own headline case: the same Straits Times link pasted four times.
    if (params.sourceUrls?.length) {
      const covers = await pinnedUrlsCovered(params.serviceClient, c.news_id, params.sourceUrls)
      if (!covers) continue
    }
    return {
      newsId: c.news_id,
      publisherId: c.publisher_id,
      similarity: c.similarity,
      date: c.date,
    }
  }
  return null
}

/** True when the saved row already cites every URL the operator pasted. */
async function pinnedUrlsCovered(
  serviceClient: SupabaseClient,
  newsId: string,
  sourceUrls: string[],
): Promise<boolean> {
  const { data, error } = await serviceClient
    .from('news')
    .select('sources')
    .eq('news_id', newsId)
    .maybeSingle()
  if (error || !data) return false
  const cited = new Set(
    (Array.isArray(data.sources) ? data.sources : [])
      .map((s: { url?: unknown; final_url?: unknown }) => [s?.url, s?.final_url])
      .flat()
      .filter((u): u is string => typeof u === 'string'),
  )
  return sourceUrls.every((u) => cited.has(u))
}

/**
 * The embedding of the ask. Never throws: an embedding outage must degrade to "no reuse", not to a
 * failed research call, because research already works today without this.
 */
async function embedTopic(topic: string): Promise<number[] | null> {
  try {
    return await generateEmbedding(topic.trim(), 'embed.research-cache-lookup')
  } catch (err) {
    console.warn('[research-cache] embedding failed, researching fresh:', (err as Error).message)
    return null
  }
}

/**
 * Claim the one serve this actor gets of this row — the escape hatch (Andre, 2026-08-31).
 *
 * The cache is SILENT: the operator is told nothing and has no control. The hazard that creates is
 * specific and evidenced — production shows an operator retrying one topic three times in a sitting,
 * which reads as dissatisfaction with the answer. A silent cache with no limit would hand that
 * operator the identical article every time for the length of the window, turning one weak answer
 * into a locked-in one.
 *
 * So each actor may be served a given row ONCE; their next equivalent ask finds the serve recorded
 * and runs a real search. Workspace-mates are unaffected — a colleague getting the same sources is
 * the win, not the hazard.
 *
 * ATOMIC BY THE PRIMARY KEY, not by a read-then-write. `ON CONFLICT DO NOTHING` with `select()` makes
 * "did I insert a row" the answer, so two concurrent turns cannot both conclude they were first.
 *
 * FAILS TOWARD A FRESH SEARCH: if the bookkeeping write errors, this returns false and the caller
 * researches. Serving without being able to record the serve is the one outcome that would let the
 * trap reopen.
 */
export async function claimResearchServe(
  serviceClient: SupabaseClient,
  newsId: string,
  actorUserId: string,
): Promise<boolean> {
  const { data, error } = await serviceClient
    .from('research_cache_serves')
    .upsert(
      { news_id: newsId, actor_user_id: actorUserId },
      // `ignoreDuplicates` is what makes this ON CONFLICT DO NOTHING rather than an update — and it
      // is the whole mechanism: a skipped insert returns no row, so an empty `data` IS the "already
      // served" answer. An upsert that updated would return a row every time and always claim first.
      { onConflict: 'news_id,actor_user_id', ignoreDuplicates: true },
    )
    .select('news_id')
  if (error) {
    console.warn('[research-cache] serve claim failed, researching fresh:', error.message)
    return false
  }
  return (data ?? []).length > 0
}
