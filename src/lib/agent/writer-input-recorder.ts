/**
 * ENG-404 U6 (R9, R10, R12; KTD5) — write one record of what fed a generated piece.
 *
 * ─── Failure policy: recording NEVER blocks generation ───
 *
 * A piece that was written is worth more than a note about how it was written. So a failed record
 * write is retried once and then swallowed with a loud log — the panel shows an explicit
 * "recording failed" state for that piece rather than the piece failing.
 *
 * The inverse policy is the tempting one and it is wrong: making generation depend on an
 * observability write turns a reporting outage into a content outage.
 *
 * ─── Idempotency is ours, not the runtime's ───
 *
 * The durable effect ledger's checkpointing is not exactly-once — `idempotencyKey` is not a
 * guarantee — so a replayed step can re-enter the writer stage. The upsert keys on `run_id`, backed
 * by a unique index in the same migration. Without that a replay silently doubles a piece's history,
 * and the panel would show two different answers to "what fed this piece" with no way to pick.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WriterInputManifest } from './writer-input-manifest'

export interface RecordWriterInputsArgs {
  client: SupabaseClient
  workspaceId: string
  runId: string
  contentOutputId?: string | null
  manifest: WriterInputManifest
}

export type RecordWriterInputsResult =
  | { recorded: true }
  | { recorded: false; reason: string }

async function attempt(args: RecordWriterInputsArgs): Promise<{ error: string | null }> {
  const { error } = await args.client
    .from('writer_input_records')
    .upsert(
      {
        workspace_id: args.workspaceId,
        run_id: args.runId,
        content_output_id: args.contentOutputId ?? null,
        surface: args.manifest.surface,
        manifest_version: args.manifest.manifestVersion,
        entries: args.manifest.entries,
        recorded_at: new Date().toISOString(),
      },
      { onConflict: 'run_id' },
    )
  return { error: error?.message ?? null }
}

export async function recordWriterInputs(
  args: RecordWriterInputsArgs,
): Promise<RecordWriterInputsResult> {
  try {
    const first = await attempt(args)
    if (!first.error) return { recorded: true }

    // One retry. A transient replica hiccup is the common failure here and costs one round trip to
    // survive; anything that fails twice is a real problem and should be visible in the log, not
    // retried into a loop on a path that is already holding a finished piece.
    const second = await attempt(args)
    if (!second.error) return { recorded: true }

    console.error('[writer-input-recorder] failed to record writer inputs (piece unaffected)', {
      workspaceId: args.workspaceId,
      runId: args.runId,
      surface: args.manifest.surface,
      error: second.error,
    })
    return { recorded: false, reason: second.error }
  } catch (err) {
    // Never let a recording failure reach the generation path — see the module docblock.
    const reason = err instanceof Error ? err.message : String(err)
    console.error('[writer-input-recorder] threw while recording (piece unaffected)', {
      workspaceId: args.workspaceId,
      runId: args.runId,
      error: reason,
    })
    return { recorded: false, reason }
  }
}
