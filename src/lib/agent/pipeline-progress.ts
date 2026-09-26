import type { SupabaseClient } from '@supabase/supabase-js'

import { paintProgressFrom } from '@/lib/content/feed-image-status'

/**
 * ENG-848 (C3) — one plain-English line for "what is the piece doing right now?".
 *
 * While `generate_full_pipeline` runs, the chat showed one frozen step and a clock for minutes.
 * This turns records the pipeline already writes into a line — no model call, no new state.
 *
 * ── Why it reads the RUN'S OWN RECORDS, not the effect ledger ──
 * The first version read `agent_runtime.effects` / `effect_operations`. `service_role` has no grant
 * on the `agent_runtime` schema (checked on staging AND production, 2026-09-26): the ledger is only
 * written and read through the `public.*_agent_effect_*` SECURITY DEFINER functions. So the read
 * errored, the loader's fail-soft turned that into `null`, and the staging click-test saw no line
 * at all for a whole carousel run. The pipeline leaves a public trail that answers the same question
 * in the same order (staging task 6d699f39, run f49eae40):
 *
 *   runs row (metadata.agent_task_id)   created by `prepare`             15:14:26
 *   artifacts 'angles'                  end of `generate-angles`         15:15:20
 *   artifacts 'storyboard'              end of `build-storyboard`        15:16:21
 *   content_outputs row                 end of `generate-content`        15:16:41
 *   content_render_variants row         render painting (paint_progress) 15:16:46 → 15:17:16
 *
 * `runs.status` is NOT usable: the run is marked `completed` when the copy is written (15:16:41),
 * minutes before the render ends.
 *
 * Every failure returns null (no line), never an error: the line is decoration on a poll whose real
 * job is liveness.
 */

export type PipelineStage =
  | 'finding_angle'
  | 'planning'
  | 'writing'
  | 'preparing_pictures'
  | 'painting'
  | 'finishing'

const STAGE_LABELS: Readonly<Record<PipelineStage, string>> = Object.freeze({
  finding_angle: 'Looking for the best angle',
  planning: 'Planning the piece',
  writing: 'Writing the words',
  preparing_pictures: 'Getting the pictures ready',
  painting: 'Painting the pictures',
  finishing: 'Finishing up',
})

/** Formats whose pipeline draws pictures after the copy is written. */
const PICTURE_MODALITIES = new Set(['carousel', 'image'])

export interface PipelineRecords {
  artifactTypes: readonly string[]
  hasContentOutput: boolean
  /** The run's `metadata.format_intent.modality`, when it recorded one. */
  modality: string | null
  /** The run's newest render variant, if any. */
  variant: { status: string; painted: number | null; total: number | null } | null
}

/** The stage the run's records say it is in. Each record exists only once its stage has finished. */
export function pipelineStageFromRecords(records: PipelineRecords): PipelineStage {
  const { variant } = records
  if (variant) {
    return variant.status === 'rendering' || variant.status === 'queued' ? 'painting' : 'finishing'
  }
  if (records.hasContentOutput) {
    // A text piece has no pictures to draw: after its copy exists, only finalizing is left.
    return records.modality && !PICTURE_MODALITIES.has(records.modality) ? 'finishing' : 'preparing_pictures'
  }
  if (records.artifactTypes.includes('storyboard')) return 'writing'
  if (records.artifactTypes.includes('angles')) return 'planning'
  return 'finding_angle'
}

export function pipelineProgressLabel(stage: PipelineStage, variant: PipelineRecords['variant']): string {
  if (stage === 'painting' && variant) {
    const { painted, total } = variant
    if (total && total > 0 && painted !== null && painted > 0) {
      return `Painting the slides (${Math.min(painted, total)} of ${total} done)`
    }
  }
  return STAGE_LABELS[stage]
}

type RunRow = { id: string; metadata: unknown }
type VariantRow = { status: unknown; paint_progress: unknown }

function modalityOf(metadata: unknown): string | null {
  const intent = (metadata as { format_intent?: { modality?: unknown } } | null)?.format_intent
  return typeof intent?.modality === 'string' ? intent.modality : null
}

/**
 * Loads the task's newest pipeline run and returns its line, or null when the task has no run yet
 * (research, or a turn that makes nothing). `service` must be a service-role client and the CALLER
 * must already have authorized the viewer for `workspaceId`.
 */
export async function loadPipelineProgress(
  service: SupabaseClient,
  input: { taskId: string; workspaceId: string; conversationId: string; since: string | null },
): Promise<string | null> {
  try {
    let runQuery = service
      .from('runs')
      .select('id, metadata')
      // `conversation_id` is the indexed column; the task id narrows to this turn's runs.
      .eq('conversation_id', input.conversationId)
      .eq('client_workspace_id', input.workspaceId)
      .eq('metadata->>agent_task_id', input.taskId)
    if (input.since) runQuery = runQuery.gte('created_at', input.since)
    const { data: run, error: runError } = await runQuery
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (runError || !run) return null
    const runId = (run as RunRow).id

    const [artifacts, outputs, variants] = await Promise.all([
      service.from('artifacts').select('artifact_type').eq('run_id', runId),
      service.from('content_outputs').select('id').eq('run_id', runId).limit(1),
      service
        .from('content_render_variants')
        .select('status, paint_progress:render_metadata->paint_progress')
        .eq('run_id', runId)
        .eq('client_workspace_id', input.workspaceId)
        .order('created_at', { ascending: false })
        .limit(1),
    ])
    if (artifacts.error || outputs.error || variants.error) return null

    const variantRow = ((variants.data ?? []) as VariantRow[])[0]
    const progress = variantRow ? paintProgressFrom(variantRow.paint_progress) : null
    const records: PipelineRecords = {
      artifactTypes: ((artifacts.data ?? []) as Array<{ artifact_type: unknown }>)
        .map((row) => String(row.artifact_type)),
      hasContentOutput: (outputs.data ?? []).length > 0,
      modality: modalityOf((run as RunRow).metadata),
      variant: variantRow
        ? {
            status: typeof variantRow.status === 'string' ? variantRow.status : '',
            painted: progress?.done ?? null,
            total: progress?.total ?? null,
          }
        : null,
    }
    return pipelineProgressLabel(pipelineStageFromRecords(records), records.variant)
  } catch {
    return null
  }
}
