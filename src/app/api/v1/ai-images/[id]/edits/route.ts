import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import {
  seedreamBoundingBoxSelectionSchema,
  seedreamEditSelectionSchema,
} from '@/lib/content/carousel-seedream-edit'
import { listAiImageSeedreamEdits, queueAiImageSeedreamEdit } from '@/lib/ai/seedream-image-edit-jobs'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { ACCESS_CHECK_UNAVAILABLE_MESSAGE, checkGuestGeneration } from '@/lib/workspace/guest-own-account'
import { SEEDREAM_EDIT_CENTS } from '@/lib/usage/prices'

const bodySchema = z.object({
  instruction: z.string().trim().min(3).max(1_000),
  selection: seedreamEditSelectionSchema,
  protectedAreas: z.array(seedreamBoundingBoxSelectionSchema).max(5).optional(),
  requestKey: z.string().uuid(),
}).strict()

type AuthenticatedSource =
  | { response: NextResponse }
  | {
    user: { id: string }
    service: Awaited<ReturnType<typeof createServiceClient>>
    source: { id: string; status: string; image_url: string | null }
  }

async function authenticatedSource(id: string): Promise<AuthenticatedSource> {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const service = await createServiceClient()
  const { data: source, error } = await service.from('ai_image_generations')
    .select('id,status,image_url')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) return { response: NextResponse.json({ error: 'Failed to read source image' }, { status: 500 }) }
  if (!source) return { response: NextResponse.json({ error: 'Source image not found' }, { status: 404 }) }
  return { user, service, source }
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const auth = await authenticatedSource(id)
  if ('response' in auth) return auth.response
  try {
    const edits = await listAiImageSeedreamEdits(auth.service, id, auth.user.id)
    return NextResponse.json({ edit: edits[0] ?? null, edits })
  } catch {
    return NextResponse.json({ error: 'Could not read saved edits' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid edit request' }, { status: 400 })
  }
  const auth = await authenticatedSource(id)
  if ('response' in auth) return auth.response
  const externalDenial = await forbidIfExternal(auth.service, auth.user.id, 'own_account')
  if (externalDenial) return externalDenial
  const guestDenial = guestCheckResponse(await checkGuestGeneration(auth.service, auth.user.id, 'ai_image_generations', id))
  if (guestDenial) return guestDenial
  if (auth.source.status !== 'completed' || !auth.source.image_url) {
    return NextResponse.json({ error: 'Only a completed image can be edited' }, { status: 422 })
  }
  try {
    const edit = await queueAiImageSeedreamEdit({
      client: auth.service,
      publisherId: auth.user.id,
      sourceImageGenerationId: id,
      instruction: parsed.data.instruction,
      selection: parsed.data.selection,
      protectedAreas: parsed.data.protectedAreas ?? [],
      requestKey: parsed.data.requestKey,
    })
    return NextResponse.json({ edit, reservedCredits: SEEDREAM_EDIT_CENTS }, { status: 202 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Image edit failed'
    const normalized = message.toLowerCase()
    let status = 422
    if (normalized.includes('insufficient')) {
      status = 402
    } else if (normalized.includes('already active')) {
      status = 409
    } else if (message === ACCESS_CHECK_UNAVAILABLE_MESSAGE) {
      status = 503
    }
    return NextResponse.json(
      { error: message },
      { status },
    )
  }
}
