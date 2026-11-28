import { z } from 'zod'

import { AUDIENCE_LABEL_MAX_CHARS, AUDIENCE_REGIONS } from './brand-audience'
import { TREND_SCAN_CENTS } from '@/lib/usage/prices'

/**
 * ENG-531 (ENG-529 U1) — the daily editorial routine's vocabulary, in one pure module.
 *
 * ── Why this file has exactly one import ──
 * Seven other units read these names: the morning run (U2), the card (U3), the execution and
 * deadline sweep (U4/U6), the setup interview (U7), the weekly review (U8). Some of those live in
 * cron routes, some in React components, and the tool registry's static import graph is bundled for
 * a runtime with NO Node.js modules. A single `node:*` edge reaching this file would break a deploy
 * that `tsc --noEmit` and `vitest` both call green (see `workflow-safe-registry.test.ts`). So: zod
 * and nothing else, ever. No Supabase client, no `@/lib/...` import, no `fs`, no `Date` helpers from
 * elsewhere.
 *
 * ── What is authoritative here and what is not ──
 * The DATABASE is authoritative for the status enums — every one of them is a CHECK constraint in
 * `20260905_01_editorial_routines.sql`. These const arrays exist so TypeScript, the card's dropdowns
 * and the morning run's structured-output schema all read the SAME list, rather than three
 * hand-typed copies that drift. If you add a value here you must add it to the migration in the
 * same change, or the write fails at 23514 with a message nobody reads.
 *
 * `daily_plan_events.event_type` is the deliberate exception: it has no CHECK, because later units
 * add event kinds and a migration per new kind of thing that can happen to a plan is a bad trade.
 * {@link PLAN_EVENT_TYPES} is therefore the vocabulary's only written-down form, and
 * {@link planEventTypeSchema} accepts an unlisted string rather than refusing it.
 */

// ─── The tables this unit owns ───────────────────────────────────────────────────────────────────

/**
 * Every table created by `20260905_01_editorial_routines.sql`.
 *
 * Written down because the RLS posture on all six is identical and must STAY identical: one SELECT
 * policy for creator-or-staff, no write policy, and `REVOKE ALL … FROM anon, authenticated` on top
 * (RLS does not police TRUNCATE). `__tests__/migration-source.test.ts` walks this list against the
 * migration text, so a seventh table added to the file without its policy fails a test rather than
 * shipping a client-readable audit trail.
 */
export const EDITORIAL_TABLES = [
  'editorial_routines',
  'daily_plans',
  'daily_plan_items',
  'daily_plan_events',
  'editorial_routine_runs',
  'editorial_weekly_reviews',
  'editorial_routine_events',
] as const
export type EditorialTable = (typeof EDITORIAL_TABLES)[number]

/**
 * ENG-560 — what can appear in `editorial_routine_events.event_type`.
 *
 * The column has no CHECK, deliberately (see the migration header), so THIS is the vocabulary. A
 * value written that is not in this list will store fine and render as nothing, which is the cost
 * of the choice and the reason the list is here rather than in a comment.
 *
 * `routine_created` carries no `field`: the whole row is new, and one event per column would be
 * twenty lines of "was nothing, now is 08:30" the first time a client ever saves.
 */
export const ROUTINE_EVENT_TYPES = [
  'routine_created',
  'setting_changed',
  'routine_reset',
] as const
export type RoutineEventType = (typeof ROUTINE_EVENT_TYPES)[number]

/**
 * Who changed a setting.
 *
 * No `silence` member, unlike `EVENT_ACTOR_KINDS`. The 11:00 sweep confirms plans; it never edits a
 * routine's settings. Offering the value would invite a write that claims something impossible.
 */
export const ROUTINE_EVENT_ACTOR_KINDS = ['human', 'system'] as const
export type RoutineEventActorKind = (typeof ROUTINE_EVENT_ACTOR_KINDS)[number]

/**
 * The routine's jsonb columns that are MERGED on write rather than replaced.
 *
 * ⚠ Every other jsonb/array column is REPLACED WHOLESALE — `cleared_footage_accounts` above all,
 * which is the §8 licence record. That asymmetry is deliberate (removing a lapsed permission has to
 * be expressible) and it is why `routine-history.ts` diffs these two per key and the rest whole.
 *
 * Lives here rather than in `routine-store.ts` because two modules now depend on the same fact, and
 * a second copy would let the writer and the history disagree about what a merge is.
 */
export const MERGED_JSONB_COLUMNS = ['format_preferences', 'off_limits'] as const
export type MergedJsonbColumn = (typeof MERGED_JSONB_COLUMNS)[number]

// ─── Status enums ────────────────────────────────────────────────────────────────────────────────

/**
 * A routine's own lifecycle.
 *
 * `paused` is §7's first cheap protection: it makes "I'm away this week" and "I did not open the
 * card" different states, which matters because the second one PUBLISHES and the first one must not.
 * `archived` is terminal — a routine is never un-archived, a new one is made.
 */
export const ROUTINE_STATUSES = ['active', 'paused', 'archived'] as const
export type RoutineStatus = (typeof ROUTINE_STATUSES)[number]
export const routineStatusSchema = z.enum(ROUTINE_STATUSES)

/**
 * A day's plan.
 *
 * `empty` and `failed` are NOT the same outcome and must never be collapsed: `empty` is a thin day,
 * which the playbook calls a real result ("a routine that must fill three slots daily will
 * eventually pad"), while `failed` means the morning run broke and nobody was told what today's
 * plan was. The card says something different for each.
 */
export const PLAN_STATUSES = [
  'planning',
  'proposed',
  'confirmed',
  'executing',
  'completed',
  'cancelled',
  'empty',
  'failed',
] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]
export const planStatusSchema = z.enum(PLAN_STATUSES)

/**
 * Plan statuses from which nothing further happens. Cancellation and the sweeps skip these.
 *
 * Derived here rather than retyped at each call site: `cancelUnexecutedItems` builds its PostgREST
 * `not.in` list from this array, so a ninth status added above cannot be silently omitted from the
 * predicate that decides whether a day can still be stopped.
 */
export const TERMINAL_PLAN_STATUSES: readonly PlanStatus[] = Object.freeze([
  'completed',
  'cancelled',
  'empty',
  'failed',
])

/**
 * Backups the card offers per day — ENG-555, raised from 2.
 *
 * Andre, 2026-09-07: "for swap content, we need at least 5 swap content. the current one is way to
 * few." Five is a TARGET, never a floor: a backup is drawn only from stories that cleared gates
 * G1-G6, so a day with three safe stories offers three and says so. Filling to five out of the
 * rejected pile would offer a client a story the run itself refused.
 *
 * Lives here rather than in `morning-prompt.ts` because the CARD needs the same number to say "only
 * 3 cleared the bar today", and a display copy of a number the pipeline enforces is the shape that
 * ends up telling a client one thing while the run does another.
 */
export const MAX_BACKUPS = 5

/** Which list on the card an item sits in. */
export const ITEM_KINDS = ['pick', 'backup', 'rejected', 'parked'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]
export const itemKindSchema = z.enum(ITEM_KINDS)

/**
 * The client's answer to one pick. NULL — not a fourth value — means "not answered", and
 * confirmation treats it as `keep`, because §8a's whole argument is that the default is ACTION.
 */
export const ITEM_DECISIONS = ['keep', 'swap', 'drop'] as const
export type ItemDecision = (typeof ITEM_DECISIONS)[number]
export const itemDecisionSchema = z.enum(ITEM_DECISIONS)

/**
 * How far a piece has got.
 *
 * `held` is the one that carries product meaning rather than progress: a piece is held when it was
 * effective but must not go out unattended (a risk flag on a silence confirm, or the silence cap),
 * and the client is TOLD it was held. It is not a failure and it is not a cancellation — a human
 * can still take it forward.
 */
export const ITEM_EXECUTION_STATUSES = [
  'pending',
  'held',
  'queued',
  'making',
  'made',
  'scheduled',
  'publishing',
  'published',
  'failed',
  'cancelled',
] as const
export type ItemExecutionStatus = (typeof ITEM_EXECUTION_STATUSES)[number]
export const itemExecutionStatusSchema = z.enum(ITEM_EXECUTION_STATUSES)

/** Execution states from which nothing further happens. The sweep skips these; so does cancellation. */
export const TERMINAL_EXECUTION_STATUSES: readonly ItemExecutionStatus[] = Object.freeze([
  'published',
  'failed',
  'cancelled',
])

/**
 * Execution states in which an EXTERNAL EFFECT IS ALREADY OUT and its outcome is not ours to decide.
 *
 * Just `publishing` today. A piece in that state has been handed to Post for Me: the row was claimed
 * by `try_claim_post_upload` and `createPost` may already have been called, so the post may be live
 * on the client's account this second. Recording it as `cancelled` would be a FALSE RECORD — the
 * card would say the piece was stopped while their followers were looking at it — and it would also
 * strand the submission, because settlement only ever looks at `publishing` rows.
 *
 * Not terminal: it is going somewhere, and `runPublishSettlement` is what finishes it. That is the
 * whole distinction — "nothing more will happen" versus "something is already happening and only the
 * provider can say what".
 */
export const IN_FLIGHT_EXECUTION_STATUSES: readonly ItemExecutionStatus[] = Object.freeze([
  'publishing',
])

/**
 * The states a pause, an archive or a drop may NOT move an item out of.
 *
 * ONE list, derived from the two above rather than retyped, because a state added to either must
 * reach the predicate that decides whether a day can still be stopped. `cancelUnexecutedItems`
 * builds its PostgREST `not.in` from exactly this.
 */
export const UNCANCELLABLE_EXECUTION_STATUSES: readonly ItemExecutionStatus[] = Object.freeze([
  ...TERMINAL_EXECUTION_STATUSES,
  ...IN_FLIGHT_EXECUTION_STATUSES,
])

/** The playbook's four content buckets. */
export const ITEM_BUCKETS = ['daily_brief', 'gcc_hustle', 'global_footprint', 'local_flavor'] as const
export type ItemBucket = (typeof ITEM_BUCKETS)[number]
export const itemBucketSchema = z.enum(ITEM_BUCKETS)

/**
 * The formats a pick may be planned as.
 *
 * Format is a DECISION the plan records, not a setting and not the model's mood: a plan that said
 * `clip_reel` and delivered a carousel is a silent failure of D12's whole premise, which is why
 * `format_delivered` is stored beside it rather than assumed equal.
 */
export const ITEM_FORMATS = ['carousel', 'single_card', 'clip_reel', 'video_brief'] as const

/**
 * ENG-603 (ENG-594 U9) — this sprint makes the routine CAROUSEL-ONLY.
 *
 * Andre, 2026-09-10: *"we'll focus on carousel output only. Even if they put in any preferences for
 * reels, it would just be for show."*
 *
 * ⚠ A GATE, NOT A REMOVAL. Nothing is deleted: `clip_reel` and `video_brief` stay in
 * {@link ITEM_FORMATS}, the schema still parses them, the compositor and the footage pipeline are
 * untouched, and a client can still set and see their reel preference. Reels return by flipping
 * this to `false`.
 *
 * Deliberately ONE constant rather than a condition spelled at each site. The formats are compared
 * in the prompt's ladder, the validator's downgrade chain, the card's copy and `format_delivered`;
 * a gate written four times is a gate that disagrees with itself the day a fifth site appears —
 * which this repo has already been bitten by once on a format comparison.
 */
export const CAROUSEL_ONLY_SPRINT = true

/**
 * ENG-1033 / ENG-1032 — whether the morning offers reposted video reels at all. The morning model's
 * own prompt and validator still treat every video format as gated (`CAROUSEL_ONLY_SPRINT`): the
 * reposted videos are chosen by their own step (`morning-videos.ts`), so the carousel prompt is
 * unchanged.
 */
export function clipReelsEnabled(): boolean {
  // ENG-1032 — OPT-IN until the card can approve a finished video (ENG-1039): a video nobody can
  // approve is money spent with no way forward. `NEXT_PUBLIC_` so the setup screen (a client
  // component) reads the same switch as the morning run; it is fixed at build time.
  return process.env.NEXT_PUBLIC_CLIP_REELS_ON === '1'
}

/** The formats that gate closes off. Named so a reader can find every site that cares. */
export const GATED_VIDEO_FORMATS = ['clip_reel', 'video_brief'] as const

/**
 * ENG-1030 — the formats whose FINISHED piece a person must approve before it may publish. Keeping
 * the story is not enough, under either routine setting. Every video format: a reposted clip reel
 * and a produced video alike.
 */
export const WATCH_BEFORE_PUBLISH_FORMATS = ['clip_reel', 'video_brief'] as const

export function needsFinishedVideoApproval(format: string | null | undefined): boolean {
  return (WATCH_BEFORE_PUBLISH_FORMATS as readonly string[]).includes(format ?? '')
}
export type ItemFormat = (typeof ITEM_FORMATS)[number]
export const itemFormatSchema = z.enum(ITEM_FORMATS)

/** Who caused an event. `silence` is its own actor and must never be folded into `system`. */
export const EVENT_ACTOR_KINDS = ['human', 'system', 'silence'] as const
export type EventActorKind = (typeof EVENT_ACTOR_KINDS)[number]
export const eventActorKindSchema = z.enum(EVENT_ACTOR_KINDS)

/** How a plan's decisions were locked in. */
export const CONFIRMATION_KINDS = ['human', 'silence'] as const
export type ConfirmationKind = (typeof CONFIRMATION_KINDS)[number]
export const confirmationKindSchema = z.enum(CONFIRMATION_KINDS)

/** What a routine's cron was doing. One row per run in `editorial_routine_runs`. */
export const ROUTINE_RUN_KINDS = [
  'morning',
  'execution',
  'deadline_sweep',
  'publish',
  'weekly_review',
  /** ENG-1072 — a refresh of today's card. */
  'refresh',
] as const
export type RoutineRunKind = (typeof ROUTINE_RUN_KINDS)[number]
export const routineRunKindSchema = z.enum(ROUTINE_RUN_KINDS)

export const ROUTINE_RUN_STATUSES = ['running', 'succeeded', 'failed', 'skipped'] as const
export type RoutineRunStatus = (typeof ROUTINE_RUN_STATUSES)[number]
export const routineRunStatusSchema = z.enum(ROUTINE_RUN_STATUSES)

/**
 * The event vocabulary. Written down here because the column has no CHECK — see the file docblock.
 * `planEventTypeSchema` accepts any non-empty string so a later unit can add a kind without a
 * migration; this list is what the card and the weekly review know how to render.
 */
export const PLAN_EVENT_TYPES = [
  'proposed',
  /** A thin day: the morning run ran and found nothing worth proposing. NOT a failure. */
  'empty',
  /** The morning run itself broke, or the reaper found it stuck in `planning`. */
  'failed',
  'decision_set',
  'confirmed_human',
  'confirmed_silence',
  'held',
  'execution_queued',
  /** ENG-534: the execution sweep started making this piece (an agent turn, or the compositor). */
  'making',
  'made',
  /**
   * ENG-534: the piece was made in a DIFFERENT format from the one the plan proposed, and the swap
   * is recorded rather than silent. Today that is only `clip_reel` → `carousel` when the compositor
   * could not use the footage; the payload carries the stage and the reason in plain words.
   */
  'format_fallback',
  /**
   * ENG-552 item 5: the piece is the RIGHT SHAPE but a different length from the one the plan asked
   * for — a carousel of five where six was requested.
   *
   * Deliberately not a `format_mismatch`, which FAILS the item. A rendered carousel one slide short
   * is work that is basically fine, and destroying it would be a worse answer than the divergence
   * it punishes. Andre's call, 2026-09-07: record it, do not fail it.
   *
   * A separate event type rather than a payload flag on `format_fallback`, because that one means
   * "we made a different KIND of thing" and its notification tells a client their reel became a
   * carousel. This one changes nothing a client needs to act on.
   */
  'slide_count_divergence',
  'format_mismatch',
  /**
   * ENG-534: `content_outputs.review_status` was stamped `approved` from the decision ALREADY on
   * the plan row (a human tap, or the 11:00 silence deadline). The payload records which, and
   * whether the piece was auto-approved — this is the audit trail for the D5 reversal.
   */
  'approved_from_plan',
  /** ENG-1039 — a person watched the FINISHED video and approved it (the only way a video posts). */
  'video_approved',
  /** ENG-1039 — that approval was taken back before the video posted. */
  'video_approval_withdrawn',
  /** ENG-1862 — a person took back a story's approval before it posted; it waits for a person again. */
  'approval_taken_back',
  /** ENG-1039 — a person asked for a new headline, a new trim or a different clip. */
  'video_change_requested',
  /**
   * ENG-635: Today stop withdrew a plan stamp on `content_outputs.review_status`
   * (`approved` → `draft`). Same CAS + audit posture as `approved_from_plan`. Not written when a
   * later Library Approve owns the row, or when the piece had already left (`published`).
   */
  'withdrawn_from_plan',
  /** ENG-534: the agent turn or the compositor failed, or the reaper found the piece stuck. */
  'execution_failed',
  'scheduled',
  /** ENG-534: handed to the publisher at its slot time; settlement decides published vs failed. */
  'publish_dispatched',
  'published',
  'publish_failed',
  /**
   * ENG-534: a submission has been in flight far longer than it should be. Observed, not failed.
   *
   * ⚠ Written ONLY when the client has been told. `publish-settlement.ts` reads its own presence as
   * the "already notified" marker, so a second writer using this type for something else would
   * silence the notice it exists to send.
   */
  'publish_stalled',
  /** ENG-534: a piece was returned to `made` because nothing was ever actually submitted. */
  'publish_reset',
  /** ENG-534: every effective piece on the plan reached a terminal state. */
  'completed',
  'cancelled',
  'footage_supplied',
  'paused',
  'resumed',
  /** ENG-1072 — a refresh of today's card ran; `payload.counted` says whether it used up an owner refresh. */
  'refreshed',
  /** ENG-1131 — a pick failed on an unreadable source and a backup now waits for Approve in its place. */
  'replacement_proposed',
  /** ENG-1712 — a person looked at a piece held at its slot for a check and said it can post. */
  'hold_released',
  /** ENG-137 — an operator moved this item's slot from the queue. */
  'rescheduled',
] as const
export type KnownPlanEventType = (typeof PLAN_EVENT_TYPES)[number]
export type PlanEventType = KnownPlanEventType | (string & {})
export const planEventTypeSchema = z.string().min(1).max(64)

/**
 * The reasons a piece is held rather than queued. Stored in `held_reason`, shown on the card.
 *
 * ── `held` is not `failed` ──
 * Every reason here describes a piece that is FINE and is waiting for a person. The card says so,
 * and a human can still take it forward from the workspace. A reason that means "this piece is
 * broken" belongs in `failure_reason`, not here — see {@link FAILURE_REASONS}.
 *
 * ⚠ THE SINGLE LIST. `daily_plan_items.held_reason` has no CHECK constraint (checked on staging
 * and production, 2 Oct 2026), so nothing in the database will refuse a code that is not written
 * down here. Every code needs its words in `HELD_REASON_COPY`
 * (`src/lib/editorial/held-reason-copy.ts`), which is typed `Record<HeldReason, …>` — a code added
 * here without them does not compile.
 */
export const HELD_REASONS = {
  /** §7's narrowing: the agent flagged a risk and nobody answered, so it does not go out unread. */
  riskFlaggedOnSilence: 'risk_flagged_on_silence',
  /**
   * ENG-1070 — the story rests on a website the owner has not yet said they trust. Held on ANY
   * confirmation, human or silence, until they answer the question on the card (Andre, 6 Oct).
   */
  outletTrustPending: 'outlet_trust_pending',
  /**
   * ENG-1072 — a story a refresh of today's card brought in. It waits for a person's Approve and is
   * never approved by silence, the deadline or any sweep (Andre, 6 Oct 2026). Held, not pending, so
   * no confirmation path reads it.
   */
  refreshAwaitingApproval: 'refresh_awaiting_approval',
  /** §7's hard daily cap: silence may not publish more than the routine's `silence_cap`. */
  silenceCap: 'silence_cap',
  /**
   * ENG-534. A produced video brief is a hand-off, not a generation: nothing in this system makes
   * one unattended, so the plan writes the brief onto the item and waits for a person.
   */
  videoBriefForHuman: 'video_brief_for_human',
  /** ENG-534. The slot came round and the workspace has no connected Instagram account. */
  noConnection: 'no_connection',
  /**
   * ENG-534. A regulated client's piece needs an INDEPENDENT human approver through the compliance
   * gate. The routine never waives that: the recorded plan decision authorises publishing, not
   * compliance approval, so the piece stops here and the client is told it is waiting.
   */
  complianceApprovalRequired: 'compliance_approval_required',
  /** ENG-534. The routine's `publish_enabled` is off — pieces are made but nothing goes out. */
  publishingDisabled: 'publishing_disabled',
  /**
   * ENG-615. One slide was refused by the image model (or failed to render) and was drawn with the
   * brand template instead. The piece is FINE and shippable, but nobody has seen the mixed-look
   * carousel — the routine confirmed the story before it was made — so an unattended publish stops
   * here for a person to look. An operator publishing from the workspace has seen it and is not
   * gated.
   */
  templateFallbackNeedsReview: 'template_fallback_needs_review',
  /**
   * ENG-712 — a slide's words sit too close to its edge (`text_outside_safe_area`).
   *
   * ENG-1005: this and the six below are the other slide checks that hold an unattended routine
   * publish. Before ENG-1005 they all wrote `template_fallback_needs_review`, so the card sent the
   * reviewer looking for a template slide that was not there. See {@link PUBLISH_REVIEW_HOLDS}.
   */
  textNearEdgeNeedsReview: 'text_near_edge_needs_review',
  /** ENG-889 — a painted photo of a person with no real photo behind it. */
  paintedPersonNeedsReview: 'painted_person_needs_review',
  /** ENG-2231 — an image edit drew a person who could pass for a real individual. */
  editedPersonDrawn: 'edited_person_drawn',
  /** ENG-2231 — an image edit touched a person in a real photo (their face changed, or was put back). */
  editedRealFaceChanged: 'edited_real_face_changed',
  /** ENG-2231 — an edited post could not be checked for a drawn person. */
  editedPersonUnchecked: 'edited_person_unchecked',
  /** ENG-889 — a slide meant to be painted artwork that looks like a real photograph. */
  paintedArtworkLooksLikePhoto: 'painted_artwork_looks_like_photo',
  /** ENG-889 — the words painted on a slide are not its copy. */
  paintedWordsMismatch: 'painted_words_mismatch',
  /** ENG-889 — a slide came out text-only where the style shows a picture. */
  textOnlySlideNeedsReview: 'text_only_slide_needs_review',
  /** ENG-889 — the painted words could not be checked against the copy. */
  wordCheckUnavailable: 'word_check_unavailable',
  /** ENG-889 — words painted on a slide run off its edge. */
  paintedWordsCut: 'painted_words_cut',
  /** ENG-1346 — a slide repainted as an illustration shipped with its picture unchecked for a photo look. */
  paintedPictureUnchecked: 'painted_picture_unchecked',
  /** ENG-2292 — a drawing shipped in a carousel of photos (its photo-style picture failed its checks). */
  drawnInPhotoCarousel: 'drawn_in_photo_carousel',
  /** ENG-1501 — two slides show the same picture, still so after the repeat repaint. */
  paintedPictureRepeated: 'painted_picture_repeated',
  /** ENG-1804 — words on a painted cover sit on a ground too close to their own colour. */
  coverWordsHardToRead: 'cover_words_hard_to_read',
  /** ENG-2036 — words on another painted slide, still so after its one repaint. */
  slideWordsHardToRead: 'slide_words_hard_to_read',
  /** ENG-2376 — the logo sits on words of a slide's copy, and no clear place was found for it. */
  logoOverWords: 'logo_over_words',
  /** ENG-2440 — the logo sits on the brand's product a slide shows, and no clear place was found for it. */
  logoOverProduct: 'logo_over_product',
  /** ENG-2330 — a painted slide is about one of the brand's products that no saved photo shows: it shows no product. */
  brandProductNotShown: 'brand_product_not_shown',
  /** ENG-2337 — a slide's words are in a script the template cannot draw. */
  slideScriptNotDrawn: 'slide_script_not_drawn',
  /** ENG-2413 — a template slide's second line of text was too long for its box and ends on "…". */
  secondaryLineShortened: 'secondary_line_shortened',
  /** ENG-2430 — a template cover's headline did not fit even whole at the readable minimum and was drawn cut. */
  coverHeadlineCut: 'cover_headline_cut',
  /**
   * ENG-1893 — a slide shows a still from the piece's own video of the person it names, but the face
   * could not be confirmed (another person in the frame, or no name read): a person checks it first.
   */
  sourceVideoFrameNeedsCheck: 'source_video_frame_needs_check',
  /** ENG-2385 — a slide that mentions an event shows a portrait of its person, not a photo of that event: a person checks it. */
  portraitNotEventPhoto: 'portrait_not_event_photo',
  /** ENG-2402 — a slide's photo is of the person only by a short form of their name on its page: a person checks it is them. */
  shortNameNeedsCheck: 'short_name_needs_check',
  /** ENG-2444 — a slide naming no event shows a portrait only its own page names, nothing in it confirming who: a person checks it. */
  pagePortraitNeedsCheck: 'page_portrait_needs_check',
  /**
   * ENG-893. The client's own copy (their storytelling / opinion draft) makes a claim no source
   * supports. It is kept, and flagged on the slide; the routine never approves or publishes it on its
   * own, so it waits here for a person to check the claim and approve it.
   */
  ownCopyClaimsNeedReview: 'own_copy_claims_need_review',
  /**
   * ENG-534. The connected-account lookup matched MORE than one row. "We could not tell" is not
   * "not connected", and an unattended publisher must not guess which account a client meant.
   */
  connectionAmbiguous: 'connection_ambiguous',
  /** ENG-859. An article's cover / in-body pictures were still being made when its slot came. */
  picturesPending: 'pictures_pending',
  /**
   * ENG-892. The piece's own checks failed (a client lesson broken, a standing rule broken, a slide
   * failed QA), so the plan did not approve it. Not broken — waiting for a person to look.
   */
  checksNeedReview: 'checks_need_review',
  /**
   * ENG-987. A figure on a slide or in the caption is not in the piece's sources (or the operator's
   * own words), and the one automatic rewrite did not remove it. Never published unattended.
   */
  inventedNumbers: 'invented_numbers',
  /**
   * ENG-989. The piece still breaks one of the client's lessons after the automatic rewrites (the
   * lesson check's record is `flagged` for a lesson still active). Never published unattended.
   */
  lessonReview: 'lesson_review',
  /**
   * ENG-2344. The caption still has a blank nobody filled in ("[stem names]"). Never published unattended.
   * Looking at it does not fill it in, so it is not a {@link PUBLISH_REVIEW_HOLDS} hold and Today offers no
   * "Looks right — post it": a person finishes the caption and publishes the piece.
   */
  captionHasBlank: 'caption_has_blank',
  /**
   * ENG-1007. The routine is set NOT to post without approval (`deadline_silence_action = 'hold'`)
   * and nobody approved the day by the deadline, so the pick is held instead of approved for them.
   */
  noApproval: 'no_approval',
  /**
   * ENG-991. The scheduled run's research found nothing published inside its window, and a
   * scheduled run never widens to older coverage, so no piece was made. A person can pick another
   * story; nothing old went out dressed as today's news.
   */
  nothingNew: 'nothing_new',
  /**
   * ENG-1030 / ENG-1039. A video is held unless a PERSON approved the finished video — under both
   * routine settings, at any confirmation, even when the story pick was kept (Andre, 5 Oct 2026).
   * Answered by "Approve video" on the card, which releases it to its slot.
   */
  videoNotWatched: 'video_not_watched',
  /**
   * ENG-1144. The workspace's client account has no usage left this week, so the piece was not
   * made. The sweep looks again about once an hour and sends it back to the queue as soon as usage
   * is back (extra usage added, or the weekly reset); if its slot passes first, it is closed instead
   * of being made late.
   */
  clientOutOfUsage: 'client_out_of_usage',
  /**
   * ENG-1292. The piece's agent task could not be started and waits for a person
   * (`needs_reconciliation`, with an ops alert and a Mission Control exception). The sweep never
   * re-dispatches it (that once blocked a client's morning for 4 days); a person resolves the task.
   */
  agentTaskNeedsAttention: 'agent_task_needs_attention',
  /**
   * ENG-1862. A person took back this story's approval ("Take back approval"). The finished piece is
   * kept and waits for a person: "Looks right — post it" on the card, or Approve in the Library.
   */
  approvalTakenBack: 'approval_taken_back',
} as const
export type HeldReason = (typeof HELD_REASONS)[keyof typeof HELD_REASONS]

/**
 * ENG-1005 — the held reasons the publisher returns AS its refusal code, one per problem, so the
 * routine's publish sweep writes the publisher's own reason onto the plan row instead of mapping
 * several problems onto one. `publish-dispatch.ts` holds every code in this list with that same
 * reason. A new "hold this for a person" check in `publish-headless.ts` adds one entry to
 * `HELD_REASONS`, one here, and its words in `held-reason-copy.ts` (tsc refuses it without them).
 */
export const PUBLISH_REVIEW_HOLDS = [
  HELD_REASONS.templateFallbackNeedsReview,
  HELD_REASONS.textNearEdgeNeedsReview,
  HELD_REASONS.paintedPersonNeedsReview,
  HELD_REASONS.editedPersonDrawn,
  HELD_REASONS.editedRealFaceChanged,
  HELD_REASONS.editedPersonUnchecked,
  HELD_REASONS.paintedArtworkLooksLikePhoto,
  HELD_REASONS.paintedWordsMismatch,
  HELD_REASONS.textOnlySlideNeedsReview,
  HELD_REASONS.wordCheckUnavailable,
  HELD_REASONS.paintedWordsCut,
  HELD_REASONS.paintedPictureUnchecked,
  HELD_REASONS.drawnInPhotoCarousel,
  HELD_REASONS.paintedPictureRepeated,
  HELD_REASONS.coverWordsHardToRead,
  HELD_REASONS.slideWordsHardToRead,
  HELD_REASONS.logoOverWords,
  HELD_REASONS.logoOverProduct,
  HELD_REASONS.brandProductNotShown,
  HELD_REASONS.slideScriptNotDrawn,
  HELD_REASONS.secondaryLineShortened,
  HELD_REASONS.coverHeadlineCut,
  HELD_REASONS.sourceVideoFrameNeedsCheck,
  HELD_REASONS.portraitNotEventPhoto,
  HELD_REASONS.shortNameNeedsCheck,
  HELD_REASONS.pagePortraitNeedsCheck,
  HELD_REASONS.inventedNumbers,
  HELD_REASONS.lessonReview,
] as const
export type PublishReviewHold = (typeof PUBLISH_REVIEW_HOLDS)[number]

export function isPublishReviewHold(code: string): code is PublishReviewHold {
  return (PUBLISH_REVIEW_HOLDS as readonly string[]).includes(code)
}

/**
 * Holds whose own sentence says the piece still waits for a person's approval — so the card must
 * not also call it approved. The deadline held it (flagged, over the cap), or our checks refused
 * to approve it on the client's behalf. Every other hold stops a piece that WAS approved (a slide
 * to look at, no Instagram). ENG-1007's "nobody approved, so nothing posts" is one of them.
 * (Moved here from today-copy.ts by ENG-1862, which reads it on the server too.)
 */
export const HOLDS_AWAITING_APPROVAL: ReadonlySet<string> = new Set<string>([
  HELD_REASONS.noApproval,
  HELD_REASONS.riskFlaggedOnSilence,
  HELD_REASONS.silenceCap,
  HELD_REASONS.checksNeedReview,
  HELD_REASONS.ownCopyClaimsNeedReview,
  HELD_REASONS.complianceApprovalRequired,
  HELD_REASONS.refreshAwaitingApproval,
  // ENG-1030 — a video waits for a person to watch and approve the finished video.
  HELD_REASONS.videoNotWatched,
  // ENG-1862 — a person took its approval back.
  HELD_REASONS.approvalTakenBack,
])

/**
 * ENG-1862 — the stories whose approval may be taken back: approved, and not yet handed to the
 * account. Being made or waiting for its slot, or held for something other than an approval (no
 * usage left, a slide to look at, no Instagram) — that hold may lift on its own and post it.
 */
export function isTakeBackable(item: { execution_status: string; held_reason?: string | null; approval_taken_back_at?: string | null }): boolean {
  if (item.approval_taken_back_at) return false
  // ENG-2344 — nothing lifts this hold: a person publishes the finished piece, so there is nothing to take back.
  if (item.held_reason === HELD_REASONS.captionHasBlank) return false
  if (item.execution_status === 'held') return !HOLDS_AWAITING_APPROVAL.has(item.held_reason ?? '')
  return item.execution_status === 'queued' || item.execution_status === 'making' || item.execution_status === 'made'
}

/**
 * ENG-1862 — may this Today story show "Take back approval"? Not a video (its video card has its
 * own), and not a story already waiting on "Looks right — post it" (it posts only on that yes). The
 * card's rule only; the server re-checks everything. PURE, and client-safe.
 */
export function canTakeBackStory(item: { execution_status: string; held_reason: string | null; content_output_id: string | null; approval_taken_back_at?: string | null; format?: string | null }): boolean {
  if (needsFinishedVideoApproval(item.format)) return false
  return isTakeBackable(item) && !isReleasableHold(item)
}

/**
 * ENG-1712 — a held story a person can release from Today with "Looks right — post it": one the
 * publish gate held for a person to look at, whose card sentence names what to look at. Not a video
 * (its own Approve video does that), and not the plan's withheld checks, whose card names nothing.
 */
export function isReleasableHold(item: { execution_status: string; held_reason: string | null; content_output_id: string | null; format?: string | null }): boolean {
  return item.execution_status === 'held'
    // ENG-1862 — a story whose approval was taken back is released the same way.
    && (isPublishReviewHold(item.held_reason ?? '') || item.held_reason === HELD_REASONS.approvalTakenBack)
    && Boolean(item.content_output_id)
    && item.format !== 'clip_reel'
}

/**
 * The machine-readable prefixes `daily_plan_items.failure_reason` carries (ENG-534).
 *
 * The column is free text and what the client reads is the PLAIN SENTENCE after the prefix — these
 * exist so the weekly review (U8) and an operator grepping production can group failures without
 * parsing English. Written as a prefix rather than a second column because a failure's sentence and
 * its class are the same fact, and a column nobody writes is a column that lies.
 */
export const FAILURE_REASONS = {
  /** The piece was made in a format the plan did not ask for. Never a quiet substitution. */
  formatMismatch: 'format_mismatch',
  /** The agent turn reached a terminal failure. The task's own reason follows the prefix. */
  agentFailed: 'agent_failed',
  /** The agent turn was cancelled — by a person, or by the runtime's reconciler. */
  agentCancelled: 'agent_cancelled',
  /** The turn said it succeeded but no content output could be found for it. */
  outputMissing: 'output_missing',
  /** The piece sat in `making` with no live agent turn behind it. The reaper closed it. */
  staleMaking: 'stale_making',
  /**
   * The pick carried no usable source URL, so there is nothing to research.
   *
   * A hard stop, never a search: "the writer, stored sources and claim gate must share one
   * source-selection result", and an execution run that went looking for its own sources would be
   * writing a piece from material the client's card never showed them.
   */
  noSources: 'no_sources',
  /**
   * The ENG-197 carousel QA gate refused: a slide did not render, or the render was never verified.
   *
   * SEPARATE from `format_mismatch` on purpose. "You made the wrong shape" and "the slides did not
   * render" have different remedies, and one code for both would tell a client their carousel was
   * the wrong format when what actually happened is that a render failed.
   */
  carouselQa: 'carousel_qa',
  /** A publish gate refused the piece. The gate's own sentence follows the prefix. */
  publishRefused: 'publish_refused',
  /** Post for Me settled the submission as failed. The provider's message follows the prefix. */
  publishFailed: 'publish_failed',
  /** The compositor and the carousel fallback both failed. */
  clipReelFailed: 'clip_reel_failed',
  /** ENG-1144. Its slot passed while the client's weekly usage was used up, so it was never made. */
  clientOutOfUsage: 'client_out_of_usage',
  /**
   * ENG-1356. A person rejected the piece, so its slot dropped it (`cancelled`) and sent nothing.
   * Not a failure: the client's own decision, said as such on the card.
   */
  rejected: 'rejected',
} as const
export type FailureReasonCode = (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS]

/**
 * `<code>: <plain sentence>` — the one spelling of a failure reason.
 *
 * A helper rather than a template literal at each call site: eight call sites writing
 * `` `${code}: ${reason}` `` is eight chances to write `${code} - ${reason}` instead, and the
 * weekly review's grouping is a prefix match.
 */
export function failureReason(code: FailureReasonCode, detail: string): string {
  const trimmed = detail.trim().replace(/\s+/g, ' ')
  return trimmed ? `${code}: ${trimmed}` : code
}

const FAILURE_CODE_VALUES: readonly string[] = Object.freeze(Object.values(FAILURE_REASONS))

/**
 * The code half of {@link failureReason} (ENG-1356), or null. Only a `<code>: <detail>` spelling
 * counts: a plain reason that happens to be one word (the pause path writes plain English) is not a code.
 */
export function failureCode(raw: string | null | undefined): FailureReasonCode | null {
  const trimmed = (raw ?? '').trim()
  const separator = trimmed.indexOf(': ')
  if (separator <= 0) return null
  const code = trimmed.slice(0, separator)
  return FAILURE_CODE_VALUES.includes(code) ? (code as FailureReasonCode) : null
}

/**
 * The half of {@link failureReason} a PERSON reads: the sentence, with the code taken off.
 *
 * The pair lives here rather than in the card so the writer and the reader cannot drift. The code is
 * on the row because U8's weekly review and an operator grepping production both need to group
 * failures without parsing English — but "publish_refused: Instagram is not connected" is not a
 * sentence to show a client, and a card that printed it would be leaking a database column into a
 * conversation.
 *
 * A reason with no recognised prefix is returned unchanged: rows written before this convention, and
 * rows written by the pause path (`cancelUnexecutedItems` stores a plain reason), are already plain
 * English and must not be mangled by a split on the first colon.
 */
export function failureDetail(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) return ''
  const separator = trimmed.indexOf(': ')
  if (separator <= 0) return trimmed
  const code = trimmed.slice(0, separator)
  if (!FAILURE_CODE_VALUES.includes(code)) return trimmed
  return trimmed.slice(separator + 2).trim() || trimmed
}

// ─── The four new notification types ─────────────────────────────────────────────────────────────

/**
 * Widened into `notifications_type_check` by `20260905_01_editorial_routines.sql`. `notifyRoutine`
 * is best-effort and swallows its own errors, so a type missing from that CHECK would mean the card
 * silently notifies nobody — these two lists must be changed together.
 */
export const EDITORIAL_NOTIFICATION_TYPES = [
  'morning_card_ready',
  'morning_card_confirmed',
  'morning_card_held',
  'weekly_review_ready',
] as const
export type EditorialNotificationType = (typeof EDITORIAL_NOTIFICATION_TYPES)[number]
export const editorialNotificationTypeSchema = z.enum(EDITORIAL_NOTIFICATION_TYPES)

// ─── jsonb column shapes ─────────────────────────────────────────────────────────────────────────

/**
 * `editorial_routines.format_preferences`.
 *
 * D12: prefer a short clip reel whenever usable footage exists, measured at roughly 100x a
 * carousel's reach on this account. Everything else is a cap or a floor the morning run applies
 * when it chooses a format.
 */
const FORMAT_PREFERENCE_FIELDS = {
  prefer_clip_reel: z.boolean(),
  /** Slides a carousel may run to. The renderer's practical range is 1-10, default 7. */
  max_carousel_slides: z.number().int().min(1).max(10),
  min_carousel_slides: z.number().int().min(1).max(10),
  /** Off until U4v's compositor ships; a plan may still PROPOSE `video_brief` as a human hand-off. */
  allow_video_brief: z.boolean(),
} as const

export const formatPreferencesSchema = z.object({
  prefer_clip_reel: FORMAT_PREFERENCE_FIELDS.prefer_clip_reel.default(true),
  max_carousel_slides: FORMAT_PREFERENCE_FIELDS.max_carousel_slides.optional(),
  min_carousel_slides: FORMAT_PREFERENCE_FIELDS.min_carousel_slides.optional(),
  allow_video_brief: FORMAT_PREFERENCE_FIELDS.allow_video_brief.optional(),
})
export type FormatPreferences = z.infer<typeof formatPreferencesSchema>

/**
 * The PATCH form, built from the same field list with every default stripped.
 *
 * ⚠ Why this exists: `formatPreferencesSchema.parse({ max_carousel_slides: 5 })` returns
 * `{ prefer_clip_reel: true, max_carousel_slides: 5 }` — the default is INJECTED. Sending that as a
 * patch would silently re-enable the clip-reel preference for a client who had turned it off, and
 * the request would look like it only touched the slide count.
 */
export const formatPreferencesPatchSchema = z.object(
  Object.fromEntries(
    Object.entries(FORMAT_PREFERENCE_FIELDS).map(([key, field]) => [key, field.optional()]),
  ) as { [K in keyof typeof FORMAT_PREFERENCE_FIELDS]: z.ZodOptional<(typeof FORMAT_PREFERENCE_FIELDS)[K]> },
)
export type FormatPreferencesPatch = z.infer<typeof formatPreferencesPatchSchema>

/**
 * D9's four topic classes. ONE list: the schema below, the patch schema, `ROUTINE_DEFAULTS` and any
 * UI that renders one toggle each are all built from this array, so a fifth class cannot arrive in
 * the schema and be missing from the defaults.
 */
export const OFF_LIMITS_KEYS = [
  'war_conflict',
  'politics_elections',
  'religion_beyond_practical',
  'private_individuals_crime',
] as const
export type OffLimitsKey = (typeof OFF_LIMITS_KEYS)[number]

function offLimitsShape<T extends z.ZodTypeAny>(field: () => T): Record<OffLimitsKey, T> {
  return Object.fromEntries(OFF_LIMITS_KEYS.map((key) => [key, field()])) as Record<OffLimitsKey, T>
}

/**
 * `editorial_routines.off_limits` — all four classes TRUE (i.e. off limits) by default.
 *
 * True means "do not cover this", and the default matters: an empty object arriving from an older
 * row must mean "all four on", never "nothing is off limits". U7 mirrors these into the editorial
 * guideline's `banned_beats` as lines prefixed `Routine off-limits:` so the writer sees them, but
 * this object is what the morning run's gates read.
 */
export const offLimitsSchema = z.object(offLimitsShape(() => z.boolean().default(true)))
export type OffLimits = z.infer<typeof offLimitsSchema>

/**
 * The PATCH form: no defaults, so toggling one class cannot re-assert the other three.
 * `applyPatch` shallow-merges the result onto the stored object.
 */
export const offLimitsPatchSchema = z.object(offLimitsShape(() => z.boolean().optional()))
export type OffLimitsPatch = z.infer<typeof offLimitsPatchSchema>

/**
 * One entry in `editorial_routines.cleared_footage_accounts`.
 *
 * §8: the playbook's hard limit is "never use a clip without a recorded licence or permission".
 * `permission_note` is where that record lives, and `added_by`/`added_at` are who claimed it and
 * when. An account NOT on this list is a human decision, never an automatic fetch.
 */
/**
 * ENG-596 — how many accounts one workspace may watch.
 *
 * Ten, per Andre 2026-09-10, sized against what a morning can afford to poll rather than what a
 * form can hold: each account is one Apify run every morning. ENG-1025 (5 Oct): twenty-five, once the
 * watch list started LEADING the morning — the cost bar is $5 per workspace per day.
 *
 * Andre, 6 Oct 2026: SIXTEEN. Every watched account is read at once, each read is a 4 GB Apify run,
 * and the Apify account's memory limit is 64 GB — so a 17th concurrent read is refused outright
 * ("exceed the memory limit of 65536MB"), and the account shows as "could not be read".
 *
 * ⚠ IT LIVES HERE SO THE WIZARD CAN SAY IT. Before this the ONLY cap was `.max(20)` on the route,
 * which meant a 21st row returned 400 for the WHOLE save with nothing on screen naming the cause —
 * a client lost every other answer on the form to a limit they were never shown. A cap the UI
 * cannot read is a cap that only ever arrives as a failure.
 */
export const WATCHED_ACCOUNTS_MAX = 16

/**
 * ENG-558 — accounts READ for ideas each morning, and how many of each account's posts.
 *
 * Separate from `MAX_FOOTAGE_ACCOUNTS` because they bound different lists and different money: that
 * one caps the accounts whose CLIPS we may cut, this one caps the accounts we merely read. A client
 * may watch a dozen competitors and license none of them.
 *
 * ⚠ NAMED FOR WHAT IT BOUNDS, because the first name did not.
 *
 * It was `MAX_WATCHED_ACCOUNTS`, sitting eighteen lines from `WATCHED_ACCOUNTS_MAX`. Two integers
 * about watched accounts whose names differed only in word order, where swapping them compiles and
 * passes every test — the cap message would have read "That is 5 accounts, the most you can add"
 * and the read warning would never have fired. A distinction a docblock has to spend a paragraph
 * explaining is a distinction the names should have carried.
 *
 * ⚠ ENG-596 MOVED IT HERE, FROM `morning-pack.ts`, BECAUSE THE WIZARD NOW SAYS IT.
 *
 * {@link WATCHED_ACCOUNTS_MAX} is how many a client may STORE; this is how many a morning READS,
 * and they are different numbers. The setup screen has to state that difference or ticking a sixth
 * account looks like it did something and did nothing. `morning-pack.ts` re-exports it, so every
 * existing import is unchanged — but a CLIENT COMPONENT reads it now, and `morning-pack.ts` is not
 * a module a client component may import from. This repo has failed three deployments on exactly
 * that edge (see `primary-beats.ts`), and `tsc` and vitest are both green while it is broken.
 */
/** 16, the same as the storage cap (Andre, 6 Oct 2026 — see {@link WATCHED_ACCOUNTS_MAX}). */
export const WATCHED_ACCOUNTS_READ_PER_MORNING = 16

/**
 * The traction a watched post must have before it can reach the card: MORE THAN this many likes…
 *
 * Andre, 6 Oct 2026: "all the posts from the last 24 hours with more than 500 likes or more than 5,000
 * views". It was 100 (ENG-599, measured 2026-09-10) while the morning read only an account's newest
 * 8 posts — which covered 2.3 hours of @gulfnews and 8.5 of @khaleejtimes, not the 48 claimed. Now the
 * read takes every post in the window, so the bar is what narrows it. Measured 6 Oct over a full day:
 * @gulfnews 111 posts → 14 clear it (81 cleared 100); @bernamaofficial 79 → 4; @sinarharian 38 → 14.
 *
 * ONE shared number for every client (Andre, 2026-09-10). A floor against noise, not a ranking.
 */
export const TRENDING_MIN_LIKES = 500

/**
 * …or MORE THAN this many views (Andre, 6 Oct 2026 — see {@link TRENDING_MIN_LIKES}).
 *
 * ⚠ Instagram reports views on VIDEO ONLY (measured 2026-09-10: 0% of carousels and images carry
 * them), so for most Instagram posts the likes half decides; TikTok reports views on every post. No
 * client-facing copy may describe this half as applying to carousels.
 */
export const TRENDING_MIN_VIEWS = 5_000

/**
 * ENG-598 (U4) — the platforms a watched account may live on.
 *
 * Was `z.literal('instagram')`. Widening it is what makes a TikTok row expressible at all, and it
 * activates assumptions that were inert while only one value existed — every one of them is
 * addressed in this unit rather than left to be discovered:
 *
 *   • `salvageFootageAccount` and `stampClearedFootageAccounts` both HARDCODED 'instagram', so a
 *     stored TikTok row was silently rewritten as Instagram on the way in and out.
 *   • `loadFootageCandidates` and `loadWatchedAccountLeads` filtered on the two permission flags and
 *     NEVER on platform, so a TikTok handle would have been sent to Instagram's actor — a billed
 *     run that returns a DIFFERENT PERSON's account under the same handle, presented to the client
 *     as their own lead. This is why PR #859 was closed rather than fixed.
 *   • `clearedEntryFor` already compared platform correctly and needed no change.
 *
 * Defaulted to 'instagram' so every row written before this existed parses unchanged.
 */
export const WATCHED_ACCOUNT_PLATFORMS = ['instagram', 'tiktok'] as const
export type WatchedAccountPlatform = (typeof WATCHED_ACCOUNT_PLATFORMS)[number]

export const clearedFootageAccountSchema = z.object({
  platform: z.enum(WATCHED_ACCOUNT_PLATFORMS).default('instagram'),
  handle: z.string().min(1).max(200),
  permission_note: z.string().max(2000).optional(),
  /**
   * ENG-557 — we may READ this account's posts to steer the day's picks.
   *
   * No permission is needed for this and none is claimed: reading what a public account published
   * is not republishing it, and a post read this way reaches the model as a LEAD, which
   * `morning-pack.ts` keeps structurally incapable of becoming a source.
   *
   * Defaults TRUE so that every entry written before this existed keeps working. Those entries were
   * added as footage accounts, which means somebody already decided this account is worth watching.
   */
  read_for_ideas: z.boolean().default(true),
  /**
   * ENG-557 — we may CUT this account's video into a reel. The §8 licence claim.
   *
   * Defaults TRUE for the same backward-compatibility reason, and the direction is safe only
   * because of what the list used to mean: before this change, being on it WAS clip clearance, and
   * every stored entry carries a `permission_note` because the route has always required one.
   * Defaulting to false would revoke licences nobody revoked.
   *
   * ⚠ `isClearedFootageAccount` now requires this. An account ticked for reading only is NOT clip
   * clearance, and treating the list as undifferentiated is the whole hazard of merging the two.
   */
  clips_allowed: z.boolean().default(true),
  /**
   * ENG-1034 — the team's manual "don't repost videos" switch (Andre, 5 Oct 2026). Any account on
   * the watch list may be reposted, credited in the caption; after a takedown or a creator's
   * request the team turns this OFF by hand. The agent never flips it. The account is still read
   * for story ideas while it is off.
   *
   * ON by default for every account, including those with `clips_allowed = false`: that old flag
   * meant "we hold written permission", set under a rule that no longer decides anything, and its
   * marks do not carry over ("start fresh", Andre, 5 Oct). `clips_allowed` and `permission_note`
   * stay stored, untouched, and no longer decide anything about video.
   */
  repost_videos: z.boolean().default(true),
  /** Who last flipped `repost_videos`, and when. Server-stamped from the verified actor. */
  repost_videos_changed_by: z.string().uuid().nullish(),
  repost_videos_changed_at: z.string().optional(),
  added_by: z.string().uuid().nullish(),
  added_at: z.string().optional(),
})
export type ClearedFootageAccount = z.infer<typeof clearedFootageAccountSchema>

export const clearedFootageAccountsSchema = z.array(clearedFootageAccountSchema)

/**
 * The PATCH form. Identical to the schema above — the element carries no `.default()`, so there is
 * nothing for a partial write to inject — and named separately so the patch schema reads the same
 * way for all three jsonb columns.
 *
 * Unlike `format_preferences` and `off_limits` this list is REPLACED wholesale rather than merged.
 * A merge has no correct meaning here: removing an account whose permission lapsed has to be
 * expressible, and a merge can only ever add.
 */
export const clearedFootageAccountsPatchSchema = clearedFootageAccountsSchema

/**
 * `daily_plans.context` — what the morning run saw, so a card's picks can be argued with afterwards.
 *
 * Every field is optional and unknown keys are kept: this is a RECORD, and a run that could only
 * establish half of it must still be able to write what it had. The costs are here because nobody
 * has priced a routine-day (§11 Q1/Q7) and the trending scan charges even for an empty result.
 */
export const planScanSummarySchema = z.object({
  platform: z.string().min(1).max(40),
  /**
   * The platform's own display label, recorded rather than re-derived — ENG-556.
   *
   * The card cannot import `SCAN_PLATFORM_SPECS` (that module reaches OpenRouter and `node:crypto`),
   * and title-casing the key on the client produced "Tiktok" and "Linkedin" beside the spec's own
   * correct labels in the same block. Optional because plans written before this exist.
   */
  platform_label: z.string().min(1).max(60).optional(),
  status: z.string().min(1).max(60),
  topics_found: z.number().int().min(0).optional(),
  note: z.string().max(2000).optional(),
  /**
   * ENG-607 — WHY each unreadable account could not be read. For diagnosis, never for the card.
   *
   * ⚠ Declared rather than left to ride along: this is a plain `z.object`, which STRIPS unknown
   * keys instead of failing on them. A field added to the producer and not to the schema is written
   * to nothing and reported by nothing, and the parse that dropped it says so nowhere.
   *
   * `readScanLines` renders `note` and nothing else, so this reaches an operator querying the row
   * and never a client reading the screen.
   */
  unreadable: z
    .array(
      z.object({
        handle: z.string().max(200),
        platform: z.string().max(40),
        status: z.string().max(60),
        detail: z.string().max(500).nullable(),
      }),
    )
    .optional(),
})
export type PlanScanSummary = z.infer<typeof planScanSummarySchema>

export const planContextSchema = z
  .object({
    weekday: z.string().max(20).optional(),
    is_weekend: z.boolean().optional(),
    holiday_note: z.string().max(500).optional(),
    yesterday_summary: z.string().max(4000).optional(),
    scan_summaries: z.array(planScanSummarySchema).optional(),
    candidate_count: z.number().int().min(0).optional(),
    feed_article_count: z.number().int().min(0).optional(),
    model: z.string().max(200).optional(),
    credits_charged: z.number().min(0).optional(),
    vendor_cost_usd: z.number().min(0).optional(),
    /** ENG-1025 — did the watch list lead this morning; if not, why (the card's fallback note). */
    source_mode: z.enum(['social_first', 'feeds_fallback']).optional(),
    fallback_reason: z.enum(['no_watch_list', 'none_read_for_ideas', 'watch_list_unread', 'nothing_newsworthy']).optional(),
    /**
     * ENG-1033 — what the morning's video read found: the card's one plain line when no video was
     * offered ("No video on your watch list was strong enough today"), never silence (ENG-593).
     */
    video_read: z
      .object({
        status: z.enum(['found', 'none_strong_enough', 'watch_list_unread', 'no_repostable_accounts']),
        videos_seen: z.number().int().min(0),
        shortlisted: z.number().int().min(0),
        dropped_off_brand: z.number().int().min(0),
        screened: z.boolean(),
        offered: z.number().int().min(0),
      })
      .optional(),
    /**
     * ENG-1032 — which of the offered videos the video check chose, and why it passed over the rest.
     * `checked: false` = the check could not run, so no video was chosen today.
     */
    video_pick: z
      .object({
        checked: z.boolean(),
        chosen: z.number().int().min(0),
        passed: z.array(z.object({ account: z.string(), post_url: z.string(), reason: z.string() })).max(20),
      })
      .optional(),
  })
  .loose()
export type PlanContext = z.infer<typeof planContextSchema>

/**
 * One entry in `daily_plan_items.sources`.
 *
 * ⚠ NEVER a social host. A trending-scan result is a LEAD, and the guarantee that a lead can never
 * become a source is mechanical — those hosts sit on `SOCIAL_HOST_SUFFIXES`, which marks a host as
 * less trusted rather than more. `feed_article_id` points back into the real ingestion when the
 * candidate came from a client feed rather than from research.
 */
export const planSourceSchema = z.object({
  title: z.string().min(1).max(500),
  url: z.string().min(1).max(2000),
  publisher: z.string().max(200).nullish(),
  published_at: z.string().nullish(),
  feed_article_id: z.string().uuid().nullish(),
  /**
   * ENG-1071 — who found this source: the client's own feed, the first search engine (Tavily) or the
   * second (Exa). Audit only; nothing branches on it. Absent on rows written before 6 Oct 2026.
   */
  found_by: z.array(z.enum(['feed', 'tavily', 'exa'])).max(3).nullish(),
})
export type PlanSource = z.infer<typeof planSourceSchema>

export const planSourcesSchema = z.array(planSourceSchema)

/**
 * `daily_plan_items.scores` — the playbook's P1..P7 tests.
 *
 * Audit only: nothing branches on these, because the card shows a REASON in the team's own language
 * and a client has to be able to disagree with a reason. Scores that drove the pick would be a
 * different product.
 */
export const planScoresSchema = z
  .object({
    p1: z.number().nullish(),
    p2: z.number().nullish(),
    p3: z.number().nullish(),
    p4: z.number().nullish(),
    p5: z.number().nullish(),
    p6: z.number().nullish(),
    p7: z.number().nullish(),
    total: z.number().nullish(),
  })
  .loose()
export type PlanScores = z.infer<typeof planScoresSchema>

/**
 * The footage half of `daily_plan_items.material`.
 *
 *   none         no clip is wanted or none was looked for
 *   candidate    an account/post was identified but nothing fetched yet
 *   fetched      a clip was pulled from a CLEARED account
 *   supplied     a human pasted or uploaded it on the card
 *   unlicensed   a clip exists but permission is not recorded — it must NOT be used
 *
 * `unlicensed` is the state the playbook's hard limit exists for, and it is why this is an enum
 * rather than a boolean: "we have a clip" and "we may use this clip" are different facts.
 */
export const FOOTAGE_STATUSES = ['none', 'candidate', 'fetched', 'supplied', 'unlicensed'] as const
export type FootageStatus = (typeof FOOTAGE_STATUSES)[number]
export const footageStatusSchema = z.enum(FOOTAGE_STATUSES)

export const itemFootageSchema = z.object({
  status: footageStatusSchema.default('none'),
  source_post_url: z.string().max(2000).nullish(),
  source_account: z.string().max(200).nullish(),
  /** Credit to the original author, on screen. D15 makes this a condition of use, not a courtesy. */
  credit_line: z.string().max(500).nullish(),
  clip_url: z.string().max(2000).nullish(),
  clip_storage_path: z.string().max(1000).nullish(),
  licence_note: z.string().max(2000).nullish(),
  supplied_by: z.string().uuid().nullish(),
  supplied_at: z.string().nullish(),
})
export type ItemFootage = z.infer<typeof itemFootageSchema>

/** `daily_plan_items.material` — what the piece has to be made FROM. */
export const itemMaterialSchema = z
  .object({
    /** Facts the run established and the writer may use. Not sources: those are `sources`. */
    facts_available: z.array(z.string().max(2000)).optional(),
    footage: itemFootageSchema.optional(),
    /**
     * ENG-601 (U7) — where the story CAME FROM, when that changes what the card may say.
     *
     * ⚠ HISTORICAL AS OF ENG-606. NOTHING WRITES THIS AND NOTHING READS IT.
     *
     * `social` meant the client's watched accounts had it and no news article corroborated it. No
     * item ever carried it in production: a candidate had to be PICKED to be written, and gate G2
     * refused every social candidate in three separate runs. `applySocialOrigin` no longer creates
     * such candidates at all, so the value is now unreachable by construction.
     *
     * Kept in the schema rather than deleted because this is a `.loose()` parser over jsonb that
     * has to read rows written by every past version — removing a key that old rows might carry
     * gains nothing and costs the guarantee that a historical card still parses. Do not restore a
     * writer for it: the reason it existed (a claim "no sources" alone could not carry) is now
     * served by `unreported_social` on the plan, which never enters the pick pipeline.
     */
    origin: z.enum(['social']).optional(),
    /**
     * ENG-606 step 4 — this newsroom's watched accounts had the story before this article did.
     *
     * Recorded by the run when a lead inside the 3-day window matched a feed candidate, so the card
     * can say "3 of your accounts had this 2 days before Gulf News." Display only — it never
     * changes whether a pick can be made, and `hours` is always the measured gap, never a guess:
     * `headStartHours` returns null when the article came FIRST, and no credit is recorded at all.
     */
    head_start: z
      .object({
        accounts: z.array(z.string()),
        firstBy: z.string(),
        hours: z.number(),
        publisher: z.string(),
      })
      .optional(),
    /**
     * ENG-1025 — the social/news tag on the card: `watch_list` when the watch list led and two
     * reputable outlets reported it; `feeds` when it came from the news feeds (the safety net).
     */
    // ENG-1172 — a morning video found by the X or the wider (TikTok) top-up search.
    story_from: z.enum(['watch_list', 'feeds', 'x_search', 'wider_search']).optional(),
    /**
     * ENG-1025 — "Posted by 4 accounts you watch". Recorded for every pick the watch list backed,
     * watch-list or feed, because it is a statement about THIS morning: the accounts, who posted it
     * first, the best engagement seen (approximate — engagement keeps growing after the morning).
     */
    watch_list: z
      .object({
        accounts: z.array(z.string()).max(50),
        first_by: z.string(),
        top_engagement: z.number().nullish(),
        post_url: z.string().max(2000).nullish(),
        /**
         * ENG-1133 — the watched accounts the posts came through. An entry of `accounts` missing here
         * owns a collab or repost that reached us through one of these, so the card must not call it
         * "an account you watch". Absent on picks made before it was recorded.
         */
        found_through: z.array(z.string()).max(50).optional(),
      })
      .optional(),
    /** ENG-1025 — the trending scans that also carried the story ("X", "Reddit"). A boost, never a source. */
    also_trending: z.array(z.string().max(40)).max(5).optional(),
    /**
     * ENG-1070 — carried by two independent WEBSITES rather than a news outlet (Andre, 6 Oct), and the
     * sites the workspace owner has not yet said they trust. The card asks "trust this site?" about
     * each; while any remain the item is held (`outlet_trust_pending`) and is never made or posted.
     */
    via_web: z.boolean().optional(),
    pending_outlets: z
      .array(z.object({ host: z.string().max(253), publisher: z.string().max(200), url: z.string().max(2000) }))
      .max(4)
      .optional(),
    /** ENG-1070 — the risk flag was set only for the pending sites, so answering clears it. */
    outlet_flag_only: z.boolean().optional(),
    /** ENG-1070 — sites the owner said cannot be trusted; the story is cancelled at confirm. */
    outlet_refused: z.array(z.string().max(253)).max(4).optional(),
    /**
     * ENG-1032 — the trending watch-list video a `clip_reel` reposts. It IS the story (no news source,
     * no 2-source rule — Andre, 5 Oct); the creator is credited in the caption, never on screen.
     */
    video: z
      .object({
        post_url: z.string().max(2000),
        account: z.string().max(200),
        // ENG-1617 — YouTube too (the morning's first search tier).
        platform: z.enum(['instagram', 'tiktok', 'x', 'youtube']),
        caption: z.string().max(2000),
        views: z.number().nullish(),
        likes: z.number().nullish(),
        duration_seconds: z.number().nullish(),
        posted_at: z.string().nullish(),
        also_posted_by: z.array(z.string().max(200)).max(20).optional(),
        /** ENG-1171 — the watched candidate this video is (`editorial_video_candidates.id`). */
        candidate_id: z.string().max(100).optional(),
      })
      .optional(),
    /**
     * ENG-1699 — the most slides this carousel may be made with: set by the morning hunt when a
     * same-story clip is kept to open it (Instagram takes 10 items, so the video and 9 slides).
     */
    max_slides: z.number().int().min(1).max(10).optional(),
  })
  .loose()
export type ItemMaterial = z.infer<typeof itemMaterialSchema>

/** `daily_plan_events.payload`. Free-form by design — an audit row records whatever it saw. */
export const planEventPayloadSchema = z.record(z.string(), z.unknown())
export type PlanEventPayload = z.infer<typeof planEventPayloadSchema>

/** `editorial_routine_runs.summary` and `.cost`. */
export const routineRunSummarySchema = z.record(z.string(), z.unknown())
export type RoutineRunSummary = z.infer<typeof routineRunSummarySchema>

export const routineRunCostSchema = z
  .object({
    credits: z.number().min(0).optional(),
    vendor_calls: z.number().int().min(0).optional(),
    vendor_cost_usd: z.number().min(0).optional(),
  })
  .loose()
export type RoutineRunCost = z.infer<typeof routineRunCostSchema>

/**
 * ENG-539 (ENG-529 U8) — one counted window of a routine's work.
 *
 * The same shape is used twice in every report: once for the week being reported and once for
 * EVERYTHING since the routine started. That is not tidiness — it is the playbook's rule made
 * structural. "Never change strategy on one week of data, three weeks minimum" cannot be followed
 * by a reader who is only ever shown one week, so the cumulative window is not an optional extra
 * field the renderer may skip: it is the same type, filled by the same code, and the card prints
 * both or neither.
 *
 * Every field has a default so a report written by an older version of the builder still parses
 * into a TOTAL object. A renderer that has to null-check twenty counters ends up printing "—" for a
 * number that is really zero, and zero and unknown are different facts about a client's week.
 */
export const weeklyReviewWindowSchema = z
  .object({
    /** `2026-08-31` — the first LOCAL date counted, inclusive. */
    from: z.string().default(''),
    /** The last local date counted, inclusive. */
    to: z.string().default(''),

    // ── Days ──
    /** Plans that exist for a date in this window, whatever became of them. */
    days_planned: z.number().int().min(0).default(0),
    /** Plans that reached the client as a card (`proposed_at` is stamped). */
    days_proposed: z.number().int().min(0).default(0),
    /** Thin days: the run worked and found nothing worth proposing. NOT a failure. */
    days_empty: z.number().int().min(0).default(0),
    /** The morning run itself broke, or the reaper gave the day up. */
    days_failed: z.number().int().min(0).default(0),
    days_confirmed_by_human: z.number().int().min(0).default(0),
    /** §7's measurement — "went out without anyone looking". If this is high, D5 was wrong. */
    days_confirmed_by_silence: z.number().int().min(0).default(0),
    /**
     * ENG-1007 — locked at the deadline on a "don't post it" routine: every piece held because
     * nobody approved it. Not in `days_confirmed_by_silence` — nothing went out.
     */
    days_held_unapproved: z.number().int().min(0).default(0),
    /** Proposed and never locked in at all — a card the sweep has not reached yet, or a pause. */
    days_unconfirmed: z.number().int().min(0).default(0),
    /**
     * Median minutes from the card appearing to a HUMAN confirming it. Null when nobody ever did,
     * which is a different fact from zero minutes.
     */
    median_minutes_to_confirm: z.number().min(0).nullable().default(null),

    // ── Pieces ──
    /** Picks and swapped-in backups — what the routine set out to make. */
    pieces_planned: z.number().int().min(0).default(0),
    pieces_published: z.number().int().min(0).default(0),
    pieces_held: z.number().int().min(0).default(0),
    pieces_failed: z.number().int().min(0).default(0),
    pieces_dropped: z.number().int().min(0).default(0),
    pieces_swapped_in: z.number().int().min(0).default(0),
    pieces_cancelled: z.number().int().min(0).default(0),
    /** Still being made or waiting for a slot when the report was written. */
    pieces_in_flight: z.number().int().min(0).default(0),

    // ── Breakdowns. Arrays of {key, …} rather than records: an order is part of the answer. ──
    by_bucket: z
      .array(
        z
          .object({
            key: z.string(),
            planned: z.number().int().min(0).default(0),
            published: z.number().int().min(0).default(0),
          })
          .loose(),
      )
      .default([]),
    /**
     * Planned format against what was actually delivered. The two differ whenever the clip reel
     * fell back to a carousel, which is a real editorial outcome and not a bug to hide.
     */
    by_format: z
      .array(
        z
          .object({
            key: z.string(),
            planned: z.number().int().min(0).default(0),
            delivered: z.number().int().min(0).default(0),
          })
          .loose(),
      )
      .default([]),
    /** The pieces whose `format_delivered` is not the `format` that was approved. */
    made_as_something_else: z
      .array(
        z
          .object({
            plan_date: z.string(),
            headline: z.string(),
            planned: z.string().nullable().default(null),
            delivered: z.string().nullable().default(null),
          })
          .loose(),
      )
      .default([]),
    held_reasons: z
      .array(z.object({ key: z.string(), count: z.number().int().min(0) }).loose())
      .default([]),
    failure_reasons: z
      .array(z.object({ key: z.string(), count: z.number().int().min(0) }).loose())
      .default([]),
    /** Which gate turned the most stories away — G0..G6 or `score`. */
    rejection_gates: z
      .array(z.object({ key: z.string(), count: z.number().int().min(0) }).loose())
      .default([]),
    /** What became of the picks the run flagged as risky. */
    risk_flagged: z
      .object({
        total: z.number().int().min(0).default(0),
        published: z.number().int().min(0).default(0),
        held: z.number().int().min(0).default(0),
        dropped: z.number().int().min(0).default(0),
        other: z.number().int().min(0).default(0),
      })
      .loose()
      .default(() => ({ total: 0, published: 0, held: 0, dropped: 0, other: 0 })),
    /** One line per `editorial_routine_runs.kind`. */
    runs: z
      .array(
        z
          .object({
            kind: z.string(),
            succeeded: z.number().int().min(0).default(0),
            failed: z.number().int().min(0).default(0),
            skipped: z.number().int().min(0).default(0),
            running: z.number().int().min(0).default(0),
          })
          .loose(),
      )
      .default([]),
    cost: z
      .object({
        credits: z.number().min(0).default(0),
        vendor_usd: z.number().min(0).default(0),
        vendor_calls: z.number().int().min(0).default(0),
        /**
         * Vendor spend attributable to this window's pieces, in USD: `workspace_cost_ledger` rows and
         * (ENG-1141) the OpenRouter calls in `ai_call_usage`, both matched by the pieces' agent task.
         */
        ledger_usd: z.number().min(0).default(0),
        ledger_rows: z.number().int().min(0).default(0),
        runs_counted: z.number().int().min(0).default(0),
        /**
         * True when the run ledger was read up to its cap, so the cost is a FLOOR and not a total.
         * Reported rather than hidden: a cumulative cost quietly missing its oldest months is worse
         * than one that says how far back it can see.
         */
        partial: z.boolean().default(false),
      })
      .loose()
      .default(() => ({
        credits: 0,
        vendor_usd: 0,
        vendor_calls: 0,
        ledger_usd: 0,
        ledger_rows: 0,
        runs_counted: 0,
        partial: false,
      })),
    /** True when the plan read hit its cap — the counts below it are a floor, not a total. */
    truncated: z.boolean().default(false),
    /**
     * ENG-642 — the region the newest plan in the window was judged under, so the bucket labels
     * the review reads match the cards it summarises. Null for a window of plans made before the
     * key existed (every reader treats null as the UAE).
     */
    audience_region: z.string().nullable().default(null),
  })
  .loose()
export type WeeklyReviewWindow = z.infer<typeof weeklyReviewWindowSchema>

/** One published piece, as the report lists it. */
export const weeklyReviewPieceSchema = z
  .object({
    plan_date: z.string(),
    headline: z.string(),
    format: z.string().nullable().default(null),
    published_url: z.string().nullable().default(null),
    published_at: z.string().nullable().default(null),
  })
  .loose()
export type WeeklyReviewPiece = z.infer<typeof weeklyReviewPieceSchema>

/**
 * Why a number that a reader expects is not in this report.
 *
 * A stated absence, never an omission. `reach` reads `{ available: false }` for a reason that names
 * the vendor, because a report that simply leaves reach out reads as reach of zero — and the team
 * would then "learn" that the account is dead.
 */
export const weeklyReviewAbsenceSchema = z
  .object({
    available: z.literal(false).default(false),
    reason: z.string().max(500).default(''),
  })
  .loose()
export type WeeklyReviewAbsence = z.infer<typeof weeklyReviewAbsenceSchema>

/** Post for Me exposes no analytics endpoint at all. Written down once, read by the card. */
export const REACH_UNAVAILABLE_REASON =
  'Post for Me exposes no analytics, so reach, plays and impressions cannot be read.'

/** Without reach there is no measure that could rank one piece above another. */
export const BEST_AND_WORST_UNAVAILABLE_REASON =
  'Best and worst are left out until reach exists — with no numbers, ranking them would be a guess.'

/**
 * `editorial_weekly_reviews.report`.
 *
 * CUMULATIVE, never a week in isolation (U8's trap: reporting a week alone is how the team already
 * misleads itself). `reach_available` is false and stays false until someone builds analytics —
 * Post for Me exposes none, and a report that simply omits reach reads as zero reach.
 *
 * The seven scalars at the top are the WEEK's headline numbers, kept because U1 declared them and
 * a later reader may only want those. {@link weeklyReviewReportSchema.week} carries the same week in
 * full, and `cumulative` carries everything since the routine started. The mirrors are written from
 * the same window object in `buildWeeklyReview`, never counted a second way — two counts of one
 * thing is how a header ends up disagreeing with the paragraph under it.
 */
export const weeklyReviewReportSchema = z
  .object({
    /** Bumped when the shape changes in a way a renderer must branch on. */
    version: z.number().int().min(1).default(1),
    week_start: z.string().optional(),
    /** The Sunday that closes `week_start`'s week. */
    week_end: z.string().optional(),
    generated_at: z.string().optional(),
    /** The routine's own first day — the cumulative window's `from`, and "since" in the copy. */
    routine_started_on: z.string().optional(),
    /** True when the routine did not exist for the whole week (created mid-week). */
    partial_week: z.boolean().default(false),

    days_planned: z.number().int().min(0).optional(),
    days_confirmed_by_human: z.number().int().min(0).optional(),
    /** §7's measurement: if this is high, D5 is wrong and we can see it. */
    days_confirmed_by_silence: z.number().int().min(0).optional(),
    pieces_published: z.number().int().min(0).optional(),
    pieces_held: z.number().int().min(0).optional(),
    pieces_failed: z.number().int().min(0).optional(),

    week: weeklyReviewWindowSchema.default(() => weeklyReviewWindowSchema.parse({})),
    cumulative: weeklyReviewWindowSchema.default(() => weeklyReviewWindowSchema.parse({})),

    /** The week's published pieces, in the order they went out. */
    published_pieces: z.array(weeklyReviewPieceSchema).default([]),

    reach: weeklyReviewAbsenceSchema.default(() => ({
      available: false as const,
      reason: REACH_UNAVAILABLE_REASON,
    })),
    best_and_worst: weeklyReviewAbsenceSchema.default(() => ({
      available: false as const,
      reason: BEST_AND_WORST_UNAVAILABLE_REASON,
    })),

    reach_available: z.boolean().default(false),
    reach_note: z.string().max(500).optional(),
  })
  .loose()
export type WeeklyReviewReport = z.infer<typeof weeklyReviewReportSchema>

// ─── Defaults ────────────────────────────────────────────────────────────────────────────────────

/**
 * The routine every new workspace starts on. ⚠ These MUST match the column defaults in
 * `20260905_01_editorial_routines.sql`: the setup interview (U7) writes an explicit row and the
 * migration's defaults only cover columns nobody sent, so two different "default routine" answers
 * would be indistinguishable in production until a client noticed their card arriving at the wrong
 * hour. `routine-defaults-match-the-migration` in `__tests__/types.test.ts` pins the pair.
 */
/**
 * ENG-645 (U7) — the most pieces a routine may ask for in a day, weekday or weekend.
 *
 * MEASURED, not chosen. Andre's decision was 1–20 for every brand, and the database allows 20
 * (`20260915_01_editorial_routines_twenty_pieces.sql`). The morning answers in ONE model call under
 * `MORNING_TIMEOUT_MS` (90 s) with no second attempt on a timeout, and on Fintech Futures
 * (2026-09-14, claude-sonnet-5, effort low) the answer ran at ≈ 104 output tokens/s with ≈ 175 tokens
 * per item and reasoning that grows with the ask (0.9k at 2, 2.7k at 10, 3.4k at 20). A day with
 * twenty stories that all clear the bar projects to ≈ 9.8k tokens ≈ 94 s: a lost morning. Ten
 * projects to ≈ 71 s. So ten is the ceiling until a prompt or throughput change is measured again;
 * raising it is this constant plus a measurement recorded on the ticket, not a migration.
 *
 * Every limit on the number reads THIS: the setup screen, the interview route, the PATCH schema,
 * and the number of posting times the screen offers (one slot per piece).
 */
export const MAX_PIECES_PER_DAY = 10

/**
 * ENG-645 — what one trend scan costs, per platform. ENG-1142: US cents of usage (the price list's
 * $0.10). Charged in `morning-pack-loader.ts` and quoted by the setup screen; one name so the
 * quote cannot drift from the charge.
 */
export const TREND_SCAN_CREDITS = TREND_SCAN_CENTS

/**
 * ENG-1369 (Andre, 20 Oct: no price change) — scanned in the morning only, inside the morning run's
 * own price: a "Refresh today's card" (charged a scan per platform) still scans X and Reddit alone,
 * and the setup screen's quote counts only the platforms a refresh charges.
 */
export const MORNING_ONLY_SCAN_PLATFORMS: readonly string[] = Object.freeze(['instagram', 'tiktok'])

/** The scans a refresh runs, and charges: the routine's, less the morning-only ones. PURE. */
export function chargedScanPlatforms(scanPlatforms: readonly string[]): string[] {
  return scanPlatforms.filter((platform) => !MORNING_ONLY_SCAN_PLATFORMS.includes(platform))
}

/**
 * ENG-1007 — what the deadline does with picks nobody approved.
 *
 *   `publish` — silence approves the day (D5, the default and the only behaviour before ENG-1007)
 *   `hold`    — silence approves nothing: every pick still waiting is held with `no_approval`
 *
 * Mirrors `editorial_routines_deadline_silence_action_check` in
 * `20261002_02_editorial_routines_deadline_silence_action.sql`.
 */
export const DEADLINE_SILENCE_ACTIONS = ['publish', 'hold'] as const
export type DeadlineSilenceAction = (typeof DEADLINE_SILENCE_ACTIONS)[number]

/** A stored value this build does not know reads as the default, which is what the column holds. */
export function resolveDeadlineSilenceAction(value: string | null | undefined): DeadlineSilenceAction {
  return value === 'hold' ? 'hold' : 'publish'
}

export const ROUTINE_DEFAULTS = Object.freeze({
  timezone: 'Asia/Dubai',
  morning_time: '08:30',
  deadline_time: '11:00',
  slot_times: Object.freeze(['13:00', '17:00', '21:00']) as readonly string[],
  max_pieces: 3,
  silence_cap: 3,
  deadline_silence_action: 'publish' as DeadlineSilenceAction,
  weekend_max_pieces: 2,
  publish_enabled: true,
  platforms: Object.freeze(['instagram']) as readonly string[],
  // ENG-1369 — Instagram and TikTok are searched too (every routine, `20261020_03_scan_instagram_tiktok.sql`).
  scan_platforms: Object.freeze(['x', 'reddit', 'instagram', 'tiktok']) as readonly string[],
  format_preferences: Object.freeze({ prefer_clip_reel: true }) as FormatPreferences,
  // Built from OFF_LIMITS_KEYS, not retyped: a fifth topic class added to that list is off by
  // default here too, rather than silently arriving switched on.
  off_limits: Object.freeze(offLimitsSchema.parse({})) as OffLimits,
  cleared_footage_accounts: Object.freeze([]) as readonly ClearedFootageAccount[],
})

/**
 * How long a plan may sit in `planning` before the reaper calls the morning run dead.
 *
 * Twenty minutes, the same figure as `STALE_GUIDELINE_REGEN_MS`, and for the same reason: a plan
 * stuck in `planning` is TWO bugs — no card appears, and `(routine_id, plan_date)` UNIQUE means no
 * retry can claim the day either. The stuck card and the block are the same row.
 */
export const STALE_PLANNING_MS = 20 * 60 * 1000

// ─── Time-of-day and zone validation ─────────────────────────────────────────────────────────────

/** Postgres `time` arrives as `HH:MM:SS`; a form or a default may send `HH:MM`. Accept both. */
const TIME_OF_DAY_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/

export interface TimeOfDay {
  hour: number
  minute: number
  second: number
}

/**
 * Parse `HH:MM`, `HH:MM:SS` or `HH:MM:SS.ffffff` into whole units. THE one time validator.
 *
 * It lives in this zod-only module rather than in `time.ts` because {@link timeOfDaySchema} is
 * built from it, and the API boundary must reject exactly what the clock cannot read. Two
 * validators — a regex at the boundary and a parser in the runtime — is how a value passes
 * validation and then resolves to nothing. `time.ts` re-exports this.
 *
 * Returns `null` rather than a zeroed default on garbage: a slot time that silently became
 * midnight would publish a client's piece at 00:00 with nothing anywhere saying why.
 */
export function parseTimeOfDay(value: string | null | undefined): TimeOfDay | null {
  const match = TIME_OF_DAY_RE.exec((value ?? '').trim())
  if (!match) return null
  const hour = Number.parseInt(match[1], 10)
  const minute = Number.parseInt(match[2], 10)
  const second = match[3] ? Number.parseInt(match[3], 10) : 0
  if (hour > 23 || minute > 59 || second > 59) return null
  return { hour, minute, second }
}

/** Milliseconds since local midnight. The comparison unit for every window test. */
export function timeOfDayToMs(time: TimeOfDay): number {
  return ((time.hour * 60 + time.minute) * 60 + time.second) * 1000
}

/** A wall-clock time the routine's clock can actually resolve. Rejects `24:00`, `8:30am`, `''`. */
export const timeOfDaySchema = z.string().refine((value) => parseTimeOfDay(value) !== null, {
  message: 'expected a time of day as HH:MM or HH:MM:SS, hours 00-23',
})

/**
 * An IANA zone this runtime can actually format in.
 *
 * Validated at the WRITE boundary, not only when the clock is read. `Intl.DateTimeFormat` throws on
 * an unknown zone and `resolveRoutineTimezone` answers UTC for one — which silently moves a Gulf
 * client's whole editorial day by four hours. Storing the typo is what makes that permanent, so it
 * is refused here instead.
 *
 * `Intl` is a language global, not an import, so this keeps the module's zod-only import rule.
 */
export const ianaTimezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(
    (value) => {
      try {
        new Intl.DateTimeFormat('en-CA', { timeZone: value })
        return true
      } catch {
        return false
      }
    },
    { message: 'expected a valid IANA timezone, e.g. Asia/Dubai' },
  )

// ─── Row-shaped validation helpers ───────────────────────────────────────────────────────────────

/**
 * The routine fields a caller may set.
 *
 * ── What is deliberately NOT here ──
 * `status` — a routine's lifecycle moves only through `setRoutineStatus`, which stamps who stopped
 * it and why and refuses to bring an archived routine back. A patchable `status` would let the
 * settings form archive a routine with none of that recorded.
 * `owner_user_id` — set ONCE at creation from the workspace's `created_by`. It is the account the
 * routine publishes and spends as; letting a settings PATCH move it would let a staff member point
 * a client's routine at a different publisher.
 *
 * Every remaining field is optional because this is a PATCH: the setup interview, the pause switch
 * and the footage editor all write different subsets of one row, and a partial write must never
 * reset a column the caller did not mention. `.strict()` so a typo'd key is a validation error
 * rather than a field that quietly does nothing.
 *
 * The jsonb fields use their PATCH schemas, which carry no defaults — see
 * {@link formatPreferencesPatchSchema} for what injecting one would cost.
 */
export const routinePatchSchema = z
  .object({
    timezone: ianaTimezoneSchema.optional(),
    morning_time: timeOfDaySchema.optional(),
    deadline_time: timeOfDaySchema.optional(),
    // One slot per piece, so the slot list is bounded by the same number as the pieces.
    slot_times: z.array(timeOfDaySchema).min(1).max(MAX_PIECES_PER_DAY).optional(),
    max_pieces: z.number().int().min(1).max(MAX_PIECES_PER_DAY).optional(),
    silence_cap: z.number().int().min(0).max(MAX_PIECES_PER_DAY).optional(),
    deadline_silence_action: z.enum(DEADLINE_SILENCE_ACTIONS).optional(),
    weekend_max_pieces: z.number().int().min(0).max(MAX_PIECES_PER_DAY).optional(),
    // ENG-641 — the client's answer to "who is this for, and where". `null` clears it back to the
    // inference; absent leaves it alone, like every other key here.
    audience_label: z.string().trim().min(1).max(AUDIENCE_LABEL_MAX_CHARS).nullable().optional(),
    audience_region: z.enum(AUDIENCE_REGIONS).nullable().optional(),
    publish_enabled: z.boolean().optional(),
    platforms: z.array(z.string().min(1).max(40)).min(1).optional(),
    scan_platforms: z.array(z.string().min(1).max(40)).optional(),
    format_preferences: formatPreferencesPatchSchema.optional(),
    off_limits: offLimitsPatchSchema.optional(),
    cleared_footage_accounts: clearedFootageAccountsPatchSchema.optional(),
  })
  .strict()
  .superRefine((patch, ctx) => {
    // Mirrors the DB's `editorial_routines_deadline_after_morning`. Without it a bad pair reaches
    // Postgres, comes back as a 23514, and the API answers 500 for what is a form error the client
    // can fix. Only checked when BOTH are present: a patch that moves one of them alone is checked
    // against the stored value by the database, which is the only place that knows it.
    if (patch.morning_time === undefined || patch.deadline_time === undefined) return
    const morning = parseTimeOfDay(patch.morning_time)
    const deadline = parseTimeOfDay(patch.deadline_time)
    if (!morning || !deadline) return
    if (timeOfDayToMs(deadline) <= timeOfDayToMs(morning)) {
      ctx.addIssue({
        code: 'custom',
        path: ['deadline_time'],
        message: 'deadline_time must be later in the day than morning_time',
      })
    }
  })
export type RoutinePatch = z.infer<typeof routinePatchSchema>

/**
 * One line the morning run proposes. `reason` is required and is the product: it is what a client
 * reads and disagrees with. A pick with an empty reason is a card with nothing on it.
 */
export const planItemDraftSchema = z.object({
  headline: z.string().min(1).max(500),
  angle: z.string().max(2000).nullish(),
  bucket: itemBucketSchema.nullish(),
  format: itemFormatSchema.nullish(),
  slide_count: z.number().int().min(1).max(10).nullish(),
  slot_time: timeOfDaySchema.nullish(),
  sources: planSourcesSchema.default([]),
  reason: z.string().min(1).max(4000),
  scores: planScoresSchema.nullish(),
  risk_flag: z.boolean().default(false),
  risk_note: z.string().max(2000).nullish(),
  material: itemMaterialSchema.default({}),
  rejection_gate: z.string().max(40).nullish(),
  rejection_reason: z.string().max(2000).nullish(),
})
export type PlanItemDraft = z.infer<typeof planItemDraftSchema>
