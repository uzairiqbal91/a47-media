import { NextResponse, after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { drainPendingJobs } from '@/lib/ai/drain-pending-jobs'
import {
  calculateSeedance25ReservationCredits,
  SEEDANCE_25_1080P_POLICY_VERSION,
  type Seedance25InputTier,
} from '@/lib/ai/seedance-2-5-pricing'
import { referenceVideoHoldSeconds, seedanceChargedSeconds, seedanceDraftPromoteOpen } from '@/lib/ai/seedance-draft'
import { HELD_USAGE_CENTS_OPTION } from '@/lib/ai/seedance-charge-note'

const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'
const LIVE_FINAL_STATUSES = ['pending', 'processing', 'downloading', 'completed']

function isTier(value: unknown): value is Seedance25InputTier {
  return value === 'with-reference-video' || value === 'without-reference-video'
}

// GET /api/ai-videos/[id]/promote — the 1080p of this take, wherever it was started (ENG-1453).
// A preview answers with its live 1080p, if any. A 1080p answers with itself and its preview.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const capabilityDenial = await forbidIfExternal(serviceClient, user.id, 'own_account')
  if (capabilityDenial) return capabilityDenial

  const { data: row } = await serviceClient
    .from('ai_video_generations')
    .select('id, model, status, seedance_draft_role, parent_video_id')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (!row) return NextResponse.json({ error: 'Video not found' }, { status: 404 })

  if (row.model === 'seedance-2-5' && row.seedance_draft_role === 'final' && typeof row.parent_video_id === 'string') {
    return NextResponse.json({ previewId: row.parent_video_id, final: { id: row.id, status: row.status } })
  }
  if (row.model !== 'seedance-2-5' || row.seedance_draft_role !== 'preview') {
    return NextResponse.json({ previewId: null, final: null })
  }

  const { data: final } = await serviceClient
    .from('ai_video_generations')
    .select('id, status')
    .eq('parent_video_id', row.id)
    .eq('publisher_id', user.id)
    .eq('seedance_draft_role', 'final')
    .in('status', LIVE_FINAL_STATUSES)
    .limit(1)
    .maybeSingle()
  return NextResponse.json({ previewId: row.id, final: final ? { id: final.id, status: final.status } : null })
}

// POST /api/ai-videos/[id]/promote — 1080p of one Seedance 2.5 preview, same take.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id, 'own_account')
    if (capabilityDenial) return capabilityDenial
  }

  const serviceClient = await createServiceClient()
  const guestDenial = guestCheckResponse(await checkGuestGeneration(serviceClient, user.id, 'ai_video_generations', id))
  if (guestDenial) return guestDenial
  const { data: parent } = await serviceClient
    .from('ai_video_generations')
    .select('id, publisher_id, prompt, negative_prompt, model, options, status, external_task_id, credit_cost, created_at, duration_sec, billing_input_tier, seedance_draft_role, account_index')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()

  if (!parent) return NextResponse.json({ error: 'Video not found' }, { status: 404 })
  if (parent.model !== 'seedance-2-5' || parent.seedance_draft_role !== 'preview') {
    return NextResponse.json({ error: 'Only a Seedance 2.5 preview can be made 1080p' }, { status: 400 })
  }
  if (parent.status !== 'completed') {
    return NextResponse.json({ error: 'Wait until the preview finishes' }, { status: 409 })
  }
  if (!parent.external_task_id) {
    return NextResponse.json({ error: 'This preview has no BytePlus task to promote' }, { status: 409 })
  }
  if (!seedanceDraftPromoteOpen(parent.created_at)) {
    return NextResponse.json({ error: 'This preview is older than 7 days and can no longer be made 1080p' }, { status: 410 })
  }
  if (!isTier(parent.billing_input_tier)) {
    return NextResponse.json({ error: 'This preview is missing its billing record' }, { status: 409 })
  }

  const { data: existing } = await serviceClient
    .from('ai_video_generations')
    .select('id, status')
    .eq('parent_video_id', parent.id)
    .eq('seedance_draft_role', 'final')
    .in('status', LIVE_FINAL_STATUSES)
    .limit(1)
    .maybeSingle()
  if (existing) {
    return NextResponse.json({ id: existing.id, status: existing.status, already: true })
  }

  const options = parent.options && typeof parent.options === 'object' && !Array.isArray(parent.options)
    ? parent.options as Record<string, unknown>
    : {}
  const duration = seedanceChargedSeconds(parent.duration_sec, options)
  const creditCost = calculateSeedance25ReservationCredits(
    duration,
    parent.billing_input_tier,
    referenceVideoHoldSeconds(options),
    '1080p',
  )
  if (creditCost <= 0) {
    return NextResponse.json({ error: 'Could not price the 1080p video' }, { status: 500 })
  }

  const { data: mediaRequest, error: mediaRequestError } = await serviceClient
    .from('media_generation_requests')
    .insert({
      publisher_id: user.id,
      kind: 'video',
      prompt: parent.prompt,
      negative_prompt: parent.negative_prompt,
      settings: {
        model: 'seedance-2-5',
        resolution: '1080p',
        duration,
        seedanceDraftRole: 'final',
        parentVideoId: parent.id,
      },
    })
    .select('id')
    .single()
  if (mediaRequestError || !mediaRequest) {
    console.error('[ai-videos] promote request record failed:', mediaRequestError)
    return NextResponse.json({ error: 'Failed to prepare the 1080p video' }, { status: 500 })
  }

  const { error: deductErr } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: user.id,
    p_amount: creditCost,
    p_description: `Seedance 2.5 1080p — ${duration}s — ${creditCost} cents of usage`,
    p_media_request_id: mediaRequest.id,
  })
  if (deductErr) {
    if (deductErr.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json({ error: 'Insufficient credits', required: creditCost }, { status: 402 })
    }
    console.error('[ai-videos] promote deduct failed:', deductErr.message)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }

  const { data: inserted, error: insertError } = await serviceClient
    .from('ai_video_generations')
    .insert({
      publisher_id: user.id,
      prompt: parent.prompt,
      negative_prompt: parent.negative_prompt,
      model: 'seedance-2-5',
      provider: 'byteplus',
      // Display only. The queue sends the preview task id, not this prompt or these options.
      options: {
        resolution: '1080p',
        duration,
        ...(typeof options.ratio === 'string' && { ratio: options.ratio }),
        generate_audio: options.generate_audio !== false,
        watermark: false,
        // Settlement rewrites credit_cost. Keep the hold so the ready note can show what came back.
        [HELD_USAGE_CENTS_OPTION]: creditCost,
      },
      status: 'pending',
      credit_cost: creditCost,
      media_request_id: mediaRequest.id,
      parent_video_id: parent.id,
      seedance_draft_role: 'final',
      seedance_draft_task_id: parent.external_task_id,
      // BytePlus keeps a draft on the account that made it. A preview with no account ran on the first key.
      account_index: typeof parent.account_index === 'number' ? parent.account_index : 0,
      billing_input_tier: parent.billing_input_tier,
      billing_policy_version: SEEDANCE_25_1080P_POLICY_VERSION,
      usage_reconciliation_status: 'pending',
      duration_sec: duration,
    })
    .select('id, status')
    .single()

  if (insertError || !inserted) {
    const { error: refundErr } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: user.id,
      p_amount: creditCost,
      p_description: `Seedance 2.5 1080p refund — could not start — ${creditCost} cents`,
      p_media_request_id: mediaRequest.id,
    })
    if (refundErr) console.error('[ai-videos] promote refund failed:', refundErr)
    if (insertError?.code === '23505') {
      const { data: winner } = await serviceClient
        .from('ai_video_generations')
        .select('id, status')
        .eq('parent_video_id', parent.id)
        .eq('seedance_draft_role', 'final')
        .in('status', LIVE_FINAL_STATUSES)
        .limit(1)
        .maybeSingle()
      if (winner) return NextResponse.json({ id: winner.id, status: winner.status, already: true })
    }
    console.error('[ai-videos] promote insert failed:', insertError)
    return NextResponse.json({ error: 'Could not start the 1080p video' }, { status: 500 })
  }

  // ENG-1351: the send runs after the response. A fire-and-forget promise was cut off once the
  // response went out, and only the production cron or a page watching the row would retry it.
  after(() =>
    drainPendingJobs(serviceClient).catch(err =>
      console.error('[ai-videos] promote drain failed:', err)
    ),
  )
  return NextResponse.json({ id: inserted.id, status: inserted.status, credits: creditCost }, { status: 202 })
}
