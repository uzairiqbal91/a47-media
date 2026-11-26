/**
 * ENG-535 U4v — the whole "70/30" clip reel, end to end, in one call.
 *
 * download → still → compose → store → record, in a temp directory that is removed whether or not
 * the run succeeded. Every failure returns the STAGE it failed at, because the caller's next move
 * depends on it: the routine falls back to making the pick as a carousel and has to tell the client
 * WHY in plain language, and "the clip owner is not on your cleared list" and "ffmpeg timed out" are
 * different sentences with different fixes.
 *
 * ─── ONE clearance gate, and it is not here ───
 *
 * This function does not take a URL, a handle, or a cleared list. It takes a {@link ResolvedFootage}
 * that {@link resolveFootageForPick} already produced, and refuses anything whose status is not
 * `fetched` or `supplied`. There is exactly one place a licence decision is made, and no path
 * reaches ffmpeg without passing through it — which is a property you can read off the signature
 * rather than a rule you have to remember to apply.
 *
 * An earlier shape took an optional `clearedAccounts` and re-checked it "when supplied". That is two
 * gates, and the weaker one wins: `undefined` from a caller that forgot the argument silently
 * disabled the check, while `null` from a routine whose jsonb was never set refused every reel. Both
 * behaviours were wrong and neither was visible at the call site.
 *
 * ─── What this does NOT do ───
 *
 *  - It does not deduct credits. `workspace_cost_ledger` records provider spend for margin
 *    ("Records for margin; does not enforce" — the table's own comment).
 *  - It does not publish, schedule, or approve. It leaves a `pending_review` row and returns its id.
 *  - It is not an agent tool and must never be reachable from `tool-registrations.ts`: it imports
 *    `sharp`, `ffmpeg-static`, `node:child_process` and `node:fs`, none of which exist in the
 *    workflow bundle's runtime.
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ledgerLinkColumns } from '@/lib/costs/record-vendor-cost'
import type { Source } from '@/lib/content/sources'
import { isRegulatedWorkspace } from '@/lib/compliance/regulated'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { withSeparateAudio } from '@/lib/ingest/instagram-audio'
import { parseStoredVisualIdentity } from '@/lib/ingest/visual-identity'
import {
  CLIP_MAX_BYTES,
  CLIP_MIN_SOURCE_SECONDS,
  INSTAGRAM_MEDIA_HOST_SUFFIXES,
  creditLineFor,
  type ResolvedFootage,
} from './fetch-instagram-clip'
import {
  HOUSE_REEL_BRAND,
  renderReelStill,
  resolveReelBrandFromPalette,
  type ReelBrand,
  type ReelStillLayout,
} from './render-reel-still'
import { reelBandHeight } from './reel-geometry'
import {
  ComposeError,
  composeSeventyThirty,
  extractClipFrame,
  DEFAULT_DURATION_CAP_SECONDS,
  DEFAULT_MIN_SECONDS,
} from './compose-seventy-thirty'
import { deleteStoredReel, storeClipReel, type StoredReel } from './store-reel'
import { createClipReelContentOutput } from './create-reel-output'

export type ClipReelStage = 'licence' | 'download' | 'still' | 'compose' | 'store' | 'record'

export type MakeClipReelResult =
  | {
      ok: true
      contentOutputId: string
      runId: string
      videoUrl: string
      thumbnailUrl: string | null
      durationSeconds: number
      ownerHandle: string
      credit: string
      layout: ReelStillLayout
    }
  | {
      ok: false
      stage: ClipReelStage
      reason: string
      /** A transient failure the caller may retry; nothing durable was destroyed. */
      retryable?: boolean
    }

export interface MakeClipReelParams {
  workspaceId: string
  ownerUserId: string
  headline: string
  caption: string
  /** The NEWS sources of the story. NEVER the clip permalink — see `create-reel-output.ts`. */
  sources: Source[]
  /** The ONLY way footage enters. Must be `fetched` or `supplied`. */
  footage: ResolvedFootage
  brandMarkBuffer?: Buffer | null
  /** A press photo of the subject. Absent → a frame is lifted from the clip; failing that, ground. */
  pressStill?: Buffer | null
  /** Resolved brand tokens. Omitted → `resolveReelBrand` reads the workspace's kit. */
  brand?: ReelBrand
  topBandRatio?: number
  durationCapSeconds?: number
  minSeconds?: number
  planItemId?: string | null
  conversationId?: string | null
  language?: string | null
}

/**
 * The reel's palette for a workspace.
 *
 * Reads `brand_kits.visual_identity` through `parseStoredVisualIdentity` — never a cast. Measured on
 * production 2026-09-01: 4 of 14 kits with a visual identity carry no `palette` at all, and a cast
 * turns that into a crash inside the renderer rather than a fallback here.
 *
 * ONLY the ground colour is taken. `visual_identity.typography` is one free-text sentence ("weights,
 * serif/sans, character"), so a heading family is not recoverable from it — reading one out of prose
 * would be a guess dressed as a setting. The headline stays the registered house serif.
 */
export async function resolveReelBrand(
  service: SupabaseClient,
  workspaceId: string,
): Promise<ReelBrand> {
  const { data, error } = await service
    .from('brand_kits')
    .select('visual_identity')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error || !data) return HOUSE_REEL_BRAND
  const identity = parseStoredVisualIdentity((data as { visual_identity?: unknown }).visual_identity)
  return resolveReelBrandFromPalette(identity?.palette)
}

/**
 * Record ffmpeg time against the workspace, for margin.
 *
 * `provider: 'ffmpeg'` with `external_id` keyed on the PLAN ITEM, not the reel id: a retried
 * `makeClipReel` for the same item mints a new reel id, so keying on that would count the same
 * piece's compute twice. There is no provider-side id for a local process, which is why this row
 * differs from the Apify rows (those carry the real Apify run id — see `recordApifyCost`).
 */
async function recordComposeCost(
  service: SupabaseClient,
  row: { workspaceId: string; ownerUserId: string; dedupeId: string; seconds: number; planItemId?: string | null },
): Promise<void> {
  const { error } = await service.from('workspace_cost_ledger').insert({
    client_workspace_id: row.workspaceId,
    actor_user_id: row.ownerUserId,
    provider: 'ffmpeg',
    operation: 'clip_reel_compose',
    cost_usd: Number((row.seconds * COMPOSE_USD_PER_SECOND).toFixed(6)),
    external_id: `${row.dedupeId}:compose`,
    ...ledgerLinkColumns({ workspaceId: row.workspaceId, planItemId: row.planItemId }),
  })
  if (error && error.code !== '23505') {
    console.warn('[clip-reel] compose cost ledger write failed:', error.message)
  }
}

/**
 * Vercel Fluid compute, GB-seconds at 3009 MB. Enough to see a regression in the margin report, not
 * a billing system.
 */
export const COMPOSE_USD_PER_SECOND = 0.0000185 * 3

/** Our own Supabase origin, for a clip the client uploaded through the card. */
function suppliedClipHostSuffixes(): string[] {
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!supabase) return []
  try {
    return [new URL(supabase).hostname]
  } catch {
    return []
  }
}

export async function makeClipReel(
  service: SupabaseClient,
  params: MakeClipReelParams,
): Promise<MakeClipReelResult> {
  const { footage } = params

  // ── The gate, restated as a type check. Anything else never had a licence decision. ──
  if ((footage.status !== 'fetched' && footage.status !== 'supplied') || !footage.clip) {
    return {
      ok: false,
      stage: 'licence',
      reason: footage.reason ?? 'No licensed footage was resolved for this piece.',
    }
  }

  // ── Regulated workspaces cannot publish video AT ALL. ──
  // The compliance gate fail-closes on any `video_url` (`regulated_video_unsupported`, thrown in
  // both submit and approve), so a reel made for a regulated workspace is a piece that can never be
  // published — after paying Apify and burning ffmpeg time to make it. Refuse before spending.
  if (await isRegulatedWorkspace(service, params.workspaceId)) {
    return {
      ok: false,
      stage: 'licence',
      reason: 'regulated_video_unsupported: this workspace is under a compliance jurisdiction that '
        + 'cannot publish video, so this story has to be made as a carousel.',
    }
  }

  const clip = footage.clip
  const ownerHandle = clip.ownerHandle
  const credit = footage.credit_line ?? creditLineFor(ownerHandle)

  // Refuse a too-short clip from the METADATA, before paying to download it.
  const minSeconds = Number.isFinite(params.minSeconds as number)
    ? (params.minSeconds as number)
    : DEFAULT_MIN_SECONDS
  const floor = Math.max(minSeconds, 0) || CLIP_MIN_SOURCE_SECONDS
  if (clip.durationSeconds != null && clip.durationSeconds < floor) {
    return {
      ok: false,
      stage: 'download',
      reason: `That clip is ${clip.durationSeconds.toFixed(1)}s — a reel needs at least ${floor}s of footage.`,
    }
  }

  const reelId = randomUUID()
  const workDir = await mkdtemp(join(tmpdir(), `clip-reel-${reelId.slice(0, 8)}-`))
  let stored: StoredReel | null = null

  try {
    /* 1 ─ the clip's bytes, capped and host-gated by the shared downloader. */
    const clipPath = join(workDir, 'clip.mp4')
    const downloaded = await downloadBoundedVideo(clip.videoUrl, {
      destPath: clipPath,
      maxBytes: CLIP_MAX_BYTES,
      allowHostSuffixes: footage.status === 'supplied'
        ? [...INSTAGRAM_MEDIA_HOST_SUFFIXES, ...suppliedClipHostSuffixes()]
        : INSTAGRAM_MEDIA_HOST_SUFFIXES,
      connectTimeIpCheck: true,
    })
    if (!downloaded.ok) return { ok: false, stage: 'download', reason: downloaded.reason }
    // ENG-2339 — the scraper's `videoUrl` can be picture-only, with the sound in `audioUrl`. Join it,
    // or the reel is composed (and published) without the clip's sound. The sound file is scraper
    // output, so only the Instagram media hosts are allowed for it, never a supplied-clip host.
    await withSeparateAudio(clipPath, clip.audioUrl, {
      maxBytes: CLIP_MAX_BYTES,
      allowHostSuffixes: INSTAGRAM_MEDIA_HOST_SUFFIXES,
    })

    /* 2 ─ the top-band still. */
    const brand = params.brand ?? await resolveReelBrand(service, params.workspaceId)
    const background = params.pressStill ?? await extractClipFrame(clipPath, join(workDir, 'frame.png'))
    const bandHeight = reelBandHeight(params.topBandRatio)

    let still: Awaited<ReturnType<typeof renderReelStill>>
    try {
      still = await renderReelStill({
        headline: params.headline,
        backgroundImage: background,
        brandMark: params.brandMarkBuffer ?? null,
        credit,
        topBandRatio: params.topBandRatio,
        brand,
      })
    } catch (error) {
      return { ok: false, stage: 'still', reason: error instanceof Error ? error.message : 'Still render failed' }
    }

    /* 3 ─ the composite. */
    // The rendered file is created at runtime; tracing this path would glob checkout MP4s.
    const outPath = join(/* turbopackIgnore: true */ workDir, `${reelId}.mp4`)
    const startedAt = Date.now()
    let composed: Awaited<ReturnType<typeof composeSeventyThirty>>
    try {
      composed = await composeSeventyThirty({
        clipPath,
        still: still.png,
        outPath,
        workDir,
        bandHeight: still.layout.bandHeight,
        groundColor: brand.groundHex,
        durationCapSeconds: params.durationCapSeconds ?? DEFAULT_DURATION_CAP_SECONDS,
        minSeconds: floor,
      })
    } catch (error) {
      const reason = error instanceof ComposeError
        ? error.message
        : error instanceof Error ? error.message : 'Video composition failed'
      return { ok: false, stage: 'compose', reason }
    }
    await recordComposeCost(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      dedupeId: params.planItemId ?? reelId,
      seconds: (Date.now() - startedAt) / 1000,
      planItemId: params.planItemId,
    })

    /* 4 ─ storage. */
    try {
      stored = await storeClipReel({
        serviceClient: service,
        ownerUserId: params.ownerUserId,
        reelId,
        videoPath: composed.path,
        stillBytes: still.png,
      })
    } catch (error) {
      return { ok: false, stage: 'store', reason: error instanceof Error ? error.message : 'Upload failed' }
    }

    /* 5 ─ the feed row. A THROW here matters as much as a returned failure: the MP4 and the poster
       are already uploaded, so both paths have to reach the same cleanup. */
    let created: Awaited<ReturnType<typeof createClipReelContentOutput>>
    try {
      created = await createClipReelContentOutput(service, {
        workspaceId: params.workspaceId,
        ownerUserId: params.ownerUserId,
        headline: params.headline,
        caption: params.caption,
        sources: params.sources,
        videoUrl: stored.videoUrl,
        thumbnailUrl: stored.thumbnailUrl,
        durationSeconds: composed.durationSeconds,
        credit,
        footage: {
          source_post_url: footage.source_post_url ?? null,
          owner_handle: ownerHandle,
          licence_note: footage.licence_note ?? null,
        },
        planItemId: params.planItemId,
        conversationId: params.conversationId,
        language: params.language,
      })
    } catch (error) {
      // A transport throw is not a settled refusal — treat it the way a `retryable` result is
      // treated: keep the files, because a retry can still attach them.
      return {
        ok: false,
        stage: 'record',
        reason: error instanceof Error ? error.message : 'Recording the reel failed',
        retryable: true,
      }
    }

    if (!created.ok) {
      // A RETRYABLE read error must not destroy a good reel. Only a settled refusal cleans up.
      if (created.retryable) {
        return { ok: false, stage: 'record', reason: created.reason, retryable: true }
      }
      const removed = await deleteStoredReel(service, stored)
      if (!removed.ok) {
        console.warn('[clip-reel] orphaned storage objects left behind:', removed.paths.join(', '), removed.reason)
        await reportOpsAlert(service, {
          kind: 'clip_reel_storage_orphan',
          dedupeKey: stored.storagePath,
          message: 'A composed reel could not be recorded and its uploaded files could not be removed.',
          context: {
            workspaceId: params.workspaceId,
            paths: removed.paths,
            deleteError: removed.reason,
            recordError: created.reason,
            planItemId: params.planItemId ?? null,
          },
        })
      }
      stored = null
      return { ok: false, stage: 'record', reason: created.reason }
    }

    return {
      ok: true,
      contentOutputId: created.contentOutputId,
      runId: created.runId,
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
