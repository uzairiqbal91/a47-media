/**
 * ENG-1547 — `runs.metadata` writes that leave other writers' keys alone, and the piece's stored
 * style choice kept in step with the version on screen.
 *
 * Kept free of heavy imports: `carousel-render-variants.ts` (reached from a client component)
 * calls `syncStyleChoiceWithSelection` on every selection.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** PostgREST's answer when the function is not in its schema cache (not migrated yet). */
function missingRpc(error: { code?: string; message?: string }): boolean {
  return error.code === 'PGRST202' || error.code === '42883' || /could not find the function/i.test(error.message ?? '')
}

/**
 * jsonb_set each key of `patch` onto `runs.metadata`. Keys NOT in the patch stay as they are,
 * so a writer that leaves `style_choice` out of its patch cannot wipe a switch stored meanwhile.
 * (Keys IN the patch are written with the caller's values, stale or not.) Before `20261025_02`
 * reaches a database, falls back to the old read-and-replace rather than failing every run.
 */
export async function mergeRunMetadata(
  client: SupabaseClient,
  input: { runId: string; workspaceId: string | null; patch: Record<string, unknown> },
): Promise<{ error: { message: string } | null }> {
  const { error } = await client.rpc('merge_run_metadata', {
    p_run_id: input.runId,
    p_workspace_id: input.workspaceId,
    p_patch: input.patch,
  })
  if (!error) return { error: null }
  if (!missingRpc(error)) return { error: { message: error.message } }
  console.warn('[run-metadata] merge_run_metadata is missing; replacing runs.metadata whole')
  let read = client.from('runs').select('metadata').eq('id', input.runId)
  if (input.workspaceId) read = read.eq('client_workspace_id', input.workspaceId)
  const current = await read.maybeSingle()
  if (current.error) return { error: { message: current.error.message } }
  const metadata = { ...record((current.data as { metadata?: unknown } | null)?.metadata), ...input.patch }
  let write = client.from('runs').update({ metadata }).eq('id', input.runId)
  if (input.workspaceId) write = write.eq('client_workspace_id', input.workspaceId)
  const { error: writeError } = await write
  return { error: writeError ? { message: writeError.message } : null }
}

/**
 * A version was just put on screen; the piece's `style_choice` becomes the choice it was painted in.
 * In order: a switch's own choice; the choice stamped on any painted version
 * (`paintedStyleChoice`, null meaning the kit's look); for a version painted before that stamp, the
 * choice a later switch recorded as replaced. Otherwise the choice is left alone. The chip and
 * every later re-render or export read `style_choice`, so they follow the deck on screen.
 */
export async function syncStyleChoiceWithSelection(client: SupabaseClient, variantId: string): Promise<void> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('content_output_id, run_id, client_workspace_id, render_metadata')
    .eq('id', variantId)
    .maybeSingle()
  if (error) throw new Error(`style choice sync: could not read the version: ${error.message}`)
  const row = data as { content_output_id?: string; run_id?: string; client_workspace_id?: string; render_metadata?: unknown } | null
  if (!row?.run_id || !row.content_output_id || !row.client_workspace_id) return

  const own = record(row.render_metadata)
  let choice: { value: unknown } | null = own.styleSwitch === true && 'styleChoice' in own
    ? { value: own.styleChoice ?? null }
    : 'paintedStyleChoice' in own
      ? { value: own.paintedStyleChoice ?? null }
      : null
  if (!choice) {
    const { data: switches, error: switchError } = await client
      .from('content_render_variants')
      .select('render_metadata, created_at')
      .eq('content_output_id', row.content_output_id)
      .eq('client_workspace_id', row.client_workspace_id)
      .eq('render_metadata->>previousVariantId', variantId)
      .order('created_at', { ascending: false })
      .limit(1)
    if (switchError) throw new Error(`style choice sync: could not read the switches: ${switchError.message}`)
    const replaced = record((switches as Array<{ render_metadata?: unknown }> | null)?.[0]?.render_metadata)
    if (replaced.styleSwitch === true && 'previousStyleChoice' in replaced) {
      choice = { value: replaced.previousStyleChoice ?? null }
    }
  }
  if (!choice) return
  const stored = await mergeRunMetadata(client, {
    runId: row.run_id,
    workspaceId: row.client_workspace_id,
    patch: { style_choice: choice.value },
  })
  if (stored.error) throw new Error(`style choice sync: could not store the choice: ${stored.error.message}`)
}
