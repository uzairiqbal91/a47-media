import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { submitSeedanceJob } from '@/lib/ai/ai-video-providers'
import { AI_VIDEO_MODELS, isValidModelId, calculateVideoCreditCost, isSeedanceResolution } from '@/lib/ai/ai-video-models'
import type { SeedanceResolution } from '@/lib/ai/ai-video-models'
import type { SeedanceOptions } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { isBytePlusCdnHost } from '@/lib/ai/ai-image-models'
import { getAccountCounts, pickLeastLoadedAccount, getKeyForAccount, getMaxGlobalConcurrent } from '@/lib/ai/byteplus-accounts'

// Allow up to 120s for multi-quantity parallel API submissions
export const maxDuration = 120

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = parseInt(raw, 10)
  if (Number.isNaN(n) || n < 0) return fallback
  return n
}

// Must match RAISE EXCEPTION text in deduct_credits() — see 20260312_ai_video_credits.sql
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

// Validate frame URLs point to the authenticated user's own Supabase uploads
const FRAME_URL_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`

function isValidFrameUrl(url: string | undefined, userId: string): boolean {
  if (!url) return true
  // Allow user's own Supabase uploads (normal path) OR BytePlus CDN URLs only (swap-frame CDN immediate serve)
  // Note: isBytePlusCdnHost excludes Supabase hostname to prevent cross-user access via other users' upload paths
  return url.startsWith(`${FRAME_URL_PREFIX}${userId}/uploads/`) || isBytePlusCdnHost(url)
}

// Auto-fail rows stuck in processing for >30 min (orphaned by crashes/timeouts)
// Refunds credits for each stale row via atomic idempotency guard
async function cleanupStaleJobs(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()

  // Fetch stale rows first (need credit_cost for refunds)
  const { data: staleRows } = await serviceClient
    .from('ai_video_generations')
    .select('id, credit_cost')
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing', 'downloading'])
    .lt('created_at', thirtyMinAgo)

  if (!staleRows || staleRows.length === 0) return

  // Status guard: only update rows still in pending/processing/downloading to prevent
  // overwriting concurrently-completed videos
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Generation timed out' })
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing', 'downloading'])
    .in('id', staleRows.map(r => r.id))

  // Re-fetch only rows that were actually transitioned to failed by us (TOCTOU guard:
  // a concurrent poll may have completed a video between the SELECT and UPDATE above,
  // and the status guard prevents overwriting it — but we must not refund completed rows)
  const { data: failedRows } = await serviceClient
    .from('ai_video_generations')
    .select('id, credit_cost')
    .eq('publisher_id', userId)
    .eq('status', 'failed')
    .eq('error_message', 'Generation timed out')
    .in('id', staleRows.map(r => r.id))

  // Refund credits only for rows actually marked failed (idempotent via p_video_gen_id)
  await Promise.all(
    (failedRows ?? []).map(row =>
      refundVideoCredits(serviceClient, row.id, userId, row.credit_cost, 'generation timed out')
    )
  )
}

// GET /api/ai-videos — list user's videos (newest first) + available concurrent slots
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [{ data, error }, { count: activeCount }] = await Promise.all([
    supabase
      .from('ai_video_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'processing', 'downloading']),
  ])

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const maxConcurrent = parseIntEnv('MAX_USER_CONCURRENT_JOBS', 2)
  const availableSlots = Math.max(0, maxConcurrent - (activeCount ?? 0))

  // Strip internal fields (account_index) from client response
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const videos = (data ?? []).map(({ account_index, ...rest }: Record<string, unknown>) => rest)

  return NextResponse.json({ videos, availableSlots, maxConcurrent })
}

// POST /api/ai-videos — submit a new generation job
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const { prompt, negativePrompt, model, options, parentVideoId } = body as Record<string, unknown>

  // Server-side validation
  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
  }
  if (prompt.length > 1500) {
    return NextResponse.json({ error: 'Prompt exceeds 1500 characters' }, { status: 400 })
  }
  if (!model || typeof model !== 'string' || !isValidModelId(model)) {
    return NextResponse.json({ error: 'Invalid model — must be seedance-1-5' }, { status: 400 })
  }

  // Use model config for negative prompt limit (#199)
  const modelConfig = AI_VIDEO_MODELS[model]
  const maxNegativeChars = modelConfig.maxNegativePromptChars
  if (negativePrompt !== undefined && negativePrompt !== null) {
    if (typeof negativePrompt !== 'string' || negativePrompt.length > maxNegativeChars) {
      return NextResponse.json({ error: `Negative prompt exceeds ${maxNegativeChars} characters` }, { status: 400 })
    }
  }

  const safeOptions = (options && typeof options === 'object' && !Array.isArray(options))
    ? (options as Record<string, unknown>)
    : {}

  const negativePromptStr = (typeof negativePrompt === 'string' ? negativePrompt : undefined)

  // Validate frame/reference URLs point to user's own Supabase uploads (#188)
  const firstFrameUrl = (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined
  const lastFrameUrl = (typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl) || undefined
  const referenceImageUrl = (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined

  if (!isValidFrameUrl(firstFrameUrl, user.id) || !isValidFrameUrl(lastFrameUrl, user.id) || !isValidFrameUrl(referenceImageUrl, user.id)) {
    return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
  }

  // last_frame requires first_frame — reject early with a clear message
  if (lastFrameUrl && !firstFrameUrl) {
    return NextResponse.json({ error: 'Last frame requires a first frame' }, { status: 400 })
  }

  // Verify CDN frame URLs are still reachable (they expire after ~24h)
  // Only check non-Supabase URLs (CDN URLs from swap-frame immediate serve)
  // Run checks in parallel to avoid stacking 5s timeouts
  const cdnChecks = (['firstFrameUrl', 'lastFrameUrl'] as const).map(async (label) => {
    const url = label === 'firstFrameUrl' ? firstFrameUrl : lastFrameUrl
    if (!url || url.startsWith(FRAME_URL_PREFIX)) return null
    try {
      const check = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5_000) })
      if (!check.ok) {
        return { label, reason: 'expired' as const }
      }
    } catch {
      return { label, reason: 'unreachable' as const }
    }
    return null
  })
  const cdnResults = await Promise.all(cdnChecks)
  const cdnFailures = cdnResults.filter((r): r is NonNullable<typeof r> => r !== null)
  if (cdnFailures.length > 0) {
    const parts = cdnFailures.map(f => {
      const name = f.label === 'firstFrameUrl' ? 'first' : 'last'
      return f.reason === 'expired'
        ? `The ${name} frame image has expired`
        : `The ${name} frame image is unreachable`
    })
    const msg = `${parts.join(' and ')}. Please regenerate using Swap Frame.`
    return NextResponse.json({ error: msg }, { status: 410 })
  }

  // Validate optional parentVideoId — must be owned by this user
  // Note: parent_video_id column requires migration 20260317_add_parent_video_id.sql
  let validatedParentVideoId: string | null = null
  if (parentVideoId && typeof parentVideoId === 'string') {
    const { data: parentRow } = await supabase
      .from('ai_video_generations')
      .select('id')
      .eq('id', parentVideoId)
      .eq('publisher_id', user.id)
      .single()

    if (parentRow) {
      validatedParentVideoId = parentRow.id
    }
    // Silently skip if parent not found — non-critical tracking field
  }

  const serviceClient = await createServiceClient()

  // Clean up stale jobs (auto-fail rows stuck >30 min) and refund their credits
  await cleanupStaleJobs(user.id, serviceClient)

  // Extract and clamp quantity (route-level concern — not passed to provider)
  const quantity = Math.min(Math.max(Number(safeOptions.quantity ?? 1), 1), 4)

  // Per-user concurrency limit — reject if active + requested would exceed max
  // Configurable via env var, default 2. Fail-closed if count query errors (null).
  const maxConcurrent = parseIntEnv('MAX_USER_CONCURRENT_JOBS', 2)
  const maxHourly = parseIntEnv('MAX_USER_HOURLY_VIDEOS', 50)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()

  const [{ count: activeCount }, { count: recentCount }, { count: globalActiveCount }] = await Promise.all([
    serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'processing', 'downloading']),
    serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .gte('created_at', oneHourAgo),
    serviceClient
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .in('status', ['processing', 'downloading']),
  ])

  if (activeCount === null || recentCount === null) {
    return NextResponse.json(
      { error: 'Unable to verify rate limits. Please try again.' },
      { status: 503 }
    )
  }

  if (activeCount + quantity > maxConcurrent) {
    return NextResponse.json(
      {
        error: activeCount >= maxConcurrent
          ? `You already have ${activeCount} video${activeCount !== 1 ? 's' : ''} generating. Please wait for one to finish.`
          : `You have ${activeCount} active and requested ${quantity}. Maximum ${maxConcurrent} concurrent videos allowed.`,
      },
      { status: 429 }
    )
  }

  if (recentCount + quantity > maxHourly) {
    return NextResponse.json(
      { error: `You've hit the hourly limit (${maxHourly} videos). Please wait before generating more.` },
      { status: 429 }
    )
  }

  // Global concurrent limit — auto-derives from account count (N accounts × 200 slots)
  const maxGlobalConcurrent = getMaxGlobalConcurrent()

  const shouldQueue = globalActiveCount !== null && globalActiveCount >= maxGlobalConcurrent

  // Validate and clamp duration/resolution for cost calculation
  const resolution: SeedanceResolution = isSeedanceResolution(safeOptions.resolution)
    ? safeOptions.resolution
    : '720p'
  const duration = Math.min(Math.max(Math.round(Number(safeOptions.duration ?? 5)), 4), 12)

  // Calculate total credit cost: per-video cost × quantity
  const perVideoCost = calculateVideoCreditCost(duration, resolution)
  const totalCost = perVideoCost * quantity

  // Upfront credit deduction — atomic in Postgres (balance check + deduct + log)
  const description = `AI Video generation — ${quantity > 1 ? `${quantity}× ` : ''}${duration}s @ ${resolution} — ${totalCost} credits`
  try {
    await serviceClient.rpc('deduct_credits', {
      p_publisher_id: user.id,
      p_amount: totalCost,
      p_description: description,
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json(
        { error: 'Insufficient credits', required: totalCost },
        { status: 402 }
      )
    }
    console.error('[ai-videos] credit deduction failed:', err)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }

  // Build provider options (quantity NOT included — provider receives one call per video)
  const seedanceOpts: SeedanceOptions = {
    ratio: (['16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'].includes(safeOptions.ratio as string)
      ? safeOptions.ratio as string
      : '16:9'),
    duration,
    resolution,
    generate_audio: typeof safeOptions.generateAudio === 'boolean' ? safeOptions.generateAudio
      : typeof safeOptions.generate_audio === 'boolean' ? safeOptions.generate_audio : true,
    watermark: false,
    firstFrameUrl,
    lastFrameUrl,
    referenceImageUrl,
  }

  // Webhook callback URL — only if secret is configured (graceful degradation)
  const webhookSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
  if (webhookSecret) {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
      || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
    if (siteUrl) {
      seedanceOpts.callbackUrl = `${siteUrl}/api/webhook/byteplus-video?token=${webhookSecret}`
    }
  }

  // Store the fully-built seedanceOpts in DB so drain-pending-jobs can read them
  // directly without reconstructing. This prevents drift between the two code paths. (#268)

  // Insert-first, submit-second: every external API call has a corresponding DB row.
  // This prevents orphaned tasks on crash and makes rate limiting atomic. (#189)

  // Phase 1: Batch insert N pending rows (atomic — all or nothing in Postgres)
  const rows = Array.from({ length: quantity }, () => ({
    publisher_id: user.id,
    prompt: prompt.trim(),
    negative_prompt: negativePromptStr?.trim() || null,
    model,
    options: seedanceOpts,
    status: 'pending' as const,
    credit_cost: perVideoCost,
    // parent_video_id set via best-effort update after insert (avoids breaking if migration not yet applied)
  }))

  const { data: insertedRows, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert(rows)
    .select('id')

  if (insertError || !insertedRows) {
    // Refund entire batch — no rows were inserted (Postgres INSERT is atomic)
    try {
      await serviceClient.rpc('refund_credits', {
        p_publisher_id: user.id,
        p_amount: totalCost,
        p_description: `AI Video refund — batch insert failed — ${totalCost} credits`,
      })
    } catch (refundErr) {
      console.error('[ai-videos] batch refund failed:', refundErr)
    }
    return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
  }
  const rowIds = insertedRows.map(r => r.id)

  // Best-effort: set parent_video_id if column exists (migration may not be applied yet)
  if (validatedParentVideoId) {
    await serviceClient
      .from('ai_video_generations')
      .update({ parent_video_id: validatedParentVideoId } as Record<string, unknown>)
      .in('id', rowIds)
      .then(() => {}, () => {}) // silently ignore if column doesn't exist
  }

  // Phase 2: Submit to provider or queue for later
  if (shouldQueue) {
    // At global capacity — rows stay as 'pending' with no external_task_id.
    // drainPendingJobs() will submit them when slots open (via webhook/poll/cron).
    console.log(`[ai-videos] Global queue active (${globalActiveCount}/${maxGlobalConcurrent}), queuing ${rowIds.length} job(s)`)
    return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
  }

  // Fast path — under global limit, submit immediately in parallel
  // Get per-account load for least-loaded selection
  const accountCounts = await getAccountCounts(serviceClient)

  // Pre-assign accounts synchronously to avoid race condition in parallel submissions
  // (Promise.allSettled runs callbacks concurrently — reading shared Map across await boundaries is unsafe)
  const assignments = rowIds.map((rowId) => {
    const accountIndex = pickLeastLoadedAccount(accountCounts)
    if (accountIndex !== null) {
      accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
    }
    return { rowId, accountIndex }
  })

  await Promise.allSettled(
    assignments.map(async ({ rowId, accountIndex }) => {
      try {
        if (accountIndex === null) {
          // All accounts full — leave as pending for drain to handle
          console.log(`[ai-videos] All accounts full, leaving ${rowId} as pending`)
          return
        }
        const apiKey = getKeyForAccount(accountIndex)

        const taskId = await submitSeedanceJob(prompt.trim(), seedanceOpts, negativePromptStr, apiKey)
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'processing', external_task_id: taskId, account_index: accountIndex, processing_started_at: new Date().toISOString() })
          .eq('id', rowId)
      } catch (err) {
        console.error('[ai-videos] model submission error for row', rowId, ':', err)
        const errDetail = err instanceof Error ? err.message : 'Unknown error'
        const errMsg = `Failed to submit: ${errDetail}`.slice(0, 200)
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: errMsg })
          .eq('id', rowId)
        await refundVideoCredits(serviceClient, rowId, user.id, perVideoCost, errMsg)
      }
    })
  )

  return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
}
