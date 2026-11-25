import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { SEEDREAM_LAYER_SIZES } from '@/lib/ai/seedream-layer-decomposition'
import {
  listSeedreamLayerJobs,
  queueSeedreamLayerJob,
  SEEDREAM_LAYER_MAX_RESERVED_CREDITS,
  type SeedreamLayerJobSize,
} from '@/lib/ai/seedream-layer-jobs'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestGeneration, checkGuestPictureSource } from '@/lib/workspace/guest-own-account'
import { formatUsageDollars } from '@/lib/usage/prices'
import { namesForeignObject } from '@/lib/storage/owned-media-url'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: source, error: sourceError } = await service
    .from('ai_image_generations')
    .select('id')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (sourceError) return NextResponse.json({ error: 'Failed to read source image' }, { status: 500 })
  if (!source) return NextResponse.json({ error: 'Source image not found' }, { status: 404 })

  try {
    const decompositions = await listSeedreamLayerJobs(service, {
      sourceKind: 'ai_image',
      sourceImageGenerationId: id,
    })
    return NextResponse.json({
      decomposition: decompositions[0] ?? null,
      decompositions,
    })
  } catch {
    return NextResponse.json({ error: 'Failed to read saved layers' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    const body = await request.json().catch(() => ({})) as {
      prompt?: unknown
      size?: unknown
      requestKey?: unknown
    }
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
    const size = typeof body.size === 'string' ? body.size : 'auto'
    if (prompt.length > 4000) return NextResponse.json({ error: 'Instruction is too long' }, { status: 400 })
    if (!(SEEDREAM_LAYER_SIZES as readonly string[]).includes(size)) {
      return NextResponse.json({ error: 'Invalid decomposition size' }, { status: 400 })
    }
    const requestKey = typeof body.requestKey === 'string' ? body.requestKey.trim() : ''
    if (!/^[0-9a-f-]{36}$/i.test(requestKey)) {
      return NextResponse.json({ error: 'Invalid decomposition request key' }, { status: 400 })
    }

    const { data: source, error: sourceError } = await supabase
      .from('ai_image_generations')
      .select('id,publisher_id,status,image_url,deleted_at')
      .eq('id', id)
      .eq('publisher_id', user.id)
      .is('deleted_at', null)
      .maybeSingle()
    if (sourceError) return NextResponse.json({ error: 'Failed to read source image' }, { status: 500 })
    // ENG-2367: `image_url` is the owner's to edit and the server signs what it names, so it must be their own file.
    if (!source || source.status !== 'completed' || !source.image_url || namesForeignObject(source.image_url, user.id)) {
      return NextResponse.json({ error: 'Completed source image not found' }, { status: 404 })
    }

    const service = await createServiceClient()
    // ENG-2365: a guest splits only their own picture, from a file in their own folder.
    const guestDenial = guestCheckResponse(await checkGuestGeneration(service, user.id, 'ai_image_generations', source.id))
      ?? guestCheckResponse(await checkGuestPictureSource(service, user.id, source.image_url))
    if (guestDenial) return guestDenial
    try {
      const job = await queueSeedreamLayerJob(service, {
        publisherId: user.id,
        sourceKind: 'ai_image',
        sourceImageGenerationId: source.id,
        sourceImageUrl: source.image_url,
        prompt,
        size: size as SeedreamLayerJobSize,
        requestKey,
      })
      return NextResponse.json({
        decomposition: job,
        reservedCredits: SEEDREAM_LAYER_MAX_RESERVED_CREDITS,
      }, { status: 202 })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const insufficient = message.toLowerCase().includes('insufficient')
      return NextResponse.json({
        error: insufficient
          ? `You need ${formatUsageDollars(SEEDREAM_LAYER_MAX_RESERVED_CREDITS)} of usage left to start decomposition`
          : 'Failed to queue layer decomposition',
      }, { status: insufficient ? 402 : 500 })
    }
  } catch (error) {
    console.error('[Layer decomposition] Queue error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
