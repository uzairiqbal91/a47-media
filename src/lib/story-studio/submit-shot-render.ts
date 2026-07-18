import type { SupabaseClient } from '@supabase/supabase-js'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { bridgeImage, BridgeError } from '@/lib/story-studio/bucket-bridge'
import { routeShot, type StoryRenderModel } from '@/lib/story-studio/model-routing'
import { type ImageRef } from '@/lib/story-studio/seedance-reference-binding'
import { optimizeRenderPrompt } from '@/lib/story-studio/optimize-render-prompt'
import { orderedEpisodeShots, successorOf } from '@/lib/story-studio/shot-neighbors'
import { STORY_STUDIO_SOURCE } from '@/types/story-studio'

// Single source of truth for submitting ONE story shot to render. Used by the
// per-shot render route (interactive) AND the queue-drain cron (server-side
// fallback so a closed tab never strands queued shots). Charges duration × 1
// credit upfront (idempotency keyed to the generation row), inserts a pending
// ai_video_generations row, and hands it to the existing drain machinery.
// Serialized per user via advisory lock (slot-budget TOCTOU guard).

const MAX_USER_CONCURRENT = () => parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

export interface SubmitShotResult {
  status: 202 | 400 | 402 | 409 | 429 | 500 | 502
  body: Record<string, unknown>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function submitShotRender(serviceClient: SupabaseClient<any>, userId: string, shotId: string, modelOverride?: StoryRenderModel | null): Promise<SubmitShotResult> {
  // ownership + current state (service client + explicit publisher_id = same
  // guarantee as the route's RLS fetch); stored values re-derived server-side
  const { data: shot } = await serviceClient
    .from('story_shots')
    .select(`id, episode_id, duration_sec, video_prompt, keyframe_status, keyframe_storage_path, video_status, stale, render_model, motion_board_path,
             end_keyframe_status, end_keyframe_storage_path,
             story_shot_references(position, story_reference_assets(id, storage_path, status, name, kind))`)
    .eq('id', shotId)
    .eq('publisher_id', userId)
    .single()
  if (!shot) return { status: 400, body: { error: 'Shot not found' } }

  // project-level "generate audio" choice (set at creation). Drives Seedance's
  // generate_audio flag in routeShot; no-op for DashScope models. Defaults on.
  const { data: ep } = await serviceClient
    .from('story_episodes')
    .select('story_projects(generate_audio, aspect_ratio, visual_style)')
    .eq('id', shot.episode_id)
    .single()
  const proj = Array.isArray(ep?.story_projects) ? ep?.story_projects[0] : ep?.story_projects
  const generateAudio = (proj as { generate_audio?: boolean } | null)?.generate_audio ?? true
  const aspectRatio = (proj as { aspect_ratio?: string } | null)?.aspect_ratio ?? '9:16'
  // face-block routing: a photoreal (cinematic) shot WITH a character → HappyHorse.
  const visualStyle = (proj as { visual_style?: string | null } | null)?.visual_style ?? null
  // PER-SHOT motion board, prepended to this shot's references to bias its
  // movement. Render only CONSUMES an existing board (pre-generated via the
  // motion-board route / Step-6 pool) — it no longer generates one inline (that
  // GPT Image 2 call was the orphan window). A shot with no board just renders
  // without one; bridging it below is best-effort and never blocks the render.
  let motionBoardPath = (shot as { motion_board_path?: string | null }).motion_board_path ?? null

  // explicit override wins; otherwise the shot's persisted choice (so the drain
  // renders on the chosen model even after a closed tab); else auto-route.
  const effectiveModel = (modelOverride ?? (shot.render_model as StoryRenderModel | null)) ?? null

  if (shot.keyframe_status !== 'approved' || !shot.keyframe_storage_path) {
    return { status: 409, body: { error: 'Approve a keyframe before rendering' } }
  }
  if (shot.stale) {
    return { status: 409, body: { error: 'This shot is outdated — regenerate its keyframe first' } }
  }
  if (!shot.video_prompt) {
    return { status: 400, body: { error: 'Shot has no motion prompt' } }
  }

  const lock = await withAdvisoryLock(serviceClient, hashLockKey(`story-render:${userId}`), async (): Promise<SubmitShotResult> => {
    // user slot budget (shared with /dashboard/ai-videos by design)
    const { count: active } = await serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', userId)
      .in('status', ['pending', 'processing', 'downloading'])
    if ((active ?? 0) >= MAX_USER_CONCURRENT()) {
      return { status: 429, body: { error: 'Render slots full — retrying shortly', retryable: true } }
    }

    // CAS claim (double-click / two tabs / cron race → exactly one submission).
    // Every fresh attempt clears copyright_refined; the refine route re-sets it
    // AFTER this submit so a repeat copyright failure escalates to the image.
    // Detach the old generation (video_generation_id = null): re-rendering a
    // COMPLETED shot otherwise leaves the prior gen linked, so the status
    // reconciler reads it and flips the shot straight back to completed before
    // the new render lands (silent charge + invisible clip). The old gen stays a
    // stamped variant via story_shot_id; video_url is kept so the previous clip
    // still shows until the new render replaces it. (Mirrors the batch route.)
    const { data: claimed } = await serviceClient
      .from('story_shots')
      .update({ video_status: 'rendering', error_message: null, copyright_refined: false, video_generation_id: null })
      .eq('id', shotId)
      .in('video_status', ['queued', 'none', 'failed', 'completed'])
      .select('id')
      .maybeSingle()
    if (!claimed) {
      return { status: 409, body: { error: 'Shot is already rendering' } }
    }

    // persist an explicit override so a drain retry uses the same model
    if (modelOverride && modelOverride !== shot.render_model) {
      await serviceClient.from('story_shots').update({ render_model: modelOverride }).eq('id', shotId)
    }

    // Motion boards are pre-generated (Step 6 "Generate motion boards" button /
    // per-shot Generate), NOT inline here: generating a board is a ~2-3 min
    // GPT Image 2 call that previously ran AFTER this CAS claim but BEFORE the gen
    // row existed — the unrecoverable orphan window — so a timeout stranded the
    // shot in `rendering`. Render now just CONSUMES an existing board (best-effort,
    // prepended below); a shot with no board simply renders without one.
    // `motionBoardPath` was read from the shot above.

    let generationRowId: string | null = null
    let creditCost = 0
    let charged = false
    try { // rpc-trycatch-ok: error boundary; the deduct_credits inside checks { error }
      // bucket bridge: keyframe per shot; shared refs deduped per episode
      const keyframeUrl = await bridgeImage(
        serviceClient, userId, shot.keyframe_storage_path!, `kf-${shot.id}.png`, shot.episode_id
      )
      const refLinks = (shot.story_shot_references ?? [])
        .sort((a, b) => a.position - b.position)
        .map(l => (Array.isArray(l.story_reference_assets) ? l.story_reference_assets[0] : l.story_reference_assets))
        .filter((a): a is { id: string; storage_path: string; status: string; name: string; kind: string } => !!a && a.status === 'ready' && !!a.storage_path)
      // labeled refs keep the name+kind aligned to the URL order so we can build
      // the Seedance @Image map (kind drives the reference-binding line).
      const labeledRefs: Array<{ url: string; label: string; kind: ImageRef['kind'] }> = []
      for (const asset of refLinks.slice(0, 4)) {
        labeledRefs.push({
          url: await bridgeImage(serviceClient, userId, asset.storage_path, `${asset.id}.png`, shot.episode_id),
          label: asset.name,
          kind: (asset.kind === 'character' || asset.kind === 'environment' || asset.kind === 'style' ? asset.kind : 'style'),
        })
      }

      // motion board rides as the leading reference (best-effort — a bridge
      // failure must not strand the render). Prepending an otherwise-refless
      // shot's board flips it to R2V, which is intended (board guides motion).
      if (motionBoardPath) {
        try {
          labeledRefs.unshift({
            // MUST be unique per shot: bridgeImage upserts into a per-EPISODE folder,
            // so a fixed 'motion-board.png' made every shot overwrite one shared file.
            // Under render concurrency the file got clobbered while a sibling shot's
            // DashScope task downloaded it mid-generation → InvalidParameter failures.
            url: await bridgeImage(serviceClient, userId, motionBoardPath, `motion-board-${shot.id}.png`, shot.episode_id),
            label: 'motion board', kind: 'motion_board',
          })
        } catch (e) {
          console.error('[story-studio] motion board bridge failed (rendering without it):', e)
        }
      }

      const referenceUrls = labeledRefs.map(r => r.url)
      // a character ref ≈ a (potentially photoreal) human face — the Seedance block trigger
      const hasCharacterReference = labeledRefs.some(r => r.kind === 'character')

      // Seam pin (first+last): driven by the NEXT shot's transition.
      //  • `continuous` → THIS shot ends on the next shot's OPENING keyframe (the
      //    shared boundary → seamless handoff).
      //  • `match_cut`  → THIS shot ends on its OWN ending keyframe (a distinct
      //    composition the next shot's opening graphic-matches).
      // Best-effort on Seedance/Wan i2v; never blocks the render.
      let lastFrameUrl: string | undefined
      let seamKind: 'continuous' | 'match_cut' | undefined
      try {
        const ordered = await orderedEpisodeShots(serviceClient, shot.episode_id)
        const next = successorOf(ordered, shotId)
        if (next && next.transition === 'continuous' && next.keyframe_status === 'approved' && next.keyframe_storage_path) {
          lastFrameUrl = await bridgeImage(serviceClient, userId, next.keyframe_storage_path, `lf-${next.id}.png`, shot.episode_id)
          seamKind = 'continuous'
        } else if (next && next.transition === 'match_cut' && shot.end_keyframe_status === 'approved' && shot.end_keyframe_storage_path) {
          lastFrameUrl = await bridgeImage(serviceClient, userId, shot.end_keyframe_storage_path, `ef-${shot.id}.png`, shot.episode_id)
          seamKind = 'match_cut'
        }
      } catch (e) {
        console.error('[story-studio] seam-pin lookup failed (rendering without pin):', e)
      }

      const route = routeShot({ durationSec: shot.duration_sec, keyframeUrl, referenceUrls, generateAudio, lastFrameUrl, aspectRatio, hasCharacterReference, visualStyle }, effectiveModel)

      // Model-aware prompt optimization (per the chosen model's prompt guide).
      // Image order MUST mirror routeShot's references/media exactly (@Image N binding).
      //  • Seedance seam → first_frame + last_frame + reference_image[] (board + char
      //    refs are KEPT — Seedance 2.0 allows it), so bind all of them.
      //  • Wan i2v seam → frames only (DashScope i2v media is first/last-only), so just
      //    first/last. (optimizeRenderPrompt has no 'wan2.7-i2v' guide → raw fallback.)
      //  • Non-seam → keyframe + refs.
      const seedanceSeam = !!lastFrameUrl && route.model === 'seedance-2-0'
      const wanSeam = !!lastFrameUrl && route.model === 'wan2.7-i2v'
      const frameRefs: ImageRef[] = [
        { label: 'opening keyframe', kind: 'first_frame' },
        { label: `closing frame (${seamKind ?? 'continuous'})`, kind: 'last_frame' },
      ]
      const imageRefs: ImageRef[] = seedanceSeam
        ? [...frameRefs, ...labeledRefs.slice(0, 4)]
        : wanSeam
          ? frameRefs
          : [{ label: 'keyframe', kind: 'first_frame' }, ...labeledRefs.slice(0, 4)]
      const renderPrompt = await optimizeRenderPrompt(route.model, shot.video_prompt!, imageRefs)

      // DEDUCT-FIRST (#383 — close the free-render window). Pre-generate the gen-row id and CHARGE
      // before the `pending` row exists, so the shared `drainPendingJobs` cron (which submits any
      // `pending` row to the paid provider with no charged-state check) can never render an uncharged
      // clip. `p_dedupe_id=genId` writes to the FK-FREE `credit_transactions.dedupe_id` column (NOT
      // `related_run_id`, which FKs `runs`), so a pre-generated gen-row id is a valid dedupe key even
      // before the row exists; it makes a same-attempt replay a no-op charge. Charge-once is still also
      // guarded by the CAS shot-claim + the per-user advisory lock.
      const genId = crypto.randomUUID()
      generationRowId = genId
      creditCost = route.creditCost

      // PRE-LINK the shot to the minted id BEFORE the charge (mirrors render-scenes' KTD2 claim).
      // If the process dies after the charge but before the insert, the shot then carries the dedupe
      // id, so the drain's crash-heal can find the landed charge in credit_transactions
      // (dedupe_id = genId) and refund it precisely. A failed link write aborts BEFORE any money moves.
      const { error: linkError } = await serviceClient
        .from('story_shots')
        .update({ video_generation_id: genId })
        .eq('id', shotId)
      if (linkError) {
        await serviceClient.from('story_shots').update({ video_status: 'none', video_generation_id: null }).eq('id', shotId)
        return { status: 500, body: { error: 'Could not claim the shot — no credits taken, retry' } }
      }

      const { error: deductError } = await serviceClient.rpc('deduct_credits', {
        p_publisher_id: userId,
        p_amount: route.creditCost,
        p_description: `Story Studio shot render (${shot.duration_sec}s)`,
        p_related_id: null,
        p_dedupe_id: genId,
      })
      if (deductError) {
        const insufficient = deductError.message?.includes('Insufficient credits')
        console.error('[story-studio] deduct_credits failed:', deductError)
        // No gen row exists yet and no charge landed — just release the shot claim so the loop
        // doesn't retry forever.
        await serviceClient.from('story_shots').update({ video_status: 'none', video_generation_id: null }).eq('id', shotId)
        return insufficient
          ? { status: 402, body: { error: `Insufficient credits — this shot needs ${route.creditCost}` } }
          : { status: 500, body: { error: 'Charging failed — shot was not submitted, no credits taken' } }
      }
      charged = true

      // Charge committed → NOW insert the pending row with the pre-generated id. It becomes
      // drain-visible only after the charge is durable.
      const { data: genRow, error: insertError } = await serviceClient
        .from('ai_video_generations')
        .insert({
          id: genId,
          publisher_id: userId,
          prompt: renderPrompt,
          model: route.model,
          provider: route.provider,
          options: route.options,
          status: 'pending',
          credit_cost: route.creditCost,
          source: STORY_STUDIO_SOURCE,
          story_shot_id: shotId, // per-shot render history (model comparison)
        })
        .select('id')
        .single()
      if (insertError || !genRow) {
        // Charge landed but no row exists to submit. refundVideoCredits keys idempotency on the gen
        // row (id=genId); with no such row it no-ops, so this errs toward OVERCHARGE (house-safe — the
        // accepted #383 residual), never a free render. Release the shot claim.
        await refundVideoCredits(serviceClient, genId, userId, route.creditCost, 'story shot render job insert failed')
        await serviceClient.from('story_shots').update({ video_status: 'none', video_generation_id: null }).eq('id', shotId)
        return { status: 500, body: { error: `Failed to create render job: ${insertError?.message}` } }
      }

      // (The shot was already pre-linked to genId above, so the drain RECONCILE pass — which filters
      // on a non-null video_generation_id — covers a process kill anywhere from here on.)

      // hand to the existing queue machinery (global capacity, account pick,
      // provider submit, refund-on-failure keyed to the row)
      await drainPendingJobs(serviceClient)

      return { status: 202, body: { shotId, generationId: genId, creditCost: route.creditCost } }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Submission failed'
      console.error(`[story-studio] shot render failed (${shotId}):`, message)
      // If the charge already landed (e.g. drainPendingJobs threw post-deduct),
      // refund it — idempotent via p_video_gen_id, so it never double-refunds a
      // refund the queue machinery may also issue.
      if (charged && generationRowId) {
        await refundVideoCredits(serviceClient, generationRowId, userId, creditCost, 'story shot submit failed')
      }
      // compensation: never strand `rendering`
      await serviceClient.from('story_shots')
        .update({
          video_status: 'failed',
          error_message: err instanceof BridgeError ? message : 'Submission failed — retry',
        })
        .eq('id', shotId)
      if (generationRowId) {
        await serviceClient.from('ai_video_generations')
          .update({ status: 'cancelled', error_message: message.slice(0, 200) })
          .eq('id', generationRowId).eq('status', 'pending')
      }
      return {
        status: 502,
        body: {
          error: charged
            ? 'Submission failed after charging — your credits were refunded, retry the shot'
            : 'Submission failed — no credits were kept, retry the shot',
        },
      }
    }
  })

  if (!lock.acquired) {
    return { status: 409, body: { error: 'Another render is being submitted — retrying shortly', retryable: true } }
  }
  return lock.result
}
