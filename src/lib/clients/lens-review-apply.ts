/**
 * ENG-404 U13 (R22, R23, R24; KD13, KD14, KD19; KTD10) — turning accepted cards into one new
 * lens version.
 *
 * ─── One save, not one per card ───
 *
 * An operator walks the findings and decides each one; finishing applies every accepted rewrite as
 * a SINGLE edit-save. Saving per card would produce a version per finding, each briefly definitive,
 * and would leave a half-applied review behind if the operator stopped in the middle.
 *
 * ─── The staleness check is the whole safety story (KTD10) ───
 *
 * The review was computed against one specific version. If the lens has moved since — someone
 * regenerated it, an operator edited it in another tab — the accepted rewrites describe wording that
 * may no longer exist. Substituting them onto newer text would silently corrupt passages nobody
 * reviewed, so a moved lens is reported and NOTHING is written. `save_master_lens_version` also
 * enforces this at the database, under a lock; the check here is what turns it into a sentence an
 * operator can act on rather than a 409.
 *
 * ─── What it refuses before it writes anything ───
 *
 * A run that is not `completed`, one whose walk-through is already finished, and one with
 * undecided cards. All three are refusals rather than no-ops because the "nothing to apply" path
 * stamps `walkthrough_finished_at`, and that stamp LOCKS every card: a review closed while its
 * workflow was still inserting findings can never be decided or applied again.
 *
 * ─── What this does NOT touch ───
 *
 * `onboarding_status`, and promotion. The RPC carries `is_definitive` across from the replaced
 * version, so an onboarded client's writer picks the new version up immediately and an onboarding
 * client's stays a draft their AM promotes. There is no promote call on this path and no unlock
 * (R24 — the review never blocks or forces promotion), and since 2026-08-25 the RPC also carries
 * the confirmed writer constraints, so applying a review cannot drop a client to
 * HOUSE_DEFAULT_CONSTRAINTS as a side effect (KD19).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getLensReviewRun, type LensReviewFindingRow } from './lens-review-reader'
import { saveMasterLens } from './master-lens-saver'
import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import { promoteDraftAndRegen, type DraftPromotionOutcome } from './lens-draft-promotion'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

export type ApplyLensReviewResult =
  | {
      status: 'ok'
      versionId: string
      versionNumber: number
      isDefinitive: boolean
      applied: number
      /**
       * ENG-481 round 2 — on a live workspace the applied version is promoted and the rules
       * rebuilt as part of the apply; null when the workspace is not live (onboarding promotes on
       * settle). A non-`promoted` status says why the writer is still on the old voice.
       */
      promotion: DraftPromotionOutcome | null
    }
  /** Every card was rejected, or none carried a rewrite. Decisions stand; no version written. */
  | { status: 'nothing_to_apply'; applied: 0; promotion: DraftPromotionOutcome | null }
  /** The lens moved since the review ran. Nothing written; the operator re-runs the review. */
  | { status: 'lens_changed'; currentVersion: number | null }
  | { status: 'run_not_found' }
  /**
   * The run is not `completed`, so its findings are not all in yet — or it failed and there are
   * none. Nothing written, and crucially the walk-through is NOT closed.
   */
  | { status: 'run_not_finished'; runStatus: 'running' | 'failed' }
  /** Cards are still undecided. Nothing written; the operator finishes the walk-through first. */
  | { status: 'undecided_findings'; undecided: number }
  /** The walk-through was already finished. Nothing written; the earlier apply stands. */
  | { status: 'already_finished'; appliedLensVersionId: string | null }
  /** A quote the operator accepted is no longer in the lens text. Nothing written. */
  | { status: 'passage_missing'; findingId: string }
  /**
   * The accepted rewrites broke the Lens's required structure — a rewrite swallowed a heading the
   * writer pipeline depends on. Nothing written, and the missing sections are named so the operator
   * can see which card did it.
   */
  | { status: 'invalid_result'; missing: string[] }

export interface ApplyLensReviewParams {
  workspaceId: string
  runId: string
  /** From the verified session, never a request field (KTD6). */
  actorUserId: string
}

/**
 * Which findings actually change the document.
 *
 * `accepted` uses the model's wording; `accepted_edited` uses the OPERATOR's, which is the entire
 * point of that outcome — the card review is the approval (KD14), so what they typed is what the
 * client's lens will say.
 */
export function rewritesToApply(
  findings: LensReviewFindingRow[],
): Array<{ findingId: string; target: string; replacement: string }> {
  const out: Array<{ findingId: string; target: string; replacement: string }> = []
  for (const f of findings) {
    if (f.outcome !== 'accepted' && f.outcome !== 'accepted_edited') continue
    const replacement = f.outcome === 'accepted_edited' ? f.editedRewrite : f.proposedRewrite
    // A finding with no rewrite is ADVISORY-ONLY and edits nothing — an operator can accept it as
    // "noted". That is why this returns before reading the per-passage rewrites below: an advisory
    // card must stay advisory whole, never half-apply because a secondary passage carried one.
    if (!replacement) continue
    // U12 guarantees evidence[0] is the master_lens passage the finding-level rewrite replaces.
    const target = f.evidence[0]
    if (!target || target.source !== 'master_lens') continue
    out.push({ findingId: f.id, target: target.quote, replacement })

    // ENG-469 — every OTHER passage this finding nominated for change.
    //
    // Before this, only evidence[0] was ever rewritten. On Daman 2026-08-31 four of six accepted
    // findings left their second cited passage in place while the card reported `accepted`, and one
    // of those survivors still told the writer to end articles with a source list — an instruction
    // that gets the piece DISCARDED. A `self_contradiction` is DEFINED as two passages that cannot
    // both be followed, so rewriting one of them and closing the card was, by that category's own
    // definition, half a fix the operator could not see.
    //
    // Note the operator's edit (`accepted_edited`) governs evidence[0] only — that is the passage
    // the card's edit box is bound to. The secondary rewrites are the model's, shown on the card
    // before the decision, and accepted or rejected with it as one unit.
    for (const ev of f.evidence.slice(1)) {
      if (ev.source !== 'master_lens' || !ev.rewrite) continue
      out.push({ findingId: f.id, target: ev.quote, replacement: ev.rewrite })
    }
  }
  return out
}

/**
 * ─── A residue WARNING was built here and deliberately removed. Do not rebuild it. ───
 *
 * The first cut of ENG-469 also reported every `master_lens` passage an accepted finding cited but
 * did not rewrite, on the theory that those were leftovers the operator should be warned about.
 *
 * MEASURED against two real Opus 5 reviews of Daman's lens (v3 and v5, 2026-08-31) before shipping:
 * **6 of 6 such passages were correct by design.** For a `self_contradiction` the second quote is
 * the passage being CONTRADICTED — the rule the first one breaks — and it is supposed to survive
 * untouched. Three of the six were literally the fixed rules: "No sentence exceeds 20 words.", "Do
 * not write out a source list at the end…". Warning about those would have told an operator their
 * lens was inconsistent because it contained the right rule.
 *
 * A warning with a zero hit rate in its only measurement is not a safety net; it is training to
 * ignore warnings. The honest signal is the one the model already gives: a passage carries a
 * `rewrite` when it needs changing, and its absence means "fine as it is". The card states that
 * per-passage — "this one changes too" against "stays as it is" — which answers the operator's
 * actual question without asserting a problem that is not there.
 */

/**
 * Apply the rewrites to the lens markdown.
 *
 * Whitespace-tolerant matching, exactly as the evidence check uses: the quote was validated against
 * this document with newlines collapsed, so the apply has to find it the same way or an accepted
 * card would report its own passage missing. Each target is replaced ONCE — a phrase appearing
 * twice in a lens is two different passages, and rewriting both from one card would edit something
 * the operator never saw.
 */
export function applyRewrites(
  markdown: string,
  rewrites: Array<{ findingId: string; target: string; replacement: string }>,
): { markdown: string; missing: string | null } {
  // EVERY SPAN IS RESOLVED AGAINST THE ORIGINAL DOCUMENT, before a single splice, and the writes
  // then run back-to-front so an earlier offset is still valid when its turn comes.
  //
  // ENG-469 is what makes this necessary. Searching the MUTATING document let a later target match
  // text an EARLIER replacement had just inserted — and the reviewer prompt asks for precisely that
  // shape ("your rewrite should make the first agree with the second"), so a finding-level rewrite
  // routinely contains the second passage's wording verbatim. Measured on the real code: the
  // primary replacement landed, the secondary rewrite then found that fresh copy ahead of the
  // passage it was aimed at and overwrote it. The operator's approved edit was destroyed, the
  // passage that had to change was left untouched, and the apply returned `ok` — a silent
  // corruption of a client's brand document, which is worse than the half-fix ENG-469 set out to
  // repair.
  const claimed: Array<{ start: number; end: number; replacement: string }> = []
  for (const r of rewrites) {
    const occurrences = findAllFlexible(markdown, r.target)
    // Absent from the document entirely — the passage genuinely is not there. Unchanged: refuse the
    // whole apply rather than write a partial edit to a brand document.
    if (occurrences.length === 0) return { markdown, missing: r.findingId }

    // A phrase appearing twice is two different passages, so a second rewrite naming the same
    // phrase takes the next FREE occurrence. Two findings quoting one repeated line therefore still
    // edit one occurrence each, exactly as the mutating search used to.
    const free = occurrences.find(
      (o) => !claimed.some((c) => o.start < c.end && c.start < o.end),
    )

    // Every occurrence is already spoken for: this target is a passage cited TWICE by the same
    // finding, not a missing one. Drop the duplicate claim instead of refusing. Refusing bricks the
    // review — every card is already decided, so the operator's retry reproduces it forever and a
    // brand-new review run is the only way out.
    if (!free) continue

    claimed.push({ ...free, replacement: r.replacement })
  }

  let out = markdown
  for (const c of [...claimed].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, c.start) + c.replacement + out.slice(c.end)
  }
  return { markdown: out, missing: null }
}

/**
 * Locate every occurrence of `needle` in `haystack`, ignoring differences in whitespace RUNS only,
 * and return spans in the ORIGINAL string so a replacement preserves everything around it.
 *
 * A plain `indexOf` fails whenever the quote crossed a line break in the source, which is most long
 * quotes in a markdown document. Normalising the haystack instead would give an offset into the
 * normalised copy, and slicing the original at it would cut mid-word.
 */
function findAllFlexible(haystack: string, needle: string): Array<{ start: number; end: number }> {
  const target = needle.replace(/\s+/g, ' ').trim()
  if (target === '') return []

  // Map each non-space position of the normalised haystack back to its original index.
  const map: number[] = []
  let normalised = ''
  let pendingSpace = false
  for (let i = 0; i < haystack.length; i++) {
    const ch = haystack[i]
    if (/\s/.test(ch)) {
      pendingSpace = normalised.length > 0
      continue
    }
    if (pendingSpace) {
      normalised += ' '
      map.push(i) // a space maps to the start of the token that follows it
      pendingSpace = false
    }
    normalised += ch
    map.push(i)
  }

  // EVERY occurrence, in document order. `applyRewrites` needs the alternatives so a target whose
  // first match is already claimed can take the next one rather than being reported missing.
  const spans: Array<{ start: number; end: number }> = []
  for (let at = normalised.indexOf(target); at !== -1; at = normalised.indexOf(target, at + target.length)) {
    spans.push({ start: map[at], end: map[at + target.length - 1] + 1 })
  }
  return spans
}

export async function applyLensReview(
  client: SupabaseClient,
  params: ApplyLensReviewParams,
): Promise<ApplyLensReviewResult> {
  const run = await getLensReviewRun(client, params.workspaceId, params.runId)
  if (!run) return { status: 'run_not_found' }

  // ─── Three states this must refuse BEFORE the empty-rewrites branch below ───
  //
  // That branch stamps `walkthrough_finished_at`, and the card renders every finding
  // `locked={Boolean(run.walkthroughFinishedAt)}` while `recordFindingDecision` answers 409
  // `already_applied` for all of them. So closing a walk-through too early does not merely return
  // the wrong status — it makes the review permanently undecidable and un-appliable, with a new
  // review the only way out.
  //
  //   1. A run still `running` has no findings YET. It would take the empty branch, close itself,
  //      and the workflow would then insert findings nobody can ever act on. The only thing
  //      standing between an operator and that was a client-side `disabled` attribute.
  //   2. A `failed` run has no findings and never will. "Nothing to apply" reads as a clean
  //      review; it was not one.
  //   3. Undecided cards mean the operator has not finished. Applying now silently discards every
  //      card they had not reached.
  if (run.status !== 'completed') {
    return { status: 'run_not_finished', runStatus: run.status }
  }
  if (run.walkthroughFinishedAt) {
    return { status: 'already_finished', appliedLensVersionId: run.appliedLensVersionId }
  }
  const undecided = run.findings.filter((f) => !f.outcome).length
  if (undecided > 0) {
    return { status: 'undecided_findings', undecided }
  }

  const rewrites = rewritesToApply(run.findings)

  // The version the writer reads NOW, resolved BEFORE either branch acts.
  //
  // ENG-481 round 2 hoisted this above the all-rejected branch. That branch used to stamp the run
  // finished and then promote `run.lensVersionId` without checking it was still current — so a
  // save landing between the review and the walk-through closed the run forever (`already_finished`
  // on every retry) while promoting nothing. Both branches now refuse the same way, and neither
  // writes anything when the document has moved underneath the review.
  const current = await getCurrentLensVersion(client, {
    workspaceId: params.workspaceId,
    lensType: 'master',
  })
  if (!current || current.versionId !== run.lensVersionId) {
    return { status: 'lens_changed', currentVersion: current?.versionNumber ?? null }
  }

  // Record that the walk-through is finished even when nothing changes. An all-rejected review IS a
  // completed review — leaving it open would show the operator an in-progress badge forever for work
  // they finished, which is the same "forever pending" failure the stale reaper exists to prevent.
  if (rewrites.length === 0) {
    await markWalkthroughFinished(client, params.runId, null)
    // ENG-481 round 2 — an all-rejected review is the "clear" path: on a live workspace the held
    // draft it reviewed goes live now, exactly as an applied one would.
    const promotion = await promoteHeldDraftIfLive(client, {
      workspaceId: params.workspaceId,
      lensId: run.lensId,
      versionId: run.lensVersionId,
      actorUserId: params.actorUserId,
    })
    return { status: 'nothing_to_apply', applied: 0, promotion }
  }

  // Compared against the reviewed one by IDENTITY above, not by number: a regenerate produces a
  // new row, and a number comparison alone would pass if numbering restarted or if two rows
  // shared a number.
  const markdown = getMasterLensMarkdown({
    lens_type: 'master',
    json_payload: current.jsonPayload,
  })
  if (!markdown) return { status: 'lens_changed', currentVersion: current.versionNumber }

  const applied = applyRewrites(markdown, rewrites)
  if (applied.missing) return { status: 'passage_missing', findingId: applied.missing }

  const saved = await saveMasterLens(client, {
    workspaceId: params.workspaceId,
    lensId: run.lensId,
    expectedVersion: current.versionNumber,
    masterLensMd: applied.markdown,
    changedByUserId: params.actorUserId,
  })

  if (saved.status === 'stale') {
    return { status: 'lens_changed', currentVersion: saved.currentVersion }
  }
  if (saved.status === 'not_found') {
    return { status: 'lens_changed', currentVersion: null }
  }
  // The saver validates the structural skeleton the writer pipeline reads. A rewrite that ate a
  // required heading is caught HERE, before anything is written — the operator gets the section
  // names back rather than a lens that saves clean and breaks generation later.
  if (saved.status === 'validation_error') {
    return { status: 'invalid_result', missing: saved.missing }
  }

  await markWalkthroughFinished(client, params.runId, saved.versionId)

  // ENG-481 round 2 — the version the apply just inserted is the one to promote: it is the
  // current row now, and `promote_master_to_definitive` answers `stale` for anything that is not.
  const promotion = await promoteHeldDraftIfLive(client, {
    workspaceId: params.workspaceId,
    lensId: run.lensId,
    versionId: saved.versionId,
    actorUserId: params.actorUserId,
  })

  return {
    status: 'ok',
    versionId: saved.versionId,
    versionNumber: saved.versionNumber,
    isDefinitive: promotion?.status === 'promoted' ? true : saved.isDefinitive,
    applied: rewrites.length,
    promotion,
  }
}

/**
 * Live workspaces only. Onboarding workspaces promote on settle (screen 4) and go live on the
 * receipt; a review applied during onboarding must not pre-empt either.
 */
async function promoteHeldDraftIfLive(
  client: SupabaseClient,
  params: { workspaceId: string; lensId: string; versionId: string; actorUserId: string },
): Promise<DraftPromotionOutcome | null> {
  const { data } = await client
    .from('client_workspaces')
    .select('onboarding_status')
    .eq('id', params.workspaceId)
    .maybeSingle()
  const live = isWorkspaceUnlocked(
    (data as { onboarding_status?: string | null } | null)?.onboarding_status ?? null,
  )
  if (!live) return null
  return promoteDraftAndRegen(client, params)
}

async function markWalkthroughFinished(
  client: SupabaseClient,
  runId: string,
  appliedVersionId: string | null,
): Promise<void> {
  const { error } = await client
    .from('lens_review_runs')
    .update({
      walkthrough_finished_at: new Date().toISOString(),
      applied_lens_version_id: appliedVersionId,
    })
    .eq('id', runId)

  // Logged, not thrown: the new lens version is already saved and live. Failing the request here
  // would tell the operator their review did not apply when it did, and they would apply it twice.
  if (error) {
    console.error('[lens-review] could not close the walk-through', { runId, error: error.message })
  }
}
