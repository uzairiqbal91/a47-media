import type { SupabaseClient } from '@supabase/supabase-js'
import { writeAuditLog } from './audit-log'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import { renderGuidelineGenerationMarkdown } from './editorial-guideline-generation-view'
import type { SectionDescriptor } from './editorial-guideline-schema'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'
import type { EditorialGuidelineVersion } from '@/types/database'
import {
  confirmShownProductLists,
  rulesSpecForPayload,
  type ProductListNotConfirmedReason,
} from './product-brand-rules'

/**
 * Editorial-guideline approval helper (U3).
 *
 * Single-row CAS UPDATE that flips `is_approved=true`, snapshots the
 * approver display name, persists the markdown render (consumed by the export
 * endpoint), and bumps `version` so a parallel draft edit cannot land on top
 * of the approval silently.
 *
 * U16 (ENG-258 · R46/KTD19): approval writes TWO snapshots in the same CAS UPDATE —
 * `rendered_markdown` (the full document; export endpoint + human surfaces) and
 * `rendered_generation_markdown` (`GENERATION_VIEW_FIELD_KEYS` — what
 * `loadApprovedEditorialGuideline` serves to the agent's brand document). Both derive from the
 * same `json_payload` at the same instant, so they cannot describe different versions. Re-approval
 * of an edited row re-renders BOTH — the `already_approved` short-circuit still requires
 * `version === version_at_approval`, so an edited row always takes the render path.
 *
 * Status discriminator:
 *   - `'ok'`               approval landed
 *   - `'stale'`            CAS lost — another edit bumped `version` since the
 *                          AM opened the dialog. `currentVersion` is the
 *                          parent guideline's NOW-current version_number,
 *                          which may be on a DIFFERENT row than `versionId`
 *                          if a rollback raced (C-011). `currentVersionId`
 *                          surfaces that new row so the client can navigate.
 *   - `'already_approved'` idempotent — the row is approved AND unedited since
 *                          (`version === version_at_approval`), so there is
 *                          nothing to publish. An approved row that HAS been
 *                          edited is NOT this case: it re-renders and re-stamps,
 *                          which is the only way edits reach the agent.
 *   - `'generation_view_backfilled'` (repair arm) — the row is approved AND
 *                          unedited, but its stored generation view differs from
 *                          what today's `GENERATION_VIEW_FIELD_KEYS` renders:
 *                          either it predates U16 (no view at all) or the key
 *                          list has grown since (ENG-241 added §15's three
 *                          operational fields). Re-approving such a row is how an
 *                          operator publishes that change, so instead of a silent
 *                          no-op the helper renders and writes ONLY
 *                          `rendered_generation_markdown` (no version bump, no
 *                          approval-state change — the payload is byte-identical
 *                          to what the original approval rendered, because
 *                          unedited is this branch's precondition).
 *   - `'not_current'`      the target row isn't the current draft (rolled-back
 *                          or otherwise stale; protects against approving via
 *                          a hand-crafted versionId)
 *
 * Audit row written via `writeAuditLog` with `field='editorial_guideline_approved'`.
 * Best-effort — failure to write the audit row does NOT undo the approval.
 */

/** ENG-2209 — what a chat check did to a product brand's claims and offers lists. */
export interface ProductListsOutcome {
  confirmed: string[]
  notConfirmed: Array<{ key: string; reason: ProductListNotConfirmedReason }>
}

export type ApproveResult =
  | {
      status: 'ok'
      version: EditorialGuidelineVersion
      productLists?: ProductListsOutcome
    }
  | {
      status: 'stale'
      currentVersion: number
      /** When a rollback raced, the parent guideline's now-current row id —
       *  may differ from the versionId the approver targeted. */
      currentVersionId: string | null
    }
  | { status: 'already_approved'; productLists?: ProductListsOutcome }
  | { status: 'generation_view_backfilled'; productLists?: ProductListsOutcome }
  | { status: 'not_current' }
  | { status: 'not_found' }

export interface ApproveParams {
  versionId: string
  approverUserId: string
  approverDisplayName: string
  expectedVersion: number
  sections: ReadonlyArray<SectionDescriptor>
  /**
   * ENG-2209 (Andre, 20 Nov) — the chat check (`my_brand` checkRules): on a product rulebook, also
   * confirm the claims and offers lists this version's stored rules text shows
   * (`confirmShownProductLists`). The confirmation rides THIS approval's one CAS update, so the
   * lists are confirmed and the rules approved together, or neither. No effect on newsroom rules.
   */
  confirmProductLists?: boolean
}

export async function approveCurrentVersion(
  client: SupabaseClient,
  params: ApproveParams,
): Promise<ApproveResult> {
  const { versionId, approverUserId, approverDisplayName, expectedVersion } = params

  // ─── Step 1: read the target row ───
  // ONE unbroken select literal (supabase-js parses select strings at the TYPE level).
  // `rendered_generation_markdown` is read so the already_approved branch can detect a pre-U16
  // approval and take the backfill arm below.
  const { data: row, error: readErr } = await client
    .from('editorial_guideline_versions')
    .select(
      'id, editorial_guideline_id, version, json_payload, is_current, is_approved, version_at_approval, rendered_generation_markdown, rendered_markdown',
    )
    .eq('id', versionId)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `Failed to read editorial_guideline_version ${versionId}: ${readErr.message}`,
    )
  }
  if (!row) {
    return { status: 'not_found' }
  }

  const current = row as {
    id: string
    editorial_guideline_id: string
    version: number
    json_payload: EditorialGuidelinePayload
    is_current: boolean
    is_approved: boolean
    version_at_approval: number | null
    rendered_generation_markdown: string | null
    rendered_markdown?: string | null
  }
  // ENG-2209: a product brand's rules render with the product list, whatever list the caller
  // passed (every caller passes the newsroom spec). A newsroom payload keeps the caller's list.
  const sections = rulesSpecForPayload(current.json_payload, params.sections)
  const nowIso = new Date().toISOString()
  // ENG-2209: the chat check's confirmation, computed from this row's own payload and stored rules
  // text. When it confirms anything, the payload below is the confirmed one, and the row takes the
  // write path even if it is already approved: the confirmation is a change to publish.
  const lists = params.confirmProductLists
    ? confirmShownProductLists(current.json_payload, current.rendered_markdown, nowIso)
    : null
  const productLists: ProductListsOutcome | undefined = lists
    ? { confirmed: lists.confirmed, notConfirmed: lists.notConfirmed }
    : undefined
  const listsConfirmed = (lists?.confirmed.length ?? 0) > 0
  const payload = lists?.payload ?? current.json_payload

  // ─── Re-approval must actually re-approve (R18) ───
  //
  // `already_approved` used to short-circuit on `is_approved` alone, which made re-approving an
  // EDITED guideline a silent no-op: no render, no re-stamp. That was survivable only because two
  // other writers were quietly republishing behind the gate — the saver rendered on every save, and
  // the research merge un-approved the row (demoting it to a draft, so the next Approve took the
  // fresh path). With both closed, this short-circuit was the only remaining way to publish edits,
  // and it did nothing: the agent would stay pinned to the FIRST approved text forever while the
  // "Recent changes are awaiting approval" badge stayed lit and its button did
  // nothing. Approving is the one intended way content reaches the agent, so it has to work on the
  // second press as well as the first.
  //
  // A row is a true no-op only if it is approved AND untouched since that approval — exactly the
  // condition the UI already renders (`version > version_at_approval` = edited).
  // `== null` catches undefined, not just null. Not for legacy rows — `version_at_approval` shipped
  // in this table's original CREATE and approve stamps it in the same UPDATE as `is_approved`, so no
  // approved row can have it null (prod: 0 of 3). It guards SELECT drift: if this column ever fell
  // out of the Step-1 read above, `version > undefined` is false → "unedited" → the silent no-op
  // this guard exists to prevent. Absent information means re-render — the recoverable direction.
  const approvedAtVersion = current.version_at_approval
  const editedSinceApproval = approvedAtVersion == null || current.version > approvedAtVersion
  if (current.is_approved && !editedSinceApproval && !listsConfirmed) {
    // ─── Repair arm: re-render the generation view whenever the stored one is STALE ───
    //
    // Every approval that pre-dates U16 is approved-and-unedited (prod: all of them), so without
    // this arm the documented backfill path — "the next re-approval writes the view" — was
    // UNREACHABLE: pressing Approve again short-circuited right here and the row stayed on the
    // full-render fallback forever.
    //
    // The trigger is a CONTENT COMPARISON, not a missing-column check, and that difference is
    // load-bearing. `GENERATION_VIEW_FIELD_KEYS` is not frozen: ENG-241 added §15's
    // `things_we_always_do` / `things_we_never_do` / `recurring_operational_rules` to it. A
    // workspace whose last approval post-dates U16 already has a NON-EMPTY snapshot, so a
    // null/blank test skips it — every such client would keep serving the old 12-field document
    // to the agent forever, and the one remediation we tell operators to run ("re-approve each
    // client once") would silently do nothing. Comparing against a fresh render self-heals for
    // this change and for every future edit to the key list.
    //
    // Safe precisely BECAUSE this branch means unedited: `json_payload` is byte-identical to what
    // the original approval rendered, so the view rendered from it now is the view that approval
    // WOULD have written under today's spec. Only the one column moves — no version bump, no
    // approval-state change, no `rendered_markdown` touch, no audit row (the approval being
    // recorded already happened; this materializes a derived column of it). The CAS predicate
    // pins `version`, so a racing edit makes this a 0-row no-op and we fall back to the honest
    // idempotent answer.
    const generationView = current.rendered_generation_markdown
    const backfillRender = renderGuidelineGenerationMarkdown(current.json_payload, sections)
    if (generationView !== backfillRender) {
      const { data: backfilledRows, error: backfillErr } = await client
        .from('editorial_guideline_versions')
        .update({ rendered_generation_markdown: backfillRender })
        .eq('id', versionId)
        .eq('version', current.version)
        .select('id')
      if (backfillErr) {
        throw new Error(
          `Failed to backfill rendered_generation_markdown on ${versionId}: ${backfillErr.message}`,
        )
      }
      const backfilled = Array.isArray(backfilledRows) ? backfilledRows[0] : backfilledRows
      if (backfilled) {
        return { status: 'generation_view_backfilled', ...(productLists ? { productLists } : {}) }
      }
      // CAS miss — someone edited concurrently; the fresh-edit path will render both snapshots
      // on the NEXT approve, so the plain idempotent answer stays truthful here.
    }
    return { status: 'already_approved', ...(productLists ? { productLists } : {}) }
  }
  if (!current.is_current) {
    return { status: 'not_current' }
  }

  // ─── Step 2: render markdown from json_payload ───
  const rendered = renderGuidelineMarkdown(payload, sections)
  // U16: the generation view — same payload, same renderer, spec filtered to the asserted
  // business rules (`GENERATION_VIEW_FIELD_KEYS`). Derived from the SAME `sections` the full render
  // uses so the two snapshots cannot be built from different spec revisions.
  const renderedGeneration = renderGuidelineGenerationMarkdown(payload, sections)

  // ─── Step 3: CAS UPDATE — bump version + flip is_approved ───
  const nextVersion = expectedVersion + 1

  const { data: updatedRows, error: updateErr } = await client
    .from('editorial_guideline_versions')
    .update({
      is_approved: true,
      approved_by: approverUserId,
      approved_at: nowIso,
      approved_by_name: approverDisplayName,
      rendered_markdown: rendered,
      // U16: the agent-facing snapshot. Written in the SAME UPDATE as `rendered_markdown` — the
      // two may never move independently. NOTE: this column ships in
      // `supabase/migrations/20260807_guideline_rendered_generation_markdown.sql`, which must be
      // hand-run on prod BEFORE this code deploys or every approval 400s on the unknown column.
      rendered_generation_markdown: renderedGeneration,
      // Snapshot the POST-bump version so the "Edits since approval"
      // indicator (R18) only fires once the AM makes a fresh edit after
      // approval — otherwise version > version_at_approval would be true
      // immediately on approval (the CAS step bumps version by 1).
      version_at_approval: nextVersion,
      version: nextVersion,
      // ENG-2209: the confirmed claims and offers, in the same write as the approval.
      ...(listsConfirmed ? { json_payload: payload } : {}),
    })
    .eq('id', versionId)
    .eq('version', expectedVersion)
    .select('*')

  if (updateErr) {
    throw new Error(
      `Failed to CAS-approve editorial_guideline_version ${versionId}: ${updateErr.message}`,
    )
  }

  const updated = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows
  if (!updated) {
    // CAS miss — disambiguate by querying the parent guideline's
    // now-current version directly. C-011: if a rollback raced, the row
    // at `versionId` may no longer be is_current=true and its `version`
    // column is technically correct for that row but misleading — the AM
    // should see the version_number of whichever row is NOW current. We
    // surface `currentVersionId` too so the client can navigate.
    const { data: reread } = await client
      .from('editorial_guideline_versions')
      .select('id, version')
      .eq('editorial_guideline_id', current.editorial_guideline_id)
      .eq('is_current', true)
      .maybeSingle()
    const rereadRow = reread as { id?: string; version?: number } | null
    return {
      status: 'stale',
      currentVersion: rereadRow?.version ?? expectedVersion,
      currentVersionId: rereadRow?.id ?? null,
    }
  }

  // ─── Step 4: write audit row (best-effort) ───
  // We need the workspace id to populate `client_workspace_id` on the audit
  // row. The version row links to a guideline; the guideline links to a
  // workspace. One small query keeps the audit row workspace-scoped.
  const { data: guideline } = await client
    .from('editorial_guidelines')
    .select('client_workspace_id')
    .eq('id', current.editorial_guideline_id)
    .maybeSingle()

  const workspaceId =
    (guideline as { client_workspace_id?: string } | null)?.client_workspace_id ?? null

  if (workspaceId) {
    // rel-009: guard the `version_number` cast. The column is NOT NULL in
    // the schema and the row was just successfully UPDATEd, so a missing /
    // non-numeric value here would be a data-integrity bug — but the cost
    // of a defensive check is zero and the cost of writing NaN into the
    // audit row would be silent corruption of compliance-grade history.
    // We fall back to the bumped `nextVersion` when the row's
    // `version_number` is missing rather than refuse the audit row.
    const updatedVersionNumber = (updated as { version_number?: unknown }).version_number
    const auditVersionNumber =
      typeof updatedVersionNumber === 'number' && Number.isFinite(updatedVersionNumber)
        ? updatedVersionNumber
        : nextVersion
    if (typeof updatedVersionNumber !== 'number' || !Number.isFinite(updatedVersionNumber)) {
      console.warn(
        '[editorial-guideline-approve] approved row missing numeric version_number — using CAS-bumped fallback',
        { versionId, fallbackVersion: nextVersion, observed: updatedVersionNumber },
      )
    }
    await writeAuditLog(client, {
      workspaceId,
      field: 'editorial_guideline_approved',
      oldValue: null,
      newValue: {
        version_id: versionId,
        version_number: auditVersionNumber,
        approved_at: nowIso,
        approved_by_name: approverDisplayName,
        // ENG-2209: the lists this approval confirmed (who: `changedByUserId`, when: `approved_at`).
        ...(listsConfirmed ? { confirmed_product_lists: lists!.confirmed } : {}),
      },
      changedByUserId: approverUserId,
    })
  }

  return {
    status: 'ok',
    version: updated as EditorialGuidelineVersion,
    ...(productLists ? { productLists } : {}),
  }
}
