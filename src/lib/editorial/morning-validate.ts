import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'
import { isSocialHost } from '@/lib/net/social-hosts'

import type { MorningCandidate, MorningFootageCandidate, MorningPack } from './morning-pack'
import {
  DEFAULT_SLIDES,
  MAX_PARKED,
  MAX_REJECTED,
  MAX_SLIDES,
  MIN_SLIDES,
  SINGLE_CARD_SLIDES,
  VIDEO_FORMATS,
  type MorningPick,
  type MorningResponse,
} from './morning-prompt'
import { plainReason, plainReasonOrNull } from './plain-reason'
import { CAROUSEL_ONLY_SPRINT, MAX_BACKUPS } from './types'
import type { ItemFormat, ItemMaterial, PlanItemDraft, PlanSource } from './types'
import type { OriginatedCandidate } from './social-origin'

/**
 * ENG-532 (ENG-529 U2) — the HARD validator. What the model said, checked against what we read.
 *
 * ── Why "the schema parsed" is not enough ──
 * `morningResponseSchema` proves the answer is well-SHAPED. It cannot prove the answer is TRUE of
 * this morning: that `c7` is a story we actually have, that the URL attached to it is the one the
 * feed carried rather than a social link the model remembered, that a clip_reel has a licensed clip
 * behind it, that four picks did not arrive on a routine capped at three. Every one of those is a
 * cross-check against the pack, and every one of them has a safe direction that is NOT "reject the
 * morning": a hallucinated id is DROPPED, an unlicensed clip is DOWNGRADED, an over-long list is
 * TRUNCATED. A day with two good picks beats a failed run.
 *
 * ── What can still fail the run ──
 * Nothing here. This function always returns a plan; if every pick was dropped it returns an empty
 * one and the run reports a thin day. Failing is `morning-run.ts`'s decision, taken when the model
 * could not produce a parseable answer at all.
 *
 * ── Everything it changed, it says ──
 * `notes` is the audit trail of the validator's own edits, written to `plan.context` so a pick that
 * arrived as a reel and shipped as a carousel can be explained afterwards rather than merely
 * observed.
 *
 * PURE. No client, no clock beyond what it is given, no imports that reach Node — so the whole
 * rule set is testable against a hand-built pack.
 */

export interface ValidatedPlan {
  picks: PlanItemDraft[]
  backups: PlanItemDraft[]
  rejected: PlanItemDraft[]
  parked: PlanItemDraft[]
  thinDay: boolean
  thinDayReason: string | null
  /** Every correction this validator made, in the order it made them. */
  notes: string[]
}

/**
 * The one place a candidate becomes an item's sources.
 *
 * ⚠ The social-host check is here rather than in the prompt because a rule the model is asked to
 * follow is a rule that is followed most of the time. `SOCIAL_HOST_SUFFIXES` marks a host as LESS
 * trusted, and a candidate that somehow arrived on one — a feed that syndicates Reddit threads,
 * say — contributes NO source rather than a social one. An item with no source is visible on the
 * card; an item citing a tweet is a published lie.
 */
export function sourcesForCandidate(candidate: MorningCandidate): PlanSource[] {
  // ENG-1025 — a watch-list candidate carries every outlet behind it; each goes on the item, so the
  // card shows both and the maker researches both. Same social-host rule, per source.
  if (candidate.sources && candidate.sources.length > 0) {
    return candidate.sources
      .filter((source) => source.url && !isSocialHost(source.url))
      .map((source) => ({
        title: source.title,
        url: source.url,
        publisher: source.publisher,
        published_at: source.publishedAt,
        feed_article_id: source.url === candidate.url && isUuid(candidate.feedArticleId) ? candidate.feedArticleId : null,
        ...(source.foundBy && source.foundBy.length > 0 ? { found_by: [...source.foundBy] } : {}),
      }))
  }
  if (!candidate.url || isSocialHost(candidate.url)) return []
  return [
    {
      title: candidate.title,
      url: candidate.url,
      publisher: candidate.publisher,
      published_at: candidate.publishedAt,
      // The pack's ids come from `feed_articles.id`, which is a uuid. Anything else (a future pack
      // built from research rows) is carried as null rather than written into a uuid column.
      feed_article_id: isUuid(candidate.feedArticleId) ? candidate.feedArticleId : null,
      // ENG-1071 — a candidate with no searched sources is the feed article itself.
      ...(isUuid(candidate.feedArticleId) ? { found_by: ['feed' as const] } : {}),
    },
  ]
}

/** ENG-1025 — the card's social/news tag, "posted by", and "also trending on". */
function storyFromMaterial(candidate: MorningCandidate): Partial<ItemMaterial> {
  const originated = candidate as OriginatedCandidate
  const agreement = originated.agreement
  return {
    story_from: originated.origin === 'watch_list' ? 'watch_list' : 'feeds',
    ...(agreement
      ? {
        watch_list: {
          accounts: [...agreement.accounts].slice(0, 50),
          ...(agreement.foundThrough ? { found_through: [...agreement.foundThrough].slice(0, 50) } : {}),
          first_by: agreement.firstBy,
          top_engagement: agreement.topEngagement,
          post_url: agreement.postUrl || null,
        },
      }
      : {}),
    ...(candidate.alsoTrending?.length ? { also_trending: [...candidate.alsoTrending].slice(0, 5) } : {}),
    // ENG-1070 — carried by two websites, and the ones the owner is asked about on the card.
    ...(originated.viaWeb ? { via_web: true } : {}),
    ...(originated.pendingOutlets?.length
      ? { pending_outlets: originated.pendingOutlets.slice(0, 4).map((o) => ({ host: o.host, publisher: o.publisher, url: o.url })) }
      : {}),
  }
}

/** ENG-1070 — the risk note a two-website story carries while its sites wait for the owner. */
export function pendingOutletsNote(pending: readonly { publisher: string }[]): string {
  const names = pending.map((o) => o.publisher)
  return `Waiting for you to say whether ${names.join(' and ')} can be trusted before this is made.`
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isUuid(value: string | null): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

/**
 * Check a model response against the pack and turn it into `PlanItemDraft`s.
 *
 * The order of the passes is load-bearing:
 *   1. drop picks whose `candidate_id` is not in the pack (a hallucination cannot be repaired);
 *   2. drop picks that duplicate an earlier pick's candidate (the same story twice is one story);
 *   3. downgrade video formats that are not allowed or not backed by a licensed clip;
 *   4. truncate to the day's cap — AFTER the drops, so a dropped pick does not cost a real one;
 *   5. keep at most one video slot — after the downgrades, so a downgraded reel does not consume it;
 *   6. assign slot times in position order, utility/service picks first.
 */
export function validateMorningPlan(
  pack: MorningPack,
  response: MorningResponse,
  routine: { slot_times?: readonly string[] | null },
): ValidatedPlan {
  const notes: string[] = []
  const byId = new Map(pack.candidates.map((candidate) => [candidate.id, candidate]))
  const footageById = new Map(pack.footage.map((clip) => [clip.id, clip]))

  if (response.thin_day) {
    // A model-declared thin day is honoured, but its REJECTIONS are still kept: the card's whole
    // claim on a quiet morning is "here is what we looked at and why none of it made it".
    return {
      picks: [],
      backups: [],
      rejected: rejectionDrafts(response, byId, notes, pack.candidates),
      parked: parkedDrafts(response, byId, notes),
      thinDay: true,
      // ENG-608 — the model's sentence, with our gate and score labels translated out. Done HERE,
      // where the prose enters our data, so the plan row, the card and the notification all carry
      // the same words. The prompt is untouched: the labels stay load-bearing in `rejection_gate`.
      thinDayReason:
        plainReasonOrNull(response.thin_day_reason)
        ?? 'Nothing published in the last 48 hours cleared the bar today.',
      notes,
    }
  }

  /**
   * ENG-555 — a story the model ALSO rejected is never proposed, as a pick OR as a backup.
   *
   * `picks` and `backups` share the `seen` set, so one candidate cannot be both. `rejected` is a
   * SEPARATE array built by `rejectionDrafts`, which consults nothing — so a model that
   * contradicted itself, naming a story under a failed gate and proposing it anyway, produced both
   * rows.
   *
   * ⚠ THE PICK CASE IS THE WORSE ONE, and the first version of this guard only covered backups.
   * A backup needs a human tap to go anywhere. A PICK goes out on silence: `decideConfirmation`
   * auto-approves an unanswered card at the deadline, so a story the run itself refused on brand
   * safety could publish to a client's Instagram account while the same story sat under "Passed
   * over" saying it failed G4. The reasoning that justified the guard — raising the target is the
   * pressure that makes a model reach back into the pile — applies at least as hard to picks, which
   * were never the slot under pressure and were never checked.
   *
   * It fails CLOSED: the rejection wins. "This failed G4" and "I would publish this" are
   * contradictory claims about one story, and there is only one safe way to resolve them.
   *
   * One Map, not a Set plus a `.find`: the gate is wanted wherever membership is, and two derived
   * structures over the same array is two things to keep in step.
   */
  const rejectedGates = new Map(
    response.rejected.map((entry) => [entry.candidate_id, entry.gate] as const),
  )

  const dropContradicted = (
    entries: MorningPick[],
    kind: 'pick' | 'backup',
  ): MorningPick[] =>
    entries.filter((entry) => {
      if (!rejectedGates.has(entry.candidate_id)) return true
      notes.push(
        `dropped a ${kind} the run also rejected at ${rejectedGates.get(entry.candidate_id) ?? 'a gate'}: "${entry.headline}"`,
      )
      return false
    })

  const seen = new Set<string>()
  const picks: ResolvedPick[] = []
  for (const pick of dropContradicted(response.picks, 'pick')) {
    const resolved = resolvePick(pick, byId, footageById, pack, seen, notes, 'pick')
    if (resolved) picks.push(resolved)
  }

  const backups: ResolvedPick[] = []
  for (const backup of dropContradicted(response.backups, 'backup')) {
    const resolved = resolvePick(backup, byId, footageById, pack, seen, notes, 'backup')
    if (resolved) backups.push(resolved)
  }

  // 4. The day's cap. `pack.maxPieces` is already the weekend number on a weekend
  //    (`maxPiecesForDay`), so there is one cap here and not two that can disagree.
  const capped = picks.slice(0, pack.maxPieces)
  if (picks.length > capped.length) {
    notes.push(
      `dropped ${picks.length - capped.length} pick(s) over the day's cap of ${pack.maxPieces}`,
    )
  }

  // 5. Exactly one video slot in the whole day (playbook §2.3). Applied AFTER the downgrades so a
  //    reel that lost its licence does not still occupy the slot it was downgraded out of.
  let videoTaken = false
  for (const entry of capped) {
    if (!isVideoFormat(entry.format)) continue
    if (!videoTaken) {
      videoTaken = true
      continue
    }
    notes.push(
      `"${entry.headline}" was a second ${entry.format} — the day has one video slot, so it is a carousel`,
    )
    downgradeToCarousel(entry, 'the day already has its one video slot')
  }

  assignSlots(capped, routine.slot_times ?? [], notes)

  return {
    picks: capped.map(toDraft),
    backups: backups.slice(0, MAX_BACKUPS).map(toDraft),
    rejected: rejectionDrafts(response, byId, notes, pack.candidates),
    parked: parkedDrafts(response, byId, notes),
    thinDay: capped.length === 0,
    thinDayReason:
      capped.length === 0
        ? 'Nothing that came back this morning could be turned into a piece we would stand behind.'
        : null,
    notes,
  }
}

interface ResolvedPick {
  candidate: MorningCandidate
  /** ENG-1070 — the model's own risk flag, before a pending site forced one. */
  modelFlagged?: boolean
  headline: string
  angle: string | null
  bucket: PlanItemDraft['bucket']
  format: ItemFormat
  slideCount: number | null
  reason: string
  scores: MorningPick['scores']
  riskFlag: boolean
  riskNotes: string[]
  footage: MorningFootageCandidate | null
  footageStatus: 'none' | 'candidate' | 'unlicensed'
  slotTime: string | null
}

function isVideoFormat(format: ItemFormat): boolean {
  return (VIDEO_FORMATS as readonly string[]).includes(format)
}

function downgradeToCarousel(entry: ResolvedPick, why: string): void {
  entry.format = 'carousel'
  entry.slideCount = entry.slideCount ?? DEFAULT_SLIDES
  entry.footage = null
  entry.riskFlag = true
  entry.riskNotes.push(`Planned as a video but made as a carousel: ${why}.`)
}

/**
 * One pick, checked. Returns `null` when it cannot be salvaged — which is only ever an id we do not
 * have, or a story already taken.
 */
function resolvePick(
  pick: MorningPick,
  byId: Map<string, MorningCandidate>,
  footageById: Map<string, MorningFootageCandidate>,
  pack: MorningPack,
  seen: Set<string>,
  notes: string[],
  kind: 'pick' | 'backup',
): ResolvedPick | null {
  const candidate = byId.get(pick.candidate_id)
  if (!candidate) {
    // 1. A hallucinated id. There is no repair: we do not have the story, so we cannot source it,
    //    and proposing an unsourced headline is exactly the failure the gates exist to prevent.
    notes.push(`dropped a ${kind} naming candidate "${pick.candidate_id}", which is not in the pack`)
    return null
  }
  if (seen.has(candidate.id)) {
    notes.push(`dropped a duplicate ${kind} for candidate ${candidate.id}`)
    return null
  }
  seen.add(candidate.id)

  // ENG-999 — a story whose article we cannot open cannot be made: the scheduled run researches
  // exactly this URL and a failed pinned read ends the piece. The pack already leaves these out;
  // this is the guarantee for any pack that did not, and it DROPS rather than re-sources, because
  // the only honest substitute is another candidate the model could have picked itself.
  const unreadable = unreadableArticlePublisher(candidate.url)
  if (unreadable) {
    notes.push(
      `dropped a ${kind} sourced only from ${unreadable.name}, whose articles we cannot open: "${pick.headline.trim()}"`,
    )
    return null
  }

  const entry: ResolvedPick = {
    candidate,
    headline: pick.headline.trim(),
    angle: pick.angle?.trim() || null,
    bucket: pick.bucket,
    format: pick.format,
    slideCount: clampSlides(pick.slide_count),
    reason: pick.reason.trim(),
    scores: pick.scores,
    // ENG-1070 — a story resting on a site the owner has not yet trusted is always flagged, whatever
    // the model said, so the card says why it is waiting.
    modelFlagged: pick.risk_flag,
    riskFlag: pick.risk_flag || Boolean((candidate as OriginatedCandidate).pendingOutlets?.length),
    riskNotes: [
      ...(pick.risk_note?.trim() ? [pick.risk_note.trim()] : []),
      ...((candidate as OriginatedCandidate).pendingOutlets?.length
        ? [pendingOutletsNote((candidate as OriginatedCandidate).pendingOutlets!)]
        : []),
    ],
    footage: null,
    footageStatus: 'none',
    slotTime: null,
  }

  // 3a. A regulated workspace cannot publish ANY video: the compliance gate fails closed with
  //     `regulated_video_unsupported` at submit AND at approve. Proposing one costs a footage fetch
  //     and a compose for a piece that can never go out, so it is downgraded here rather than
  //     discovered at 13:00.
  if (isVideoFormat(entry.format) && !pack.videoAllowed) {
    notes.push(`"${entry.headline}" was a ${entry.format} on a regulated workspace — downgraded`)
    downgradeToCarousel(entry, 'video is not available for regulated workspaces')
    return entry
  }

  // 3a-bis. The client turned reels OFF. `videoAllowed` has always had BOTH a prompt sentence and a
  //     downgrade here; `preferClipReel` shipped with the sentence alone, which is the same
  //     half-wired shape the whole change was written to end — a model that proposes a reel anyway
  //     (the ladder still recommends the format, and it now has a cleared clip to name) would have
  //     it composited and published to a client who was promised "everything is made as a carousel,
  //     even where footage is available". The ask lives in the prompt; the guarantee lives here.
  if (isVideoFormat(entry.format) && !pack.preferClipReel) {
    notes.push(`"${entry.headline}" was a ${entry.format}, but this newsroom has reels switched off — downgraded`)
    downgradeToCarousel(entry, 'this newsroom has clip reels switched off')
    return entry
  }

  if (entry.format === 'clip_reel') {
    const clip = pick.footage_candidate_id ? footageById.get(pick.footage_candidate_id) : undefined
    if (!clip) {
      // 3b. A reel with no clip behind it. The playbook's hard limit is "never use a clip without a
      //     recorded licence"; a reel that names no clip has not even reached that question.
      notes.push(`"${entry.headline}" was a clip_reel with no footage candidate — downgraded`)
      downgradeToCarousel(entry, 'no licensed clip was available this morning')
      return entry
    }
    if (!clip.cleared) {
      // 3c. A clip whose account is no longer on the routine's cleared list. `unlicensed` is
      //     recorded on the item so the card can say WHY the reel became a carousel — "we have a
      //     clip" and "we may use this clip" are different facts.
      notes.push(`"${entry.headline}" named footage from an uncleared account — downgraded`)
      downgradeToCarousel(entry, 'the clip\'s account is not on the cleared-footage list')
      entry.footageStatus = 'unlicensed'
      entry.footage = clip
      return entry
    }
    entry.footage = clip
    entry.footageStatus = 'candidate'
  }

  /**
   * ENG-603 (U9) — the sprint is CAROUSEL-ONLY, and this is the catch-all that makes it true.
   *
   * ⚠ LAST among the video rules, deliberately. Every rule above downgrades for a reason specific
   * to this workspace — a regulated jurisdiction, reels switched off, no licensed clip — and each
   * says so. Those reasons are more useful than this one and some of them are PERMANENT: telling a
   * regulated client "carousels only at the moment" implies they get reels back later, which for
   * them is false.
   *
   * So the specific reasons keep their sentences, and this catches everything that survived them —
   * including a perfectly valid clip_reel with a cleared clip, which is exactly the case the sprint
   * decision is about.
   *
   * ⚠ The guarantee lives HERE, not in the prompt. `preferClipReel` shipped as a prompt sentence
   * alone, and the note on rule 3a-bis records what that cost. An instruction is a request.
   */
  if (CAROUSEL_ONLY_SPRINT && isVideoFormat(entry.format)) {
    notes.push(`"${entry.headline}" was a ${entry.format}; this newsroom is making carousels only — downgraded`)
    downgradeToCarousel(entry, 'this newsroom is making carousels only at the moment')
    // The clip is released with it: a carousel carries no footage, and leaving a candidate attached
    // would have the card offer a credit line for a clip nothing is going to use.
    entry.footage = null
    entry.footageStatus = 'none'
    return entry
  }

  /**
   * ENG-1024 — a single card is the RARE format and must say why one card is enough; the reason
   * rides on the card's "Because:" line so a client can disagree with it. One that came back with no
   * reason stays a single card and the card says so: turning it into a 5-slide carousel would ask
   * the writer to stretch a one-fact story, and refusing the answer would cost the morning its retry.
   */
  if (entry.format === 'single_card') {
    const why = pick.format_reason?.trim().slice(0, SINGLE_CARD_REASON_MAX_CHARS)
    entry.slideCount = SINGLE_CARD_SLIDES
    entry.reason = `${entry.reason} Single card: ${why || 'the plan gave no reason why one card is enough.'}`
    if (!why) notes.push(`"${entry.headline}" was a single_card with no format_reason`)
    return entry
  }

  if (entry.format === 'carousel') entry.slideCount = entry.slideCount ?? DEFAULT_SLIDES

  return entry
}

/** What of `format_reason` reaches the card; the schema accepts more so a long one never fails the answer. */
const SINGLE_CARD_REASON_MAX_CHARS = 400

/** A carousel's count, floored at {@link MIN_SLIDES} (ENG-1024). A single card is set to 2 in `resolvePick`. */
function clampSlides(raw: number | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  return Math.min(MAX_SLIDES, Math.max(MIN_SLIDES, Math.round(raw)))
}

/**
 * Slot times, in position order, SERVICE FIRST.
 *
 * §2.3: "service information that applies tomorrow is scheduled today, early", and the day's early
 * slot is the one people read on their way to work. `daily_brief` is the utility bucket, so it
 * takes the first slot; everything else keeps its proposed order behind it. A pick beyond the last
 * configured slot gets no slot time at all rather than sharing one — two pieces on one slot is a
 * double post, and the card showing "no time yet" is the honest state.
 */
function assignSlots(picks: ResolvedPick[], slotTimes: readonly string[], notes: string[]): void {
  const ordered = [...picks].sort((a, b) => bucketRank(a) - bucketRank(b))
  ordered.forEach((pick, index) => {
    pick.slotTime = slotTimes[index] ?? null
  })
  const unslotted = ordered.length - slotTimes.length
  if (unslotted > 0) {
    notes.push(
      `${unslotted} pick(s) have no slot time: the routine has ${slotTimes.length} slot(s) configured`,
    )
  }
}

/** Stable: only `daily_brief` moves, and equal ranks keep their proposed order. */
function bucketRank(pick: ResolvedPick): number {
  return pick.bucket === 'daily_brief' ? 0 : 1
}

/**
 * ENG-606 (U10) — the unverified-social path is GONE from here, and this note records why.
 *
 * U7 marked a watch-list-only candidate `origin: 'social'`, flagged it, and wrote a risk note
 * saying nobody had reported it. Every line of that was unreachable: such a candidate had to be
 * PICKED to get here, and gate G2 refused all of them in three production runs. Nothing has
 * produced `origin: 'social'` since `applySocialOrigin` stopped making them candidates, so the
 * helpers that read it were code claiming a capability the system does not have.
 *
 * The stories are still shown — they just never enter the pick pipeline. See `UnreportedStory`.
 */

function toDraft(entry: ResolvedPick): PlanItemDraft {
  return {
    headline: entry.headline,
    angle: entry.angle,
    bucket: entry.bucket,
    format: entry.format,
    slide_count: entry.slideCount,
    slot_time: entry.slotTime,
    sources: sourcesForCandidate(entry.candidate),
    reason: entry.reason,
    scores: {
      ...entry.scores,
      total:
        entry.scores.p1
        + entry.scores.p2
        + entry.scores.p3
        + entry.scores.p4
        + entry.scores.p5
        + entry.scores.p6
        + entry.scores.p7,
    },
    /**
     * ENG-601 (U7) — a story only the watch list has is FLAGGED, so a human decides.
     *
     * Andre's call: show it, mark it plainly, and switch Make off. The "off" half needs no new gate
     * — `sourcesForCandidate` already returned `[]` for the social permalink, and a sourceless item
     * cannot be published. This is the SHOWN half: a risk flag is what puts an item in front of a
     * person instead of letting the deadline pass it through.
     *
     * Worded for a client, not a system: "nobody has reported this yet" is the fact. It never says
     * the story is untrue, because we do not know that — only that no news source carries it.
     */
    risk_flag: entry.riskFlag,
    risk_note: entry.riskNotes.length > 0 ? entry.riskNotes.join(' ') : null,
    material: {
      /**
       * ENG-606 step 4 — the credit, recorded so the card can say it.
       *
       * On `material` rather than derived at render time for the reason every other sentence on
       * this screen is: it is a statement about THIS morning. A client who dismisses the lead at
       * lunchtime must not find the pick has quietly stopped saying they had it first.
       *
       * Absent unless the run actually matched a lead, so a card claims a head start only where
       * one was measured.
       */
      ...(entry.candidate.headStart ? { head_start: entry.candidate.headStart } : {}),
      ...storyFromMaterial(entry.candidate),
      // ENG-1070 — the flag is there ONLY because a site awaits the owner; answering clears it.
      ...(!entry.modelFlagged && (entry.candidate as OriginatedCandidate).pendingOutlets?.length ? { outlet_flag_only: true } : {}),
      footage: {
        status: entry.footageStatus,
        source_post_url: entry.footage?.postUrl ?? null,
        source_account: entry.footage?.account ?? null,
        credit_line: entry.footage ? `Clip: @${entry.footage.account}` : null,
        clip_url: null,
        clip_storage_path: null,
        licence_note: null,
        supplied_by: null,
        supplied_at: null,
      },
    },
    rejection_gate: null,
    rejection_reason: null,
  }
}

/**
 * The rejections, as items.
 *
 * A rejection naming an unknown candidate is dropped for the same reason a pick is: the card would
 * show a story we never had, next to a gate it never failed. The cap is applied last so real
 * rejections are not lost to phantom ones.
 */
function rejectionDrafts(
  response: MorningResponse,
  byId: Map<string, MorningCandidate>,
  notes: string[],
  candidates: readonly MorningCandidate[],
): PlanItemDraft[] {
  const drafts: PlanItemDraft[] = []
  for (const rejection of response.rejected) {
    const candidate = byId.get(rejection.candidate_id)
    if (!candidate) {
      notes.push(`dropped a rejection naming candidate "${rejection.candidate_id}", not in the pack`)
      continue
    }
    drafts.push({
      headline: candidate.title.slice(0, 500),
      angle: null,
      bucket: null,
      format: null,
      slide_count: null,
      slot_time: null,
      sources: sourcesForCandidate(candidate),
      // ENG-608 — 3 of 139 passed-over reasons on production were score dumps ("P1:0 P2:0 …").
      reason: plainReason(rejection.reason.trim()),
      scores: null,
      risk_flag: false,
      risk_note: null,
      // ENG-1025 follow-up — the watch-list tag survives a rejection. It was `{}`, so on A47 News's
      // first social-first morning two rejected watch-list stories read as ordinary feed rejections.
      material: storyFromMaterial(candidate),
      rejection_gate: rejection.gate,
      rejection_reason: plainReason(rejection.reason.trim()),
    })
  }
  // ENG-1025 follow-up — a watch-list story the model neither chose nor rejected is still recorded:
  // the client asked us to follow those accounts, and "it was considered" must not depend on the
  // model remembering to say so.
  const mentioned = new Set([
    ...response.picks.map((entry) => entry.candidate_id),
    ...response.backups.map((entry) => entry.candidate_id),
    ...response.rejected.map((entry) => entry.candidate_id),
    ...response.parked.map((entry) => entry.candidate_id),
  ])
  for (const candidate of candidates) {
    if ((candidate as OriginatedCandidate).origin !== 'watch_list' || mentioned.has(candidate.id)) continue
    drafts.push({
      headline: candidate.title.slice(0, 500),
      angle: null,
      bucket: null,
      format: null,
      slide_count: null,
      slot_time: null,
      sources: sourcesForCandidate(candidate),
      reason: UNCHOSEN_WATCH_REASON,
      scores: null,
      risk_flag: false,
      risk_note: null,
      material: storyFromMaterial(candidate),
      // Its own code, not null: the weekly review tallies a null gate as "No reason was recorded",
      // and these rows are uncapped, so on a social-first week they would top that report falsely.
      rejection_gate: UNCHOSEN_WATCH_GATE,
      rejection_reason: UNCHOSEN_WATCH_REASON,
    })
  }
  // The cap trims feed rejections only: a watch-list rejection is never the one dropped.
  const isWatch = (draft: PlanItemDraft) => (draft.material as ItemMaterial | undefined)?.story_from === 'watch_list'
  let room = Math.max(0, MAX_REJECTED - drafts.filter(isWatch).length)
  return drafts.filter((draft) => isWatch(draft) || room-- > 0)
}

/** ENG-1025 follow-up — what the card says for a watch-list story the model passed over silently. */
export const UNCHOSEN_WATCH_REASON = 'Considered this morning, but not chosen.'
/** …and the gate code it is tallied under (labelled in `today-copy.ts`). */
export const UNCHOSEN_WATCH_GATE = 'unchosen'

function parkedDrafts(
  response: MorningResponse,
  byId: Map<string, MorningCandidate>,
  notes: string[],
): PlanItemDraft[] {
  const drafts: PlanItemDraft[] = []
  for (const parked of response.parked) {
    const candidate = byId.get(parked.candidate_id)
    if (!candidate) {
      notes.push(`dropped a parked story naming candidate "${parked.candidate_id}", not in the pack`)
      continue
    }
    drafts.push({
      headline: candidate.title.slice(0, 500),
      angle: parked.target_day ? `Target day: ${parked.target_day}` : null,
      bucket: null,
      format: null,
      slide_count: null,
      slot_time: null,
      sources: sourcesForCandidate(candidate),
      reason: parked.reason.trim(),
      scores: null,
      risk_flag: false,
      risk_note: null,
      material: storyFromMaterial(candidate),
      rejection_gate: null,
      rejection_reason: null,
    })
  }
  return drafts.slice(0, MAX_PARKED)
}
