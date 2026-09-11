import type { SupabaseClient } from '@supabase/supabase-js'

import { generateMasterLensForClient } from './master-lens-generator'
import { promoteDraftAndRegen } from './lens-draft-promotion'
import { promoteMasterLens } from './master-lens-definitive'
import { regenerateEditorialGuideline } from './guideline-regeneration'
import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import {
  REONBOARDING_PARTS,
  type ReonboardingMode,
  type ReonboardingPart,
} from './reonboarding-parts'

export {
  REONBOARDING_PARTS,
  isReonboardingPart,
  type ReonboardingMode,
  type ReonboardingPart,
} from './reonboarding-parts'

/**
 * ENG-562 — re-onboarding a LIVE client that has changed direction.
 *
 * ─── What this is for ───
 *
 * A client rebrands, or moves from consumer to enterprise, or decides the voice they signed off in
 * March is not who they are any more. Until now there was nothing to do about it: onboarding runs
 * once, `applyOnboardingReceipt` stamps `onboarded_at`, and the sequence is over. The only options
 * were to live with the old voice or to start a new workspace and abandon every piece of work in
 * the old one.
 *
 * ─── Pick and choose, and "untouched" means untouched ───
 *
 * Staff tick which parts to rebuild. A part that is NOT ticked gets no write of any kind — not a
 * re-save of the same value, not a touched `updated_at`. That is the promise the confirmation
 * screen makes, and it is the reason this function branches per part rather than running one
 * "rebuild everything" path with flags: a shared path is how "leave the rules alone" quietly
 * becomes "rebuild the rules from the same lens and call it unchanged".
 *
 * The one place that promise is load-bearing in a way worth naming: {@link promoteDraftAndRegen}
 * promotes a voice draft AND rebuilds the rules from it, because on the normal save path those two
 * always belong together. Here they do not. Voice-without-rules therefore calls
 * {@link promoteMasterLens} directly and stops.
 *
 * ─── The workspace stays live the whole way through ───
 *
 * Nothing here touches `onboarding_status` or `onboarded_at`. `markMasterDefinitive` — the
 * go-live receipt's writer — is deliberately NOT called: it is a compare-and-set that only matches
 * `onboarding_status = 'onboarding'`, so a live workspace would either no-op or, worse, be walked
 * backwards through a state machine that is write-once by design. `promoteMasterLens` is the
 * promote-only half, and it is the one this uses.
 *
 * ─── Work in flight finishes on the old rules ───
 *
 * Not an aspiration — a property of how runs already work, verified before this was written.
 * `prepareRun` resolves the approved lens and guideline ONCE and pins both to the run
 * (`runs.lens_version_id`, and `runs.guideline_version_id` as of ENG-563). Every later stage —
 * angles, storyboard, writer, red-line verdict, caption — reads that pin, never a "current lens"
 * query. So a piece that started this morning finishes in this morning's voice even though this
 * function replaced it at noon, and nothing needs to be paused or cancelled to make that true.
 *
 * ─── Nothing is destroyed ───
 *
 * Voice and rules keep themselves: both write append-only version rows and the replaced version
 * stays exactly where it was, which is what U3's undo will roll back to.
 *
 * The BRAND KIT does not, and this is the sharp edge in the whole unit.
 * `brand_kits.visual_identity` is written with a plain `.update()` by
 * `storeVisualIdentityFromIngest` — overwritten in place, no version table, no history. Re-reading
 * a client's site would permanently destroy the palette, typography and logo it replaced. The
 * snapshot this function takes into `workspace_reonboardings.before_state.look` is therefore not
 * bookkeeping: it is the only surviving copy of the old brand kit, and it is taken BEFORE the
 * ingest is started rather than after, because an ingest that completes fast enough would
 * otherwise be snapshotting its own output.
 */


export interface ApplyReonboardingInput {
  workspaceId: string
  workspaceName: string
  actorUserId: string
  parts: ReonboardingPart[]
  mode: ReonboardingMode
  /** The operator's words. Required for `quick`; ignored for `interview`, where the transcript is the input. */
  directionNote: string | null
  /** Metadata the master-lens synthesis footer carries. Same shape the generate route builds. */
  clientMetadata: {
    publication_name: string
    editorial_owner_name: string | null
    interview_date: string | null
    am_name: string | null
    sample_count: number
    primary_beats: string[]
    next_refresh_due: string | null
  }
  /**
   * The account manager on the workspace row. Carried separately because the guideline regeneration
   * wants the AM's ID where the lens synthesis wants their NAME, and a promotion is refused outright
   * for a workspace with no AM (`no_am`) — the CRM will not ship a client's rules without naming
   * who owns them.
   */
  amUserId: string | null
}

/** What happened to one part. `started` is honest for the brand kit: the re-read is asynchronous. */
export type PartOutcome =
  | { part: ReonboardingPart; status: 'applied'; detail?: string }
  | { part: ReonboardingPart; status: 'started'; detail: string }
  | { part: ReonboardingPart; status: 'failed'; detail: string }

export interface ApplyReonboardingResult {
  reonboardingId: string | null
  status: 'applied' | 'partial' | 'failed'
  outcomes: PartOutcome[]
  /**
   * The brand-kit re-read the CALLER must kick, with the sources to kick it for.
   *
   * The server deliberately does not start it. `/api/brand-kits/[id]/ingest` owns the per-source
   * advisory lease, the `brand_kit_ingest_runs` rows the onboarding board reads, the Apify
   * configuration gate and the SSRF-checked website fetch — and every existing caller
   * (`OnboardingIntake`, `OnboardingBasicsStep`, `useBoardRetry`, `BrandSources`) kicks it from
   * the browser for exactly that reason. A second server-side implementation would be a second
   * lease, a second run-row convention and a second SSRF boundary.
   *
   * Null when the look was not ticked, or when there is nothing to re-read.
   */
  brandKitKick: { brandKitId: string; website: string | null; instagram: string | null } | null
}

/**
 * The state of every part BEFORE anything is written, captured in one pass.
 *
 * Read for the ticked parts only. Snapshotting an untouched part would be a read, not a write, so
 * it would not break the promise — but recording a "before" for something that has no "after"
 * invites a future reader (or a future rollback) to believe it was part of the change.
 */
async function snapshotBefore(
  client: SupabaseClient,
  workspaceId: string,
  parts: ReonboardingPart[],
): Promise<Record<string, unknown>> {
  const before: Record<string, unknown> = {}

  if (parts.includes('voice')) {
    const master = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
    before.voice = master
      ? { lens_id: master.lensId, version_id: master.versionId, version_number: master.versionNumber }
      : null
  }

  if (parts.includes('rules')) {
    const { data } = await client
      .from('editorial_guidelines')
      .select('id, editorial_guideline_versions!inner(id, version_number, is_current)')
      .eq('client_workspace_id', workspaceId)
      .is('archived_at', null)
      .maybeSingle()
    const row = data as
      | { id: string; editorial_guideline_versions: { id: string; version_number: number; is_current: boolean }[] }
      | null
    const current = row?.editorial_guideline_versions?.find((v) => v.is_current) ?? null
    before.rules = current
      ? { guideline_id: row?.id, version_id: current.id, version_number: current.version_number }
      : null
  }

  if (parts.includes('look')) {
    // The WHOLE row, not the fields this function happens to know about. `visual_identity` has
    // grown four times (watermark, colour overrides, asset sources, fonts) and a snapshot that
    // enumerates columns loses whichever one was added last — silently, and only discovered by
    // someone trying to roll back to it.
    const { data } = await client
      .from('brand_kits')
      .select('*')
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    before.look = data ?? null
  }

  return before
}

/**
 * Rebuild the ticked parts of a live client's brand, keeping every replaced version.
 *
 * Never throws for a part failure: each part reports its own outcome and the row records what
 * actually happened. A voice rebuild that fails must not take the record of the attempt with it —
 * that is how an operator ends up unable to tell "it did nothing" from "it did something and the
 * page reloaded before saying so".
 */
export async function applyReonboarding(
  client: SupabaseClient,
  input: ApplyReonboardingInput,
): Promise<ApplyReonboardingResult> {
  const { workspaceId, parts, actorUserId } = input
  const outcomes: PartOutcome[] = []
  const after: Record<string, unknown> = {}

  const before = await snapshotBefore(client, workspaceId, parts)

  // The record is written FIRST, with the before-state, and updated as parts land. Written after
  // the work it would be missing for exactly the runs that crashed halfway — the ones whose
  // before-state is the only way back.
  const { data: created } = await client
    .from('workspace_reonboardings')
    .insert({
      client_workspace_id: workspaceId,
      parts,
      mode: input.mode,
      direction_note: input.mode === 'quick' ? input.directionNote : null,
      before_state: before,
      created_by: actorUserId,
      status: 'applied',
    })
    .select('id')
    .single()
  const reonboardingId = (created as { id: string } | null)?.id ?? null

  // ─── Voice ───
  //
  // Regenerating the master lens already keeps the old one: `generateMasterLensForClient` inserts
  // a NEW version row and supersedes the in-flight draft, and it carries the writer constraints and
  // article band forward from the version it replaces (ENG-404). That carry-forward is why this
  // calls the generator rather than assembling a lens here: a client who agreed to "500-700 words,
  // no questions in the body" does not stop having agreed to it because they rebranded.
  let voiceVersionId: string | null = null
  if (parts.includes('voice')) {
    const generated = await generateMasterLensForClient(client, {
      workspaceId,
      workspaceName: input.workspaceName,
      createdByUserId: actorUserId,
      directionNote: input.mode === 'quick' ? input.directionNote : null,
      clientMetadata: input.clientMetadata,
    })

    if (generated.status !== 'ok') {
      const detail =
        generated.status === 'ai_error'
          ? generated.message
          : generated.status === 'validation_error'
            ? `the generated voice guide was missing: ${generated.missing.join(', ')}`
            : generated.status === 'no_sample_lens'
              ? 'this workspace has no sample lens to rebuild from'
              : 'this workspace has no interview lens to rebuild from'
      outcomes.push({ part: 'voice', status: 'failed', detail })
    } else {
      voiceVersionId = generated.versionId

      // Promote it, because the workspace is LIVE — a new voice that sits as an unpromoted draft
      // would leave the writer on the old one with the screen saying the direction had changed.
      //
      // Which promotion depends on whether the rules were ticked too, and this is the branch the
      // docblock warns about: `promoteDraftAndRegen` also rebuilds the guideline. Calling it for a
      // voice-only change would rewrite rules the operator explicitly left alone.
      if (parts.includes('rules')) {
        const promoted = await promoteDraftAndRegen(client, {
          workspaceId,
          lensId: generated.lensId,
          versionId: generated.versionId,
          actorUserId,
        })
        if (promoted.status === 'promoted') {
          outcomes.push({ part: 'voice', status: 'applied' })
          outcomes.push({
            part: 'rules',
            status: promoted.regenStarted ? 'started' : 'failed',
            detail: promoted.regenStarted
              ? 'the rules are being rebuilt from the new voice guide'
              : 'the rules rebuild could not be started',
          })
          after.rules = { rebuilt_from_version_id: generated.versionId }
        } else {
          outcomes.push({
            part: 'voice',
            status: 'failed',
            detail: promotionFailureDetail(promoted.status),
          })
        }
      } else {
        const promotion = await promoteMasterLens(client, {
          workspaceId,
          lensId: generated.lensId,
          targetVersionId: generated.versionId,
          changedByUserId: actorUserId,
        })
        // `already_definitive` is a SUCCESS, not a failure: it is what a retried apply returns
        // once the first one landed. Reading it as an error would tell an operator their rebuild
        // failed while the new voice was already the one in front of the writer.
        outcomes.push(
          promotion.status === 'ok' || promotion.status === 'already_definitive'
            ? { part: 'voice', status: 'applied' }
            : { part: 'voice', status: 'failed', detail: promotionFailureDetail(promotion.status) },
        )
      }

      if (outcomes.some((o) => o.part === 'voice' && o.status === 'applied')) {
        after.voice = { lens_id: generated.lensId, version_id: generated.versionId }
      }
    }
  }

  // ─── Rules, when the voice was NOT rebuilt ───
  //
  // Rebuilt from the lens that is already live. The regeneration is the same one the lens-saved
  // workflow and the operator's own generate button call, so a guideline built here is
  // indistinguishable from one built any other way.
  if (parts.includes('rules') && !parts.includes('voice')) {
    // Seeded from the APPROVED version, exactly as the operator's own generate button does —
    // `resolveApprovedLensVersion`, not `is_current`. The two diverge the moment anyone
    // regenerates a lens (the promoted row stops being current), and seeding rules from a draft
    // nobody promoted would hold the writer to a voice the client never signed off.
    const lensRef = await findWorkspaceMasterLensId(client, workspaceId)
    // A failed READ and a workspace with no lens are different facts, and saying "this client has
    // no voice guide" when the database simply did not answer would send an operator to rebuild
    // something that is already there. The resolver keeps them apart; so does this.
    if (!lensRef.ok) {
      outcomes.push({
        part: 'rules',
        status: 'failed',
        detail: 'their voice guide could not be read just now — try again in a moment',
      })
    } else if (!lensRef.lensId) {
      outcomes.push({
        part: 'rules',
        status: 'failed',
        detail: 'this workspace has no voice guide to rebuild the rules from',
      })
    } else {
      const resolution = await resolveApprovedLensVersion(client, lensRef.lensId)
      const masterLensMd = resolution.version ? getMasterLensMarkdown(resolution.version) : null
      if (!masterLensMd) {
        outcomes.push({
          part: 'rules',
          status: 'failed',
          detail:
            resolution.outcome === 'error'
              ? 'their voice guide could not be read just now — try again in a moment'
              : 'this workspace has no approved voice guide to rebuild the rules from',
        })
      } else {
        try {
          const regen = await regenerateEditorialGuideline(client, {
            workspaceId,
            masterLensMarkdown: masterLensMd,
            createdByUserId: actorUserId,
            clientMetadata: {
              name: input.workspaceName,
              am_user_id: input.amUserId,
              editorial_owner_name: input.clientMetadata.editorial_owner_name,
              interview_date: input.clientMetadata.interview_date,
              primary_beats: input.clientMetadata.primary_beats,
            },
            // TRUE for the same reason the generate route gives: this runs over a guideline a
            // human may already have corrected, and destroying a paid research pass is destroying
            // it whichever button caused it.
            carryConfirmedResearch: true,
            trigger: 'operator',
          })
          outcomes.push(
            regen.status === 'ok'
              ? { part: 'rules', status: 'applied' }
              : { part: 'rules', status: 'failed', detail: regenFailureDetail(regen) },
          )
          if (regen.status === 'ok') after.rules = { version_id: regen.versionId }
        } catch (err) {
          outcomes.push({ part: 'rules', status: 'failed', detail: (err as Error).message })
        }
      }
    }
  }

  // ─── Look ───
  //
  // Reported as `started`, never `applied`, and the word is load-bearing. The ingest is
  // asynchronous: this hands the work to Apify and the webhook writes the result minutes later.
  // Saying "applied" would have the confirmation screen claim a new palette that does not exist
  // yet, and an operator would reasonably read a still-old logo as a bug.
  let brandKitKick: ApplyReonboardingResult['brandKitKick'] = null
  if (parts.includes('look')) {
    const kit = before.look as { id?: string } | null
    if (!kit?.id) {
      outcomes.push({
        part: 'look',
        status: 'failed',
        detail: 'this workspace has no brand kit to re-read',
      })
    } else {
      // WHICH sources to read again comes from the ones already read for this kit, not from a
      // form. A re-onboarding is not the moment to ask an operator to retype a client's website:
      // the previous runs record exactly what was read, and re-reading the same sources is what
      // "read their site and Instagram again" means.
      const sources = await previousIngestSources(client, kit.id)
      if (!sources.website && !sources.instagram) {
        outcomes.push({
          part: 'look',
          status: 'failed',
          detail: 'no website or Instagram has ever been read for this client, so there is nothing to re-read',
        })
      } else {
        brandKitKick = { brandKitId: kit.id, ...sources }
        outcomes.push({
          part: 'look',
          status: 'started',
          detail: 'their site and Instagram are being read again',
        })
        after.look = { previous_kit_snapshot_taken: true, brand_kit_id: kit.id, sources }
      }
    }
  }

  // ─── Record what happened ───
  const anyFailed = outcomes.some((o) => o.status === 'failed')
  const anyLanded = outcomes.some((o) => o.status === 'applied' || o.status === 'started')
  const status: ApplyReonboardingResult['status'] = anyFailed
    ? anyLanded
      ? 'partial'
      : 'failed'
    : 'applied'

  if (reonboardingId) {
    await client
      .from('workspace_reonboardings')
      .update({
        after_state: after,
        status,
        failure_detail: anyFailed ? { failed: outcomes.filter((o) => o.status === 'failed') } : null,
      })
      .eq('id', reonboardingId)
  }

  return { reonboardingId, status, outcomes, brandKitKick }
}

/**
 * There is deliberately NO `client_workspace_audit_log` write here.
 *
 * That column's `field` carries a DB CHECK constraint over twelve fixed labels, and a
 * `workspace_reonboarded` label would be a migration bought purely to say a second time what
 * `workspace_reonboardings` already says in far more detail. The underlying writes still audit
 * themselves through their own existing labels — `definitive_transition` for the promotion,
 * `editorial_guideline_generated` for the rules — so the audit trail is not thinner than before;
 * it is the same entries it always had, with a richer record beside them. This is the same
 * reasoning `guideline-regeneration.ts` gives for putting its trigger inside `new_value`.
 */

function regenFailureDetail(
  result: Exclude<Awaited<ReturnType<typeof regenerateEditorialGuideline>>, { status: 'ok' }>,
): string {
  switch (result.status) {
    case 'ai_error':
      return result.message
    case 'persist_error':
      return result.message
    case 'document_too_long':
      return `the voice guide is ${result.actualChars} characters, over its ${result.maxChars}-character budget`
    case 'validation_error':
      return `the generated rules were missing: ${result.missing.join(', ')}`
  }
}

/**
 * The sources this kit has actually been read from, most recent first.
 *
 * `brand_kit_ingest_runs` is the record of every read ever kicked, so the newest row per source
 * type carries the exact `source_ref` that worked — a normalised Instagram handle, a website URL
 * already prefixed and validated. Re-deriving either from the workspace row would risk re-reading
 * something subtly different from what built the kit being replaced.
 */
async function previousIngestSources(
  client: SupabaseClient,
  brandKitId: string,
): Promise<{ website: string | null; instagram: string | null }> {
  const { data } = await client
    .from('brand_kit_ingest_runs')
    .select('source_type, source_ref, created_at')
    .eq('brand_kit_id', brandKitId)
    .order('created_at', { ascending: false })

  const rows = (data as { source_type: string; source_ref: string | null }[] | null) ?? []
  const newest = (type: string) => rows.find((r) => r.source_type === type)?.source_ref ?? null
  return { website: newest('website'), instagram: newest('instagram') }
}

function promotionFailureDetail(status: 'stale' | 'no_am' | 'not_found'): string {
  if (status === 'stale')
    return 'someone else saved this voice guide while the rebuild was running — nothing was changed'
  if (status === 'no_am')
    return 'this workspace has no account manager set, and a promotion has to be attributable'
  return 'the new voice guide could not be found to promote'
}
