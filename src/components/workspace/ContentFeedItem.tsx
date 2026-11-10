'use client'

import React from 'react'
import Link from 'next/link'
import { FileText, Palette } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PieceFixCard } from '@/lib/content/staff-fix-rules'
import { FixChatLink, fixLine, isFixing } from './PieceFixLine'
import { SlideEditNote } from './SlideEditNote'
import type { SlideEditCard } from '@/lib/content/slide-edit-card'
import { Button } from '@/components/ui/button'
import { initials } from '@/lib/format/initials'
import type { FeedRenderStatus } from '@/lib/content/feed-image-status'
import { canShowRetract } from '@/lib/compliance/retract-eligibility'
import { TakeBackApprovalButton } from './TakeBackApprovalButton'

/**
 * What the empty picture slot SAYS — ENG-475.
 *
 * The slot itself is unchanged; only its label is. Before this, a carousel with no pictures showed
 * its format name whether it was two minutes into a healthy render, twenty minutes into a slow one,
 * or permanently dead — three states, one word, and the operator's only recourse was a reload.
 *
 * The format name stays the fallback for everything else on the feed, and for a carousel whose
 * state has not been answered yet. Silence about a state we do not know is honest; the bug was
 * silence about states we did.
 */
export function renderPlaceholderLabel(
  item: Pick<FeedItem, 'hasCarousel' | 'renderState'>,
  fallback: string,
): { label: string; failed: boolean } {
  const chip = renderStateChip(item)
  return chip ? { label: chip.label, failed: chip.failed } : { label: fallback, failed: false }
}

/**
 * The render state as a CHIP, shown beside the format badge whether or not there is a thumbnail.
 *
 * The picture slot alone was not enough, and the reason is easy to miss: a carousel mid-render
 * usually DOES have a thumbnail. The feed's chain falls back to the scraped article image, so the
 * card draws that photo, takes the image branch, and the placeholder label — the only thing saying
 * a render was happening — never rendered at all. The operator saw a finished-looking card with
 * someone else's photo on it and no indication anything was still running.
 *
 * So the state lives in the badge row, which always renders. The placeholder keeps the same words
 * for the case where there is genuinely nothing to show.
 *
 * Returns null when there is nothing to say: a non-carousel, a state not yet answered, or a
 * finished render. A chip on a finished piece is noise, and noise is what gets ignored.
 */
export function renderStateChip(
  item: Pick<FeedItem, 'hasCarousel' | 'renderState'>,
): { label: string; failed: boolean } | null {
  const state = item.renderState
  if (!item.hasCarousel || !state) return null
  if (state.state === 'rendering') {
    // "3/5" only when the structure declared a count. A bare "Drawing" beats an invented
    // denominator — a wrong number reads as progress that is not happening.
    //
    // "0 of 5" wrapped to two lines and pushed the whole card header down, so the count is written
    // as a fraction and the chip is `whitespace-nowrap` at both render sites.
    const progress =
      state.expectedSlides && state.expectedSlides > 0
        ? ` ${state.renderedSlides}/${state.expectedSlides}`
        : ''
    return { label: `Drawing${progress}`, failed: false }
  }
  if (state.state === 'failed') return { label: 'Render failed', failed: true }
  return null
}

export interface FeedItem {
  id: string
  runId: string
  title: string
  summary: string
  imageUrl: string | null
  thumbnailUrl: string | null
  format: string
  formatName: string
  /** ENG-1561 — the style set the piece was made in (staff only; null otherwise). A quiet label. */
  styleSetName?: string | null
  reviewStatus: string
  /**
   * ENG-552 item 3 — LIVE on a social account, which `reviewStatus` does not say.
   *
   * `null` means "not checked on this request", not "no". Only the Published filter resolves it, so
   * the ordinary feed renders `reviewStatus` exactly as before rather than claiming a piece is
   * unpublished on the strength of a lookup that never ran.
   */
  sociallyPublished?: boolean | null
  reviewedBy: string | null
  reviewedAt: string | null
  rejectionReason: string | null
  createdAt: string
  hasCarousel: boolean
  hasAudio: boolean
  hasVideo: boolean
  hasImages: boolean
  heroImage: Record<string, unknown> | null
  versionNumber: number
  /** Versions of this piece. The chat list turns each one into its own card. */
  contentLog?: Array<{
    version: number
    generatedAt?: string | null
    changed?: string | null
    variantId?: string
    imageUrls?: string[]
    rejection?: { issue?: string | null; feedback?: string | null } | null
  }>
  /** Set when this row is one version in the "From this chat" list. */
  versionChip?: number
  /** Saved render to open for this row. The current row leaves it empty. */
  openVariantId?: string
  /** False on an older version row: it can be opened, and it is not approved on its own. */
  currentVersion?: boolean
  /** Feed content kind — `agent_video_storyboard` gets the multi-scene review affordance (U5). */
  kind?: string | null
  /** `content_outputs.video_status` — drives the storyboard review vs "open video" affordance. */
  videoStatus?: string | null
  /** Feed triage (U14/R21): true when this draft was produced by an automation run. */
  fromAutomation?: boolean
  /**
   * ENG-497 — the chat session whose run produced this piece, or null for a piece with no
   * conversation behind it (an unattended automation). Read by the Chat+Feed panel to mark the
   * pieces the open chat made; the Content Library has no chat to compare against and ignores it.
   */
  conversationId?: string | null
  /** Who produced this piece (R4) — the run's publisher. Null when unresolvable (deleted
   *  account, legacy row): the card then renders without a creator label. */
  creator?: { id: string; name: string; avatarUrl: string | null } | null
  /**
   * ENG-475 — what `content_render_variants` says about this CAROUSEL's pictures.
   *
   * A carousel run flips straight to `completed` and renders afterwards, so its render state was
   * never readable from `runs.status`. The card used to infer "still rendering" from
   * "carousel with no images" plus a clock, and could not tell a slow render from a dead one.
   *
   * Undefined until the poll answers, which is NOT the same as "no render": an undefined state
   * draws exactly the placeholder it drew before.
   */
  renderState?: FeedRenderStatus
  /**
   * §15 R20 / KTD15 — the piece is blocked at publish until A47 staff clear it.
   *
   * Shown on the CARD, not only in the chat that produced the piece: an unattended automation run
   * has no conversation to announce into, so chat alone leaves a blocked piece invisible until
   * someone attempts a publish — and makes the week-three block-rate criterion measure a queue
   * nobody works.
   *
   * Independent of `reviewStatus`. A piece can be editorially APPROVED and still §15-blocked, which
   * is exactly the state that needs finding.
   */
  awaitingGuidelineClearance?: boolean
  /**
   * ENG-326 R7 — the confirmed writing rules could not be met, and the piece was saved anyway.
   *
   * The DIFFERENCE from `awaitingGuidelineClearance` above is the whole point: that one BLOCKS at
   * publish and needs A47 staff to clear it; this one blocks nothing (R8, KD3). It says "a human
   * should read this before it goes out" — which is why the two badges look different and why this
   * one never became a gate. A flagged piece publishes exactly like any other.
   *
   * False (never a badge) for `passed`, `repaired`, and for every piece whose client is unarmed.
   */
  requirementsFlagged?: boolean
  /**
   * `repair_failed` (the automatic fix was refused) or `unchecked` (the body could not be read) —
   * the two cases `requirementsFlagged` covers, kept separate because they need different hover
   * text. An operator told "the rules were broken" would go looking for a violation that, in the
   * `unchecked` case, nobody ever found.
   */
  requirementsStatus?: string | null
  /**
   * ENG-1821 — lessons from this client's own rejections that the piece still breaks after the
   * automatic fix. Advisory: the piece is delivered (Andre, 2 Nov), and the card names the rule so
   * the reviewer reads for it instead of finding it only after opening the piece.
   */
  brokenLessons?: string[]
  /** ENG-2009 — "Reject & fix it" on this piece: running, or what came of it. */
  fix?: PieceFixCard | null
  /** ENG-2010 — a single-slide picture edit running on this piece, or how the last one ended. */
  slideEdit?: SlideEditCard | null
  /**
   * ENG-370 R6 — the standing-rules check was EXPECTED to judge this piece and never came back.
   *
   * Not a third badge. `awaitingGuidelineClearance` and `requirementsFlagged` above both say
   * something was FOUND; this one says nothing is known either way, which is why it renders as a
   * dashed outline rather than as another filled pill. An empty verdict column and a clean pass are
   * indistinguishable on a card that shows nothing for both, and the difference matters to whoever
   * decides to publish.
   *
   * Server-computed (`guidelineCheckNeverRan`): article-text format, created after the check
   * shipped, no completed verdict. False for a legacy piece, a carousel, and a clean pass alike.
   */
  notCheckedYet?: boolean
  /**
   * ENG-147 — the bound `compliance_pieces` row for this output, when the workspace is regulated.
   * Null on unregulated feeds and on regulated rows that never entered the gate.
   */
  compliancePieceId?: string | null
  compliancePieceStatus?: string | null
}

/** Marker for the agent multi-scene storyboard (mirrors AGENT_VIDEO_STORYBOARD_KIND, kept as a literal
 *  so this client component doesn't import the server media-bridge module). */
const AGENT_VIDEO_STORYBOARD_KIND = 'agent_video_storyboard'
/** ENG-1271 — a style-matched video (mirrors STYLED_VIDEO_KIND in agent-media-kinds). */
const STYLED_VIDEO_KIND = 'styled_video'

interface ContentFeedItemProps {
  item: FeedItem
  workspaceId: string
  /** #399: regulated workspace — the review route 403s Approve/Reject (the compliance gate decides),
   *  so hide those buttons rather than let the operator click into a dead 403. */
  regulated?: boolean
  onApprove?: (id: string) => void
  onReject?: (id: string) => void
  onRetract?: (id: string) => void
  /** ENG-1862 — "Take back approval" on an approved piece that has not gone out; refreshes the card. */
  onTakenBack?: (id: string) => void
  /**
   * ENG-147 — viewer is staff or a workspace approver. `false` hides Retract (the route 403s).
   * `true` / omitted keep the button when the piece itself is retractable.
   */
  canRetract?: boolean | null
  onPublish?: (id: string) => void
  /**
   * ENG-496 — workspace has at least one connected destination (WordPress or a social).
   *
   * `false` disables Publish and points at Connectors. `true` / omitted / `null` keep the live
   * button: a failed connector read is not "zero destinations", and existing call sites that
   * never asked the question must not start hiding Publish.
   */
  hasConnectedDestination?: boolean | null
  onOpen: (id: string, variantId?: string) => void
  isActioning?: boolean
  /** 'list' = horizontal row (default); 'grid' = vertical card with the thumbnail on top. */
  variant?: 'list' | 'grid'
  /** ENG-885: hide generate / storyboard-edit / publish; approve/reject stay if callbacks exist. */
  viewOnly?: boolean
  /**
   * ENG-497 — this piece came out of the chat open beside the feed.
   *
   * Passed rather than derived from `item.conversationId` because only the caller knows which chat
   * is open, and the Content Library has no chat at all. A card must never claim "this chat" on a
   * surface where there isn't one.
   */
  fromThisChat?: boolean
}

const FORMAT_BADGES: Record<string, { label: string; className: string }> = {
  carousel: { label: 'Carousel', className: 'bg-secondary/10 text-secondary' },
  video: { label: 'Video', className: 'bg-muted text-foreground' },
  text: { label: 'Text', className: 'bg-secondary/10 text-secondary' },
  audio: { label: 'Audio', className: 'bg-warning/10 text-warning' },
  graphic: { label: 'Graphic', className: 'bg-teal-600/10 text-teal-600' },
}

const STATUS_LABELS: Record<string, { text: string; className: string }> = {
  draft: { text: 'Draft', className: 'text-muted-foreground' },
  pending_review: { text: 'Review needed', className: 'text-warning' },
  approved: { text: 'Approved', className: 'text-teal-600' },
  rejected: { text: 'Rejected', className: 'text-destructive' },
  // ENG-2009 — rejected with "Reject & fix it", and the fix is still running.
  fixing: { text: 'Fixing…', className: 'text-warning' },
  published: { text: 'Published', className: 'text-teal-600' },
  // ENG-1498 — marked published by hand, and no social post of it went out.
  marked_published: { text: 'Marked published (not posted)', className: 'text-muted-foreground' },
}

const BORDER_STYLES: Record<string, string> = {
  pending_review: 'border-l-[3px] border-l-warning',
  published: 'border-l-[3px] border-l-teal-600',
  rejected: 'border-l-[3px] border-l-destructive opacity-70',
  fixing: 'border-l-[3px] border-l-warning',
}

function FormatThumbnailFallback({
  item,
  fallbackLabel,
}: {
  item: FeedItem
  fallbackLabel: string
}) {
  const slot = renderPlaceholderLabel(item, fallbackLabel)
  const isText = getFormatKey(item.format) === 'text' && !item.hasCarousel

  if (isText && !slot.failed) {
    const mark = initials(item.title)
    return (
      <div
        data-testid="text-format-placeholder"
        className="flex flex-col items-center justify-center gap-1 text-muted-foreground"
      >
        <FileText className="h-5 w-5" aria-hidden="true" />
        {mark ? <span className="type-micro">{mark}</span> : null}
      </div>
    )
  }

  return (
    <span
      className={cn(
        'type-micro uppercase text-center',
        slot.failed ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {slot.label}
    </span>
  )
}

function getFormatKey(format: string): string {
  const lower = format.toLowerCase()
  if (lower.includes('carousel')) return 'carousel'
  if (lower.includes('video')) return 'video'
  if (lower.includes('audio') || lower.includes('podcast')) return 'audio'
  // ENG-708 — the one-picture format. After the carousel arm on purpose: a spec name is either.
  if (lower.includes('graphic')) return 'graphic'
  return 'text'
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  return `${days}d ago`
}

/** Compact "who made this" mark (R4): the avatar when one exists, initials otherwise. */
function CreatorLabel({ creator }: { creator: NonNullable<FeedItem['creator']> }) {
  const initials = creator.name
    .split(/\s+/)
    .map((w) => w[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()
  return (
    <span
      className="inline-flex items-center gap-1 min-w-0 text-muted-foreground"
      title={`Created by ${creator.name}`}
    >
      {creator.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={creator.avatarUrl} alt="" className="w-4 h-4 rounded-full object-cover flex-shrink-0" />
      ) : (
        <span className="w-4 h-4 rounded-full bg-muted flex items-center justify-center type-micro flex-shrink-0">
          {initials || '?'}
        </span>
      )}
      <span className="truncate max-w-[120px]">{creator.name}</span>
    </span>
  )
}

/**
 * ENG-326 R7 — hover text for the advisory flag, in an operator's words.
 *
 * No rule codes and no mechanics: the person reading this is a non-technical operator deciding
 * whether to open the piece. The two statuses say genuinely different things, so they get different
 * sentences — "the rules were broken" would send someone hunting for a violation that, on the
 * `unchecked` path, nobody ever found.
 */
function requirementsFlagTitle(status: string | null | undefined): string {
  return status === 'unchecked'
    ? "This piece's writing rules could not be checked — the article body could not be read. Have a look before publishing."
    : "This piece missed one of its confirmed writing rules and the automatic fix couldn't repair it without changing facts. Have a look before publishing."
}

/** ENG-1821 — names the first broken lesson; the review panel lists them all. */
function brokenLessonsTitle(lessons: string[]): string {
  const more = lessons.length - 1
  return `This breaks your rule: "${lessons[0]}"${more > 0 ? ` (and ${more} more)` : ''}. We couldn't fix it automatically — read it before approving.`
}

function VersionChip({ version }: { version?: number }) {
  if (version == null) return null
  return (
    <span className="inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded type-micro bg-muted text-foreground">
      v{version}
    </span>
  )
}

/** Timestamp + creator mark — shared by the list and grid footers (mirrors ItemActions). */
function ItemFooterMeta({ item, className }: { item: FeedItem; className?: string }) {
  return (
    <div className={cn('type-micro flex items-center gap-1.5 flex-wrap', item.reviewStatus === 'rejected' && !isFixing(item) ? 'text-destructive' : 'text-muted-foreground', className)}>
      {item.awaitingGuidelineClearance && (
        <span className="flex flex-col gap-0.5">
          {/* The `title` STAYS — it is the desktop hover, and it is what the existing badge tests
              read. The visible sibling below is the phone treatment, because a `title` never fires
              on a touchscreen (R14). Both carry the same explanation. */}
          <span
            className="flex-shrink-0 self-start rounded px-1.5 py-0.5 font-semibold bg-accent text-primary"
            title="This piece breaks one of the publication's own standing editorial rules. A member of the A47 team has to clear it before it can be published."
          >
            Awaiting clearance
          </span>
          <span className="lg:hidden type-micro text-muted-foreground">
            Breaks a standing editorial rule — the A47 team has to clear it before it can be published.
          </span>
        </span>
      )}
      {item.notCheckedYet && (
        // DASHED and HOLLOW, deliberately: the two pills above are statements about the piece, and
        // this is a statement about the absence of one. A solid chip would read as a third status
        // to triage; an outline reads as "unknown", which is what it means.
        <span className="flex flex-col gap-0.5">
          <span
            className="flex-shrink-0 self-start rounded border border-dashed border-current/40 px-1.5 py-0.5 text-muted-foreground"
            title="Nobody has checked this piece against the publication's standing writing rules — it has neither passed nor failed them."
          >
            Not checked yet
          </span>
          <span className="lg:hidden type-micro text-muted-foreground">
            Nobody has checked this against the writing rules — it has neither passed nor failed them.
          </span>
        </span>
      )}
      {item.requirementsFlagged && (
        // Visually DISTINCT from "Awaiting clearance" above — amber and unbolded, because this one
        // is advisory. Two operators reading two identical-looking badges would learn that one of
        // them can be ignored, and then ignore both. `flex-wrap` on the row above is what keeps the
        // two of them from overflowing the card when they co-occur.
        <span className="flex flex-col gap-0.5">
          <span
            className="flex-shrink-0 self-start rounded border border-warning/30 bg-warning/[0.08] px-1.5 py-0.5 text-warning"
            title={requirementsFlagTitle(item.requirementsStatus)}
          >
            Missed writing rules
          </span>
          <span className="lg:hidden type-micro text-muted-foreground">
            {requirementsFlagTitle(item.requirementsStatus)}
          </span>
        </span>
      )}
      {item.brokenLessons && item.brokenLessons.length > 0 && (
        <span className="flex flex-col gap-0.5">
          <span
            className="flex-shrink-0 self-start rounded border border-warning/30 bg-warning/[0.08] px-1.5 py-0.5 text-warning"
            title={brokenLessonsTitle(item.brokenLessons)}
          >
            Breaks a client rule
          </span>
          <span className="lg:hidden type-micro text-muted-foreground">
            {brokenLessonsTitle(item.brokenLessons)}
          </span>
        </span>
      )}
      <span className="flex-shrink-0">
        {item.reviewStatus === 'rejected' && item.reviewedAt
          ? `Rejected ${timeAgo(item.reviewedAt)}`
          : `Generated ${timeAgo(item.createdAt)}`}
      </span>
      {item.creator && (
        <>
          <span aria-hidden>·</span>
          <CreatorLabel creator={item.creator} />
        </>
      )}
      {item.styleSetName && (
        <>
          <span aria-hidden>·</span>
          <span className="inline-flex items-center gap-1" title="Style set" data-testid="feed-style-set">
            <Palette className="h-3 w-3" aria-hidden="true" />
            {item.styleSetName}
          </span>
        </>
      )}
    </div>
  )
}

/** Approve / reject / publish controls — shared by the list and grid layouts. */
function ItemActions({
  item,
  workspaceId,
  regulated,
  onApprove,
  onReject,
  onRetract,
  canRetract,
  onPublish,
  hasConnectedDestination,
  isActioning,
  viewOnly = false,
  onOpen,
  onTakenBack,
}: Pick<ContentFeedItemProps, 'item' | 'workspaceId' | 'regulated' | 'onApprove' | 'onReject' | 'onRetract' | 'canRetract' | 'onPublish' | 'hasConnectedDestination' | 'isActioning' | 'viewOnly' | 'onTakenBack'> & { onOpen?: (id: string) => void }) {
  if (!onApprove || !onReject) return null
  // ENG-1271 — a style-matched video is decided on its review card (the plan first, then the video),
  // with the "I've checked this" tick: the feed opens the card instead of a bare Approve.
  if (item.kind === STYLED_VIDEO_KIND && onOpen && (item.reviewStatus === 'draft' || item.reviewStatus === 'pending_review')) {
    return (
      <Button size="sm" className="type-micro h-11 lg:h-7 px-3" onClick={() => onOpen(item.id)}>
        {item.reviewStatus === 'draft' ? 'Review plan →' : 'Review video →'}
      </Button>
    )
  }
  // A multi-scene storyboard is reviewed on its own surface (per-scene edit + approve-and-render), not
  // via the generic Approve button (which would mark it approved WITHOUT starting the render). Route the
  // operator there instead. External users stay on the feed and only approve/reject.
  if (!viewOnly && item.kind === AGENT_VIDEO_STORYBOARD_KIND) {
    // Only a still-`storyboarding` item is in the review gate; once it is rendering / stitching /
    // rendered / completed the surface is a video to open, not a storyboard to review.
    const reviewable = item.videoStatus === 'storyboarding' || item.videoStatus == null
    return (
      <Link
        href={`/w/${workspaceId}/video/${item.id}`}
        className="inline-flex items-center h-11 lg:h-7 px-3 type-micro rounded bg-primary text-primary-foreground hover:opacity-90"
      >
        {reviewable ? 'Review storyboard →' : 'Open video →'}
      </Link>
    )
  }
  // #399: on a regulated workspace the legacy Approve/Reject path is 403'd server-side — the binding
  // decision is an independent approver through the compliance gate. Show a hint, not dead buttons.
  // Publish is left as-is (its own gate governs it).
  if (regulated && (item.reviewStatus === 'pending_review' || item.reviewStatus === 'draft')) {
    return (
      // R14 — the reason was a `title` attribute, which never fires on a touchscreen: a phone
      // operator saw the words "Compliance gate" and no way to learn what they meant or where to
      // go. Both now render as text, and the link is the "right place" the requirement asks for.
      <span className="flex flex-col items-end gap-0.5 type-micro text-muted-foreground">
        <span className="italic">Approve through the compliance gate</span>
        <Link
          href={`/dashboard/clients/${workspaceId}/approvals`}
          className="inline-flex h-11 items-center underline underline-offset-2 lg:h-auto"
        >
          Open compliance approvals
        </Link>
      </span>
    )
  }
  return (
    <>
      {(item.reviewStatus === 'pending_review' || item.reviewStatus === 'draft') && (
        <div className="flex gap-1.5">
          <Button size="sm" className="type-micro h-11 lg:h-7 px-3" onClick={() => onApprove(item.id)} disabled={isActioning}>
            Approve
          </Button>
          <Button size="sm" variant="outline" className="type-micro h-11 lg:h-7 px-3" onClick={() => onReject(item.id)} disabled={isActioning}>
            Reject
          </Button>
        </div>
      )}
      {canShowRetract({
        regulated,
        compliancePieceId: item.compliancePieceId,
        compliancePieceStatus: item.compliancePieceStatus,
        canRetract,
      }) && onRetract && (
        <Button
          size="sm"
          variant="outline"
          className="type-micro h-11 lg:h-7 px-3"
          onClick={() => onRetract(item.id)}
          disabled={isActioning}
        >
          Retract
        </Button>
      )}
      {/* ENG-1862 — approved by accident: back to waiting for review (and its Today story with it). */}
      {item.reviewStatus === 'approved' && item.sociallyPublished !== true && !regulated && onTakenBack && (
        <TakeBackApprovalButton pieceId={item.id} onTakenBack={() => onTakenBack(item.id)} />
      )}
      {/* ENG-552 item 3 — `sociallyPublished`, not just `reviewStatus`. Before ENG-713 a
          routine-published piece stayed `approved` in the column, so the card said "Published"
          (from `displayStatus`) with a live Publish button beside it. The settlement now flips the
          column for routine posts; this guard still covers pieces posted before that and the chat
          and manual social publishers, which do not flip it. */}
      {item.reviewStatus === 'approved' && item.sociallyPublished !== true && onPublish && (
        hasConnectedDestination === false ? (
          <span className="flex flex-col items-end gap-0.5 type-micro text-muted-foreground">
            <Button size="sm" className="type-micro h-11 lg:h-7 px-3" disabled>
              Publish
            </Button>
            <span>Connect a destination first</span>
            <Link
              href={`/w/${workspaceId}/connectors`}
              className="inline-flex h-11 items-center underline underline-offset-2 lg:h-auto"
            >
              Open Connectors
            </Link>
          </span>
        ) : (
          <Button size="sm" className="type-micro h-11 lg:h-7 px-3" onClick={() => onPublish(item.id)}>
            Publish
          </Button>
        )
      )}
    </>
  )
}

export const ContentFeedItem = React.memo(function ContentFeedItem({
  item,
  workspaceId,
  regulated,
  fromThisChat,
  onApprove,
  onReject,
  onRetract,
  canRetract,
  onPublish,
  hasConnectedDestination,
  onOpen,
  isActioning,
  variant = 'list',
  viewOnly = false,
  onTakenBack,
}: ContentFeedItemProps) {
  const formatKey = getFormatKey(item.format)
  const badge = FORMAT_BADGES[formatKey] ?? FORMAT_BADGES.text
  // ENG-552 item 3 → ENG-713. The routine's publish settlement now flips `review_status` to
  // `published` when the post completes (Andre, 2026-09-17), so a routine-posted piece reads like
  // a hand-published one on the ordinary feed. The social-record read stays for pieces posted
  // before that shipped and for the Published filter, which is the only place it is resolved.
  const displayStatus =
    item.sociallyPublished === true
      ? 'published'
      : item.reviewStatus === 'published' && item.sociallyPublished === false && item.compliancePieceStatus !== 'retracted'
        ? 'marked_published'
        : isFixing(item)
          ? 'fixing'
          : item.reviewStatus
  const statusLabel = STATUS_LABELS[displayStatus] ?? STATUS_LABELS.draft
  const borderStyle = BORDER_STYLES[displayStatus] ?? ''
  const struck = item.reviewStatus === 'rejected' && !isFixing(item)
  const fixText = fixLine(item)

  // ─── Grid variant — vertical card, thumbnail on top ───
  if (variant === 'grid') {
    return (
      <div
        className={cn(
          'bg-card rounded-2xl border border-border overflow-hidden flex flex-col transition-colors hover:border-foreground/30',
          fromThisChat && 'border-primary/30 ring-1 ring-primary/20',
          borderStyle
        )}
      >
        <button type="button" onClick={() => onOpen(item.id, item.openVariantId)} className="text-left group">
          {item.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.thumbnailUrl} alt="" loading="lazy" className="w-full aspect-[4/3] object-cover" />
          ) : (
            <div className="w-full aspect-[4/3] bg-muted flex items-center justify-center">
              <FormatThumbnailFallback item={item} fallbackLabel={badge.label} />
            </div>
          )}
          <div className="p-3">
            <div className="flex items-center gap-2 mb-1">
              <span className={cn('inline-flex items-center px-2 py-0.5 rounded type-micro', badge.className)}>
                {badge.label}
              </span>
              {(() => {
                const chip = renderStateChip(item)
                if (!chip) return null
                return (
                  <span
                    className={cn(
                      'inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded type-micro',
                      chip.failed
                        ? 'bg-destructive/10 text-destructive'
 : 'bg-warning/10 text-warning ',
                    )}
                  >
                    {chip.label}
                  </span>
                )
              })()}
              {fromThisChat && (
                <span className="inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded type-micro bg-primary/15 text-primary">
                  From this chat
                </span>
              )}
              <VersionChip version={item.versionChip} />
              {item.fromAutomation && (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded type-micro bg-primary/10 text-primary"
                >
                  Automation
                </span>
              )}
              <span className={cn('font-semibold text-sm truncate', struck && 'line-through')}>
                {item.title}
              </span>
            </div>
            <div className="text-xs text-muted-foreground line-clamp-2">
              {fixText ?? (item.rejectionReason ? `Rejected — ${item.rejectionReason}` : item.summary || item.formatName)}
            </div>
            <SlideEditNote item={item} className="mt-1" />
            <ItemFooterMeta item={item} className="mt-1" />
          </div>
        </button>
        <div className="px-3 pb-3 mt-auto flex items-center justify-between gap-2">
          <span className="flex flex-col gap-0.5">
            <span className={cn('type-micro', statusLabel.className)}>{statusLabel.text}</span>
            {fixText && <FixChatLink workspaceId={workspaceId} item={item} />}
          </span>
          <ItemActions item={item} workspaceId={workspaceId} regulated={regulated} onApprove={onApprove} onReject={onReject} onRetract={onRetract} canRetract={canRetract} onPublish={onPublish} hasConnectedDestination={hasConnectedDestination} isActioning={isActioning} viewOnly={viewOnly} onOpen={onOpen} onTakenBack={onTakenBack} />
        </div>
      </div>
    )
  }

  // ─── List variant — horizontal row (default) ───
  return (
    <div
      className={cn(
        'bg-card rounded-2xl border border-border p-4 transition-colors',
        fromThisChat && 'border-primary/30 ring-1 ring-primary/20',
        borderStyle
      )}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:gap-4 lg:items-start">
      {/* Click the thumbnail or the text to open the piece inline (no navigation away). The action
          buttons live outside this button so approving/rejecting never triggers the viewer. */}
      <button
        type="button"
        onClick={() => onOpen(item.id, item.openVariantId)}
        className="flex gap-4 items-start flex-1 min-w-0 text-left group"
      >
        {/* Thumbnail — the real produced image, or a neutral placeholder (never a random colour) */}
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt=""
            loading="lazy"
            className="w-16 h-16 lg:w-20 lg:h-20 rounded-lg flex-shrink-0 object-cover border border-border/60"
          />
        ) : (
          <div className="w-16 h-16 lg:w-20 lg:h-20 rounded-lg flex-shrink-0 bg-muted flex items-center justify-center p-1">
            <FormatThumbnailFallback item={item} fallbackLabel={badge.label} />
          </div>
        )}

        <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1">
          <span
            className={cn(
              'inline-flex items-center px-2.5 py-0.5 rounded type-micro',
              badge.className
            )}
          >
            {badge.label}
          </span>
          {(() => {
            const chip = renderStateChip(item)
            if (!chip) return null
            return (
              <span
                className={cn(
                  'inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded type-micro',
                  chip.failed
                    ? 'bg-destructive/10 text-destructive'
 : 'bg-warning/10 text-warning ',
                )}
              >
                {chip.label}
              </span>
            )
          })()}
          {fromThisChat && (
            <span className="inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded type-micro bg-primary/15 text-primary">
              From this chat
            </span>
          )}
          <VersionChip version={item.versionChip} />
          {item.fromAutomation && (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded type-micro bg-primary/10 text-primary"
            >
              Automation
            </span>
          )}
          <span
            className={cn(
              'font-semibold text-sm',
              struck && 'line-through'
            )}
          >
            {item.title}
          </span>
        </div>
        <div className={cn('text-xs text-muted-foreground mb-1', fixText ? 'line-clamp-2' : 'truncate')}>
          {fixText ?? (item.rejectionReason
            ? `Rejected — ${item.rejectionReason}`
            : item.summary || item.formatName)}
        </div>
        <SlideEditNote item={item} className="mb-1" />
        <ItemFooterMeta item={item} />
        </div>
      </button>

      {/* Actions — approve / reject / publish. Viewing the full piece is a click on the card body. */}
      {/* Below `lg` this is its own row under the card body, not a squeezed right-hand column:
          at 390px the three-column row left the actions ~90px wide and under the 44px floor. */}
      <div className="flex w-full flex-row items-center justify-between gap-2 lg:w-auto lg:flex-col lg:items-end lg:justify-start flex-shrink-0">
        <div className={cn('type-micro', statusLabel.className)}>
          {statusLabel.text}
        </div>
        {fixText && <FixChatLink workspaceId={workspaceId} item={item} />}
        <ItemActions
          item={item}
          workspaceId={workspaceId}
          regulated={regulated}
          onApprove={onApprove}
          onReject={onReject}
          onRetract={onRetract}
          canRetract={canRetract}
          onPublish={onPublish}
          hasConnectedDestination={hasConnectedDestination}
          isActioning={isActioning}
          viewOnly={viewOnly}
          onOpen={onOpen}
          onTakenBack={onTakenBack}
        />
      </div>
      </div>
    </div>
  )
})
