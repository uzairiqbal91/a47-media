/**
 * ENG-298 U5 / KTD4 — file and reopen a Linear issue for a firing ops alert.
 *
 * The FIRST Linear integration in the Workbench. Deliberately minimal: two operations against the
 * public GraphQL API, no SDK, no client cache, no webhook. It exists because an ops alert nobody
 * looks at is not an alarm — the ticket lands where Andre already works.
 *
 * ── Contract ──
 *  - BEST-EFFORT, ALWAYS. Every function returns a result object and never throws. A Linear outage
 *    must not fail the cron: the ops alert is the unconditional half of the delivery (it is raised
 *    first, and never depends on this file), and the ticket is reconciled afterwards. A failure is
 *    recorded in the alert's context and retried on the next firing.
 *  - `LINEAR_API_KEY` is read inline, per the repo's bare-`process.env` convention, and is NEVER
 *    logged or echoed — not in an error message, not in a thrown value, not in the alert context.
 *  - Personal API keys go in a RAW `Authorization` header — no `Bearer` prefix. That is Linear's
 *    documented format and getting it wrong returns a 400 that reads like a bad query.
 *  - WRITES ARE PRODUCTION-ONLY, enforced in code — see {@link linearWriteRefusal}.
 */

import { currentOriginEnv } from '@/lib/agent/durable/origin-env'

const LINEAR_ENDPOINT = 'https://api.linear.app/graphql'
/** The board the alarm files to. Overridable so a test workspace never posts to the real board. */
const DEFAULT_TEAM_KEY = 'ENG'
/** Bounded: this runs inside a cron with a maxDuration, and a hung Linear must not eat it. */
const LINEAR_TIMEOUT_MS = 15_000

export type LinearResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string }

/**
 * ENG-433 — why a write refuses anywhere but production.
 *
 * There is ONE Linear board. There are three Vercel environments and every developer's laptop, and
 * `LINEAR_API_KEY` is scoped to Preview as well as Production, so every one of them can write to
 * it. `CRON_SECRET` is scoped wider still (Development too), and `scripts/drive-preview-crons.ts`
 * exists specifically to tick every cron against a preview deployment — a legitimate tool, because
 * Vercel runs crons on production deployments only.
 *
 * Put those together and 2026-08-27 happened: a preview deployment reading the PREVIEW database
 * (its own `NEXT_PUBLIC_SUPABASE_URL`, which holds no editorial articles) correctly fired the
 * zero-ingest alarm for that database, wrote its ops-alert row to that database, and then filed
 * ENG-428 on the real production board claiming the pipeline was dead. Production had received 166
 * articles in the window it reported as empty. Nothing malfunctioned; the blast radius was simply
 * never bounded.
 *
 * ── Why unknown is a REFUSAL here, and not "mine" ──
 * {@link currentOriginEnv} returns null off-platform, and its own caller treats null as
 * own-environment on purpose — a reconciler must keep settling pre-column and local tasks. This
 * guard needs the opposite default. A ticket is written to a shared, human-facing board that five
 * people read; the cost of not filing one is a missed alarm we can see in the logs, and the cost of
 * filing a wrong one is a real incident ticket that sends someone chasing a pipeline that is fine.
 * Fail closed.
 *
 * ── Why this cannot silently disarm the alarm ──
 * Vercel always sets `VERCEL_ENV` on a deployment, so a production cron reaches `'production'` and
 * files exactly as before. If that ever stopped being true the refusal is loud, not silent: the
 * reason is returned to the caller, logged, and surfaced in the cron's own JSON response as
 * `skipped_non_production`. "We chose not to file" must never look like "there was nothing to
 * file" — the same rule the watchdog's could-not-measure arm already lives by.
 *
 * @returns the reason writes are refused, or `null` when they are permitted.
 */
export function linearWriteRefusal(): string | null {
  const env = currentOriginEnv()
  if (env === 'production') return null
  return env
    ? `non-production environment (VERCEL_ENV=${env})`
    : 'unknown environment (VERCEL_ENV unset — local, CI, or an off-platform worker)'
}

/** State categories Linear exposes. `completed` and `canceled` are the two that mean "closed". */
const CLOSED_STATE_TYPES = new Set(['completed', 'canceled'])

/**
 * One GraphQL round-trip.
 *
 * GraphQL answers 200 with an `errors` array for a failed operation, so a status check alone reads
 * a rejected mutation as a success — the shape that makes a "filed" ticket that does not exist.
 */
async function linearRequest<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<LinearResult<T>> {
  const apiKey = process.env.LINEAR_API_KEY
  if (!apiKey) {
    return { ok: false, error: 'LINEAR_API_KEY is not configured' }
  }
  try {
    const response = await fetch(LINEAR_ENDPOINT, {
      method: 'POST',
      headers: {
        // Raw key, not `Bearer <key>` — Linear's documented personal-API-key format.
        Authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(LINEAR_TIMEOUT_MS),
    })
    if (!response.ok) {
      // Status text only. A body can echo the request — and the request carries the key's headers
      // in some proxy error pages — so it is never surfaced or stored.
      return { ok: false, error: `Linear HTTP ${response.status}` }
    }
    const payload = (await response.json()) as { data?: T; errors?: { message?: string }[] }
    if (payload.errors?.length) {
      return { ok: false, error: payload.errors.map((e) => e.message ?? 'unknown').join('; ').slice(0, 300) }
    }
    if (!payload.data) return { ok: false, error: 'Linear returned no data' }
    return { ok: true, data: payload.data }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: message.slice(0, 300) }
  }
}

export interface FiledLinearIssue {
  id: string
  identifier: string
  url: string
}

/** Resolve the Engineering team's id from its key, so no UUID is hardcoded in this repo. */
async function resolveTeamId(): Promise<LinearResult<string>> {
  const teamKey = process.env.LINEAR_TEAM_KEY?.trim() || DEFAULT_TEAM_KEY
  const result = await linearRequest<{ teams: { nodes: { id: string }[] } }>(
    'query TeamByKey($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }',
    { key: teamKey },
  )
  if (!result.ok) return result
  const id = result.data.teams.nodes[0]?.id
  return id ? { ok: true, data: id } : { ok: false, error: `No Linear team with key ${teamKey}` }
}

/** File a new issue on the Engineering board. */
export async function fileLinearIssue(input: {
  title: string
  description: string
  /** Optional. Watchdog leaves this unset (unassigned ENG ticket). Wallet pings assign Ken. */
  assigneeId?: string
  /** Optional. Wallet pings subscribe Ken + Andre + Haris so Linear notifies those accounts. */
  subscriberIds?: string[]
}): Promise<LinearResult<FiledLinearIssue>> {
  // Before `resolveTeamId`, so a refused environment makes no Linear request at all.
  const refusal = linearWriteRefusal()
  if (refusal) return { ok: false, error: `refused: ${refusal}` }
  const team = await resolveTeamId()
  if (!team.ok) return team
  const createInput: Record<string, unknown> = {
    title: input.title,
    description: input.description,
    teamId: team.data,
  }
  if (input.assigneeId) createInput.assigneeId = input.assigneeId
  if (input.subscriberIds?.length) createInput.subscriberIds = input.subscriberIds
  const result = await linearRequest<{
    issueCreate: { success: boolean; issue: FiledLinearIssue | null }
  }>(
    `mutation FileIssue($input: IssueCreateInput!) {
       issueCreate(input: $input) {
         success
         issue { id identifier url }
       }
     }`,
    { input: createInput },
  )
  if (!result.ok) return result
  const { success, issue } = result.data.issueCreate
  // `success: false` with no error array is a real Linear response shape. Treating it as filed is
  // how a stored issue id ends up pointing at nothing, which then suppresses every future filing.
  if (!success || !issue) return { ok: false, error: 'Linear issueCreate returned no issue' }
  return { ok: true, data: issue }
}

/** Best-effort comment. Used to @mention Ken/Andre/Haris when a wallet ticket is reopened. */
export async function commentOnLinearIssue(
  issueId: string,
  body: string,
): Promise<LinearResult<{ id: string }>> {
  const refusal = linearWriteRefusal()
  if (refusal) return { ok: false, error: `refused: ${refusal}` }
  const result = await linearRequest<{
    commentCreate: { success: boolean; comment: { id: string } | null }
  }>(
    `mutation CommentOnIssue($input: CommentCreateInput!) {
       commentCreate(input: $input) {
         success
         comment { id }
       }
     }`,
    { input: { issueId, body } },
  )
  if (!result.ok) return result
  if (!result.data.commentCreate.success || !result.data.commentCreate.comment) {
    return { ok: false, error: 'Linear commentCreate returned no comment' }
  }
  return { ok: true, data: { id: result.data.commentCreate.comment.id } }
}

export type LinearIssueState = { closed: boolean; stateName: string | null }

/** Read an issue's current state, to decide whether a persisting alarm needs it reopened. */
export async function readLinearIssueState(issueId: string): Promise<LinearResult<LinearIssueState>> {
  const result = await linearRequest<{
    issue: { state: { name: string; type: string } | null } | null
  }>('query IssueState($id: String!) { issue(id: $id) { state { name type } } }', { id: issueId })
  if (!result.ok) return result
  const state = result.data.issue?.state
  if (!result.data.issue) return { ok: false, error: 'Linear issue not found' }
  return {
    ok: true,
    data: { closed: state ? CLOSED_STATE_TYPES.has(state.type) : false, stateName: state?.name ?? null },
  }
}

/**
 * Reopen a closed issue by moving it to the team's first `unstarted` state (Todo).
 *
 * Chosen over `started`: reopening should put the ticket back in the queue, not claim someone is
 * working it. If the team has no unstarted state, a backlog state is the fallback.
 */
export async function reopenLinearIssue(issueId: string): Promise<LinearResult<{ stateName: string }>> {
  // Reopening is a write to the shared board too — a preview alarm must not resurrect a ticket a
  // human deliberately closed.
  const refusal = linearWriteRefusal()
  if (refusal) return { ok: false, error: `refused: ${refusal}` }
  const team = await resolveTeamId()
  if (!team.ok) return team
  const states = await linearRequest<{
    workflowStates: { nodes: { id: string; name: string; type: string; position: number }[] }
  }>(
    `query TeamStates($teamId: ID!) {
       workflowStates(filter: { team: { id: { eq: $teamId } } }) {
         nodes { id name type position }
       }
     }`,
    { teamId: team.data },
  )
  if (!states.ok) return states
  const ordered = [...states.data.workflowStates.nodes].sort((a, b) => a.position - b.position)
  const target = ordered.find((s) => s.type === 'unstarted') ?? ordered.find((s) => s.type === 'backlog')
  if (!target) return { ok: false, error: 'No open workflow state on the Linear team' }

  const result = await linearRequest<{ issueUpdate: { success: boolean } }>(
    `mutation ReopenIssue($id: String!, $stateId: String!) {
       issueUpdate(id: $id, input: { stateId: $stateId }) { success }
     }`,
    { id: issueId, stateId: target.id },
  )
  if (!result.ok) return result
  if (!result.data.issueUpdate.success) return { ok: false, error: 'Linear issueUpdate reported failure' }
  return { ok: true, data: { stateName: target.name } }
}
