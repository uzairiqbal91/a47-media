import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { submitSeedanceJob, submitWanJob } from '@/lib/ai/ai-video-providers'
import { AI_VIDEO_MODELS, isValidModelId, type ModelId } from '@/lib/ai/ai-video-models'

// Allow up to 60s for external API submission (Seedance/Wan submit can take up to 30s)
export const maxDuration = 60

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
  return { allowed: (count ?? 0) < 10, count: count ?? 0 }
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
  if (negativePrompt !== undefined && negativePrompt !== null) {
    if (typeof negativePrompt !== 'string' || negativePrompt.length > 500) {
      return NextResponse.json({ error: 'Negative prompt exceeds 500 characters' }, { status: 400 })
    }
  }
  if (!model || typeof model !== 'string' || !isValidModelId(model)) {
    return NextResponse.json({ error: 'Invalid model — must be seedance-1-5 or wan-2-6-t2v' }, { status: 400 })
  }

  // Whitelist expected option keys per model — reject unknown keys, use defaults for missing
  const rawOptions = (options && typeof options === 'object' && !Array.isArray(options))
    ? (options as Record<string, unknown>)
    : {}
  const modelSchema = AI_VIDEO_MODELS[model as ModelId].options
  const safeOptions: Record<string, unknown> = {}
  for (const [key, def] of Object.entries(modelSchema)) {
    safeOptions[key] = key in rawOptions ? rawOptions[key] : def.default
  }

  const serviceClient = await createServiceClient()

  // Persistent rate limit check (uses composite index)
  const { allowed, count } = await checkRateLimit(user.id, serviceClient)
  if (!allowed) {
    return NextResponse.json(
      { error: `Hourly generation limit reached (${count}/10). Try again in a bit.` },
      { status: 429 }
    )
  }

  // Create DB row immediately (status: pending)
  const { data: row, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert({
      publisher_id: user.id,
      prompt: prompt.trim(),
      negative_prompt: (negativePrompt as string | undefined)?.trim() || null,
      model,
      options: safeOptions,
      status: 'pending',
    })
    .select()
    .single()

  if (insertError || !row) {
    return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
  }

  // Submit to model API — must await to get the task ID
  try {
    let externalTaskId: string

    if (model === 'seedance-1-5') {
      const seedanceOpts = {
        ratio: (safeOptions.ratio as string) ?? '16:9',
        duration: (safeOptions.duration as number) ?? 5,
        generate_audio: (safeOptions.generateAudio as boolean) ?? true,
        watermark: (safeOptions.watermark as boolean) ?? false,
      }
      externalTaskId = await submitSeedanceJob(
        prompt.trim(),
        seedanceOpts,
        (negativePrompt as string | undefined) || null
      )
    } else {
      const wanOpts = {
        size: (safeOptions.size as string) ?? '1280*720',
        duration: (safeOptions.duration as number) ?? 5,
        prompt_extend: (safeOptions.promptExtend as boolean) ?? true,
        watermark: (safeOptions.watermark as boolean) ?? false,
      }
      externalTaskId = await submitWanJob(
        prompt.trim(),
        wanOpts,
        (negativePrompt as string | undefined) || null
      )
    }

    await serviceClient
      .from('ai_video_generations')
      .update({ status: 'processing', external_task_id: externalTaskId })
      .eq('id', row.id)

    return NextResponse.json({ id: row.id, status: 'processing' }, { status: 202 })
  } catch (err) {
    console.error('[ai-videos] model submission error:', err)
    // Always write a terminal status — never leave rows stuck in 'pending'
    await serviceClient
      .from('ai_video_generations')
      .update({
        status: 'failed',
        error_message: err instanceof Error ? err.message : 'Submission failed',
      })
      .eq('id', row.id)

    return NextResponse.json({ error: 'Failed to submit to model API' }, { status: 502 })
  }
}
