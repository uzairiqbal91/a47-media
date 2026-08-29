import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { PLAUSIBLE_ARTICLE_WORDS } from '@/lib/lens/writer-constraints'

/**
 * The one column a new master-lens version inherits from the version it replaces (ENG-317 R9, KTD6).
 *
 * ─── Why anything is copied at all ───
 *
 * A lens edit or regeneration inserts a FRESH `lens_versions` row, and that row carries none of the
 * `writer_*` columns. The 2026-08-16 backfill seeded `writer_target_article_words` from each
 * client's own onboarding samples onto their definitive version — and the first regeneration after
 * that silently dropped it. The workspace then generates with no stated length, which is exactly the
 * pre-ENG-310 state where the storyboard invents a number (run fb69fb36 shipped 621 words for a
 * publication that averages 198). Nothing in the product tells the operator this happened.
 *
 * ─── Why ONLY this column, and the omission is the decision ───
 *
 * The band (`writer_article_min_words` / `writer_article_max_words`) and the four voice rules are
 * ATTESTATIONS: a named person confirmed them against a specific version's prose, and the
 * confirmation columns record who and when. Copying an attestation onto prose nobody has read would
 * put someone's name on a decision they never made about a document that did not exist — the same
 * class of forgery the confirmation trigger exists to prevent, arriving through a convenience.
 *
 * A target claims nothing about approval. It is a measured fact about how long this publication's
 * articles are, which does not stop being true because the lens prose was re-worded. So it travels,
 * and nothing else does. A test asserts the omission so a later reader cannot mistake it for a bug.
 *
 * ─── The in-force fallback ───
 *
 * When the replaced version holds no target, the value on the version the approved-lens resolver
 * reports as IN FORCE is used instead. Without that, a draft created before the seed (or created by
 * an earlier regeneration that dropped it) launders a live target away the moment it is promoted:
 * the workspace was generating on 198 and silently starts generating on nothing. The resolver is
 * reused rather than a hand-written `is_definitive` query because it is the same read every other
 * consumer trusts to say which version generation actually uses.
 */
export function readTargetColumn(row: Record<string, unknown> | null | undefined): number | null {
  const raw = row?.writer_target_article_words
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  const rounded = Math.round(raw)
  // Re-banded on the way through, on the same reasoning as every other reader of this column: a
  // hand-run UPDATE bypasses both the API bound and the CHECK on an older database, and copying an
  // implausible value forward would carry the defect into every future version.
  if (rounded < PLAUSIBLE_ARTICLE_WORDS.min || rounded > PLAUSIBLE_ARTICLE_WORDS.max) return null
  return rounded
}

export async function targetToCarryForward(
  client: SupabaseClient,
  params: {
    lensId: string
    /** The row being superseded, as already read by the producer — no extra query for the common case. */
    replacedVersion: Record<string, unknown> | null | undefined
  },
): Promise<number | null> {
  const fromReplaced = readTargetColumn(params.replacedVersion)
  if (fromReplaced !== null) return fromReplaced

  // Never throws: the resolver's own contract is to answer `error` rather than raise, and a failed
  // read here must not take down a lens save. No target is the honest answer in that case — the
  // alternative is inventing one, which is the behaviour this whole column exists to remove.
  const approved = await resolveApprovedLensVersion(client, params.lensId)
  if (approved.outcome !== 'definitive') return null
  return readTargetColumn(approved.version as unknown as Record<string, unknown> | null)
}
