/**
 * GET /api/feed/[workspaceId] — the daily ideation feed for a workspace (Phase C / U8).
 *
 * Returns the workspace's feed_idea_cards for a day, grouped into four lanes
 * (trending / local_angle / calendar / evergreen). Two compounding controls run
 * server-side because the service client bypasses RLS:
 *
 *   1. ACCESS — staff OR a configured workspace approver (mirrors
 *      /api/compliance/queue/[workspaceId]). A 403 otherwise. RLS would scope
 *      this too, but the service client does not enforce it.
 *
 *   2. COMPLIANCE PRE-SCREEN (U3, HARD gate) — every surfaced idea is re-scanned
 *      with runAdvisoryCheck against the workspace's resolved ruleset:
 *        - fail  → the idea is HIDDEN and counted (filteredCount). A persisted
 *                  compliance_flag='hard_gated' is also treated as hidden+counted
 *                  (the build-time pre-screen verdict), so the gate is enforced
 *                  even if a row was minted clean.
 *        - warn  → compliance_flag downgraded to 'amber' (surfaced, flagged).
 *        - pass  → 'clear'.
 *      The pre-screen is advisory-by-construction but applied as a HARD filter
 *      here: a failing idea never reaches the client.
 *
 * Degraded states are explicit, never a silent empty body:
 *   - empty day            → { state: 'empty', ... }
 *   - everything gated      → { state: 'all_filtered', filteredCount, ... }
 *   - fresh / unregulated   → { state: 'no_source', ... } (no jurisdiction config)
 *
 * Query params are validated (ISO timestamp + UUID) before use — never
 * interpolated raw into a PostgREST filter (cursor-injection guard).
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { loadResolvedRuleset } from '@/lib/compliance/ruleset-store'
import { runAdvisoryCheck } from '@/lib/compliance/check'
import type { ResolvedRuleset } from '@/lib/compliance/ruleset'

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

type Lane = 'trending' | 'local_angle' | 'calendar' | 'evergreen'
type ComplianceFlag = 'clear' | 'amber' | 'hard_gated'

const LANES: readonly Lane[] = ['trending', 'local_angle', 'calendar', 'evergreen'] as const

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

interface IdeaCardRow {
  id: string
  client_workspace_id: string
  cluster_id: string
  lane: Lane | null
  score: number | null
  relevance_reasoning: string | null
  trend_signal: string | null
  credibility: number | null
  compliance_flag: ComplianceFlag | null
  localized_angle: string | null
  for_date: string | null
  created_at: string
}

interface IdeaCardDTO {
  id: string
  clusterId: string
  lane: Lane
  score: number | null
  relevanceReasoning: string | null
  trendSignal: string | null
  credibility: number | null
  complianceFlag: 'clear' | 'amber'
  localizedAngle: string | null
}

/** A UUID, or null if the raw value is absent/malformed. Never throws. */
function validUuid(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  return UUID_RE.test(v) ? v : null
}

/** A YYYY-MM-DD date, or null if absent/malformed. */
function validDate(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  if (!DATE_RE.test(v)) return null
  const ms = Date.parse(v)
  return Number.isNaN(ms) ? null : v
}

/** An ISO timestamp cursor, or null if absent/malformed. */
function validIsoCursor(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  const ms = Date.parse(v)
  if (Number.isNaN(ms)) return null
  return new Date(ms).toISOString()
}

/** A known lane filter, or null. */
function validLane(raw: string | null): Lane | null {
  if (!raw) return null
  const v = raw.trim() as Lane
  return (LANES as readonly string[]).includes(v) ? v : null
}

/** Today's date in UTC as YYYY-MM-DD — the default feed day. */
function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId: rawWorkspaceId } = await params

  // Validate the path param as a UUID before any DB use (injection guard).
  const workspaceId = validUuid(rawWorkspaceId)
  if (!workspaceId) return NextResponse.json({ error: 'Invalid workspace id' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()

  // Access: staff OR a configured approver for this workspace (service client
  // bypasses RLS, so this is the real gate).
  const [{ data: pub }, { data: appr }] = await Promise.all([
    service.from('publishers').select('is_staff').eq('id', user.id).maybeSingle(),
    service
      .from('compliance_workspace_approvers')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('approver_id', user.id)
      .is('revoked_at', null)
      .maybeSingle(),
  ])
  if (!pub?.is_staff && !appr) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  // Validate query params before interpolating into any filter.
  const url = req.nextUrl
  const forDate = validDate(url.searchParams.get('date')) ?? todayUtc()
  const laneFilter = validLane(url.searchParams.get('lane'))
  const cursor = validIsoCursor(url.searchParams.get('cursor'))
  const clusterCursor = validUuid(url.searchParams.get('clusterCursor'))

  // Workspace jurisdiction drives the ruleset (NULL ⇒ not regulated / no source).
  const { data: cfg } = await service
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  const jurisdiction: string | null = cfg?.jurisdiction ?? null

  // Load the workspace's cards for the day, scoped server-side by workspace id.
  let query = service
    .from('feed_idea_cards')
    .select(
      'id, client_workspace_id, cluster_id, lane, score, relevance_reasoning, trend_signal, credibility, compliance_flag, localized_angle, for_date, created_at',
    )
    .eq('client_workspace_id', workspaceId)
    .eq('for_date', forDate)
    .order('score', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('cluster_id', { ascending: false })

  if (laneFilter) query = query.eq('lane', laneFilter)
  // Optional cursor: page older-than a validated ISO `created_at`. A second
  // validated `clusterCursor` UUID disambiguates same-timestamp rows (the unique
  // (workspace, cluster, day) index guarantees cluster_id is a stable secondary
  // key). Both are pre-validated above, never interpolated raw.
  if (cursor) {
    query = clusterCursor
      ? query.or(`created_at.lt.${cursor},and(created_at.eq.${cursor},cluster_id.lt.${clusterCursor})`)
      : query.lt('created_at', cursor)
  }

  const { data: rows, error } = await query.limit(200)
  if (error) {
    // ENG-2488 — the database's message stays in the log, never in the reply.
    console.error('[feed] idea read failed:', error.message)
    return NextResponse.json({ error: 'Could not load the feed. Please try again.' }, { status: 500 })
  }

  const list = (rows ?? []) as IdeaCardRow[]

  // Degraded: no jurisdiction configured ⇒ a fresh / unregulated workspace with
  // no ingestion source wired (R13). Explicit empty state, not a silent [].
  if (!jurisdiction) {
    return NextResponse.json({
      state: 'no_source',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message: 'No jurisdiction configured for this workspace — the ideation feed has no source yet.',
    })
  }

  // Degraded: nothing for the day at all.
  if (list.length === 0) {
    return NextResponse.json({
      state: 'empty',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message: 'No ideas for this day yet — the feed builds daily from clustered sources.',
    })
  }

  // Resolve the workspace ruleset once for the HARD pre-screen. If it cannot be
  // resolved (no baseline configured) we fall back to the persisted flag rather
  // than crash the feed — but we never UPGRADE a persisted hard_gate to clear.
  let resolved: ResolvedRuleset | null = null
  try {
    resolved = await loadResolvedRuleset(service, workspaceId, jurisdiction)
  } catch (e) {
    console.warn('[feed] ruleset resolution failed:', (e as Error).message)
  }

  // Fail CLOSED: this workspace has a jurisdiction (regulated), so if the live ruleset can't be
  // resolved we must NOT surface ideas screened only by a possibly-stale build-time persisted flag.
  // Degrade to an explicit unavailable state rather than risk leaking an un-rescanned finance idea.
  if (!resolved) {
    return NextResponse.json({
      state: 'screen_unavailable',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message: 'Compliance pre-screen is temporarily unavailable — the ideation feed is paused until the ruleset can be resolved.',
    })
  }

  let filteredCount = 0
  const visible: IdeaCardDTO[] = []

  for (const row of list) {
    // A persisted hard_gate (build-time pre-screen fail) is hidden + counted.
    if (row.compliance_flag === 'hard_gated') {
      filteredCount++
      continue
    }

    // Re-run the U3 advisory check as a HARD filter over the surfaced copy.
    let liveFlag: ComplianceFlag = row.compliance_flag === 'amber' ? 'amber' : 'clear'
    if (resolved) {
      const text = scannableTextFor(row)
      const report = runAdvisoryCheck(text, resolved, { jurisdiction })
      if (report.status === 'fail') {
        filteredCount++
        continue // HARD pre-screen: a failing idea never reaches the client.
      }
      if (report.status === 'warn') liveFlag = 'amber'
    }

    visible.push({
      id: row.id,
      clusterId: row.cluster_id,
      lane: row.lane ?? 'trending',
      score: row.score,
      relevanceReasoning: row.relevance_reasoning,
      trendSignal: row.trend_signal,
      credibility: row.credibility,
      complianceFlag: liveFlag === 'amber' ? 'amber' : 'clear',
      localizedAngle: row.localized_angle,
    })
  }

  // Degraded: everything was gated out.
  if (visible.length === 0) {
    return NextResponse.json({
      state: 'all_filtered',
      workspaceId,
      forDate,
      filteredCount,
      lanes: emptyLanes(),
      message: `All ${filteredCount} idea${filteredCount === 1 ? '' : 's'} for this day were hidden by the compliance pre-screen.`,
    })
  }

  // Group into the four lanes (preserves the score-desc order from the query).
  const lanes = emptyLanes()
  for (const card of visible) lanes[card.lane].push(card)

  return NextResponse.json({
    state: 'ok',
    workspaceId,
    forDate,
    filteredCount,
    lanes,
  })
}

/** A fresh lane bucket map with all four keys present. */
function emptyLanes(): Record<Lane, IdeaCardDTO[]> {
  return { trending: [], local_angle: [], calendar: [], evergreen: [] }
}

/** The text the advisory checker scans for a card (reasoning + signal + angle). */
function scannableTextFor(row: IdeaCardRow): string {
  return [row.relevance_reasoning, row.trend_signal, row.localized_angle]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .join('\n')
}
