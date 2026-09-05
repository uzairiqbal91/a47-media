import type { SupabaseClient } from '@supabase/supabase-js'

import type { Source } from '@/lib/content/sources'
import { itemFootageSchema, type ItemFootage } from '@/lib/editorial/types'

/**
 * ENG-534 — the seam the 70/30 clip reel is made through.
 *
 * ── Why the compositor is reached by a DYNAMIC import ──
 * `makeClipReel` pulls in `sharp`, `ffmpeg-static`, `node:child_process` and `node:fs`. Its own
 * docblock says it "must never be reachable from `tool-registrations.ts`", whose entire static
 * import graph is bundled for a runtime with no Node — a single static edge from anything that
 * registry can reach would break a deploy that `tsc --noEmit` and `vitest` both call green. This
 * module is only imported by the execution sweep, which lives in a Node cron, but the `await
 * import(...)` keeps the edge out of any static graph regardless of who imports this file later.
 *
 * ── Why the port exists at all, rather than calling the compositor inline ──
 * The execution sweep's job at this seam is a decision — "did the clip work, and if not, what do we
 * tell the client?" — and that decision is testable only if the compositor can be replaced by a
 * stub. Two 30-second ffmpeg runs inside a unit test is not a test suite. So the runner is an
 * injectable function with one production implementation, and `execution-dispatch.test.ts` drives
 * every failure stage through it without touching a binary.
 *
 * ── The footage mapping is the interesting part ──
 * `daily_plan_items.material.footage` is a STORED shape (what the morning run found, or what a human
 * pasted on the card). `resolveFootageForPick` takes a REQUEST shape and is the one clearance gate
 * every path to the compositor goes through. {@link footageRequestFrom} translates between them and
 * refuses, in plain words, whatever it cannot translate — a refusal the sweep turns into a recorded
 * carousel fallback rather than a dropped piece.
 */

/** Where in the compositor a failure happened. Mirrors `ClipReelStage`, plus two of ours. */
export type ClipReelFailureStage =
  | 'licence'
  | 'download'
  | 'still'
  | 'compose'
  | 'store'
  | 'record'
  /** OURS: the stored footage could not be turned into a clearance request at all. */
  | 'material'
  /** OURS: the compositor threw rather than returning a refusal. */
  | 'threw'

export interface ClipReelRequest {
  service: SupabaseClient
  workspaceId: string
  /** The routine's `owner_user_id` — the publisher and credit account the reel is booked to. */
  ownerUserId: string
  headline: string
  /** The post caption. The reel's own copy; the news sources ride the caption at publish time. */
  caption: string
  /** `daily_plan_items.sources`, raw jsonb. NEVER the clip permalink — those are news sources. */
  sources: unknown
  /** `daily_plan_items.material.footage`, raw jsonb. */
  footage: unknown
  /** `editorial_routines.cleared_footage_accounts`, raw jsonb. An account not on it is never used. */
  clearedAccounts: unknown
  planItemId: string
}

export type ClipReelOutcome =
  | { ok: true; contentOutputId: string; videoUrl: string; durationSeconds: number }
  | {
      ok: false
      stage: ClipReelFailureStage
      /** Plain language. It reaches the client verbatim inside the fallback sentence. */
      reason: string
      /** A transient failure; nothing durable was destroyed and a retry is safe. */
      retryable?: boolean
    }

export type ClipReelRunner = (request: ClipReelRequest) => Promise<ClipReelOutcome>

/** What {@link footageRequestFrom} decided to ask the clearance gate for. */
export type FootageRequest =
  | { ok: true; postUrl?: string; supplied?: { clipUrl: string; ownerHandle: string; suppliedByLabel: string; sourcePostUrl?: string } }
  | { ok: false; reason: string }

/**
 * Turn the STORED footage on a plan item into a clearance request.
 *
 * The three shapes that exist in production today:
 *
 *   `candidate`  the morning run found a reel on a cleared account and stored its permalink and
 *                handle. Asked for by `postUrl` — `resolveFootageForPick` re-checks clearance and
 *                fetches, so the sweep never fetches anything itself.
 *   `supplied`   a human pasted or uploaded a clip on the card. Their action IS the licence
 *                decision, but `resolveFootageForPick` still needs an OWNER HANDLE to write the
 *                on-screen credit D15 makes a condition of use. Where the paste is an Instagram
 *                permalink the handle is in the URL and the `postUrl` branch handles it.
 *   `unlicensed` / `none`
 *                refused here, for free, before any actor run. `unlicensed` is the state the
 *                playbook's hard limit exists for: we have a clip and we may not use it.
 *
 * ⚠ KNOWN GAP, and it is U3's to close: `supplyItemFootage` REPLACES the footage object wholesale
 * and its input carries no owner handle, so a supplied DIRECT media URL (as opposed to a pasted
 * permalink) arrives with no `source_account` and no way to credit the author. That is refused here
 * with a sentence the client can act on, rather than composited without a credit.
 */
export function footageRequestFrom(raw: unknown): FootageRequest {
  const parsed = itemFootageSchema.safeParse(raw ?? {})
  const footage: ItemFootage = parsed.success ? parsed.data : { status: 'none' }

  if (footage.status === 'unlicensed') {
    return { ok: false, reason: 'we have no recorded permission for that clip' }
  }

  if (footage.status === 'supplied') {
    const clipUrl = (footage.clip_url ?? '').trim()
    if (!clipUrl) {
      // An uploaded file with only a storage path. Signing it is the card's job, not this sweep's:
      // the compositor takes a URL it can fetch, and inventing a signing step here would put a
      // second answer to "where does an uploaded clip live" in a cron.
      return { ok: false, reason: 'the clip you added has not finished uploading' }
    }
    if (isInstagramPermalink(clipUrl)) {
      // The handle is in the permalink, so the clearance gate can read it and credit the author.
      return { ok: true, postUrl: clipUrl }
    }
    const handle = (footage.source_account ?? '').trim()
    if (!handle) {
      return { ok: false, reason: 'the clip you added does not say whose it is, so it cannot be credited' }
    }
    return {
      ok: true,
      supplied: {
        clipUrl,
        ownerHandle: handle,
        suppliedByLabel: 'added on the morning card',
        ...(footage.source_post_url ? { sourcePostUrl: footage.source_post_url } : {}),
      },
    }
  }

  const postUrl = (footage.source_post_url ?? '').trim()
  if (!postUrl) return { ok: false, reason: 'no clip was found for this story' }
  return { ok: true, postUrl }
}

/** `/<handle>/reel/<code>` or `/p/<code>` on instagram.com — a page, not a media file. */
function isInstagramPermalink(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) return false
    return /\/(reel|reels|p|tv)\//i.test(parsed.pathname)
  } catch {
    return false
  }
}

/** `daily_plan_items.sources` as the compositor's `Source[]`. Read defensively — it is jsonb. */
function sourcesFrom(raw: unknown): Source[] {
  if (!Array.isArray(raw)) return []
  const out: Source[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const url = (entry as { url?: unknown }).url
    if (typeof url !== 'string' || !url.trim()) continue
    const title = (entry as { title?: unknown }).title
    // `daily_plan_items.sources` names the outlet `publisher`; `Source` names it `source_name`. The
    // translation is here rather than at either end because both spellings are already load-bearing
    // in their own files, and a silent drop would put an uncredited outlet under a published reel.
    const publisher = (entry as { publisher?: unknown }).publisher
    const publishedAt = (entry as { published_at?: unknown }).published_at
    out.push({
      url: url.trim(),
      ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
      ...(typeof publisher === 'string' && publisher.trim() ? { source_name: publisher.trim() } : {}),
      ...(typeof publishedAt === 'string' && publishedAt ? { published_date: publishedAt } : {}),
    })
  }
  return out
}

/**
 * The production runner.
 *
 * Everything it can refuse it refuses BEFORE the compositor is imported, so the ffmpeg/sharp module
 * graph is never loaded for a piece that was never going to be composited.
 */
export const clipReelRunner: ClipReelRunner = async (request) => {
  const wanted = footageRequestFrom(request.footage)
  if (!wanted.ok) return { ok: false, stage: 'material', reason: wanted.reason }

  try {
    const [{ makeClipReel }, { resolveFootageForPick }] = await Promise.all([
      import('@/lib/clip-reel/make-clip-reel'),
      import('@/lib/clip-reel/fetch-instagram-clip'),
    ])

    const footage = await resolveFootageForPick({
      clearedAccounts: request.clearedAccounts as never,
      ...(wanted.postUrl ? { postUrl: wanted.postUrl } : {}),
      ...(wanted.supplied ? { supplied: wanted.supplied } : {}),
      sink: { service: request.service, workspaceId: request.workspaceId, actorUserId: request.ownerUserId },
    })

    if (footage.status !== 'fetched' && footage.status !== 'supplied') {
      // The clearance gate refused, or the fetch came back with nothing usable. Its own `reason` is
      // written for a client, so it is passed through rather than paraphrased.
      //
      // `indeterminate` means an external effect's outcome is UNKNOWN. It is still not a clip we may
      // composite, so the piece falls back — but the reason says we could not tell rather than
      // asserting the clip was unusable.
      return {
        ok: false,
        stage: 'licence',
        reason: footage.reason || 'the clip could not be cleared for use',
        retryable: footage.indeterminate === true,
      }
    }

    const result = await makeClipReel(request.service, {
      workspaceId: request.workspaceId,
      ownerUserId: request.ownerUserId,
      headline: request.headline,
      caption: request.caption,
      sources: sourcesFrom(request.sources),
      footage,
      planItemId: request.planItemId,
    })

    return result.ok
      ? {
          ok: true,
          contentOutputId: result.contentOutputId,
          videoUrl: result.videoUrl,
          durationSeconds: result.durationSeconds,
        }
      : { ok: false, stage: result.stage, reason: result.reason, retryable: result.retryable }
  } catch (error) {
    // A THROW is not a clip we may use, so the piece falls back to a carousel exactly as it would on
    // a refusal. It is logged separately because a throw here is OUR bug, not the clip's.
    console.error('[clip-reel-port] the compositor threw', {
      planItemId: request.planItemId,
      error: error instanceof Error ? error.message : 'unknown error',
    })
    return {
      ok: false,
      stage: 'threw',
      reason: 'the clip could not be assembled',
      retryable: true,
    }
  }
}

/** A runner that refuses everything. Used by tests that assert the fallback, never in production. */
export const clipReelUnavailable: ClipReelRunner = async () => ({
  ok: false,
  stage: 'material',
  reason: 'no clip compositor is configured',
})

export function resolveClipReelRunner(): ClipReelRunner {
  return clipReelRunner
}
