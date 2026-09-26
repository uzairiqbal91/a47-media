import type { SupabaseClient } from '@supabase/supabase-js'

import { paintProgressFrom } from '@/lib/content/feed-image-status'

/**
 * ENG-848 (C3) — one plain-English line for "what is the piece doing right now?".
 *
 * While `generate_full_pipeline` runs, the chat showed one frozen step ("Creating the content") and
 * a clock for four minutes. The server already knows far more: the durable effect ledger records
 * each pipeline stage as it starts and finishes, and the render variant now records how many slides
 * are painted. This turns those records into a line — no model call, no new state.
 *
 * Read by the chat's active-task poll. Every failure returns null (no line), never an error: a
 * progress line is decoration on a poll whose real job is liveness.
 */

const PIPELINE_TOOL = 'generate_full_pipeline'

const STAGE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  prepare: 'Getting started',
  'generate-angles': 'Looking for the best angle',
  'select-angle': 'Choosing the angle',
  'build-storyboard': 'Planning the piece',
  'generate-content': 'Writing the words',
  'run-compliance': 'Checking the facts and rules',
  'render-carousel': 'Getting the pictures ready',
  'synthesize-audio': 'Recording the audio',
  finalize: 'Finishing up',
})

export interface PipelineOperationFacts {
  operationKey: string
  state: string
}

export interface RenderFacts {
  /** The newest render variant's status, or null when no variant exists yet. */
  status: string | null
  painted: number | null
  total: number | null
}

/**
 * The stage running now: the operation the ledger holds as claimed, else — between two stages, while
 * the workflow hands off — the one after the last that finished. Null when nothing is known.
 */
export function currentPipelineStage(
  plan: readonly string[],
  operations: readonly PipelineOperationFacts[],
): string | null {
  const running = operations.find((operation) => operation.state === 'claimed')
  if (running) return running.operationKey
  // A pipeline whose stage failed leaves its effect `claimed` (183 such rows in 30 days on prod);
  // it is not moving on to the next stage, so there is nothing true to say about it.
  if (operations.some((operation) => operation.state === 'failed' || operation.state === 'indeterminate')) {
    return null
  }
  let lastDone = -1
  for (const operation of operations) {
    if (operation.state !== 'succeeded') continue
    lastDone = Math.max(lastDone, plan.indexOf(operation.operationKey))
  }
  if (lastDone < 0) return plan[0] ?? null
  return plan[lastDone + 1] ?? null
}

/** The line itself. `render` matters only while the render stage runs. */
export function pipelineProgressLabel(stage: string | null, render: RenderFacts | null): string | null {
  if (!stage) return null
  if (stage === 'render-carousel' && render?.status) {
    if (render.status === 'rendering' || render.status === 'queued') {
      const { painted, total } = render
      if (total && total > 0 && painted !== null && painted > 0) {
        return `Painting the slides (${Math.min(painted, total)} of ${total} done)`
      }
      return 'Painting the pictures'
    }
    // The variant is settled; the stage is saving it and choosing it as the piece's pictures.
    return STAGE_LABELS.finalize
  }
  return STAGE_LABELS[stage] ?? null
}

type EffectRow = { id: string; operation_plan: unknown }
type OperationRow = { operation_key: unknown; state: unknown; content_output_id: unknown }
type VariantRow = { status: unknown; paint_progress: unknown }

/**
 * Loads the facts for the task's live pipeline and returns its line, or null. `service` must be a
 * service-role client — the ledger lives in `agent_runtime`, which browsers never read — and the
 * CALLER must already have authorized the viewer for `workspaceId`.
 */
export async function loadPipelineProgress(
  service: SupabaseClient,
  input: { taskId: string; workspaceId: string },
): Promise<string | null> {
  try {
    const runtime = (service as unknown as { schema: (name: string) => SupabaseClient }).schema('agent_runtime')
    const { data: effect, error: effectError } = await runtime
      .from('effects')
      .select('id, operation_plan')
      .eq('task_id', input.taskId)
      .eq('workspace_id', input.workspaceId)
      .eq('tool_name', PIPELINE_TOOL)
      .in('state', ['pending', 'claimed', 'submitted'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (effectError || !effect) return null
    const row = effect as EffectRow
    const plan = Array.isArray(row.operation_plan)
      ? row.operation_plan.filter((key): key is string => typeof key === 'string')
      : []

    const { data: operationRows, error: operationError } = await runtime
      .from('effect_operations')
      .select('operation_key, state, content_output_id:safe_result->>contentOutputId')
      .eq('effect_id', row.id)
    if (operationError) return null
    const operations = ((operationRows ?? []) as OperationRow[]).map((operation) => ({
      operationKey: String(operation.operation_key),
      state: String(operation.state),
      contentOutputId: typeof operation.content_output_id === 'string' ? operation.content_output_id : null,
    }))
    const stage = currentPipelineStage(plan, operations)
    if (stage !== 'render-carousel') return pipelineProgressLabel(stage, null)

    const contentOutputId = operations.find((operation) => operation.contentOutputId)?.contentOutputId
    if (!contentOutputId) return pipelineProgressLabel(stage, null)
    const { data: variant, error: variantError } = await service
      .from('content_render_variants')
      .select('status, paint_progress:render_metadata->paint_progress')
      .eq('content_output_id', contentOutputId)
      .eq('client_workspace_id', input.workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (variantError || !variant) return pipelineProgressLabel(stage, null)
    const progress = paintProgressFrom((variant as VariantRow).paint_progress)
    return pipelineProgressLabel(stage, {
      status: typeof (variant as VariantRow).status === 'string' ? String((variant as VariantRow).status) : null,
      painted: progress?.done ?? null,
      total: progress?.total ?? null,
    })
  } catch {
    return null
  }
}
