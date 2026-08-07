/**
 * The definitive-master-lens predicate, spelled ONCE (U9a · R15, R17, KTD8).
 *
 * {@link workspaceHasDefinitiveMasterLens} — "has this workspace's Master Lens ever reached
 * Definitive?" (R17). It is the question the unlock gate and the completion banner both ask.
 *
 * It deliberately carries NO currency filter. Unlocking is write-once — a workspace goes
 * `onboarding → onboarded` and never back (R31) — so a version that was promoted and has since been
 * superseded by a newer draft still evidences that this client's lens reached Definitive. Adding
 * `is_current` would make the answer depend on whether anyone has since re-generated, which is not
 * what the gate is about.
 *
 * A currency-filtered sibling briefly existed here to gate the generate route's auto-promotion. It
 * was removed because it could not answer that question: generation clears `is_current` on every
 * prior version and inserts the new one non-Definitive BEFORE the gate runs, so `is_definitive AND
 * is_current` matched nothing for any workspace and the gate was unsatisfiable. The generate route
 * now reads the workspace's pre-request live-ness directly; see the comment there.
 *
 * ─── Why this is not `getDefinitiveLensIds` (KTD8) ───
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
 * publishers, with `client_workspace_id` NULL. Four clauses keep them out, and all four are
 * required: the VERSION must be `master`, its LENS ROW must be `master`, that lens row must be
 * scoped to this workspace, and it must not be archived. `lenses.lens_type` and
 * `lenses.client_workspace_id` are both covered by U1's `lenses_block_client_gate_writes_trg`, which
 * is what makes them trustworthy inputs rather than fields any token-bearing owner could retype
 * (R30). The `archived_at` clause is the project-wide lens convention ("**Lenses**: always
 * `.is('archived_at', null)`" — CLAUDE.md), and it is load-bearing here rather than cosmetic: an
 * archived lens is one an operator has retired, and a Definitive version hanging off it must not
 * take a workspace live or authorise a promotion.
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
const SCOPED_MASTER_SELECT = 'id, lenses!inner(id, lens_type, client_workspace_id, archived_at)'

/**
 * R17's unlock predicate: does a Definitive version of a MASTER lens belonging to THIS workspace
 * exist? No currency filter — see the module header.
 *
 * The unlock GATE reads R17 through this function (the onboard page, the completion banner). The
 * unlock WRITE (`unlockWorkspaceForPromotedLens` in `master-lens-definitive.ts`) deliberately does
 * NOT call it: the write starts from a lens id and must DERIVE the workspace it flips (AE6 — the
 * caller's workspaceId is never trusted), which a workspace-keyed boolean cannot answer. So the
 * write re-derives R17's scoping inline — master lens, workspace-scoped, not archived. R17's
 * definition therefore lives in BOTH places; a change to either must sweep the other.
 */
export async function workspaceHasDefinitiveMasterLens(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LensPredicateResult> {
  const { data, error } = await client
    .from('lens_versions')
    .select(SCOPED_MASTER_SELECT)
    .eq('is_definitive', true)
    // The VERSION is a master version …
    .eq('lens_type', 'master')
    // … its LENS ROW is a master lens …
    .eq('lenses.lens_type', 'master')
    // … that lens row belongs to THIS workspace …
    .eq('lenses.client_workspace_id', workspaceId)
    // … and it has not been archived. All four, per R17 + the project-wide lens convention.
    .is('lenses.archived_at', null)
    .limit(1)

  if (error) {
    // Never `return { present: false }` here. That is the shape KTD8 exists to prevent.
    return {
      ok: false,
      error: `definitive-master-lens lookup failed for workspace ${workspaceId}: ${error.message}`,
    }
  }

  return { ok: true, present: (data ?? []).length > 0 }
}

