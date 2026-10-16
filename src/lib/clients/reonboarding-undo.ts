import type { SupabaseClient } from '@supabase/supabase-js'

import { saveMasterLens } from './master-lens-saver'
import { promoteMasterLens } from './master-lens-definitive'
import { rollbackToVersion } from './editorial-guideline-rollback'
import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import type { ReonboardingPart } from './reonboarding-parts'

/**
 * ENG-564 U3 — undo a re-onboarding, whole, in one action.
 *
 * ─── Why the whole thing and not part by part ───
 *
 * A re-onboarding touches two to four documents that were rebuilt to agree with each other. Roll
 * the voice guide back to v2 while the rules stay on the version built from v3 and every piece
 * afterwards is written against two documents that contradict one another — with nobody looking at
 * a screen that says so, and the only symptom being output that slowly gets strange. Grouping is
 * the entire point of this unit, so this function has no per-part parameter to get wrong.
 *
 * ─── Rolling back is a new version, never a delete ───
 *
 * Each part is restored by writing its OLD content FORWARD as a new version, not by reviving the
 * old row or deleting the new one. So an undone re-onboarding leaves a workspace with more history
 * than it started with:
 *
 *     v1  the original                  ← what `before_state` names
 *     v2  the re-onboarding             ← what `after_state` names
 *     v3  v1's content, written again   ← what `undo_state` names
 *
 * The guideline already worked this way (`rollbackToVersion` copies the source payload forward
 * through the same RPC an ordinary save uses), and the lens now matches it via `saveMasterLens`.
 * One shape for both, and the history reads in both directions.
 *
 * ─── Refusing rather than clobbering ───
 *
 * The undo is only safe while the workspace is still standing on what the re-onboarding produced.
 * If someone has since rebuilt the voice again, or edited it, then "undo" would silently discard
 * that newer work — which is the same class of data loss this whole epic exists to prevent. So
 * every part checks that the CURRENT version is the one this re-onboarding created, and the whole
 * undo is refused if any part has moved on. `stale` names which part moved, because "someone
 * changed the rules since" and "someone changed the voice since" need different next actions.
 *
 * ─── What is NOT undone ───
 *
 * Content. Not one row. U2's stamps already say which voice made each piece, and rewriting that
 * history to match a decision taken afterwards would make the stamps lie. A client who changed
 * direction and changed back has pieces in three states, and that is the truth of what happened.
 */

export type UndoPartOutcome =
  | { part: ReonboardingPart; status: 'restored'; detail?: string }
  | { part: ReonboardingPart; status: 'skipped'; detail: string }
  | { part: ReonboardingPart; status: 'failed'; detail: string }

export type UndoReonboardingResult =
  | { status: 'ok'; outcomes: UndoPartOutcome[] }
  /** Already undone. Not an error — the operator's goal is the state, and it is already the state. */
  | { status: 'already_undone'; undoneAt: string }
  | { status: 'not_found' }
  /** Something moved on since. Nothing was written. */
  | { status: 'stale'; part: ReonboardingPart; detail: string }
  | { status: 'failed'; outcomes: UndoPartOutcome[] }

interface ReonboardingRow {
  id: string
  client_workspace_id: string
  parts: ReonboardingPart[]
  before_state: Record<string, unknown>
  after_state: Record<string, unknown>
  undone_at: string | null
}

export async function undoReonboarding(
  client: SupabaseClient,
  params: { workspaceId: string; reonboardingId: string; actorUserId: string },
): Promise<UndoReonboardingResult> {
  const { workspaceId, reonboardingId, actorUserId } = params

  const { data } = await client
    .from('workspace_reonboardings')
    .select('id, client_workspace_id, parts, before_state, after_state, undone_at')
    .eq('id', reonboardingId)
    // Scoped to the workspace in the URL as well as the id, so a valid id from another client's
    // workspace cannot be undone through this workspace's route.
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  const row = data as ReonboardingRow | null
  if (!row) return { status: 'not_found' }
  if (row.undone_at) return { status: 'already_undone', undoneAt: row.undone_at }

  const before = row.before_state as Record<string, PartState | undefined>
  const after = row.after_state as Record<string, PartState | undefined>

  // ─── Check EVERY part before writing ANY of them ───
  //
  // A staleness check per part, done as each part is written, would leave the first parts rolled
  // back and the rest refused — which is precisely the half-undone, mutually-contradicting state
  // this unit exists to prevent. All the reads happen first.
  for (const part of row.parts) {
    const check = await checkPartUnmoved(client, workspaceId, part, after[part])
    if (check) return { status: 'stale', part, detail: check }
  }

  const outcomes: UndoPartOutcome[] = []
  const undoState: Record<string, unknown> = {}

  for (const part of row.parts) {
    // A part that never landed has nothing to undo. Present in `parts`, absent from `after_state`
    // is exactly the partial-apply shape ENG-562 records, and skipping it is the honest answer —
    // "restored" would claim to have reversed something that never happened.
    if (!after[part]) {
      outcomes.push({
        part,
        status: 'skipped',
        detail: 'this part never rebuilt, so there is nothing to undo',
      })
      continue
    }

    try {
      if (part === 'voice') {
        const result = await undoVoice(client, workspaceId, before.voice, actorUserId)
        outcomes.push(result.outcome)
        if (result.versionId) undoState.voice = { version_id: result.versionId }
      } else if (part === 'rules') {
        const result = await undoRules(client, before.rules, actorUserId)
        outcomes.push(result.outcome)
        if (result.versionId) undoState.rules = { version_id: result.versionId }
      } else {
        const result = await undoLook(client, before.look)
        outcomes.push(result.outcome)
        if (result.restored) undoState.look = { brand_kit_restored: true }
      }
    } catch (err) {
      outcomes.push({ part, status: 'failed', detail: (err as Error).message })
    }
  }

  const anyRestored = outcomes.some((o) => o.status === 'restored')
  if (!anyRestored) return { status: 'failed', outcomes }

  // Stamped only once something was actually put back, so a wholly failed undo can be retried
  // rather than being recorded as done.
  await client
    .from('workspace_reonboardings')
    .update({
      undone_at: new Date().toISOString(),
      undone_by: actorUserId,
      undo_state: undoState,
    })
    .eq('id', reonboardingId)
    // The write-once guard, as a condition rather than a re-read: two operators pressing Undo at
    // the same moment both pass the check at the top, and only one of them should stamp the row.
    .is('undone_at', null)

  return { status: 'ok', outcomes }
}

type PartState = { version_id?: string; lens_id?: string; guideline_id?: string } | null

/**
 * Has this part moved on since the re-onboarding produced it?
 *
 * Returns a sentence when it has, null when it is safe. The comparison is against what
 * `after_state` recorded, not against `before_state`: the question is "is the workspace still
 * standing on what this re-onboarding did", and only the after-state answers it.
 */
async function checkPartUnmoved(
  client: SupabaseClient,
  workspaceId: string,
  part: ReonboardingPart,
  afterState: PartState | undefined,
): Promise<string | null> {
  if (!afterState?.version_id) return null

  if (part === 'voice') {
    const current = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
    if (!current) return 'their voice guide could not be read'
    if (current.versionId !== afterState.version_id) {
      return 'their voice guide has been changed again since this — undoing now would discard that newer work'
    }
    return null
  }

  if (part === 'rules') {
    const { data } = await client
      .from('editorial_guideline_versions')
      .select('id, editorial_guidelines!inner(client_workspace_id)')
      .eq('is_current', true)
      .eq('editorial_guidelines.client_workspace_id', workspaceId)
      .maybeSingle()
    const current = data as { id: string } | null
    if (!current) return 'their rules could not be read'
    if (current.id !== afterState.version_id) {
      return 'their rules have been changed again since this — undoing now would discard that newer work'
    }
  }

  // The brand kit has no version to compare against — it is overwritten in place, which is why the
  // snapshot exists at all. There is nothing here that could tell a later re-read from this one,
  // and inventing a check that cannot fail would be worse than saying so.
  return null
}

/** Write the previous voice guide forward as a new version, and put it in front of the writer. */
async function undoVoice(
  client: SupabaseClient,
  workspaceId: string,
  before: PartState | undefined,
  actorUserId: string,
): Promise<{ outcome: UndoPartOutcome; versionId?: string }> {
  if (!before?.version_id || !before?.lens_id) {
    return {
      outcome: {
        part: 'voice',
        status: 'skipped',
        detail: 'there was no previous voice guide to go back to',
      },
    }
  }

  const { data } = await client
    .from('lens_versions')
    .select('id, json_payload, lens_type')
    .eq('id', before.version_id)
    .maybeSingle()
  const source = data as { json_payload: Record<string, unknown>; lens_type: string } | null
  if (!source) {
    return {
      outcome: { part: 'voice', status: 'failed', detail: 'the previous voice guide is gone' },
    }
  }

  const markdown = getMasterLensMarkdown({
    lens_type: source.lens_type,
    json_payload: source.json_payload,
  })
  if (!markdown) {
    return {
      outcome: {
        part: 'voice',
        status: 'failed',
        detail: 'the previous voice guide has no readable text to restore',
      },
    }
  }

  // `saveMasterLens` compare-and-sets on the version it is superseding, so it needs the CURRENT
  // version number for this lens. Read by `lens_id` rather than through `getCurrentLensVersion`,
  // which resolves by (workspace, lens_type): the lens id is the one this re-onboarding recorded,
  // and using it keeps the undo bound to the exact lens it changed.
  const { data: currentRow } = await client
    .from('lens_versions')
    .select('version_number')
    .eq('lens_id', before.lens_id)
    .eq('is_current', true)
    .maybeSingle()
  const currentVersionNumber = (currentRow as { version_number: number } | null)?.version_number
  if (currentVersionNumber === undefined) {
    return {
      outcome: {
        part: 'voice',
        status: 'failed',
        detail: 'their current voice guide could not be read, so nothing was written back',
      },
    }
  }

  const saved = await saveMasterLens(client, {
    workspaceId,
    lensId: before.lens_id,
    expectedVersion: currentVersionNumber,
    masterLensMd: markdown,
    changedByUserId: actorUserId,
    // The workspace is live and this version is meant to be the one the writer reads immediately —
    // an undo that left the restored voice as an unpromoted draft would leave the writer on the
    // version the operator just rejected.
    carryDefinitive: true,
  })

  if (saved.status !== 'ok') {
    return {
      outcome: {
        part: 'voice',
        status: 'failed',
        detail:
          saved.status === 'stale'
            ? 'their voice guide changed while the undo was running — nothing was restored'
            : saved.status === 'validation_error'
              ? `the previous voice guide no longer passes its own structure check: missing ${saved.missing.join(', ')}`
              : 'the voice guide could not be written back',
      },
    }
  }

  // `carryDefinitive` only inherits; it does not promote a version whose predecessor was not
  // definitive. Promoting explicitly makes the restored version the approved one either way, and
  // `already_definitive` is the ordinary answer when the inherit already did it.
  const promotion = await promoteMasterLens(client, {
    workspaceId,
    lensId: before.lens_id,
    targetVersionId: saved.versionId,
    changedByUserId: actorUserId,
  })
  if (promotion.status !== 'ok' && promotion.status !== 'already_definitive') {
    return {
      outcome: {
        part: 'voice',
        status: 'failed',
        detail: `the previous voice guide was written back but could not be put in front of the writer (${promotion.status})`,
      },
      versionId: saved.versionId,
    }
  }

  return { outcome: { part: 'voice', status: 'restored' }, versionId: saved.versionId }
}

/** Copy the previous rules forward, through the rollback that already ships. */
async function undoRules(
  client: SupabaseClient,
  before: PartState | undefined,
  actorUserId: string,
): Promise<{ outcome: UndoPartOutcome; versionId?: string }> {
  if (!before?.version_id || !before?.guideline_id) {
    return {
      outcome: {
        part: 'rules',
        status: 'skipped',
        detail: 'there were no previous rules to go back to',
      },
    }
  }

  const result = await rollbackToVersion(client, {
    guidelineId: before.guideline_id,
    sourceVersionId: before.version_id,
    createdByUserId: actorUserId,
  })

  if (result.status !== 'ok') {
    return {
      outcome: {
        part: 'rules',
        status: 'failed',
        detail:
          result.status === 'source_not_found'
            ? 'the previous rules are gone'
            : 'those rules belong to a different client',
      },
    }
  }

  return {
    outcome: { part: 'rules', status: 'restored' },
    versionId: (result.newVersion as { id: string }).id,
  }
}

/**
 * Write the snapshotted brand kit back.
 *
 * The only part whose undo is a plain overwrite, for the same reason its snapshot had to be taken
 * in the first place: `brand_kits` has no version table, so there is no older row to make current.
 * The snapshot IS the history, and this is the one place it gets read.
 */
async function undoLook(
  client: SupabaseClient,
  before: unknown,
): Promise<{ outcome: UndoPartOutcome; restored: boolean }> {
  const snapshot = before as Record<string, unknown> | null
  if (!snapshot?.id) {
    return {
      outcome: {
        part: 'look',
        status: 'skipped',
        detail: 'there was no previous brand kit to go back to',
      },
      restored: false,
    }
  }

  // Restore the CONTENT columns and nothing else. `id`, `created_at` and the ownership columns
  // identify the row rather than describe the brand, and writing them back would either be a no-op
  // or re-point the kit at whoever owned it when the snapshot was taken.
  const RESTORABLE = [
    'visual_identity',
    'colors',
    'color_overrides',
    'logo_placement',
    'templates',
    'guidelines',
    'avatar_url',
    'watermark',
    // NOT `video_config`. A direction change only re-reads the sources and never writes it, so
    // putting the snapshot back could only undo something done since — and it holds the stock
    // narrator, so an undo silently changed who reads the brand's videos and audio (ENG-1332).
  ] as const

  const patch: Record<string, unknown> = {}
  for (const key of RESTORABLE) {
    if (key in snapshot) patch[key] = snapshot[key]
  }
  if (Object.keys(patch).length === 0) {
    return {
      outcome: {
        part: 'look',
        status: 'skipped',
        detail: 'the snapshot holds nothing that can be written back',
      },
      restored: false,
    }
  }
  patch.updated_at = new Date().toISOString()

  const { error } = await client
    .from('brand_kits')
    .update(patch)
    .eq('id', snapshot.id as string)

  if (error) {
    return {
      outcome: { part: 'look', status: 'failed', detail: error.message },
      restored: false,
    }
  }

  return { outcome: { part: 'look', status: 'restored' }, restored: true }
}
