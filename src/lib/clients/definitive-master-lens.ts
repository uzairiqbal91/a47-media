/**
 * The definitive-master-lens predicates, spelled ONCE (U9a · R15, R17, KTD8).
 *
 * ─── Two functions, because there are two different questions ───
 *
 * They differ by one clause and the difference is load-bearing, so they are named for the question
 * rather than for the SQL:
 *
 *   {@link workspaceHasDefinitiveMasterLens}         — "may this workspace be unlocked?"  (R17)
 *   {@link workspaceHasCurrentDefinitiveMasterVersion} — "is there a live promoted version?"
 *
 * The unlock predicate deliberately carries NO currency filter. Unlocking is write-once — a
 * workspace goes `onboarding → onboarded` and never back (R31) — so a version that was promoted and
 * has since been superseded by a newer draft still evidences that this client's lens reached
 * Definitive. Adding `is_current` there would make the answer depend on whether anyone has since
 * re-generated, which is not what the gate is about.
 *
 * The currency-filtered one answers a different question: is there something promoted AND live right
 * now. It is what the generate route consults to decide whether to auto-promote, and it must not be
 * swapped for the other — see the note on the auto-promote trigger below.
 *
 * ─── Why neither of these is `getDefinitiveLensIds` (KTD8) ───
 *
 * `src/lib/clients/staff-client-list.ts:14` looks like the same query and is not. It keys on
 * `client_workspaces.lens_id` — a POINTER that `promote_master_to_definitive` sets
 * (`supabase/migrations/20260725_fix_promote_master_definitive_already_branch.sql`), and which U1's
 * guard does not pin. A workspace whose pointer is stale, null, or aimed at another lens would
 * answer wrongly, and it answers about a set of lens ids rather than about a workspace.
 *
 * It also swallows: on a query error it logs and returns an empty set (`:29-32`), so "the read
 * failed" and "this workspace has no definitive lens" are the same value. KTD8 exists because a
 * prior gate query did exactly that — re-derived its own predicate, referenced a column that does
 * not exist, and silently filtered every workspace out because nobody checked the error. These two
 * return an explicit `{ ok: false, error }` and never collapse a failure into a negative answer.
 *
 * ─── The scoping is the whole of R17 ───
 *
 * Production holds 50 Definitive `qa` versions on legacy operator lenses owned by ordinary
 * publishers, with `client_workspace_id` NULL. Three clauses keep them out, and all three are
 * required: the VERSION must be `master`, its LENS ROW must be `master`, and that lens row must be
 * scoped to this workspace. `lenses.lens_type` and `lenses.client_workspace_id` are both covered by
 * U1's `lenses_block_client_gate_writes_trg`, which is what makes them trustworthy inputs rather
 * than fields any token-bearing owner could retype (R30).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * A predicate answer that cannot be mistaken for a negative one.
 *
 * `{ ok: true, present: false }` means "asked, and the answer is no".
 * `{ ok: false, error }` means "could not ask". Callers must branch on `ok` first; a caller that
 * reads `present` off a failed read has reintroduced the defect KTD8 names.
 */
export type LensPredicateResult =
  | { ok: true; present: boolean }
  | { ok: false; error: string }

/** Columns the join needs. `lenses!inner` makes the lens-row clauses filter rather than decorate. */
const SCOPED_MASTER_SELECT = 'id, lenses!inner(id, lens_type, client_workspace_id)'

async function queryScopedDefinitiveMaster(
  client: SupabaseClient,
  workspaceId: string,
  opts: { requireCurrent: boolean },
): Promise<LensPredicateResult> {
  let query = client
    .from('lens_versions')
    .select(SCOPED_MASTER_SELECT)
    .eq('is_definitive', true)
    // The VERSION is a master version …
    .eq('lens_type', 'master')
    // … its LENS ROW is a master lens …
    .eq('lenses.lens_type', 'master')
    // … and that lens row belongs to THIS workspace. All three, per R17.
    .eq('lenses.client_workspace_id', workspaceId)
    .limit(1)

  if (opts.requireCurrent) query = query.eq('is_current', true)

  const { data, error } = await query

  if (error) {
    // Never `return { present: false }` here. That is the shape KTD8 exists to prevent.
    return {
      ok: false,
      error: `definitive-master-lens lookup failed for workspace ${workspaceId}: ${error.message}`,
    }
  }

  return { ok: true, present: (data ?? []).length > 0 }
}

/**
 * R17's unlock predicate: does a Definitive version of a MASTER lens belonging to THIS workspace
 * exist? No currency filter — see the module header.
 *
 * This is the only question the unlock write may ask.
 */
export async function workspaceHasDefinitiveMasterLens(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LensPredicateResult> {
  return queryScopedDefinitiveMaster(client, workspaceId, { requireCurrent: false })
}

/**
 * Is there a promoted version that is ALSO the current one?
 *
 * This is what the master-lens generate route asks before auto-promoting, and it replaced a check on
 * `onboarding_status === 'onboarding'`. That swap is not cosmetic: once promotion writes
 * `onboarding_status`, gating promotion on that column makes the trigger its own output — auto
 * promotion would fire once per workspace and every later re-generate would skip it. Because the
 * save path clears `is_current` on the previously-promoted row, the workspace would then hold a
 * version that is Definitive but not current, which the editorial-guideline generate route refuses —
 * and under KD13 the guideline is optional, so nothing would ever unstick it.
 *
 * The rule this encodes: an auto-promotion trigger must never read a column that promotion writes.
 */
export async function workspaceHasCurrentDefinitiveMasterVersion(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LensPredicateResult> {
  return queryScopedDefinitiveMaster(client, workspaceId, { requireCurrent: true })
}
