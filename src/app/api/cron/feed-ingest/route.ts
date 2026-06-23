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

async function fetchSourceXml(source: FeedSource): Promise<string | null> {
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
      console.error(`[feed-ingest] ${source.id} HTTP ${res.status}`)
      return null
    }
    return await res.text()
  } catch (err) {
    console.error(
      `[feed-ingest] ${source.id} fetch error:`,
      err instanceof Error ? err.message : 'unknown',
    )
    return null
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
  const errors: string[] = []

  for (const source of sources) {
    const xml = await fetchSourceXml(source)
    if (xml === null) {
      errors.push(source.id)
      continue
    }
    fetched++

    const items = parseFeed(xml).slice(0, MAX_ITEMS_PER_SOURCE)
    parsed += items.length
    if (items.length === 0) continue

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
      errors.push(source.id)
      continue
    }
    inserted += data?.length ?? 0
  }

  console.log(
    `[feed-ingest] sources=${sources.length} fetched=${fetched} parsed=${parsed} inserted=${inserted} errors=${errors.length}`,
  )

  return NextResponse.json({
    sources: sources.length,
    fetched,
    parsed,
    inserted,
    errors,
  })
}
