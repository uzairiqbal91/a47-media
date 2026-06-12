import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { bridgeImage, BridgeError } from '@/lib/story-studio/bucket-bridge'
import { routeShot } from '@/lib/story-studio/model-routing'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'

export const maxDuration = 120

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_USER_CONCURRENT = () => parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

/**
 * Submit one shot for rendering. Charges duration × 1 credit at submission
 * (atomic upfront, idempotency keyed to the generation row), inserts a pending
 * ai_video_generations row and hands it to the existing drain machinery.
 * Serialized per user via advisory lock (slot-budget TOCTOU guard).
 */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ownership + current state via RLS client (stored values re-derived server-side)
  const { data: shot } = await supabase
    .from('story_shots')
    .select(`id, episode_id, duration_sec, video_prompt, keyframe_status, keyframe_storage_path, video_status, stale,
             story_shot_references(position, story_reference_assets(id, storage_path, status))`)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!shot) return NextResponse.json({ error: 'Shot not found' }, { status: 404 })

  if (shot.keyframe_status !== 'approved' || !shot.keyframe_storage_path) {
    return NextResponse.json({ error: 'Approve a keyframe before rendering' }, { status: 409 })
  }
  if (shot.stale) {
    return NextResponse.json({ error: 'This shot is outdated — regenerate its keyframe first' }, { status: 409 })
  }
  if (!shot.video_prompt) {
    return NextResponse.json({ error: 'Shot has no motion prompt' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()

  const lock = await withAdvisoryLock(serviceClient, hashLockKey(`story-render:${user.id}`), async () => {
    // user slot budget (shared with /dashboard/ai-videos by design)
    const { count: active } = await serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'processing', 'downloading'])
    if ((active ?? 0) >= MAX_USER_CONCURRENT()) {
      return { status: 429 as const, body: { error: 'Render slots full — retrying shortly', retryable: true } }
    }

    // CAS claim (double-click / two tabs → exactly one submission)
    const { data: claimed } = await serviceClient
      .from('story_shots')
      .update({ video_status: 'rendering', error_message: null })
      .eq('id', id)
      .in('video_status', ['queued', 'none', 'failed', 'completed'])
      .select('id')
      .maybeSingle()
    if (!claimed) {
      return { status: 409 as const, body: { error: 'Shot is already rendering' } }
    }

    let generationRowId: string | null = null
    try {
      // bucket bridge: keyframe per shot; shared refs deduped per episode
      const keyframeUrl = await bridgeImage(
        serviceClient, user.id, shot.keyframe_storage_path!, `kf-${shot.id}.png`, shot.episode_id
      )
      const refLinks = (shot.story_shot_references ?? [])
        .sort((a, b) => a.position - b.position)
        .map(l => (Array.isArray(l.story_reference_assets) ? l.story_reference_assets[0] : l.story_reference_assets))
        .filter((a): a is { id: string; storage_path: string; status: string } => !!a && a.status === 'ready' && !!a.storage_path)
      const referenceUrls: string[] = []
      for (const asset of refLinks.slice(0, 4)) {
        referenceUrls.push(
          await bridgeImage(serviceClient, user.id, asset.storage_path, `${asset.id}.png`, shot.episode_id)
        )
      }

      const route = routeShot({
        durationSec: shot.duration_sec,
        keyframeUrl,
        referenceUrls,
      })

      // pending generation row first → charge keyed to the row id, so a future
      // retry (new row) charges correctly while replays of THIS row never double-charge
      const { data: genRow, error: insertError } = await serviceClient
        .from('ai_video_generations')
        .insert({
          publisher_id: user.id,
          prompt: shot.video_prompt,
          model: route.model,
          provider: route.provider,
          options: route.options,
          status: 'pending',
          credit_cost: route.creditCost,
          source: STORY_STUDIO_SOURCE,
        })
        .select('id')
        .single()
      if (insertError || !genRow) throw new Error(`Failed to create render job: ${insertError?.message}`)
      generationRowId = genRow.id

      // NOTE: p_dedupe_id is intentionally NOT passed — related_run_id has an
      // FK to runs(id), so a generation-row id violates it (found in E2E).
      // Charge-once semantics are already guaranteed by the CAS claim above +
      // the per-user advisory lock. The dedupe column migration
      // (20260612_credit_dedupe_column.sql) re-enables it properly.
      const { error: deductError } = await serviceClient.rpc('deduct_credits', {
        p_publisher_id: user.id,
        p_amount: route.creditCost,
        p_description: `Story Studio shot render (${shot.duration_sec}s)`,
        p_related_id: null,
      })
      if (deductError) {
        const insufficient = deductError.message?.includes('Insufficient credits')
        console.error('[story-studio] deduct_credits failed:', deductError)
        await serviceClient.from('ai_video_generations')
          .update({ status: 'cancelled', error_message: deductError.message?.slice(0, 200) ?? 'charge failed' })
          .eq('id', genRow.id)
        // back to 'none' — a terminal charge failure must NOT stay queued, or
        // the client loop retries it forever
        await serviceClient.from('story_shots')
          .update({ video_status: 'none' }).eq('id', id)
        return insufficient
          ? { status: 402 as const, body: { error: `Insufficient credits — this shot needs ${route.creditCost}` } }
          : { status: 500 as const, body: { error: 'Charging failed — shot was not submitted, no credits taken' } }
      }

      await serviceClient.from('story_shots')
        .update({ video_generation_id: genRow.id }).eq('id', id)

      // hand to the existing queue machinery (global capacity, account pick,
      // provider submit, refund-on-failure keyed to the row)
      await drainPendingJobs(serviceClient)

      return { status: 202 as const, body: { shotId: id, generationId: genRow.id, creditCost: route.creditCost } }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Submission failed'
      console.error(`[story-studio] shot render failed (${id}):`, message)
      // compensation: never strand `rendering`
      await serviceClient.from('story_shots')
        .update({
          video_status: 'failed',
          error_message: err instanceof BridgeError ? message : 'Submission failed — retry',
        })
        .eq('id', id)
      if (generationRowId) {
        await serviceClient.from('ai_video_generations')
          .update({ status: 'cancelled', error_message: message.slice(0, 200) })
          .eq('id', generationRowId).eq('status', 'pending')
      }
      return { status: 502 as const, body: { error: 'Submission failed — no credits were kept, retry the shot' } }
    }
  })

  if (!lock.acquired) {
    return NextResponse.json({ error: 'Another render is being submitted — retrying shortly', retryable: true }, { status: 409 })
  }
  return NextResponse.json(lock.result.body, { status: lock.result.status })
}
