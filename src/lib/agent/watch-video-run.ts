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
 * It does NOT meter, and it does NOT refund. Both callers charge before they get here and refund on
 * a throw, because they bill different things: the tool charges per call, the source adapter charges
 * per video inside one research call. Keeping the money out of this function is what lets it be the
 * shared half.
 *
 * Node-only (temp files, ffmpeg by dynamic import). Reached from `agent-tools.ts`, never from the
 * workflow-safe registry.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { acquireSocialVideo, type WatchTarget } from '@/lib/ingest/social-post-media'
import { fetchYouTubeVideoInfo } from '@/lib/ingest/youtube-metadata'
import {
  analyzeVideoBytes,
  analyzeYouTubeVideo,
  decideVideoTransport,
  MAX_SOURCE_VIDEO_BYTES,
  WatchVideoError,
  type WatchVideoAnalysis,
} from './watch-video'

export interface WatchedVideo {
  analysis: WatchVideoAnalysis
  /** The canonical PUBLIC url of what was watched — never a signed or token-bearing one (R20). */
  sourceUrl: string
  platform: 'youtube' | 'tiktok' | 'instagram' | 'facebook'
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
}

/**
 * Watch a classified video URL and return its analysis plus what the platform says about it.
 *
 * Throws {@link WatchVideoError} for every refusal, so a caller's single refund guard covers all of
 * them. YouTube is fetched BY GEMINI from the URL; TikTok, Instagram and Facebook bytes are fetched by us,
 * shrunk when large, and sent inline. The temp directory is always removed.
 */
export async function watchVideoTarget(
  target: WatchTarget & { ok: true },
  opts: WatchVideoRunOptions,
): Promise<WatchedVideo> {
  if (target.platform === 'youtube') {
    // ENG-778 — a free look at the length first, so a four-hour video is refused by name instead of
    // dying as a bare 400 after the charge. Fail-open: an unreadable page means "length unknown"
    // and the watch proceeds exactly as before.
    const info = await fetchYouTubeVideoInfo(target.url)
    const durationSeconds = info?.durationSeconds ?? null
    // Nothing is downloaded: the AI Studio pin is the one provider that fetches a YouTube URL itself.
    const analysis = await analyzeYouTubeVideo(target.url, opts.focus, { durationSeconds })
    return {
      analysis,
      sourceUrl: target.url,
      platform: 'youtube',
      ...(durationSeconds ? { durationSeconds } : {}),
      ...(info?.title ? { caption: info.title } : {}),
    }
  }

  const tmpDir = await mkdtemp(join(tmpdir(), 'a47-watch-'))
  try {
    const acquired = await acquireSocialVideo(target, {
      destDir: tmpDir,
      maxBytes: MAX_SOURCE_VIDEO_BYTES,
      sink: { service: opts.serviceClient, workspaceId: opts.workspaceId, actorUserId: opts.actorUserId },
    })
    if (!acquired.ok) {
      // `indeterminate` is the APIFY RUN's state, not ours. The acquisition module has already
      // escalated it, and its alert now says the operator's credits were returned automatically —
      // because to the operator this is simply "the read did not happen", and charging 3 credits
      // for nothing while a human investigates a vendor bill would be the wrong half to hold. The
      // unknown that needs a person is the Apify charge, and only that.
      throw new WatchVideoError(acquired.code === 'indeterminate' ? 'vendor_error' : acquired.code, acquired.reason)
    }
    let transport = decideVideoTransport(acquired.bytes, acquired.durationSeconds ?? null)
    if (transport.kind === 'refuse') throw new WatchVideoError(transport.code, transport.message)

    let bytes: Buffer
    // Node-only module (ffmpeg), reached by dynamic import so the workflow-safe registry's static
    // graph never sees it — the same port shape `clip-reel-port.ts` uses. A small clip is checked
    // for HDR, which decides its route too (ENG-839); the check fails open, so it can refuse nothing.
    const { prepareVideoForAnalysis, isHdrVideo } = await import('./prepare-video')
    if (transport.kind === 'inline' && (await isHdrVideo(acquired.path))) {
      transport = decideVideoTransport(acquired.bytes, acquired.durationSeconds ?? null, true)
    }
    if (transport.kind === 'shrink') {
      bytes = (await prepareVideoForAnalysis(acquired.path)).bytes
    } else {
      bytes = await readFile(acquired.path)
    }
    const analysis = await analyzeVideoBytes({ bytes, seedTranscript: acquired.seedTranscript }, opts.focus)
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
