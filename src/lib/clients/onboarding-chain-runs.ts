import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-421 U2 (R6, R8, R10, R11) — the onboarding chain's run rows.
 *
 * The build board has to tell four things apart that no outcome table can express: a step that is
 * WORKING, one that FAILED and can be retried, one that needs a HUMAN to supply something, and one
 * that simply has not started. `lens_versions` and `client_interviews` only ever answer "done".
 *
 * Every write here goes through a service client — the table has no `authenticated` write policy,
 * because a row that says "master lens completed" is what lets the board hand the operator a
 * receipt, and that claim may not be authorable by the party it is about.
 */

export const ONBOARDING_CHAIN_STEPS = [
  'sample_lens',
  'interview_questions',
  'qa_lens',
  'master_lens',
] as const

export type OnboardingChainStep = (typeof ONBOARDING_CHAIN_STEPS)[number]

export type OnboardingChainStatus = 'running' | 'completed' | 'failed' | 'needs_input'

export interface OnboardingChainRun {
  id: string
  step: OnboardingChainStep
  dedupeKey: string
  status: OnboardingChainStatus
  failureReason: string | null
  needsInputDetail: string | null
  startedAt: string
  finishedAt: string | null
}

/**
 * Postgres' unique-violation. The two partial unique indexes on this table ARE the concurrency
 * guard: we insert and read the error, rather than asking "is one already running?" and then
 * writing — a read-then-write whose answer its own write invalidates.
 */
const UNIQUE_VIOLATION = '23505'

export type StartChainStepResult =
  | { state: 'started'; runId: string }
  /** Another worker holds the one-running slot for this step. Do nothing; it will finish. */
  | { state: 'already_running' }
  /** This exact subject already completed. Re-enqueueing must not bill a second generation. */
  | { state: 'already_completed' }
  /** The bookkeeping itself failed. The caller decides whether the work is still worth doing. */
  | { state: 'error'; message: string }

export async function startChainStep(
  client: SupabaseClient,
  params: {
    workspaceId: string
    step: OnboardingChainStep
    /** What this run is FOR — an interview id, a lens version id. Never just the workspace. */
    dedupeKey: string
    startedByUserId?: string | null
  },
): Promise<StartChainStepResult> {
  const completed = await client
    .from('onboarding_chain_runs')
    .select('id')
    .eq('client_workspace_id', params.workspaceId)
    .eq('step', params.step)
    .eq('dedupe_key', params.dedupeKey)
    .eq('status', 'completed')
    .limit(1)
    .maybeSingle()

  if (completed.error) {
    return { state: 'error', message: completed.error.message }
  }
  if (completed.data) {
    return { state: 'already_completed' }
  }

  const inserted = await client
    .from('onboarding_chain_runs')
    .insert({
      client_workspace_id: params.workspaceId,
      step: params.step,
      dedupe_key: params.dedupeKey,
      status: 'running',
      started_by: params.startedByUserId ?? null,
    })
    .select('id')
    .single()

  if (inserted.error) {
    if (inserted.error.code === UNIQUE_VIOLATION) {
      // Either the one-running index (a concurrent worker) or the one-completed index (a race
      // that finished between the SELECT above and this INSERT). Both mean: not ours to run.
      return { state: 'already_running' }
    }
    return { state: 'error', message: inserted.error.message }
  }

  return { state: 'started', runId: (inserted.data as { id: string }).id }
}

/** The step did what it was asked. */
export async function completeChainStep(client: SupabaseClient, runId: string): Promise<void> {
  await finish(client, runId, { status: 'completed' })
}

/** The step failed in a way a retry could fix — a timeout, a provider error, a transient 500. */
export async function failChainStep(
  client: SupabaseClient,
  runId: string,
  failureReason: string,
): Promise<void> {
  await finish(client, runId, { status: 'failed', failure_reason: truncate(failureReason) })
}

/**
 * The step cannot proceed until a human supplies something specific (R8, AE9).
 *
 * `detail` names the missing thing. It is mandatory in the schema too: a `needs_input` row that
 * does not say what is missing is a dead end wearing a friendlier label than `failed`.
 */
export async function markChainStepNeedsInput(
  client: SupabaseClient,
  runId: string,
  detail: string,
): Promise<void> {
  await finish(client, runId, { status: 'needs_input', needs_input_detail: truncate(detail) })
}

async function finish(
  client: SupabaseClient,
  runId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await client
    .from('onboarding_chain_runs')
    .update({ ...patch, finished_at: new Date().toISOString() })
    .eq('id', runId)

  if (error) {
    // A run row we cannot close is a board row stuck on `working` until the timeout flips it —
    // honest, if unhelpful. Never throw onward: the generation itself already happened.
    console.error('[onboarding-chain] failed to close run', { runId, error: error.message })
  }
}

/** Every run for a workspace, newest first. The board's read (U6). */
export async function listOnboardingChainRuns(
  client: SupabaseClient,
  workspaceId: string,
): Promise<OnboardingChainRun[]> {
  const { data, error } = await client
    .from('onboarding_chain_runs')
    .select('id, step, dedupe_key, status, failure_reason, needs_input_detail, started_at, finished_at')
    .eq('client_workspace_id', workspaceId)
    .order('started_at', { ascending: false })

  if (error) {
    // The caller renders `unknown` with a refresh (AE8). It must never render `queued`, which
    // would claim the step has not started when the truth is that we could not check.
    throw new Error(`onboarding_chain_runs read failed: ${error.message}`)
  }

  return (data ?? []).map((row) => {
    const r = row as {
      id: string
      step: OnboardingChainStep
      dedupe_key: string
      status: OnboardingChainStatus
      failure_reason: string | null
      needs_input_detail: string | null
      started_at: string
      finished_at: string | null
    }
    return {
      id: r.id,
      step: r.step,
      dedupeKey: r.dedupe_key,
      status: r.status,
      failureReason: r.failure_reason,
      needsInputDetail: r.needs_input_detail,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
    }
  })
}

function truncate(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > 500 ? `${trimmed.slice(0, 497)}…` : trimmed || 'No detail recorded.'
}
