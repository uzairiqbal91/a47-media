import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { submitSeedanceJob } from '@/lib/ai/ai-video-providers'
import { AI_VIDEO_MODELS, isValidModelId } from '@/lib/ai/ai-video-models'
import type { SeedanceOptions } from '@/lib/ai/ai-video-providers'

// Allow up to 120s for multi-quantity sequential API submissions (up to 4 × 30s)
export const maxDuration = 120

// Validate frame URLs point to the authenticated user's own Supabase uploads
const FRAME_URL_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`

function isValidFrameUrl(url: string | undefined, userId: string): boolean {
  if (!url) return true
  return url.startsWith(`${FRAME_URL_PREFIX}${userId}/uploads/`)
}

// Auto-fail rows stuck in processing for >30 min (orphaned by crashes/timeouts)
async function cleanupStaleJobs(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Generation timed out' })
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing'])
    .lt('created_at', thirtyMinAgo)
}

// Persistent rate limit: 10 generations per hour per user (DB-backed, serverless-safe)
async function checkRateLimit(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  // Clean up stale jobs first so they don't count toward the limit
  await cleanupStaleJobs(userId, serviceClient)

  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count, error } = await serviceClient
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .eq('publisher_id', userId)
    .neq('status', 'cancelled')
    .gte('created_at', oneHourAgo)

  if (error) throw new Error('Rate limit check failed')
  return { count: count ?? 0 }
}

// GET /api/ai-videos — list user's videos (newest first)
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('*')
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ videos: data })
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

  const { prompt, negativePrompt, model, options } = body as Record<string, unknown>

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

  // Validate frame URLs point to user's own Supabase uploads (#188)
  const firstFrameUrl = (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined
  const lastFrameUrl = (typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl) || undefined

  if (!isValidFrameUrl(firstFrameUrl, user.id) || !isValidFrameUrl(lastFrameUrl, user.id)) {
    return NextResponse.json({ error: 'Frame URLs must be uploaded via the frame upload endpoint' }, { status: 400 })
  }

  const serviceClient = await createServiceClient()

  // Extract and clamp quantity (route-level concern — not passed to provider)
  const quantity = Math.min(Math.max(Number(safeOptions.quantity ?? 1), 1), 4)

  // Persistent rate limit check — accounts for quantity BEFORE any DB inserts
  const { count } = await checkRateLimit(user.id, serviceClient)
  const remaining = 10 - count
  if (remaining < quantity) {
    return NextResponse.json(
      {
        error: `Generating ${quantity} video${quantity > 1 ? 's' : ''} would exceed the hourly limit. You have ${remaining} slot${remaining !== 1 ? 's' : ''} remaining.`,
      },
      { status: 429 }
    )
  }

  // Build provider options (quantity NOT included — provider receives one call per video)
  const seedanceOpts: SeedanceOptions = {
    ratio: (['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'].includes(safeOptions.ratio as string)
      ? safeOptions.ratio as string
      : '16:9'),
    duration: Math.min(Math.max(Number(safeOptions.duration ?? 5), 4), 12),
    resolution: (['480p', '720p', '1080p'].includes(safeOptions.resolution as string)
      ? safeOptions.resolution as string
      : '720p'),
    generate_audio: typeof safeOptions.generateAudio === 'boolean' ? safeOptions.generateAudio : true,
    watermark: typeof safeOptions.watermark === 'boolean' ? safeOptions.watermark : false,
    firstFrameUrl,
    lastFrameUrl,
  }

  // Strip quantity from DB options — batch-level concern, not per-video (#201)
  const { quantity: _qty, ...dbOptions } = safeOptions

  // Insert-first, submit-second: every external API call has a corresponding DB row.
  // This prevents orphaned tasks on crash and makes rate limiting atomic. (#189)
  const rowIds: string[] = []

  // Phase 1: Insert N pending rows (reserves rate limit slots)
  for (let i = 0; i < quantity; i++) {
    const { data: row, error: insertError } = await serviceClient
      .from('ai_video_generations')
      .insert({
        publisher_id: user.id,
        prompt: prompt.trim(),
        negative_prompt: negativePromptStr?.trim() || null,
        model,
        options: dbOptions,
        status: 'pending',
      })
      .select()
      .single()

    if (insertError || !row) {
      // Mark any already-inserted rows as failed
      if (rowIds.length > 0) {
        await serviceClient
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: 'Batch insert partially failed' })
          .in('id', rowIds)
      }
      return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
    }
    rowIds.push(row.id)
  }

  // Phase 2: Submit to provider, update each row to processing or failed
  for (let i = 0; i < rowIds.length; i++) {
    try {
      const taskId = await submitSeedanceJob(prompt.trim(), seedanceOpts, negativePromptStr)
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'processing', external_task_id: taskId })
        .eq('id', rowIds[i])
    } catch (err) {
      console.error('[ai-videos] model submission error for row', rowIds[i], ':', err)
      await serviceClient
        .from('ai_video_generations')
        .update({ status: 'failed', error_message: 'Failed to submit to model API' })
        .eq('id', rowIds[i])
    }
  }

  return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
}
