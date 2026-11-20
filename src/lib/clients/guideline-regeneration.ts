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
import {
  asProductRulesPayload,
  carryConfirmedSharedFields,
  isDroppedFromProductRules,
  isProductBrandOrigin,
  isProductRulesPayload,
  PRODUCT_RULES_SECTION_SPEC,
  storedForProductRebuild,
} from './product-brand-rules'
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
  const { data: workspaceRow, error: workspaceErr } = await client
    .from('client_workspaces')
    .select('sample_inputs, origin')
    .eq('id', workspaceId)
    .maybeSingle()
  const workspace = workspaceRow as { sample_inputs?: unknown; origin?: unknown } | null
  const sampleInputs = workspace?.sample_inputs ?? []
  // ENG-2209 — a brand made in chat (`origin = 'chat'`) is a product brand and gets product rules;
  // a workspace made in Mission Control keeps the newsroom rules. A FAILED read must not guess:
  // rules already tagged as product rules stay product rules, and anything else stops the rebuild,
  // because guessing newsroom would give a chat brand that has not been rebuilt yet the newsroom
  // template again.
  let productBrand: boolean
  if (workspaceErr) {
    const stored = await getCurrentGuidelineVersion(client, { workspaceId }).catch(() => null)
    if (!isProductRulesPayload(stored?.json_payload)) {
      return {
        status: 'persist_error',
        message: 'The brand could not be read, so its rules were not rebuilt. Try again.',
      }
    }
    productBrand = true
  } else {
    productBrand = isProductBrandOrigin(workspace?.origin)
  }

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
    sections: productBrand ? PRODUCT_RULES_SECTION_SPEC : EDITORIAL_GUIDELINE_SECTION_SPEC,
    ...(productBrand ? { rulesTemplate: 'product' as const } : {}),
  })

  if (result.status !== 'ok') return result

  const storedPayload = (previous?.json_payload as EditorialGuidelinePayload | undefined) ?? null

  const carry = carryConfirmedResearchFields(storedPayload, result.payload)
  // ENG-2209: switching a chat brand from newsroom-template rules keeps what a person confirmed in
  // the sections both lists share (§3, §15). A field the product rules drop (§9, §17 patterns) is
  // removed below, so it is not reported as carried.
  const shared = productBrand
    ? carryConfirmedSharedFields(storedPayload, carry.payload)
    : { payload: carry.payload, carriedFields: [] as string[] }
  const carried = shared.payload
  const carriedFields = productBrand
    ? [...carry.carriedFields, ...shared.carriedFields].filter((key) => !isDroppedFromProductRules(key))
    : carry.carriedFields

  // ENG-471 — the draft is an OVERLAY on the stored document, never a replacement for it.
  //
  // Inserting `carried` directly deleted every field the draft did not cover. Harmless while the
  // stored shape matched the draft's; not harmless since the generator was slimmed around
  // 2026-08-09, after which a regeneration over a pre-08-09 guideline dropped ~100 fields on seven
  // live workspaces — and the Refresh button runs this path as its first leg. See
  // `guideline-merge.ts` for the measurement and the two rules.
  const merged = mergeGuidelineOntoStored(
    productBrand ? storedForProductRebuild(storedPayload) : storedPayload,
    carried,
  )
  const { keptFields, refusedEmptyOverwrites } = merged
  // ENG-2209 — a deliberate removal, Andre's decision rather than the ENG-471 deletion bug: a
  // product rebuild merges onto only the non-rule parts of rules still on the newsroom template
  // (`storedForProductRebuild`), drops the newsroom-only sections and fields (§4, §9, §10, §17
  // patterns) whatever brought them in, and tags the payload so every renderer reads it with the product list.
  const payload = productBrand ? asProductRulesPayload(merged.payload) : merged.payload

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
      ...(productBrand ? { rules_template: 'product' } : {}),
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
