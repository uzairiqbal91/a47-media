import type { CostAttribution } from '@/lib/ai/usage-meter'

/**
 * ENG-1141 — the cost attribution for work done on one `runs` row (a piece).
 *
 * The agent task is `runs.metadata.agent_task_id`, stamped at the one `runs` insert (ENG-534): it is
 * how a plan item (`daily_plan_items.agent_task_id`) and the weekly review find a piece's spend.
 */
export function runCostAttribution(
  runId: string,
  run: { client_workspace_id?: string | null; publisher_id?: string | null; metadata?: unknown } | null | undefined,
): CostAttribution {
  const metadata = run?.metadata && typeof run.metadata === 'object' ? run.metadata as Record<string, unknown> : {}
  const taskId = typeof metadata.agent_task_id === 'string' ? metadata.agent_task_id : null
  return {
    runId,
    workspaceId: run?.client_workspace_id ?? null,
    publisherId: run?.publisher_id ?? null,
    taskId,
  }
}
