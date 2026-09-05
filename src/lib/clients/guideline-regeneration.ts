import type { SupabaseClient } from '@supabase/supabase-js'

import { generateEditorialGuidelineDraft } from './editorial-guideline-seeder'
import { buildBrandResearchForWorkspace } from './build-brand-research'
import {
  getCurrentGuidelineVersion,
  insertGuidelineVersion,
  upsertEditorialGuideline,
} from './editorial-guideline-persistence'
import { carryConfirmedResearchFields } from './guideline-research'
import { mergeGuidelineOntoStored } from './guideline-merge'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from './editorial-guideline-schema'
import { writeAuditLog } from './audit-log'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'
import type { ValidatorTypeMismatch } from './editorial-guideline-validator'

/**
 * ENG-421 U3 (R14; KD4, KTD5) — one implementation of "seed a guideline version from a lens".
 *
 * There are now two callers: the operator pressing generate, and the lens-saved workflow that
 * regenerates after every Master Lens save. They must produce the SAME document from the same
 * inputs, and the context-gathering (sample inputs, interview row, brand research) is most of the
 * work — so it lives here once rather than being copied into the workflow, where the two would be
 * free to drift into producing different rulebooks for the same client.
 *
 * The gate stays with the callers. The route refuses without a Definitive Master Lens; the
 * workflow deliberately does NOT go through that gate, because it regenerates from the exact
 * version it was enqueued for (KTD2) — routing it through `resolveApprovedLensVersion` would
 * silently seed from an older lens than the one the operator just saved.
 */

export type RegenerateGuidelineResult =
  | {
      status: 'ok'
      guidelineId: string
      versionId: string
      versionNumber: number
      payload: EditorialGuidelinePayload
      /** Confirmed research fields carried across from the previous version (KTD5). */
      carriedFields: string[]
    }
  | { status: 'document_too_long'; tag: string; actualChars: number; maxChars: number }
  | { status: 'ai_error'; message: string }
  | {
      status: 'validation_error'
      missing: string[]
      extra: string[]
      typeMismatches: ValidatorTypeMismatch[]
    }
  | { status: 'persist_error'; message: string }

export interface RegenerateGuidelineParams {
  workspaceId: string
  /** The lens markdown to seed from. The CALLER decides which version that is. */
  masterLensMarkdown: string
  createdByUserId: string
  clientMetadata: {
    name: string
    am_user_id: string | null
    editorial_owner_name: string | null
    interview_date: string | null
    primary_beats: string[]
  }
  /**
   * KTD5. `true` for a regeneration over a live guideline a human has already corrected; `false`
   * for the first seed, where there is nothing confirmed to carry and the fresh draft is the
   * whole truth.
   */
  carryConfirmedResearch: boolean
  /**
   * What caused this regeneration. Recorded inside the audit row's `new_value`, not as the audit
   * `field`: that column carries a DB CHECK constraint, and a new label for it would be a
   * migration bought purely to distinguish two triggers of the same event.
   */
  trigger: 'operator' | 'lens_save'
}

export async function regenerateEditorialGuideline(
  client: SupabaseClient,
  params: RegenerateGuidelineParams,
): Promise<RegenerateGuidelineResult> {
  const { workspaceId, createdByUserId } = params

  // ─── Context: sample_inputs (not in the staff client's workspace select) ───
  const { data: workspaceRow } = await client
    .from('client_workspaces')
    .select('sample_inputs')
    .eq('id', workspaceId)
    .maybeSingle()
  const sampleInputs = (workspaceRow as { sample_inputs: unknown } | null)?.sample_inputs ?? []

  // ─── Context: the lens onboarding interview ───
  const { data: interviewRow } = await client
    .from('client_interviews')
    .select('transcript, captured_answers')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const interview = (interviewRow as {
    transcript: string | null
    captured_answers: Record<string, unknown> | null
  } | null) ?? { transcript: null, captured_answers: null }

  // Brand research from the scrape: the stored visual identity + provenance. `undefined` when no
  // scrape has been read yet — never a hard dependency.
  const research = await buildBrandResearchForWorkspace(client, workspaceId)

  // Read the previous version BEFORE the insert. After it, `is_current` has moved and this read
  // would return the row we are about to write — the guard-predicate trap this repo has a
  // writeup for.
  const previous = params.carryConfirmedResearch
    ? await getCurrentGuidelineVersion(client, { workspaceId })
    : null

  const result = await generateEditorialGuidelineDraft(client, {
    workspaceId,
    masterLensMarkdown: params.masterLensMarkdown,
    sampleInputs,
    lensInterview: { transcript: interview.transcript, answers: interview.captured_answers },
    clientMetadata: params.clientMetadata,
    createdByUserId,
    research,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
  })

  if (result.status !== 'ok') return result

  const storedPayload = (previous?.json_payload as EditorialGuidelinePayload | undefined) ?? null

  const { payload: carried, carriedFields } = carryConfirmedResearchFields(
    storedPayload,
    result.payload,
  )

  // ENG-471 — the draft is an OVERLAY on the stored document, never a replacement for it.
  //
  // Inserting `carried` directly deleted every field the draft did not cover. Harmless while the
  // stored shape matched the draft's; not harmless since the generator was slimmed around
  // 2026-08-09, after which a regeneration over a pre-08-09 guideline dropped ~100 fields on seven
  // live workspaces — and the Refresh button runs this path as its first leg. See
  // `guideline-merge.ts` for the measurement and the two rules.
  const { payload, keptFields, refusedEmptyOverwrites } = mergeGuidelineOntoStored(
    storedPayload,
    carried,
  )

  let guidelineId: string
  let versionRow: { id: string; version_number: number }
  try {
    const upsert = await upsertEditorialGuideline(client, { workspaceId, createdByUserId })
    guidelineId = upsert.id
    versionRow = await insertGuidelineVersion(client, {
      guidelineId,
      jsonPayload: payload as unknown as Record<string, unknown>,
      createdByUserId,
    })
  } catch (err) {
    return { status: 'persist_error', message: (err as Error).message }
  }

  await writeAuditLog(client, {
    workspaceId,
    field: 'editorial_guideline_generated',
    oldValue: null,
    newValue: {
      version_id: versionRow.id,
      version_number: versionRow.version_number,
      trigger: params.trigger,
      // Recorded so "why does my confirmed competitor list still say that" has an answer that is
      // not a guess. A carry that silently happened is indistinguishable from one that did not.
      carried_fields: carriedFields,
      // ENG-471 — the same argument for the merge. `kept_fields` is what the draft did not cover
      // and would previously have DELETED; `refused_empty_overwrites` is where it returned nothing
      // for a field that holds something. Both are counts a reader can compare against the stored
      // document, so a regeneration that quietly stopped preserving is visible in the audit trail.
      kept_fields: keptFields,
      refused_empty_overwrites: refusedEmptyOverwrites,
    },
    changedByUserId: createdByUserId,
  })

  return {
    status: 'ok',
    guidelineId,
    versionId: versionRow.id,
    versionNumber: versionRow.version_number,
    payload,
    carriedFields,
  }
}
