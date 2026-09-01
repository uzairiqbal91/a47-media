import type { SupabaseClient } from '@supabase/supabase-js'
import { queryInChunks } from '@/lib/db/query-in-chunks'
import { resolveWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import { loadDefinitiveVersionsForLenses } from '@/lib/lens/approved-lens'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * The roster's writer-constraints state, one per LIVE client workspace (U15 · R45, KD18).
 *
 * ─── NO PRODUCTION CALLER SINCE 2026-08-28 (ENG-436) ───
 *
 * The Mission Control roster this fed was replaced by the launchpad, whose tiles deliberately carry
 * no warning flags, so the page stopped calling this. It is kept, not deleted, because the plan
 * lists re-surfacing the state on Mission Control as deferred work and this is the loader that
 * would do it — deleting it would mean rebuilding the five-state discipline below from scratch.
 *
 * Read that as: this file is CORRECT and UNUSED. It is not evidence that the launchpad measures
 * writer-constraints adoption, and adding a call to it does not by itself put the state on a screen.
 * The live surfaces for that state are the onboarding completion banner and the Brand Book.
 *
 * This is the adoption measurement surface: production shipped the confirmation mechanism (#529)
 * with 0 of 126 lens versions confirmed, which means every client generates on house defaults and
 * nobody can see that from anywhere but a SQL console. The roster row is where an operator looks at
 * a client, so the state renders there — and counting the roster IS the measurement. No separate
 * counter exists on purpose.
 *
 * ─── The five states, and what each is allowed to claim ───
 *
 *   `confirmed`        — the Definitive version carries a full confirmation. Renders with its date.
 *   `legacy`           — the older four fields were confirmed, but the five migrated fields still
 *                        need staff review. Renders the date and a review nudge.
 *   `house_defaults`   — a Definitive version EXISTS and is unconfirmed. This is the only state
 *                        where "runs on house defaults" is true of the writer, and the only one
 *                        that carries the confirm nudge.
 *   `no_promoted_lens` — no master lens, or a master lens with no Definitive version (grandfathered
 *                        -live rows exist). Nothing generates from this lens at all — `prepareRun`
 *                        refuses rather than falling back — so claiming "house defaults" here would
 *                        be a sentence about a writer run that never happens. No nudge either:
 *                        the fix is lens onboarding, not the confirmation card.
 *   `unknown`          — a read failed, or the workspace's lens pointer diverges (below). No claim,
 *                        no nudge, nothing rendered.
 *
 * ─── Which version's confirmation counts (the #529 lesson) ───
 *
 * The version the WRITER generates from — the Definitive one — never the current draft. The
 * onboarding card once pinned `is_current` while the writer resolved `is_definitive`, and in the
 * re-generate window those are different rows: a confirmation recorded on the new draft is not in
 * force, and rendering it here as "confirmed" would report adoption the writer does not have. The
 * version read is `loadDefinitiveVersionsForLenses` — the BATCHED arm of
 * `resolveApprovedLensVersion`'s definitive rule, exported from `approved-lens.ts` so this module
 * re-encodes nothing — and the confirmed/house decision is `resolveWriterConstraints` itself, the
 * writer's own predicate.
 *
 * ─── Which lens, and the divergence this module detects but does not fix ───
 *
 * The lens ROW by `(client_workspace_id, lens_type='master')`, non-archived — mirroring
 * `findWorkspaceMasterLensId`, batched. NOT `client_workspaces.lens_id`: that denormalised pointer
 * is resolved separately from everything else, and the onboarding card already refuses to trust it.
 * BUT the agent generation path still resolves through `workspace.lens_id` today, so when the
 * caller supplies that pointer and it names a different lens than the row lookup finds (or names
 * one the row lookup cannot see — archived, say), the two rules genuinely disagree about which
 * voice this client has. That row resolves `unknown` with a deduped ops alert rather than picking
 * a winner: either answer would be a confident claim about a writer whose lens is in dispute.
 * Unifying the generation path onto the lens-row rule is a SEPARATE follow-up, not this module's.
 *
 * ─── A failed read is not "house defaults", and not loader-global either (KTD7/KTD8) ───
 *
 * `house_defaults` is a claim and carries a nudge; a read failure licenses neither, so it maps to
 * `unknown`. Failure is tracked PER CHUNK on both reads — the chunk callback knows exactly which
 * ids it was asking about — so one failed chunk degrades only its own rows while every healthy
 * chunk keeps its provable answers. Any failure also raises ONE deduped ops alert per load (this
 * module's own; the onboarding page's alerts cover only its own reads).
 */
export type RosterWriterConstraintState =
  | { status: 'confirmed'; confirmedAt: string }
  | { status: 'legacy'; confirmedAt: string }
  | { status: 'house_defaults' }
  | { status: 'no_promoted_lens' }
  | { status: 'unknown' }

/**
 * A workspace to resolve, WITH its denormalised lens pointer. The pointer is not used to find the
 * lens — the lens-row rule is (module header) — it is used to DETECT when the two rules disagree,
 * because the caller (the Mission Control page) already holds the row and the divergence is
 * invisible from inside either rule alone.
 */
export interface RosterWorkspaceRef {
  id: string
  /** `client_workspaces.lens_id` as loaded by the caller; null when the column is null. */
  lensId: string | null
}

/**
 * Resolve the writer-constraints state for every workspace in `workspaces`, in two batched,
 * chunked reads (never per-row: the roster lists every client, and an N+1 here scales with the
 * client count on the most-visited staff page).
 *
 * Every requested id gets an entry — a workspace the loader could not answer for is `unknown`,
 * never absent, so a caller cannot mistake "not looked up" for any real state. NEVER THROWS, by
 * try/catch and not by hope: this sits in the page's `Promise.all`, where one rejection takes
 * Mission Control down over a roster annotation. An unexpected throw resolves every row `unknown`.
 */
export async function loadRosterWriterConstraintStates(
  client: SupabaseClient,
  workspaces: RosterWorkspaceRef[],
): Promise<Map<string, RosterWriterConstraintState>> {
  try {
    return await loadStates(client, workspaces)
  } catch (err) {
    console.error('[roster-writer-constraints] loader threw; all rows degrade to unknown', {
      error: (err as Error).message,
    })
    const states = new Map<string, RosterWriterConstraintState>()
    for (const ws of workspaces) states.set(ws.id, { status: 'unknown' })
    return states
  }
}

async function loadStates(
  client: SupabaseClient,
  workspaces: RosterWorkspaceRef[],
): Promise<Map<string, RosterWriterConstraintState>> {
  const states = new Map<string, RosterWriterConstraintState>()
  if (workspaces.length === 0) return states

  const workspaceIds = workspaces.map((w) => w.id)

  // 1. workspace → master lens id. `.in()` goes through `queryInChunks` (URL-length ceiling ~50
  //    ids), and the read carries the repo-wide `.is('archived_at', null)` lens convention — an
  //    archived lens is one an operator retired, and its versions must not answer for a live row.
  //    A failed chunk marks ONLY its own workspace ids.
  const failedWorkspaceIds = new Set<string>()
  const lensRows = await queryInChunks(workspaceIds, async (chunk) => {
    const { data, error } = await client
      .from('lenses')
      .select('id, client_workspace_id')
      .in('client_workspace_id', chunk)
      .eq('lens_type', 'master')
      .is('archived_at', null)
    if (error) {
      console.error('[roster-writer-constraints] lenses chunk read failed', {
        chunkSize: chunk.length,
        error: error.message,
      })
      for (const id of chunk) failedWorkspaceIds.add(id)
      return []
    }
    return (data ?? []) as Array<{ id: string; client_workspace_id: string | null }>
  })

  const lensIdByWorkspaceId = new Map<string, string>()
  for (const row of lensRows) {
    // First wins, matching `findWorkspaceMasterLensId`'s at-most-one assumption.
    if (row.client_workspace_id && !lensIdByWorkspaceId.has(row.client_workspace_id)) {
      lensIdByWorkspaceId.set(row.client_workspace_id, row.id)
    }
  }

  // 2. The lens-pointer divergence check (module header). Only decidable for workspaces whose
  //    lens chunk SUCCEEDED — a missing row on a failed chunk is failure, not disagreement.
  const divergentWorkspaceIds = new Set<string>()
  for (const ws of workspaces) {
    if (ws.lensId === null || failedWorkspaceIds.has(ws.id)) continue
    const found = lensIdByWorkspaceId.get(ws.id) ?? null
    if (found !== ws.lensId) {
      divergentWorkspaceIds.add(ws.id)
      console.error('[roster-writer-constraints] workspace lens pointer diverges from lens row', {
        workspaceId: ws.id,
        pointerLensId: ws.lensId,
        rowLensId: found,
      })
      // Deduped per workspace: a persistently divergent pointer is one row whose count climbs.
      // `reportOpsAlert` is best-effort by contract and never throws.
      await reportOpsAlert(client, {
        kind: 'roster_lens_pointer_divergence',
        dedupeKey: ws.id,
        message:
          'Workspace lens_id pointer and the master lens row disagree — the roster and the ' +
          'generation path may be reading different lenses',
        context: { workspaceId: ws.id, pointerLensId: ws.lensId, rowLensId: found },
      })
    }
  }

  // 3. lens → its Definitive version, via the batched arm of the approved-lens rule (never a
  //    re-encoded filter here — see module header). Per-chunk failure comes back as ids.
  const lensIds = Array.from(new Set(lensIdByWorkspaceId.values()))
  const { byLensId, failedLensIds } = await loadDefinitiveVersionsForLenses(client, lensIds)

  // Any chunk failure on either read → ONE deduped alert for the load. The dedupe key is the
  // surface, not the load: a persistently failing read is one alert whose count climbs.
  if (failedWorkspaceIds.size > 0 || failedLensIds.size > 0) {
    await reportOpsAlert(client, {
      kind: 'roster_constraints_read_failed',
      dedupeKey: 'mission-control-roster',
      message: 'Roster writer-constraints read failed for at least one chunk',
      context: {
        failedWorkspaceIds: failedWorkspaceIds.size,
        failedLensIds: failedLensIds.size,
      },
    })
  }

  for (const ws of workspaces) {
    if (failedWorkspaceIds.has(ws.id) || divergentWorkspaceIds.has(ws.id)) {
      states.set(ws.id, { status: 'unknown' })
      continue
    }
    const lensId = lensIdByWorkspaceId.get(ws.id)
    if (!lensId) {
      // Genuinely no master lens (the pointer, if any, agreed — divergence handled above).
      states.set(ws.id, { status: 'no_promoted_lens' })
      continue
    }
    if (failedLensIds.has(lensId)) {
      states.set(ws.id, { status: 'unknown' })
      continue
    }
    const row = byLensId.get(lensId)
    if (!row) {
      // A master lens with no Definitive version — nothing generates from it, so neither
      // "confirmed" nor "house defaults" is a true sentence about this client's writer.
      states.set(ws.id, { status: 'no_promoted_lens' })
      continue
    }
    try {
      // The writer's own predicate distinguishes a complete confirmation from a safe legacy one.
      // A mixed migrated-field group throws, so it can never be mislabeled as either state here.
      const resolved = resolveWriterConstraints(row)
      const confirmedAt = row.writer_constraints_confirmed_at
      if (resolved.provenance === 'confirmed' && typeof confirmedAt === 'string') {
        states.set(ws.id, {
          status: resolved.confirmationCoverage === 'legacy' ? 'legacy' : 'confirmed',
          confirmedAt,
        })
      } else {
        states.set(ws.id, { status: 'house_defaults' })
      }
    } catch (err) {
      // `resolveWriterConstraints` throws only on a row missing columns — a programming error in
      // the batched select. Unknown, loudly: swallowing it as house defaults would hide the very
      // narrowed-select failure the throw exists to surface, and throwing here would take down
      // Mission Control over a roster annotation.
      console.error('[roster-writer-constraints] resolve failed', {
        workspaceId: ws.id,
        lensId,
        error: (err as Error).message,
      })
      states.set(ws.id, { status: 'unknown' })
    }
  }

  return states
}
