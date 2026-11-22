/**
 * ENG-568 — the adapter that lets a video the OPERATOR pasted be a citable source.
 *
 * ─── What Andre decided, and what this does not do ───
 *
 * D4 (2026-09-07): a video is citable ONLY when the operator pasted it. Videos the agent finds on
 * its own stay uncitable — `scan_trending` still returns no source URLs, and a link FOLLOWED out of
 * a post still holds search-class trust and is refused. D10: the PUBLISH gate is unchanged. A piece
 * whose only source is a pasted video is cited with a receipt and still classifies
 * `factual_unverified`, exactly as a pasted X post does today, because one account's video is one
 * account's assertion. Nothing here touches `content-class.ts`.
 *
 * ─── Why the charge lives here ───
 *
 * `read-operator-url.ts` fetches pages; it has no actor, no credit account and no vendor budget, and
 * giving it one would put a paid Gemini call behind a function whose failure mode today is a 404. So
 * the money is here, in the agent path that already resolves an actor, and the reader is INJECTED
 * into research. A caller that passes none — the automation pipeline, the Studio search route —
 * keeps the pre-ENG-568 behaviour where these hosts are refused.
 *
 * ─── Why the dedupe id is per VIDEO ───
 *
 * `deduct_credits` dedupes on `p_dedupe_id`, and one research call can carry several pasted videos.
 * The effect's own idempotency key is per TOOL CALL, so using it directly would charge once and let
 * every video after the first ride free — the same class of bug as the non-UUID dedupe id that made
 * every inspection charge silently fail for weeks. Mixing the URL in gives one charge per video,
 * still replay-safe: a replayed effect recomputes the same key per URL and the RPC's guard absorbs
 * the second attempt.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  classifyWatchUrl,
  isInstagramPhotoPostUrl,
  resolveSocialPostMedia,
  type SocialPostMedia,
  isFacebookPostUrl,
} from '@/lib/ingest/social-post-media'
import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { refundCreditsOrReport } from '@/lib/ops/report-refund-failure'
import { MAX_VIDEO_SECONDS, MAX_WATCH_VIDEO_PER_TURN, WATCH_VIDEO_CREDIT_COST, WatchVideoError, type WatchVideoAnalysis } from './watch-video'
import { MAX_VIDEO_SOURCES_PER_RESEARCH, notWatchedRefundCents, WATCH_VIDEO_NOT_WATCHED_CREDIT_COST } from './tool-costs'
import { READ_SOCIAL_POST_CENTS } from '@/lib/usage/prices'
import { chargeAgentTool, lowerA47AgentToolRecord } from '@/lib/usage/workspace-billing'
import { alertUnknownWatchLength, priceYouTubeWatch, watchVideoTarget, type YouTubeWatchPrice } from './watch-video-run'
import { downloadSlideParts, readCarouselSlides } from './carousel-slide-read'
import type { OperatorVideoReader } from '@/lib/ai/read-operator-url'
import { buildYouTubeQuoteBank } from '@/lib/ingest/youtube-quote-bank'
import { quotesInSpokenLanguage } from '@/lib/ingest/youtube-quote-bank-format'

/** ENG-1820 — the most the quote bank may take; the YouTube watch itself takes 60–130 s. */
export const QUOTE_BANK_WAIT_MS = 120_000

export interface OperatorVideoReaderDeps {
  serviceClient: SupabaseClient
  workspaceId: string
  /** The acting human. ENG-1144: the charge goes to whoever pays for the workspace, not to them. */
  actorUserId: string
  /** ENG-1144 — the agent turn, so a turn staff chose to run on A47 is not charged to the client. */
  taskId?: string | null
  /**
   * The effect-ledger idempotency key for THIS research call (or a per-call uuid inline). Mixed with
   * each video's URL so one research call carrying three videos charges three times, once each.
   */
  idempotencyKey: string
  /** How many videos ONE research call may watch. A pasted list is not a budget to spend. */
  maxVideos?: number
  /**
   * The TURN's shared watch counter, the same object `watch_video` increments.
   *
   * Without it the only ceiling is `maxVideos`, which lives in a closure built fresh for every
   * `research_topic` call — so it resets on each call and bounds nothing across a turn. The agent
   * loop allows many tool calls per message, and three videos each is a per-message bill of well
   * over a hundred credits and dozens of Apify runs, against a declared per-turn ceiling of three
   * watches. Passing the turn state in makes the two paths share one budget, which is what the
   * declared ceiling always claimed.
   */
  turnUrls?: { watchVideoCalls?: number }
  /** ENG-1820 — the exact-quote bank builder (a seam for tests). */
  buildQuoteBank?: typeof buildYouTubeQuoteBank
  /** The per-TURN ceiling, shared with `watch_video`. */
  maxPerTurn?: number
  /**
   * ENG-1929 — the research call's own `deadlineAt` (epoch ms), the time its pasted links must be
   * read by. A watch still shrinking or waiting for its turn then is cancelled: ffmpeg is killed,
   * the temp folder removed, and the read fails like any other failed watch. A send already with
   * the model is not cut off.
   */
  deadlineAt?: number
}

/**
 * ENG-1929 — how many pasted clips one research call may hold in memory at once.
 *
 * Measured on a 40 MB clip: one send held ~310 MB before ENG-1929 and ~113 MB after. Research used
 * to send its three videos together (~930 MB). Two at a time peaks near ~230 MB, still under one
 * old send. Each send takes ~30–45 s, so three links finish in two rounds (~60–90 s), inside
 * research's 120 s read budget; one at a time (~90–135 s plus any shrink) did not.
 */
export const CLIPS_HELD_AT_ONCE = 2

/** A pasted list is not a licence to spend: three watches (or post reads) is the ceiling. */
export { MAX_VIDEO_SOURCES_PER_RESEARCH } from './tool-costs'

/**
 * ENG-1926 — what research may cite from a watch.
 *
 * A 15-minute cut is the opening, not the video. A missing sound was never heard, so the model's
 * transcript of that silent file is not cited. The poster's caption and on-screen text still are.
 */
function citedWatch(analysis: WatchVideoAnalysis): { transcript: string; onScreenText?: string } {
  const cut = analysis.partialReason === 'duration_cap'
  const limit = `Only the first ${MAX_VIDEO_SECONDS / 60} minutes were watched.`
  const transcript = analysis.soundMissing
    ? ''
    : cut
      ? `${limit} ${analysis.transcript}`.trim()
      : analysis.transcript
  const onScreen = analysis.onScreenText?.trim()
    ? (cut ? `${limit} ${analysis.onScreenText}` : analysis.onScreenText)
    : analysis.onScreenText
  return { transcript, ...(onScreen !== undefined ? { onScreenText: onScreen } : {}) }
}

/**
 * Map a watch failure onto the vocabulary `readOperatorUrl` already speaks, so the operator gets one
 * set of words whether a link was a dead page or an unwatchable video.
 */
function reasonFor(error: unknown): 'unsupported_target' | 'empty_body' | 'fetch_failed' | 'safety_blocked' {
  if (error instanceof WatchVideoError) {
    switch (error.code) {
      // ENG-779 — its own word, so the operator hears "safety filter", not "the site refused".
      case 'safety_blocked':
        return 'safety_blocked'
      // The platform says no: private, removed, region-locked, or a shape we do not read.
      case 'unavailable':
      case 'unsupported_post':
        return 'unsupported_target'
      // Too long or too large to watch is not "the page was empty", but it IS "there is no text".
      case 'too_long':
      case 'too_large':
        return 'unsupported_target'
      default:
        return 'fetch_failed'
    }
  }
  return 'fetch_failed'
}

/**
 * Build the reader `researchTopicToArticle` injects. Charging, watching and the per-call cap all
 * live in the closure, so `read-operator-url.ts` stays a module about fetching.
 */
export function createOperatorVideoReader(deps: OperatorVideoReaderDeps): OperatorVideoReader {
  const cap = deps.maxVideos ?? MAX_VIDEO_SOURCES_PER_RESEARCH
  let watched = 0
  // ENG-1929 — research reads pasted links four at a time, so all three clips (each held two to
  // three times over while it is shrunk and sent) used to sit in memory together. Now at most
  // CLIPS_HELD_AT_ONCE hold their bytes; downloads, YouTube watches (the model fetches those itself)
  // and text links all stay parallel.
  const holdingBytes = atMostAtOnce(CLIPS_HELD_AT_ONCE)
  // ENG-1929 — research's own deadline cancels a watch's ffmpeg work (see `deadlineAt`).
  const signal = deps.deadlineAt === undefined ? undefined : AbortSignal.timeout(Math.max(0, deps.deadlineAt - Date.now()))

  return {
    // Pure and free. Decided before any spend, and before `readOperatorUrl` issues any request.
    handles: (url: string) => classifyWatchUrl(url).ok,

    read: async (url: string) => {
      if (watched >= cap) {
        return { ok: false, reason: 'fan_out_exceeded' }
      }
      const target = classifyWatchUrl(url)
      if (!target.ok) return { ok: false, reason: 'unsupported_target' }

      // ── ENG-777: an Instagram `/p/…` link is a photo or a carousel until the row says otherwise ──
      //
      // `classifyWatchUrl` claims every Instagram post, so a pasted carousel used to reach the reel
      // fetcher, fail with "no downloadable video", and research told the operator to paste the
      // caption the chat had read one message earlier. The kind is decided FIRST, from one Apify
      // resolve (attributed to the workspace), before any counter or charge: a photo or carousel is
      // read as a SOURCE below; a video (rare under `/p/`) falls through to the watch path exactly as
      // before. `/reel/` links never come here — they are videos by construction and stay watch-first.
      // ENG-773 — a Facebook `/posts/` link takes the same road: photos + caption as a source.
      if ((target.platform === 'instagram' && isInstagramPhotoPostUrl(url)) || (target.platform === 'facebook' && isFacebookPostUrl(url))) {
        const media = await resolveSocialPostMedia(url, {
          service: deps.serviceClient,
          workspaceId: deps.workspaceId,
          actorUserId: deps.actorUserId,
        })
        if (media && media.kind !== 'video') {
          watched += 1
          return await readPostSource(url, media, target.platform, deps)
        }
      }

      // ENG-1953 — a YouTube video is priced by its length, read free before the slot and the charge,
      // exactly as `watch_video` prices it. Research is one call, so there is no separate yes: the
      // operator asked for these links to be read. Over the watch's limit is refused before any charge.
      let youTubePrice: YouTubeWatchPrice | null = null
      if (target.platform === 'youtube') {
        youTubePrice = await priceYouTubeWatch(target.url)
        if (youTubePrice.tooLong) return { ok: false, reason: 'video_too_long' }
      }
      const watchCents = youTubePrice?.cents ?? WATCH_VIDEO_CREDIT_COST

      // The TURN ceiling, shared with `watch_video`. Checked before any spend.
      const turnCap = deps.maxPerTurn ?? MAX_WATCH_VIDEO_PER_TURN
      if (deps.turnUrls && (deps.turnUrls.watchVideoCalls ?? 0) >= turnCap) {
        return { ok: false, reason: 'fan_out_exceeded' }
      }
      watched += 1
      // Count it against the TURN before the charge, so a failure cannot buy a retry loop a free
      // slot. `watch_video` increments the same field on the same object.
      if (deps.turnUrls) deps.turnUrls.watchVideoCalls = (deps.turnUrls.watchVideoCalls ?? 0) + 1

      // Meter BEFORE the vendor call, as every other paid agent read does. `deduct_credits` is
      // atomic: an error means NO charge landed, so there is nothing to refund on this branch.
      const dedupeId = dedupeUuidFromIdempotencyKey(
        `${deps.idempotencyKey}:${createHash('sha256').update(url).digest('hex')}`,
      )
      // ENG-1144 — charged to whoever pays for the workspace, never the acting human.
      const metered = await chargeAgentTool(deps.serviceClient, {
        workspaceId: deps.workspaceId,
        actorUserId: deps.actorUserId,
        taskId: deps.taskId ?? null,
        kind: 'watch_video',
        cents: watchCents,
        dedupeId,
        description: youTubePrice?.durationSeconds
          ? `Agent video source read (research_topic), ${Math.ceil(youTubePrice.durationSeconds / 60)} min YouTube video`
          : 'Agent video source read (research_topic)',
      })
      if (!metered.ok) {
        console.error('[agent-credits] video source charge refused:', metered.error)
        return { ok: false, reason: 'fetch_failed' }
      }
      if (youTubePrice && youTubePrice.durationSeconds === null) {
        await alertUnknownWatchLength(deps.serviceClient, { url: target.url, workspaceId: deps.workspaceId, via: 'research_topic' })
      }

      // ENG-1820 — a YouTube video's EXACT quotes, from its own captions, read side by side with the
      // watch. It never fails the read; it can outlast a fast watch by up to QUOTE_BANK_WAIT_MS.
      const quoteBank = target.platform === 'youtube'
        ? (deps.buildQuoteBank ?? buildYouTubeQuoteBank)(url, {
            service: deps.serviceClient,
            workspaceId: deps.workspaceId,
            actorUserId: deps.actorUserId,
            waitMs: QUOTE_BANK_WAIT_MS,
          }).catch(() => ({ bank: [] }))
        : null

      // ENG-1925 — what already went back on this charge; the failure refund returns only the rest.
      let refundedCents = 0
      try {
        const result = await watchVideoTarget(target, {
          serviceClient: deps.serviceClient,
          workspaceId: deps.workspaceId,
          actorUserId: deps.actorUserId,
          holdingBytes,
          ...(signal ? { signal } : {}),
          ...(youTubePrice ? { youTubeInfo: youTubePrice.info } : {}),
        })
        // ENG-1925 — caption/captions only, nothing watched: the same lower price as `watch_video`,
        // the difference refunded on this video's own charge ref. ENG-2123 — A47-paid: its record lowered.
        if (result.analysis.partialReason === 'not_watched') {
          await lowerA47AgentToolRecord(deps.serviceClient, {
            charge: metered.charge,
            workspaceId: deps.workspaceId,
            dedupeId,
            cents: WATCH_VIDEO_NOT_WATCHED_CREDIT_COST,
          })
        }
        if (result.analysis.partialReason === 'not_watched' && metered.charge.chargedTo) {
          const back = notWatchedRefundCents(metered.charge.cents)
          if (back > 0) {
            refundedCents = back
            await refundCreditsOrReport(deps.serviceClient, {
              publisherId: metered.charge.chargedTo,
              amount: back,
              description: 'video source read refund — not watched (caption only)',
              dedupeKey: dedupeId,
            })
          }
        }
        // A dubbed video's captions can be another language's track: only the spoken one is quoted.
        const quotes = quoteBank ? quotesInSpokenLanguage((await quoteBank).bank, result.analysis.transcript) : []
        // ENG-1926 — a 15-minute cut is not the whole video, and a missing sound was never heard.
        // The model's transcript of a silent file is not cited; the poster's caption and on-screen
        // text still are.
        const cited = citedWatch(result.analysis)
        return {
          ok: true,
          video: {
            transcript: cited.transcript,
            ...(quotes.length > 0 ? { quotes } : {}),
            // ENG-577 — carried so a SILENT video still has the poster's own words to cite. Verbatim
            // on-screen text only; the breakdown's style description is ours and is never a source.
            onScreenText: cited.onScreenText,
            platform: result.platform,
            canonicalUrl: result.sourceUrl,
            ...(result.author ? { author: result.author } : {}),
            ...(result.caption ? { caption: result.caption } : {}),
            ...(result.postedAt ? { postedAt: result.postedAt } : {}),
          },
        }
      } catch (error) {
        // Refund the whole post-charge region in ONE place, exactly as the tool does: an unavailable
        // video, a vendor error and a timeout all give the credits back.
        const rest = metered.charge.cents - refundedCents
        if (metered.charge.chargedTo && rest > 0) {
          await refundCreditsOrReport(deps.serviceClient, {
            publisherId: metered.charge.chargedTo,
            amount: rest,
            description: 'video source read refund',
            dedupeKey: dedupeId,
          })
        }
        return { ok: false, reason: reasonFor(error) }
      }
    },
  }
}

/**
 * ENG-1929 — a gate that runs at most `limit` tasks at once; the rest start in arrival order as
 * slots free up. A failure frees its slot like a success.
 */
export function atMostAtOnce(limit: number): <T>(run: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: Array<() => void> = []
  return async <T>(run: () => Promise<T>) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    else running += 1
    try {
      return await run()
    } finally {
      // Hand the slot straight to the next waiter, so `running` never drops below what is in flight.
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}

/**
 * ENG-777 — read a photo or carousel post as a SOURCE: caption + every slide's verbatim on-screen
 * text, the poster's own words, charged at the price list's "read one social post" (ENG-1142: `READ_SOCIAL_POST_CENTS`, one read). Returned in
 * the video reader's shape with an empty transcript so `readOperatorUrl`'s silent-video branch
 * pins it as `video_captions` — the class whose rule ("what the post says in writing, never what
 * anyone said") is exactly a carousel's. Refunded in ONE place on any failure after the charge.
 */
async function readPostSource(
  url: string,
  media: SocialPostMedia,
  platform: 'instagram' | 'facebook',
  deps: OperatorVideoReaderDeps,
): Promise<Awaited<ReturnType<OperatorVideoReader['read']>>> {
  // Same per-URL dedupe as the video charge, with a suffix so a `/p/` video that later takes the
  // watch path is charged under its own id: two reads, two charges, each replay-safe.
  const dedupeId = dedupeUuidFromIdempotencyKey(
    `${deps.idempotencyKey}:${createHash('sha256').update(url).digest('hex')}:post`,
  )
  // ENG-1144 — charged to whoever pays for the workspace, never the acting human.
  const metered = await chargeAgentTool(deps.serviceClient, {
    workspaceId: deps.workspaceId,
    actorUserId: deps.actorUserId,
    taskId: deps.taskId ?? null,
    kind: 'read_social_post',
    cents: READ_SOCIAL_POST_CENTS,
    dedupeId,
    description: 'Agent post source read (research_topic)',
  })
  if (!metered.ok) {
    console.error('[agent-credits] post source charge refused:', metered.error)
    return { ok: false, reason: 'fetch_failed' }
  }

  try {
    const total = media.slides.length
    const downloaded = await downloadSlideParts(media.slides, total)
    if (downloaded.parts.length === 0) {
      throw new WatchVideoError('unavailable', 'No slide of that post could be downloaded.')
    }
    const read = await readCarouselSlides(downloaded.parts, total, { videoSlides: downloaded.videoSlides })
    const onScreenText = read.slides
      .map((slide) => slide.on_screen_text.trim())
      .filter(Boolean)
      .map((text, i, all) => (all.length > 1 ? `[Slide ${read.slides[i].index}] ${text}` : text))
      .join('\n')
    return {
      ok: true,
      video: {
        transcript: '',
        onScreenText,
        platform,
        canonicalUrl: url,
        ...(media.authorHandle ? { author: media.authorHandle } : {}),
        ...(media.caption ? { caption: media.caption } : {}),
        ...(media.postedAt ? { postedAt: media.postedAt } : {}),
      },
    }
  } catch (error) {
    if (metered.charge.chargedTo) {
      await refundCreditsOrReport(deps.serviceClient, {
        publisherId: metered.charge.chargedTo,
        amount: metered.charge.cents,
        description: 'post source read refund',
        dedupeKey: dedupeId,
      })
    }
    return { ok: false, reason: reasonFor(error) }
  }
}
