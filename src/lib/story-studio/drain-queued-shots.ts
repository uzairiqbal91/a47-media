import type { SupabaseClient } from '@supabase/supabase-js'
import { GENERATION_TO_SHOT_STATUS, STORY_STUDIO_SOURCE } from '@/types/story-studio'
import { submitShotRender } from './submit-shot-render'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

// Server-side fallback for Story Studio render state. Both halves of the render
// lifecycle are otherwise driven ONLY by the interactive client poll
// (useEpisodeStatus / episodes/[id]/status), which runs only while that
// episode's tab is visible. So leaving/closing an episode mid-batch would
// strand shots in two ways — this cron fixes both:
//   1. RECONCILE: a shot stuck `rendering` whose generation already finished
//      (the clip exists) → flip to completed/failed + denormalize the URL.
//   2. DRAIN: a shot stuck `queued` that was never submitted (no gen row yet,
//      so the /ai-videos drainPendingJobs cron can't see it) → submit it,
//      respecting the per-user 2-cap; reset ineligible ones to `none`.

const MAX_PER_RUN = 200
// PostgREST encodes `.in()` into the URL; >~50 ids risks the URL-length limit
// and a silent truncation/failure. Batch all gen-id lookups under this.
const IN_CHUNK = 50
// A shot stranded `rendering` with no gen link is only a genuine orphan once the
// submit that should have linked it has had time to finish; younger ones may be
// an in-flight submit between its CAS claim and the link write.
const ORPHAN_AGE_MS = 5 * 60 * 1000

// Chunked `.in('id', …)` fetch so a large reconcile/resync batch never blows the
// PostgREST URL-length limit (CLAUDE.md: batch 50). Returns the merged rows.
async function fetchGensByIds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serviceClient: SupabaseClient<any>,
  columns: string,
  ids: string[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ rows: any[]; readFailed: boolean }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows: any[] = []
  // A failed chunk read makes every id in it LOOK missing — callers that act destructively on a
  // missing row (the crash-heal below) MUST check readFailed and skip; a blip must never refund
  // or reset live renders en masse.
  let readFailed = false
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error } = await serviceClient
      .from('ai_video_generations')
      .select(columns)
      .in('id', ids.slice(i, i + IN_CHUNK))
    if (error) {
      readFailed = true
      continue
    }
    if (data?.length) rows.push(...data)
  }
  return { rows, readFailed }
}

export interface DrainResult { reconciled: number; submitted: number; reset: number; skipped: number; resynced: number; healed: number; staleImages: number; staleImageGens: number }

// GPT Image 2 finishes in ~3 min; an image-gen row still 'processing'/'pending'
// past this is a hard-kill orphan that leaks a concurrency slot + a credit.
const IMG_GEN_STUCK_MS = 15 * 60 * 1000

// The three image-generation statuses on story_shots that each follow a
// CAS→'generating' → 'ready'/'failed' lifecycle. A hard Vercel kill between the
// claim and the terminal write strands the status at 'generating' forever.
const STUCK_IMAGE_STATUS_COLS = ['keyframe_status', 'end_keyframe_status', 'motion_board_status'] as const

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function drainStoryShots(serviceClient: SupabaseClient<any>): Promise<DrainResult> {
  let reconciled = 0, submitted = 0, reset = 0, skipped = 0, resynced = 0, healed = 0, staleImages = 0, staleImageGens = 0

  // ── 1) RECONCILE renders from their gen (mirrors episodes/[id]/status, server-side) ──
  // `failed` is included alongside `rendering` to heal a re-render race: a 409
  // double-submit can leave a shot stuck `failed` while it's actually linked to a
  // newer gen that went on to COMPLETE. An open tab self-heals via the status route;
  // a CLOSED tab only had the cron, which used to ignore `failed` shots. A genuinely
  // failed shot (gen also failed) maps failed→failed and is skipped (no-op).
  const { data: toReconcile } = await serviceClient
    .from('story_shots')
    .select('id, publisher_id, video_status, video_generation_id, updated_at')
    .in('video_status', ['rendering', 'failed'])
    .not('video_generation_id', 'is', null)
    .limit(MAX_PER_RUN)
  if (toReconcile?.length) {
    const { rows: gens, readFailed } = await fetchGensByIds(serviceClient, 'id, status, video_url, storage_path', toReconcile.map(s => s.video_generation_id))
    const genById = new Map(gens.map(g => [g.id, g]))
    for (const shot of toReconcile) {
      const gen = genById.get(shot.video_generation_id)
      if (!gen) {
        // Linked to a gen row that doesn't exist → the submit died between the pre-charge link and
        // the row insert (the #383 deduct-first crash window). Heal only on a CLEAN read (see
        // fetchGensByIds) and past the orphan age. CAS-claim the reset FIRST (exactly one healer —
        // the link null-out means this branch can never run twice for the same id), then refund the
        // landed charge, located PRECISELY by its dedupe id in credit_transactions, via
        // refund_credits with p_video_gen_id null (there is no gen row to key on). A crash between
        // the claim and the refund errs toward the accepted #383 overcharge residual — it can never
        // over-refund. No transaction (death before the deduct) → nothing to refund.
        if (readFailed || Date.parse(shot.updated_at) > Date.now() - ORPHAN_AGE_MS) continue
        const { data: txn, error: txnReadError } = await serviceClient
          .from('credit_transactions')
          .select('amount')
          .eq('dedupe_id', shot.video_generation_id)
          .eq('type', 'deduction')
          .maybeSingle()
        if (txnReadError) continue // charge state unknown — retry next pass
        const { data: claimedHeal } = await serviceClient
          .from('story_shots')
          .update({
            video_status: 'failed',
            video_generation_id: null,
            error_message: 'Render was interrupted before it started — retry the shot',
          })
          .eq('id', shot.id)
          .eq('video_status', shot.video_status)
          .eq('video_generation_id', shot.video_generation_id) // CAS: lose to a concurrent submit/heal
          .select('id')
          .maybeSingle()
        if (!claimedHeal) continue
        if (txn) {
          const { error: refundErr } = await serviceClient.rpc('refund_credits', {
            p_publisher_id: shot.publisher_id,
            p_amount: Math.abs(txn.amount),
            p_description: 'Story Studio refund: render interrupted before job creation',
            p_related_id: null,
            p_video_gen_id: null,
          })
          if (refundErr) {
            console.error('[story-studio] crash-heal refund error:', refundErr)
            await reportRefundFailure(serviceClient, {
              dedupeKey: shot.video_generation_id,
              message: `Story Studio crash-heal refund of ${Math.abs(txn.amount)} credits failed`,
              context: { rpc: 'refund_credits', publisherId: shot.publisher_id, amount: Math.abs(txn.amount), error: refundErr.message },
            })
          }
        }
        healed++
        continue
      }
      const mapped = GENERATION_TO_SHOT_STATUS[gen.status] // pending/processing/downloading→rendering
      if (mapped !== 'completed' && mapped !== 'failed') continue // still in flight
      if (mapped === shot.video_status) continue // no change (e.g. failed shot + failed gen)
      const { data: updated } = await serviceClient
        .from('story_shots')
        .update({
          video_status: mapped,
          ...(mapped === 'completed' && { video_url: gen.video_url, video_storage_path: gen.storage_path }),
        })
        .eq('id', shot.id)
        .eq('video_status', shot.video_status) // CAS on the status we read; lose to a concurrent reconcile
        .select('id')
        .maybeSingle()
      if (updated) reconciled++
    }
  }

  // ── 2) DRAIN queued shots (submit eligible, reset ineligible) ──
  const { data: queued } = await serviceClient
    .from('story_shots')
    .select('id, publisher_id, keyframe_status, stale, video_prompt')
    .eq('video_status', 'queued')
    .order('updated_at', { ascending: true })
    .limit(MAX_PER_RUN)
  if (queued?.length) {
    // once a user hits their slot cap (429), skip their remaining shots this run
    const fullUsers = new Set<string>()
    for (const shot of queued) {
      if (shot.keyframe_status !== 'approved' || shot.stale || !shot.video_prompt) {
        const { data: cleared } = await serviceClient
          .from('story_shots')
          .update({ video_status: 'none', error_message: shot.stale ? 'Outdated — regenerate the keyframe before rendering' : null })
          .eq('id', shot.id)
          .eq('video_status', 'queued')
          .select('id')
          .maybeSingle()
        if (cleared) reset++
        continue
      }
      if (fullUsers.has(shot.publisher_id)) { skipped++; continue }
      const result = await submitShotRender(serviceClient, shot.publisher_id, shot.id)
      if (result.status === 202) submitted++
      else if (result.status === 429) { fullUsers.add(shot.publisher_id); skipped++ }
      else skipped++ // 402/409/500/502 — submitShotRender already set none/failed
    }
  }

  // ── 3) RE-SYNC completed shots stranded on the provider CDN URL ──
  // The reupload cron swaps the GENERATION row's URL CDN→permanent Supabase
  // AFTER completion, but the denormalized story_shots copy isn't updated, so
  // the provider CDN URL on the shot expires (DashScope OSS / BytePlus) →
  // unplayable. `video_storage_path IS NULL` on a completed shot is the exact
  // tell-tale of "never re-synced to Supabase"; heal it from the reuploaded gen.
  const { data: stranded } = await serviceClient
    .from('story_shots')
    .select('id, video_generation_id')
    .eq('video_status', 'completed')
    .is('video_storage_path', null)
    .not('video_generation_id', 'is', null)
    .limit(MAX_PER_RUN)
  if (stranded?.length) {
    const { rows: gens } = await fetchGensByIds(serviceClient, 'id, video_url, storage_path', stranded.map(s => s.video_generation_id))
    const genById = new Map(gens.map(g => [g.id, g]))
    for (const shot of stranded) {
      const gen = genById.get(shot.video_generation_id)
      if (!gen?.storage_path || !gen.video_url) continue // reupload not finished yet
      const { data: updated } = await serviceClient
        .from('story_shots')
        .update({ video_url: gen.video_url, video_storage_path: gen.storage_path })
        .eq('id', shot.id)
        .is('video_storage_path', null) // CAS: don't clobber a concurrent heal
        .select('id')
        .maybeSingle()
      if (updated) resynced++
    }
  }

  // ── 4) HEAL orphaned renders: shots stuck `rendering` with NO gen link ──
  // If a submit is killed between its CAS claim and the video_generation_id
  // write, the shot sits `rendering` with a NULL link — invisible to pass (1),
  // which filters on a non-null link. Recover the charged gen row by
  // story_shot_id (it's stamped on the row at insert); if none exists nothing
  // was submitted, so reset to `failed` so the user can retry without losing
  // credits. Age-gated so an in-flight submit isn't stomped mid-write.
  const cutoff = new Date(Date.now() - ORPHAN_AGE_MS).toISOString()
  const { data: orphaned } = await serviceClient
    .from('story_shots')
    .select('id')
    .eq('video_status', 'rendering')
    .is('video_generation_id', null)
    .lt('updated_at', cutoff)
    .limit(MAX_PER_RUN)
  for (const shot of orphaned ?? []) {
    const { data: gen } = await serviceClient
      .from('ai_video_generations')
      .select('id, status, video_url, storage_path')
      .eq('story_shot_id', shot.id)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (gen) {
      const mapped = GENERATION_TO_SHOT_STATUS[gen.status] ?? 'rendering'
      const { data: linked } = await serviceClient
        .from('story_shots')
        .update({
          video_generation_id: gen.id,
          ...(mapped === 'completed' && { video_status: 'completed', video_url: gen.video_url, video_storage_path: gen.storage_path }),
          ...(mapped === 'failed' && { video_status: 'failed' }),
        })
        .eq('id', shot.id)
        .eq('video_status', 'rendering')
        .is('video_generation_id', null) // CAS: lose to a concurrent submit linking it
        .select('id')
        .maybeSingle()
      if (linked) healed++
    } else {
      const { data: clearedOrphan } = await serviceClient
        .from('story_shots')
        .update({ video_status: 'failed', error_message: 'Render was interrupted before it started — retry the shot' })
        .eq('id', shot.id)
        .eq('video_status', 'rendering')
        .is('video_generation_id', null)
        .select('id')
        .maybeSingle()
      if (clearedOrphan) healed++
    }
  }

  // ── 5) RESET stuck image-gen statuses (keyframe / end_keyframe / motion_board) ──
  // Each of these follows a CAS→'generating' → 'ready'/'failed' lifecycle in its
  // route. A hard Vercel kill between the claim and the terminal write leaves the
  // status stuck at 'generating' — and because each route's retry CAS only allows
  // none/ready/approved/failed→generating, a stuck shot can NEVER be retried by
  // the user (unlike render, this had no sweep). Reset to 'failed' (the same
  // terminal the route writes on a caught error) so the UI unblocks + retry is
  // allowed. updated_at is trigger-maintained, so a row still 'generating' past
  // the orphan age hasn't been touched since the claim → genuinely stranded.
  // NOTE: the matching ai_image_generations row may also be stranded `processing`
  // (holding 1 credit + a concurrency slot); there's no shot→gen link to heal it
  // from here, so that leak is tracked separately, not fixed in this pass.
  const staleImageCutoff = new Date(Date.now() - ORPHAN_AGE_MS).toISOString()
  for (const col of STUCK_IMAGE_STATUS_COLS) {
    const { data: stuck } = await serviceClient
      .from('story_shots')
      .select('id')
      .eq(col, 'generating')
      .lt('updated_at', staleImageCutoff)
      .limit(MAX_PER_RUN)
    for (const shot of stuck ?? []) {
      const { data: cleared } = await serviceClient
        .from('story_shots')
        .update({ [col]: 'failed' })
        .eq('id', shot.id)
        .eq(col, 'generating') // CAS: lose to a real completion landing right now
        .select('id')
        .maybeSingle()
      if (cleared) staleImages++
    }
  }

  // ── 6) HEAL leaked image-gen slots: story-studio image gens stuck processing ──
  // A hard Vercel kill mid-generateStoryImage (keyframe / reference / motion board)
  // leaves the ai_image_generations row 'processing' forever — there's no
  // story_shot_id link to heal it precisely, so it permanently eats the per-user
  // image concurrency cap (4) AND the deducted credit. Enough of these silently
  // break "Generate all keyframes" (it 429s once free slots run out). Fail + refund
  // any older than 15 min (GPT Image 2 finishes in ~3) so slots + credits come back.
  const imgCutoff = new Date(Date.now() - IMG_GEN_STUCK_MS).toISOString()
  const { data: stuckGens } = await serviceClient
    .from('ai_image_generations')
    .select('id, publisher_id')
    .eq('source', STORY_STUDIO_SOURCE)
    .in('status', ['pending', 'processing'])
    .lt('created_at', imgCutoff)
    .limit(MAX_PER_RUN)
  for (const gen of stuckGens ?? []) {
    // CAS: only sweep a row still stuck (don't race a late completion), so the
    // refund runs at most once per orphan.
    const { data: claimed } = await serviceClient
      .from('ai_image_generations')
      .update({ status: 'failed', error_message: 'Timed out — auto-failed by sweep' })
      .eq('id', gen.id)
      .in('status', ['pending', 'processing'])
      .select('id')
      .maybeSingle()
    if (!claimed) continue
    const { error: refundErr } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: gen.publisher_id,
      p_amount: 1,
      p_description: 'Story Studio refund: image generation timed out',
      p_related_id: null,
      p_video_gen_id: null,
    })
    if (refundErr) {
      console.error('[story-studio] stale image-gen refund error:', refundErr)
      await reportRefundFailure(serviceClient, {
        dedupeKey: gen.id,
        message: 'Story Studio stale image-gen refund of 1 credit failed',
        context: { rpc: 'refund_credits', publisherId: gen.publisher_id, amount: 1, error: refundErr.message },
      })
    }
    staleImageGens++
  }

  return { reconciled, submitted, reset, skipped, resynced, healed, staleImages, staleImageGens }
}
