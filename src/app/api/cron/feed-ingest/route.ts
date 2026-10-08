/**
 * Feed ingestion cron — Phase C / U7 (R11, R13), extended by ENG-551 (ENG-529 U2a).
 *
 * Fetches each source, parses RSS/Atom with the dependency-free `parseFeed`, and upserts
 * feed_articles by source_url via insert ON CONFLICT (source_url) DO NOTHING — so re-runs are
 * idempotent and never duplicate. Articles land embed_status='pending' for the feed-embed cron.
 *
 * ── The source list is a UNION (ENG-551) ──
 *
 *   sources for a run = the static UAE baseline  ∪  every ENABLED workspace_feed_sources row
 *
 * deduplicated by NORMALISED feed URL, so ten clients subscribing to Khaleej Times cost one fetch.
 * A DB feed becomes an ordinary `FeedSource` carrying its row's `source_slug`, `jurisdiction` and
 * `credibility`; on a collision with a baseline URL the baseline's hand-written id wins, because
 * that is what the already-stored articles carry. `feed_articles` stays GLOBAL and deliberately has
 * no workspace column — a workspace's candidates are the rows whose `source` is one of its enabled
 * slugs (`listFeedArticlesForWorkspace`). See `src/lib/feed/source-slug.ts` for why the slug must be
 * a pure function of the URL.
 *
 * ── Cadence and the per-tick bound ──
 *
 * Every 30 minutes (vercel.json: "*∕30 * * * *"), not daily: the morning run reads a 48-hour window
 * and a once-a-day pull would hand it a list that is up to 24 hours stale at 08:30. `maxDuration` is
 * 300 s and at most MAX_FEEDS_PER_TICK DISTINCT feeds are fetched per tick, oldest `last_fetched_at`
 * first with NULL (never fetched) first — so a newly added feed is pulled on the very next tick and
 * the rest rotate. Being dropped by the cap DELAYS a feed; it never starves one, because a skipped
 * feed keeps its older timestamp and sorts earlier next time.
 *
 * Every fetch goes through `safeFetch` with connect-time IP checking. Feed URLs are now client-typed,
 * and a hostname that resolved to a public address when it was added can resolve to 169.254.169.254
 * tomorrow — validating once at add time is not a defence for a fetch that repeats every 30 minutes.
 *
 * ── What a run reports ──
 *
 * `healthy` counts feeds that yielded a genuinely parseable feed. It — NOT `inserted` — is the health
 * signal: a re-run where every item is already stored is a healthy no-op. Zero healthy feeds is a
 * 502, and the message names WHICH half died, because "every client feed failed" and "the baseline
 * died" are different incidents with different owners.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { safeFetch } from '@/lib/net/safe-fetch'
import {
  getSourcesForWorkspace,
  looksLikeFeed,
  parseFeed,
  planFeedFetches,
  readFeedBody,
  type FeedSource,
  type PlannedFeedFetch,
  type WorkspaceFeedSourceForIngest,
} from '@/lib/feed/sources'
import { feedFetchStamp, newestItemDate, stampWorkspaceFeedFetch } from '@/lib/feed/workspace-feeds'
import { keepFeedArticleBodies, pruneFeedArticleBodies } from '@/lib/ingest/feed-article-read'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

// Cap the total rows we attempt to insert per source so a sudden source surge can't blow the
// maxDuration or pooler budget; the 30-minute cadence keeps the backlog low.
const MAX_ITEMS_PER_SOURCE = 25
const FETCH_TIMEOUT_MS = 10_000

/**
 * DISTINCT feeds fetched per tick. At a 10 s timeout each, a fully dead list of 20 costs ~200 s
 * against a 300 s ceiling — the bound is sized so the WORST case still finishes, because a run cut
 * off by the platform looks exactly like the feeds at the end of the list being dead.
 */
const MAX_FEEDS_PER_TICK = 20

/**
 * Enabled `workspace_feed_sources` rows read per tick. Rows collapse to distinct feeds in the
 * planner (ten workspaces, one Khaleej Times), so this is far larger than MAX_FEEDS_PER_TICK on
 * purpose; it exists only so a runaway table cannot be selected in full.
 */
const MAX_WORKSPACE_FEED_ROWS = 2000

/**
 * A fetch outcome that can explain itself. `null` used to mean "no XML" for every reason at once —
 * an HTTP error, a timeout, and a 200-with-HTML were indistinguishable at the call site, so the last
 * of those was skipped without ever being recorded as a failure (ENG-305).
 */
type FetchOutcome =
  | { ok: true; xml: string }
  | { ok: false; reason: string }

async function fetchSourceXml(source: FeedSource): Promise<FetchOutcome> {
  try {
    const res = await safeFetch(
      source.url,
      {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: {
          // Some feeds reject the default fetch UA.
          'User-Agent': 'A47-Media-Workbench-FeedIngest/1.0',
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
      },
      // The URL may have been typed by a client. Re-check the resolved IP at connect time and refuse
      // any redirect hop off ports 80/443.
      { connectTimeIpCheck: true },
    )

    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}` }
    }
    const body = await readFeedBody(res)
    if (!looksLikeFeed(body)) {
      // 200 + not-a-feed is a DEAD SOURCE, not an empty one. Record it.
      const contentType = res.headers.get('content-type') ?? 'unknown'
      return {
        ok: false,
        reason: `HTTP 200 but body is not a feed (content-type=${contentType}, ${body.length}B)`,
      }
    }
    return { ok: true, xml: body }
  } catch (err) {
    return {
      ok: false,
      reason: `fetch error: ${err instanceof Error ? err.message : 'unknown'}`,
    }
  }
}

/**
 * Load the enabled client feeds, oldest-fetched first.
 *
 * A failure here is reported and survived rather than thrown: the baseline ingest must still run.
 * Losing the client half of one tick costs 30 minutes of freshness; aborting costs the baseline too.
 */
async function loadWorkspaceFeedRows(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<{ rows: WorkspaceFeedSourceForIngest[]; error: string | null }> {
  const { data, error } = await serviceClient
    .from('workspace_feed_sources')
    .select('id, feed_url, source_slug, jurisdiction, credibility, last_fetched_at')
    .eq('enabled', true)
    .order('last_fetched_at', { ascending: true, nullsFirst: true })
    .limit(MAX_WORKSPACE_FEED_ROWS)

  if (error) {
    console.error('[feed-ingest] workspace_feed_sources read failed:', error.message)
    return { rows: [], error: `workspace feeds unreadable — ${error.message}` }
  }
  return { rows: (data ?? []) as unknown as WorkspaceFeedSourceForIngest[], error: null }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  const baseline = getSourcesForWorkspace('UAE')
  const workspaceFeeds = await loadWorkspaceFeedRows(serviceClient)
  const planned = planFeedFetches(baseline, workspaceFeeds.rows, MAX_FEEDS_PER_TICK)

  let fetched = 0
  let parsed = 0
  let inserted = 0
  // Feeds that yielded a genuinely parseable feed WITH items, split by half so a 502 can name the
  // incident. `healthy` is the health signal, NOT `inserted`: a re-run where every item is already
  // stored is a healthy no-op (the upsert ignores duplicates), whereas zero healthy feeds means the
  // ingest is dead however many rows happen to be in the table already.
  let baselineHealthy = 0
  let workspaceHealthy = 0
  let stamped = 0
  let bodiesKept = 0
  const errors: string[] = []
  if (workspaceFeeds.error) errors.push(workspaceFeeds.error)

  /** Stamp every workspace row sharing this feed. Never throws; a lost status line is not a failure. */
  const stamp = async (
    entry: PlannedFeedFetch,
    outcome: { ok: true; items: number; newestAt?: string | null } | { ok: false; reason: string },
  ): Promise<number> => {
    if (entry.workspaceFeedIds.length === 0) return 0
    return stampWorkspaceFeedFetch(serviceClient, entry.workspaceFeedIds, feedFetchStamp(outcome))
  }

  for (const entry of planned) {
    const { source } = entry
    const outcome = await fetchSourceXml(source)

    if (!outcome.ok) {
      console.error(`[feed-ingest] ${source.id} ${outcome.reason}`)
      errors.push(`${source.id}: ${outcome.reason}`)
      stamped += await stamp(entry, { ok: false, reason: outcome.reason })
      continue
    }
    fetched++

    const items = parseFeed(outcome.xml).slice(0, MAX_ITEMS_PER_SOURCE)
    parsed += items.length
    if (items.length === 0) {
      // The body IS a feed (looksLikeFeed passed) but carries no items. Rare and usually transient,
      // so it is not a dead source — but it is still recorded rather than skipped in silence,
      // because a feed that stays itemless for days has quietly stopped publishing.
      console.warn(`[feed-ingest] ${source.id} parsed as a feed but contained 0 items`)
      errors.push(`${source.id}: feed contained 0 items`)
      stamped += await stamp(entry, { ok: true, items: 0 })
      continue
    }
    if (entry.fromBaseline) baselineHealthy++
    else workspaceHealthy++

    // Build rows; drop items without a usable link (source_url is the idempotency key) and de-dupe
    // within this batch so a single upsert call is clean.
    const seen = new Set<string>()
    const rows = items
      .filter((it) => {
        if (!it.link || seen.has(it.link)) return false
        seen.add(it.link)
        return true
      })
      .map((it) => ({
        source: source.id,
        source_url: it.link,
        title: it.title || null,
        summary: it.summary || null,
        jurisdiction: source.jurisdiction,
        published_at: it.publishedAt,
        credibility: source.credibility,
        embed_status: 'pending',
        cluster_status: 'pending',
      }))

    if (rows.length === 0) {
      stamped += await stamp(entry, { ok: true, items: 0 })
      continue
    }

    // ON CONFLICT (source_url) DO NOTHING — idempotent; only net-new rows return.
    const { data, error } = await serviceClient
      .from('feed_articles')
      .upsert(rows, { onConflict: 'source_url', ignoreDuplicates: true })
      .select('id')

    if (error) {
      console.error(`[feed-ingest] ${source.id} upsert error:`, error.message)
      errors.push(`${source.id}: upsert failed — ${error.message}`)
      stamped += await stamp(entry, { ok: false, reason: `store failed — ${error.message}` })
      continue
    }
    inserted += data?.length ?? 0
    // ENG-1131 — keep the full text a catalogued publisher's feed carries, for a site that blocks
    // our readers: its feed holds only the last few hours. Never fails the run.
    bodiesKept += await keepFeedArticleBodies(serviceClient, source.url, outcome.xml)
    // ENG-640 — the newest item's date rides along, so the status can say how fresh the feed is.
    stamped += await stamp(entry, { ok: true, items: rows.length, newestAt: newestItemDate(items) })
  }

  await pruneFeedArticleBodies(serviceClient)

  const healthy = baselineHealthy + workspaceHealthy
  const baselinePlanned = planned.filter((p) => p.fromBaseline).length
  const workspacePlanned = planned.length - baselinePlanned
  const summary = {
    sources: planned.length,
    baselineSources: baselinePlanned,
    workspaceSources: workspacePlanned,
    workspaceFeedRows: workspaceFeeds.rows.length,
    fetched,
    parsed,
    inserted,
    bodiesKept,
    healthy,
    baselineHealthy,
    workspaceHealthy,
    stamped,
    errors,
  }

  // FAIL LOUDLY when no feed produced a usable result. The whole reason ENG-305 survived two months
  // is that the route returned 200 no matter what, so Vercel's cron dashboard showed a green run
  // every day while the table stayed empty. A non-2xx makes a dead source list visible without
  // anyone reading the logs.
  if (healthy === 0) {
    console.error(
      `[feed-ingest] TOTAL FAILURE — 0 of ${planned.length} feeds returned a usable feed ` +
        `(baseline 0/${baselinePlanned}, client 0/${workspacePlanned}):`,
      errors.join(' | '),
    )
    return NextResponse.json(
      { ...summary, error: 'no feed returned a usable result' },
      { status: 502 },
    )
  }

  // A HALF can die without the run dying, and that must be said out loud rather than hidden behind a
  // non-zero `healthy`. A tick where the baseline is fine but every client feed failed is a real
  // incident for those clients — their morning run will find nothing — and a 200 with an unread
  // `errors` array is how ENG-305 stayed invisible.
  const deadHalves: string[] = []
  if (baselinePlanned > 0 && baselineHealthy === 0) {
    deadHalves.push(`all ${baselinePlanned} baseline feeds failed`)
  }
  if (workspacePlanned > 0 && workspaceHealthy === 0) {
    deadHalves.push(`all ${workspacePlanned} client feeds failed`)
  }
  if (deadHalves.length > 0) {
    console.error(`[feed-ingest] PARTIAL FAILURE — ${deadHalves.join('; ')}:`, errors.join(' | '))
  }

  console.log(
    `[feed-ingest] feeds=${planned.length} (baseline=${baselinePlanned} client=${workspacePlanned}) ` +
      `healthy=${healthy} fetched=${fetched} parsed=${parsed} inserted=${inserted} ` +
      `stamped=${stamped} errors=${errors.length}`,
  )

  // Partial failure is still a success for the run, but the dead feeds are named in the response so
  // a shrinking `healthy` count is visible before it hits zero.
  return NextResponse.json(
    deadHalves.length > 0 ? { ...summary, warning: deadHalves.join('; ') } : summary,
  )
}
