import type { SupabaseClient } from '@supabase/supabase-js'

import { itemFootageSchema, itemMaterialSchema, type ItemFootage } from './types'
import { recordEvent } from './plan-store'
import type { DailyPlanItemRow } from '@/types/database'

/**
 * ENG-533 (ENG-529 U3) — recording that a human supplied the clip a reel will be made from.
 *
 * ── Why this is not three lines inside the route ──
 *
 * `daily_plan_items.material` is ONE jsonb column carrying two independent things: the facts the
 * morning run established (`facts_available`) and the footage state. A write that sends
 * `{ footage: … }` REPLACES the object and takes the facts with it, and nothing anywhere would say
 * so — the piece would simply be written from nothing the next time the execution sweep read it.
 * So the merge lives in one function with one test, rather than at each call site that happens to
 * touch the column.
 *
 * ── The read-then-write is CAS-guarded ──
 *
 * A merge needs the current value, so this cannot be a blind update. The write therefore names the
 * execution states the item is still allowed to be in, and returns `null` when the row was not in
 * one — which is what tells "I recorded the clip" from "the sweep started making this piece while
 * the upload was in flight". A clip recorded onto a piece already being made is a promise the
 * render will not keep.
 *
 * ── `supplied` is a claim about PERMISSION, not about bytes ──
 *
 * The playbook's hard limit is that a clip is never used without a recorded licence. `unlicensed`
 * exists precisely because "we have a clip" and "we may use this clip" are different facts. A human
 * pasting a link here is asserting the second, and `supplied_by` / `supplied_at` are who asserted
 * it and when — which is the record the limit requires.
 *
 * ── WHOSE clip it is survives the supply (ENG-534) ──
 *
 * D15 makes an on-screen credit a CONDITION of use, and the compositor's clearance gate
 * (`resolveFootageForPick`) refuses a supplied clip with no owner handle — "The supplied clip has no
 * owner handle." This function used to replace the whole `footage` object, so a client who pasted a
 * direct media URL onto a pick whose candidate the morning run had already identified destroyed the
 * one field that could credit the author, and the piece silently fell back to a carousel.
 *
 * So the identity fields are MERGED: `source_account`, `source_post_url` and `credit_line` survive a
 * supply that does not carry its own. A supply that names a DIFFERENT owner replaces all three
 * together — a credit line and a permalink belong to the account they were read from, and keeping
 * either beside a new handle would put one author's name under another author's clip.
 */

/**
 * Execution states in which a client may still change what a clip reel is made from.
 *
 * `making` and everything after it is excluded: the render has started, and a clip arriving mid-way
 * would either be ignored (a client told they supplied something that was not used) or would need
 * the render restarted, which is a charge nobody authorised.
 */
export const FOOTAGE_EDITABLE_FROM: DailyPlanItemRow['execution_status'][] = [
  'pending',
  'held',
  'queued',
]

export type SupplyFootageResult =
  | { ok: true; item: DailyPlanItemRow }
  | { ok: false; reason: 'item_not_found' | 'too_late' }

export interface SupplyFootageInput {
  itemId: string
  workspaceId: string
  actorUserId: string
  /** A link the client pasted, or the public/inaccessible URL of what they uploaded. */
  clipUrl?: string | null
  /** `{bucket}/{path}` inside our own storage, when the client uploaded a file. */
  clipStoragePath?: string | null
  /** How they are allowed to use it. Free text — the playbook wants a record, not a taxonomy. */
  licenceNote?: string | null
  /**
   * Whose clip it is — the handle the on-screen credit will name.
   *
   * Optional because the common case is a pasted Instagram permalink, where the handle is in the URL
   * and the clearance gate reads it there. It matters for the other case: a direct media URL or an
   * upload, which carries no owner anywhere, and which D15 forbids using uncredited.
   */
  ownerHandle?: string | null
}

/** `@GulfNews ` → `gulfnews`. The spelling `clearedEntryFor` and the credit line both compare on. */
function normaliseHandle(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim().replace(/^@+/, '').trim().toLowerCase()
  return trimmed ? trimmed.slice(0, 200) : null
}

const ITEM_COLUMNS =
  'id, plan_id, client_workspace_id, kind, position, headline, angle, bucket, format, ' +
  'slide_count, slot_time, slot_at, sources, reason, scores, risk_flag, risk_note, material, ' +
  'rejection_gate, rejection_reason, decision, swapped_with_item_id, swapped_from_item_id, ' +
  'decided_by, decided_at, auto_approved, execution_status, held_reason, ' +
  'content_output_id, agent_task_id, format_delivered, made_at, publish_scheduled_at, ' +
  'published_at, post_id, published_url, failure_reason, created_at, updated_at'

/**
 * Record a client-supplied clip on one plan item, preserving everything else in `material` — and,
 * within `footage`, whose clip it is.
 *
 * Every OTHER footage field is replaced: the previous state was a candidate we found or a clip we
 * could not license, and its status, url, storage path and licence note say nothing true about what
 * the client just supplied.
 */
export async function supplyItemFootage(
  client: SupabaseClient,
  input: SupplyFootageInput,
): Promise<SupplyFootageResult> {
  const { data: current, error: readError } = await client
    .from('daily_plan_items')
    .select('id, material, execution_status, plan_id, headline')
    .eq('id', input.itemId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()

  if (readError) throw new Error(`daily_plan_items material read failed: ${readError.message}`)
  if (!current) return { ok: false, reason: 'item_not_found' }

  const row = current as {
    id: string
    material: unknown
    execution_status: DailyPlanItemRow['execution_status']
    plan_id: string
    headline: string
  }

  if (!FOOTAGE_EDITABLE_FROM.includes(row.execution_status)) {
    return { ok: false, reason: 'too_late' }
  }

  // `.loose()` on the material schema keeps unknown keys, so a field a later unit adds survives
  // this write. A `.strict()` parse here would silently strip it and the loss would look like the
  // other unit's bug.
  const parsedMaterial = itemMaterialSchema.safeParse(row.material ?? {})
  const material = parsedMaterial.success ? parsedMaterial.data : {}

  // What the morning run already knew about whose clip this is. `.safeParse` rather than a cast: the
  // column is jsonb and a row written before this shape existed must not throw here.
  const previous = itemFootageSchema.safeParse(material.footage ?? {})
  const priorAccount = previous.success ? normaliseHandle(previous.data.source_account) : null
  const suppliedAccount = normaliseHandle(input.ownerHandle)

  // A supply that names a DIFFERENT owner is about a different clip, so the permalink and the credit
  // line that were read from the old account go with it. Keeping either would put one author's name
  // under another author's footage — the exact failure D15's credit rule exists to prevent.
  const sameOwner = suppliedAccount === null || suppliedAccount === priorAccount
  const inherited = previous.success && sameOwner ? previous.data : null

  const footage: ItemFootage = itemFootageSchema.parse({
    status: 'supplied',
    clip_url: input.clipUrl?.trim() || null,
    clip_storage_path: input.clipStoragePath?.trim() || null,
    licence_note: input.licenceNote?.trim() || null,
    source_account: suppliedAccount ?? priorAccount,
    source_post_url: inherited?.source_post_url ?? null,
    credit_line: inherited?.credit_line ?? null,
    supplied_by: input.actorUserId,
    supplied_at: new Date().toISOString(),
  })

  const { data: written, error: writeError } = await client
    .from('daily_plan_items')
    .update({ material: { ...material, footage } })
    .eq('id', input.itemId)
    // The CAS: the same list the read was checked against, applied to the WRITE. Without it, an
    // execution sweep that started between the two would have its `making` overwritten by a row
    // that says the piece is still waiting for a clip.
    .in('execution_status', FOOTAGE_EDITABLE_FROM)
    .select(ITEM_COLUMNS)
    .maybeSingle()

  if (writeError) throw new Error(`daily_plan_items material write failed: ${writeError.message}`)
  if (!written) return { ok: false, reason: 'too_late' }

  await recordEvent(client, {
    planId: row.plan_id,
    itemId: input.itemId,
    workspaceId: input.workspaceId,
    eventType: 'footage_supplied',
    actorKind: 'human',
    actorUserId: input.actorUserId,
    payload: {
      headline: row.headline,
      // The URL and the storage path are recorded; the licence note is the record the playbook's
      // hard limit asks for, so it goes in the audit trail as well as on the row.
      clip_url: footage.clip_url,
      clip_storage_path: footage.clip_storage_path,
      licence_note: footage.licence_note,
      // Whose clip it is, and whether the client said so or it survived from the candidate. Without
      // this the audit trail cannot answer "why was this credited to that account".
      source_account: footage.source_account,
      owner_handle_supplied: suppliedAccount !== null,
    },
  })

  return { ok: true, item: written as unknown as DailyPlanItemRow }
}
