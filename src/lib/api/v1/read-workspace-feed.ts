import { runAdvisoryCheck } from '@/lib/compliance/check'
import type { ResolvedRuleset } from '@/lib/compliance/ruleset'
import { loadResolvedRuleset } from '@/lib/compliance/ruleset-store'
import type { DeskReadResult, WorkspaceFeed } from '@/lib/api/v1/desk-read-schemas'
import { v1IdParamSchema, workspaceFeedSchema } from '@/lib/api/v1/desk-read-schemas'
import type { createServiceClient } from '@/lib/supabase/server'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

type Lane = 'trending' | 'local_angle' | 'calendar' | 'evergreen'
type ComplianceFlag = 'clear' | 'amber' | 'hard_gated'

const LANES: readonly Lane[] = ['trending', 'local_angle', 'calendar', 'evergreen'] as const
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

function validDate(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  if (!DATE_RE.test(v)) return null
  const ms = Date.parse(v)
  return Number.isNaN(ms) ? null : v
}

function validIsoCursor(raw: string | null): string | null {
  if (!raw) return null
  const v = raw.trim()
  const ms = Date.parse(v)
  if (Number.isNaN(ms)) return null
  return new Date(ms).toISOString()
}

function validLane(raw: string | null): Lane | null {
  if (!raw) return null
  const v = raw.trim() as Lane
  return (LANES as readonly string[]).includes(v) ? v : null
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

function emptyLanes(): Record<Lane, IdeaCardDTO[]> {
  return { trending: [], local_angle: [], calendar: [], evergreen: [] }
}

function scannableTextFor(row: IdeaCardRow): string {
  return [row.relevance_reasoning, row.trend_signal, row.localized_angle]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .join('\n')
}

function parseFeed(data: Omit<WorkspaceFeed, never>): DeskReadResult<WorkspaceFeed> {
  const parsed = workspaceFeedSchema.safeParse(data)
  if (!parsed.success) {
    console.error('[api/v1] workspace feed failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readWorkspaceFeed(
  supabase: ServiceClient,
  workspaceId: string,
  searchParams: URLSearchParams,
): Promise<DeskReadResult<WorkspaceFeed>> {
  const actorId = searchParams.get('actorId')
  if (!v1IdParamSchema.safeParse(actorId).success) {
    return { ok: false, reason: 'forbidden' }
  }

  const [{ data: pub, error: pubError }, { data: appr, error: apprError }] = await Promise.all([
    supabase.from('publishers').select('is_staff').eq('id', actorId).maybeSingle(),
    supabase
      .from('compliance_workspace_approvers')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('approver_id', actorId)
      .is('revoked_at', null)
      .maybeSingle(),
  ])

  if (pubError || apprError) {
    console.error('[api/v1] feed access lookup failed', pubError ?? apprError)
    return { ok: false, reason: 'server_error' }
  }
  if (!pub?.is_staff && !appr) return { ok: false, reason: 'forbidden' }

  const forDate = validDate(searchParams.get('date')) ?? todayUtc()
  const laneFilter = validLane(searchParams.get('lane'))
  const cursor = validIsoCursor(searchParams.get('cursor'))
  const clusterCursor = v1IdParamSchema.safeParse(searchParams.get('clusterCursor')).success
    ? searchParams.get('clusterCursor')
    : null

  const { data: cfg, error: cfgError } = await supabase
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (cfgError) {
    console.error('[api/v1] feed jurisdiction lookup failed', cfgError)
    return { ok: false, reason: 'server_error' }
  }
  const jurisdiction: string | null = cfg?.jurisdiction ?? null

  let query = supabase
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
  if (cursor) {
    query = clusterCursor
      ? query.or(`created_at.lt.${cursor},and(created_at.eq.${cursor},cluster_id.lt.${clusterCursor})`)
      : query.lt('created_at', cursor)
  }

  const { data: rows, error } = await query.limit(200)
  if (error) {
    console.error('[api/v1] feed cards lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }

  const list = (rows ?? []) as IdeaCardRow[]

  if (!jurisdiction) {
    return parseFeed({
      state: 'no_source',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message: 'No jurisdiction configured for this workspace — the ideation feed has no source yet.',
    })
  }

  if (list.length === 0) {
    return parseFeed({
      state: 'empty',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message: 'No ideas for this day yet — the feed builds daily from clustered sources.',
    })
  }

  let resolved: ResolvedRuleset | null = null
  try {
    resolved = await loadResolvedRuleset(supabase, workspaceId, jurisdiction)
  } catch (e) {
    console.warn('[api/v1] feed ruleset resolution failed:', (e as Error).message)
  }

  if (!resolved) {
    return parseFeed({
      state: 'screen_unavailable',
      workspaceId,
      forDate,
      filteredCount: 0,
      lanes: emptyLanes(),
      message:
        'Compliance pre-screen is temporarily unavailable — the ideation feed is paused until the ruleset can be resolved.',
    })
  }

  let filteredCount = 0
  const visible: IdeaCardDTO[] = []

  for (const row of list) {
    if (row.compliance_flag === 'hard_gated') {
      filteredCount++
      continue
    }

    let liveFlag: ComplianceFlag = row.compliance_flag === 'amber' ? 'amber' : 'clear'
    const text = scannableTextFor(row)
    const report = runAdvisoryCheck(text, resolved, { jurisdiction })
    if (report.status === 'fail') {
      filteredCount++
      continue
    }
    if (report.status === 'warn') liveFlag = 'amber'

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

  if (visible.length === 0) {
    return parseFeed({
      state: 'all_filtered',
      workspaceId,
      forDate,
      filteredCount,
      lanes: emptyLanes(),
      message: `All ${filteredCount} idea${filteredCount === 1 ? '' : 's'} for this day were hidden by the compliance pre-screen.`,
    })
  }

  const lanes = emptyLanes()
  for (const card of visible) lanes[card.lane].push(card)

  return parseFeed({
    state: 'ok',
    workspaceId,
    forDate,
    filteredCount,
    lanes,
  })
}
