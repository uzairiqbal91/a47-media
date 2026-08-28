/**
 * Feed ingestion cron — Phase C / U7 (R11, R13).
 *
 * Fetches each baseline UAE/DFSA source, parses RSS/Atom with the dependency-free
 * `parseFeed`, and upserts feed_articles by source_url via insert ON CONFLICT
 * (source_url) DO NOTHING — so re-runs are idempotent and never duplicate.
 * Articles land embed_status='pending' for the feed-embed cron to claim.
 *
 * Daily cadence (vercel.json: "0 5 * * *") — the embed/cluster crons run more
 * often and drain the backlog. Bounded: caps total inserted rows per run.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  getSourcesForWorkspace,
  parseFeed,
  type FeedSource,
} from '@/lib/feed/sources'

export const maxDuration = 120

// Cap the total rows we attempt to insert per run so a sudden source surge can't
// blow the maxDuration or pooler budget; the daily cadence keeps the backlog low.
const MAX_ITEMS_PER_SOURCE = 25
const FETCH_TIMEOUT_MS = 10_000

/**
 * A fetch outcome that can explain itself. `null` used to mean "no XML" for
 * every reason at once — an HTTP error, a timeout, and a 200-with-HTML were
 * indistinguishable at the call site, so the last of those was skipped without
 * ever being recorded as a failure (ENG-305).
 */
type FetchOutcome =
  | { ok: true; xml: string }
  | { ok: false; reason: string }

/**
 * Does this body actually parse as a feed?
 *
 * THE LOAD-BEARING CHECK. `res.ok` is not evidence of a feed: three of the eight
 * original sources answered HTTP 200 with a full HTML page for two months, and
 * because the route only checked `res.ok` it counted them as `fetched`, found
 * zero items, and `continue`d WITHOUT recording an error — so a total ingest
 * failure logged as `fetched=3 parsed=0 inserted=0 errors=5`, which reads as a
 * partial success. Nobody noticed until feed_articles was found empty after two
 * months (ENG-305).
 *
 * Keyed on the BODY, not the content-type header: a handful of real feeds are
 * served as text/html, and a mislabelled-but-valid feed should still ingest. We
 * look for a feed root element, which an article page will never contain.
 */
function looksLikeFeed(body: string): boolean {
  // <rss …>, <feed …> (Atom), or <rdf:RDF …> (RSS 1.0) — anywhere in the prolog.
  return /<(rss|feed|rdf:RDF)[\s>]/i.test(body)
}

async function fetchSourceXml(source: FeedSource): Promise<FetchOutcome> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(source.url, {
      signal: controller.signal,
      headers: {
        // Some feeds reject the default fetch UA.
        'User-Agent': 'A47-Media-Workbench-FeedIngest/1.0',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    })
    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}` }
    }
    const body = await res.text()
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
  } finally {
    clearTimeout(timer)
  }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()

  // v1.0 ingests the UAE/DFSA baseline (R13 fresh-workspace fallback). Per-
  // workspace source overrides are a later axis.
  const sources = getSourcesForWorkspace('UAE')

  let fetched = 0
  let parsed = 0
  let inserted = 0
  // Sources that yielded a genuinely parseable feed. This — NOT `inserted` — is
  // the health signal: a re-run where every item is already stored is a healthy
  // no-op (the upsert ignores duplicates), whereas zero healthy sources means the
  // ingest is dead however many rows happen to be in the table already.
  let healthy = 0
  const errors: string[] = []

  for (const source of sources) {
    const outcome = await fetchSourceXml(source)
    if (!outcome.ok) {
      console.error(`[feed-ingest] ${source.id} ${outcome.reason}`)
      errors.push(`${source.id}: ${outcome.reason}`)
      continue
    }
    fetched++

    const items = parseFeed(outcome.xml).slice(0, MAX_ITEMS_PER_SOURCE)
    parsed += items.length
    if (items.length === 0) {
      // The body IS a feed (looksLikeFeed passed) but carries no items. Rare and
      // usually transient, so it is not a dead source — but it is still recorded
      // rather than skipped in silence, because a feed that stays itemless for
      // days has quietly stopped publishing.
      console.warn(`[feed-ingest] ${source.id} parsed as a feed but contained 0 items`)
      errors.push(`${source.id}: feed contained 0 items`)
      continue
    }
    healthy++

    // Build rows; drop items without a usable link (source_url is the idempotency
    // key) and de-dupe within this batch so a single upsert call is clean.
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

    if (rows.length === 0) continue

    // ON CONFLICT (source_url) DO NOTHING — idempotent; only net-new rows return.
    const { data, error } = await serviceClient
      .from('feed_articles')
      .upsert(rows, { onConflict: 'source_url', ignoreDuplicates: true })
      .select('id')

    if (error) {
      console.error(`[feed-ingest] ${source.id} upsert error:`, error.message)
      errors.push(`${source.id}: upsert failed — ${error.message}`)
      continue
    }
    inserted += data?.length ?? 0
  }

  const summary = {
    sources: sources.length,
    fetched,
    parsed,
    inserted,
    healthy,
    errors,
  }

  // FAIL LOUDLY when no source produced a usable feed. The whole reason this bug
  // survived two months is that the route returned 200 no matter what, so Vercel's
  // cron dashboard showed a green run every day while the table stayed empty. A
  // non-2xx makes a dead source list visible without anyone reading the logs.
  if (healthy === 0) {
    console.error(
      `[feed-ingest] TOTAL FAILURE — 0 of ${sources.length} sources returned a usable feed:`,
      errors.join(' | '),
    )
    return NextResponse.json(
      { ...summary, error: 'no source returned a usable feed' },
      { status: 502 },
    )
  }

  console.log(
    `[feed-ingest] sources=${sources.length} healthy=${healthy} fetched=${fetched} ` +
      `parsed=${parsed} inserted=${inserted} errors=${errors.length}`,
  )

  // Partial failure is still a success for the run, but the dead sources are named
  // in the response so a shrinking `healthy` count is visible before it hits zero.
  return NextResponse.json(summary)
}
