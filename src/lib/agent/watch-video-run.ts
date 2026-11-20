/**
 * ENG-568 — watching one video by URL, in ONE implementation.
 *
 * ─── Why this is not left inline in the tool ───
 *
 * There are now two callers: `watch_video`, which puts the analysis in front of the model, and the
 * operator-video SOURCE adapter, which turns the transcript into a citable source. They must agree
 * about every one of the decisions below — which provider pin the platform takes, when a clip is
 * shrunk, what a too-long clip does, and which URL is the video's identity — because a second copy
 * that drifted would mean the piece cites a transcript the chat never saw, or the other way round.
 * This codebase has been bitten by exactly that shape before: two producers, one contract, one of
 * them quietly missing a field.
 *
 * It does NOT meter, and it does NOT refund. A text-only fallback is marked `partialReason:
 * 'not_watched'` (ENG-1925), which both callers price lower. Both callers charge before they get here and refund on
 * a throw, because they bill different things: the tool charges per call, the source adapter charges
 * per video inside one research call. Keeping the money out of this function is what lets it be the
 * shared half.
 *
 * Node-only (temp files, ffmpeg by dynamic import). Reached from `agent-tools.ts`, never from the
 * workflow-safe registry.
 */
import { readFile, rm } from 'node:fs/promises'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { HdrSource } from '@/lib/clip-reel/compose-seventy-thirty'

import {
  acquireSocialVideo,
  fetchFacebookPost,
  fetchFacebookPostViaMonid,
  fetchYouTubeTranscriptViaMonid,
  type WatchPlatform,
  type WatchTarget,
} from '@/lib/ingest/social-post-media'
import { readXPost, X_POST_NO_VIDEO_REASON } from '@/lib/ingest/x-video'
import { fetchYouTubeVideoInfo, type YouTubeVideoInfo } from '@/lib/ingest/youtube-metadata'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { watchVideoCents, WATCH_VIDEO_CENTS } from '@/lib/usage/prices'
import { readYouTubeTranscript, type TranscriptLine } from '@/lib/ingest/youtube-moment'
import {
  analyzeVideoBytes,
  analyzeYouTubeVideo,
  decideVideoTransport,
  markCutAtLimit,
  MAX_SOURCE_VIDEO_BYTES,
  MAX_VIDEO_SECONDS,
  MAX_YOUTUBE_SECONDS,
  WatchVideoError,
  type WatchVideoAnalysis,
} from './watch-video'
import { makeWatchTempDir } from './watch-temp-dir'
import { MIN_MODEL_ATTEMPT_MS, MIN_STAGE_MS, startWatchDeadline, watchTimedOut, type WatchDeadline } from './watch-deadline'

export interface WatchedVideo {
  analysis: WatchVideoAnalysis
  /** The canonical PUBLIC url of what was watched — never a signed or token-bearing one (R20). */
  sourceUrl: string
  platform: WatchPlatform
  /** `@handle`, when the platform reports one. */
  author?: string
  /** The platform's own caption. Untrusted text, carried as context. */
  caption?: string
  durationSeconds?: number
  /** ISO 8601, when the platform reports one. */
  postedAt?: string
}

export interface WatchVideoRunOptions {
  /** Only for the Apify cost ledger and the ops alert on an indeterminate run. */
  serviceClient: SupabaseClient
  workspaceId: string
  actorUserId: string
  /** Optional steer for the analysis prompt. */
  focus?: string
  /** ENG-1932 — the Brand fit instruction, when `watch_video` ran with `brand_check` and a guide. */
  brandInstruction?: string
  /** ENG-1929 — cancels the watch's ffmpeg runs (the shrink and Instagram's sound join) and a wait for `holdingBytes`. */
  signal?: AbortSignal
  /**
   * ENG-1929 — runs the part that holds the clip in memory (shrink, read, send). Research passes a
   * gate that lets only a couple of pasted videos sit in memory together; downloads stay parallel.
   */
  holdingBytes?: <T>(run: () => Promise<T>) => Promise<T>
  /**
   * ENG-1927 — the watch's one clock. `watch_video` starts it before its charge; absent, the watch
   * starts its own here. Every stage gets what is left of it.
   */
  deadline?: WatchDeadline
  /**
   * ENG-1953 — the YouTube length the caller already read to price the watch ({@link priceYouTubeWatch}).
   * Passed so the watch uses the same length the price came from and the page is not read twice.
   */
  youTubeInfo?: YouTubeVideoInfo | null
}

/** ENG-1953 — what a YouTube watch costs, from its length read free before any charge. */
export interface YouTubeWatchPrice {
  cents: number
  /** Null when the length could not be read: the base price, and a staff alert. */
  durationSeconds: number | null
  info: YouTubeVideoInfo | null
  /** Over {@link MAX_YOUTUBE_SECONDS}: refused before any charge. */
  tooLong: boolean
}

export async function priceYouTubeWatch(url: string): Promise<YouTubeWatchPrice> {
  const info = await fetchYouTubeVideoInfo(url).catch(() => null)
  const seconds = info?.durationSeconds
  const durationSeconds = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : null
  return {
    cents: watchVideoCents(durationSeconds),
    durationSeconds,
    info,
    tooLong: durationSeconds !== null && durationSeconds > MAX_YOUTUBE_SECONDS,
  }
}

/**
 * ENG-1953 (Ken, 18 Nov) — a YouTube watch whose length could not be read is charged the base price
 * and watched, and staff are told, so a long video slipping through at the base price is seen. Never
 * throws: the alert must not cost the operator the watch.
 */
export async function alertUnknownWatchLength(
  serviceClient: SupabaseClient,
  report: { url: string; workspaceId: string; via: 'watch_video' | 'research_topic' },
): Promise<void> {
  try {
    await reportOpsAlert(serviceClient, {
      kind: 'watch_video_length_unknown',
      dedupeKey: report.url,
      message: `A YouTube watch (${report.via}) could not read the video's length first, so it was charged the base price (${WATCH_VIDEO_CENTS}¢) whatever its length.`,
      context: { url: report.url, workspaceId: report.workspaceId, via: report.via },
    })
  } catch {
    console.error('[watch_video] unknown-length alert failed')
  }
}

function captionOnlyAnalysis(caption: string, model: string): WatchVideoAnalysis {
  return {
    transcript: '',
    breakdown: 'Caption only — the video itself could not be watched. This is the platform caption, not a visual analysis.',
    onScreenText: '',
    raw: caption,
    model,
    partial: true,
    partialReason: 'not_watched',
    finishReason: null,
    transcriptMode: 'verbatim',
  }
}

/**
 * ENG-1930 — how long a YouTube watch waits for the video's own captions before it goes ahead
 * without them. The read itself may run on (its own bound is the transcript actor's, and its cost is
 * still recorded); the watch simply stops waiting. The read starts beside the free length check, so
 * the wait overlaps that check. A video over the limit is not waited on. 30 s, not 20: a video whose
 * first track is in another language is read twice (about 10 s each, measured 6 Nov), and the second
 * read is the useful one.
 */
export const CAPTION_HINT_WAIT_MS = 30_000
/** The read's own bound: the transcript actor's usual wait, so it settles (and records its cost) normally. */
const CAPTION_READ_WAIT_MS = 60_000
/** Its line on the cost ledger, apart from research's quote bank and the reel path. */
export const CAPTION_HINT_OPERATION = 'watch_video_captions'

/** Timed caption lines → `[m:ss] words` text for the hint. PURE. */
export function captionHintText(lines: readonly TranscriptLine[]): string {
  const stamp = (seconds: number) => {
    const total = Math.max(0, Math.floor(seconds))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const sec = String(total % 60).padStart(2, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
  }
  return lines
    .map((l) => ({ at: l.start, text: l.text.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text)
    .map((l) => `[${stamp(l.at)}] ${l.text}`)
    .join('\n')
}

/**
 * ENG-1930 — a YouTube video's own captions, as text for the watch to check names and numbers
 * against. Never throws and never holds the watch past `waitMs`: no captions, no Apify key, a slow or
 * broken read are all `null`, and the watch runs exactly as it did before.
 */
export async function readYouTubeCaptionHint(
  url: string,
  sink: { service: SupabaseClient; workspaceId: string; actorUserId: string },
  options: { waitMs?: number; read?: typeof readYouTubeTranscript } = {},
): Promise<string | null> {
  const read = (options.read ?? readYouTubeTranscript)(url, { waitMs: CAPTION_READ_WAIT_MS, sink, operation: CAPTION_HINT_OPERATION })
    // Only a track in the language the video is spoken in: another language's captions are no help
    // with names and numbers (ENG-1935: Steve Jobs' speech came back in Arabic). No match, no hint.
    .then((r) => (r.ok && r.spoken && r.language === r.spoken ? captionHintText(r.lines) || null : null))
    .catch(() => null)
  let timer: ReturnType<typeof setTimeout> | undefined
  const gaveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.waitMs ?? CAPTION_HINT_WAIT_MS)
  })
  try {
    return await Promise.race([read, gaveUp])
  } finally {
    clearTimeout(timer)
  }
}

async function facebookCaptionFallback(
  url: string,
  sink: { service: SupabaseClient; workspaceId: string; actorUserId: string },
  deadline: WatchDeadline,
): Promise<{ text: string; pageName?: string; postedAt?: string } | null> {
  const within = { deadlineAt: deadline.at }
  const post = (await fetchFacebookPost(url, sink, within)) ?? (await fetchFacebookPostViaMonid(url, within))
  const text = post?.text?.trim()
  // Neither Apify nor Monid returned a caption (unset keys, a private post, or an empty row).
  // Callers keep the original watch error and refund; there is nothing to show instead.
  if (!post || !text) return null
  return { text, ...(post.pageName ? { pageName: post.pageName } : {}), ...(post.postedAt ? { postedAt: post.postedAt } : {}) }
}

/**
 * ENG-1924 — an X link names a POST, and most X posts are text. Read it FREE (X's public embed
 * endpoint) before `watch_video` charges, so a text post, a missing post, a shared video or one over
 * fifteen minutes is refused by name with nothing charged. Null means: go ahead and charge.
 */
export async function xWatchRefusal(url: string): Promise<string | null> {
  const post = await readXPost(url, { maxBytes: MAX_SOURCE_VIDEO_BYTES })
  if (!post.ok) {
    if (post.reason === X_POST_NO_VIDEO_REASON) {
      return 'That X post has no video, so there is nothing to watch. Nothing was charged. To read what the post says, call read_social_post with the same link.'
    }
    return `${post.reason} Nothing was charged.`
  }
  const seconds = post.video.durationSeconds
  if (seconds != null && seconds > MAX_VIDEO_SECONDS) {
    return `That X video is ${Math.round(seconds / 60)} minutes long; the agent can watch up to ${MAX_VIDEO_SECONDS / 60} minutes. Nothing was charged.`
  }
  return null
}

/**
 * Watch a classified video URL and return its analysis plus what the platform says about it.
 *
 * Throws {@link WatchVideoError} for every refusal, so a caller's single refund guard covers all of
 * them. YouTube is fetched BY GEMINI from the URL; TikTok, Instagram, Facebook and X bytes are fetched by us,
 * shrunk when large, and sent inline. The temp directory is always removed.
 */
export async function watchVideoTarget(
  target: WatchTarget & { ok: true },
  opts: WatchVideoRunOptions,
): Promise<WatchedVideo> {
  const deadline = opts.deadline ?? startWatchDeadline()
  if (target.platform === 'youtube') {
    // ENG-1930 — captions start beside the free length check, so the wait overlaps it. A video over
    // the limit is not waited on and is not given the hint. Fail-open: no captions, the watch is
    // exactly what it was.
    const captions = readYouTubeCaptionHint(target.url, {
      service: opts.serviceClient,
      workspaceId: opts.workspaceId,
      actorUserId: opts.actorUserId,
    })
    // ENG-778 — a free look at the length first, so a four-hour video is refused by name instead of
    // dying as a bare 400 after the charge. Fail-open: an unreadable page means "length unknown"
    // and the watch proceeds exactly as before.
    const info = opts.youTubeInfo !== undefined ? opts.youTubeInfo : await fetchYouTubeVideoInfo(target.url)
    const durationSeconds = info?.durationSeconds ?? null
    // Nothing is downloaded: the AI Studio pin is the one provider that fetches a YouTube URL itself.
    // ENG-1118 — if Gemini cannot fetch the URL, Monid captions are a transcript-only fallback.
    let analysis: WatchVideoAnalysis
    try {
      const tooLong = durationSeconds !== null && durationSeconds > MAX_YOUTUBE_SECONDS
      const seedTranscript = tooLong ? null : await captions
      analysis = await analyzeYouTubeVideo(target.url, opts.focus, {
        durationSeconds,
        deadline,
        ...(seedTranscript ? { seedTranscript } : {}),
        ...(opts.brandInstruction ? { brandInstruction: opts.brandInstruction } : {}),
      })
    } catch (e) {
      if (!(e instanceof WatchVideoError) || (e.code !== 'vendor_error' && e.code !== 'unavailable')) throw e
      const transcript = await fetchYouTubeTranscriptViaMonid(target.url, { deadlineAt: deadline.at })
      if (!transcript) throw e
      analysis = {
        transcript,
        breakdown: 'Transcript only — the video itself could not be watched. These are captions, not a visual analysis.',
        onScreenText: '',
        raw: transcript,
        model: 'monid/starvibe/youtube-video-transcript',
        partial: true,
        partialReason: 'not_watched',
        finishReason: null,
        transcriptMode: 'verbatim',
      }
    }
    return {
      analysis,
      sourceUrl: target.url,
      platform: 'youtube',
      ...(durationSeconds ? { durationSeconds } : {}),
      ...(info?.title ? { caption: info.title } : {}),
    }
  }

  const tmpDir = await makeWatchTempDir()
  const sink = { service: opts.serviceClient, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId }
  try {
    const acquired = await acquireSocialVideo(target, {
      destDir: tmpDir,
      maxBytes: MAX_SOURCE_VIDEO_BYTES,
      sink,
      deadlineAt: deadline.at,
      ...(opts.signal ? { signal: opts.signal } : {}),
    })
    if (!acquired.ok) {
      // `indeterminate` is the APIFY RUN's state, not ours. The acquisition module has already
      // escalated it, and its alert now says the operator's credits were returned automatically —
      // because to the operator this is simply "the read did not happen", and charging 3 credits
      // for nothing while a human investigates a vendor bill would be the wrong half to hold. The
      // unknown that needs a person is the Apify charge, and only that.
      if (
        target.platform === 'facebook'
        && acquired.code !== 'unsupported_post'
        && acquired.code !== 'indeterminate'
      ) {
        const captioned = await facebookCaptionFallback(target.url, sink, deadline)
        if (captioned) {
          return {
            analysis: captionOnlyAnalysis(captioned.text, 'facebook/caption-fallback'),
            sourceUrl: target.url,
            platform: 'facebook',
            ...(captioned.pageName ? { author: captioned.pageName } : {}),
            caption: captioned.text,
            ...(captioned.postedAt ? { postedAt: captioned.postedAt } : {}),
          }
        }
      }
      // ENG-1927 — a stage cut short by the clock fails as a plain download or lookup error; name
      // it. An unknown Apify run keeps its own words: that one has been escalated for review.
      if (acquired.code !== 'indeterminate' && !deadline.allows(MIN_STAGE_MS)) throw watchTimedOut()
      throw new WatchVideoError(acquired.code === 'indeterminate' ? 'vendor_error' : acquired.code, acquired.reason)
    }
    let transport = decideVideoTransport(acquired.bytes, acquired.durationSeconds ?? null)
    if (transport.kind === 'refuse') throw new WatchVideoError(transport.code, transport.message)

    // Node-only module (ffmpeg), reached by dynamic import so the workflow-safe registry's static
    // graph never sees it — the same port shape `clip-reel-port.ts` uses.
    const { prepareVideoForAnalysis, probeForWatch } = await import('./prepare-video')
    let known: { hdr: HdrSource | null } | undefined
    let noAudioFromProbe = false
    if (transport.kind === 'inline') {
      // ENG-1926 — length and HDR in one read. Over the limit throws `too_long` (the caller refunds).
      // A probe that cannot run fails open, so the clip keeps its old route. ENG-1931 — the same
      // read says whether the clip has no audio track.
      const probe = await probeForWatch(acquired.path, deadline).catch((e: unknown) => {
        if (e instanceof WatchVideoError) throw e
        return null
      })
      if (probe) {
        known = { hdr: probe.hdr }
        noAudioFromProbe = probe.noAudioTrack
        transport = decideVideoTransport(acquired.bytes, probe.durationSeconds ?? acquired.durationSeconds ?? null, probe.hdr !== null)
        if (transport.kind === 'refuse') throw new WatchVideoError(transport.code, transport.message)
      }
    }
    const shrink = transport.kind === 'shrink'
    // ENG-1929 — the clip is in memory only inside this gate; the Facebook fallback below is not.
    const holding = opts.holdingBytes ?? (<T>(run: () => Promise<T>) => run())
    let analysisError: unknown = null
    let cutAtLimit = false
    let analysis = await holding(async () => {
      // A watch cancelled while it waited for its turn never loads its clip at all.
      opts.signal?.throwIfAborted()
      let noAudioTrack = noAudioFromProbe
      let bytes: Buffer
      if (shrink) {
        const prepared = await prepareVideoForAnalysis(acquired.path, known, { signal: opts.signal, deadline })
        bytes = prepared.bytes
        noAudioTrack = prepared.noAudioTrack === true
        cutAtLimit = prepared.cutAtLimit
      } else {
        bytes = await readFile(acquired.path)
      }
      // Not enough time left for the model: stop here, before its call is paid for.
      if (!deadline.allows(MIN_MODEL_ATTEMPT_MS)) throw watchTimedOut()
      return analyzeVideoBytes(
        { bytes, seedTranscript: acquired.seedTranscript, noAudioTrack },
        opts.focus,
        deadline,
        opts.brandInstruction,
      ).catch((e: unknown) => {
        analysisError = e
        return null
      })
    })
    if (!analysis) {
      const e = analysisError
      if (target.platform === 'facebook') {
        const existing = acquired.caption?.trim()
        const captioned = existing
          ? { text: existing, pageName: acquired.authorHandle, postedAt: acquired.postedAt }
          : await facebookCaptionFallback(target.url, sink, deadline)
        if (captioned?.text) {
          return {
            analysis: captionOnlyAnalysis(captioned.text, 'facebook/caption-fallback'),
            sourceUrl: acquired.sourceUrl,
            platform: 'facebook',
            ...(captioned.pageName ? { author: captioned.pageName } : {}),
            caption: captioned.text,
            ...(acquired.durationSeconds ? { durationSeconds: acquired.durationSeconds } : {}),
            ...(captioned.postedAt ? { postedAt: captioned.postedAt } : {}),
          }
        }
      }
      throw e
    }
    // ENG-1926 — say what the model did NOT get, instead of letting it describe "the video".
    if (cutAtLimit) analysis = markCutAtLimit(analysis)
    if (acquired.soundMissing) analysis = { ...analysis, soundMissing: true }
    return {
      analysis,
      sourceUrl: acquired.sourceUrl,
      platform: acquired.platform,
      ...(acquired.authorHandle ? { author: acquired.authorHandle } : {}),
      ...(acquired.caption ? { caption: acquired.caption } : {}),
      ...(acquired.durationSeconds ? { durationSeconds: acquired.durationSeconds } : {}),
      ...(acquired.postedAt ? { postedAt: acquired.postedAt } : {}),
    }
  } finally {
    // The downloaded source is transient by design (plan D12: bytes are never kept). Never let
    // cleanup mask the real outcome.
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
