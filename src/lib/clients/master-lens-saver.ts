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
 * prior payload), then hand the version check and all three writes to the
 * database.
 *
 * Atomicity (ENG-388): the three writes — clear `is_current`, demote the prior
 * Definitive, insert the new version — now run inside
 * `save_master_lens_version`, one SECURITY DEFINER function. They used to be
 * three separate PostgREST calls, and the demote COMMITTED before the insert,
 * so a failure in between left the lens with NO Definitive version and
 * `prepareRun` refusing to generate for that workspace. That function also owns
 * the optimistic lock, and returns `stale` with the version to reload.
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
  /**
   * The human this version is attributed to, or NULL when there is no human to attribute it to.
   *
   * `lens_versions.created_by` is nullable and null is a value it genuinely holds — a maintenance
   * script correcting a lens has no session user, and naming one would put a person's id against a
   * change they did not make. The type said `string` only because every caller so far was a request
   * handler that had one.
   */
  changedByUserId: string | null
  /**
   * ENG-481 round 2 — whether the new version inherits `is_definitive` from the row it replaces.
   *
   * Default true: the behaviour every caller had. A LIVE workspace's save route passes false, so
   * the edit is stored as the current version (the editor shows it) without becoming the one the
   * writer reads; the previous definitive row is left untouched. Promotion then happens when the
   * lens review is applied or cleared, or when a staffer applies without one
   * (`lens-draft-promotion.ts`). Onboarding saves keep the default.
   */
  carryDefinitive?: boolean
}

/** One row of `save_master_lens_version`'s RETURNS TABLE (ENG-388). */
interface SaveMasterRpcRow {
  status: 'ok' | 'not_found' | 'stale'
  version_id: string | null
  version_number: number | null
  is_definitive: boolean | null
  current_version: number | null
}

/** Subset of lens_versions we read for the save flow. */
interface CurrentVersionRow {
  id: string
  version_number: number
  is_definitive: boolean
  json_payload: Record<string, unknown> | null
  lens_type: string
  /**
   * ENG-317 R9 — resolved in TypeScript because `targetToCarryForward` falls back through
   * `resolveApprovedLensVersion`, which has no SQL equivalent.
   *
   * It is no longer the only writer column a new version inherits: as of 2026-08-25 the RPC carries
   * all fifteen across from the replaced row (ENG-404 / KD19). Carrying only this one silently
   * reverted every edited client to `HOUSE_DEFAULT_CONSTRAINTS`.
   */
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

  // ─── Step 4: the three writes, in ONE transaction (ENG-388) ───
  //
  // These used to be three separate PostgREST calls — a CAS clear of `is_current`, a demote of the
  // prior Definitive, and the insert — with no transaction between them. The demote COMMITTED
  // before the insert ran, so any failure or process death in between left the lens with no
  // Definitive version: `resolveApprovedLensVersion` falls to `awaiting_promotion` and `prepareRun`
  // refuses to generate for that workspace. A compensating restore narrowed the window; only a
  // transaction removes it. `save_master_lens_version` holds all three, matching what
  // `promote_master_to_definitive` has always done.
  //
  // The RPC also owns the optimistic lock now. It serialises savers on the parent `lenses` row, so
  // the loser of a race still reads the winner's version and reports `stale` with its number —
  // locking the current-version row instead would make the loser's predicate stop matching and turn
  // that 409 into a 404.
  //
  // `writer_target_article_words` is resolved HERE rather than inside the RPC because
  // `targetToCarryForward` falls back through `resolveApprovedLensVersion`, which is TypeScript and
  // is the read every other consumer trusts. Note this moves the fallback to BEFORE the demote —
  // the order it always needed: asking which version is "in force" after demoting it could only
  // ever answer "none". When the replaced row carries its own target (the common case) the fallback
  // is not consulted and the value is identical either way.
  const carriedTarget = await targetToCarryForward(client, {
    lensId: params.lensId,
    replacedVersion: current as unknown as Record<string, unknown>,
  })

  const { data: rpcRows, error: rpcErr } = await client.rpc('save_master_lens_version', {
    p_lens_id: params.lensId,
    p_expected_version: params.expectedVersion,
    p_json_payload: jsonPayload,
    p_changed_by: params.changedByUserId,
    p_carried_target: carriedTarget,
    p_carry_definitive: params.carryDefinitive ?? true,
  })

  if (rpcErr) {
    throw new Error(
      `Failed to save new master version for lens ${params.lensId}: ${rpcErr.message}`
    )
  }

  const saved = (Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) as SaveMasterRpcRow | undefined

  if (!saved) {
    throw new Error(
      `Failed to save new master version for lens ${params.lensId}: RPC returned no row`
    )
  }

  if (saved.status === 'not_found') {
    return { status: 'not_found' }
  }

  if (saved.status === 'stale') {
    return {
      status: 'stale',
      currentVersion: saved.current_version ?? current.version_number,
    }
  }

  if (saved.status !== 'ok' || !saved.version_id) {
    throw new Error(
      `Failed to save new master version for lens ${params.lensId}: unexpected status ${saved.status}`
    )
  }

  return {
    status: 'ok',
    versionId: saved.version_id,
    versionNumber: saved.version_number as number,
    masterLensMd: params.masterLensMd,
    isDefinitive: saved.is_definitive as boolean,
  }
}
