import type { SupabaseClient } from '@supabase/supabase-js'

import { getLatestRegenRun } from './guideline-regen-runs'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'

/**
 * ENG-421 U4 (R15, R16; KTD9) — what the Rules chapter and the build board say about review.
 *
 * ─── The machinery is repurposed, not deleted ───
 *
 * The workspace-wide "editorial guideline not approved" banner and its ops alert were built when an
 * unapproved guideline meant the writer got NOTHING. ENG-404 reversed that: the writer reads the
 * latest saved guideline, approved or not. And U3 makes every Master Lens save insert a fresh
 * unapproved version — so under the old rule the banner would light permanently, for every client
 * whose operator maintains their voice, and mean nothing.
 *
 * What is still worth saying has two halves, and they are different facts:
 *
 *   - the RULEBOOK — has a human ever read these rules, and if so, was that before the current
 *     rebuild? "Regenerated, not yet reviewed — the writer is already using it" (R15).
 *   - the WRITING RULES — the countable limits. Unconfirmed means the client is on house defaults,
 *     which forbid nothing; confirmed-against-an-older-version means their real agreement is in
 *     force and the numbers may have moved (R16).
 *
 * Conflating them is what the old banner did. "Unconfirmed — running on house defaults" and
 * "confirmed against an older version" call for different actions and describe different risks.
 *
 * ─── Nothing here is a gate ───
 *
 * Every state below is advisory. The writer reads the latest saved guideline throughout, and the
 * confirmed constraints stay in force until someone changes them. This module answers "what should
 * the operator be told", never "may this proceed".
 */

export type GuidelineReviewState =
  /** No version of this rulebook has ever been reviewed by a person. The loud one. */
  | { kind: 'never_reviewed' }
  /** It is being rebuilt right now, after a voice edit. */
  | { kind: 'rebuilding' }
  /** Reviewed once, then rebuilt. The writer is already on the rebuild. */
  | { kind: 'regenerated_since_review' }
  /** The version on screen is the version a person signed off. */
  | { kind: 'reviewed_current' }
  /** There is no rulebook yet — nothing to review. */
  | { kind: 'absent' }
  /** The read failed. Says so; never guesses in either direction. */
  | { kind: 'unknown' }

export type WritingRulesReviewState =
  /** Nobody has confirmed the countable limits, so the client is on house defaults. */
  | { kind: 'unconfirmed' }
  /** Confirmed — but against an earlier version of the voice, so the numbers may have moved. */
  | { kind: 'confirmed_older_version' }
  | { kind: 'confirmed_current' }
  | { kind: 'unknown' }

export interface RulesReviewState {
  guideline: GuidelineReviewState
  writingRules: WritingRulesReviewState
}

interface GuidelineVersionFacts {
  currentVersionApproved: boolean
  everApproved: boolean
  hasCurrentVersion: boolean
}

/**
 * Resolve both notices in one pass.
 *
 * `client` must be able to read `editorial_guidelines`, `editorial_guideline_versions`,
 * `guideline_regen_runs` and `lens_versions` — a service client, or a staff session client.
 */
export async function resolveRulesReviewState(
  client: SupabaseClient,
  workspaceId: string,
): Promise<RulesReviewState> {
  const [guideline, writingRules] = await Promise.all([
    resolveGuidelineReviewState(client, workspaceId).catch((err) => {
      console.error('[rules-review] guideline state failed', {
        workspaceId,
        error: err instanceof Error ? err.message : String(err),
      })
      return { kind: 'unknown' } as GuidelineReviewState
    }),
    resolveWritingRulesReviewState(client, workspaceId).catch((err) => {
      console.error('[rules-review] writing-rules state failed', {
        workspaceId,
        error: err instanceof Error ? err.message : String(err),
      })
      return { kind: 'unknown' } as WritingRulesReviewState
    }),
  ])

  return { guideline, writingRules }
}

async function resolveGuidelineReviewState(
  client: SupabaseClient,
  workspaceId: string,
): Promise<GuidelineReviewState> {
  // A rebuild in flight outranks everything else: whatever the operator is reading is about to be
  // replaced, and calling it "reviewed" or "not yet reviewed" would both be claims about a document
  // that is mid-write.
  const run = await getLatestRegenRun(client, workspaceId)
  if (run?.status === 'running') return { kind: 'rebuilding' }

  const facts = await readGuidelineVersionFacts(client, workspaceId)
  if (!facts) return { kind: 'unknown' }
  if (!facts.hasCurrentVersion) return { kind: 'absent' }
  if (facts.currentVersionApproved) return { kind: 'reviewed_current' }
  return facts.everApproved ? { kind: 'regenerated_since_review' } : { kind: 'never_reviewed' }
}

async function readGuidelineVersionFacts(
  client: SupabaseClient,
  workspaceId: string,
): Promise<GuidelineVersionFacts | null> {
  const parent = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (parent.error) return null
  const guidelineId = (parent.data as { id?: string } | null)?.id
  if (!guidelineId) {
    return { hasCurrentVersion: false, currentVersionApproved: false, everApproved: false }
  }

  const [current, approved] = await Promise.all([
    client
      .from('editorial_guideline_versions')
      .select('id, is_approved')
      .eq('editorial_guideline_id', guidelineId)
      .eq('is_current', true)
      .maybeSingle(),
    client
      .from('editorial_guideline_versions')
      .select('id')
      .eq('editorial_guideline_id', guidelineId)
      .eq('is_approved', true)
      .limit(1)
      .maybeSingle(),
  ])

  if (current.error || approved.error) return null

  const currentRow = current.data as { is_approved?: boolean } | null
  return {
    hasCurrentVersion: currentRow != null,
    currentVersionApproved: currentRow?.is_approved === true,
    everApproved: approved.data != null,
  }
}

/**
 * The countable limits, and whether the agreement on file is about the voice in force.
 *
 * "Confirmed against an older version" is a real and common state under U3: the operator edits
 * their voice, the workflow promotes and rebuilds, and the attestation still sits on the version
 * they confirmed last week. Nothing is broken — the confirmed numbers stay in force — but the
 * suggestion beside them has moved, and re-confirming is one click on refreshed numbers (R16).
 */
async function resolveWritingRulesReviewState(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WritingRulesReviewState> {
  const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
  if (!lensRef.ok) return { kind: 'unknown' }
  if (!lensRef.lensId) return { kind: 'unconfirmed' }

  const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
  if (resolution.outcome === 'error') return { kind: 'unknown' }
  if (resolution.outcome !== 'definitive' && resolution.outcome !== 'newest_current') {
    return { kind: 'unconfirmed' }
  }

  const inForce = resolution.version as unknown as Record<string, unknown>
  if (inForce.writer_constraints_confirmed_at == null) return { kind: 'unconfirmed' }

  const current = await client
    .from('lens_versions')
    .select('id')
    .eq('lens_id', lensRef.lensId)
    .eq('is_current', true)
    .maybeSingle()

  if (current.error) return { kind: 'unknown' }
  const currentId = (current.data as { id?: string } | null)?.id
  // No current row is not a disagreement — say nothing rather than invent staleness.
  if (!currentId) return { kind: 'confirmed_current' }

  return currentId === inForce.id
    ? { kind: 'confirmed_current' }
    : { kind: 'confirmed_older_version' }
}
