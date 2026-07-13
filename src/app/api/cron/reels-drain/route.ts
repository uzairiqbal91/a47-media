/**
 * Reels maintenance cron (Vercel Cron, every 60s — see vercel.json). Follow-up to PR #293
 * review, issue #294.
 *
 * All reel generation runs in a Next.js `after()` task and the `generating_assets → ready/failed`
 * transition is computed lazily on a client `GET /api/reels/[id]` poll. So a reel whose tab is
 * closed (or whose `after()` was killed by a Vercel timeout mid-build) can strand non-terminal
 * forever. This cron is the recovery path — same role `ai-avatar-reupload` plays for avatars:
 *
 *   A. DRIVE completion for `generating_assets` reels even if the tab is closed — re-run the SAME
 *      pure resolvers the poll route uses (`resolveReelStatus` for ugc_ad/faceless,
 *      `resolvePaperStatus` for paper_explainer) and CAS the terminal transition.
 *   B. TTL-FAIL genuinely stranded rows so the UI recovers (spinner → "failed, retry"):
 *        - `deriving` past DERIVING_TTL — the submit phase never legitimately runs this long
 *          (it flips to `generating_assets` within the route's 300s maxDuration), so a still-
 *          `deriving` row means the `after()` was killed before the flip.
 *        - `generating_assets` past STUCK_TTL — past every underlying asset timeout (the HeyGen
 *          avatar render times out at 35min in its own cron; b-roll clips are polled by
 *          poll-dashscope/poll-byteplus). A row still here is a backstop for an asset that never
 *          terminalized.
 *      `awaiting_review` is a deliberate user-gated pause and is NEVER touched.
 *
 * Credits: per-clip b-roll credits self-refund on their own failure, and the avatar charge is
 * owned by the avatar cron — this cron does NOT refund (it must never refund a still-succeeding
 * asset). Orphaned-charge reconciliation for a `deriving`-killed reel (clips submitted but never
 * linked into broll_generation_ids) is out of scope for v1 — see issue #294.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET>.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import {
  resolveReelStatus,
  type AvatarStatusRow,
  type BrollStatusRow,
  type ReelStatusRow,
} from '@/lib/reel/submit-reel'
import { resolvePaperStatus } from '@/lib/reel/paper-status'
import type { PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

export const maxDuration = 60

/** `deriving` is only the submit phase — it flips within the 300s route budget, so anything
 *  older is a killed `after()`. 15min gives margin over a full-length legitimate submit. */
const DERIVING_TTL_MS = 15 * 60 * 1000
/** Backstop past every asset timeout (avatar render times out at 35min in its own cron). */
const STUCK_TTL_MS = 90 * 60 * 1000
/** Bound the completion-drive work per run so the cron stays under maxDuration. */
const DRIVE_BATCH = 8

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const sc = await createServiceClient()
  let resolvedReady = 0, resolvedFailed = 0, timedOut = 0

  // ---- A. Drive `generating_assets` reels to terminal (closed-tab / dead-poll completion) ----
  const { data: inProgress } = await sc
    .from('ugc_reels')
    .select('id, status, reel_format, reel_spec, voice_audio_path, warnings, avatar_generation_id, broll_generation_ids')
    .eq('status', 'generating_assets')
    .order('updated_at', { ascending: true })
    .limit(DRIVE_BATCH)

  for (const reel of inProgress ?? []) {
    try {
      if (reel.reel_format === 'paper_explainer') {
        await drivePaperReel(sc, reel)
          .then((did) => { if (did) resolvedReady++ })
      } else {
        const outcome = await driveUgcReel(sc, reel)
        if (outcome === 'ready') resolvedReady++
        else if (outcome === 'failed') resolvedFailed++
      }
    } catch (err) {
      console.error('[reels-drain] drive error', reel.id, err instanceof Error ? err.message : err)
    }
  }

  // ---- B. TTL-fail genuinely stranded rows ----
  timedOut += await failStale(sc, 'deriving', DERIVING_TTL_MS, 'Reel generation was interrupted before it started rendering. Please try again.')
  timedOut += await failStale(sc, 'generating_assets', STUCK_TTL_MS, 'Reel generation timed out. Please try again.')

  return NextResponse.json({ ok: true, resolvedReady, resolvedFailed, timedOut })
}

type ReelRow = {
  id: string
  status: string
  reel_format: string
  reel_spec: unknown
  voice_audio_path: string | null
  warnings: unknown
  avatar_generation_id: string | null
  broll_generation_ids: unknown
}
type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

/** Drive one ugc_ad/faceless reel to terminal via the shared resolver + CAS. Returns the terminal
 *  status it claimed, or null if still in progress / already claimed by a concurrent poll. */
async function driveUgcReel(sc: ServiceClient, reel: ReelRow): Promise<'ready' | 'failed' | null> {
  let avatarRow: AvatarStatusRow | null = null
  if (reel.reel_format === 'ugc_ad' && reel.avatar_generation_id) {
    const { data } = await sc
      .from('ai_avatar_generations')
      .select('status, reupload_status, video_url')
      .eq('id', reel.avatar_generation_id)
      .maybeSingle()
    avatarRow = (data as AvatarStatusRow | null) ?? null
  }

  const brollGenerationIds: (string | null)[] = Array.isArray(reel.broll_generation_ids) ? reel.broll_generation_ids : []
  const brollLookupIds = brollGenerationIds.filter((x): x is string => !!x)
  let brollRows: BrollStatusRow[] = []
  if (brollLookupIds.length) {
    const { data } = await sc
      .from('ai_video_generations')
      .select('id, status, reupload_status, video_url')
      .in('id', brollLookupIds)
    brollRows = (data as BrollStatusRow[] | null) ?? []
  }

  const resolved = resolveReelStatus({
    reel: reel as unknown as ReelStatusRow,
    avatarRow,
    brollRows,
    brollGenerationIds,
  })
  if (resolved.status !== 'ready' && resolved.status !== 'failed') return null

  // Same CAS the poll route uses — claim ONLY from generating_assets (a concurrent poll may win).
  const { data: claimed } = await sc
    .from('ugc_reels')
    .update({
      status: resolved.status,
      warnings: resolved.warnings,
      completed_at: new Date().toISOString(),
      ...(resolved.adjustedSpec ? { reel_spec: resolved.adjustedSpec } : {}),
    })
    .eq('id', reel.id)
    .eq('status', 'generating_assets')
    .select('id')
    .maybeSingle()
  return claimed ? resolved.status : null
}

/** Drive one paper_explainer reel to `ready` via the shared resolver + CAS. Returns whether it
 *  claimed the transition this run. */
async function drivePaperReel(sc: ServiceClient, reel: ReelRow): Promise<boolean> {
  const spec = reel.reel_spec as PaperCutSheet | null
  const clipIds = Array.isArray(reel.broll_generation_ids) ? (reel.broll_generation_ids as string[]).filter(Boolean) : []
  let clipRows: BrollStatusRow[] = []
  if (clipIds.length) {
    const { data } = await sc
      .from('ai_video_generations')
      .select('id, status, reupload_status, video_url')
      .in('id', clipIds)
    clipRows = (data as BrollStatusRow[] | null) ?? []
  }

  const { readyToResolve } = resolvePaperStatus({ cutSheet: spec, clipRows, reelStatus: reel.status })
  if (!readyToResolve) return false

  const { data: claimed } = await sc
    .from('ugc_reels')
    .update({ status: 'ready', completed_at: new Date().toISOString() })
    .eq('id', reel.id)
    .eq('status', 'generating_assets')
    .select('id')
    .maybeSingle()
  return !!claimed
}

/** Atomically flip rows stuck in `fromStatus` past `ttlMs` (by updated_at) to failed. The single
 *  UPDATE … RETURNING is the claim — the rows it flips are exactly the ones it counts, with no
 *  SELECT-then-UPDATE race against a concurrent poll finishing the reel. */
async function failStale(sc: ServiceClient, fromStatus: string, ttlMs: number, message: string): Promise<number> {
  const staleBefore = new Date(Date.now() - ttlMs).toISOString()
  const { data: flipped } = await sc
    .from('ugc_reels')
    .update({ status: 'failed', error_message: message, completed_at: new Date().toISOString() })
    .eq('status', fromStatus)
    .lt('updated_at', staleBefore)
    .select('id')
  return (flipped ?? []).length
}
