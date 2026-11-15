import type { ExceptionKind, WorkspaceException } from '@/lib/mission-control/exceptions'
import type { RosterComplianceState } from '@/lib/mission-control/roster-compliance'
import { isLiveClientWorkspace, isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

/**
 * The Mission Control launchpad, as data.
 *
 * Everything the front page renders — the tile grid, the health-check line, the four folds and the
 * by-the-numbers strip — is derived here from the loads the page already does. No function in this
 * file fetches anything; that is the point. The page's one client query got three more columns
 * (ENG-436 KTD1) and the rest is arithmetic, so the launchpad costs no reads the old page did not
 * already pay for.
 *
 * Keeping it pure is also what makes the partition testable. "Which clients are live" is the single
 * most consequential rule on this page — get it wrong and a real client vanishes or a half-built one
 * gets a tile that bounces — and a rule embedded in a server component can only be tested through a
 * PostgREST mock.
 */

// ────────────────────────────────────────────────────────────
// Input shapes — what the page's widened select returns
// ────────────────────────────────────────────────────────────

export interface WorkspaceContentStats {
  draft_count: number | null
  pending_review_count: number | null
  approved_count: number | null
  published_count: number | null
  /**
   * Moves on content status transitions only — create, submit, approve, publish, delete — via the
   * baseline's `update_workspace_content_stats()` trigger. It is NOT a general "last touched": a
   * chat message or a brand edit does not move it, and the row does not exist at all until the
   * client's first piece lands.
   */
  updated_at?: string | null
}

/** One row of the page's widened `client_workspaces` select. */
export interface LaunchpadWorkspaceRow {
  id: string
  name: string
  onboarding_status?: string | null
  is_personal?: boolean | null
  is_test?: boolean | null
  /** ENG-2109: 'chat' for a brand made with add_brand; 'mission_control' (or absent) for an agency client. */
  origin?: string | null
  am_user_id?: string | null
  updated_at?: string | null
  /** PostgREST returns an embedded one-to-one as either the object or a one-element array. */
  workspace_content_stats?: WorkspaceContentStats | WorkspaceContentStats[] | null
}

// ────────────────────────────────────────────────────────────
// Output shapes
// ────────────────────────────────────────────────────────────

export interface ClientCounts {
  draft: number
  awaitingReview: number
  approved: number
  published: number
}

export interface LaunchpadClient {
  id: string
  name: string
  amName: string | null
  /** The client's last content status change, else the workspace record's own last edit. */
  lastActivity: string | null
  counts: ClientCounts
  /** Draft + awaiting review + approved + published — what "Total Produced" has always meant. */
  produced: number
  isTest: boolean
  onboardingStatus: 'onboarding' | 'onboarded'
  compliance: RosterComplianceState
}

export interface LaunchpadPartitions {
  live: LaunchpadClient[]
  onboarding: LaunchpadClient[]
  test: LaunchpadClient[]
  /** ENG-2109: brands made in chat (customers' own, and staff test brands). Never agency clients. */
  selfServe: LaunchpadClient[]
}

export interface LaunchpadTotals extends ClientCounts {
  produced: number
  /** Number of live clients — the "N live clients" in the health-check line. */
  clients: number
}

export interface ExceptionKindBreakdown {
  kind: ExceptionKind
  count: number
  /** Already pluralised: "5 awaiting review", "1 failed run". */
  label: string
}

export interface ExceptionGroup {
  workspaceId: string
  workspaceName: string
  isTest: boolean
  count: number
  breakdown: ExceptionKindBreakdown[]
  items: WorkspaceException[]
}

export interface NeedsYouModel {
  groups: ExceptionGroup[]
  /** How many items were actually loaded (the per-lane cap bites here). */
  shown: number
  /** The true total across every lane, before the cap. */
  total: number
  /** At least one lane could not be counted. Not the same as "nothing needs you". */
  partial: boolean
}

export interface LaunchpadModel {
  /**
   * The client query failed. Distinct from "no clients": the page must say so rather than render an
   * empty grid and four zeros, which reads as a calm, working system (R26).
   */
  queryFailed: boolean
  live: LaunchpadClient[]
  onboarding: LaunchpadClient[]
  test: LaunchpadClient[]
  selfServe: LaunchpadClient[]
  totals: LaunchpadTotals
  needsYou: NeedsYouModel
}

// ────────────────────────────────────────────────────────────
// Tile facts
// ────────────────────────────────────────────────────────────

const EMPTY_COUNTS: ClientCounts = { draft: 0, awaitingReview: 0, approved: 0, published: 0 }

function readStats(
  row: LaunchpadWorkspaceRow,
): WorkspaceContentStats | null {
  const stats = row.workspace_content_stats
  if (Array.isArray(stats)) return stats[0] ?? null
  return stats ?? null
}

/**
 * The four counts, the produced total, and the last-activity timestamp for one client.
 *
 * A client with no content has no `workspace_content_stats` row at all, so "no stats" is the normal
 * first state of every client, not an error — it renders as zeros and falls back to the workspace
 * record's own `updated_at` so a brand-new client still shows when it was set up rather than "—".
 */
export function tileFacts(row: LaunchpadWorkspaceRow): {
  counts: ClientCounts
  produced: number
  lastActivity: string | null
} {
  const stats = readStats(row)
  if (!stats) {
    return { counts: EMPTY_COUNTS, produced: 0, lastActivity: row.updated_at ?? null }
  }

  const counts: ClientCounts = {
    draft: stats.draft_count ?? 0,
    awaitingReview: stats.pending_review_count ?? 0,
    approved: stats.approved_count ?? 0,
    published: stats.published_count ?? 0,
  }

  return {
    counts,
    produced: counts.draft + counts.awaitingReview + counts.approved + counts.published,
    lastActivity: stats.updated_at ?? row.updated_at ?? null,
  }
}

// ────────────────────────────────────────────────────────────
// Partitioning
// ────────────────────────────────────────────────────────────

/** Most recent activity first, then by name. A client with no timestamp sorts last, never first. */
function byActivityThenName(a: LaunchpadClient, b: LaunchpadClient): number {
  if (a.lastActivity !== b.lastActivity) {
    if (a.lastActivity === null) return 1
    if (b.lastActivity === null) return -1
    return b.lastActivity.localeCompare(a.lastActivity)
  }
  return a.name.localeCompare(b.name)
}

export interface PartitionInput {
  rows: LaunchpadWorkspaceRow[]
  amNameById: Map<string, string>
  complianceById: Map<string, RosterComplianceState>
}

/**
 * Split every non-archived client into the three places the launchpad can show it.
 *
 * ─── "Live" means UNLOCKED, not "Master Lens is Definitive" ───
 *
 * This is a deliberate change from the page's old gate (ENG-436, Andre's call). Unlocked is the rule
 * the workspace's own front door enforces, so a tile keyed on it always opens; a Definitive-lens
 * tile can belong to a workspace the layout will bounce, which is a tile that lies. The two rules
 * can disagree in both directions and the sidebar still uses the Definitive one — see the plan's
 * System-Wide Impact.
 *
 * ─── One home per client ───
 *
 * The order of the branches below is the rule, not an accident. A personal scratch workspace appears
 * NOWHERE: it is unlocked from the moment it is created, so without the first branch every staff
 * member's own scratchpad would render as a live client. A flagged test client goes to Test whether
 * or not it is unlocked, so a half-onboarded test workspace does not also show under Onboarding.
 */
export function partitionClients({
  rows,
  amNameById,
  complianceById,
}: PartitionInput): LaunchpadPartitions {
  const live: LaunchpadClient[] = []
  const onboarding: LaunchpadClient[] = []
  const test: LaunchpadClient[] = []
  const selfServe: LaunchpadClient[] = []

  for (const row of rows) {
    if (row.is_personal === true) continue

    const { counts, produced, lastActivity } = tileFacts(row)
    const unlocked = isWorkspaceUnlocked(row.onboarding_status)

    const client: LaunchpadClient = {
      id: row.id,
      name: row.name,
      amName: row.am_user_id ? amNameById.get(row.am_user_id) ?? null : null,
      lastActivity,
      counts,
      produced,
      isTest: row.is_test === true,
      // Normalised through the ONE shared predicate. An inline `=== 'onboarding'` literal here would
      // fail OPEN in the opposite direction to the server gate: any value that was not exactly
      // 'onboarding' would render as a live client.
      onboardingStatus: unlocked ? 'onboarded' : 'onboarding',
      // A row the loader returned nothing for degrades to `unknown`, never to "not regulated" — the
      // absence of an answer is not an answer that the compliance gate is inactive.
      compliance: complianceById.get(row.id) ?? { status: 'unknown' },
    }

    // ENG-2109: a brand made in chat is never an agency client, live or not, test or not.
    if (row.origin === 'chat') selfServe.push(client)
    else if (client.isTest) test.push(client)
    else if (isLiveClientWorkspace(row)) live.push(client)
    else onboarding.push(client)
  }

  return {
    live: live.sort(byActivityThenName),
    onboarding: onboarding.sort(byActivityThenName),
    test: test.sort(byActivityThenName),
    selfServe: selfServe.sort(byActivityThenName),
  }
}

// ────────────────────────────────────────────────────────────
// Totals
// ────────────────────────────────────────────────────────────

/**
 * The by-the-numbers strip and the health-check line, over LIVE clients only.
 *
 * Test and onboarding clients are excluded on purpose: the point of the test switch is that a
 * sandbox's thirty throwaway drafts stop inflating the number anyone quotes.
 */
export function computeTotals(live: LaunchpadClient[]): LaunchpadTotals {
  return live.reduce<LaunchpadTotals>(
    (acc, client) => {
      acc.draft += client.counts.draft
      acc.awaitingReview += client.counts.awaitingReview
      acc.approved += client.counts.approved
      acc.published += client.counts.published
      acc.produced += client.produced
      acc.clients += 1
      return acc
    },
    { draft: 0, awaitingReview: 0, approved: 0, published: 0, produced: 0, clients: 0 },
  )
}

// ────────────────────────────────────────────────────────────
// Needs you — grouped per client
// ────────────────────────────────────────────────────────────

/**
 * Phrases for the per-client breakdown line ("5 awaiting review · 1 failed run").
 *
 * Deliberately NOT the `KIND_META` labels `ExceptionQueue` renders. Those are one-word chips beside
 * an icon ("Review", "Failed"); these have to read as a sentence fragment next to a number, and two
 * different agent kinds both labelled "Agent" would collapse into an unreadable "3 agent · 2 agent".
 */
const KIND_PHRASE: Record<ExceptionKind, { one: string; many: string }> = {
  compliance_approval: { one: 'awaiting approval', many: 'awaiting approval' },
  content_review: { one: 'awaiting review', many: 'awaiting review' },
  failed_run: { one: 'failed run', many: 'failed runs' },
  failed_task: { one: 'failed automation', many: 'failed automations' },
  // Reads next to a number in a client row: "1 automation producing nothing". Always 1 in practice
  // — the lane emits one row per client — but the plural is kept so the phrase never depends on it.
  automation_barren: {
    one: 'automation producing nothing',
    many: 'automations producing nothing',
  },
  agent_dispatch_stuck: { one: 'stuck dispatch', many: 'stuck dispatches' },
  agent_wait_stuck: { one: 'agent waiting', many: 'agents waiting' },
  agent_effect_indeterminate: { one: 'indeterminate effect', many: 'indeterminate effects' },
  agent_cancel_pending: { one: 'pending cancellation', many: 'pending cancellations' },
  agent_partial_publish: { one: 'partial publish', many: 'partial publishes' },
  agent_configuration_failed: { one: 'configuration failure', many: 'configuration failures' },
}

export function formatKindCount(kind: ExceptionKind, count: number): string {
  const phrase = KIND_PHRASE[kind]
  return `${count} ${count === 1 ? phrase.one : phrase.many}`
}

/**
 * Turn the flat exception stream into one row per client.
 *
 * The old page rendered one row per ITEM, which put 224 rows between an account manager and the
 * clients they came for. Grouping keeps the signal (who is stuck, and how badly) and costs one line
 * per client instead of one screen.
 *
 * Test clients sort after real clients rather than being dropped: a failed run on a sandbox is
 * still a person's problem, it is just nobody's emergency.
 *
 * `exceptions` is expected already sorted (urgency, then oldest) — `listExceptions` sorts it — and
 * that order is preserved inside each group and used to break ties in the breakdown.
 */
export function groupExceptionsByClient(
  exceptions: WorkspaceException[],
  testWorkspaceIds: ReadonlySet<string>,
): ExceptionGroup[] {
  const groups = new Map<string, ExceptionGroup>()

  for (const exception of exceptions) {
    let group = groups.get(exception.workspaceId)
    if (!group) {
      group = {
        workspaceId: exception.workspaceId,
        workspaceName: exception.workspaceName,
        isTest: testWorkspaceIds.has(exception.workspaceId),
        count: 0,
        breakdown: [],
        items: [],
      }
      groups.set(exception.workspaceId, group)
    }
    group.count += 1
    group.items.push(exception)

    const existing = group.breakdown.find((b) => b.kind === exception.kind)
    if (existing) existing.count += 1
    else group.breakdown.push({ kind: exception.kind, count: 1, label: '' })
  }

  for (const group of groups.values()) {
    // Biggest kind first; ties keep the order the kinds first appeared, which is urgency order.
    group.breakdown.sort((a, b) => b.count - a.count)
    for (const entry of group.breakdown) entry.label = formatKindCount(entry.kind, entry.count)
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.isTest !== b.isTest) return a.isTest ? 1 : -1
    if (a.count !== b.count) return b.count - a.count
    return a.workspaceName.localeCompare(b.workspaceName)
  })
}

// ────────────────────────────────────────────────────────────
// The whole model
// ────────────────────────────────────────────────────────────

export interface BuildLaunchpadModelInput {
  rows: LaunchpadWorkspaceRow[] | null
  /** True when the client query itself errored — R26's failure screen, not an empty grid. */
  queryFailed: boolean
  amNameById: Map<string, string>
  complianceById: Map<string, RosterComplianceState>
  exceptions: WorkspaceException[]
  exceptionTotal: number
  exceptionsPartial: boolean
}

export function buildLaunchpadModel({
  rows,
  queryFailed,
  amNameById,
  complianceById,
  exceptions,
  exceptionTotal,
  exceptionsPartial,
}: BuildLaunchpadModelInput): LaunchpadModel {
  const { live, onboarding, test, selfServe } = partitionClients({
    rows: rows ?? [],
    amNameById,
    complianceById,
  })

  // ENG-2109: a customer brand's exceptions still reach staff, grouped after the agency clients like a test
  // client's, never as an agency client group.
  const testIds = new Set([...test, ...selfServe].map((c) => c.id))

  return {
    queryFailed,
    live,
    onboarding,
    test,
    selfServe,
    totals: computeTotals(live),
    needsYou: {
      groups: groupExceptionsByClient(exceptions, testIds),
      shown: exceptions.length,
      // `total` is the pre-cap count from `listExceptions`. Falling back to the loaded length would
      // reproduce exactly the lie the cap exists to avoid: "you have cleared everything".
      total: exceptionTotal,
      partial: exceptionsPartial,
    },
  }
}
