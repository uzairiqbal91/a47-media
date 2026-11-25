import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { parseReframeBody, reframeErrorResponse } from '@/lib/video-reframe/reframe-request'
import { resolveReframeSource, smartCropEnabled, startReframe, videoReframeEnabled } from '@/lib/video-reframe/reframe-service'

// A crop runs inside the request: probe, a subject look, one ffmpeg pass over ≤10 s.
export const maxDuration = 300

// POST /api/v1/video-reframes — crop and follow (free, finished here) or AI fill (re-priced, charged, sent to fal).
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
  if (parsed.choice.mode === 'ai_fill' && !parsed.shownCents) {
    return NextResponse.json({ error: 'Get a price first' }, { status: 400 })
  }

  try {
    const ref = await resolveReframeSource(service, user.id, parsed.source)
    const result = await startReframe(service, user.id, ref, parsed.choice, parsed.shownCents ?? 0, parsed.reframeId)
    if (result.kind === 'price_changed') {
      return NextResponse.json(
        { error: 'The price changed. Check the new price and confirm again.', code: 'price_changed', cents: result.quote.cents },
        { status: 409 },
      )
    }
    if (result.kind === 'insufficient') {
      return NextResponse.json({ error: 'Insufficient credits', required: result.required }, { status: 402 })
    }
    if (result.kind === 'cap_reached') {
      return NextResponse.json(
        { error: `You have used today's ${result.limit} free crops. They reset at midnight UTC.`, code: 'cap_reached' },
        { status: 429 },
      )
    }
    if (result.kind === 'completed') {
      return NextResponse.json({ id: result.id, status: 'completed', resultGenerationId: result.generationId, cents: 0 }, { status: 201 })
    }
    return NextResponse.json({ id: result.id, status: result.status, cents: result.cents }, { status: 202 })
  } catch (error) {
    return reframeErrorResponse(error, 'start')
  }
}
