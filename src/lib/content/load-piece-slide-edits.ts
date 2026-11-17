import type { SupabaseClient } from '@supabase/supabase-js'

import { ALL_EDITORS_REFUSED_PREFIX, readSlideEditApply, type SlideEditCard } from './slide-edit-card'

/**
 * ENG-2010 — the Library card's slide-edit line for each piece: an edit still running, or how the last
 * one ended. Reads only the last day of edits in the workspace (an older outcome is no longer news),
 * and only the versions those edits started from or made.
 */
const WINDOW_MS = 24 * 60 * 60 * 1_000
const MAX_EDITS = 500
/** Ids per `.in()` read, so no request's address grows past a proxy's limit. */
const ID_CHUNK = 80
const WORKING = new Set(['queued', 'processing', 'persisting', 'persistence_incomplete'])
/** A `ready` edit with no outcome yet is still being switched in for this long. */
const APPLY_GRACE_MS = 2 * 60 * 1_000

export interface SlideEditRow {
  id: string
  status: string
  source_variant_id: string | null
  source_slide_number: number | null
  result_variant_id: string | null
  created_at: string
  completed_at: string | null
  /** ENG-2027 — why a failed edit failed; only its plain start is read. */
  error_message?: string | null
}

export interface SlideEditVariantRow {
  id: string
  content_output_id: string
  is_selected?: boolean | null
  render_metadata: unknown
}

/** The card for one piece from its edits, newest first. PURE. */
export function slideEditCardFor(
  edits: readonly SlideEditRow[],
  variants: ReadonlyMap<string, SlideEditVariantRow>,
  now: number,
): SlideEditCard | null {
  const slide = (edit: SlideEditRow) => edit.source_slide_number ?? 0
  const working = edits.filter((edit) => WORKING.has(edit.status))
  if (working.length > 0) {
    return { state: 'working', slides: [...new Set(working.map(slide))].sort((a, b) => a - b), at: working[0].created_at }
  }
  const last = edits[0]
  if (!last) return null
  const at = last.completed_at ?? last.created_at
  const slides = [slide(last)]
  if (last.status === 'ready') {
    const apply = last.result_variant_id ? readSlideEditApply(variants.get(last.result_variant_id)?.render_metadata, last.id) : null
    if (apply?.status === 'applied') {
      // Review r1 — another version was chosen since: "is showing" would be untrue.
      if (variants.get(apply.variant_id)?.is_selected === false) return null
      // ENG-2133 — the last edit looks the same where it was asked: say so for its slide alone.
      if (apply.no_visible_change) return { state: 'applied', slides, at, reason: 'no_visible_change' }
      return { state: 'applied', slides: appliedRound(edits, variants, Date.parse(at)), at }
    }
    if (apply?.status === 'kept') return { state: 'kept', slides, at, reason: apply.reason }
    if (now - Date.parse(at) < APPLY_GRACE_MS) return { state: 'working', slides, at }
    // No outcome: an edit finished before edits were switched in on their own. Nothing to say.
    return null
  }
  if (last.status === 'failed' || last.status === 'expired') {
    return last.error_message?.startsWith(ALL_EDITORS_REFUSED_PREFIX)
      ? { state: 'failed', slides, at, reason: 'refused' }
      : { state: 'failed', slides, at }
  }
  if (last.status === 'provider_unknown') return { state: 'stuck', slides, at }
  return null
}

/** Edits finished this close together are one round of fixes: the card names all their slides. */
const ROUND_MS = 30 * 60 * 1_000

/** The slides of the switched-in edits in the last round, newest first in `edits`. PURE. */
function appliedRound(edits: readonly SlideEditRow[], variants: ReadonlyMap<string, SlideEditVariantRow>, lastAt: number): number[] {
  const slides = new Set<number>()
  for (const edit of edits) {
    if (edit.status !== 'ready' || !edit.result_variant_id) continue
    const doneAt = Date.parse(edit.completed_at ?? edit.created_at)
    if (lastAt - doneAt > ROUND_MS) break
    const apply = readSlideEditApply(variants.get(edit.result_variant_id)?.render_metadata, edit.id)
    // ENG-2133 — an edit that looks the same did not change its slide, so it is never named as changed.
    if (apply?.status === 'applied' && !apply.no_visible_change) slides.add(edit.source_slide_number ?? 0)
  }
  return [...slides].sort((a, b) => a - b)
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

export async function loadPieceSlideEdits(
  client: SupabaseClient,
  workspaceId: string,
  contentOutputIds: readonly string[],
  now = Date.now(),
): Promise<Map<string, SlideEditCard>> {
  const cards = new Map<string, SlideEditCard>()
  if (contentOutputIds.length === 0) return cards
  try {
    const { data: editRows, error } = await client.from('seedream_image_edits')
      .select('id,status,source_variant_id,source_slide_number,result_variant_id,created_at,completed_at,error_message')
      .eq('workspace_id', workspaceId)
      .eq('source_kind', 'carousel_slide')
      .gte('created_at', new Date(now - WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(MAX_EDITS)
    if (error) throw new Error(error.message)
    const edits = (editRows ?? []) as SlideEditRow[]
    if (edits.length === 0) return cards

    const variants = new Map<string, SlideEditVariantRow>()
    const readVariants = async (ids: string[]) => {
      for (const part of chunks(ids, ID_CHUNK)) {
        const { data, error: variantError } = await client.from('content_render_variants')
          .select('id,content_output_id,is_selected,render_metadata')
          .eq('client_workspace_id', workspaceId)
          .in('content_output_id', [...contentOutputIds])
          .in('id', part)
        if (variantError) throw new Error(variantError.message)
        for (const row of (data ?? []) as SlideEditVariantRow[]) variants.set(row.id, row)
      }
    }
    await readVariants([...new Set(edits.flatMap((edit) => [edit.source_variant_id, edit.result_variant_id]).filter((id): id is string => Boolean(id)))])
    // The versions those edits were switched in as (a stacked one is not an edit's own version).
    const applied = [...variants.values()].flatMap((row) => {
      const apply = readSlideEditApply(row.render_metadata)
      return apply?.status === 'applied' && !variants.has(apply.variant_id) ? [apply.variant_id] : []
    })
    if (applied.length > 0) await readVariants([...new Set(applied)])

    const byPiece = new Map<string, SlideEditRow[]>()
    for (const edit of edits) {
      const piece = edit.source_variant_id ? variants.get(edit.source_variant_id)?.content_output_id : undefined
      if (!piece) continue
      byPiece.set(piece, [...(byPiece.get(piece) ?? []), edit])
    }
    for (const [piece, pieceEdits] of byPiece) {
      const card = slideEditCardFor(pieceEdits, variants, now)
      if (card) cards.set(piece, card)
    }
  } catch (error) {
    // The card goes without the line; the feed itself must not fail.
    console.warn('[slide-edits] could not read slide edits for the feed:', error instanceof Error ? error.message : error)
  }
  return cards
}
