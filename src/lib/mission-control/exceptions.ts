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

/** Most urgent first: a blocked publish beats an unreviewed draft beats a dead run. */
const KIND_PRIORITY: Record<ExceptionKind, number> = {
  compliance_approval: 0,
  content_review: 1,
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

  // `count: 'exact'` gives the TRUE size of each lane even though we only fetch LANE_LIMIT of it.
  // That is what lets the cap be honest instead of silent.
  const [approvals, reviews, failures, failedTasks, agentTasks] = await Promise.all([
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

  // The true size of every lane, BEFORE the cap — so a truncated queue can say so.
  const total =
    (approvals.count ?? 0) +
    (reviews.count ?? 0) +
    (failures.count ?? 0) +
    (failedTasks.count ?? 0) +
    (agentTasks.count ?? 0)

  // A lane that errored contributed zero items AND zero to `total`, so the sum above is a floor.
  const partial = [approvals, reviews, failures, failedTasks, agentTasks].some(
    (lane) => lane.error != null,
  )
  if (partial) {
    console.error('[exceptions] at least one lane failed to load; counts are a floor', {
      approvals: approvals.error?.message,
      reviews: reviews.error?.message,
      failures: failures.error?.message,
      failedTasks: failedTasks.error?.message,
      agentTasks: agentTasks.error?.message,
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
