import { createServiceClient } from '@/lib/supabase/server'

/**
 * Every client that needs a human, in one stream.
 *
 * The whole thesis of this platform is that one operator runs many clients *by exception* —
 * they look at what is stuck, not at what is fine. That is also the cheapest possible test of
 * the thesis, and it does not need a line of agent runtime: pending approvals, the review
 * queue and failed runs all exist the moment content is bound to its client workspace.
 *
 * ─── The access model must match the detail surfaces ───
 *
 * A list surface and its detail surface that disagree about who is allowed in produce a
 * listed-but-404: this repo has shipped exactly that bug, from exactly this shape. Mission
 * Control is staff-only, and every link below opens a surface gated on `resolveWorkspaceActor`
 * (`created_by = actor OR is_staff(actor)`). A staff member therefore passes both, always —
 * so an item that appears here always opens.
 */

export type ExceptionKind =
  | 'compliance_approval'
  | 'content_review'
  | 'failed_run'
  | 'failed_task'
  | 'automation_barren'
  | 'agent_dispatch_stuck'
  | 'agent_wait_stuck'
  | 'agent_effect_indeterminate'
  | 'agent_cancel_pending'
  | 'agent_partial_publish'
  | 'agent_configuration_failed'

export interface WorkspaceException {
  id: string
  kind: ExceptionKind
  workspaceId: string
  workspaceName: string
  title: string
  detail: string
  /** Where the operator goes to resolve it. Always openable by anyone who can see it. */
  href: string
  createdAt: string
}

/**
 * Most urgent first: a blocked publish beats an unreviewed draft beats a dead run.
 *
 * `automation_barren` outranks `failed_run` deliberately. A failed run is one lost attempt inside a
 * turn that usually retries and delivers seconds later — on 2026-08-30 every one of the eight did.
 * A barren automation is a client receiving nothing, hour after hour, and it is the only lane here
 * that already knows it is repeating.
 */
const KIND_PRIORITY: Record<ExceptionKind, number> = {
  compliance_approval: 0,
  content_review: 1,
  automation_barren: 1,
  failed_run: 2,
  failed_task: 3,
  agent_dispatch_stuck: 3,
  agent_wait_stuck: 0,
  agent_effect_indeterminate: 0,
  agent_cancel_pending: 1,
  agent_partial_publish: 0,
  agent_configuration_failed: 0,
}

/**
 * Per-lane cap. This runs on every Mission Control page load, and the lanes are unbounded by
 * nature — `runs` already holds **420 failed rows** in production. They are all invisible today
 * only because no run carries a `client_workspace_id` yet; the FK writers landed one slice ago
 * (#318), so this stops being theoretical the moment the first automation is bound to a client.
 *
 * Fetching every failed run a client has ever had, to render a queue nobody will scroll, is the
 * shape of a page that is fine for a year and then times out.
 *
 * The cap takes the OLDEST, which is the same order the queue works in ("a stuck piece does not
 * get newer"), so the cap and the sort agree rather than fight.
 */
const LANE_LIMIT = 100

/**
 * How far back the barren-automation lane looks, in hours.
 *
 * ─── Why this lane is time-boxed when no other lane is ───
 *
 * Every other lane holds rows that STAY true until someone acts: a failed run is failed forever,
 * which is why `runs` has accumulated 68 of them and none will ever clear. A barren automation is
 * a rate, not an event, and the only useful question about it is "is this client getting nothing
 * RIGHT NOW". A rolling window answers that and — uniquely here — clears itself once the
 * automation starts delivering again, so a fixed client stops shouting without anyone dismissing
 * anything.
 *
 * 24h also matches the slowest schedule that exists (daily), so a daily automation gets exactly
 * one chance to appear rather than none.
 */
const BARREN_WINDOW_HOURS = 24

/**
 * Ceiling on the barren-automation scan.
 *
 * Deliberately far above the real rate — 68 unattended turns in the last SEVEN days — because this
 * lane counts rather than samples: unlike the capped lanes, a truncated fetch here would understate
 * "9 of 9" as "4 of 4" and quietly turn a total outage into a rounding error. If the cap is ever
 * reached the queue reports `partial`, because at that point the count is a floor.
 */
const BARREN_SCAN_LIMIT = 1000

function agentExceptionKind(row: {
  status: string | null
  status_reason: string | null
  reconciliation_reason: string | null
  current_stage: string | null
}): ExceptionKind {
  const reason = row.reconciliation_reason ?? ''
  if (row.status === 'cancelling' || reason.includes('cancel')) return 'agent_cancel_pending'
  if (row.status === 'waiting' || row.status_reason === 'approval' || row.status_reason === 'user_input') {
    return 'agent_wait_stuck'
  }
  if (reason.includes('partial_publish')) return 'agent_partial_publish'
  if (reason.includes('configuration')) return 'agent_configuration_failed'
  if (reason.includes('effect') || row.current_stage?.includes('effect')) return 'agent_effect_indeterminate'
  return 'agent_dispatch_stuck'
}

const AGENT_KIND_TITLE: Record<
  Extract<ExceptionKind,
    | 'agent_dispatch_stuck'
    | 'agent_wait_stuck'
    | 'agent_effect_indeterminate'
    | 'agent_cancel_pending'
    | 'agent_partial_publish'
    | 'agent_configuration_failed'>,
  string
> = {
  agent_dispatch_stuck: 'Agent dispatch stuck',
  agent_wait_stuck: 'Agent waiting on resume',
  agent_effect_indeterminate: 'Agent effect indeterminate',
  agent_cancel_pending: 'Agent cancellation pending',
  agent_partial_publish: 'Agent partial publish',
  agent_configuration_failed: 'Agent configuration failed',
}

function safeAgentDetail(row: {
  status: string | null
  status_reason: string | null
  reconciliation_reason: string | null
  current_stage: string | null
  last_error_code: string | null
  external_run_id: string | null
  error_id: string | null
}): string {
  return [
    row.reconciliation_reason || row.last_error_code || row.status || 'agent_task_exception',
    row.current_stage ? `stage=${row.current_stage}` : null,
    row.status_reason ? `wait=${row.status_reason}` : null,
    row.external_run_id ? `workflow=${row.external_run_id}` : null,
    row.error_id ? `error=${row.error_id}` : null,
  ].filter(Boolean).join(' · ')
}

export interface ExceptionQueue {
  exceptions: WorkspaceException[]
  /**
   * The TRUE total across all lanes, before the cap.
   *
   * Returned so the cap can never be silent. A truncated list that reports its own length as the
   * total reads as "this is everything" when it is not — and an operator who works an exception
   * queue to empty, believing it complete, is exactly the person this surface must not mislead.
   */
  total: number
  /**
   * At least one lane could not be counted, so `total` is a floor, not a total.
   *
   * The same failure this queue exists to avoid, one level up: until ENG-436 a lane whose query
   * errored contributed nothing and said nothing, so a database hiccup rendered as "nothing needs
   * you" — the most reassuring sentence on the page, produced by an outage. The health-check line
   * reads this and says "can't count what needs you" instead.
   *
   * Set from each lane result's own `error` field, never from a promise rejection: these queries
   * resolve with `{ data: null, error }` rather than throwing, so `Promise.all` never rejects and a
   * try/catch here would be permanently dead code.
   *
   * Existing callers that ignore this field keep working unchanged.
   */
  partial: boolean
}

/** No clients, or not staff. An empty stream is the correct answer, not an error. */
const EMPTY: ExceptionQueue = { exceptions: [], total: 0, partial: false }

/**
 * Everything awaiting a human, across every client.
 *
 * Returns an empty queue for non-staff — the Clients section is staff-only, and an empty stream
 * is the correct answer for someone with no clients rather than an error.
 */
export async function listExceptions(userId: string): Promise<ExceptionQueue> {
  const service = await createServiceClient()

  const { data: isStaff, error: staffErr } = await service.rpc('is_staff', { uid: userId })
  if (staffErr) {
    console.error('[exceptions] is_staff RPC failed:', staffErr)
    // Partial, NOT a clean zero. We could not establish whether this person has clients, so the
    // page must not tell them nothing needs them.
    return { ...EMPTY, partial: true }
  }
  // A non-staff caller genuinely has nothing here, and no clients is genuinely no exceptions. Both
  // are true zeros — only a FAILURE is partial.
  if (isStaff !== true) return EMPTY

  // Personal scratch workspaces are excluded at the source (ENG-436 KTD2). They are unlocked from
  // creation and belong to no client, so their stuck items would arrive in the launchpad's Needs you
  // grouping as a client group with no client — a row that names someone's scratchpad.
  const { data: workspaceRows, error: workspaceErr } = await service
    .from('client_workspaces')
    .select('id, name')
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .eq('is_personal', false)

  if (workspaceErr) {
    console.error('[exceptions] workspace lookup failed:', workspaceErr)
    return { ...EMPTY, partial: true }
  }

  const workspaces = new Map(
    ((workspaceRows ?? []) as Array<{ id: string; name: string }>).map((w) => [w.id, w.name]),
  )
  if (workspaces.size === 0) return EMPTY

  const workspaceIds = Array.from(workspaces.keys())

  const barrenSince = new Date(Date.now() - BARREN_WINDOW_HOURS * 60 * 60 * 1000).toISOString()

  // `count: 'exact'` gives the TRUE size of each lane even though we only fetch LANE_LIMIT of it.
  // That is what lets the cap be honest instead of silent.
  const [approvals, reviews, failures, failedTasks, agentTasks, doneTasks, recentRuns] = await Promise.all([
    service
      .from('compliance_pieces')
      .select('id, client_workspace_id, created_at, language', { count: 'exact' })
      .in('client_workspace_id', workspaceIds)
      .eq('status', 'in_approval_queue')
      .order('created_at', { ascending: true })
      .limit(LANE_LIMIT),

    service
      .from('content_outputs')
      .select('id, client_workspace_id, created_at, confidence_score', { count: 'exact' })
      .in('client_workspace_id', workspaceIds)
      .eq('review_status', 'pending_review')
      .eq('is_current', true)
      .order('created_at', { ascending: true })
      .limit(LANE_LIMIT),

    service
      .from('runs')
      .select('id, client_workspace_id, created_at, skip_reason', { count: 'exact' })
      .in('client_workspace_id', workspaceIds)
      .eq('status', 'failed')
      .order('created_at', { ascending: true })
      .limit(LANE_LIMIT),

    service
      .from('agent_tasks')
      .select('id, workspace_id, created_at, error', { count: 'exact' })
      .in('workspace_id', workspaceIds)
      .eq('status', 'failed')
      .in('trigger_type', ['automation', 'cron'])
      .order('created_at', { ascending: true })
      .limit(LANE_LIMIT),

    service
      .from('agent_tasks')
      .select(
        'id, workspace_id, status, status_reason, reconciliation_reason, current_stage, external_run_id, error_id, last_error_code, created_at',
        { count: 'exact' },
      )
      .in('workspace_id', workspaceIds)
      .in('status', ['waiting', 'cancelling', 'needs_reconciliation'])
      .order('created_at', { ascending: true })
      .limit(LANE_LIMIT),

    // ─── The barren-automation lane (Shahroz outage, 2026-08-30) ───
    //
    // `completed`, not `failed`. That word is the whole reason this lane exists: an unattended turn
    // that tried nine times, produced nothing and apologised to the client is recorded as COMPLETED,
    // because the agent's turn did finish — it just finished by giving up. It never reached
    // `generate` successfully, so no `runs` row was ever written either. Nine consecutive hours of a
    // client receiving nothing therefore matched the failed-runs lane (no run), the failed-tasks
    // lane (not failed) and the stuck-agent lane (not stuck) — three lanes, and it fell between all
    // of them. Meanwhile the queue confidently surfaced eight run failures that had all already
    // retried and delivered.
    //
    // The test is deliberately "did any content come out", not "did an error occur": an outcome
    // lane cannot be talked out of firing by an agent that believes it succeeded.
    service
      .from('agent_tasks')
      .select('id, workspace_id, conversation_id, created_at')
      .in('workspace_id', workspaceIds)
      .eq('status', 'completed')
      .in('trigger_type', ['automation', 'cron'])
      .gte('created_at', barrenSince)
      .order('created_at', { ascending: true })
      .limit(BARREN_SCAN_LIMIT),

    // Which conversations actually produced a run in the window. Fetched by workspace + time rather
    // than by a list of conversation ids: the id list would be an unbounded `in(...)` in a URL, and
    // this is the same handful of rows either way.
    service
      .from('runs')
      .select('conversation_id')
      .in('client_workspace_id', workspaceIds)
      .gte('created_at', barrenSince)
      .limit(BARREN_SCAN_LIMIT),
  ])

  const exceptions: WorkspaceException[] = []

  for (const p of (approvals.data ?? []) as Array<{
    id: string
    client_workspace_id: string
    created_at: string
    language: string | null
  }>) {
    const name = workspaces.get(p.client_workspace_id)
    if (!name) continue
    exceptions.push({
      id: `approval:${p.id}`,
      kind: 'compliance_approval',
      workspaceId: p.client_workspace_id,
      workspaceName: name,
      title: 'Awaiting compliance approval',
      detail: 'A regulated piece cannot publish until a different human approves it.',
      href: `/dashboard/clients/${p.client_workspace_id}/approvals`,
      createdAt: p.created_at,
    })
  }

  for (const c of (reviews.data ?? []) as Array<{
    id: string
    client_workspace_id: string
    created_at: string
    confidence_score: number | null
  }>) {
    const name = workspaces.get(c.client_workspace_id)
    if (!name) continue
    exceptions.push({
      id: `review:${c.id}`,
      kind: 'content_review',
      workspaceId: c.client_workspace_id,
      workspaceName: name,
      title: 'Content awaiting review',
      // ENG-267 — this used to read "Scored N — below the auto-approve threshold." Two things were
      // wrong with it once the bypass was measured: there is no threshold any more, and there never
      // was a meaningful score. `scoreContent` returned 92 or 45 on a field-presence check, so the
      // number told an operator nothing about the piece while looking like it did. Every piece
      // waits for a person now, and the queue says exactly that.
      //
      // ENG-365 deleted the scorer outright. The `confidence_score` column and the select above
      // stay — this query counts rows, and the value it reads is never rendered anywhere.
      detail: 'Produced and waiting on a human.',
      href: `/w/${c.client_workspace_id}`,
      createdAt: c.created_at,
    })
  }

  for (const r of (failures.data ?? []) as Array<{
    id: string
    client_workspace_id: string
    created_at: string
    skip_reason: string | null
  }>) {
    const name = workspaces.get(r.client_workspace_id)
    if (!name) continue
    exceptions.push({
      id: `run:${r.id}`,
      kind: 'failed_run',
      workspaceId: r.client_workspace_id,
      workspaceName: name,
      title: 'Production run failed',
      detail: r.skip_reason || 'The run did not complete.',
      href: `/w/${r.client_workspace_id}`,
      createdAt: r.created_at,
    })
  }

  for (const task of (failedTasks.data ?? []) as Array<{
    id: string
    workspace_id: string
    created_at: string
    error: string | null
  }>) {
    const name = workspaces.get(task.workspace_id)
    if (!name) continue
    exceptions.push({
      id: `task:${task.id}`,
      kind: 'failed_task',
      workspaceId: task.workspace_id,
      workspaceName: name,
      title: 'Automation run failed',
      detail: task.error || 'The automated run failed without a reason.',
      href: `/w/${task.workspace_id}`,
      createdAt: task.created_at,
    })
  }

  for (const task of (agentTasks.data ?? []) as Array<{
    id: string
    workspace_id: string
    status: string | null
    status_reason: string | null
    reconciliation_reason: string | null
    current_stage: string | null
    external_run_id: string | null
    error_id: string | null
    last_error_code: string | null
    created_at: string
  }>) {
    const name = workspaces.get(task.workspace_id)
    if (!name) continue
    const kind = agentExceptionKind(task) as keyof typeof AGENT_KIND_TITLE
    exceptions.push({
      id: `agent-task:${task.id}`,
      kind,
      workspaceId: task.workspace_id,
      workspaceName: name,
      title: AGENT_KIND_TITLE[kind],
      detail: safeAgentDetail(task),
      href: `/w/${task.workspace_id}?task=${encodeURIComponent(task.id)}`,
      createdAt: task.created_at,
    })
  }

  /**
   * One row per CLIENT, not per firing.
   *
   * An hourly automation that is dead produces 24 barren turns a day and would bury every other
   * lane inside two days — the queue would technically be correct and practically unreadable. What
   * an operator has to act on is the client, and the repeat count is the evidence that it is not a
   * one-off: "9 of 9" is a different sentence from "1 of 9" and only the rollup can say either.
   *
   * `agent_tasks` carries no automation id, so the workspace is also the finest grouping available.
   * A client with two automations, one healthy, reads as "9 of 17" — still true, still worth
   * opening, and the workspace is where the operator lands to tell them apart.
   */
  const producedConversations = new Set(
    ((recentRuns.data ?? []) as Array<{ conversation_id: string | null }>)
      .map((r) => r.conversation_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  )

  const barrenByWorkspace = new Map<
    string,
    { barren: number; attempted: number; oldest: string }
  >()
  for (const task of (doneTasks.data ?? []) as Array<{
    id: string
    workspace_id: string
    conversation_id: string | null
    created_at: string
  }>) {
    if (!workspaces.has(task.workspace_id)) continue
    const entry = barrenByWorkspace.get(task.workspace_id)
      ?? { barren: 0, attempted: 0, oldest: task.created_at }
    entry.attempted += 1
    // A turn whose conversation produced a run delivered something. Every automation firing opens
    // its OWN conversation (68 firings, 68 conversations over the last week), so a run carrying
    // this conversation id belongs to this turn and to no other.
    if (!task.conversation_id || !producedConversations.has(task.conversation_id)) {
      entry.barren += 1
      // Oldest BARREN firing — when this client's silence started, which is the age the queue
      // sorts on. The attempted count must not drag the age older than the actual problem.
      if (entry.barren === 1 || task.created_at < entry.oldest) entry.oldest = task.created_at
    }
    barrenByWorkspace.set(task.workspace_id, entry)
  }

  for (const [workspaceId, entry] of barrenByWorkspace) {
    if (entry.barren === 0) continue
    const name = workspaces.get(workspaceId)
    if (!name) continue
    const allOfThem = entry.barren === entry.attempted
    exceptions.push({
      id: `barren:${workspaceId}`,
      kind: 'automation_barren',
      workspaceId,
      workspaceName: name,
      title: allOfThem && entry.attempted > 1
        ? 'Automations are producing nothing'
        : 'An automated run produced nothing',
      detail:
        `${entry.barren} of ${entry.attempted} automated run${entry.attempted === 1 ? '' : 's'} in the `
        + `last ${BARREN_WINDOW_HOURS} hours finished without creating any content. `
        + 'The runs report themselves as completed, so nothing else here reports them.',
      href: `/w/${workspaceId}`,
      createdAt: entry.oldest,
    })
  }

  // The true size of every lane, BEFORE the cap — so a truncated queue can say so.
  //
  // The barren lane contributes the number of CLIENTS it emits, not the number of barren runs it
  // counted, so `total` keeps matching what the queue actually renders.
  const total =
    (approvals.count ?? 0) +
    (reviews.count ?? 0) +
    (failures.count ?? 0) +
    (failedTasks.count ?? 0) +
    (agentTasks.count ?? 0) +
    [...barrenByWorkspace.values()].filter((e) => e.barren > 0).length

  // A lane that errored contributed zero items AND zero to `total`, so the sum above is a floor.
  //
  // The barren lane is a floor for a SECOND reason the other lanes do not have: it is derived from
  // two queries, and a failure in EITHER direction lies quietly. If `doneTasks` fails there is
  // nothing to judge; if `recentRuns` fails the produced-set is empty and every turn in the window
  // looks barren. Both are read as partial rather than trusted.
  //
  // Hitting the scan ceiling is also partial: past it, "9 of 9" is no longer a count.
  const barrenScanTruncated =
    (doneTasks.data?.length ?? 0) >= BARREN_SCAN_LIMIT
    || (recentRuns.data?.length ?? 0) >= BARREN_SCAN_LIMIT

  const partial = [approvals, reviews, failures, failedTasks, agentTasks, doneTasks, recentRuns].some(
    (lane) => lane.error != null,
  ) || barrenScanTruncated
  if (partial) {
    console.error('[exceptions] at least one lane failed to load; counts are a floor', {
      approvals: approvals.error?.message,
      reviews: reviews.error?.message,
      failures: failures.error?.message,
      failedTasks: failedTasks.error?.message,
      agentTasks: agentTasks.error?.message,
      doneTasks: doneTasks.error?.message,
      recentRuns: recentRuns.error?.message,
      barrenScanTruncated,
    })
  }

  return { exceptions: sortExceptions(exceptions), total, partial }
}

/** Exported for the test suite: urgency first, then oldest — a stuck piece does not get newer. */
export function sortExceptions(exceptions: WorkspaceException[]): WorkspaceException[] {
  return [...exceptions].sort((a, b) => {
    const byKind = KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind]
    if (byKind !== 0) return byKind
    return a.createdAt.localeCompare(b.createdAt)
  })
}
