import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-705 — a picture that is switched off for AI (`brand_kit_assets.is_usable = false`) cannot
 * hold a Cover / Content / Ending style role, and loses one it holds.
 *
 * The rule itself lives in the DATABASE (migration `20260917_03`, tightened by `_04`): every write
 * of `brand_kits.visual_identity` has switched-off and missing pictures stripped, and switching a
 * picture off or deleting it touches its kit so that happens at once — whichever code wrote what.
 * This module is the app-level prune for the callers that need to SAY what was dropped: the eye
 * toggle (its response names the role, so it prunes before the flag) and the delete paths (which
 * prune before the rows go and can put the selection back if the delete fails). `prune()` mirrors
 * the SQL function exactly — a seed set or carousel that loses a picture keeps its kind and slide
 * count and is marked incomplete; an empty or kind-less remainder is no selection at all.
 *
 * Proven on production 2026-09-16 (Saqib): a neon poster the scorer had auto-flagged "AI ref off"
 * was assigned as Cover and was still sent to the image model as the style for slide 1. The
 * carousel path (`loadSelectedStyleReferenceUrls`) never checked the flag; the honest fix is that
 * a switched-off picture can never BE a role, whoever switched it off.
 *
 * Keys are DELETED, not nulled: `store-visual-identity.ts` keys its carry-forward on
 * `Array.isArray(style_reference_asset_ids)` and its website carry on
 * `website_signal !== undefined`, so a null would survive every future re-ingest.
 *
 * The write is a read-modify-write of the whole `visual_identity`, so it is guarded by the kit's
 * `updated_at`: a concurrent writer makes the UPDATE match nothing, and this re-reads and tries
 * once more before giving up. Two callers dropping different pictures cannot restore each other's
 * role, and a restore only lands while the prune it undoes is the last write.
 */

export type StyleReferenceAssignment = { asset_id: string; slide_class: 'cover' | 'content' | 'closing' }

/** The well-formed entries of a stored `style_reference_assignments` value; anything else is dropped. */
export function parseStyleReferenceAssignments(value: unknown): StyleReferenceAssignment[] {
  if (!Array.isArray(value)) return []
  return (value as Array<Partial<StyleReferenceAssignment>>).filter(
    (a): a is StyleReferenceAssignment =>
      typeof a?.asset_id === 'string'
      && (a?.slide_class === 'cover' || a?.slide_class === 'content' || a?.slide_class === 'closing'),
  )
}

export type DroppedStyleReferences = Readonly<{
  /** The kit's `visual_identity` BEFORE the change — for a caller whose next step fails and must restore. */
  prior: Record<string, unknown>
  /** The kit's `visual_identity` AFTER the change, for a screen to show without a refetch. */
  next: Record<string, unknown>
  /** The roles that were dropped, so the caller can say so. Empty when only the flat selection changed. */
  droppedRoles: StyleReferenceAssignment[]
  /** The kit row and the `updated_at` this write stamped — what a guarded restore matches on. */
  kitId: string
  stamp: string
}>

/** The kit was written twice under the prune (two attempts, no match) — the caller may retry. */
export class StyleReferenceConflictError extends Error {
  constructor() {
    super('style references: the brand kit changed twice under the prune; giving up')
    this.name = 'StyleReferenceConflictError'
  }
}

type KitRow = { id: string; updated_at: string | null; visual_identity: Record<string, unknown> | null }

function prune(
  identity: Record<string, unknown>,
  dropped: Set<string>,
  options: { dropWebsiteSignal?: boolean },
): { next: Record<string, unknown>; droppedRoles: StyleReferenceAssignment[]; changed: boolean } {
  const next: Record<string, unknown> = { ...identity }
  let changed = false
  let droppedRoles: StyleReferenceAssignment[] = []

  const selected = Array.isArray(identity.style_reference_asset_ids)
    ? (identity.style_reference_asset_ids as unknown[]).filter((id): id is string => typeof id === 'string')
    : null
  if (selected && selected.some((id) => dropped.has(id))) {
    const remaining = selected.filter((id) => !dropped.has(id))
    changed = true
    // The profile describes the selection that was; a shrunken selection needs a fresh analysis.
    delete next.carousel_style_profile
    if (remaining.length === 0) delete next.style_reference_asset_ids
    else next.style_reference_asset_ids = remaining
    const assignments = Array.isArray(identity.style_reference_assignments)
      ? parseStyleReferenceAssignments(identity.style_reference_assignments)
      : null
    if (assignments) {
      droppedRoles = assignments.filter((a) => dropped.has(a.asset_id))
      const kept = assignments.filter((a) => !dropped.has(a.asset_id))
      if (kept.length > 0) next.style_reference_assignments = kept
      else delete next.style_reference_assignments
    }
    if (remaining.length > 0 && typeof identity.style_reference_kind === 'string') {
      // What is left is the same selection with a picture missing: a seed set with a role missing,
      // a carousel with a slide missing. It keeps its kind and its source slide count and is
      // marked incomplete. Deleting the kind is NOT "the default path" — every reader treats a
      // kind-less list of ids as a complete, exact-position carousel of that many slides.
      next.style_reference_complete = false
    } else {
      // Nothing left, or a selection that never declared a kind: no selection at all, the default
      // path until someone chooses again.
      delete next.style_reference_slide_count
      delete next.style_reference_complete
      delete next.style_reference_kind
      delete next.style_reference_assignments
      delete next.style_reference_asset_ids
      // ENG-785 — a set-backed selection's set keys go with it.
      delete next.style_reference_set_id
      delete next.style_reference_set_name
    }
  }

  if (options.dropWebsiteSignal && 'website_signal' in next) {
    delete next.website_signal
    changed = true
  }

  return { next, droppedRoles, changed }
}

async function readKit(client: SupabaseClient, workspaceId: string): Promise<KitRow | null> {
  const { data, error } = await client
    .from('brand_kits')
    .select('id, updated_at, visual_identity')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`style references: could not read the brand kit: ${error.message}`)
  return (data as KitRow | null) ?? null
}

/**
 * Strip the given asset ids out of the brand kit's style selection, and drop everything that was
 * derived from that selection. Returns `null` when nothing referenced them (no write happened).
 * THROWS when the write fails, so a caller never reports a state it did not reach.
 */
export async function dropStyleReferences(
  client: SupabaseClient,
  workspaceId: string,
  assetIds: string[],
  options: { dropWebsiteSignal?: boolean } = {},
): Promise<DroppedStyleReferences | null> {
  if (assetIds.length === 0 && !options.dropWebsiteSignal) return null
  const dropped = new Set(assetIds)

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const kit = await readKit(client, workspaceId)
    const identity = kit?.visual_identity
    if (!kit || !identity || typeof identity !== 'object') return null

    const { next, droppedRoles, changed } = prune(identity, dropped, options)
    if (!changed) return null

    // Guarded by the row's `updated_at`: if someone else wrote the kit since the read, the
    // UPDATE matches nothing and the loop re-reads. `updated_at` is never null on a written kit;
    // an unset one is matched with IS NULL so a brand-new kit can still be pruned.
    const stamp = new Date().toISOString()
    let write = client
      .from('brand_kits')
      .update({ visual_identity: next, updated_at: stamp })
      .eq('id', kit.id)
    write = kit.updated_at === null ? write.is('updated_at', null) : write.eq('updated_at', kit.updated_at)
    const { data: matched, error } = await write.select('id')
    if (error) throw new Error(`style references: could not write the brand kit: ${error.message}`)
    if ((matched ?? []).length > 0) return { prior: identity, next, droppedRoles, kitId: kit.id, stamp }
  }
  throw new StyleReferenceConflictError()
}

/**
 * Put a kit's `visual_identity` back, for a caller whose next step failed after the prune.
 * Guarded by the prune's own stamp: if anyone wrote the kit since (another prune, a selection
 * save, a scrape), the snapshot is stale and putting it back would discard their write — so it
 * matches nothing and is logged instead.
 */
export async function restoreVisualIdentity(
  client: SupabaseClient,
  dropped: DroppedStyleReferences | null,
): Promise<void> {
  if (!dropped) return
  const { data: matched, error } = await client
    .from('brand_kits')
    .update({ visual_identity: dropped.prior, updated_at: new Date().toISOString() })
    .eq('id', dropped.kitId)
    .eq('updated_at', dropped.stamp)
    .select('id')
  if (error) {
    console.error('[style-reference-roles] could not restore visual_identity after a failed step:', error.message)
  } else if ((matched ?? []).length === 0) {
    console.warn('[style-reference-roles] kit written since the prune; leaving it as it is rather than restore a stale copy')
  }
}

/** The role a picture holds, in the words the Look screen uses. */
export function roleLabel(slideClass: StyleReferenceAssignment['slide_class']): string {
  return slideClass === 'cover' ? 'Cover' : slideClass === 'content' ? 'Content' : 'Ending'
}
