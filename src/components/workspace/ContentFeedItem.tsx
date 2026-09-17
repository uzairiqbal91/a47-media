'use client'

import React from 'react'
import Link from 'next/link'
import { FileText } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { initials } from '@/lib/format/initials'
import type { FeedRenderStatus } from '@/lib/content/feed-image-status'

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
   * ENG-179: the graphic's render lifecycle — `pending`/`rendering` while the queue works on it,
   * `failed` when it gave up, `completed` once the picture landed. Null on a non-graphic piece, and
   * `completed` on a pre-ENG-179 graphic (which never had a status and always had its image).
   */
  graphicStatus?: string | null
  /** Why the render failed, shown on the failed card so the operator knows what to do next. */
  graphicError?: string | null
  /**
   * ENG-475 — what `content_render_variants` says about this CAROUSEL's pictures.
   *
   * The sibling of `graphicStatus`, for the format that never had one. A graphic's queue state was
   * always readable from `runs.status`; a carousel's never was, because a carousel run flips
   * straight to `completed` and renders afterwards. So the card inferred "still rendering" from
   * "carousel with no images" plus a clock, and could not tell a slow render from a dead one.
   *
   * Undefined until the poll answers, which is NOT the same as "no render": an undefined state
   * draws exactly the placeholder it drew before.
   */
  renderState?: FeedRenderStatus
  /** ENG-179 R9: the social caption. Present from the moment the copy lands, before any picture. */
  caption?: string | null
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
}

/** Marker for the agent multi-scene storyboard (mirrors AGENT_VIDEO_STORYBOARD_KIND, kept as a literal
 *  so this client component doesn't import the server media-bridge module). */
const AGENT_VIDEO_STORYBOARD_KIND = 'agent_video_storyboard'

interface ContentFeedItemProps {
  item: FeedItem
  workspaceId: string
  /** #399: regulated workspace — the review route 403s Approve/Reject (the compliance gate decides),
   *  so hide those buttons rather than let the operator click into a dead 403. */
  regulated?: boolean
  onApprove: (id: string) => void
  onReject: (id: string) => void
  onPublish?: (id: string) => void
  /**
   * ENG-496 — workspace has at least one connected destination (WordPress or a social).
   *
   * `false` disables Publish and points at Connectors. `true` / omitted / `null` keep the live
   * button: a failed connector read is not "zero destinations", and existing call sites that
   * never asked the question must not start hiding Publish.
   */
  hasConnectedDestination?: boolean | null
  onOpen: (id: string) => void
  isActioning?: boolean
  /** 'list' = horizontal row (default); 'grid' = vertical card with the thumbnail on top. */
  variant?: 'list' | 'grid'
  /**
   * ENG-497 — this piece came out of the chat open beside the feed.
   *
   * Passed rather than derived from `item.conversationId` because only the caller knows which chat
   * is open, and the Content Library has no chat at all. A card must never claim "this chat" on a
   * surface where there isn't one.
   */
  fromThisChat?: boolean
  /** ENG-179 R7: re-enqueue a failed graphic's render. */
  onRetryGraphic?: (id: string) => void
  /** True while THIS card's retry request is in flight — the control disables so a double-click
   *  cannot fire twice. (The server CAS is the real guarantee; this stops the second request.) */
  isRetryingGraphic?: boolean
}

/** ENG-179: the graphic's picture is still on the queue — the copy and caption already exist. */
function isGraphicPending(item: FeedItem): boolean {
  return item.graphicStatus === 'pending' || item.graphicStatus === 'rendering'
}

/**
 * The graphic's render state, as one line under the title (R7).
 *
 * A failed graphic gets its reason AND a retry where the operator is already looking — the plan's
 * KD3 point that a chat-only notice misses an operator who closed the thread.
 */
function GraphicRenderState({
  item,
  onRetry,
  retrying,
}: {
  item: FeedItem
  onRetry: (id: string) => void
  retrying: boolean
}) {
  if (item.graphicStatus === 'failed') {
    return (
      <div className="mt-1.5 flex items-start gap-2 flex-wrap">
        <span className="text-[11px] text-destructive min-w-0">
          Image failed{item.graphicError ? ` — ${item.graphicError}` : ''}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="text-[11px] h-6 px-2"
          disabled={retrying}
          onClick={(e) => {
            // The whole card body is a button that opens the piece; retrying must not also open it.
            e.stopPropagation()
            onRetry(item.id)
          }}
        >
          {retrying ? 'Retrying…' : 'Retry image'}
        </Button>
      </div>
    )
  }
  if (isGraphicPending(item)) {
    return (
      <div className="mt-1.5 text-[11px] text-muted-foreground">
        Image queued — it will appear here when it is rendered.
      </div>
    )
  }
  return null
}

const FORMAT_BADGES: Record<string, { label: string; className: string }> = {
  carousel: { label: 'Carousel', className: 'bg-secondary/10 text-secondary' },
  video: { label: 'Video', className: 'bg-editorial-callout text-editorial-teal' },
  text: { label: 'Text', className: 'bg-secondary/10 text-secondary' },
  audio: { label: 'Audio', className: 'bg-amber-500/10 text-amber-600' },
  infographic: { label: 'Infographic', className: 'bg-teal-600/10 text-teal-600' },
}

const STATUS_LABELS: Record<string, { text: string; className: string }> = {
  draft: { text: 'Draft', className: 'text-muted-foreground' },
  pending_review: { text: 'Review needed', className: 'text-amber-600' },
  approved: { text: 'Approved', className: 'text-teal-600' },
  rejected: { text: 'Rejected', className: 'text-destructive' },
  published: { text: 'Published', className: 'text-teal-600' },
}

const BORDER_STYLES: Record<string, string> = {
  pending_review: 'border-l-[3px] border-l-amber-500',
  published: 'border-l-[3px] border-l-teal-600',
  rejected: 'border-l-[3px] border-l-destructive opacity-70',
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
        {mark ? <span className="text-[10px] font-semibold tracking-wide">{mark}</span> : null}
      </div>
    )
  }

  return (
    <span
      className={cn(
        'text-[10px] font-medium uppercase tracking-wide text-center leading-tight',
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
  if (lower.includes('infographic')) return 'infographic'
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
        <span className="w-4 h-4 rounded-full bg-muted flex items-center justify-center text-[8px] font-semibold flex-shrink-0">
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

/** Timestamp + creator mark — shared by the list and grid footers (mirrors ItemActions). */
function ItemFooterMeta({ item, className }: { item: FeedItem; className?: string }) {
  return (
    <div className={cn('text-[11px] flex items-center gap-1.5 flex-wrap', item.reviewStatus === 'rejected' ? 'text-destructive' : 'text-muted-foreground', className)}>
      {item.awaitingGuidelineClearance && (
        <span className="flex flex-col gap-0.5">
          {/* The `title` STAYS — it is the desktop hover, and it is what the existing badge tests
              read. The visible sibling below is the phone treatment, because a `title` never fires
              on a touchscreen (R14). Both carry the same explanation. */}
          <span
            className="flex-shrink-0 self-start rounded px-1.5 py-0.5 font-semibold bg-[#F6E7E1] text-[#B8451E]"
            title="This piece breaks one of the publication's own standing editorial rules. A member of the A47 team has to clear it before it can be published."
          >
            Awaiting clearance
          </span>
          <span className="lg:hidden text-[10.5px] leading-snug text-muted-foreground">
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
          <span className="lg:hidden text-[10.5px] leading-snug text-muted-foreground">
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
            className="flex-shrink-0 self-start rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-900"
            title={requirementsFlagTitle(item.requirementsStatus)}
          >
            Missed writing rules
          </span>
          <span className="lg:hidden text-[10.5px] leading-snug text-muted-foreground">
            {requirementsFlagTitle(item.requirementsStatus)}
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
  onPublish,
  hasConnectedDestination,
  isActioning,
}: Pick<ContentFeedItemProps, 'item' | 'workspaceId' | 'regulated' | 'onApprove' | 'onReject' | 'onPublish' | 'hasConnectedDestination' | 'isActioning'>) {
  // A multi-scene storyboard is reviewed on its own surface (per-scene edit + approve-and-render), not
  // via the generic Approve button (which would mark it approved WITHOUT starting the render). Route the
  // operator there instead.
  if (item.kind === AGENT_VIDEO_STORYBOARD_KIND) {
    // Only a still-`storyboarding` item is in the review gate; once it is rendering / stitching /
    // rendered / completed the surface is a video to open, not a storyboard to review.
    const reviewable = item.videoStatus === 'storyboarding' || item.videoStatus == null
    return (
      <Link
        href={`/w/${workspaceId}/video/${item.id}`}
        className="inline-flex items-center h-11 lg:h-7 px-3 text-[11px] font-semibold rounded bg-primary text-primary-foreground hover:opacity-90"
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
      <span className="flex flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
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
      {item.reviewStatus === 'pending_review' && (
        <div className="flex gap-1.5">
          <Button size="sm" className="text-[11px] h-11 lg:h-7 px-3" onClick={() => onApprove(item.id)} disabled={isActioning}>
            Approve
          </Button>
          <Button size="sm" variant="outline" className="text-[11px] h-11 lg:h-7 px-3" onClick={() => onReject(item.id)} disabled={isActioning}>
            Reject
          </Button>
        </div>
      )}
      {item.reviewStatus === 'draft' && (
        <Button size="sm" variant="outline" className="text-[11px] h-11 lg:h-7 px-3" onClick={() => onApprove(item.id)} disabled={isActioning}>
          Approve
        </Button>
      )}
      {/* ENG-552 item 3 — `sociallyPublished`, not just `reviewStatus`. Before ENG-713 a
          routine-published piece stayed `approved` in the column, so the card said "Published"
          (from `displayStatus`) with a live Publish button beside it. The settlement now flips the
          column for routine posts; this guard still covers pieces posted before that and the chat
          and manual social publishers, which do not flip it. */}
      {item.reviewStatus === 'approved' && item.sociallyPublished !== true && onPublish && (
        hasConnectedDestination === false ? (
          <span className="flex flex-col items-end gap-0.5 text-[11px] text-muted-foreground">
            <Button size="sm" className="text-[11px] h-11 lg:h-7 px-3" disabled>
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
          <Button size="sm" className="text-[11px] h-11 lg:h-7 px-3" onClick={() => onPublish(item.id)}>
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
  onPublish,
  hasConnectedDestination,
  onOpen,
  isActioning,
  variant = 'list',
  onRetryGraphic,
  isRetryingGraphic,
}: ContentFeedItemProps) {
  const formatKey = getFormatKey(item.format)
  const badge = FORMAT_BADGES[formatKey] ?? FORMAT_BADGES.text
  // ENG-552 item 3 → ENG-713. The routine's publish settlement now flips `review_status` to
  // `published` when the post completes (Andre, 2026-09-17), so a routine-posted piece reads like
  // a hand-published one on the ordinary feed. The social-record read stays for pieces posted
  // before that shipped and for the Published filter, which is the only place it is resolved.
  const displayStatus = item.sociallyPublished === true ? 'published' : item.reviewStatus
  const statusLabel = STATUS_LABELS[displayStatus] ?? STATUS_LABELS.draft
  const borderStyle = BORDER_STYLES[displayStatus] ?? ''
  const graphicState = onRetryGraphic ? (
    <GraphicRenderState item={item} onRetry={onRetryGraphic} retrying={!!isRetryingGraphic} />
  ) : null
  // R9: the caption is what gets posted beside the picture, so it belongs on the card — and it is
  // there from the first instant, minutes before any image. Legacy graphics have none and render
  // exactly as before.
  const caption = item.caption?.trim()

  // ─── Grid variant — vertical card, thumbnail on top ───
  if (variant === 'grid') {
    return (
      <div
        className={cn(
          'bg-card rounded-2xl border border-black/10 overflow-hidden flex flex-col transition-all hover:border-black/20',
          fromThisChat && 'border-primary/30 ring-1 ring-primary/20',
          borderStyle
        )}
      >
        <button type="button" onClick={() => onOpen(item.id)} className="text-left group">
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
              <span className={cn('inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold', badge.className)}>
                {badge.label}
              </span>
              {(() => {
                const chip = renderStateChip(item)
                if (!chip) return null
                return (
                  <span
                    className={cn(
                      'inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-semibold',
                      chip.failed
                        ? 'bg-destructive/10 text-destructive'
                        : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                    )}
                  >
                    {chip.label}
                  </span>
                )
              })()}
              {fromThisChat && (
                <span className="inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-primary/15 text-primary">
                  From this chat
                </span>
              )}
              {item.fromAutomation && (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary"
                >
                  Automation
                </span>
              )}
              <span className={cn('font-display font-semibold text-sm truncate', item.reviewStatus === 'rejected' && 'line-through')}>
                {item.title}
              </span>
            </div>
            <div className="text-xs text-muted-foreground line-clamp-2">
              {item.rejectionReason ? `Rejected — ${item.rejectionReason}` : item.summary || item.formatName}
            </div>
            {caption && (
              <div className="mt-1.5 text-[11px] text-foreground/80 line-clamp-3 whitespace-pre-wrap">{caption}</div>
            )}
            <ItemFooterMeta item={item} className="mt-1" />
          </div>
        </button>
        {/* Outside the card-body button: the retry control is itself a button, and nesting one
            inside another is invalid HTML that React refuses to hydrate. */}
        {graphicState && <div className="px-3 pb-2">{graphicState}</div>}
        <div className="px-3 pb-3 mt-auto flex items-center justify-between gap-2">
          <span className={cn('text-[11px] font-medium', statusLabel.className)}>{statusLabel.text}</span>
          <ItemActions item={item} workspaceId={workspaceId} regulated={regulated} onApprove={onApprove} onReject={onReject} onPublish={onPublish} hasConnectedDestination={hasConnectedDestination} isActioning={isActioning} />
        </div>
      </div>
    )
  }

  // ─── List variant — horizontal row (default) ───
  return (
    <div
      className={cn(
        'bg-card rounded-2xl border border-black/10 p-4 transition-all',
        fromThisChat && 'border-primary/30 ring-1 ring-primary/20',
        borderStyle
      )}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:gap-4 lg:items-start">
      {/* Click the thumbnail or the text to open the piece inline (no navigation away). The action
          buttons live outside this button so approving/rejecting never triggers the viewer. */}
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className="flex gap-4 items-start flex-1 min-w-0 text-left group"
      >
        {/* Thumbnail — the real produced image, or a neutral placeholder (never a random colour) */}
        {item.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnailUrl}
            alt=""
            loading="lazy"
            className="w-16 h-16 lg:w-20 lg:h-20 rounded-lg flex-shrink-0 object-cover border border-black/5"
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
              'inline-flex items-center px-2.5 py-0.5 rounded text-[11px] font-semibold',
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
                  'inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-semibold',
                  chip.failed
                    ? 'bg-destructive/10 text-destructive'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
                )}
              >
                {chip.label}
              </span>
            )
          })()}
          {fromThisChat && (
            <span className="inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-primary/15 text-primary">
              From this chat
            </span>
          )}
          {item.fromAutomation && (
            <span
              className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-primary/10 text-primary"
            >
              Automation
            </span>
          )}
          <span
            className={cn(
              'font-display font-semibold text-sm',
              item.reviewStatus === 'rejected' && 'line-through'
            )}
          >
            {item.title}
          </span>
        </div>
        <div className="text-xs text-muted-foreground mb-1 truncate">
          {item.rejectionReason
            ? `Rejected — ${item.rejectionReason}`
            : item.summary || item.formatName}
        </div>
        {caption && (
          <div className="mb-1 text-[11px] text-foreground/80 line-clamp-3 whitespace-pre-wrap">{caption}</div>
        )}
        <ItemFooterMeta item={item} />
        </div>
      </button>

      {/* Actions — approve / reject / publish. Viewing the full piece is a click on the card body. */}
      {/* Below `lg` this is its own row under the card body, not a squeezed right-hand column:
          at 390px the three-column row left the actions ~90px wide and under the 44px floor. */}
      <div className="flex w-full flex-row items-center justify-between gap-2 lg:w-auto lg:flex-col lg:items-end lg:justify-start flex-shrink-0">
        <div className={cn('text-[11px] font-medium', statusLabel.className)}>
          {statusLabel.text}
        </div>
        <ItemActions
          item={item}
          workspaceId={workspaceId}
          regulated={regulated}
          onApprove={onApprove}
          onReject={onReject}
          onPublish={onPublish}
          hasConnectedDestination={hasConnectedDestination}
          isActioning={isActioning}
        />
      </div>
      </div>
      {/* Outside the card-body button: the retry control is itself a button, and nesting one inside
          another is invalid HTML that React refuses to hydrate. */}
      {graphicState}
    </div>
  )
})
