/**
 * ENG-535 U4v — the whole "70/30" clip reel, end to end, in one call.
 *
 * fetch → still → compose → store → record, in a temp directory that is removed whether or not the
 * run succeeded. Every failure returns the STAGE it failed at, because the caller's next move
 * depends on it: the routine falls back to making the pick as a carousel and has to tell the client
 * WHY in plain language, and "the clip owner is not on your cleared list" and "ffmpeg timed out" are
 * different sentences with different fixes.
 *
 * ─── What this does NOT do ───
 *
 *  - It does not deduct credits. `workspace_cost_ledger` records the Apify spend and the compose
 *    time for margin ("Records for margin; does not enforce" — the table's own comment); a per-piece
 *    credit policy for the daily routine belongs to the unit that decides how many pieces a day
 *    costs, not to the compositor.
 *  - It does not publish, schedule, or approve. It leaves a `pending_review` row and returns its id.
 *  - It is not an agent tool and must never be reachable from `tool-registrations.ts`: it imports
 *    `sharp`, `ffmpeg-static`, `node:child_process` and `node:fs`, every one of which is absent from
 *    the workflow bundle's runtime.
 *
 * ─── Clearance ───
 *
 * The licence decision belongs to {@link resolveFootageForPick}, which the morning run calls while
 * choosing the pick. Pass `clearedAccounts` here and it is RE-CHECKED against the owner the fetch
 * reports (cheap, and it closes the window between the plan being written and the piece being made,
 * during which an account can be removed from the list). Omit it and this function proceeds on the
 * caller's decision — and records the owner handle on the row either way, so a later audit can tell
 * whose footage shipped without re-deriving it.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Source } from '@/lib/content/sources'
import { safeFetch } from '@/lib/net/safe-fetch'
import {
  CLIP_MAX_BYTES,
  clearanceNoteFor,
  creditLineFor,
  downloadInstagramClip,
  fetchInstagramPostClip,
  isClearedFootageAccount,
  isInstagramMediaHost,
  normaliseHandle,
  type ClearedFootageInput,
} from './fetch-instagram-clip'
import { renderReelStill, type ReelStillLayout } from './render-reel-still'
import {
  ComposeError,
  composeSeventyThirty,
  extractClipFrame,
  DEFAULT_DURATION_CAP_SECONDS,
  DEFAULT_MIN_SECONDS,
} from './compose-seventy-thirty'
import { deleteStoredReel, storeClipReel, type StoredReel } from './store-reel'
import { createClipReelContentOutput } from './create-reel-output'

export type ClipReelStage = 'fetch' | 'licence' | 'download' | 'still' | 'compose' | 'store' | 'record'

export type MakeClipReelResult =
  | {
      ok: true
      contentOutputId: string
      videoUrl: string
      thumbnailUrl: string | null
      durationSeconds: number
      ownerHandle: string
      credit: string
      layout: ReelStillLayout
    }
  | { ok: false; stage: ClipReelStage; reason: string }

/** Footage sourced by permalink — the provider-first path. */
export interface FootageByPost {
  postUrl: string
}

/** Footage the client supplied on the morning card (a paste or an upload the caller already stored). */
export interface FootageSupplied {
  clipUrl: string
  ownerHandle: string
  licenceNote?: string
  sourcePostUrl?: string
}

export interface MakeClipReelParams {
  workspaceId: string
  ownerUserId: string
  headline: string
  caption: string
  sources: Source[]
  footage: FootageByPost | FootageSupplied
  brandMarkBuffer?: Buffer | null
  /** A press photo of the subject. Absent → a frame is lifted from the clip; failing that, charcoal. */
  pressStill?: Buffer | null
  /** Re-checked against the owner the fetch reports, when supplied. See the module docblock. */
  clearedAccounts?: ClearedFootageInput
  topBandRatio?: number
  durationCapSeconds?: number
  minSeconds?: number
  planItemId?: string | null
  conversationId?: string | null
  language?: string | null
}

function isSuppliedFootage(footage: MakeClipReelParams['footage']): footage is FootageSupplied {
  return typeof (footage as FootageSupplied).clipUrl === 'string'
}

/**
 * A supplied clip may live on our OWN Supabase storage (the card's upload path) as well as on an
 * Instagram CDN (the card's paste path). Nothing else is fetchable: this URL reaches us through a
 * client-facing form, and `safeFetch`'s SSRF checks stop private addresses, not an arbitrary public
 * host we have no business pulling bytes from.
 */
function isAllowedSuppliedClipHost(url: string): boolean {
  if (isInstagramMediaHost(url)) return true
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!supabase) return false
  try {
    return new URL(url).origin === new URL(supabase).origin
  } catch {
    return false
  }
}

async function downloadSuppliedClip(clipUrl: string): Promise<{ ok: true; bytes: Buffer } | { ok: false; reason: string }> {
  if (isInstagramMediaHost(clipUrl)) {
    const result = await downloadInstagramClip(clipUrl)
    return result.ok ? { ok: true, bytes: result.bytes } : { ok: false, reason: result.reason }
  }
  if (!isAllowedSuppliedClipHost(clipUrl)) {
    return { ok: false, reason: 'That clip link is not on an allowed host.' }
  }
  try {
    const response = await safeFetch(clipUrl, { signal: AbortSignal.timeout(90_000) }, { connectTimeIpCheck: true })
    if (!response.ok) return { ok: false, reason: `Clip download failed (HTTP ${response.status})` }
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (declared > CLIP_MAX_BYTES) {
      return { ok: false, reason: `That clip is ${Math.round(declared / 1e6)} MB — over the 80 MB limit.` }
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.byteLength > CLIP_MAX_BYTES) {
      return { ok: false, reason: `That clip is ${Math.round(bytes.byteLength / 1e6)} MB — over the 80 MB limit.` }
    }
    if (!bytes.byteLength) return { ok: false, reason: 'The clip download was empty.' }
    return { ok: true, bytes }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Clip download failed' }
  }
}

/**
 * Record the run's provider spend. Best-effort and non-fatal: the reel exists either way, and a
 * margin ledger that can fail a delivered piece is worse than a ledger with a hole in it.
 *
 * `external_id` is the reel id, which is unique per attempt — the table's partial unique index on
 * `(provider, external_id)` therefore makes a retried write a no-op rather than a double count.
 */
async function recordCost(
  service: SupabaseClient,
  row: {
    workspaceId: string
    ownerUserId: string
    reelId: string
    provider: string
    operation: string
    costUsd: number
  },
): Promise<void> {
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: row.workspaceId,
    actor_user_id: row.ownerUserId,
    provider: row.provider,
    operation: row.operation,
    cost_usd: row.costUsd,
    external_id: `${row.reelId}:${row.operation}`,
  })
  if (error && error.code !== '23505') {
    console.warn('[clip-reel] cost ledger write failed:', error.message)
  }
}

/**
 * Measured Apify spend for one `fetchInstagramPostClip` (2026-09-05, FREE tier): $0.0033. Recorded
 * as a constant rather than read back from the run, because the run's `usageTotalUsd` is not
 * returned through `fetchInstagramPostClip`'s result shape and a second API call to learn a
 * third-of-a-cent is not worth a round trip. Revisit if the account's pricing tier changes.
 */
export const APIFY_CLIP_FETCH_USD = 0.0033

/** Vercel Fluid compute, GB-seconds at 3009 MB, rounded up. A compose is CPU-bound and measured in
 *  wall seconds here — enough to see a regression in the margin report, not a billing system. */
export const COMPOSE_USD_PER_SECOND = 0.0000185 * 3

export async function makeClipReel(
  service: SupabaseClient,
  params: MakeClipReelParams,
): Promise<MakeClipReelResult> {
  const reelId = randomUUID()
  const workDir = await mkdtemp(join(tmpdir(), `clip-reel-${reelId.slice(0, 8)}-`))
  let stored: StoredReel | null = null

  try {
    /* 1 ─ footage: bytes, an owner, and a credit line. */
    let clipBytes: Buffer
    let ownerHandle: string
    let licenceNote: string | undefined
    let sourcePostUrl: string | null

    if (isSuppliedFootage(params.footage)) {
      ownerHandle = normaliseHandle(params.footage.ownerHandle)
      if (!ownerHandle) return { ok: false, stage: 'licence', reason: 'The supplied clip has no owner handle.' }
      licenceNote = params.footage.licenceNote
      sourcePostUrl = params.footage.sourcePostUrl ?? null
      const downloaded = await downloadSuppliedClip(params.footage.clipUrl)
      if (!downloaded.ok) return { ok: false, stage: 'download', reason: downloaded.reason }
      clipBytes = downloaded.bytes
    } else {
      const fetched = await fetchInstagramPostClip({ postUrl: params.footage.postUrl })
      if (!fetched.ok) return { ok: false, stage: 'fetch', reason: fetched.reason }
      await recordCost(service, {
        workspaceId: params.workspaceId,
        ownerUserId: params.ownerUserId,
        reelId,
        provider: 'apify',
        operation: 'instagram_reel_fetch',
        costUsd: APIFY_CLIP_FETCH_USD,
      })

      ownerHandle = fetched.clip.ownerHandle
      sourcePostUrl = params.footage.postUrl
      if (params.clearedAccounts !== undefined && !isClearedFootageAccount(params.clearedAccounts, ownerHandle)) {
        return {
          ok: false,
          stage: 'licence',
          reason: `@${ownerHandle} is not on this workspace's cleared footage list.`,
        }
      }
      licenceNote = clearanceNoteFor(params.clearedAccounts, ownerHandle)

      const downloaded = await downloadInstagramClip(fetched.clip.videoUrl)
      if (!downloaded.ok) return { ok: false, stage: 'download', reason: downloaded.reason }
      clipBytes = downloaded.bytes
    }

    const clipPath = join(workDir, 'clip.mp4')
    await writeFile(clipPath, clipBytes)
    const credit = creditLineFor(ownerHandle)

    /* 2 ─ the top-band still. */
    let background = params.pressStill ?? null
    if (!background) background = await extractClipFrame(clipPath, join(workDir, 'frame.png'))

    let still: Awaited<ReturnType<typeof renderReelStill>>
    try {
      still = await renderReelStill({
        headline: params.headline,
        backgroundImage: background,
        brandMark: params.brandMarkBuffer ?? null,
        credit,
        topBandRatio: params.topBandRatio,
      })
    } catch (error) {
      return { ok: false, stage: 'still', reason: error instanceof Error ? error.message : 'Still render failed' }
    }

    /* 3 ─ the composite. */
    const outPath = join(workDir, `${reelId}.mp4`)
    const startedAt = Date.now()
    let composed: Awaited<ReturnType<typeof composeSeventyThirty>>
    try {
      composed = await composeSeventyThirty({
        clip: clipPath,
        still: still.png,
        outPath,
        workDir,
        topBandRatio: params.topBandRatio,
        durationCapSeconds: params.durationCapSeconds ?? DEFAULT_DURATION_CAP_SECONDS,
        minSeconds: params.minSeconds ?? DEFAULT_MIN_SECONDS,
      })
    } catch (error) {
      const reason = error instanceof ComposeError
        ? error.message
        : error instanceof Error ? error.message : 'Video composition failed'
      return { ok: false, stage: 'compose', reason }
    }
    const composeSeconds = (Date.now() - startedAt) / 1000
    await recordCost(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      reelId,
      provider: 'vercel',
      operation: 'clip_reel_compose',
      costUsd: Number((composeSeconds * COMPOSE_USD_PER_SECOND).toFixed(6)),
    })

    /* 4 ─ storage. */
    try {
      stored = await storeClipReel({
        serviceClient: service,
        ownerUserId: params.ownerUserId,
        reelId,
        videoBytes: await readFile(composed.path),
        stillBytes: still.png,
      })
    } catch (error) {
      return { ok: false, stage: 'store', reason: error instanceof Error ? error.message : 'Upload failed' }
    }

    /* 5 ─ the feed row. */
    const created = await createClipReelContentOutput(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      headline: params.headline,
      caption: params.caption,
      sources: params.sources,
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: composed.durationSeconds,
      credit,
      footage: { source_post_url: sourcePostUrl, owner_handle: ownerHandle, licence_note: licenceNote ?? null },
      planItemId: params.planItemId,
      conversationId: params.conversationId,
      language: params.language,
    })
    if (!created.ok) {
      // The row is the deliverable; an uploaded file with nothing pointing at it is an orphan.
      await deleteStoredReel(service, stored).catch(() => undefined)
      stored = null
      return { ok: false, stage: 'record', reason: created.reason }
    }

    return {
      ok: true,
      contentOutputId: created.contentOutputId,
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: composed.durationSeconds,
      ownerHandle,
      credit,
      layout: still.layout,
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
