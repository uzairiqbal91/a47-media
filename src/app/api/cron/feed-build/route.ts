/**
 * Feed idea-card builder cron — Phase C / U8 (R11, R12, R13). Closes #269.
 *
 * Until this existed nothing wrote `feed_idea_cards`, so the ideation feed
 * (`GET /api/feed/[workspaceId]`) always returned `state:'empty'`. This cron is the
 * missing U8 builder. For each REGULATED workspace (a row in
 * compliance_workspace_config with jurisdiction NOT NULL — the same gate the read
 * route uses), it builds the day's idea cards:
 *
 *   rank candidate clusters (rankIdeas/compareIdeas/scoreIdea)
 *     → derive local angle / demote no-nexus (deriveLocalAngle/shouldDemoteForNoNexus)
 *     → HARD compliance screen (runAdvisoryCheck — a `fail` phrase EXCLUDES a candidate)
 *     → UPSERT into feed_idea_cards (idempotent on (workspace, cluster, for_date)).
 *
 * Modelled on feed-cluster/route.ts: bounded per-workspace processing, an exported
 * `maxDuration`, `CRON_SECRET` bearer auth, and `createServiceClient` (the writes
 * bypass RLS — all feed_idea_cards writes go through the service role). The
 * per-workspace build logic lives in `src/lib/feed/build.ts` so it is unit-testable
 * with an injected client.
 *
 * Daily cadence (vercel.json) — after feed-ingest/embed/cluster have drained the
 * day's articles into clusters. Idempotent, so a re-run within the day refreshes
 * (upserts) rather than duplicating.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { buildFeedCardsForWorkspace } from '@/lib/feed/build'

export const maxDuration = 300

// Bound the number of workspaces a single run will build, so a sudden growth in
// onboarded regulated workspaces can't blow maxDuration. The daily cadence keeps
// the backlog at zero in practice.
const WORKSPACE_BATCH_LIMIT = 50

/** Today's date in UTC as YYYY-MM-DD — the feed day the read route defaults to. */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  const authHeader = request.headers.get('authorization')
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const serviceClient = await createServiceClient()
  const forDate = todayUtc()

  // Regulated workspaces only: jurisdiction NOT NULL is the read route's own gate
  // (a NULL jurisdiction ⇒ no source / not regulated → no feed).
  const { data: configs, error: cfgErr } = await serviceClient
    .from('compliance_workspace_config')
    .select('client_workspace_id, jurisdiction')
    .not('jurisdiction', 'is', null)
    .limit(WORKSPACE_BATCH_LIMIT)

  if (cfgErr) {
    console.error('[feed-build] config fetch error:', cfgErr.message)
    return NextResponse.json({ error: cfgErr.message }, { status: 500 })
  }

  if (!configs || configs.length === 0) {
    return NextResponse.json({ workspaces: 0, written: 0, filtered: 0, message: 'No regulated workspaces' })
  }

  let written = 0
  let filtered = 0
  let built = 0
  const errors: string[] = []

  for (const cfg of configs) {
    const workspaceId = cfg.client_workspace_id as string
    const jurisdiction = cfg.jurisdiction as string
    if (!workspaceId || !jurisdiction) continue

    try {
      const result = await buildFeedCardsForWorkspace(serviceClient, {
        workspaceId,
        jurisdiction,
        forDate,
      })
      written += result.written
      filtered += result.filtered
      built++
    } catch (e) {
      // One misconfigured/erroring workspace must not abort the whole run.
      const msg = e instanceof Error ? e.message : 'unknown'
      console.error(`[feed-build] workspace ${workspaceId} build error:`, msg)
      errors.push(workspaceId)
    }
  }

  console.log(
    `[feed-build] forDate=${forDate} workspaces=${built}/${configs.length} written=${written} filtered=${filtered} errors=${errors.length}`,
  )

  return NextResponse.json({ workspaces: built, forDate, written, filtered, errors })
}
