import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { researchTopicToArticle } from '@/lib/ai/research-topic'
import { checkResearchTopicRateLimit } from '@/lib/ai/research-rate-limit'
import {
  asksForOlderCoverage,
  formatDateInTimezone,
  operatorWindowLadderCeiling,
  studioSearchWindowDays,
} from '@/lib/ai/recency-window'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

/**
 * Route budget. The research fan-out cap that used to sit here is `checkResearchTopicRateLimit`
 * at the call site below; its number, window and key live in `research-rate-limit.ts` (ENG-573).
 */
export const maxDuration = 120

/**
 * Seconds of `maxDuration` reserved for everything AFTER search: synthesis (capped at 40s), the
 * `news` insert, and the best-effort hero-image backfill. The widening ladder gets what is left, so
 * a slow ladder degrades into "widened as far as I could" rather than a hard 504 with nothing saved.
 */
const RESEARCH_TAIL_RESERVE_SECONDS = 60

/**
 * ENG-861 — what a person reads when a "latest"-type search found nothing inside its window. The
 * engine's own message is written for the agent (it says "ask them IN YOUR REPLY"), so it is not
 * shown here; the offer is carried as `can_search_further_back`, which a caller accepts by sending
 * the same topic again with `search_further_back: true`.
 */
function nothingRecentMessage(capped: { days: number; newestSourceDate: string | null }): string {
  // The engine keeps the provider's raw timestamp; a person reads the calendar date.
  const newestMs = capped.newestSourceDate ? Date.parse(capped.newestSourceDate) : Number.NaN
  const newest = Number.isNaN(newestMs)
    ? ''
    : ` The newest coverage anywhere is dated ${formatDateInTimezone(new Date(newestMs), 'UTC')}.`
  return (
    `Nothing reliable found on this topic in the last ${capped.days} days. You asked for recent news,`
    + ` so older stories were not used.${newest} Search further back to include older coverage.`
  )
}

/**
 * Create content from a topic: live web research (Grok :online) → synthesized reference article.
 * POST /api/search/topic
 *
 * The research + synthesis + persistence now live in `researchTopicToArticle` so the agent's
 * `research_topic` tool and this wizard route share one engine. This route is the thin auth +
 * HTTP wrapper; the response shape is unchanged for the wizard consumer.
 *
 * Body: `{ topic: string, search_further_back?: boolean }`. The optional flag (ENG-861) accepts the
 * offer a "latest"-type search makes when nothing turned up within its month.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const body = await request.json()
    if (!body.topic || typeof body.topic !== 'string') {
      return NextResponse.json({ error: 'Topic is required' }, { status: 400 })
    }

    // Cap the research fan-out per user BEFORE any outbound fetch (U12/R24). A single research call
    // costs up to 8 outbound fetches of attacker-chosen URLs plus 8 judge calls, on an authenticated
    // but UNMETERED route — the exact abuse shape rate-limit.ts was written for. Tighter than the
    // reels routes' 8/min because each call is far heavier. Best-effort per-instance.
    const rl = checkResearchTopicRateLimit(user.id)
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Too many research requests — please wait a moment and try again.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      )
    }

    const serviceClient = await createServiceClient()
    // ENG-335 R16 — this box has no conversation and no workspace posture, so the ONLY statement of
    // time intent available is the topic text the operator typed. Time words bind exactly as they do
    // in chat; a topic carrying none applies NO window, which keeps every undated search ("Malaysia
    // palm oil industry history") behaving precisely as it does today. Applying the 7-day news
    // default here would silently put a date floor on every evergreen search the wizard has ever run.
    const now = new Date()
    const windowDays = studioSearchWindowDays(body.topic, now)
    // ENG-861 — the chat rule from ENG-848 (#1202), read from the typed topic: a window set by time
    // words stops the engine's own widening at a month, unless the topic asks for background /
    // history or the caller accepted the offer to search further back. No time words, no ceiling.
    const ladderCeilingDays = operatorWindowLadderCeiling({
      timeWordsPresent: windowDays !== null,
      requestedDays: windowDays,
      olderCoverageAsked: body.search_further_back === true || asksForOlderCoverage(body.topic),
    })
    const result = await researchTopicToArticle({
      topic: body.topic,
      userId: user.id,
      serviceClient,
      // The ladder's budget is THIS route's ceiling, not the agent's. A margin below `maxDuration`
      // leaves room for the synthesis + persist + hero-image work that still has to run after search.
      deadlineAt: now.getTime() + (maxDuration - RESEARCH_TAIL_RESERVE_SECONDS) * 1_000,
      recency: {
        requestedDays: windowDays,
        effectiveDays: windowDays,
        // No workspace conversation here, so no stamped zone; UTC is the documented fallback.
        timezone: 'UTC',
        forcedNews: windowDays !== null,
        ladderCeilingDays,
        now,
      },
    })

    if (!result.ok) {
      // `result.error` is already an operator-renderable message per reason (an outage says "try
      // again", a no-survivors says "couldn't verify sources"). Surface `reason` too so the wizard can
      // branch (e.g. offer a retry on `backend_unavailable`) without string-matching the message.
      //
      // ENG-176 exception: `url_in_topic`'s message is written for the MODEL — it names the
      // `source_urls` tool argument and tells the caller not to invent a search. This route has no
      // such argument (the wizard is topic-only), so passing it through verbatim would show a human
      // an instruction about an argument they cannot send. Say the true thing instead.
      //
      // ENG-861 — same exception for a search the month ceiling ended: say "nothing in the last N
      // days" and offer the wider look, rather than the agent's "ask them in your reply" text.
      if (result.cappedWindow) {
        return NextResponse.json(
          {
            error: nothingRecentMessage(result.cappedWindow),
            reason: result.reason,
            nothing_within_days: result.cappedWindow.days,
            can_search_further_back: true,
          },
          { status: result.status },
        )
      }
      const error =
        result.reason === 'url_in_topic'
          ? 'Paste a topic to research, not a link — this form searches the live web for a subject you describe. To write from a specific page, use workspace chat, where a pasted link is fetched and cited.'
          : result.error
      return NextResponse.json(
        { error, reason: result.reason },
        { status: result.status },
      )
    }

    return NextResponse.json({
      success: true,
      article: {
        news_id: result.article.news_id,
        title: result.article.title,
        summary: result.article.summary,
        category: 'Business',
        date: new Date().toISOString(),
        trending_velocity: 'medium',
        'Geo region': 'Global',
        source_type: 'user_topic',
        publisher_id: user.id,
        deep_research_article: result.article.deep_research_article,
        sources: result.article.sources,
      },
    })
  } catch (error) {
    console.error('[Topic] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Topic creation failed' },
      { status: 500 },
    )
  }
}
