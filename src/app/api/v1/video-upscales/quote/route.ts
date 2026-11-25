import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { parseUpscaleBody, quoteUsageLeftCents, upscaleErrorResponse } from '@/lib/video-upscale/upscale-request'
import {
  inspectUpscaleSource,
  quoteUpscale,
  resolveUpscaleSource,
  videoUpscaleEnabled,
} from '@/lib/video-upscale/upscale-service'

export const maxDuration = 90

// POST /api/v1/video-upscales/quote — free Topaz quote, priced in usage cents, plus usage left.
export async function POST(request: Request) {
  if (!videoUpscaleEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const denial = await forbidIfExternal(service, user.id, 'own_account')
  if (denial) return denial

  const parsed = parseUpscaleBody(await request.json().catch(() => null))
  if (!parsed) return NextResponse.json({ error: 'Pick a video and 1080p or 4K' }, { status: 400 })

  try {
    const ref = await resolveUpscaleSource(service, user.id, parsed.source)
    const source = await inspectUpscaleSource(service, ref.storagePath)
    const [quote, usageLeftCents] = await Promise.all([
      quoteUpscale(source, parsed.target, undefined, parsed.choice),
      quoteUsageLeftCents(service, user.id),
    ])
    return NextResponse.json({
      cents: quote.cents,
      target: quote.target,
      modelId: quote.modelId,
      durationSec: quote.durationSec,
      source: quote.source,
      output: quote.output,
      etaSeconds: quote.etaSeconds,
      usageLeftCents,
    })
  } catch (error) {
    return upscaleErrorResponse(error, 'quote')
  }
}
