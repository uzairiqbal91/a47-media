import type { SupabaseClient } from '@supabase/supabase-js'
import { validateMasterLensStructure } from './master-lens-validator'
import { parseMasterMarkdown } from './master-lens-parser'
import { targetToCarryForward } from './lens-target-carry-forward'

/**
 * Business logic for `POST /api/clients/[workspaceId]/master-lens/[lensId]/save` (U7).
 *
 * Handles in-place edits to a Master House Lens version. Per the origin Key
 * Decision (see plan §"In-place edits to Definitive preserve Definitive"):
 *
 *   - If the current version is Definitive, the new version inherits the
 *     Definitive flag and the prior Definitive flag is cleared.
 *   - If the current version is a draft, the new version stays a draft.
 *
 * Either way, version_number monotonically increments per lens. Optimistic
 * locking via `expectedVersion` so the AM never overwrites a parallel edit
 * silently. Re-validates + re-parses the supplied markdown so the saved
 * payload never drifts out of structural shape.
 *
 * Concurrency (C-004): the prior implementation read the current row, did
 * a JS-side `if (current.version_number !== expectedVersion) return stale`,
 * then issued two more statements (clear is_current, insert new). Two
 * concurrent saves with the same `expectedVersion` would both pass the JS
 * check; the second would either insert a duplicate or hit a unique-index
 * 23505 and surface as a 500.
 *
 * Fix: read for shape/identity (lens_type guard, is_definitive snapshot,
 * prior payload), then run a CAS UPDATE that flips is_current=false ONLY
 * for the exact (lens_id, is_current=true, version_number=expectedVersion)
 * row. If no row matches the UPDATE, the saver re-reads to surface the
 * actual current version and returns `stale` — same status the JS check
 * used to return, but driven by the database under MVCC instead.
 */

export type SaveMasterResult =
  | {
      status: 'ok'
      versionId: string
      versionNumber: number
      masterLensMd: string
      isDefinitive: boolean
    }
  | { status: 'not_found' }
  | { status: 'stale'; currentVersion: number }
  | { status: 'validation_error'; missing: string[] }

export interface SaveMasterParams {
  workspaceId: string
  lensId: string
  expectedVersion: number
  masterLensMd: string
  changedByUserId: string
}

/** Subset of lens_versions we read for the save flow. */
interface CurrentVersionRow {
  id: string
  version_number: number
  is_definitive: boolean
  json_payload: Record<string, unknown> | null
  lens_type: string
  /** ENG-317 R9 — the ONE writer column a new version inherits. See `lens-target-carry-forward`. */
  writer_target_article_words?: number | null
}

export async function saveMasterLens(
  client: SupabaseClient,
  params: SaveMasterParams
): Promise<SaveMasterResult> {
  // ─── Step 1: read the current master version ───
  // We still need the read for: (a) lens_type guard, (b) is_definitive
  // inheritance, (c) prior json_payload for the preserve-on-miss fields,
  // (d) current version_number for the `stale` return shape when CAS fails.
  // The JS-side version comparison is REMOVED — the CAS UPDATE in step 4
  // is now the source of truth for the version-match check.
  const { data: currentRow, error: readErr } = await client
    .from('lens_versions')
    .select('id, version_number, is_definitive, json_payload, lens_type, writer_target_article_words')
    .eq('lens_id', params.lensId)
    .eq('is_current', true)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `Failed to read current master version for lens ${params.lensId}: ${readErr.message}`
    )
  }
  if (!currentRow) {
    return { status: 'not_found' }
  }

  const current = currentRow as CurrentVersionRow
  if (current.lens_type !== 'master') {
    // Defensive — this route is master-only. If U10/U11 ever wires the wrong
    // lensId we want a 404, not a silent overwrite of a different lens type.
    return { status: 'not_found' }
  }

  // ─── Step 2: validate the supplied markdown ───
  const validation = validateMasterLensStructure(params.masterLensMd)
  if (!validation.valid) {
    return { status: 'validation_error', missing: validation.missing }
  }

  // ─── Step 3: parse for downstream consumers ───
  const parsed = parseMasterMarkdown(params.masterLensMd)
  const priorPayload = (current.json_payload ?? {}) as Record<string, unknown>

  // Preserve client_metadata + signature_quotes + fidelity_sample + card_summary
  // from the prior version if the new parse misses them — defensive, since
  // the validator only enforces structural skeleton, not field-extraction
  // success.
  const jsonPayload: Record<string, unknown> = {
    ...parsed.lensData,
    extraction_method: 'master',
    extracted_at: new Date().toISOString(),
    // NO `is_definitive` here. `lens_versions.is_definitive` is the COLUMN and the
    // only source of truth (ENG-173). Copying it into the payload is what produced
    // the bidirectional divergence: this save wrote the column's value into the blob,
    // and then either a later `promote_master_to_definitive` (column-only) or the
    // demote-siblings UPDATE below (column-only) moved the column while the blob
    // stayed put. Measured on prod before the cleanup: 13 rows column-true /
    // payload-not, and 5 rows payload-true / column-false — an unapproved Draft
    // rendering as Definitive.
    card_summary: parsed.cardSummary ?? priorPayload.card_summary ?? null,
    master_lens_md: params.masterLensMd,
    signature_quotes:
      Object.keys(parsed.signatureQuotes).length > 0
        ? parsed.signatureQuotes
        : (priorPayload.signature_quotes as Record<string, string> | undefined) ?? {},
    fidelity_sample: parsed.fidelitySample || priorPayload.fidelity_sample || '',
    additional_context:
      parsed.additionalContext ??
      (priorPayload.additional_context as string | null | undefined) ??
      null,
    metadata_table:
      Object.keys(parsed.metadataTable).length > 0
        ? parsed.metadataTable
        : (priorPayload.metadata_table as Record<string, string> | undefined) ?? {},
    client_metadata: priorPayload.client_metadata ?? null,
  }

  // ─── Step 4: CAS clear of prior is_current row (C-004) ───
  // The predicate is intentionally narrow: lens_id = X AND is_current = true
  // AND version_number = expectedVersion. Only one of two concurrent
  // savers can match this — the loser sees zero rows updated and falls
  // through to the stale-recovery branch. This pushes the version-match
  // check into the database (atomic under MVCC) instead of relying on a
  // JS-side compare that TOCTOUs.
  const { data: clearedRows, error: clearErr } = await client
    .from('lens_versions')
    .update({ is_current: false })
    .eq('lens_id', params.lensId)
    .eq('is_current', true)
    .eq('version_number', params.expectedVersion)
    .select('id, version_number')

  if (clearErr) {
    throw new Error(
      `Failed to mark prior master version stale for lens ${params.lensId}: ${clearErr.message}`
    )
  }

  const clearedArr = Array.isArray(clearedRows) ? clearedRows : []
  if (clearedArr.length === 0) {
    // CAS miss — version mismatch or a parallel saver beat us. Re-read the
    // current row to surface the actual current version_number. (The first
    // read may itself be stale by now; the explicit re-read narrows the
    // observable race window.)
    const { data: reread } = await client
      .from('lens_versions')
      .select('version_number')
      .eq('lens_id', params.lensId)
      .eq('is_current', true)
      .maybeSingle()
    const rereadRow = reread as { version_number?: number } | null
    return {
      status: 'stale',
      currentVersion: rereadRow?.version_number ?? current.version_number,
    }
  }

  // ─── Step 5: demote BEFORE inserting (U1 / KTD5) ───
  //
  // This used to run after the insert, as a best-effort "paranoia cleanup" that logged its own
  // error and carried on. That ordering transiently put two Definitive rows on one lens, which
  // `lens_versions_one_definitive_per_lens` now rejects — so left as it was, EVERY save of a
  // Definitive lens would 23505 and surface as a 500. `promote_master_to_definitive` has always
  // cleared before it set; this matches it.
  //
  // A failed demote now aborts instead of logging. It has to: the insert below would either hit
  // the unique index or, if the index were ever dropped, restore exactly the two-Definitive state
  // the index exists to prevent — and the old code's console.error was the only trace either way.
  //
  // The cost of the order is a window between the demote and the insert in which the lens has no
  // Definitive version. That window is only reachable when the insert itself fails, which already
  // leaves the lens with no CURRENT version (step 4 cleared it), so a failed save was never
  // half-safe. The saver throws in that case and the operator retries from a visible error.
  if (current.is_definitive) {
    const { error: demoteErr } = await client
      .from('lens_versions')
      .update({ is_definitive: false })
      .eq('lens_id', params.lensId)
      .eq('is_definitive', true)

    if (demoteErr) {
      throw new Error(
        `Failed to demote prior Definitive version for lens ${params.lensId}: ${demoteErr.message}`
      )
    }
  }

  // ─── Step 6: insert new version ───
  // We do the version_number arithmetic directly here (rather than calling
  // insertLensVersion) because we need to preserve the prior is_definitive
  // flag on the new row — insertLensVersion always inserts with
  // is_definitive = false.
  const nextVersion = current.version_number + 1

  // ENG-317 R9 / KTD6 — the article-length target travels; the band and the confirmation columns do
  // NOT. That omission is the decision, not an oversight: a band is an attestation somebody made
  // about specific prose, and this row's prose is new. See `lens-target-carry-forward.ts`.
  const carriedTarget = await targetToCarryForward(client, {
    lensId: params.lensId,
    replacedVersion: current as unknown as Record<string, unknown>,
  })

  const { data: inserted, error: insertErr } = await client
    .from('lens_versions')
    .insert({
      lens_id: params.lensId,
      version_number: nextVersion,
      json_payload: jsonPayload,
      is_current: true,
      is_definitive: current.is_definitive,
      created_by: params.changedByUserId,
      lens_type: 'master',
      writer_target_article_words: carriedTarget,
    })
    .select('id, version_number, is_definitive')
    .single()

  if (insertErr || !inserted) {
    // COMPENSATING RESTORE. Steps 4-6 are three separate PostgREST calls with no transaction
    // between them, so by the time we get here the demote at step 5 has already COMMITTED: the
    // lens holds no Definitive version, and its client's approved voice has silently stopped
    // existing. Every later reader sees that — `resolveApprovedLensVersion` falls to
    // `awaiting_promotion` and `prepareRun` refuses to generate for the workspace.
    //
    // Put the flag back before surfacing the failure. The service client is exempt from the U1
    // trigger, and the partial unique index is unoccupied at this exact point (we demoted and the
    // insert did not land), so the restore is legal and cannot itself 23505.
    //
    // This narrows the window; it does not remove it. A process death between the demote and here
    // still strands the lens, and step 4's `is_current` clear has the same shape and predates this
    // change. The real fix is one SECURITY DEFINER RPC holding all three writes, matching what
    // `promote_master_to_definitive` already does — tracked as follow-up, not attempted here.
    if (current.is_definitive) {
      const { error: restoreErr } = await client
        .from('lens_versions')
        .update({ is_definitive: true })
        .eq('id', current.id)

      if (restoreErr) {
        // Do NOT mask the original failure with this one, and do not swallow it either: the lens
        // is now genuinely without a Definitive version and needs an operator.
        console.error(
          `[master-lens-saver] CRITICAL: insert failed AND the compensating restore failed for lens ${params.lensId}; ` +
            `version ${current.id} is no longer Definitive: ${restoreErr.message}`
        )
      }
    }

    throw new Error(
      `Failed to insert new master version for lens ${params.lensId}: ${
        insertErr?.message ?? 'unknown error'
      }`
    )
  }

  // The old step 6 lived here: a post-insert sibling demote whose error was logged and
  // swallowed. It is now step 5 above, before the insert, and it aborts. Do not restore a
  // second demote here — one-Definitive-per-lens is a database fact now, not a convention this
  // function upholds by sweeping up after itself.

  return {
    status: 'ok',
    versionId: inserted.id as string,
    versionNumber: inserted.version_number as number,
    masterLensMd: params.masterLensMd,
    isDefinitive: inserted.is_definitive as boolean,
  }
}
