import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { quoteUsageLeftCents } from '@/lib/video-upscale/upscale-request'
import { parseReframeBody, reframeErrorResponse } from '@/lib/video-reframe/reframe-request'
import {
  cropRunsLeft,
  inspectReframeSource,
  quoteReframe,
  resolveReframeSource,
  smartCropEnabled,
  sourcePoster,
  videoReframeEnabled,
} from '@/lib/video-reframe/reframe-service'

export const maxDuration = 90

// POST /api/v1/video-reframes/quote — the price (free for crop), sizes, the AI fill prompt and a still.
export async function POST(request: Request) {
  if (!videoReframeEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const denial = await forbidIfExternal(service, user.id, 'own_account')
  if (denial) return denial

  const parsed = parseReframeBody(await request.json().catch(() => null))
  if (!parsed) return NextResponse.json({ error: 'Pick a video, a mode and a shape' }, { status: 400 })
  if (parsed.choice.mode === 'crop_follow' && !smartCropEnabled()) {
    return NextResponse.json({ error: 'Smart crop is not available yet' }, { status: 404 })
  }

  try {
    const ref = await resolveReframeSource(service, user.id, parsed.source)
    const source = await inspectReframeSource(service, ref.storagePath)
    const [quote, usageLeftCents, poster, runsLeft] = await Promise.all([
      quoteReframe(source, parsed.choice, { publisherId: user.id }),
      parsed.choice.mode === 'ai_fill' ? quoteUsageLeftCents(service, user.id) : Promise.resolve(null),
      sourcePoster(source),
      parsed.choice.mode === 'crop_follow' ? cropRunsLeft(service, user.id) : Promise.resolve(null),
    ])
    return NextResponse.json({ ...quote, cropRunsLeft: runsLeft, usageLeftCents, poster })
  } catch (error) {
    return reframeErrorResponse(error, 'quote')
  }
}
