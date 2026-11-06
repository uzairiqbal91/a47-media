'use client'

import { useRef, useState, type ReactNode } from 'react'
import type { AudienceRegion } from '@/lib/editorial/brand-audience'
import { Ban, Flag, Loader2 } from 'lucide-react'

import type { DailyPlanItemRow } from '@/types/database'
import { workspaceLibraryPieceHref } from '@/components/workspace/open-piece-param'
import {
  itemFootageSchema,
  isReleasableHold,
  canTakeBackStory,
  itemMaterialSchema,
  TERMINAL_EXECUTION_STATUSES,
} from '@/lib/editorial/types'

import {
  bucketLabel,
  executionSentence,
  formatLine,
  formatMismatchSentence,
  footageIsAnswerable,
  footageSentence,
  readRepostVideo,
  repostVideoSentence,
  shortTime,
  SOURCE_LABELS,
  type FootageView,
} from './today-copy'
import { TodaySources } from './TodaySources'
import { TodayVideoReview, type VideoReviewAction } from './TodayVideoReview'
import { readAcceptedSlideshow, readAcceptedVideoCarousel, readSlideshowPiece, type AcceptedSlideshow } from '@/lib/editorial/morning-slideshow-state'
import type { TodayClip, TodayReel, TodayReelCarousel } from '@/lib/editorial/today-view'
import { STYLED_VIDEO_PAGE_CENTS } from '@/lib/usage/prices'
import { PlainButton } from '@/components/ui/plain-button'

/** A video can be watched, changed and approved only while its story is still to come. */
const VIDEO_EDITABLE_STATUSES = new Set(['pending', 'queued', 'held'])
import { alsoTrendingLine, headStartLine, postedByLine, reelCarouselLine, storyFromTag } from './today-copy'

/**
 * ENG-533 (ENG-529 U3) — one pick on the morning card.
 *
 * ─── The grouped-card pattern ───
 *
 * Apple Fitness's grouped cards: everything about one thing in one bordered block. Keep / Swap / Drop
 * are three buttons, one of which is always on. ENG-1486 (Fish, 23 Oct, layout A): they are accent
 * buttons now, because the old grey segmented control did not read as something to press. The one
 * that is ON is the only filled one on the card (Keep by default), the others are a rust outline
 * (Swap) and a quiet text button (Drop), so a card still shows exactly one answer. On a desk they
 * stand in a column beside the story, with its picture on the other side, once the card is wide
 * enough for three columns (720 px, a container query); narrower, a row under the story.
 *
 * ─── The risk chip stays visible ALWAYS ───
 *
 * Not on hover, not behind a disclosure, not only under silence. `risk_flag` is what makes a piece
 * HELD when nobody answers, so it is the single most consequential thing on the card — and the
 * client's own decision to keep it is what overrides the hold. A chip that appears only in some
 * states would be missing from exactly the state where it decides the outcome.
 *
 * ─── Sources ───
 *
 * Rendered by `TodaySources`, which owns the contract and the reasoning behind it. Restating it
 * here would leave two docblocks free to disagree about code that lives in only one of them.
 */

export type PickDecision = 'keep' | 'swap' | 'drop'

/** ENG-1006 — the button a person actually pressed, in the past tense. */
const DECIDED_LABEL: Record<PickDecision, string> = { keep: 'kept', swap: 'swapped', drop: 'dropped' }

/**
 * ENG-1486 — the decision buttons' look. The answer that is ON is the one filled button (rust; a Drop
 * that is on reads as the warning it is). Off, Keep and Swap are rust outlines, so both read as
 * something to press, and Drop stays quiet: it is the one a client should not press by accident.
 */
function decisionButtonClass(option: PickDecision, on: boolean, swapOpen: boolean): string {
  if (on) {
    return option === 'drop'
      ? 'border border-destructive/40 bg-destructive/10 text-destructive'
      : 'border border-primary bg-primary text-primary-foreground hover:bg-primary/90'
  }
  if (option === 'drop') return 'text-muted-foreground hover:bg-muted hover:text-destructive'
  if (option === 'swap' && swapOpen) return 'border-[1.5px] border-primary bg-primary/10 text-primary'
  return 'border-[1.5px] border-primary bg-card text-primary hover:bg-primary/10'
}

/** The footage half of `material`, parsed through U1's own schema so the statuses cannot drift. */
export /**
 * ENG-601 — how many sources this item actually carries.
 *
 * Defensive because `sources` is jsonb and a row may predate any schema — the same reason
 * `execution-dispatch.ts` reads it through its own guard rather than trusting the column's shape.
 * Anything unreadable counts as ZERO, which is the safe direction: it makes the card say "I cannot
 * make this" about an item the dispatcher would also refuse.
 */
function readSourceCount(sources: unknown): number {
  return Array.isArray(sources) ? sources.length : 0
}

/**
 * ENG-606 step 4 — did this newsroom's accounts have the story before the paper did?
 *
 * Read through the schema rather than reached into: `material` is jsonb and a row may predate the
 * key entirely. An unreadable or absent value means an ordinary pick, which is the reading that
 * makes the card claim LESS rather than more.
 */
function readHeadStart(material: unknown): { accounts: string[]; firstBy: string; hours: number; publisher: string } | null {
  const parsed = itemMaterialSchema.safeParse(material ?? {})
  if (!parsed.success || !parsed.data.head_start) return null
  const head = parsed.data.head_start
  // A recorded zero would mean the run measured no lead. It never writes one, and rendering
  // "0 hours before Gulf News" for a corrupt row is worse than saying nothing.
  return head.hours > 0 ? head : null
}

/** ENG-1025 — where the story came from, who posted it, and whether X or Reddit also carried it. */
function readStoryOrigin(material: unknown) {
  const parsed = itemMaterialSchema.safeParse(material ?? {})
  if (!parsed.success) return { tag: null, postedBy: null, alsoTrending: null }
  return {
    tag: storyFromTag(parsed.data.story_from),
    postedBy: parsed.data.watch_list ? postedByLine(parsed.data.watch_list) : null,
    alsoTrending: alsoTrendingLine(parsed.data.also_trending ?? []),
  }
}

/** ENG-1070 — sites the owner said cannot be trusted. */
function readRefusedOutlets(material: unknown): string[] {
  const parsed = itemMaterialSchema.safeParse(material ?? {})
  return parsed.success ? parsed.data.outlet_refused ?? [] : []
}

/** ENG-1070 — the websites behind this story the owner has not yet said they trust. */
function readPendingOutlets(material: unknown): { host: string; publisher: string; url: string }[] {
  const parsed = itemMaterialSchema.safeParse(material ?? {})
  return parsed.success ? parsed.data.pending_outlets ?? [] : []
}

function readFootage(material: unknown): FootageView | null {
  const parsed = itemMaterialSchema.safeParse(material ?? {})
  if (!parsed.success || !parsed.data.footage) return null
  const footage = itemFootageSchema.safeParse(parsed.data.footage)
  return footage.success ? footage.data : null
}

export function TodayPickCard({
  workspaceId,
  item,
  answerable,
  deadline,
  timezone,
  region,
  willBeHeldOnSilence,
  deadlineHoldsUnapproved,
  swappedInHeadline,
  swappedInSources,
  busy,
  onDecide,
  onOpenSwap,
  onSupplyFootage,
  onDropAfterConfirm,
  onReleaseHeld,
  onTakeBack,
  onTrustOutlet,
  approvalLine = null,
  pieceRejected = false,
  refreshApproval = null,
  reel = null,
  onVideoAction,
  clips,
  slideshowOffered = false,
  onAcceptSlideshow,
  videoCarouselOffer = null,
  onAcceptVideoCarousel,
  picture = null,
  swapOpen = false,
  swapPanel = null,
}: {
  workspaceId: string
  item: DailyPlanItemRow
  /** True while the plan is `proposed` — the only time Keep / Swap / Drop can be recorded. */
  answerable: boolean
  /** `HH:MM` in the routine's zone, for the footage sentence's "before 11:00". */
  deadline: string | null
  timezone: string
  /** ENG-642 — the region the plan was made under; null for older plans (read as the UAE). */
  region: AudienceRegion | null
  /** From `decideConfirmation`, not from `risk_flag` — the cap holds pieces that carry no flag. */
  willBeHeldOnSilence: boolean
  /**
   * ENG-1007 — the routine is set to "don't post it": at the deadline EVERY story nobody approved is
   * held, kept or not, so "held unless you keep it" would be a promise Keep cannot keep.
   */
  deadlineHoldsUnapproved: boolean
  /** Set on a pick whose decision is `swap`: the backup now standing in for it. */
  swappedInHeadline: string | null
  /** ENG-1504 (Amna, 20 Oct, D6) — the swapped-in story's own sources, shown with its headline. */
  swappedInSources?: unknown
  busy: boolean
  onDecide: (decision: PickDecision) => void
  onOpenSwap: () => void
  onSupplyFootage: (input: {
    clipUrl?: string
    file?: File
    ownerHandle?: string
  }) => Promise<{ ok: boolean; error?: string }>
  /** Post-confirmation Drop. Absent while the plan is still answerable. */
  onDropAfterConfirm?: () => void
  /** ENG-1862 — "Take back approval": the story goes back to waiting for a person, nothing remade. */
  onTakeBack?: () => void
  /** ENG-1712 — "Looks right — post it" on a story held for a person to look at. */
  onReleaseHeld?: () => void
  /** ENG-1070 — the owner's one-click answer to "can this website be trusted?". */
  onTrustOutlet?: (host: string, trusted: boolean) => void
  /** ENG-1006 — "Approved automatically at 11:00" once the day is locked; `pickApprovalLine`. */
  approvalLine?: string | null
  /** ENG-1356 — a person rejected the piece; its slot drops it instead of posting it. */
  pieceRejected?: boolean
  /**
   * ENG-1072 — a story a refresh brought in, waiting for this person's Approve. Nothing is made
   * until they press it; Skip moves it to the passed-over stories (Andre, 6 Oct 2026).
   */
  /** `replaces` (ENG-1131): the headline of the story this backup stands in for, whose article could not be opened. */
  refreshApproval?: { newSince: string | null; replaces?: string | null; onApprove: () => void; onSkip: () => void } | null
  /** ENG-1039 — the finished morning video for a reposted-video story, when one exists. */
  reel?: TodayReel | null
  /** ENG-1039 — approve / take back / change the finished video. Absent on a past day's card. */
  onVideoAction?: (body: VideoReviewAction) => Promise<{ ok: boolean; error?: string }>
  /** ENG-1503 — the clips today's hunt watched, for "Use a different video". */
  clips?: TodayClip[]
  /** ENG-1197 — no video fit today: a photo slideshow of this carousel story is offered. */
  slideshowOffered?: boolean
  /** ENG-1197 — accept the offer. Absent on a past day's card. */
  onAcceptSlideshow?: () => Promise<{ ok: boolean; error?: string; note?: string }>
  /** ENG-1198 — a fit video of this same story, kept to open this carousel as slide 1. */
  /** ENG-1373 — `slides` set: a reel's offer, a video carousel of its own clip instead of the reel. */
  videoCarouselOffer?: { account: string; postUrl: string; slides?: number } | null
  onAcceptVideoCarousel?: () => Promise<{ ok: boolean; error?: string; note?: string }>
  /** ENG-1486 — the story's picture (its first source's share image), or null to lay out without one. */
  picture?: string | null
  /** ENG-1486 — the desk's inline swap is open under this card (`TodaySwapInline`). */
  swapOpen?: boolean
  swapPanel?: React.ReactNode
}) {
  const [footageOpen, setFootageOpen] = useState(false)
  const [clipUrl, setClipUrl] = useState('')
  /**
   * Whose clip it is.
   *
   * OPTIONAL, and it says so, because the common case is a pasted Instagram link where the handle is
   * already in the URL. It exists for the other case: a direct video URL or an upload names nobody,
   * and the credit D15 requires cannot be written from nothing — the compositor then refuses the clip
   * and the piece quietly becomes a carousel.
   */
  const [ownerHandle, setOwnerHandle] = useState('')
  const [footageBusy, setFootageBusy] = useState(false)
  const [footageError, setFootageError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const footage = readFootage(item.material)
  const bucket = bucketLabel(item.bucket, region)
  const slot = shortTime(item.slot_time)
  // ENG-1072 — a refreshed story's Approve box already says it waits; the held sentence would repeat it.
  const execution = refreshApproval ? null : executionSentence(item, timezone, pieceRejected)
  const mismatch = formatMismatchSentence(item)
  // ENG-1032 — a reposted watch-list video is its own story: no source to cite, no clip to add.
  const repostVideo = item.format === 'clip_reel' ? readRepostVideo(item.material) : null
  // ENG-1224 — an approved morning slideshow, posting from its own video slot: no clip to add.
  const slideshowPiece = item.format === 'clip_reel' ? readSlideshowPiece(item.material) : null
  const footageLine =
    item.format === 'clip_reel' && !repostVideo && !slideshowPiece ? footageSentence(footage ?? { status: 'none' }, deadline) : null
  const decision: PickDecision = (item.decision as PickDecision | null) ?? 'keep'

  /**
   * ENG-601 (U7) — TWO different facts, and conflating them tells a client something untrue.
   *
   * `unmakeable` is "there is nothing to cite", which is exactly the condition
   * `execution-dispatch.ts` refuses on:
   *
   *     if (directiveSourceUrls(item.sources).length === 0) return failItem(…noSources…)
   *
   * Keeping such a pick buys a failure notice hours later. The refusal was already right; what was
   * missing was saying so before the day is spent. So the BUTTON is governed by this.
   *
   * ⚠ ENG-606 — the watch-list WORDING that used to live beside this is gone, and it never once
   * rendered. It keyed on `material.origin === 'social'`, which only a picked social candidate
   * carried, and gate G2 refused every social candidate in three production runs. Those stories now
   * have their own section and never enter this pipeline at all.
   *
   * What survives is the distinction that earned this docblock: "there is nothing to cite" is not
   * "this came from your watch list". The first version of U7b used the source count for both, and
   * a fixture with a legitimately flagged, sourceless pick — nothing to do with social — caught it
   * about to tell that client "your watched accounts have it".
   */
  const unmakeable = !repostVideo && !slideshowPiece && readSourceCount(item.sources) === 0
  const headStart = readHeadStart(item.material)
  const origin = readStoryOrigin(item.material)
  const pendingOutlets = readPendingOutlets(item.material)
  const refusedOutlets = readRefusedOutlets(item.material)

  /**
   * Drop stays available until the piece is finished.
   *
   * `TERMINAL_EXECUTION_STATUSES` is U1's own list, imported rather than retyped: a ninth terminal
   * status added to that enum would otherwise stay droppable HERE while the drop route refused it,
   * and the client would meet a 409 for a button we drew.
   *
   * The route's `DROPPABLE_FROM` is deliberately NOT this list inverted — it also includes `held`,
   * which is non-terminal but needs saying out loud — which is why each side states its own.
   */
  const stoppable =
    !answerable &&
    !refreshApproval &&
    Boolean(onDropAfterConfirm) &&
    !TERMINAL_EXECUTION_STATUSES.includes(item.execution_status)

  const supply = async (input: { clipUrl?: string; file?: File }) => {
    setFootageBusy(true)
    setFootageError(null)
    const handle = ownerHandle.trim()
    const result = await onSupplyFootage(handle ? { ...input, ownerHandle: handle } : input)
    setFootageBusy(false)
    if (!result.ok) {
      setFootageError(result.error || 'Could not record that clip.')
      return
    }
    setClipUrl('')
    setOwnerHandle('')
    setFootageOpen(false)
  }

  // ENG-1486 — laid out by the CARD's width (`.today-pick` container query in globals.css), not the
  // screen's: on a laptop the sidebar and the decision rail leave the card far narrower than the
  // window, and three columns there squeezed the headline to one word a line.
  return (
    <article className="today-pick overflow-hidden rounded-xl border border-border bg-card">
      <div className="today-pick-grid p-4" data-picture={picture ? 'true' : 'false'} data-actions={answerable ? 'true' : 'false'}>
      {picture && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={picture}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          data-testid="pick-picture"
          className="today-pick-picture mb-3 aspect-video max-h-56 w-full rounded-lg bg-muted object-cover"
        />
      )}
      <div className="min-w-0">
      <header className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <h3 className="type-title-lg text-foreground">
          {item.headline}
        </h3>
      </header>

      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 type-micro text-muted-foreground">
        {origin.tag && <span className="rounded border border-border px-1.5 py-0.5">{origin.tag}</span>}
        {bucket && <span className="rounded border border-border px-1.5 py-0.5">{bucket}</span>}
        <span>{formatLine(item)}</span>
        {slot && <span>· {slot}</span>}
      </div>

      {item.angle && (
        <p className="mt-2 type-body-xs text-foreground/90">{item.angle}</p>
      )}

      {/* The run's own sentence, in the team's language. This is the product: it is what a client
          reads and disagrees with, which is why `reason` is NOT NULL on the row. */}
      <p className="mt-2 type-body-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Because:</span> {item.reason}
      </p>

      {/* ENG-606 step 4 — the sentence the watch list exists for. Above the sources, because it is
          about how this story REACHED the card rather than about what backs it, and a client who
          reads one line reads this one. */}
      {origin.postedBy && (
        <p className="mt-2 text-xs font-medium leading-relaxed text-foreground">{origin.postedBy}</p>
      )}
      {headStart && (
        <p className="mt-2 text-xs font-medium leading-relaxed text-foreground">
          {headStartLine(headStart)}
        </p>
      )}
      {origin.alsoTrending && (
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{origin.alsoTrending}</p>
      )}

      {/* ENG-1504 — a story swapped out is not being made: its links are to read, not its sources. */}
      <TodaySources sources={item.sources} label={swappedInHeadline ? SOURCE_LABELS.notMaking : SOURCE_LABELS.making} />

      {refreshApproval && (
        <div
          className="mt-2.5 space-y-2 rounded-md border border-success/30 bg-success/5 p-2.5"
          data-testid="refresh-approval"
        >
          <p className="type-body-xs text-foreground">
            <span className="font-semibold">
              {refreshApproval.replaces
                ? `Replaces “${refreshApproval.replaces}”, whose article couldn’t be opened.`
                : refreshApproval.newSince ? `New since ${refreshApproval.newSince}.` : 'New from your refresh.'}
            </span>{' '}
            Nothing is made until you approve it.
          </p>
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={refreshApproval.onApprove}
              className="min-h-[44px] flex-1 rounded-md border border-border bg-card type-label-sm text-foreground disabled:opacity-50"
            >
              Approve
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={refreshApproval.onSkip}
              className="min-h-[44px] flex-1 rounded-md border border-border bg-card type-label-sm text-muted-foreground disabled:opacity-50"
            >
              Skip
            </button>
          </div>
        </div>
      )}

      {/* ENG-1070 — no news outlet carried this story, two websites did. Each one the owner has not
          yet answered about is asked here; the story is held, never made or posted, until they do.
          The answer holds for this newsroom from now on. */}
      {refusedOutlets.length > 0 && (
        <p className="mt-2.5 rounded-md border border-border bg-muted/40 p-2 type-body-xs text-foreground">
          You said {refusedOutlets.join(' and ')} cannot be trusted, so this story will not be made.
        </p>
      )}
      {pendingOutlets.length > 0 && (
        <div
          className="mt-2.5 space-y-2 rounded-md border border-sky-500/30 bg-sky-500/5 p-2.5"
          data-testid="outlet-trust-prompt"
        >
          <p className="type-body-xs text-foreground">
            No news outlet reported this, but these websites did. Can we trust them? I will only make it
            once you say yes, and I will remember your answer.
          </p>
          {pendingOutlets.map((outlet) => (
            <div key={outlet.host} className="flex flex-wrap items-center justify-between gap-2">
              <a
                href={outlet.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-foreground underline underline-offset-2"
              >
                {outlet.publisher}
              </a>
              <span className="flex gap-1.5">
                <button
                  type="button"
                  disabled={busy || !onTrustOutlet}
                  onClick={() => onTrustOutlet?.(outlet.host, true)}
                  className="min-h-[36px] rounded-md border border-border bg-card px-3 type-micro text-foreground disabled:opacity-50"
                >
                  Yes, trust it
                </button>
                <button
                  type="button"
                  disabled={busy || !onTrustOutlet}
                  onClick={() => onTrustOutlet?.(outlet.host, false)}
                  className="min-h-[36px] rounded-md border border-border bg-card px-3 type-micro text-muted-foreground disabled:opacity-50"
                >
                  No
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      {/* ALWAYS visible when flagged — see the docblock. The second sentence changes with what the
          flag will actually do, so a client who has already kept it is not told it will be held. */}
      {/* ENG-601 — an unverified story gets its OWN box, not the generic risk chip.
          It is a different kind of problem: every other flag is about whether the story should go
          out, and this one is about whether we can make it at all. */}
      {unmakeable && (
        <p className="mt-2.5 rounded-md border border-border bg-muted/40 p-2 type-body-xs text-foreground">
          There is no source to cite for this one, so I cannot make it.
        </p>
      )}

      {/* ⚠ NOT gated on `unmakeable`. A story can be both genuinely risky AND have nothing to cite
          — pick-2 in the fixtures is exactly that — and hiding its editorial warning because of a
          missing link is how a flagged piece stops looking flagged. */}
      {/* ENG-1486 — on the A47 wash (rust at 8%) rather than amber: the card's one accent carries the
          warning, so it reads as part of this screen, not a sticker from another product. The reason
          is bold; what the flag will DO is its own sentence. */}
      {item.risk_flag && (
        <div
          data-testid="risk-flag"
          className="mt-3 flex gap-2.5 rounded-lg border border-primary/20 bg-accent px-3 py-2.5 text-sm leading-relaxed text-primary"
        >
          <Flag className="mt-0.5 size-4 shrink-0" strokeWidth={2} aria-hidden="true" />
          <p>
            <span className="font-semibold">
              Flagged: {(item.risk_note?.trim() || 'this one needs a person to look at it').replace(/[.\s]+$/, '')}.
            </span>
            {pendingOutlets.length > 0
              ? ' It is held until you answer below.'
              : answerable
              ? deadlineHoldsUnapproved
                ? ' It goes out only if you confirm today’s plan.'
                : willBeHeldOnSilence
                  ? ' It is held unless you keep it.'
                  : ' You have kept it, so it will go out.'
              : ''}
          </p>
        </div>
      )}

      {/* ENG-1039 — the finished video, to watch, change and approve. */}
      {repostVideo && onVideoAction && (
        <TodayVideoReview
          workspaceId={workspaceId}
          reel={reel}
          plannedAt={item.created_at}
          approvedAt={item.video_approved_at ?? null}
          slot={slot}
          editable={VIDEO_EDITABLE_STATUSES.has(item.execution_status)}
          withdrawable={VIDEO_EDITABLE_STATUSES.has(item.execution_status) || item.execution_status === 'made'}
          clips={clips}
          onAction={onVideoAction}
        />
      )}
      {/* ENG-1197 — no video fit today: a photo slideshow of this story, made once it is approved. */}
      {slideshowOffered && (
        <SlideshowOffer accepted={readAcceptedSlideshow(item.material)} onAccept={onAcceptSlideshow} />
      )}
      {/* ENG-1373 — the reel's own clip as a video carousel of its moments, posted in this slot instead of the reel. */}
      {videoCarouselOffer && typeof videoCarouselOffer.slides === 'number' && (
        <ReelCarouselOffer
          offer={{ ...videoCarouselOffer, slides: videoCarouselOffer.slides }}
          material={item.material}
          progress={reel?.videoCarousel ?? null}
          pieceHref={reel?.videoCarousel?.pieceId ? workspaceLibraryPieceHref(workspaceId, reel.videoCarousel.pieceId) : null}
          onAccept={onAcceptVideoCarousel}
        />
      )}
      {/* ENG-1198 — a video of this same story, to open the carousel as its first slide. */}
      {videoCarouselOffer && typeof videoCarouselOffer.slides !== 'number' && (
        <MorningOffer
          accepted={readAcceptedVideoCarousel(item.material)}
          offer={(
            <>
              A video of this story fits your brand:{' '}
              <a href={videoCarouselOffer.postUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-2">{videoCarouselOffer.account}</a>.
              {' '}Open this carousel with it as slide 1 (a video carousel, Instagram only)? It is made once the carousel is ready, and approving it approves the carousel too.
            </>
          )}
          button="Make a video carousel"
          acceptedLine="Video carousel accepted: it is made once this carousel is approved."
          startedLine="The video carousel is being made. It appears in the feed to watch and approve."
          onAccept={onAcceptVideoCarousel}
        />
      )}
      {repostVideo && !onVideoAction && (
        <p className="mt-2.5 rounded-md border border-border bg-background p-2 type-body-xs text-muted-foreground">
          {repostVideoSentence(repostVideo)}{' '}
          <a href={repostVideo.postUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-2">
            See the original post
          </a>
        </p>
      )}

      {slideshowPiece && (
        <p className="mt-2.5 rounded-md border border-border bg-background p-2 type-body-xs text-muted-foreground">
          A photo slideshow of one of today&apos;s carousel stories. A person approved it, so it posts by itself in this video slot.
        </p>
      )}

      {footageLine && (
        <div className="mt-2.5 rounded-md border border-border bg-background p-2">
          <p className="type-body-xs text-muted-foreground">{footageLine}</p>
          {answerable && footageIsAnswerable(footage) && (
            <>
              <button
                type="button"
                onClick={() => setFootageOpen((open) => !open)}
                aria-expanded={footageOpen}
                className="mt-1.5 inline-flex min-h-[44px] items-center text-xs font-semibold text-foreground underline underline-offset-2"
              >
                {footageOpen ? 'Close' : 'Add a clip'}
              </button>

              {footageOpen && (
                <div className="mt-1.5 space-y-2">
                  {footageError && (
                    <p role="alert" className="type-micro text-destructive">
                      {footageError}
                    </p>
                  )}
                  <label className="block type-micro text-muted-foreground" htmlFor={`clip-${item.id}`}>
                    Paste a link to a clip you have the rights to use
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`clip-${item.id}`}
                      type="url"
                      inputMode="url"
                      value={clipUrl}
                      onChange={(event) => setClipUrl(event.target.value)}
                      placeholder="https://…"
                      className="min-h-[44px] flex-1 rounded-lg border border-border bg-card px-3 type-label-sm"
                    />
                    <button
                      type="button"
                      disabled={footageBusy || !clipUrl.trim()}
                      onClick={() => supply({ clipUrl: clipUrl.trim() })}
                      className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-card px-3 type-label-sm disabled:opacity-50"
                    >
                      {footageBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      Use
                    </button>
                  </div>

                  {/* One optional field, and the reason it is optional is stated rather than left to
                      be discovered: a pasted Instagram link already names its owner, a raw video file
                      names nobody, and a clip we cannot credit is a clip we may not use. */}
                  <label
                    className="block type-micro text-muted-foreground"
                    htmlFor={`clip-owner-${item.id}`}
                  >
                    Whose clip is it? (only needed if the link is not an Instagram post)
                  </label>
                  <input
                    id={`clip-owner-${item.id}`}
                    type="text"
                    autoComplete="off"
                    value={ownerHandle}
                    onChange={(event) => setOwnerHandle(event.target.value)}
                    placeholder="@handle"
                    className="min-h-[44px] w-full rounded-lg border border-border bg-card px-3 type-label-sm"
                  />

                  {/* The upload arm's ceiling is the PLATFORM's and it is said before the tap, not
                      discovered as a 413 afterwards — R2's rule, applied to a size limit. */}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="video/mp4,video/quicktime,video/webm"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file) void supply({ file })
                    }}
                  />
                  <button
                    type="button"
                    disabled={footageBusy}
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex min-h-[44px] items-center text-xs font-semibold text-foreground underline underline-offset-2 disabled:opacity-50"
                  >
                    …or upload one (under 4 MB)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {swappedInHeadline && (
        <div className="mt-2.5 rounded-md border border-border bg-background p-2 text-xs leading-relaxed" data-testid="swapped-for">
          Swapped for: <span className="font-semibold">{swappedInHeadline}</span>{' '}
          <TodaySources sources={swappedInSources} label={SOURCE_LABELS.making} className="mt-1" />
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecide('keep')}
            className="ml-1 inline-flex min-h-[44px] items-center font-semibold underline underline-offset-2 disabled:opacity-50"
          >
            Undo
          </button>
        </div>
      )}

      {!answerable && (
        <div className="mt-3 space-y-1.5">
          {approvalLine && (
            <p className="type-body-xs text-foreground">{approvalLine}</p>
          )}
          {execution && (
            <p className="type-body-xs text-foreground">{execution}</p>
          )}
          {mismatch && (
            <p className="type-body-xs text-muted-foreground">{mismatch}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {/* ENG-1006 — a HELD piece is waiting for this person, so its link is the next action
                (a button, "Open the piece") rather than a footnote. Its sentence above says why. */}
            {item.content_output_id && (
              <a
                href={workspaceLibraryPieceHref(workspaceId, item.content_output_id)}
                className={
                  item.execution_status === 'held'
                    ? 'flex min-h-[44px] w-full items-center justify-center rounded-lg border-[1.5px] border-primary bg-card px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 sm:inline-flex sm:w-auto'
                    : 'inline-flex min-h-[44px] items-center type-caption underline underline-offset-2'
                }
              >
                {item.execution_status === 'held' ? 'Open the piece' : 'See the piece'}
              </a>
            )}
            {/* ENG-1849 — the carousel's "Fix slides" panel, opened: several slides in one repaint. */}
            {item.content_output_id && item.format === 'carousel' && !item.published_url && item.execution_status !== 'published' && (
              <a
                href={`${workspaceLibraryPieceHref(workspaceId, item.content_output_id)}#fix-slides`}
                className="inline-flex min-h-[44px] items-center type-caption underline underline-offset-2"
              >
                Fix slides
              </a>
            )}
            {/* ENG-1712 — the piece is made and only waits for a person to look; this is their yes. */}
            {onReleaseHeld && isReleasableHold(item) && (
              <button
                type="button"
                disabled={busy}
                onClick={onReleaseHeld}
                className="flex min-h-[44px] w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50 sm:inline-flex sm:w-auto"
              >
                Looks right — post it
              </button>
            )}
            {/* ENG-1862 — approved by accident: back to waiting for a person, the piece kept. Quiet, like
                the video card's own "Take back approval"; the red Drop below is the destructive one. */}
            {onTakeBack && !pieceRejected && canTakeBackStory(item) && (
              <PlainButton
                disabled={busy}
                onClick={onTakeBack}
                className="inline-flex min-h-[44px] items-center px-1 text-xs font-semibold text-muted-foreground underline underline-offset-2 disabled:opacity-50"
              >
                Take back approval
              </PlainButton>
            )}
            {item.published_url && (
              <a
                href={item.published_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center type-caption underline underline-offset-2"
              >
                See the post
              </a>
            )}
            {/* ENG-1486 — a red outline the width of its label, not a pale full-width bar: stopping a
                piece that is already made is the one destructive thing left on a confirmed card, so it
                should look like it, and look like a button. Next to "Open the piece" when both show. */}
            {stoppable && (
              <button
                type="button"
                disabled={busy}
                onClick={onDropAfterConfirm}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border-[1.5px] border-destructive/70 bg-card px-4 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50 sm:inline-flex sm:w-auto"
              >
                <Ban className="size-4" strokeWidth={2} aria-hidden="true" />
                Drop this one
              </button>
            )}
          </div>
        </div>
      )}
      </div>

      {answerable && (
        // Three buttons with `aria-pressed`, not a `tabs` role: these are not tabs, nothing is
        // revealed by pressing one, and a screen reader announcing "tab 2 of 3" would describe a
        // navigation that does not exist.
        <div
          role="group"
          aria-label={`What to do with “${item.headline}”`}
          className="today-pick-actions mt-3 grid grid-cols-3 gap-2"
        >
          {(['keep', 'swap', 'drop'] as const).map((option) => {
            const active = decision === option
            /**
             * ENG-601 — KEEP is off for an unverified story, because keep is what sends it to
             * execution, and execution refuses an item with no source. Leaving it on offers the
             * client a button whose only outcome is a failure notice hours later.
             *
             * Swap and Drop stay on: both are things a person can still usefully do with a story
             * nobody has reported.
             */
            const blocked = unmakeable && option === 'keep'
            /**
             * ENG-1006 — an untouched pick already shows Keep pressed (the default IS keep), so a
             * tap on Keep recorded the answer and changed nothing on screen. On production 35 of
             * 56 taps were exactly that, and Asad tapped one twice, twelve seconds apart. The
             * answer a person actually gave reads in the past tense, so the tap visibly lands.
             */
            const label = item.decision === option ? DECIDED_LABEL[option] : option
            return (
              <button
                key={option}
                type="button"
                disabled={busy || blocked}
                aria-pressed={active && !blocked}
                aria-expanded={option === 'swap' ? swapOpen : undefined}
                // ENG-606 — was "Nobody has reported this yet, so there is nothing to cite." That
                // named the U7b case, which never rendered. `blocked` is the ORDINARY sourceless
                // pick, and the tooltip has to describe why the button is actually off.
                title={blocked ? 'There is no source to cite for this one, so it cannot be made.' : undefined}
                onClick={() => (option === 'swap' ? onOpenSwap() : onDecide(option))}
                className={`min-h-[44px] rounded-lg text-sm font-semibold capitalize transition-colors disabled:opacity-50 ${decisionButtonClass(option, active && !blocked, swapOpen)}`}
              >
                {label}
              </button>
            )
          })}
        </div>
      )}
      </div>
      {swapPanel}
    </article>
  )
}

/** ENG-1197 — the offer, or what became of it once accepted. */
function SlideshowOffer({ accepted, onAccept }: { accepted: AcceptedSlideshow | null; onAccept?: () => Promise<{ ok: boolean; error?: string; note?: string }> }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const line = accepted?.note
    ?? (accepted?.started_at ? 'The photo slideshow is being made. It appears in the feed as a video to watch and approve.'
      : accepted ? 'Photo slideshow accepted: it is made once this carousel is approved.' : null)
  return (
    <div className="mt-2.5 rounded-md border border-border bg-background p-2 type-body-xs">
      {line ? (
        <p className="text-muted-foreground">{line}</p>
      ) : (
        <>
          <p className="text-muted-foreground">No video fit this story today. Also make a short photo slideshow from this carousel&apos;s photos? It is made once the carousel is approved, and you approve the video before it can post.</p>
          {onAccept && (
            <button
              type="button"
              disabled={busy}
              className="mt-1.5 rounded-md border border-border px-2 py-1 type-micro text-foreground disabled:opacity-60"
              onClick={() => {
                setBusy(true)
                setMessage(null)
                void onAccept()
                  .then((result) => setMessage(result.ok ? result.note ?? 'Accepted.' : result.error ?? 'That did not save. Try again.'))
                  .finally(() => setBusy(false))
              }}
            >
              {busy ? 'Saving…' : 'Make a photo slideshow'}
            </button>
          )}
          {message && <p className="mt-1 text-muted-foreground">{message}</p>}
        </>
      )}
    </div>
  )
}

/** ENG-1373 — what the reel story's card offers, and says once the person chose it. */
function ReelCarouselOffer({ offer, material, progress, pieceHref, onAccept }: {
  offer: { account: string; postUrl: string; slides: number }
  material: unknown
  progress: TodayReelCarousel | null
  pieceHref: string | null
  onAccept?: () => Promise<{ ok: boolean; error?: string; note?: string }>
}) {
  const chosen = readAcceptedVideoCarousel(material)
  const price = `$${((offer.slides * STYLED_VIDEO_PAGE_CENTS) / 100).toFixed(2)}`
  if (chosen?.started_at) {
    const line = reelCarouselLine(progress)
    return (
      <p className="mt-2.5 rounded-md border border-border bg-background p-2 type-body-xs text-muted-foreground">
        {line.text}
        {line.link && pieceHref && (
          <>
            {' '}
            <a href={pieceHref} className="font-semibold text-foreground underline underline-offset-2">{line.link}</a>
          </>
        )}
      </p>
    )
  }
  return (
    <MorningOffer
      // Chosen but never started (a charge that was refused, a slip): offered again, to try once more.
      accepted={null}
      offer={(
        <>
          Or make it a video carousel instead: {offer.slides} slides, each a different moment of this clip by{' '}
          <a href={offer.postUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-2">{offer.account}</a>.
          {' '}It costs {price}. You check its plan first, and it posts in this video&apos;s slot instead of the reel (never both).
        </>
      )}
      button="Make it a video carousel"
      acceptedLine=""
      startedLine=""
      onAccept={onAccept}
    />
  )
}

/** ENG-1198 — an offer a person takes up once; what became of it afterwards. */
function MorningOffer({ accepted, offer, button, acceptedLine, startedLine, onAccept }: {
  accepted: { started_at?: string | null; note?: string | null } | null
  offer: ReactNode
  button: string
  acceptedLine: string
  startedLine: string
  onAccept?: () => Promise<{ ok: boolean; error?: string; note?: string }>
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const line = accepted?.note ?? (accepted?.started_at ? startedLine : accepted ? acceptedLine : null)
  return (
    <div className="mt-2.5 rounded-md border border-border bg-background p-2 type-body-xs">
      {line ? (
        <p className="text-muted-foreground">{line}</p>
      ) : (
        <>
          <p className="text-muted-foreground">{offer}</p>
          {onAccept && (
            <button
              type="button"
              disabled={busy}
              className="mt-1.5 rounded-md border border-border px-2 py-1 type-micro text-foreground disabled:opacity-60"
              onClick={() => {
                setBusy(true)
                setMessage(null)
                void onAccept()
                  .then((result) => setMessage(result.ok ? result.note ?? 'Accepted.' : result.error ?? 'That did not save. Try again.'))
                  .finally(() => setBusy(false))
              }}
            >
              {busy ? 'Saving…' : button}
            </button>
          )}
          {message && <p className="mt-1 text-muted-foreground">{message}</p>}
        </>
      )}
    </div>
  )
}
