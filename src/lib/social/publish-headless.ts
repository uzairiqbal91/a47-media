/**
 * ENG-536 (U5 of the ENG-529 daily editorial routine) — the ONE server-side publisher.
 *
 * ─── What this module changes, and what it deliberately does not ───
 *
 * It changes WHO may call the publisher. It does not change WHAT is checked.
 *
 * Before this file existed, publishing to a real social account required a browser session:
 * `POST /api/social/post` reads `supabase.auth.getUser()` and `user.id` is load-bearing in five
 * places (the workspace/onboarding gate, the compliance actor ×2, `content_output_posts.publisher_id`
 * and the auto-disconnect scope). The daily routine has no browser session — it publishes from a
 * cron at each pick's slot time, authorized by the decision the client (or the silence deadline)
 * already recorded on the daily plan row. So the gate stack had to become callable without a
 * request, with the human decider passed in explicitly rather than read off a cookie.
 *
 * Every gate the HTTP route ran still runs here, in the same order, with the same refusal strings:
 * the workspace/onboarding gate, the format matrix, the caption preflight, the research-source
 * provenance gate, the editorial approval gate, the connection lookup and the compliance chokepoint.
 * Two gates are ADDED, because this is now the single publisher and the other publish surfaces
 * already applied them:
 *
 *   - the ENG-197 carousel QA gate (`carouselRequiresQaEvidence`), enforced until now only on
 *     `/api/content-feed/[id]/publish` and the review route — so a carousel whose slides never
 *     rendered could reach a live Instagram account through `/api/social/post`; and
 *   - the ENG-171 publish-time claim check, enforced until now on the content-feed publish, the
 *     WordPress publish and the agent's own `publish_content`. It is a no-op for every non-`factual`
 *     class and for any output with no resolvable article body (every carousel and every reel), so
 *     on the Instagram path it costs nothing and guards the text case the route left open.
 *
 * ─── Who is allowed to call it ───
 *
 * The agent's `publish_content` tool stays `availability: 'gated'` + `headless: 'forbidden'`. An LLM
 * must never be one hallucinated tool call away from a client's live account, and nothing in this
 * file relaxes that: `HEADLESS_FORBIDDEN_TOOLS` and the registration are untouched. The tool routes
 * THROUGH this function only so that, if a human ever opens the gate for a workspace, the write it
 * performs is the correct one — the old executor upserted `content_output_posts` with
 * `status: 'pending'` (a value the CHECK constraint `queued|uploading|completed|failed` rejects) and
 * no `publisher_id`, then flipped `review_status` to `published` without ever contacting Post for Me.
 *
 * ─── The durable-effect rule at the submission seam ───
 *
 * `createPost` is an external effect. Once it has been called, a LOST response (a timeout, an
 * aborted socket — anything that never produced an HTTP status) is INDETERMINATE, not failed:
 * `docs/engineering/critical-invariants.md` — "`indeterminate` is not `failed`". So the row is left
 * at `uploading` with no `external_id`, the caller is told `submitted: 'unknown'`, and nothing here
 * retries.
 *
 * A missing `POSTFORME_API_KEY` is not that case. The client throws before any request, so the
 * provider cannot have accepted the post. ENG-1816 marks that row failed with a readable reason.
 *
 * That is only half a design without an observer, so ENG-536 built one:
 * `reconcileLostSubmissions` (`src/lib/social/reconcile-lost-submissions.ts`), run every minute
 * from `/api/cron/poll-postforme-posts`, asks Post for Me for a post carrying OUR `external_id`
 * (the `content_outputs.id`) and either adopts the provider id it finds — after which ordinary
 * settlement runs — or, ONLY once the provider has denied the post for 30 minutes, marks the row
 * failed. Nothing flips such a row on a timer any more.
 *
 * A DEFINITE provider rejection (a `pfmError`, i.e. we saw a status) is a real failure and takes
 * the historical path: auto-disconnect on an auth signature, then `handlePostFailure`.
 *
 * ─── What settlement does and does NOT change ───
 *
 * `content_output_posts.status` is the social truth (see `critical-invariants.md`), and the webhook
 * and the poll cron move it `uploading → completed | failed`. For a REGULATED piece they also drive
 * the compliance rollup (`rollupFromPosts`).
 *
 * `content_outputs.review_status` is NOT touched HERE. The flip to `'published'` happens at the
 * routine's publish settlement (`editorial/sweep/publish-settlement.ts`, ENG-713) when the post row
 * reads `completed` — the same value the internal content-feed publish writes, so the two writers
 * agree. Historically no social surface wrote it (the agent executor appeared to, but its
 * `content_output_posts` upsert violated the status CHECK and returned first). A published piece
 * is still admitted by `blockedByApprovalGate`, so re-publishing another channel keeps working.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { blockedByCancelledPlanItem, readAutoApprovalChecks } from '@/lib/editorial/sweep/approve-from-plan'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME, SOURCE_VIDEO_FRAME_UNCONFIRMED } from '@/lib/content/carousel-subject-requirement'
import { AI_PERSON_LIKENESS_CODE, PERSON_CHECK_CODES, PERSON_CHECK_SHOWS, PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, PICTURE_PERSON_UNDECIDED_CODE } from '@/lib/content/no-photo-picture-subject'
import { activeLessonFindings, lessonCheckHold } from '@/lib/learning/lesson-check'
import { loadActiveLessonIds } from '@/lib/learning/lessons'
import {
  APPROVAL_REQUIRED_MESSAGE,
  blockedByApprovalGate,
  verifyContentOutputOwnership,
  verifyContentOutputWorkspace,
} from '@/lib/social/verify-ownership'
import type { ContentOutputDetails } from '@/types/content-output'
import {
  tryClaimPostUpload,
  handlePostFailure,
  matchesAuthPattern,
  getErrorMessage,
  type SocialPlatform,
} from '@/lib/social/post-helpers'
import {
  createPost,
  isPostformeKeyMissing,
  isTokenExpiredError,
  extractPfmError,
  POSTFORME_NOT_SET_UP_MESSAGE,
  redactVendorLog,
  type PlatformConfigurations,
} from '@/lib/social/postforme-client'
import { connectionRefusalMessage, isMoreThanOneRow, verifyPostingConnection, type PostingConnection } from '@/lib/social/connection-ownership'
import { extractPostizError, isPostizTokenError } from '@/lib/social/postiz-client'
import { createPost as createPostizPost } from '@/lib/social/postiz-client'
import { preparePostizSubmission } from '@/lib/social/postiz-publish'
import { isPostizConfigured } from '@/lib/social/social-vendor'
import { placeSignedMediaForVendor } from '@/lib/social/postforme-media'
import { contentFolderRunIdFromUrl, prepareMediaForPostForMe } from '@/lib/social/prepare-media'
import {
  assertVendorMediaFetchable,
  isBareVendorInvalidRequest,
  postingFailureForPerson,
  vendorMediaNoun,
  vendorMediaUnreadable,
  vendorMediaUrls,
} from '@/lib/social/vendor-media'
import { dedupeCarouselSlides, keptSlideForRawIndex } from '@/lib/mcp/post-it-policy'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { applyCaptionSources } from '@/lib/content/publish-sources'
import { withSlideshowCarouselCaption } from '@/lib/clip-reel/slideshow-caption'
import { captionLength, platformCaptionLimit } from '@/lib/social/fit-caption'
import { captionPlaceholder, captionPlaceholderMessage } from '@/lib/social/caption-placeholder'
import { recordPublishRefusal, type PublishRefusalSurface } from '@/lib/content/publish-refusals'
import { ROUTINE_PLATFORM, scheduledSlotFor, scheduledSlotMessage } from '@/lib/editorial/scheduled-slot'
import { beginPublishing } from '@/lib/compliance/publish-state'
import {
  resolveWorkspaceActor,
  type WorkspaceActorResult,
} from '@/lib/workspace/resolve-workspace-actor'
import { getPostablePlatforms, readChosenSlide, X_IMAGE_LIMIT, type PostType } from '@/lib/social/posting-registry'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { ARTICLE_PICTURES_PENDING_CODE, articlePicturesRefusal } from '@/lib/content/article-pictures-state'
import { checkClaimsOnce, type ClaimCheckCache } from '@/lib/content/claim-check-cache'
import { resolveArticleBody } from '@/lib/content/article-body'
import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'
import { isStyledVideoContent, isVideoCarouselContent } from '@/lib/content/agent-media-kinds'
import { styledVideoContent, styledVideoNotPostable } from '@/lib/content/styled-video'
import { staleVideoCarouselReason } from '@/lib/clip-reel/video-carousel-source'
import { figuresAddedSinceApproval, inventedNumbersSentence, numberCheckHold } from '@/lib/content/source-numbers'
import { loadBrandClaimsForOutput } from '@/lib/content/brand-claim-gate'
import { HELD_REASONS, type PublishReviewHold } from '@/lib/editorial/types'

export const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
}

// ─── The public contract ─────────────────────────────────────

/**
 * Why this publish is allowed to happen without a browser session.
 *
 * `daily_routine` is the ENG-529 case: the plan row records who confirmed the day's picks (a human
 * tap, or the 11:00 silence deadline), and THAT recorded decision — not the cron — is the authority.
 * `operator` is `POST /api/social/post`, which authenticates first and then delegates. `agent_tool`
 * is the agent's `publish_content`, still gated and still headless-forbidden.
 */
export type PublishReason =
  | {
      kind: 'daily_routine'
      planId: string
      planItemId: string
      /** `human` = the client tapped Confirm; `silence` = the deadline confirmed it for them. */
      decisionKind: 'human' | 'silence'
    }
  | { kind: 'operator' }
  | { kind: 'agent_tool'; taskId: string; approvalId?: string }

export type PublishRefusalCode =
  | 'not_found'
  | 'wrong_workspace'
  | 'not_onboarded'
  | 'approval_gate'
  | 'sources_required'
  | 'claim_check'
  | 'caption_too_long'
  | 'caption_required'
  /** ENG-2325 — the saved caption is no longer the one this publish was built from (or previewed). Nothing was sent. */
  | 'caption_changed'
  /** ENG-2344 — with nobody in front of it, a caption with a blank to fill in. Not broken — waiting. */
  | 'caption_has_blank'
  | 'qa_gate'
  /**
   * ENG-615 / ENG-712 / ENG-889 — an unattended routine publish of a carousel whose slide check
   * wants a person; ENG-987 — a figure its sources (or the operator's words) do not hold, with no
   * person's approval. ENG-1005: each problem refuses with its OWN code, which is also the plan
   * row's `held_reason` (`PUBLISH_REVIEW_HOLDS`); the slide checks used to share
   * `template_fallback_review`. Not broken — waiting.
   */
  | PublishReviewHold
  /**
   * ENG-893 — an unattended routine publish of the client's own copy while a claim in it no source
   * supports is flagged and no person has approved it. Not broken — waiting.
   */
  | 'claims_review'
  /** ENG-859 — an article whose cover / in-body pictures are still being made. Not broken — waiting. */
  | 'pictures_pending'
  | 'not_postable'
  | 'no_connection'
  | 'connection_ambiguous'
  | 'compliance_blocked'
  | 'already_in_flight'
  /**
   * ENG-1666 — a hand post (operator, agent, v1) to Instagram of a piece Today still has booked.
   * The routine never meets it: its own publish IS the slot.
   */
  | 'scheduled_in_plan'
  | 'provider_error'
  | 'media_error'
  /** ENG-2492 — a picture of another run, refused before anything is claimed. */
  | 'media_not_own'
  /** ENG-2492 — the pictures' owner could not be read: try again. Never a pass. */
  | 'media_unverified'

/** Which gate refused, for logs and for the plan row's `held_reason`. */
export type PublishRefusalGateName =
  | 'lookup'
  | 'workspace'
  | 'format'
  | 'carousel_qa'
  | 'pictures'
  | 'caption'
  | 'sources'
  | 'claim_check'
  | 'approval'
  | 'connection'
  | 'compliance'
  | 'concurrency'
  | 'schedule'
  | 'provider'
  | 'media'

export interface PublishRefusalDetail {
  code: PublishRefusalCode
  /** The human sentence. For a compliance block this is the guard's own reason, preserved verbatim. */
  reason: string
  gate: PublishRefusalGateName
}

export interface PublishHeadlessSuccess {
  ok: true
  status: 'uploading'
  /** `content_output_posts.id` for the claimed row, or null when the id could not be read back. */
  postRowId: string | null
  /** The PROVIDER's post id — what the webhook and the poll cron correlate on. */
  externalId: string
  sourcesOmitted: boolean
  /** ENG-2489 — this call wrote the `approveAs` approval. The caller undoes it on a refusal. */
  approvalStamped?: boolean
}

export interface PublishHeadlessFailure {
  ok: false
  refusal: PublishRefusalDetail
  /**
   * Present ONLY when `createPost` was already called and its response was lost. The row is left at
   * `uploading` with no `external_id`; do NOT retry, do NOT refund, do NOT mark it failed.
   */
  submitted?: 'unknown'
  /**
   * The HTTP status/body `POST /api/social/post` returns for this refusal, so the route can keep its
   * historical contract byte-for-byte while owning none of the logic. Framework-agnostic on purpose.
   */
  http?: { status: number; body: Record<string, unknown> }
  /**
   * A failed {@link resolveWorkspaceActor}, forwarded so the route can emit the exact response
   * `workspaceActorErrorResponse` produces (403 vs 500, and the onboarding body) rather than a copy
   * of it that can drift.
   */
  actorFailure?: Exclude<WorkspaceActorResult, { ok: true }>
  /** ENG-2489 — this call wrote the `approveAs` approval before refusing. The caller undoes it. */
  approvalStamped?: boolean
}

export type PublishHeadlessResult = PublishHeadlessSuccess | PublishHeadlessFailure

export interface PublishHeadlessInput {
  contentOutputId: string
  /**
   * Binds the output to this exact client. Every non-operator caller supplies it; `/api/social/post`
   * may omit it for genuinely self-serve content, whose `client_workspace_id` is NULL by design.
   * It can only NARROW the lookup — it is never what any gate reads.
   */
  workspaceId?: string | null
  platform: SocialPlatform
  /**
   * The HUMAN whose decision authorizes this publish: the recorded decider for a `human`
   * confirmation, the routine's owner for a `silence` one, the signed-in operator on the HTTP route.
   * This is what the workspace gate, `assertPublishAllowed` and `beginPublishing` receive.
   */
  actorUserId: string
  /**
   * The account the post is BOOKED to — `content_output_posts.publisher_id` and the recipient of a
   * failure notification. For the routine this is the routine owner, which is why it is a separate
   * field from `actorUserId`: a client who confirms someone else's plan must not become the
   * publisher of record.
   */
  publisherUserId: string
  /** Narrows the format matrix when the caller knows which post type it wants. */
  postType?: string
  /** Operator composer fields (`text`/`caption`/`commentary`, `title`, `placement`). */
  payload?: Record<string, unknown> | null
  /** Instagram placement override. Defaults to `reels` for a video post, `timeline` otherwise. */
  placement?: 'reels' | 'timeline'
  /** Only a literal `false` omits the research-source block; regulated clients ignore it entirely. */
  includeSources?: boolean
  /** Publish exactly this caption, before the source block is appended. */
  captionOverride?: string
  /**
   * ENG-2325 — the caption a person saw in a preview (post_it). Refused before anything is claimed when
   * it is not the one this would post.
   */
  expectedCaption?: string
  /**
   * ENG-1666 — the operator was told this piece is booked on Today and pressed "Post now anyway".
   * Never honoured when the story has a video carousel chosen (never both).
   */
  postNow?: boolean
  /**
   * ENG-2231 — a machine integration (the v1 API key) is publishing, with no person in front of the piece. A
   * piece carrying an AI likeness of a real person is refused: a person posts it from A47 after looking at it.
   */
  machineActor?: boolean
  /**
   * ENG-2489 — post_it: this person's post IS the approval of a draft or waiting piece. The checks run as
   * if it were approved, and the approval is written only once every check before the compliance
   * chokepoint has passed (a compare-and-swap from draft / pending_review, so a reject in between wins).
   * `approvalStamped` on the result says it was written, so the caller can undo it on a later refusal.
   */
  approveAs?: string
  /**
   * ENG-2490 — the claim verdicts of this whole request (one per piece, whatever the platform). The agent
   * passes one cache to every platform's call, so the paid judge runs once per post. Server-made only.
   */
  claimCache?: ClaimCheckCache
  reason: PublishReason
}

// ─── Internals ───────────────────────────────────────────────

/**
 * Which `publish_refusals.surface` a caller writes under.
 *
 * Spelled out per branch rather than resolved from a map so the ENG-298 AE9 source check can still
 * see each surface named in the file that writes it.
 */
function refusalSurfaceFor(reason: PublishReason): PublishRefusalSurface {
  switch (reason.kind) {
    case 'operator':
      return 'social_post'
    case 'agent_tool':
      return 'agent_publish_content'
    case 'daily_routine':
      return 'daily_routine'
  }
}

/** A one-line, PII-free description of the authority for a publish, for logs. */
function describeReason(reason: PublishReason): Record<string, unknown> {
  switch (reason.kind) {
    case 'daily_routine':
      return {
        reasonKind: reason.kind,
        planId: reason.planId,
        planItemId: reason.planItemId,
        decisionKind: reason.decisionKind,
      }
    case 'agent_tool':
      return { reasonKind: reason.kind, taskId: reason.taskId, approvalId: reason.approvalId ?? null }
    case 'operator':
      return { reasonKind: reason.kind }
  }
}

function refuse(
  code: PublishRefusalCode,
  gate: PublishRefusalGateName,
  reason: string,
  http?: { status: number; body: Record<string, unknown> },
  extra?: Partial<PublishHeadlessFailure>,
): PublishHeadlessFailure {
  return { ok: false, refusal: { code, reason, gate }, ...(http ? { http } : {}), ...extra }
}

/** Everything the submission phase needs, and nothing it has to re-derive. */
export interface PreparedPublish {
  ok: true
  service: SupabaseClient
  input: PublishHeadlessInput
  output: ContentOutputDetails
  /** SERVER-owned workspace id. Every gate and the connection lookup key on this one value. */
  gatedWorkspaceId: string | null
  platform: SocialPlatform
  postType: PostType
  /** 0-based picture on an image carousel. Null sends the whole set (X still keeps its first 4). */
  slideIndex: number | null
  caption: string
  sourcesOmitted: boolean
  pfmAccountId: string
  /** `content_output_posts.id` for the row this call claimed, when it could be read back. */
  postRowId: string | null
  /** `runs.publisher_id` for this output. Studio files must live under this folder. */
  publisherId: string | null
  /** ENG-2489 — the `approveAs` approval was written by this call. */
  approvalStamped?: boolean
}

export type PreparePublishResult = PreparedPublish | PublishHeadlessFailure

/**
 * The slide-check codes that hold an unattended routine publish for a person, each with the held
 * reason it refuses with (ENG-1005 — one reason per problem, never a shared one) and the sentence
 * for the refusal. First match decides, so the order is the order a reviewer should look.
 *
 * `carouselOnly`: a single-image Graphic keeps ENG-708's behaviour for the painted codes, where
 * they are review notes, not holds (ENG-889 round 3).
 */
const ROUTINE_SLIDE_REVIEW_HOLDS: ReadonlyArray<{
  qaCode: string
  hold: PublishReviewHold
  message: string
  carouselOnly: boolean
}> = [
  // ENG-2231 (Andre, 22 Nov) — first: an AI likeness of a real person no real photo was found for. Never posted
  // unattended until a person has looked at it; on a carousel or a single Graphic alike.
  { qaCode: AI_PERSON_LIKENESS_CODE, hold: HELD_REASONS.paintedPersonNeedsReview, carouselOnly: false, message: 'One slide shows an AI-made image of a real person, because no real photo of them was found — check it really looks like them before it publishes.' },
  // ENG-2231 (closing-slide gap) — an editor's picture note named someone nobody could confirm: the picture leaves
  // people out, and a person checks it before it posts.
  { qaCode: PICTURE_NOTE_PERSON_UNCONFIRMED_CODE, hold: HELD_REASONS.paintedPersonNeedsReview, carouselOnly: false, message: 'One slide\'s picture note names someone who could not be confirmed as a real person, so its picture leaves people out — check it before it publishes.' },
  // ENG-2231 (graphic defence) — the brief names someone and the picture shows a person nobody decided about.
  { qaCode: PICTURE_PERSON_UNDECIDED_CODE, hold: HELD_REASONS.paintedPersonNeedsReview, carouselOnly: false, message: 'The picture shows a person, and its brief names someone, but it carries no AI-image label and no decision about who it is — check who it shows before it publishes.' },
  // ENG-1893 — first: who is in a photo is the costliest thing to get wrong. A still from the piece's
  // own video on a slide naming a person, its face unconfirmed (`SOURCE_VIDEO_FRAME_UNCONFIRMED`).
  { qaCode: SOURCE_VIDEO_FRAME_UNCONFIRMED, hold: HELD_REASONS.sourceVideoFrameNeedsCheck, carouselOnly: false, message: 'One slide shows a still from the video this piece was made from, and the person it names could not be confirmed in it — check the photo before it publishes.' },
  // ENG-2385 (Andre, 26 Nov) — a portrait of the person on a slide that mentions an event: a person looks before it posts unattended.
  { qaCode: NAMED_PERSON_PORTRAIT, hold: HELD_REASONS.portraitNotEventPhoto, carouselOnly: false, message: 'The photo is a portrait, not a photo of the event — check it really is them, and that it suits the slide, before it publishes.' },
  // ENG-2402 — a photo whose page names the person only by a short form of their name ("Rupa Biswas" for "Rupa Biswas Sen").
  { qaCode: PERSON_NAMED_BY_SHORT_NAME, hold: HELD_REASONS.shortNameNeedsCheck, carouselOnly: false, message: 'One slide\'s photo was found under a shorter form of the person\'s name — check it really is them before it publishes.' },
  // ENG-2444 (Andre, 27 Nov) — a portrait on a slide naming no event, which only its own page names as the person.
  { qaCode: NAMED_PERSON_PAGE_PORTRAIT, hold: HELD_REASONS.pagePortraitNeedsCheck, carouselOnly: false, message: 'One slide\'s photo is a portrait found by its page\'s caption, not confirmed from the photo itself — check it really is them, and that it suits the slide, before it publishes.' },
  // ENG-2337 — words in a script the template cannot draw (Urdu and Arabic it can). Before the template hold it always comes with.
  { qaCode: 'undrawable_script', hold: HELD_REASONS.slideScriptNotDrawn, carouselOnly: true, message: 'One slide has words in a script we can\'t draw properly — retry that slide or change its words before it publishes.' },
  // ENG-2430 (Andre, 27 Nov) — a template cover whose own headline was cut to fit ("KETTLE"). Before the template hold it
  // always comes with, so Today names the cut headline.
  { qaCode: 'cover_headline_cut', hold: HELD_REASONS.coverHeadlineCut, carouselOnly: false, message: 'The cover\'s headline was too long for its space even at the smallest readable size, so only part of it shows — shorten the headline before it publishes.' },
  // ENG-615 — a refused slide was drawn with the brand template. ENG-985 — or one whose painted picture
  // looked like a real photo of people or signs, drawn text-only.
  { qaCode: 'html_fallback', hold: HELD_REASONS.templateFallbackNeedsReview, carouselOnly: false, message: 'One slide was drawn with your template because the image tool would not draw it, drew its words off the edge, or painted a picture that looked like a real photo — have a look before it publishes.' },
  // ENG-712 — the painted slide's words left the safe area and the template could not be composed.
  { qaCode: 'text_outside_safe_area', hold: HELD_REASONS.textNearEdgeNeedsReview, carouselOnly: false, message: 'One slide has words too close to its edge — have a look before it publishes.' },
  // ENG-889 — the painted-slide review codes.
  { qaCode: 'painted_person_without_source', hold: HELD_REASONS.paintedPersonNeedsReview, carouselOnly: true, message: 'One slide was painted as a photo of a person with no real photo behind it — have a look before it publishes.' },
  // ENG-2231 — a box edit's people checks, on a carousel slide or a single Graphic alike: never a silent pass.
  { qaCode: 'edited_person_drawn', hold: HELD_REASONS.editedPersonDrawn, carouselOnly: false, message: 'An edit drew a person on this post who could be taken for a real individual — have a look before it publishes.' },
  { qaCode: 'edited_real_face_changed', hold: HELD_REASONS.editedRealFaceChanged, carouselOnly: false, message: 'An edit changed the face of a person in a real photo on this post — have a look before it publishes.' },
  { qaCode: 'edited_face_restored', hold: HELD_REASONS.editedRealFaceChanged, carouselOnly: false, message: 'An edit touched a person in a real photo on this post; their face was put back as it was — check it is still the right person before it publishes.' },
  { qaCode: 'edited_person_unchecked', hold: HELD_REASONS.editedPersonUnchecked, carouselOnly: false, message: 'This post was edited, and it could not be checked for a drawn person — have a look before it publishes.' },
  // ENG-2292 (Andre, 23 Nov) — the drawn backup shipped among photos: one picture style, or a person approves it.
  { qaCode: 'drawn_in_photo_carousel', hold: HELD_REASONS.drawnInPhotoCarousel, carouselOnly: true, message: 'One slide is a drawing in a carousel of photos, because its photo-style picture failed its check — retry it or approve it before it publishes.' },
  // ENG-2431 (Andre, 27 Nov) — a slide naming a real venue or landmark is drawn, never an AI photo of it: among photos, held the same way.
  { qaCode: 'landmark_drawn_among_photos', hold: HELD_REASONS.drawnInPhotoCarousel, carouselOnly: true, message: 'One slide is a drawing in a carousel of photos, because it names a real place such as a stadium or landmark and we never make a realistic AI photo of one — approve it before it publishes.' },
  { qaCode: 'painted_artwork_reads_as_photo', hold: HELD_REASONS.paintedArtworkLooksLikePhoto, carouselOnly: true, message: 'One slide was meant to be painted artwork, not a photo, but it looks like a real photograph — have a look before it publishes.' },
  // ENG-985 — only when the text-only template could not be drawn: the photo-like paint shipped.
  { qaCode: 'painted_photoreal_people_or_signs', hold: HELD_REASONS.paintedArtworkLooksLikePhoto, carouselOnly: true, message: 'One slide was painted as a photo of people or invented writing (or, on an artwork slide, signs or buildings) with no real photo behind it — have a look before it publishes.' },
  // ENG-1346 — its repaint as an illustration shipped with its words checked but its picture unchecked.
  { qaCode: 'painted_picture_unchecked', hold: HELD_REASONS.paintedPictureUnchecked, carouselOnly: true, message: 'One slide was repainted as an illustration, but its picture could not be checked for a real-photo look — have a look before it publishes.' },
  // ENG-1501 — a repeated picture still standing after the deck's one repeat repaint.
  { qaCode: 'artwork_repeats_cover_subject', hold: HELD_REASONS.paintedPictureRepeated, carouselOnly: true, message: 'Two slides show the same picture — have a look before it publishes.' },
  { qaCode: 'artwork_repeats_other_slide', hold: HELD_REASONS.paintedPictureRepeated, carouselOnly: true, message: 'Two slides show the same picture — have a look before it publishes.' },
  // ENG-1804 — words on the painted cover too close in colour to the picture behind them, measured.
  { qaCode: 'cover_words_hard_to_read', hold: HELD_REASONS.coverWordsHardToRead, carouselOnly: true, message: 'Some words on the cover are hard to read against the picture behind them — have a look before it publishes.' },
  // ENG-2036 — the same on another painted slide, still so after its one repaint.
  { qaCode: 'slide_words_hard_to_read', hold: HELD_REASONS.slideWordsHardToRead, carouselOnly: true, message: 'Some words on one slide are hard to read against the picture behind them — have a look before it publishes.' },
  // ENG-2376 — the stamped logo covers words of the copy, and no clear place was found for it.
  { qaCode: 'logo_over_words', hold: HELD_REASONS.logoOverWords, carouselOnly: true, message: 'The logo covers some words on one slide, and we did not find a clear place to move it to — have a look before it publishes.' },
  // ENG-2440 — the stamped logo sits on the brand's product, and no clear place was found for it.
  { qaCode: 'logo_over_product', hold: HELD_REASONS.logoOverProduct, carouselOnly: true, message: 'The logo sits on your product on one slide, and we did not find a clear place to move it to — have a look before it publishes.' },
  // ENG-2330 (Andre, 27 Nov) — a product slide whose product no saved photo shows is painted with none: a person fixes it.
  { qaCode: 'brand_product_not_shown', hold: HELD_REASONS.brandProductNotShown, carouselOnly: true, message: 'One slide is about a product of yours that none of your saved product photos shows, so it shows no product — add a photo of it in Brand Setup or change the slide before it publishes.' },
  { qaCode: 'painted_text_mismatch', hold: HELD_REASONS.paintedWordsMismatch, carouselOnly: true, message: 'The words painted on one slide do not match its copy — have a look before it publishes.' },
  { qaCode: 'style_text_only_slide', hold: HELD_REASONS.textOnlySlideNeedsReview, carouselOnly: true, message: 'One slide came out as text only where the style shows a picture — have a look before it publishes.' },
  // ENG-2229 — a deck-layout slide that should have had a picture got none (no photo, and none could be drawn).
  { qaCode: 'deck_no_picture', hold: HELD_REASONS.textOnlySlideNeedsReview, carouselOnly: true, message: 'One slide has no picture behind its words — have a look before it publishes.' },
  // ENG-2229 — words on a deck-layout slide that still do not contrast with what is behind them.
  { qaCode: 'deck_words_low_contrast', hold: HELD_REASONS.slideWordsHardToRead, carouselOnly: true, message: 'Some words on one slide are hard to read against what is behind them — have a look before it publishes.' },
  // ENG-2229 — a deck-layout slide whose words are set below the readable minimum.
  { qaCode: 'deck_words_too_small', hold: HELD_REASONS.slideWordsHardToRead, carouselOnly: true, message: 'The words on one slide are smaller than our readable minimum — have a look before it publishes.' },
  // ENG-2229 — a deck-layout slide whose words needed more room than its template gives, so they run over its picture.
  { qaCode: 'deck_text_over_template', hold: HELD_REASONS.slideWordsHardToRead, carouselOnly: true, message: 'The words on one slide run over its picture because they needed more room than the style gives them — have a look before it publishes.' },
  // ENG-2229 — the deck layout had to cut words to fit a slide.
  { qaCode: 'deck_words_cut', hold: HELD_REASONS.paintedWordsCut, carouselOnly: true, message: 'Some words on one slide did not fit and were cut — have a look before it publishes.' },
  // ENG-2413 (Andre, 26 Nov) — a template's second line was too long for its box and ends on "…": a person shortens
  // it before an unattended post goes out. Low in the list, with the other cut words, so a graver hold is the one named.
  { qaCode: 'secondary_body_shortened', hold: HELD_REASONS.secondaryLineShortened, carouselOnly: false, message: 'A second line of text on one slide was too long for its space and ends with "…" — shorten its words before it publishes.' },
  { qaCode: 'word_check_unavailable', hold: HELD_REASONS.wordCheckUnavailable, carouselOnly: true, message: 'The words painted on one slide could not be checked against its copy — have a look before it publishes.' },
  { qaCode: 'painted_text_cut_at_edge', hold: HELD_REASONS.paintedWordsCut, carouselOnly: true, message: 'Words painted on one slide run off its edge — have a look before it publishes.' },
]

const VIDEO_POST_TYPES: ReadonlySet<string> = new Set(['video', 'reel', 'video_tweet'])

const IMAGE_POST_TYPES: ReadonlySet<string> = new Set([
  'image_tweet',
  'single_photo',
  'multi_photo',
  'single_image',
  'carousel',
  'single_image_li',
  'multi_image_li',
])

/**
 * PHASE ONE — every gate, ending with the atomic `uploading` claim.
 *
 * Nothing outward-facing happens here: on any refusal the piece has not been submitted anywhere and
 * the caller may safely try again later. The order is the order `/api/social/post` has always run,
 * and it is load-bearing — a refusal AFTER `beginPublishing` strands a regulated piece in the
 * `publishing` state with no automatic exit, which is why the connection lookup sits above the
 * chokepoint and the chokepoint sits above the claim.
 */
/**
 * Did a PERSON approve this piece? The plan's stamp writes `reviewed_by = NULL`; a person's approval
 * names them. ENG-987 and ENG-989 hold an unattended routine publish until one did.
 */
async function approvedByPerson(service: SupabaseClient, contentOutputId: string): Promise<boolean> {
  return (await personApproval(service, contentOutputId)) !== null
}

async function personApproval(service: SupabaseClient, contentOutputId: string): Promise<{ reviewedAt: string | null } | null> {
  const { data } = await service
    .from('content_outputs')
    .select('review_status, reviewed_by, reviewed_at')
    .eq('id', contentOutputId)
    .maybeSingle()
  const reviewed = data as { review_status?: string | null; reviewed_by?: string | null; reviewed_at?: string | null } | null
  return reviewed?.review_status === 'approved' && reviewed.reviewed_by ? { reviewedAt: reviewed.reviewed_at ?? null } : null
}

export interface ContentGateOptions {
  /** An API key or machine caller. Its approval proves no person looked (ENG-2231). */
  machineActor: boolean
  /** Set only for an unattended routine publish, whose slide-check holds wait for a person. */
  routine: { isGraphic: boolean } | null
}

export type ContentGateResult =
  | { ok: true; exemptedAsRegulated: boolean }
  | PublishHeadlessFailure

/** The checks behind {@link checkContentGates} and {@link listContentGateBlockers}: one list, two readers. */
async function evaluateContentGates(
  service: SupabaseClient,
  output: ContentOutputDetails,
  options: ContentGateOptions,
  /** false: stop at the first refusal (a publish). true: collect every one (ENG-2491, the v1 read). */
  all: boolean,
): Promise<{ failures: PublishHeadlessFailure[]; exemptedAsRegulated: boolean }> {
  const failures: PublishHeadlessFailure[] = []
  /** Records a refusal; true when the caller should stop here. */
  const fail = (failure: PublishHeadlessFailure): boolean => {
    failures.push(failure)
    return !all
  }
  // ─── The editorial approval gate ───
  // Client-workspace content only, keyed on server state.
  //
  // ORDER CHANGED, deliberately (ENG-536). `/api/social/post` used to run the source 422 FIRST, so
  // that a piece failing both told the operator the more actionable thing. That ordering became
  // untenable the moment the claim check joined this stack: `checkClaims` is a PAID, uncached,
  // fail-closed LLM judge, so a draft or an explicitly REJECTED piece was buying a judge call and
  // writing a `publish_refusals` row before the free, purely server-state gate that was always
  // going to refuse it. This is now the order `/api/content-feed/[id]/publish` runs — approval →
  // carousel QA → sources → claim check — which is also the answer to "why do the two publish
  // surfaces disagree", i.e. they no longer do.
  const approval = await blockedByApprovalGate(output, (wsId) => isRegulatedWorkspace(service, wsId))
  const done = () => ({ failures, exemptedAsRegulated: approval.exemptedAsRegulated })
  if (approval.blocked) {
    if (fail(refuse('approval_gate', 'approval', approval.blocked, {
      status: 400,
      body: { error: approval.blocked, code: 'not_approved' },
    }))) return done()
  }

  // ENG-635 — Today stop (or any cancelled plan row) must refuse a still-plan-stamped approval.
  // Beside the gate, not inside it: workspace-id / regulated rules stay untouched.
  const cancelled = await blockedByCancelledPlanItem(service, output.id)
  if (cancelled) {
    if (fail(refuse('approval_gate', 'approval', cancelled, {
      status: 400,
      body: { error: cancelled, code: 'cancelled_plan' },
    }))) return done()
  }

  // ─── ENG-859 — an article's pictures are made after it is saved ───
  // Publishing now would ship it without the cover and in-body pictures that are about to land.
  const picturesWait = articlePicturesRefusal(output.hero_image, 'publish')
  if (picturesWait && fail(refuse('pictures_pending', 'pictures', picturesWait, {
    status: 409,
    body: { error: picturesWait, code: ARTICLE_PICTURES_PENDING_CODE },
  }))) return done()

  // ─── The ENG-197 carousel QA gate ───
  // Gated on the RENDERER, not on "has slides" — see `carouselRequiresQaEvidence`. The content-feed
  // publish and review routes have always enforced this; `/api/social/post` never did, so a
  // carousel with unrendered or failed slides could reach a live account through it. Applied here
  // means every publisher agrees, which is the whole reason there is one publisher.
  if (carouselRequiresQaEvidence(output.carousel_copy)) {
    const qa = readCarouselQaFromCarouselCopy(output.carousel_copy)
    if (!qa || carouselQaHasHardBlocker(qa)) {
      const message = !qa
        ? 'Render and verify every carousel slide before publishing.'
        : 'This carousel has copy or render failures that must be fixed before publishing.'
      if (fail(refuse('qa_gate', 'carousel_qa', message, {
        status: 422,
        body: {
          error: message,
          code: !qa ? 'carousel_qa_required' : 'carousel_qa_blocked',
          reasons: qa?.reasonCodes ?? ['qa_snapshot_unavailable'],
        },
      }))) return done()
      // Collecting every refusal: the slide checks below need a usable QA snapshot.
      return done()
    }

    // ─── ENG-2231 — an API key never posts an AI likeness of a real person, nor (ENG-2385) a portrait on an event slide ───
    // The key can approve a piece itself, so its approval proves no person looked: refused outright.
    const personCheck = options.machineActor ? PERSON_CHECK_CODES.find((code) => qa.reasonCodes.includes(code)) : undefined
    if (personCheck !== undefined) {
      const held = personCheck === NAMED_PERSON_PORTRAIT
        ? HELD_REASONS.portraitNotEventPhoto
        : personCheck === PERSON_NAMED_BY_SHORT_NAME ? HELD_REASONS.shortNameNeedsCheck
          : personCheck === NAMED_PERSON_PAGE_PORTRAIT ? HELD_REASONS.pagePortraitNeedsCheck : HELD_REASONS.paintedPersonNeedsReview
      const shows = PERSON_CHECK_SHOWS[personCheck]
      const message = `This post shows ${shows}. A person must check it and post it from A47.`
      if (fail(refuse(held, 'carousel_qa', message, {
        status: 409,
        body: { error: message, code: held, reasons: qa.reasonCodes },
      }))) return done()
    }

    // ─── An unattended routine publish holds a carousel whose slide check wants a person ───
    // ENG-615: a refused slide drawn with the brand template is not a hard QA blocker — the piece
    // is shippable — but the routine confirmed the STORY at 08:30, before the piece was made, so
    // nobody has seen it. ENG-712 / ENG-889 add words near the edge and the painted-slide codes.
    // An operator (or an agent tool) is acting deliberately on the piece in front of them and is
    // not gated. ENG-1005: each refuses with its own code (`ROUTINE_SLIDE_REVIEW_HOLDS`), which the
    // sweep writes onto the plan row, so Today names the real problem.
    const routine = options.routine
    if (routine) {
      const review = ROUTINE_SLIDE_REVIEW_HOLDS.find(
        (hold) => (!hold.carouselOnly || !routine.isGraphic) && qa.reasonCodes.includes(hold.qaCode),
      )
      // ENG-1712 — a person who looked at the slides and approved the piece has done the review.
      if (review && !(await approvedByPerson(service, output.id))) {
        if (fail(refuse(review.hold, 'carousel_qa', review.message, {
          status: 409,
          body: { error: review.message, code: review.hold, reasons: qa.reasonCodes },
        }))) return done()
      }
    }
  }

  return done()
}

/**
 * ENG-2486 — the free, server-state content checks every publisher runs, in this order: editorial
 * approval, a cancelled plan item, an article's pictures still being made, and the carousel QA gate.
 * Shared by `preparePublish` and the WordPress route so the two can no longer disagree.
 *
 * Run it before any paid check (the claim judge) and before the compliance chokepoint, whose
 * `beginPublishing` would strand a refused regulated piece in `publishing`. Every input is read
 * from the persisted row, never from the request. `exemptedAsRegulated` must be checked against the
 * compliance guard's `clearance.regulated` after `assertPublishAllowed`: when they diverge, neither
 * gate approved the piece.
 */
export async function checkContentGates(
  service: SupabaseClient,
  output: ContentOutputDetails,
  options: ContentGateOptions,
): Promise<ContentGateResult> {
  const { failures, exemptedAsRegulated } = await evaluateContentGates(service, output, options, false)
  return failures[0] ?? { ok: true, exemptedAsRegulated }
}

/**
 * ENG-2491 — every content check this piece fails, as the code each refusal carries (`not_approved`,
 * `cancelled_plan`, `pictures_pending`, `carousel_qa_required`, …), from the SAME checks a publish runs.
 * For a read that reports blockers rather than refusing. Free: no paid call.
 */
export async function listContentGateBlockers(
  service: SupabaseClient,
  output: ContentOutputDetails,
  options: ContentGateOptions,
): Promise<string[]> {
  const { failures } = await evaluateContentGates(service, output, options, true)
  return failures.map((failure) => {
    const code = failure.http?.body.code
    return typeof code === 'string' ? code : failure.refusal.code
  })
}

export async function preparePublish(
  service: SupabaseClient,
  input: PublishHeadlessInput,
  /** ENG-2325 — internal: this is the one fresh start after the caption changed. */
  startedOver = false,
): Promise<PreparePublishResult> {
  const { contentOutputId, platform } = input
  const boundWorkspaceId = input.workspaceId ?? null
  const platformName = PLATFORM_NAMES[platform] || platform

  // ─── Load the output ───
  // A supplied workspace id BINDS the row to that exact client; it can only narrow the lookup.
  // Without one (the self-serve library, and the history page's PublishModal) the historical
  // run-owner check applies. Both collapse to one 404 body so ids stay un-enumerable.
  const output = boundWorkspaceId
    ? await verifyContentOutputWorkspace(service, contentOutputId, boundWorkspaceId)
    : await verifyContentOutputOwnership(service, contentOutputId, input.publisherUserId)
  if (!output) {
    // Distinguish "no such output" from "that output belongs to another client" for the CALLER's
    // logs — the daily routine needs to know which of the two happened to its plan item. The HTTP
    // body stays identical for both.
    let code: PublishRefusalCode = 'not_found'
    if (boundWorkspaceId) {
      const { data: probe } = await service
        .from('content_outputs')
        .select('id, client_workspace_id')
        .eq('id', contentOutputId)
        .maybeSingle()
      if (probe) code = 'wrong_workspace'
    }
    return refuse(code, 'lookup', 'Not found', { status: 404, body: { error: 'Not found' } })
  }

  // ─── Workspace authorization + the O6 onboarding lock ───
  // Keyed on the SERVER-owned `output.client_workspace_id`, never on the caller's `workspaceId`
  // (ENG-244). When one WAS supplied the two are necessarily equal, because the loader above
  // already required the match.
  const gatedWorkspaceId = output.client_workspace_id ?? null
  if (gatedWorkspaceId) {
    const actor = await resolveWorkspaceActor(gatedWorkspaceId, input.actorUserId, service, {
      requireOnboarded: true,
    })
    if (!actor.ok) {
      return refuse(
        actor.reason === 'not_onboarded' ? 'not_onboarded' : 'not_found',
        'workspace',
        actor.reason === 'not_onboarded'
          ? 'this client has not gone live yet'
          : 'workspace not found or access denied',
        undefined,
        { actorFailure: actor },
      )
    }
  }

  // ─── ENG-1666 — a piece Today still has booked posts at its slot, not by hand ───
  // The slot decides between a story and its video carousel; a hand post before it skips that and can
  // put both on the account. Asked first, and refused outright when
  // the story has an alternative chosen. The routine's own publish IS the slot, so it never meets this.
  // Only the platform the slot posts to: the same piece on another platform is a post the slot never makes.
  if (input.reason.kind !== 'daily_routine' && gatedWorkspaceId && platform === ROUTINE_PLATFORM) {
    const now = new Date()
    const slot = await scheduledSlotFor(service, gatedWorkspaceId, { id: contentOutputId, content: output.content }, now)
    if (slot && (slot.alternative || !input.postNow)) {
      const message = scheduledSlotMessage(slot, now)
      return refuse('scheduled_in_plan', 'schedule', message, {
        status: 409,
        body: { error: message, code: 'scheduled_in_plan', slotAt: slot.slotAt, canPostNow: !slot.alternative },
      })
    }
  }

  // ENG-1268 — a style-matched video posts only whole: every page made, within Instagram's limits.
  // Before the format matrix, which offers it nothing while it cannot post, so the reason is shown.
  if (isStyledVideoContent(output.content)) {
    const why = styledVideoNotPostable(output)
    if (why) return refuse('not_postable', 'format', why, { status: 409, body: { error: why } })
  }

  // ─── The format matrix, server-side ───
  // Hiding a button is not a boundary; a crafted request must not send a text-only output to
  // Instagram.
  const { data: runFormat } = await service
    .from('runs')
    .select('publisher_id, format_specs!runs_format_spec_id_fkey(spec_name, format)')
    .eq('id', output.run_id)
    .single()
  const runPublisherId = typeof (runFormat as { publisher_id?: unknown } | null)?.publisher_id === 'string'
    ? (runFormat as { publisher_id: string }).publisher_id
    : null
  const rawFormatSpec = runFormat?.format_specs
  const formatSpec = (Array.isArray(rawFormatSpec) ? rawFormatSpec[0] : rawFormatSpec) as
    | { spec_name?: string; format?: string }
    | null
    | undefined
  const eligible = getPostablePlatforms(
    formatSpec?.format ?? '',
    formatSpec?.spec_name ?? '',
    output,
  ).find((entry) => entry.platform === platform)
  if (!eligible || (input.postType && input.postType !== eligible.postType)) {
    return refuse(
      'not_postable',
      'format',
      `${platformName} is not available for this output format.`,
      { status: 422, body: { error: `${platformName} is not available for this output format.` } },
    )
  }

  // ENG-2090 — the publish popup starts on every slide. A chosen slide posts that picture only,
  // on every network that takes the carousel. The number is checked here so a bad request never reaches the provider.
  const slideCount = output.generated_image_urls?.length ?? 0
  const chosenSlide = readChosenSlide(input.payload, platform, slideCount)
  if (!chosenSlide.ok) {
    return refuse('not_postable', 'format', chosenSlide.message, {
      status: 422,
      body: { error: chosenSlide.message },
    })
  }
  if (
    chosenSlide.index != null &&
    (isVideoCarouselContent(output.content) || styledVideoContent(output.content)?.format === 'carousel')
  ) {
    const message = 'One slide can be posted from an image carousel. Leave all slides selected for this piece.'
    return refuse('not_postable', 'format', message, { status: 422, body: { error: message } })
  }

  // ─── ENG-1179 — a video carousel posts its carousel's slides as that carousel stands NOW ───
  // Rejected, or re-rendered since (new slides, a new QA run), the copy here is stale: refused.
  if (isVideoCarouselContent(output.content)) {
    const stale = await staleVideoCarouselReason(service, output)
    if (stale) return refuse('not_postable', 'format', stale, { status: 409, body: { error: stale } })
  }

  // ─── ENG-893 — the client's own copy, with a claim no source supports ───
  // The routine never approves it (`stampApprovalFromPlan` refuses), so without this the slot would
  // meet the approval gate below and tell the client their piece was refused when nobody refused it.
  // It is HELD for a person instead. Once a person has approved it in the workspace (the agent and
  // the v1 API are refused that approval) it goes out like any approved piece, and a piece a person REJECTED still
  // fails the approval gate below as refused; an operator publishing it from the workspace is not
  // gated here — they are acting on the piece in front of them.
  //
  // A REGULATED client is not held here: its person is the compliance gate's independent approver,
  // and `review_status` never becomes `approved` there, so this hold would strand the piece and block
  // the very compliance request that is its approval. The compliance chokepoint below decides it.
  if (
    input.reason.kind === 'daily_routine'
    && output.content_class === 'own_copy_unsupported'
    && !['approved', 'published', 'rejected'].includes(output.review_status ?? '')
    && !(gatedWorkspaceId && await isRegulatedWorkspace(service, gatedWorkspaceId))
  ) {
    const message = 'This piece is your own copy, and some of its claims could not be backed by a source — have a look and approve it before it publishes.'
    return refuse('claims_review', 'approval', message, {
      status: 409,
      body: { error: message, code: 'claims_review' },
    })
  }

  // ─── ENG-987 — a figure the sources do not hold ───
  // Read on the CURRENT copy (a render-time rewrite can add one after the plan's approval stamp), and
  // held for a person unless a person approved this piece: the plan's stamp writes `reviewed_by =
  // NULL`, a person's approval names them. A rejected piece meets the approval gate below as refused.
  // A REGULATED client is not held here, for the reason ENG-893's hold above gives: its compliance
  // approver decides, and `review_status` never becomes `approved` there.
  if (input.reason.kind === 'daily_routine' && !['published', 'rejected'].includes(output.review_status ?? '')) {
    const invented = numberCheckHold(output.carousel_copy)
    if (invented && invented.length > 0 && !(gatedWorkspaceId && await isRegulatedWorkspace(service, gatedWorkspaceId))) {
      // ENG-2325 — a person's approval does not answer for a figure a caption edit added after it.
      const approval = await personApproval(service, contentOutputId)
      const unanswered = approval ? figuresAddedSinceApproval(output.carousel_copy, approval.reviewedAt) : invented
      if (unanswered.length > 0) {
        const message = `${inventedNumbersSentence(unanswered)} Check the numbers and approve it before it publishes.`
        return refuse(HELD_REASONS.inventedNumbers, 'approval', message, {
          status: 409,
          body: { error: message, code: HELD_REASONS.inventedNumbers },
        })
      }
    }
  }

  // ─── ENG-989 — a client lesson still broken after the automatic rewrites ───
  // The same hold as ENG-987's above: read on the stored lesson record against the workspace's
  // CURRENT lessons (undoing a lesson lifts it — THE hold rule, `lessonCheckHold`), and held for a
  // person unless a person approved this piece. A regulated client is not held here, for the same
  // reason. A record that could not be READ is not a pass: it holds the same way (the slot's own check
  // never sees a piece the plan already stamped approved).
  if (input.reason.kind === 'daily_routine' && gatedWorkspaceId && !['published', 'rejected'].includes(output.review_status ?? '')) {
    // One retry first: a single blip must not hold a piece until a person looks.
    const checks = await readAutoApprovalChecks(service, contentOutputId)
      .catch(() => readAutoApprovalChecks(service, contentOutputId))
      .catch((err: unknown) => {
        console.warn('[publish-headless] lesson check could not be read:', err instanceof Error ? err.message : err)
        return 'unreadable' as const
      })
    const record = checks === 'unreadable' ? null : checks?.lesson_check
    if (checks === 'unreadable' || record) {
      const active = record ? await loadActiveLessonIds(service, gatedWorkspaceId) : null
      if (
        (checks === 'unreadable' || lessonCheckHold(record, active).broken)
        && !(await isRegulatedWorkspace(service, gatedWorkspaceId))
        && !(await approvedByPerson(service, contentOutputId))
      ) {
        const lesson = record ? activeLessonFindings(record, active).violations[0]?.lesson ?? null : null
        const message = checks === 'unreadable'
          ? "We could not read this piece's lesson check, so it waits for a person. Have a look and approve it before it publishes."
          : `It breaks one of this client's lessons${lesson ? `: "${lesson}"` : ''}, and we could not fix it automatically. Have a look and approve it before it publishes.`
        return refuse(HELD_REASONS.lessonReview, 'approval', message, {
          status: 409,
          body: { error: message, code: HELD_REASONS.lessonReview },
        })
      }
    }
  }

  // ─── The free content checks: approval, cancelled plan, pictures, carousel QA (ENG-2486) ───
  // Shared with the WordPress route through `checkContentGates`. Here, before any paid check and
  // before the compliance chokepoint, for the reasons given on that function.
  // ENG-2489 — post_it's post is the approval of a draft or waiting piece: checked as approved, written later.
  const approveAs = input.approveAs && ['draft', 'pending_review'].includes(output.review_status ?? '')
    ? input.approveAs
    : null
  const gates = await checkContentGates(service, approveAs ? { ...output, review_status: 'approved' } : output, {
    machineActor: input.machineActor === true,
    routine: input.reason.kind === 'daily_routine' ? { isGraphic: formatSpec?.spec_name === GRAPHIC_SPEC_NAME } : null,
  })
  if (!gates.ok) return gates

  // ─── The caption that will actually ship ───
  // ENG-1225 — a slideshow saved with only its headline as its caption posts with its carousel's.
  // An operator's own text (the composer always sends it) wins, so the carousel is read only without it.
  const operatorText = ['text', 'caption', 'commentary'].some((key) => typeof input.payload?.[key] === 'string')
  const baseCaption = input.captionOverride
    ?? extractCaption(operatorText ? output : await withSlideshowCarouselCaption(service, output), input.payload)
  if (input.expectedCaption !== undefined && baseCaption !== input.expectedCaption) {
    return refuse('caption_changed', 'caption', CAPTION_CHANGED_MESSAGE, {
      status: 409,
      body: { error: CAPTION_CHANGED_MESSAGE, code: 'caption_changed' },
    })
  }
  // ENG-2344 — a blank nobody filled in ("[stem names]") never goes out with no person in front of it. Approval
  // does not answer for it: the caption has to be finished. A person posting by hand is not stopped here
  // (post_it refuses one itself). A REGULATED client is not held here, as in the holds above: its compliance
  // approver reads the exact caption, and this would block the request that is its approval.
  if (input.reason.kind === 'daily_routine' || input.machineActor === true) {
    const blank = captionPlaceholder(baseCaption)
    if (blank && !(gatedWorkspaceId && await isRegulatedWorkspace(service, gatedWorkspaceId))) {
      const message = `${captionPlaceholderMessage(blank)} Finish the caption before it publishes.`
      return refuse('caption_has_blank', 'caption', message, {
        status: 409,
        body: { error: message, code: 'caption_has_blank' },
      })
    }
  }
  // ENG-2325 — set only when this posts the piece's own saved carousel caption; compared again below.
  const savedCarouselCaption = input.captionOverride === undefined && !operatorText && output.carousel_copy
    && extractCaption({ ...output, carousel_copy: null } as ContentOutputDetails) === ''
    ? carouselCopyCaption(output.carousel_copy)
    : null
  if (eligible.postType === 'text' && !baseCaption.trim()) {
    return refuse('caption_required', 'caption', `${platformName} requires text for this post.`, {
      status: 422,
      body: { error: `${platformName} requires text for this post.`, code: 'caption_required' },
    })
  }

  // Regulated clients are carved out server-side: their publishes answer to a jurisdiction A47 does
  // not get to waive from a compose box, so the opt-out is ignored and the sources ship.
  const regulatedClient = gatedWorkspaceId
    ? await isRegulatedWorkspace(service, gatedWorkspaceId)
    : false
  const sourcesOptedOut = input.includeSources === false && !regulatedClient
  const sourced = applyCaptionSources(output, baseCaption, platform, {
    includeSources: !sourcesOptedOut,
  })
  if (sourced.omittedSources) {
    // An uncited research post is a decision worth being able to find later. `payload` is
    // overwritten with the provider's post id on success, so the log is the only durable record.
    console.warn(
      '[publish-headless] publishing research-derived content WITHOUT its sources, at caller request',
      {
        contentOutputId,
        platform,
        workspaceId: gatedWorkspaceId,
        actorId: input.actorUserId,
        contentClass: output.content_class,
        ...describeReason(input.reason),
      },
    )
  }
  if (sourced.blocked) {
    // ENG-298 R8 — one row per refusal, at the refusal site. Best-effort: never changes the outcome.
    await recordPublishRefusal(service, {
      surface: refusalSurfaceFor(input.reason),
      gate: 'sources',
      reason: sourced.reason,
      contentOutputId: output.id,
      workspaceId: gatedWorkspaceId,
      contentClass: output.content_class,
    })
    return refuse('sources_required', 'sources', sourced.reason ?? 'sources are required', {
      status: 422,
      body: { error: `Cannot publish: ${sourced.reason}.`, code: 'sources_required' },
    })
  }
  const captionToPublish = sourced.caption

  // Refuse synchronously rather than letting an asynchronous provider rejection look successful.
  // Never truncate: the compliance gate below inspects the exact caption that ships.
  const captionCap = platformCaptionLimit(platform)
  const captionUsed = captionLength(captionToPublish, platform)
  if (captionUsed > captionCap) {
    const message =
      `This caption is ${captionUsed - captionCap} characters over ${platformName}'s ` +
      `${captionCap}-character limit. Shorten it before posting.`
    return refuse('caption_too_long', 'caption', message, {
      status: 422,
      body: { error: message, code: 'caption_too_long', limit: captionCap, length: captionUsed },
    })
  }
  const youtubeTitle =
    platform === 'youtube' && typeof input.payload?.title === 'string' ? input.payload.title : null
  if (youtubeTitle && Array.from(youtubeTitle).length > 100) {
    // Same gate as the caption ceiling, on the other field YouTube limits. It keeps the route's
    // historical `title_too_long` JSON code while staying inside the closed refusal-code union —
    // the caller-facing distinction is the `reason`, which names the title.
    return refuse('caption_too_long', 'caption', 'The YouTube title is over the 100-character limit.', {
      status: 422,
      body: { error: 'The YouTube title is over the 100-character limit.', code: 'title_too_long' },
    })
  }

  // ─── ENG-2492 — the pictures are the piece's own, before anything is claimed ───
  // The same run-ownership the send checks, asked here: before the paid claim judge, the compliance
  // chokepoint (a refusal after `beginPublishing` strands a regulated piece) and the upload claim. After
  // the caption and source gates, so a piece the routine HOLDS for a person (a blank in its caption) is
  // still held, never turned into a failure by this check.
  const mediaRefusal = await mediaOwnershipRefusal(service, output, eligible.postType, chosenSlide.index, runPublisherId)
  if (mediaRefusal) return mediaRefusal

  // ─── The publish-time claim check (ENG-171 / U8) ───
  //
  // WHAT IT JUDGES, precisely, because it is not the same string as what ships: the piece's STORED
  // ARTICLE BODY (`resolveArticleBody(content)`) against its persisted verified excerpts. It is a
  // gate on the PIECE, not on the caption.
  //
  //   - A carousel, reel, graphic or audio output has no article body at all — `resolveArticleBody`
  //     returns null for the format sentinels and for a storyboard object — so the judge never
  //     runs, and the Instagram path this unit exists for never pays for it.
  //   - A text output published with no operator edit ships the body itself, via `extractCaption`'s
  //     `content.body`/`content.text` fallbacks: judged text and shipped text are the same string.
  //   - A text output whose operator TYPED a caption ships that caption, which is not judged here
  //     and never has been on any social surface. What still screens the exact shipping caption is
  //     `assertPublishAllowed(captionToPublish)` — the prohibited-phrase and disclaimer pre-screen —
  //     for every regulated client.
  //
  // So this catches a piece whose WRITER over-claimed or misattributed (AE7), which is a property
  // of the piece and survives any caption written from it. It is not, and is not sold as, a check
  // on operator-authored caption text.
  //
  // `checkClaims` no-ops for every non-`factual` class, for the `CLAIM_CHECK_ENABLED` kill switch,
  // and for pre-fix excerpts. Uses ONLY persisted excerpts — no re-fetch. Fails CLOSED, which means
  // a judge OUTAGE blocks a `factual` text publish on this surface; that is the house rule, and the
  // kill switch is the documented lever for an outage.
  const resolvedBody = resolveArticleBody((output as { content?: unknown }).content)
  if (resolvedBody) {
    const claim = await checkClaimsOnce(input.claimCache, {
      body: resolvedBody.body,
      sources: output.sources,
      contentClass: output.content_class,
      outputId: contentOutputId,
      // ENG-980 — the brand's own claims, from the server-owned grounding row: masked, not judged.
      brandClaims: await loadBrandClaimsForOutput(service, contentOutputId),
    })
    if (!claim.ok) {
      const base = claim.reason ?? 'the piece failed the publish-time claim check'
      await recordPublishRefusal(service, {
        surface: refusalSurfaceFor(input.reason),
        gate: 'claim_check',
        reason: base,
        contentOutputId: output.id,
        workspaceId: gatedWorkspaceId,
        contentClass: output.content_class,
      })
      // No override branch. The audited "publish anyway" lives on the two BODY surfaces
      // (content-feed and WordPress), where a person confirms an exact body hash. Offering it from
      // a social publisher would promise a confirmation no `claim_check_override` row records.
      return refuse('claim_check', 'claim_check', base, {
        status: 422,
        body: { error: base, code: 'claim_check_failed', overridable: claim.overridable === true },
      })
    }
  }

  // ─── The Post for Me account ───
  // Keyed on `gatedWorkspaceId`, the SAME server-derived value the authorization gate used. Deriving
  // the two from different sources is how a piece gets authorized against the client and then posted
  // through the operator's personal connection.
  let connectionQuery = service
    .from('social_connections')
    .select('id, publisher_id, postforme_account_id')
    .eq('platform', platform)
    .eq('connected', true)
  connectionQuery = gatedWorkspaceId
    ? connectionQuery.eq('client_workspace_id', gatedWorkspaceId)
    : connectionQuery.eq('publisher_id', input.publisherUserId).is('client_workspace_id', null)
  const { data: connection, error: connectionError } = await connectionQuery.maybeSingle()

  if (connectionError) {
    // Never fold a lookup failure into "not connected" — they are different facts and the operator's
    // next action differs. `maybeSingle` also errors when the filter matches MORE than one row,
    // which the unique constraint permits across publishers on the same workspace; an unattended
    // caller must escalate that rather than report the client as unconnected.
    console.error('[publish-headless] social_connections lookup failed', {
      contentOutputId,
      platform,
      workspaceId: gatedWorkspaceId,
      error: connectionError.message,
      ...describeReason(input.reason),
    })
    if (isMoreThanOneRow(connectionError)) {
      const message = `More than one ${platformName} account is saved for this client, so nothing was posted. Ask A47 to remove the extra one.`
      return refuse('connection_ambiguous', 'connection', message, { status: 409, body: { error: message, code: 'connection_ambiguous' } })
    }
    return refuse(
      'connection_ambiguous',
      'connection',
      'Could not resolve the connected account.',
      { status: 500, body: { error: 'Could not resolve the connected account.' } },
    )
  }

  if (!connection?.postforme_account_id) {
    // The message follows the SCOPE we actually looked in.
    const message = gatedWorkspaceId
      ? `${platformName} is not connected for this client. Connect it on the brand's Connectors page (Channels for the brand's owner).`
      : `${platformName} is not connected for your own account, and this piece is not filed under a brand. Nothing was posted.`
    return refuse('no_connection', 'connection', message, {
      status: 400,
      body: { error: message, code: 'not_connected', workspaceId: gatedWorkspaceId ?? null },
    })
  }

  // ENG-2382 — the row was found by workspace with full access. It must be the workspace owner's (or
  // staff's), and its account must not be somebody else's connection too.
  const connectionVerdict = await verifyPostingConnection(service, {
    connection: connection as PostingConnection,
    workspaceId: gatedWorkspaceId ?? null,
    platform,
  })
  const connectionProblem = connectionRefusalMessage(connectionVerdict, platformName)
  if (connectionProblem) {
    // Held cards read the code: a row that is not this workspace's needs connecting, like none at all.
    const code = connectionVerdict === 'not_workspace_owner' ? 'no_connection' : 'connection_ambiguous'
    return refuse(code, 'connection', connectionProblem, {
      status: connectionVerdict === 'unreadable' ? 500 : 409,
      body: { error: connectionProblem, code: 'connection_refused' },
    })
  }

  // ENG-2325 — the caption read at the top may have been edited while the checks above ran. Before
  // anything is claimed or a regulated piece moves to publishing, so nothing has to be undone. Nobody is
  // there to post a routine's piece again: it starts over once, so every gate reads the new caption.
  if (gatedWorkspaceId && savedCarouselCaption !== null) {
    const { data: now } = await service.from('content_outputs').select('carousel_copy').eq('id', contentOutputId).maybeSingle()
    if (now && carouselCopyCaption((now as { carousel_copy?: unknown }).carousel_copy) !== savedCarouselCaption) {
      if (input.reason.kind === 'daily_routine' && !startedOver) return preparePublish(service, input, true)
      return refuse('caption_changed', 'caption', CAPTION_CHANGED_MESSAGE, {
        status: 409,
        body: { error: CAPTION_CHANGED_MESSAGE, code: 'caption_changed' },
      })
    }
  }

  // ─── ENG-2489 — write post_it's approval, now that every check above has passed ───
  // Before the compliance chokepoint, never after it: a refusal after `beginPublishing` strands a regulated
  // piece in `publishing`. A compare-and-swap from draft / pending_review, so a person who rejected (or
  // took back) the piece while the checks ran wins. Someone else's approval in between is still an approval.
  let approvalStamped = false
  if (approveAs) {
    const { data: stamped, error: stampError } = await service
      .from('content_outputs')
      .update({ review_status: 'approved', reviewed_by: approveAs, reviewed_at: new Date().toISOString() })
      .eq('id', contentOutputId)
      .in('review_status', ['draft', 'pending_review'])
      .select('id')
      .maybeSingle()
    if (stampError) throw new Error(stampError.message)
    if (stamped) {
      approvalStamped = true
    } else {
      const { data: nowRow, error: nowError } = await service.from('content_outputs').select('review_status').eq('id', contentOutputId).maybeSingle()
      if (nowError) throw new Error(nowError.message)
      const nowStatus = (nowRow as { review_status?: string | null } | null)?.review_status ?? null
      if (nowStatus !== 'approved' && nowStatus !== 'published') {
        return refuse('approval_gate', 'approval', APPROVAL_CHANGED_MESSAGE, {
          status: 409,
          body: { error: APPROVAL_CHANGED_MESSAGE, code: 'approval_changed' },
        })
      }
    }
  }
  /** A refusal after the approval was written says so, so the caller can undo it. */
  const refuseAfterStamp = (failure: PublishHeadlessFailure): PublishHeadlessFailure =>
    approvalStamped ? { ...failure, approvalStamped: true } : failure

  // ─── The compliance chokepoint ───
  // A regulated piece without a valid independent approval, an unchanged artifact and a fresh
  // ruleset is REFUSED here. The unattended caller records it as held; nothing bypasses it.
  let clearance
  try {
    clearance = await assertPublishAllowed(
      service,
      contentOutputId,
      input.actorUserId,
      captionToPublish,
    )
    if (clearance.regulated) await beginPublishing(service, contentOutputId, input.actorUserId, clearance.piece)
  } catch (e) {
    const mapped = publishBlockedToHttp(e)
    if (mapped) {
      // The guard's own reason is preserved verbatim — it names which compliance rule refused.
      return refuseAfterStamp(refuse('compliance_blocked', 'compliance', mapped.body.error, {
        status: mapped.status,
        body: mapped.body as unknown as Record<string, unknown>,
      }))
    }
    throw e
  }

  // Fail closed when the approval gate exempted this piece as regulated but the compliance guard
  // does not treat it as regulated: the two resolve the workspace from different columns, so a
  // divergence would pass a piece neither gate approved.
  if (gates.exemptedAsRegulated && !clearance.regulated) {
    console.error(
      '[publish-headless] Approval gate exempted a piece the compliance guard does not treat as regulated',
      { contentOutputId, workspaceId: gatedWorkspaceId },
    )
    return refuseAfterStamp(refuse('approval_gate', 'approval', APPROVAL_REQUIRED_MESSAGE, {
      status: 400,
      body: { error: APPROVAL_REQUIRED_MESSAGE },
    }))
  }

  // ─── Claim the `uploading` slot ───
  // `try_claim_post_upload` is INSERT … ON CONFLICT DO UPDATE … WHERE status NOT IN
  // ('uploading','completed') in ONE statement, so two concurrent callers cannot both win. It is
  // also the only correct write for this table: `status` has a CHECK of
  // `queued|uploading|completed|failed` and `publisher_id` is NOT NULL.
  const claimed = await tryClaimPostUpload(service, {
    publisherId: input.publisherUserId,
    contentOutputId,
    platform,
    postType: eligible.postType,
    payload: input.payload ?? undefined,
  })
  if (!claimed) {
    return refuseAfterStamp(refuse(
      'already_in_flight',
      'concurrency',
      'A post is already in progress for this platform',
      { status: 409, body: { error: 'A post is already in progress for this platform' } },
    ))
  }

  // ENG-1862 — the approval read above was taken before the claim judge (a model call, seconds long).
  // A person may have taken the approval back meanwhile ("Take back approval", or a reject): read it
  // again now that this call holds the slot, and give the slot up — nothing has been sent, so `failed`
  // is the true state — rather than post a piece nobody now approves. A regulated piece is decided by
  // the compliance chokepoint above, not this column.
  // Only where the gate above asked for an approval (a workspace piece), and only a status the gate
  // would now refuse: a piece already `published` on one channel still posts to another.
  // ENG-2325 — and its caption, for an edit that landed since the check above. From here the claim locks
  // it (`save_carousel_caption` refuses a piece being posted). A regulated piece's caption can differ here
  // only when its approval was voided first (that function never edits under one, nor after publishing
  // started), so a refusal leaves it a draft to submit again. Never retried: the row says `failed`, and
  // the routine's settlement may already have read that. A read that failed is not a change.
  if (gatedWorkspaceId && (!clearance.regulated || savedCarouselCaption !== null)) {
    const { data: freshRow } = await service.from('content_outputs').select('review_status, carousel_copy').eq('id', contentOutputId).maybeSingle()
    const fresh = freshRow as { review_status?: string | null; carousel_copy?: unknown } | null
    const giveUpSlot = (errorMessage: string) => service
      .from('content_output_posts')
      .update({ status: 'failed', error_message: errorMessage })
      .eq('content_output_id', contentOutputId)
      .eq('platform', platform)
      .eq('status', 'uploading')
    const nowStatus = fresh?.review_status ?? null
    if (!clearance.regulated && nowStatus !== 'approved' && nowStatus !== 'published') {
      await giveUpSlot('Its approval was taken back before it was sent, so nothing was posted.')
      return refuseAfterStamp(refuse('approval_gate', 'approval', APPROVAL_REQUIRED_MESSAGE, {
        status: 400,
        body: { error: APPROVAL_REQUIRED_MESSAGE },
      }))
    }
    if (savedCarouselCaption !== null && fresh && carouselCopyCaption(fresh.carousel_copy) !== savedCarouselCaption) {
      await giveUpSlot(CAPTION_CHANGED_MESSAGE)
      return refuseAfterStamp(refuse('caption_changed', 'caption', CAPTION_CHANGED_MESSAGE, {
        status: 409,
        body: { error: CAPTION_CHANGED_MESSAGE, code: 'caption_changed' },
      }))
    }
  }

  // Invalidate the PREVIOUS attempt's identifiers. `try_claim_post_upload` re-claims the existing
  // (content_output_id, platform) row on retry and does not clear these, so without this the
  // reconciliation cron would poll the prior attempt's Post for Me id and settle this row from the
  // wrong submission. `.eq('status','uploading')` scopes the write to the row THIS call claimed.
  const { error: clearError } = await service
    .from('content_output_posts')
    .update({ external_id: null, url: null })
    .eq('content_output_id', contentOutputId)
    .eq('platform', platform)
    .eq('status', 'uploading')
  if (clearError) {
    console.error('[publish-headless] Failed to clear prior attempt identifiers:', clearError)
  }

  const { data: claimedRow } = await service
    .from('content_output_posts')
    .select('id')
    .eq('content_output_id', contentOutputId)
    .eq('platform', platform)
    .maybeSingle()

  return {
    ok: true,
    service,
    input,
    output,
    gatedWorkspaceId,
    platform,
    postType: eligible.postType,
    slideIndex: chosenSlide.index,
    caption: captionToPublish,
    sourcesOmitted: !!sourced.omittedSources,
    pfmAccountId: connection.postforme_account_id as string,
    postRowId: (claimedRow as { id?: string } | null)?.id ?? null,
    publisherId: runPublisherId,
    approvalStamped,
  }
}

/**
 * PHASE TWO — sign the media and hand the post to Post for Me.
 *
 * Separated from {@link preparePublish} so the HTTP route can keep answering the browser
 * immediately and finish this inside `after(...)`, while the cron awaits it. The seam is where the
 * external effect begins, which is exactly where the indeterminate/failed distinction lives.
 */
export async function submitPublish(prepared: PreparedPublish): Promise<PublishHeadlessResult> {
  const { service, input, output, platform, postType, gatedWorkspaceId } = prepared
  const { contentOutputId } = input
  const platformName = PLATFORM_NAMES[platform] || platform
  const noun = vendorMediaNoun(postType)
  let submissionStarted = false
  let handedMedia = false

  try {
    const mediaItems = await resolveMedia(output, postType, {
      slideIndex: prepared.slideIndex,
      publisherId: prepared.publisherId,
      service,
    })
    const signedUrls = vendorMediaUrls(mediaItems)
    handedMedia = signedUrls.length > 0
    // Probe the signed storage URLs first, so a miss never uploads or posts.
    if (handedMedia) {
      await assertVendorMediaFetchable(signedUrls, vendorMediaUnreadable(platformName, noun))
    }
    const usePostiz = isPostizConfigured()
    // Post for Me rejects the signed URL (query token). Hand them their own public media URL.
    const vendorItems = usePostiz || !handedMedia ? mediaItems : await placeSignedMediaForVendor(mediaItems)
    if (!usePostiz && handedMedia) {
      const handedUrls = vendorMediaUrls(vendorItems).filter((url) => !signedUrls.includes(url))
      if (handedUrls.length > 0) {
        await assertVendorMediaFetchable(handedUrls, vendorMediaUnreadable(platformName, noun))
      }
    }

    const postizReady = usePostiz
      ? await preparePostizSubmission({
          integrationId: prepared.pfmAccountId,
          platform,
          postType,
          caption: prepared.caption,
          input,
          media: mediaItems,
        })
      : null

    if (usePostiz) {
      // Stamp vendor before create so a lost response is still recognisable as Postiz.
      // Postiz has no external_id we can look up later. Upload already finished above.
      // If the stamp does not land, do not create: a lost response would look like a
      // Post for Me attempt and the lost-submission observer could mark it failed.
      const { data: stamped, error: stampError } = await service
        .from('content_output_posts')
        .update({ payload: { ...(input.payload ?? {}), provider: 'postiz' } })
        .eq('content_output_id', contentOutputId)
        .eq('platform', platform)
        .eq('status', 'uploading')
        .select('content_output_id')
      if (stampError || !stamped?.length) {
        throw new Error(stampError?.message ?? 'Could not record the Postiz attempt before submitting')
      }
    }

    // Past this line the effect is OUTWARD. `scheduled_at` is deliberately never sent: the routine
    // sweeps its own slot times, which is what keeps "pausing the routine stops publishing" true.
    submissionStarted = true
    const post = postizReady
      ? await createPostizPost({
          integrationId: postizReady.integrationId,
          providerType: postizReady.providerType,
          content: prepared.caption,
          images: postizReady.images,
          settings: postizReady.settings,
        })
      : await createPost({
          caption: prepared.caption,
          social_accounts: [prepared.pfmAccountId],
          media: vendorItems.length > 0 ? vendorItems : null,
          platform_configurations: buildPlatformConfigs(platform, postType, input),
          external_id: contentOutputId,
        })

    const providerPostId = 'postId' in post ? post.postId : post.id
    const payload = usePostiz
      ? { provider: 'postiz', postiz_post_id: providerPostId }
      : { postforme_post_id: providerPostId }

    // Store the provider post id for settlement. Postiz is poll-first (`GET /posts`);
    // Post for Me stays webhook-primary with the poll cron as the safety net.
    await service
      .from('content_output_posts')
      .update({ external_id: providerPostId, payload })
      .eq('content_output_id', contentOutputId)
      .eq('platform', platform)

    return {
      ok: true,
      status: 'uploading',
      postRowId: prepared.postRowId,
      externalId: providerPostId,
      sourcesOmitted: prepared.sourcesOmitted,
    }
  } catch (error) {
    const pfmError = extractPfmError(error)
    const postizError = extractPostizError(error)
    const providerError = pfmError ?? postizError

    // ENG-1816 — the client throws this before fetch, after `submissionStarted` is set. No request
    // left the server, so this is a known config failure, not a lost provider response.
    if (isPostformeKeyMissing(error)) {
      console.error('[publish-headless] Post for Me key is missing — marking the row failed', {
        contentOutputId,
        platform,
        workspaceId: gatedWorkspaceId,
        ...describeReason(input.reason),
      })
      await handlePostFailure(service, {
        userId: input.publisherUserId,
        contentOutputId,
        platform,
        error: new Error(POSTFORME_NOT_SET_UP_MESSAGE),
        notificationTitle: `${platformName} post failed`,
        notificationMessage: `Failed to post to ${platformName}.`,
        logPrefix: 'publish-headless',
        skipDisconnect: true,
      })
      return {
        ok: false,
        refusal: {
          code: 'provider_error',
          gate: 'provider',
          reason: POSTFORME_NOT_SET_UP_MESSAGE,
        },
      }
    }

    if (submissionStarted && providerError === null) {
      // INDETERMINATE. The request went out and no HTTP status came back, so the provider may well
      // have accepted it. Marking this failed would invite a second create for a post that exists.
      // Leave the row `uploading`. Post for Me can be asked by OUR `external_id`; Postiz cannot —
      // those rows escalate and stay uploading.
      console.error('[publish-headless] createPost response lost — leaving the row uploading', {
        contentOutputId,
        platform,
        workspaceId: gatedWorkspaceId,
        error: redactVendorLog(getErrorMessage(error)),
        ...describeReason(input.reason),
      })
      return {
        ok: false,
        refusal: {
          code: 'provider_error',
          gate: 'provider',
          reason:
            'the post was submitted but the provider response was lost — it may have published; do not retry',
        },
        submitted: 'unknown',
      }
    }

    // Auth errors → auto-disconnect, on the server-derived scope.
    //
    // TWO predicates, because they OVERLAP rather than nest. `isTokenExpiredError` needs a provider
    // error that is HTTP 401/403 or whose message contains the CONTIGUOUS string "token expired" /
    // "token revoked" / "reconnect". `matchesAuthPattern` carries each platform's own wording — and
    // almost none of it satisfies the strict test ("token has expired" does not contain "token
    // expired"). The loose table is used HERE, where the scope is right, gated on a real provider
    // error (`providerError`: Post for Me's, or Postiz's) so a media-prep failure cannot disconnect anything.
    const raw = getErrorMessage(error)
    // A bare Invalid Request is a vendor rejection, not a lost login. Instagram's auth
    // table matches the word "invalid", which would drop a live connection.
    const isAuthFailure =
      !isBareVendorInvalidRequest(raw) &&
      (isTokenExpiredError(error) ||
        isPostizTokenError(error) ||
        (providerError !== null && matchesAuthPattern(platform, raw)))
    if (isAuthFailure) {
      // INVARIANT: stays keyed on the same value the connection SELECT used. Splitting the two would
      // disconnect a row we did not post through.
      let disconnectQuery = service
        .from('social_connections')
        .update({ connected: false, connected_at: null })
        .eq('platform', platform)
      disconnectQuery = gatedWorkspaceId
        ? disconnectQuery.eq('client_workspace_id', gatedWorkspaceId)
        : disconnectQuery.eq('publisher_id', input.publisherUserId).is('client_workspace_id', null)
      await disconnectQuery
    }

    const plain = postingFailureForPerson(raw, {
      platform,
      hadMedia: handedMedia,
      noun,
      details: pfmError?.details,
    })
    if (plain !== raw) {
      console.error('[publish-headless] vendor error kept out of the reply', {
        contentOutputId,
        platform,
        vendorError: redactVendorLog(raw),
        ...(pfmError?.details?.length ? { vendorDetails: pfmError.details.map(redactVendorLog) } : {}),
      })
    }
    await handlePostFailure(service, {
      userId: input.publisherUserId,
      contentOutputId,
      platform,
      error: new Error(plain),
      notificationTitle: `${platformName} post failed`,
      notificationMessage: `Failed to post to ${platformName}.`,
      logPrefix: 'publish-headless',
      // The disconnect is handled ABOVE, on the server-derived scope, using the same pattern table.
      // Opting out prevents a SECOND, ungated pass of the loose classifier.
      skipDisconnect: true,
    })

    return {
      ok: false,
      refusal: {
        code: submissionStarted ? 'provider_error' : 'media_error',
        gate: 'provider',
        reason: plain,
      },
    }
  }
}

/**
 * Publish one content output to one platform, start to finish, with no browser session.
 *
 * The daily-routine cron and the agent's `publish_content` call THIS; `POST /api/social/post` uses
 * the two phases directly so it can answer the browser before the provider does.
 */
export async function publishContentOutputHeadless(
  service: SupabaseClient,
  input: PublishHeadlessInput,
): Promise<PublishHeadlessResult> {
  const prepared = await preparePublish(service, input)
  if (!prepared.ok) return prepared
  const result = await submitPublish(prepared)
  return prepared.approvalStamped ? { ...result, approvalStamped: true } : result
}

// ─── Helpers ─────────────────────────────────────────────────

type PlannedMedia = {
  url: string
  thumbnail_timestamp_ms?: number
  thumbnail_url?: string
  /** A cover that fails to sign is dropped. The post still goes out. */
  optionalThumbnail?: boolean
}

const MEDIA_PATH_ERROR = 'Cannot prepare media: storage path is missing'
/** The WordPress route's sentence for the same problem (`piecePictureDenial`). */
const MEDIA_NOT_OWN_MESSAGE = 'A picture on this content is not its own, so it was not posted.'
const MEDIA_UNREADABLE_MESSAGE = 'We could not check these pictures just now. Please try again in a moment.'

function folderRunIds(urls: readonly string[]): string[] {
  const ids: string[] = []
  for (const url of urls) {
    const id = contentFolderRunIdFromUrl(url)
    if (id && !ids.includes(id)) ids.push(id)
  }
  return ids
}

type RunOwnership =
  | { ok: true; allowed: ReadonlySet<string> }
  | { ok: false; problem: 'foreign' | 'unreadable' }

/**
 * One read of every slide and hero run in the post. A folder is allowed when that run's publisher_id is the
 * output's publisher. A required folder with no such row is `foreign`; a read that failed is `unreadable`.
 * ENG-2492 — `preparePublish` asks this before anything is claimed; the send asks it again.
 */
async function runOwnership(
  service: SupabaseClient | undefined,
  publisherId: string | null | undefined,
  requiredUrls: readonly string[],
  optionalUrls: readonly string[],
): Promise<RunOwnership> {
  const required = folderRunIds(requiredUrls)
  const optional = folderRunIds(optionalUrls).filter((id) => !required.includes(id))
  const ids = [...required, ...optional]
  if (ids.length === 0) return { ok: true, allowed: new Set() }
  if (!service || typeof publisherId !== 'string') {
    return required.length > 0 ? { ok: false, problem: 'foreign' } : { ok: true, allowed: new Set() }
  }

  const { data, error } = await service
    .from('runs')
    .select('id, publisher_id')
    .in('id', ids)
  if (error) return { ok: false, problem: 'unreadable' }

  const rows = (data ?? []) as Array<{ id?: unknown; publisher_id?: unknown }>
  const allowed = new Set<string>()
  for (const id of ids) {
    const row = rows.find((candidate) => candidate.id === id && candidate.publisher_id === publisherId)
    if (row) {
      allowed.add(id)
      continue
    }
    if (required.includes(id)) return { ok: false, problem: 'foreign' }
  }
  return { ok: true, allowed }
}

/** The send's form: refused with the media error, as it always has been. */
async function publisherMatchedRunIds(
  service: SupabaseClient | undefined,
  publisherId: string | null | undefined,
  requiredUrls: readonly string[],
  optionalUrls: readonly string[],
): Promise<ReadonlySet<string>> {
  const owned = await runOwnership(service, publisherId, requiredUrls, optionalUrls)
  if (!owned.ok) throw new Error(MEDIA_PATH_ERROR)
  return owned.allowed
}

/**
 * ENG-2492 — the same ownership the send checks, asked before anything is claimed or moved to publishing, so
 * a picture that is not the piece's own is refused with its own reason instead of a `media_error` halfway
 * through. A plan the media planner itself cannot make is left to the send, which reports it as before.
 */
async function mediaOwnershipRefusal(
  service: SupabaseClient,
  output: ContentOutputDetails,
  postType: PostType,
  slideIndex: number | null,
  publisherId: string | null,
): Promise<PublishHeadlessFailure | null> {
  let planned: PlannedMedia[]
  try {
    planned = planPublishMedia(output, postType, slideIndex)
  } catch {
    return null
  }
  const owned = await runOwnership(
    service,
    publisherId,
    planned.map((item) => item.url),
    planned.flatMap((item) => (item.optionalThumbnail && item.thumbnail_url ? [item.thumbnail_url] : [])),
  )
  if (owned.ok) return null
  if (owned.problem === 'unreadable') {
    return refuse('media_unverified', 'media', MEDIA_UNREADABLE_MESSAGE, {
      status: 503,
      body: { error: MEDIA_UNREADABLE_MESSAGE, code: 'media_unverified' },
    })
  }
  return refuse('media_not_own', 'media', MEDIA_NOT_OWN_MESSAGE, {
    status: 422,
    body: { error: MEDIA_NOT_OWN_MESSAGE, code: 'media_not_own' },
  })
}

function planPublishMedia(
  output: ContentOutputDetails,
  postType: PostType,
  slideIndex?: number | null,
): PlannedMedia[] {
  // ENG-1179 — a video carousel: the 4:5 video first (Instagram sizes every item to the first),
  // then the carousel's slides. Only as a carousel; the registry offers nothing else for it.
  // Those slides stay in the source run's folder. The publisher check below is what lets them through.
  if (isVideoCarouselContent(output.content)) {
    if (postType !== 'carousel' || !output.video_url) return []
    return [
      { url: output.video_url },
      ...dedupeCarouselSlides(output.generated_image_urls ?? []).urls.map((url) => ({ url })),
    ]
  }

  // ENG-1268 — a style-matched carousel: its pages in order, each a video or an image (all 4:5).
  const styled = styledVideoContent(output.content)
  if (styled?.format === 'carousel') {
    if (postType !== 'carousel') return []
    // Never a shorter carousel: a page with no media refuses the whole post.
    const missing = styled.pages.findIndex((page) => !page.url)
    if (missing >= 0) throw new Error(`Page ${missing + 1} of this carousel has no media.`)
    return styled.pages.map((page) => ({ url: page.url! }))
  }

  if (VIDEO_POST_TYPES.has(postType) && output.video_url) {
    // ENG-1040 — a morning reel names its sharpest frame as the cover; Instagram otherwise takes the
    // first frame. Only a video that recorded one sends it, so every other video posts as before.
    const content = output.content as { cover_seconds?: unknown; cover_cleaned?: unknown; thumbnail_url?: unknown } | null | undefined
    // ENG-1177 — a cleaned cover is its own image (the frame with text and logos removed), sent as
    // the cover image itself; it is signed like the video (the bucket is private).
    // The frame time goes too: where a platform takes no cover image, it still picks that frame.
    const coverSeconds = content?.cover_seconds
    const planned: PlannedMedia = { url: output.video_url }
    if (typeof coverSeconds === 'number' && Number.isFinite(coverSeconds) && coverSeconds >= 0) {
      planned.thumbnail_timestamp_ms = Math.round(coverSeconds * 1000)
    }
    if (content?.cover_cleaned === true && typeof content.thumbnail_url === 'string') {
      planned.thumbnail_url = content.thumbnail_url
      planned.optionalThumbnail = true
    }
    return [planned]
  }
  if (!IMAGE_POST_TYPES.has(postType)) return []

  // Images (carousel/multi-image). Every destination gets the whole deck, except X: it allows
  // 4 pictures, so an image post sends the first 4. A chosen slide (ENG-2090) replaces that:
  // only that picture goes, including one past X's first 4. The Publish screen says which.
  const items: PlannedMedia[] = []
  if (output.generated_image_urls && output.generated_image_urls.length > 0) {
    const deck = dedupeCarouselSlides(output.generated_image_urls).urls
    if (typeof slideIndex === 'number') {
      const one = keptSlideForRawIndex(output.generated_image_urls, slideIndex)
      if (one) items.push({ url: one })
      return items
    }
    const urls = postType === 'image_tweet' ? deck.slice(0, X_IMAGE_LIMIT) : deck
    for (const imgUrl of urls) items.push({ url: imgUrl })
  }

  const heroUrl = output.hero_image?.image_url
  if (items.length === 0 && heroUrl) items.push({ url: heroUrl })
  return items
}

export async function resolveMedia(
  output: ContentOutputDetails,
  postType: PostType,
  options?: {
    slideIndex?: number | null
    publisherId?: string | null
    service?: SupabaseClient
  },
): Promise<Array<{ url: string; thumbnail_timestamp_ms?: number; thumbnail_url?: string }>> {
  const planned = planPublishMedia(output, postType, options?.slideIndex)
  const allowedRunIds = await publisherMatchedRunIds(
    options?.service,
    options?.publisherId,
    planned.map((item) => item.url),
    planned.flatMap((item) => (item.optionalThumbnail && item.thumbnail_url ? [item.thumbnail_url] : [])),
  )
  const sign = (url: string) => prepareMediaForPostForMe(url, {
    content: true,
    runId: output.run_id,
    publisherId: options?.publisherId,
    allowedRunIds,
  })
  const items: Array<{ url: string; thumbnail_timestamp_ms?: number; thumbnail_url?: string }> = []
  for (const item of planned) {
    const url = await sign(item.url)
    const timestamp = item.thumbnail_timestamp_ms == null
      ? {}
      : { thumbnail_timestamp_ms: item.thumbnail_timestamp_ms }
    if (item.optionalThumbnail && item.thumbnail_url) {
      // A cover image that cannot be signed never stops the post: the frame time stands in.
      const cover = await sign(item.thumbnail_url).catch(() => null)
      items.push(cover ? { url, ...timestamp, thumbnail_url: cover } : { url, ...timestamp })
      continue
    }
    items.push({ url, ...timestamp })
  }
  return items
}

const CAPTION_CHANGED_MESSAGE = 'The caption changed before this was sent, so nothing was posted. Check the new caption, then post again.'
const APPROVAL_CHANGED_MESSAGE = 'Its review status changed while this was being posted, so nothing was posted. Check the post, then post again.'

/** `carousel_copy.caption` as stored; '' when there is none. */
function carouselCopyCaption(copy: unknown): string {
  const caption = copy && typeof copy === 'object' ? (copy as { caption?: unknown }).caption : null
  return typeof caption === 'string' ? caption : ''
}

export function extractCaption(
  output: ContentOutputDetails,
  payload?: Record<string, unknown> | null,
): string {
  // Operator-edited text from the composer wins.
  if (typeof payload?.text === 'string') return payload.text
  if (typeof payload?.caption === 'string') return payload.caption
  if (typeof payload?.commentary === 'string') return payload.commentary

  const content = output.content as Record<string, unknown> | null | undefined
  if (content && typeof content === 'object') {
    if (typeof content.text === 'string') return content.text
    if (typeof content.linkedin_post === 'string') return content.linkedin_post
    if (typeof content.blog_post === 'string') return content.blog_post
    // Free-form/structured text nests the story under a `content` wrapper. The Sources footnote is
    // already baked into this body at generation.
    const inner = (
      content.content && typeof content.content === 'object' ? content.content : content
    ) as Record<string, unknown>
    if (typeof inner.body === 'string') return inner.body
    if (typeof inner.full_text === 'string') return inner.full_text
  }

  // Carousel/graphic: the authored post caption lives on carousel_copy.caption.
  const carouselCaption = output.carousel_copy?.caption
  if (typeof carouselCaption === 'string' && carouselCaption.trim()) return carouselCaption

  // NOTE (ENG-185): deliberately NO further stored-caption fallback. `UnifiedPostModal` omits `text`
  // entirely when the operator clears the caption box, so an absent key means "post the image
  // alone". Substituting the stored caption would publish AI copy against an explicit edit.
  return ''
}

/**
 * Instagram's `placement` is ALWAYS sent (ENG-536). Post for Me's default for a video is not
 * something a publisher that runs unattended should be inferring, and a reel posted to the timeline
 * is a different product. Precedence: an operator's explicit `payload.placement` (which may be
 * `stories`, a value the routine never picks), then the caller's `placement`, then the post type —
 * `reels` for a video, `timeline` for everything else.
 */
export function resolveInstagramPlacement(
  postType: PostType,
  input: Pick<PublishHeadlessInput, 'placement' | 'payload'>,
): 'reels' | 'stories' | 'timeline' {
  const fromPayload = input.payload?.placement
  if (fromPayload === 'reels' || fromPayload === 'stories' || fromPayload === 'timeline') {
    return fromPayload
  }
  if (input.placement) return input.placement
  return VIDEO_POST_TYPES.has(postType) ? 'reels' : 'timeline'
}

function buildPlatformConfigs(
  platform: SocialPlatform,
  postType: PostType,
  input: Pick<PublishHeadlessInput, 'placement' | 'payload'>,
): PlatformConfigurations | null {
  const payload = input.payload
  switch (platform) {
    case 'instagram':
      return { instagram: { placement: resolveInstagramPlacement(postType, input) } }
    case 'youtube':
      if (!payload) return null
      return {
        youtube: {
          title: typeof payload.title === 'string' ? payload.title : undefined,
          privacy_status: payload.privacy as 'public' | 'private' | 'unlisted' | undefined,
          made_for_kids: false,
        },
      }
    case 'tiktok':
      if (!payload) return null
      return {
        tiktok: {
          is_ai_generated: true, // Always true — our content is AI-generated
          privacy_status: typeof payload.privacy === 'string' ? payload.privacy : 'public',
          auto_add_music: postType === 'single_photo' || postType === 'multi_photo' || undefined,
        },
      }
    case 'facebook':
      if (!payload) return null
      return { facebook: { placement: 'timeline' } }
    case 'linkedin':
    case 'x':
    default:
      // LinkedIn and X use the base config (caption) only.
      return null
  }
}
