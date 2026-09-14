import { redirect, notFound } from 'next/navigation'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
import { loadCurrentEditorialGuideline } from '@/lib/clients/client-crud'
import { loadComplianceConfig } from '@/lib/clients/compliance-config'
import { DesktopHandoffNote } from '@/components/workspace/DesktopHandoffNote'
import { OnboardingIntake } from '@/components/mission-control/OnboardingIntake'
import { OnboardingJourney } from '@/components/mission-control/OnboardingJourney'
import { resolveOnboardingBoard } from '@/lib/clients/onboarding-board'
import { deriveChapters } from '@/lib/clients/onboarding-chapter'
import { resolveCurrentChapter } from '@/lib/clients/onboarding-step-param'
import { lensReviewGateState } from '@/lib/clients/lens-review-open-findings'
import { OnboardingLearned } from '@/components/mission-control/OnboardingLearned'
import { OnboardingVoiceGuide } from '@/components/mission-control/OnboardingVoiceGuide'
import { OnboardingVerdict } from '@/components/mission-control/OnboardingVerdict'
import { OnboardingInterview } from '@/components/mission-control/OnboardingInterview'
import { OnboardingGuidelineScreen } from '@/components/mission-control/OnboardingGuidelineScreen'
import { OnboardingFirstArticle } from '@/components/mission-control/OnboardingFirstArticle'
import { deriveFindings } from '@/lib/clients/onboarding-findings'
import {
  INTERVIEW_SECTION_KEYS,
  filledInterviewSections,
  missingInterviewSections,
} from '@/lib/clients/interview-sections'
import { readGuidelinePayload } from '@/lib/clients/guideline-payload'
import type { EditorialGuidelineVersion } from '@/types/database'
import { buildLearnedSummary } from '@/lib/clients/learned-summary'
import { buildReceiptSummary } from '@/lib/clients/onboarding-receipt-summary'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { workspaceHasDefinitiveMasterLens } from '@/lib/clients/definitive-master-lens'
import { deriveWorkspaceCompletion } from '@/lib/clients/workspace-completion'
import {
  constraintsAreConfirmed,
  loadConfirmedConstraints,
  prefillFromExtraction,
  resolveWriterConstraints,
  type AppliedWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { countableLimitsFromGuideline } from '@/lib/clients/guideline-countable-limits'
import { resolveRulesReviewState } from '@/lib/clients/rules-review-state'
import { classifyEditorialGuidelineApproval } from '@/lib/brand/brand-identity'
import { assembleLensText } from '@/lib/lens/lens-assembly'
import {
  findWorkspaceMasterLensId,
  resolveApprovedLensVersion,
  type ApprovedLensResolution,
} from '@/lib/lens/approved-lens'
import {
  deriveConstraintsFromLens,
  seedTargetFromSampleAverage,
  NO_LENS_SENTINEL,
  type DerivedConstraints,
} from '@/lib/lens/writer-constraints'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import type {
  ArticleTargetState,
  WriterConstraintsState,
} from '@/components/clients/WriterConstraintsCard'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

/**
 * `/mission-control/onboard/[workspaceId]` — ENG-477: intake, then seven screens in order.
 *
 * Staff-only. One route. Nothing submitted yet → `OnboardingIntake`, about two minutes of typing
 * and one button; after that the chapter named in the URL, resolved by `deriveChapters`:
 *
 *   1 brief      `OnboardingIntake`            what the operator knows before anything runs
 *   2 learned    `OnboardingLearned`           what the reads found, said back in plain English
 *   3 interview  `OnboardingInterview`         the call, and the transcript it produces
 *   4 voice      `OnboardingVoiceGuide`        the voice guide, read and edited
 *   5 guideline  `OnboardingGuidelineScreen`   the rules and the writing limits
 *   6 verdict    `OnboardingVerdict`           the sign-off, and what it is signing off on
 *   7 article    `OnboardingFirstArticle`      go live, then hand off to the client's own chat
 *
 * ─── What this replaced ───
 *
 * ENG-421's build BOARD — one scrolling page of rows with the editors mounted under them and a
 * receipt at the end. It is deleted (`OnboardingBoard`, `OnboardingBoardEditors`,
 * `OnboardingReceipt`, `FirstTopicPicker`), because a client watching over a screen-share cannot
 * read a page that is doing eight things at once. The editors it carried are the same components
 * mounted here and in the Brand Book's chapters — not copies.
 *
 * `resolveOnboardingBoard` survives the board it was named for: the chapters and their gates are
 * derived from those same rows, so the state model outlived its first rendering.
 *
 * ─── Onboarding is done once (KD9) ───
 *
 * After screen 7 takes a workspace live, everything here has a home in the Brand Book. Nothing
 * routes a live client back to this page except the locked-workspace redirect, which by definition
 * only fires for one that is not live.
 */

type Params = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<{ locked?: string | string[]; step?: string | string[] }>
}

export default async function OnboardClientPage({ params, searchParams }: Params) {
  const { workspaceId } = await params
  // `?locked=master_lens` — appended by both locked-workspace redirects (`/w/[workspaceId]` layout,
  // `/dashboard/clients/[workspaceId]`) so this page can explain the bounce. Strict equality fails
  // closed on an array or any other value: no notice rather than a wrong one.
  const { locked, step } = await searchParams
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    redirect('/auth/login')
  }

  // Staff gate — reads `publishers.is_staff` (RLS allows self-read).
  const { data: publisher } = await supabase
    .from('publishers')
    .select('is_staff')
    .eq('id', user.id)
    .single()
  if (publisher?.is_staff !== true) {
    redirect('/dashboard')
  }

  const service = await createServiceClient()
  const { data: workspaceData } = await service
    .from('client_workspaces')
    .select('*')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .single()
  if (!workspaceData) {
    notFound()
  }
  const workspace = workspaceData as WorkspaceRow

  const [
    sampleLens,
    qaLens,
    masterLens,
    interview,
    editorialGuidelineState,
    compliance,
    guidelineApproval,
    rulesReview,
  ] = await Promise.all([
      getCurrentLensVersion(service, { workspaceId, lensType: 'sample' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'qa' }),
      getCurrentLensVersion(service, { workspaceId, lensType: 'master' }),
      getCurrentInterview(service, workspaceId),
      loadCurrentEditorialGuideline(workspaceId, service),
      loadComplianceConfig(service, workspaceId),
      // ENG-316 (R2 · U2) — read UNCONDITIONALLY, here, and exactly once.
      //
      // The guideline read this replaces sat two conditionals deep: inside `if (masterLens)` and
      // inside the writer-constraints success branch. A banner computed down there would vanish for
      // a workspace with no master-lens version yet, and for one whose constraints read failed —
      // which are precisely the half-built workspaces this banner exists to expose (AE6).
      //
      // The classifier is the SILENT read (KTD1): opening an operator page is not a generation run,
      // so it must never raise the "generating without the guideline" alert. Its result is a
      // superset of the old read, so the constraints card below consumes this same answer.
      classifyEditorialGuidelineApproval(workspaceId, service),
      // ENG-421 U4 (R15, R16) — the two review states, resolved once for the notice above the fold.
      // Never throws: its own catch answers `unknown`, which the notice renders as "we could not
      // check" rather than as either good or bad news.
      resolveRulesReviewState(service, workspaceId),
    ])

  // Master Lens Definitive lookup — Step 5 gate (R1) + stale-badge timestamp.
  //
  // Resolved through `resolveApprovedLensVersion` (R38 · ENG-256), NOT `is_current AND
  // is_definitive`: the promoted row stops being current the moment the lens is re-generated
  // (`approved-lens.ts` documents the window), so the conjunction matched zero rows for exactly
  // the workspaces it mattered to — and the Definitive badge silently blanked as though the lens
  // had never been promoted. The resolver keeps the states apart: `definitive` lights the badge
  // whether or not the promoted row is still current; `awaiting_promotion` (a master lens nobody
  // has promoted yet) is genuinely not-definitive; `error` leaves the badge dark, which is the
  // fail-closed direction for a gate, and is REPORTED (here for the lookup, below for the
  // resolution, where the same resolution feeds the `applied` provenance card — one read, one
  // belief, for both consumers).
  //
  // The lens id comes from `findWorkspaceMasterLensId` — the lens ROW, which exists independently
  // of any VERSION row. Keying on the current master version (`masterLens`) would send the badge
  // dark in the master-lens saver's own documented stranding window (three PostgREST calls, no
  // transaction: a process death after the `is_current` clear leaves a Definitive version with NO
  // current row) — exactly while generation still serves the approved voice. And it is not
  // `workspace.lens_id` either: that denormalised pointer is the pair-can-disagree read the
  // writer-constraints card below already refuses to trust.
  let masterLensDefinitiveSet = false
  let masterLensDefinitiveAt: string | null = null
  let approvedResolution: ApprovedLensResolution | null = null
  const masterLensRef = await findWorkspaceMasterLensId(service, workspaceId)
  if (!masterLensRef.ok) {
    console.error('[onboard] master lens lookup failed', { workspaceId })
    await reportOpsAlert(service, {
      kind: 'master_lens_lookup_failed',
      dedupeKey: workspaceId,
      message: `Master-lens lookup failed for workspace ${workspace.name}`,
      context: { workspaceId },
    })
  } else if (masterLensRef.lensId) {
    approvedResolution = await resolveApprovedLensVersion(service, masterLensRef.lensId)
    if (approvedResolution.outcome === 'definitive') {
      // ENG-404 — the flag must describe the version the operator is LOOKING AT, which is what its
      // prop contract in `MasterLensStep` says it does ("whether the CURRENT master version is
      // Definitive"). It used to be set from the mere EXISTENCE of a promoted version anywhere on
      // the lens, and those two readings only agree while the promoted version and the current one
      // are the same row.
      //
      // U13 made them diverge as a matter of routine: applying a lens review writes a new current
      // version that inherits `is_definitive` from the version it replaced, so a lens whose current
      // draft is unpromoted while an older version holds the flag is now an ordinary state.
      //
      // Observed on prod (andre-trungphan, 2026-08-25): v1 Definitive, v3 current. The header
      // badged v3 "Definitive" — the label that means the writer agent may publish it autonomously
      // — while the writer was in fact still reading v1. Worse, the badge HIDES the "Mark as
      // Definitive" block, so the operator could not promote v3 at all: the screen claimed the job
      // was done and removed the control that would have done it. The writer-inputs panel, 200px
      // further down the same page, was correctly showing "Not live".
      //
      // The lookup stays currency-free on purpose (the saver's stranding window can leave a
      // Definitive version with no current row); only the COMPARISON is keyed on identity.
      masterLensDefinitiveSet = masterLens?.versionId === approvedResolution.version.id
      masterLensDefinitiveAt = approvedResolution.version.created_at ?? null
    }
  }

  // ─── U9a / R32: is this workspace live, and if not, should it be? ───
  //
  // Derived here rather than threaded down from a promotion response — see
  // `WorkspaceCompletionBanner` for why every client-side route to this fact has a place to forget.
  // Uses the SCOPED, currency-free unlock predicate (R17), which is the same question the unlock
  // write asks: a version promoted and since superseded still evidences that this lens reached
  // Definitive, and unlocking is write-once.
  // A FAILED read is not "nothing is promoted" (KTD8, and the predicate's own contract says so).
  // Folding `ok: false` into `pending` renders the banner to nobody in precisely the case where the
  // page cannot rule out that this workspace is promoted-but-locked — hiding the only recovery
  // affordance behind a transient query error. It gets its own state instead.
  const scopedDefinitive = await workspaceHasDefinitiveMasterLens(service, workspaceId)
  if (!scopedDefinitive.ok) {
    console.error('[onboard] definitive-master-lens read failed', {
      workspaceId,
      error: scopedDefinitive.error,
    })
  }

  const sampleInputsUpdatedAt =
    (workspace.sample_inputs?.length ?? 0) > 0 ? workspace.updated_at : null

  // AM display name + current-user display name (Approve dialog + stale badge).
  // `onboarded_by` joins the lookup for R34: without it the derivation asks the map for a name it
  // was never given and silently renders "Live" with no attribution, which reads identically to a
  // grandfathered row that genuinely has none.
  const publisherIds = [workspace.am_user_id, user.id, workspace.onboarded_by].filter(
    (id): id is string => !!id,
  )
  const { data: publishers } = await service
    .from('publishers')
    .select('id, name, display_name')
    .in('id', publisherIds)
  const publisherMap = new Map(
    (publishers ?? []).map((p) => {
      const row = p as { id: string; name: string | null; display_name: string | null }
      return [row.id, row.display_name || row.name || 'Unknown']
    }),
  )
  const amName = workspace.am_user_id ? publisherMap.get(workspace.am_user_id) ?? null : null
  const currentUserDisplayName = publisherMap.get(user.id) ?? 'Unknown'

  // U9b / R34 + U9a / R32 — one derivation, server-side, for all four states.
  //
  // `deriveWorkspaceCompletion` is pure and takes the predicate's THREE-way result rather than a
  // boolean, so "the read failed" cannot be collapsed into "nothing is promoted" here (KTD8). It is
  // computed on the server specifically so `PipelineStepper`'s optimistic-Definitive latch cannot
  // reach it: that latch holds a belief the server has not confirmed, and a "this client is live"
  // banner must never render from one.
  const completion = deriveWorkspaceCompletion({
    onboardingStatus: workspace.onboarding_status,
    onboardedAt: workspace.onboarded_at ?? null,
    onboardedByName: workspace.onboarded_by
      ? publisherMap.get(workspace.onboarded_by) ?? null
      : null,
    definitiveMaster: scopedDefinitive,
  })

  // ENG-477 — the client-confirmation read is GONE with the card it fed.
  //
  // It loaded a record, wrapped it in a three-way shape to keep a failed read distinct from "not
  // confirmed", and raised an ops alert when it broke — all so one card could display it. That
  // card is retired (Andre, 2026-09-01: "not recorded, changes nothing, completely optional"), so
  // this had become a Supabase read and an alerting path serving nothing on screen.
  //
  // The POST route and the stored confirmations are untouched: the UI is retired, the data kept.

  // R1/R2 — the four confirmed writing constraints for the CURRENT master version.
  //
  // ─── Version-pinned, never lens-pinned (KTD5) ───
  //
  // `masterLens.versionId` is the version the operator is looking at, and the read is keyed on it.
  // "Values were confirmed for a version of this lens" must not answer a question about THIS
  // version: after a re-generate the previous version's confirmation still exists, and presenting it
  // here would tell the operator the new prose is covered when nobody has looked at it.
  //
  // ─── The pre-fill is extraction, and it stops here (R5) ───
  //
  // `deriveConstraintsFromLens` is wrong on 24 of 45 realistic lens lines, which is exactly why it
  // feeds a person rather than a prompt. Its job is to save the operator typing four numbers from
  // scratch; `suggestedFields` marks the ones it actually recovered so the card can say which are
  // worth checking hardest. Nothing downstream ever sees this — the consumers read the CONFIRMED
  // columns through `resolveWriterConstraints`, and an unconfirmed client gets house defaults.
  //
  // ─── A failed read is not "not confirmed" (KTD7) ───
  //
  // Same three-way discipline as the client confirmation above, and for a sharper reason: the card's
  // write is an unconditional UPDATE, so a failed read rendered as "not confirmed" would offer to
  // replace values a person already chose with numbers a regex guessed. `loadConfirmedConstraints`
  // never throws, so the page cannot be lost to it either.
  /**
   * ENG-317 R3 / KTD3 — the SEED, recomputed here from the sample lens already in hand.
   *
   * Server-side because the numbers live on the SAMPLE lens's payload, a row the writer-constraints
   * card has no business fetching, and because the equality that drives the provenance label must
   * be computed against the same arithmetic the 2026-08-16 backfill used — one helper, shared with
   * the migration's band, rather than a second definition in a component.
   *
   * Null-safe on every step: a workspace with no sample lens, a payload with no measured average,
   * or an average outside the plausibility band all resolve to "no seed", which renders as no
   * provenance line and no target prefill rather than an invented number (AE5).
   */
  const sampleTargetSeed: ArticleTargetState['seed'] = (() => {
    const payload = sampleLens?.jsonPayload
    if (!payload) return null
    const avgWords = seedTargetFromSampleAverage(
      typeof payload.avg_words_per_sample === 'number' ? payload.avg_words_per_sample : null,
    )
    const sampleCount = typeof payload.sample_count === 'number' ? payload.sample_count : null
    // BOTH numbers or neither: the label names a sample count, and "derived from null onboarding
    // samples" is worse than saying nothing.
    if (avgWords === null || sampleCount === null || sampleCount <= 0) return null
    return { sampleCount, avgWords }
  })()

  let writerConstraints: WriterConstraintsState = { ok: false }
  if (masterLens) {
    // `assembleLensText` THROWS `LensBudgetExceededError` for an over-budget lens document
    // (`lens-assembly.ts`), so the pre-fill cannot be computed inline the way the never-throwing
    // read below can. Unguarded it would take the whole onboarding page down over a cosmetic
    // convenience — the whole page would go down over four pre-filled numbers.
    //
    // Degrading to house defaults is the right fallback: the pre-fill only saves the operator typing
    // four numbers, and `suggestedFields: []` already means "nothing was read out of the lens", which
    // is exactly true here. `ok` stays true because the CONFIRMED read — the half that gates whether
    // a confirm action is safe to offer — is unaffected by this failure.
    let suggestionSource: DerivedConstraints | null = null
    try {
      suggestionSource = deriveConstraintsFromLens(
        assembleLensText(
          { lens_type: 'master', json_payload: masterLens.jsonPayload },
          NO_LENS_SENTINEL,
        ),
      )
    } catch (err) {
      console.error('[onboard] writer-constraints pre-fill failed', {
        workspaceId,
        versionId: masterLens.versionId,
        error: (err as Error).message,
      })
      await reportOpsAlert(service, {
        kind: 'writer_constraints_prefill_failed',
        dedupeKey: workspaceId,
        message: `Writer-constraints pre-fill failed for workspace ${workspace.name}`,
        context: { workspaceId, versionId: masterLens.versionId, error: (err as Error).message },
      })
    }

    const read = await loadConfirmedConstraints(service, masterLens.versionId)

    if (read.status === 'read_failed') {
      console.error('[onboard] writer-constraints read failed', {
        workspaceId,
        versionId: masterLens.versionId,
        error: read.error,
      })
      // Best-effort by contract — `reportOpsAlert` never throws. Deduped per workspace: a
      // persistently broken read is one row whose count climbs, not a stream.
      await reportOpsAlert(service, {
        kind: 'writer_constraints_read_failed',
        dedupeKey: workspaceId,
        message: `Writer-constraints read failed for workspace ${workspace.name}`,
        context: { workspaceId, versionId: masterLens.versionId, error: read.error },
      })
    } else {
      // §15 U9 (R4, R5, F3) — the countable limits the client stated in their OWN §15.
      //
      // Two jobs, both about the same failure: Daman Markets' §15 said 20-word sentences while
      // their confirmed constraint said 25, and `enforceConstraints` rewrote their prose to satisfy
      // 25 for weeks. The numbers PRE-FILL the card (outranking the lens regex, because this is the
      // client writing their own rule), and any remaining disagreement is shown beside the boxes.
      //
      // Best-effort and never fatal: the classifier does not throw, and a workspace with no
      // approved guideline gets null, which leaves this card exactly as it was. The read already
      // happened above (ENG-316 U2) — one read, one belief, for both the card and the banner.
      const statedLimits = guidelineApproval.guideline
        ? countableLimitsFromGuideline(guidelineApproval.guideline.markdown)
        : null

      writerConstraints = {
        ok: true,
        confirmed: read.status === 'confirmed' ? read.constraints : null,
        // ENG-477 — the third argument seeds the shortest/longest boxes from the client's OWN
        // samples, which were the two that came up blank. Their §15 still outranks it; see
        // `prefillFromExtraction`'s docblock for why a sample-measured band is evidence rather
        // than the house default that rule forbids.
        suggestion: prefillFromExtraction(
          suggestionSource,
          statedLimits,
          sampleTargetSeed?.avgWords ?? null,
        ),
        suggestedFields: suggestionSource?.derivedFields ?? [],
        statedLimits,
        // ENG-317 R1/R3 — the stored target, its seed, and whether the two still agree.
        //
        // Threaded only on this arm, which is the arm where the read WORKED. The card keys its
        // whole target surface on the presence of this prop: absent means it posts no
        // `target_article_words` at all, so a failed read can never wipe a seeded value.
        articleTarget: {
          stored: read.targetArticleWords,
          seed: sampleTargetSeed,
          derivedFromSeed:
            read.targetArticleWords !== null
            && sampleTargetSeed !== null
            && read.targetArticleWords === sampleTargetSeed.avgWords,
        },
      }
    }
  } else {
    // No master lens version yet, so there is nothing to constrain. `ok: true` with nothing
    // confirmed is the truthful answer — and the card renders nothing at all without a version id,
    // so this arm is never seen. It is NOT `ok: false`: that state means "we could not find out",
    // and we did.
    writerConstraints = {
      ok: true,
      confirmed: null,
      suggestion: prefillFromExtraction(null),
      suggestedFields: [],
    }
  }

  /**
   * WHAT THE WRITER WILL ACTUALLY USE — which is not always the version this card confirms.
   *
   * The card is pinned to the CURRENT master version (`getCurrentLensVersion`, `is_current`). The
   * writer generates from the APPROVED one (`prepareRun` → `resolveApprovedLensVersion`,
   * `is_definitive`). `approved-lens.ts`'s own header records that these are independent columns,
   * and they diverge for a live workspace whose lens has been re-generated: auto-promotion is
   * skipped once a workspace is live, so the new draft is current while the older row stays
   * definitive.
   *
   * In that window a confirmation lands on the draft while generation still reads the promoted row,
   * which has these columns NULL — so the writer correctly falls back to house limits while the
   * card would otherwise tell the operator "the writer is told these came from this publication's
   * lens". The VALUES are safe either way (the fallback is house defaults, never another version's
   * numbers); what is unsafe is the claim. So the page resolves the applied version and the card
   * states which one is in force.
   *
   * Resolving it here also gives `resolveApprovedLensVersion`'s widened select its consumer: the
   * `writer_*` columns it carries are read by `resolveWriterConstraints` on the very row the writer
   * would use, rather than re-queried and possibly disagreeing.
   *
   * `approvedResolution` is the SAME resolution the Definitive badge above rendered from — one
   * read, so the badge and this card cannot hold different beliefs about one promotion.
   */
  // NOT gated on `masterLens` (the CURRENT version row). It used to be, and the gate was a false
  // dependency: `approvedResolution` comes from the lens ROW (`findWorkspaceMasterLensId` →
  // `resolveApprovedLensVersion`, the post-#536 shape the Definitive badge above uses), which
  // exists independently of any current row. In the master-lens saver's documented stranding
  // window — a Definitive version with NO current row — the writer still serves the promoted
  // version, and a `masterLens &&` gate nulled `applied` exactly there, telling every consumer
  // "we could not find out" about the one workspace state where the answer was knowable and
  // mattered most.
  let applied: AppliedWriterConstraints | null = null
  if (approvedResolution) {
    const approved = approvedResolution
    if (approved.outcome === 'error') {
      // `error` leaves `applied` null — "we could not find out" is not "they agree", and the card
      // suppresses the provenance claim rather than asserting one on a failed read.
      //
      // But it is REPORTED, not merely absent. Every other read failure on this page raises an
      // alert, and so do the resolver's two other callers (`brand-identity` reports a brand-voice
      // failure; `orchestrator` throws a retryable error). Swallowing it here would leave a
      // persistently broken read invisible to staff while the card quietly stopped answering the
      // one question it exists to answer — the silent-failure shape the rest of this change is
      // written to remove.
      const lensId = masterLensRef.ok ? masterLensRef.lensId : null
      console.error('[onboard] approved-version read failed', {
        workspaceId,
        lensId,
      })
      await reportOpsAlert(service, {
        kind: 'approved_lens_version_read_failed',
        dedupeKey: workspaceId,
        message: `Approved-version read failed for workspace ${workspace.name}`,
        context: { workspaceId, lensId, currentVersionId: masterLens?.versionId ?? null },
      })
    } else {
      const resolved = resolveWriterConstraints(approved.version)
      applied = {
        versionId: approved.version?.id ?? null,
        confirmationCoverage: resolved.confirmationCoverage,
        // ENG-317 KTD4 — the band on the version generation actually judges against, so the
        // band-arming warning describes what would really happen rather than what the draft says.
        articleBand: resolved.articleLength ?? null,
      }
    }
  }

  const regulated = Boolean(compliance.jurisdiction || compliance.regulator)

  // There is no `instagram_handle` COLUMN — the handle has only ever been an ingest input. The most
  // recent Instagram run's `source_ref` is therefore the only record of it, and reading it back is
  // what stops the intake re-rendering blank for a client who already has one.
  const { data: lastInstagramRun } = await service
    .from('brand_kit_ingest_runs')
    .select('source_ref')
    .eq('source_type', 'instagram')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const lastInstagramHandle =
    (lastInstagramRun as { source_ref?: string | null } | null)?.source_ref ?? null

  // ─── ENG-421 U5 — the intake, for a client nothing has been typed for yet ───
  //
  // The signal is `sample_inputs`, because the intake is what writes it: a workspace with samples
  // on file has been through this screen, whatever happened to the generation afterwards. Keying on
  // the sample LENS instead would put a client whose first voice generation failed back at the
  // intake, asking them to retype three articles the system already has.
  const intakeSubmitted = (workspace.sample_inputs ?? []).length > 0
  if (!intakeSubmitted) {
    return (
      <OnboardingJourney
        workspaceName={workspace.name}
        chapters={deriveChapters({
          intakeSubmitted: false,
          board: null,
          live: false,
          hasVoiceGuide: false,
          reviewState: 'clear',
          hasGuideline: false,
          guidelineHasContent: false,
          constraintsConfirmed: false,
        })}
        current="brief"
        // The brief owns its own way forward — its Submit is what starts everything. A Next beside
        // it would be a second, weaker button pointing at a screen with nothing on it yet.
        hideNext
      >
        <OnboardingIntake
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          initialContentLanguage={workspace.content_language}
          initialContentLanguages={workspace.content_languages ?? null}
          initialWebsiteUrl={workspace.website_url ?? null}
          initialInstagramHandle={lastInstagramHandle}
          initialRegulated={regulated}
          initialJurisdiction={compliance.jurisdiction}
          approverCount={compliance.approvers.length}
        />
      </OnboardingJourney>
    )
  }

  // ─── ENG-421 U6/U7 — the build board, and the receipt it becomes ───
  //
  // Everything between the intake and go-live happens here. The board reports; it never starts
  // work, which is what makes AE2's resume free: a returning operator sees stored state, and
  // nothing re-fires on mount.
  const [board, receiptSummary] = await Promise.all([
    resolveOnboardingBoard(service, workspaceId),
    buildReceiptSummary(service, workspaceId),
  ])
  const live = isWorkspaceUnlocked(workspace.onboarding_status)

  const questionSections = readQuestionSections(interview?.interview_question_set)
  const sampleLensMarkdown =
    (sampleLens?.jsonPayload as { sample_lens_md?: string } | undefined)?.sample_lens_md ?? null
  const masterLensMarkdown = masterLens
    ? getMasterLensMarkdown({ lens_type: 'master', json_payload: masterLens.jsonPayload })
    : null

  // ENG-477 — the seven screens, and whether each one's work is finished.
  //
  // Rewritten from Andre's own walk-through of the flow. Every gate is derived here and nowhere
  // else: `deriveChapters` answers both "can this be opened" and "may we move past it", so the
  // navigation never has to decide for itself and cannot disagree with the rail.
  const reviewState = await lensReviewGateState(
    service,
    workspaceId,
    masterLens
      ? { versionId: masterLens.versionId, versionNumber: masterLens.versionNumber }
      : null,
  )

  /**
   * The guideline as prose — read once, and used for two different questions.
   *
   * The verdict RENDERS it, and `deriveChapters` gates on whether it exists at all. Reading it here,
   * above the derivation, is what lets the gate ask "is anything written in it" rather than "does a
   * version row exist" — which were the same question until a blank version let an operator reach
   * the go-live screen with no rules (ENG-477, fourth run-through).
   *
   * `readGuidelineProse` answers null when every field is empty, which is exactly the distinction
   * needed. One read, one belief: the screen cannot show text the gate thinks is absent.
   */
  const guidelineProse = readGuidelineProse(editorialGuidelineState?.currentVersion ?? null)

  /**
   * Has a person confirmed this client's writing limits?
   *
   * The rule lives in `constraintsAreConfirmed` — including the trap it exists to close: this was
   * `Boolean(applied)`, which answers a different question and left the gate permanently open.
   *
   * Asked about the CURRENT master version, which is the right one here: onboarding promotes it on
   * screen 4, so it is the version this client will run on.
   *
   * Computed once and shared with the card below, so the gate and the form cannot hold different
   * beliefs about whether the click has happened.
   */
  const constraintsConfirmed = constraintsAreConfirmed(writerConstraints)

  const chapters = deriveChapters({
    intakeSubmitted: true,
    board,
    live,
    hasVoiceGuide: Boolean(masterLens),
    reviewState,
    hasGuideline: Boolean(editorialGuidelineState?.currentVersion),
    guidelineHasContent: guidelineProse !== null,
    // The writing limits live ON the guideline screen, and that screen does not finish without them.
    constraintsConfirmed,
  })

  // ENG-477 U3 — what the machine noticed, read back from the tables that already store it.
  //
  // KD5: every finding is an EXISTING fact. This query asks only for the columns those facts come
  // from, so a finding that needed a new number would need a schema change to exist at all — which
  // is the friction that keeps the panel honest.
  const { data: ingestRuns } = await service
    .from('brand_kit_ingest_runs')
    .select('source_type, status, source_ref, item_count')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: true })

  const runRows = (ingestRuns ?? []) as Array<{
    source_type: string | null
    status: string | null
    source_ref: string | null
    item_count: number | null
  }>

  const findings = deriveFindings({
    ingestRuns: runRows,
    sampleCount: (workspace.sample_inputs ?? []).length,
    questionSections,
  })

  /**
   * ENG-477 — the short read-back that leads screen 2.
   *
   * Built from the SAME sample-lens document the screen keeps behind its disclosure, plus the
   * measured sample length and the ingest counts. One document, two renderings — a summary produced
   * from anything else would be free to disagree with the full read sitting under it.
   */
  const learnedSummary = buildLearnedSummary({
    sampleLensMarkdown,
    typicalWords: sampleTargetSeed?.avgWords ?? null,
    ingestRuns: runRows,
    sampleCount: (workspace.sample_inputs ?? []).length,
  })

  /**
   * ENG-477 — which chapter is on screen, PINNED INTO THE URL.
   *
   * Derived state says what is REACHABLE; the URL says what is being looked at. Keeping that in the
   * URL rather than component state is what lets the polling screens refresh without snapping the
   * operator back mid-task.
   *
   * ─── Why the redirect ───
   *
   * Andre, fourth run-through: *"the page automatically advances to the next screen, which is the
   * interview screen. I should only advance to screen number three once I click next on screen
   * number two."*
   *
   * With no `step` in the URL, every refresh re-answered "where should we be?" from scratch — and
   * `defaultChapter` answers "the furthest screen that can be opened". So the moment screen 2's read
   * finished, screen 3 became openable and the next poll moved the operator onto it. The screen
   * advanced because the WORK finished, taking the decision the operator was supposed to make.
   *
   * Pinning it means the question is asked ONCE, on the first landing. After that the URL carries
   * the answer and a refresh cannot change it — only Back, Next and the rail can.
   *
   * This also normalises a `?step=` naming a screen that is not open yet: the URL is corrected to
   * the screen actually being rendered, so it never describes something other than what is on
   * screen. A `redirect()` here throws, as it does everywhere in Next — nothing below it runs.
   */
  const currentChapter = resolveCurrentChapter(chapters, step)
  if (step !== currentChapter) {
    const query = new URLSearchParams({ step: currentChapter })
    // The locked notice is the only other param this page reads, and it explains why the operator
    // was bounced here. Dropping it on the redirect would silently swallow that explanation.
    if (typeof locked === 'string') query.set('locked', locked)
    redirect(`/mission-control/onboard/${workspaceId}?${query.toString()}`)
  }

  /**
   * The two documents the verdict shows alongside the voice guide.
   *
   * Both are rendered read-only there, so both are read as PROSE rather than as the editors' own
   * structures — the verdict is for reading, and the screen that owns each one is a link away.
   */
  /**
   * Which source is being read, for the progress list on screen 2.
   *
   * Straight off the board's own rows — the eight board states collapsed to the five an operator
   * needs on that screen. Derived, never a second status of our own.
   *
   * ─── `failed` is one of the five, and used to not be ───
   *
   * The collapse ran done / not_applicable / working and swept EVERYTHING ELSE into `pending`, so a
   * read that ran and failed was announced to the operator as "Not started". Found on the production
   * run-through (2026-09-02): an Instagram read failed with `private_or_unavailable`, the board had
   * `ingestFailureText`'s sentence ready — "That account is private or no longer available." — and
   * screen 2 said the read had never begun.
   *
   * That is not a wording nit. "Not started" points at "Start this read", which for a private or
   * deleted account fails again identically; the reason points at "Build without it", which is the
   * move that actually gets the client live. The board already decided both buttons belong on a
   * failed row (`retryable` AND `skippable`) — the screen just could not see the state they hung on.
   *
   * `detail` rides along for the same reason `retryable` does: the board owns the sentence, and a
   * second opinion here is how the two come to disagree.
   */
  const learnSteps = ['website', 'instagram', 'sample_lens'].map((id) => {
    const row = board.rows.find((r) => r.id === id)
    const label =
      id === 'website' ? 'Their website' : id === 'instagram' ? 'Their Instagram' : 'Their writing'
    const state =
      row?.state === 'done'
        ? ('done' as const)
        : row?.state === 'not_applicable'
          ? ('skipped' as const)
          : row?.state === 'working'
            ? ('working' as const)
            : row?.state === 'failed'
              ? ('failed' as const)
              : ('pending' as const)
    /**
     * The board's OWN verdict on whether this row can be started or skipped, carried through
     * unchanged.
     *
     * Collapsing eight board states into four screen states threw these two flags away, and that is
     * what turned a source which never started into a dead end: the board already answered
     * `retryable: true, skippable: true` for it, and the screen that replaced the board rendered no
     * button. Re-deriving them here would be a second opinion about whether an operator is stuck.
     */
    return {
      id,
      label,
      state,
      detail: row?.detail ?? null,
      retryable: row?.retryable ?? false,
      skippable: row?.skippable ?? false,
    }
  })

  /**
   * The transcript has been read and the voice guide is being built from it.
   *
   * SERVER-derived so it survives a refresh: captured answers exist and no master lens does yet.
   * The reported defect was that this state lived only in the browser — *"I refresh the page and
   * nothing happens"* — so a reload lost the fact that anything was in flight, and the screen
   * offered the transcript box again.
   */
  const capturedAnswers = (interview?.captured_answers ?? {}) as Record<string, unknown>
  /**
   * ENG-485 — keyed on the SIX SECTIONS, not on "any key at all".
   *
   * `Object.keys(...).length > 0` was true for a `captured_answers` holding only `additional_notes`
   * — which the interview PATCH path writes into this same jsonb column. That gave `building: true`
   * with no filled section, so the gap derivation below (which counts sections) stayed empty and
   * screen 3 showed the forever-spinner with nothing able to displace it: the bug this ticket
   * exists to remove, reachable through the one state its own fix did not cover. Both readings now
   * come from the same predicate, so they cannot disagree.
   */
  const transcriptBuilding = !masterLens && filledInterviewSections(capturedAnswers).length > 0

  /**
   * ENG-485 — the sections the transcript was read for and did not cover.
   *
   * `transcriptBuilding` above is true both while the chain works and after it has refused to, and
   * only the first reading had a screen. The Q&A step will not build a voice guide from an
   * interview with any empty section — it parks the run as `needs_input` naming them — so an
   * extraction that filled some but not all of the six leaves screen 3 spinning on a guide that is
   * never coming.
   *
   * Empty unless the extraction was PARTIAL. An interview with nothing captured has all six
   * missing, and the right screen for that is the transcript box.
   */
  const interviewGapSections =
    !masterLens && filledInterviewSections(capturedAnswers).length > 0
      ? missingInterviewSections(capturedAnswers)
      : []

  /**
   * The interview is complete, there is no voice guide, and nothing is building one.
   *
   * Read off the board's own `master_lens` row, which already folds the qa_lens and master_lens
   * runs into one answer: `working` means a run is in flight, `unknown` means we could not read the
   * runs at all. Anything else — queued (never enqueued), failed, or needs_input (a run that lost
   * its slot to a concurrent one and parked) — means no one is coming, and the operator needs a
   * button rather than a spinner. `unknown` deliberately does NOT count: claiming a stall we could
   * not verify would put a restart in front of work that is actually running.
   */
  const masterLensRowState = board?.rows.find((r) => r.id === 'master_lens')?.state ?? 'unknown'
  const voiceGuideStalled =
    !masterLens
    && filledInterviewSections(capturedAnswers).length === INTERVIEW_SECTION_KEYS.length
    && masterLensRowState !== 'working'
    && masterLensRowState !== 'unknown'

  const constraintLines = describeConstraints(applied)

  return (
    <OnboardingJourney
      workspaceName={workspace.name}
      chapters={chapters}
      current={currentChapter}
      // Three screens own their own way forward and must not show a second, weaker one beside it:
      // the interview's "Build their voice guide" is what advances it, the voice guide's button
      // SETTLES the document before it moves on (ENG-477 — a plain link would leave it unpromoted),
      // and the article screen's "Go live and write it" is the end of the flow.
      hideNext={
        currentChapter === 'interview' ||
        currentChapter === 'voice' ||
        currentChapter === 'article'
      }
    >
      {/* R21 — a note, not a wall. These screens stay readable on a phone; only the editing is
          better at a desk, and taking the reading away to protect the writing would be worse. */}
      <DesktopHandoffNote>
        You can read this here. Filling in a brand, editing the voice guide or confirming the rules
        is much easier on a computer — open this same page there when you are ready.
      </DesktopHandoffNote>

      {currentChapter === 'learned' && (
        <OnboardingLearned
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          sampleLensMarkdown={sampleLensMarkdown}
          summary={learnedSummary}
          findings={findings}
          complete={chapters.find((c) => c.id === 'learned')?.canAdvance ?? false}
          steps={learnSteps}
        />
      )}

      {currentChapter === 'interview' && (
        <OnboardingInterview
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          questionSections={questionSections}
          interviewId={interview?.id ?? null}
          initialAnswers={(interview?.captured_answers ?? {}) as Record<string, string>}
          hasVoiceGuide={Boolean(masterLens)}
          building={transcriptBuilding}
          gapSections={interviewGapSections}
          voiceGuideStalled={voiceGuideStalled}
        />
      )}

      {currentChapter === 'voice' && (
        <OnboardingVoiceGuide
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          lensId={masterLens?.lensId ?? null}
          versionId={masterLens?.versionId ?? null}
          versionNumber={masterLens?.versionNumber ?? null}
          markdown={masterLensMarkdown}
          isDefinitive={masterLensDefinitiveSet}
          canAdvance={chapters.find((c) => c.id === 'voice')?.canAdvance ?? false}
          blockedReason={chapters.find((c) => c.id === 'voice')?.blockedReason ?? null}
        />
      )}

      {currentChapter === 'guideline' && (
        <OnboardingGuidelineScreen
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          rulesReview={rulesReview}
          guidelineVersion={editorialGuidelineState?.currentVersion ?? null}
          currentUserDisplayName={currentUserDisplayName}
          lensId={masterLens?.lensId ?? null}
          currentVersionId={masterLens?.versionId ?? null}
          currentVersionNumber={masterLens?.versionNumber ?? null}
          writerConstraints={writerConstraints}
          applied={applied}
          constraintsConfirmed={constraintsConfirmed}
        />
      )}

      {currentChapter === 'verdict' && (
        <OnboardingVerdict
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          summary={receiptSummary}
          voiceGuideMarkdown={masterLensMarkdown}
          guidelineMarkdown={guidelineProse}
          constraintLines={constraintLines}
          blockedReason={chapters.find((c) => c.id === 'verdict')?.blockedReason ?? null}
        />
      )}

      {currentChapter === 'article' && (
        <OnboardingFirstArticle
          workspaceId={workspaceId}
          workspaceName={workspace.name}
          live={live}
        />
      )}
    </OnboardingJourney>
  )
}

/**
 * The question set's sections, or nothing.
 *
 * Tolerant on purpose: the column is jsonb and has held two shapes over its life. A malformed set
 * renders the card's empty state, which is honest — it is not a reason to fail the page.
 */
function readQuestionSections(
  set: Record<string, unknown> | null | undefined,
): Array<{ section: string; questions: string[] }> {
  const sections = (set as { sections?: unknown } | null | undefined)?.sections
  if (!Array.isArray(sections)) return []
  return sections.flatMap((entry) => {
    const row = entry as { section?: unknown; questions?: unknown }
    if (typeof row?.section !== 'string' || !Array.isArray(row.questions)) return []
    return [
      {
        section: row.section,
        questions: row.questions.filter((q): q is string => typeof q === 'string'),
      },
    ]
  })
}

/**
 * The editorial guideline as readable prose, for the verdict's read-only rendering.
 *
 * Tolerant on purpose: the payload is jsonb and has held more than one shape over its life. An
 * unreadable one yields null, which the verdict renders as "there is no editorial guideline yet" —
 * an honest sentence rather than an empty section that reads as nothing-to-say.
 */
function readGuidelineProse(version: EditorialGuidelineVersion | null): string | null {
  // Through `readGuidelinePayload`, which owns the COLUMN NAME. This read used to spell it
  // `payload` inline; the column is `json_payload`, so it answered null for every client —
  // `guidelineHasContent` was false for everyone, the verdict refused to release, and the article
  // screen never opened. ENG-477, sixth run-through: *"I AM NOT able to proceed to the next page."*
  const payload = readGuidelinePayload(version)
  if (!payload) return null

  const sections = payload.sections as unknown
  if (!sections || typeof sections !== 'object') return null

  const parts: string[] = []
  for (const [key, value] of Object.entries(sections as Record<string, unknown>)) {
    const fields = (value as { fields?: unknown })?.fields
    if (!fields || typeof fields !== 'object') continue
    for (const [fieldKey, fieldValue] of Object.entries(fields as Record<string, unknown>)) {
      const text = readFieldText(fieldValue)
      if (text) parts.push(`**${prettyKey(fieldKey || key)}**\n\n${text}`)
    }
  }

  return parts.length > 0 ? parts.join('\n\n') : null
}

/** A guideline field's text, whatever wrapper it arrived in. */
function readFieldText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(', ')
  if (value && typeof value === 'object') {
    const inner = (value as { value?: unknown }).value
    if (typeof inner === 'string') return inner.trim()
    if (Array.isArray(inner)) return inner.filter((v) => typeof v === 'string').join(', ')
  }
  return ''
}

/** `section_04.tone_style` → `Tone style`. */
function prettyKey(key: string): string {
  const last = key.split('.').pop() ?? key
  const words = last.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * The confirmed writing limits, as sentences.
 *
 * Only what is actually SET is listed. A limit rendered as "no cap" is noise on a read-only page —
 * and worse, it reads as a rule the client agreed to, when the truth is that nobody set one.
 */
function describeConstraints(applied: AppliedWriterConstraints | null): string[] {
  if (!applied) return []
  const lines: string[] = []

  const band = applied.articleBand
  if (band && (band.min !== null || band.max !== null)) {
    if (band.min !== null && band.max !== null) {
      lines.push(`Articles run ${band.min}–${band.max} words.`)
    } else if (band.max !== null) {
      lines.push(`Articles run up to ${band.max} words.`)
    } else {
      lines.push(`Articles run at least ${band.min} words.`)
    }
  }

  if (applied.confirmationCoverage) {
    lines.push(`Their writing limits were confirmed (${applied.confirmationCoverage}).`)
  }

  return lines
}
