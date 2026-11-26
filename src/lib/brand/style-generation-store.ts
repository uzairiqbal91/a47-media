/**
 * ENG-1543 — read and write one style round. Every query is scoped to the workspace.
 * A row in another workspace is not found. Charge columns are not written here.
 * ENG-1548 — picture rounds only: a reel round (kind `reel`) is read by `reel-style-round.ts`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isUuid } from '@/lib/brand/reference-sets'
import { StyleGenerationError, insertStyleVariation, type NewStyleVariation } from '@/lib/brand/style-generations'
import {
  styleGenerationInputsSchema,
  stylePaintStateSchema,
  type StyleGenerationInputs,
  type StyleLetter,
  type StylePaintState,
  type VariationRowForView,
} from '@/lib/brand/style-generation-contract'

export interface StyleGenerationRow {
  id: string
  workspaceId: string
  brandKitId: string
  status: 'running' | 'ready' | 'failed'
  createdBy: string | null
  workflowRunId: string | null
  updatedAt: string
  inputs: StyleGenerationInputs
}

interface GenerationDb {
  id: string
  client_workspace_id: string
  brand_kit_id: string
  status: 'running' | 'ready' | 'failed'
  created_by: string | null
  workflow_run_id: string | null
  updated_at: string
  inputs: unknown
}

function rowFrom(db: GenerationDb): StyleGenerationRow {
  const inputs = styleGenerationInputsSchema.safeParse(db.inputs)
  if (!inputs.success) throw new Error('style generations: the round could not be read')
  return {
    id: db.id,
    workspaceId: db.client_workspace_id,
    brandKitId: db.brand_kit_id,
    status: db.status,
    createdBy: db.created_by,
    workflowRunId: db.workflow_run_id,
    updatedAt: db.updated_at,
    inputs: inputs.data,
  }
}

const GENERATION_COLUMNS = 'id, client_workspace_id, brand_kit_id, status, created_by, workflow_run_id, updated_at, inputs'
const PICTURE_KIND = 'image_carousel'

export async function readStyleGeneration(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
): Promise<StyleGenerationRow | null> {
  if (!isUuid(workspaceId) || !isUuid(generationId)) return null
  const { data, error } = await client
    .from('brand_style_generations')
    .select(GENERATION_COLUMNS)
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
    .eq('kind', PICTURE_KIND)
    .maybeSingle()
  if (error) throw new Error(`style generations: could not read the round: ${error.message}`)
  if (!data) return null
  return rowFrom(data as GenerationDb)
}

/**
 * ENG-2419 — records activity on a round (any kind) before anything reads it to act or to show it: its
 * unsaved letters are removed 30 days after the last one. The write needs the round's row lock, which the
 * removal (`clean_up_style_round`) holds, so an action either goes first (the round is then fresh and
 * skipped) or waits and reads the letters as removed. Throws on a failed write: going on unrecorded
 * would lose that guarantee. Leaves `updated_at` alone (the round's own writes compare it).
 *
 * A database without the column yet (code deployed before `20261127_01`) has no removal to guard
 * against, so that one error is let through rather than stopping every round.
 */
export async function touchStyleRound(client: SupabaseClient, workspaceId: string, generationId: string): Promise<void> {
  if (!isUuid(workspaceId) || !isUuid(generationId)) return
  const { error } = await client
    .from('brand_style_generations')
    .update({ last_touched_at: new Date().toISOString() })
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
  if (!error) return
  const code = (error as { code?: string }).code
  if (code === '42703' || code === 'PGRST204') return
  throw new Error(`style generations: could not record activity on the round: ${error.message}`)
}

export async function findRunningStyleGeneration(
  client: SupabaseClient,
  workspaceId: string,
): Promise<StyleGenerationRow | null> {
  if (!isUuid(workspaceId)) return null
  const { data, error } = await client
    .from('brand_style_generations')
    .select(GENERATION_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .eq('kind', PICTURE_KIND)
    .eq('status', 'running')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`style generations: could not look for a running round: ${error.message}`)
  if (!data) return null
  return rowFrom(data as GenerationDb)
}

/** The newest finished round with nothing saved from it yet, so the Styles tile can bring it back. */
export async function findUnsavedReadyStyleGeneration(
  client: SupabaseClient,
  workspaceId: string,
  sinceMs: number,
): Promise<StyleGenerationRow | null> {
  if (!isUuid(workspaceId)) return null
  const { data, error } = await client
    .from('brand_style_generations')
    .select(GENERATION_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .eq('kind', PICTURE_KIND)
    .eq('status', 'ready')
    .gte('created_at', new Date(sinceMs).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`style generations: could not look for a finished round: ${error.message}`)
  if (!data) return null
  const round = rowFrom(data as GenerationDb)
  const { data: saved, error: savedError } = await client
    .from('brand_style_variations')
    .select('id')
    .eq('generation_id', round.id)
    .not('adopted_reference_set_id', 'is', null)
    .limit(1)
  if (savedError) throw new Error(`style generations: could not read the saved sets: ${savedError.message}`)
  return (saved ?? []).length > 0 ? null : round
}

export async function insertStyleGeneration(
  client: SupabaseClient,
  input: {
    workspaceId: string
    brandKitId: string
    actorUserId: string
    inputs: StyleGenerationInputs
    paidBy: 'client' | 'a47'
    billingPublisherId: string | null
    a47Reason: string | null
  },
): Promise<StyleGenerationRow | null> {
  const { data, error } = await client
    .from('brand_style_generations')
    .insert({
      client_workspace_id: input.workspaceId,
      brand_kit_id: input.brandKitId,
      kind: PICTURE_KIND,
      inputs: input.inputs,
      status: 'running',
      paid_by: input.paidBy,
      billing_publisher_id: input.billingPublisherId,
      a47_reason: input.paidBy === 'a47' ? input.a47Reason : null,
      created_by: input.actorUserId,
    })
    .select(GENERATION_COLUMNS)
    .single()
  // `brand_style_generations_one_running_idx`: another round started between the caller's look and this insert.
  if (error?.code === '23505') return null
  if (error || !data) throw new Error(`style generations: could not start the round: ${error?.message ?? 'no row'}`)
  return rowFrom(data as GenerationDb)
}

/** Writes inputs (and status) only when the row still has `updatedAt`. A lost race writes nothing. */
export async function saveStyleGeneration(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
  inputs: StyleGenerationInputs,
  status: StyleGenerationRow['status'],
  updatedAt?: string,
): Promise<boolean> {
  let query = client
    .from('brand_style_generations')
    .update({ inputs, status, updated_at: new Date().toISOString() })
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
  if (updatedAt) query = query.eq('updated_at', updatedAt)
  const { data, error } = await query.select('id').maybeSingle()
  if (error) throw Object.assign(new Error(`style generations: could not update the round: ${error.message}`), { code: error.code })
  return Boolean(data)
}

export async function setStyleGenerationRunId(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
  workflowRunId: string,
): Promise<void> {
  const { error } = await client
    .from('brand_style_generations')
    .update({ workflow_run_id: workflowRunId, updated_at: new Date().toISOString() })
    .eq('id', generationId)
    .eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`style generations: could not store the job id: ${error.message}`)
}

export async function listStyleVariations(
  client: SupabaseClient,
  generationId: string,
): Promise<VariationRowForView[]> {
  const { data, error } = await client
    .from('brand_style_variations')
    .select('id, letter, version, spec, preview_paths, paint_state, charge_status, charge, adopted_reference_set_id, created_at')
    .eq('generation_id', generationId)
    .order('letter', { ascending: true })
    .order('version', { ascending: true })
  if (error) throw new Error(`style generations: could not read the sets: ${error.message}`)
  return (data ?? []) as VariationRowForView[]
}

export async function insertPlannedVariation(
  client: SupabaseClient,
  workspaceId: string,
  generationId: string,
  input: NewStyleVariation,
  paint: StylePaintState,
): Promise<string> {
  const created = await insertStyleVariation(client, workspaceId, generationId, input)
  await savePaintState(client, workspaceId, created.id, paint)
  return created.id
}

export async function savePaintState(
  client: SupabaseClient,
  workspaceId: string,
  variationId: string,
  paint: StylePaintState,
): Promise<void> {
  if (!isUuid(workspaceId) || !isUuid(variationId)) throw new StyleGenerationError('The option was not found', 404)
  const parsed = stylePaintStateSchema.parse(paint)
  const { data: option, error: optionError } = await client
    .from('brand_style_variations')
    .select('id, brand_style_generations!inner(client_workspace_id)')
    .eq('id', variationId)
    .eq('brand_style_generations.client_workspace_id', workspaceId)
    .maybeSingle()
  if (optionError) throw new Error(`style generations: could not read the set: ${optionError.message}`)
  if (!option) throw new StyleGenerationError('The option was not found', 404)
  const { error } = await client
    .from('brand_style_variations')
    .update({ paint_state: parsed, updated_at: new Date().toISOString() })
    .eq('id', variationId)
  if (error) throw new Error(`style generations: could not store the paint progress: ${error.message}`)
}

/**
 * Puts a failed set that never held a charge back in the queue, as itself. Only from `failed` with
 * no charge, so two retries at once requeue it once. False when another call got there first.
 */
export async function requeueUnchargedVariation(
  client: SupabaseClient,
  variationId: string,
  paint: StylePaintState,
): Promise<boolean> {
  const { data, error } = await client
    .from('brand_style_variations')
    .update({ paint_state: stylePaintStateSchema.parse(paint), updated_at: new Date().toISOString() })
    .eq('id', variationId)
    .is('charge_status', null)
    .filter('paint_state->>status', 'eq', 'failed')
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`style generations: could not queue the set again: ${error.message}`)
  return Boolean(data)
}

export function latestVariation(rows: VariationRowForView[], letter: StyleLetter): VariationRowForView | null {
  return rows.filter((row) => row.letter === letter).sort((a, b) => b.version - a.version)[0] ?? null
}
