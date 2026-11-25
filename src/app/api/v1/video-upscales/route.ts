import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { parseUpscaleBody, upscaleErrorResponse } from '@/lib/video-upscale/upscale-request'
import { resolveUpscaleSource, startUpscale, videoUpscaleEnabled } from '@/lib/video-upscale/upscale-service'

export const maxDuration = 120

// POST /api/v1/video-upscales — re-quote on the server, charge that price, start the Topaz job.
export async function POST(request: Request) {
  if (!videoUpscaleEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const denial = await forbidIfExternal(service, user.id, 'own_account')
  if (denial) return denial

  const parsed = parseUpscaleBody(await request.json().catch(() => null))
  if (!parsed || parsed.shownCents == null) {
    return NextResponse.json({ error: 'Get a price first' }, { status: 400 })
  }

  try {
    const ref = await resolveUpscaleSource(service, user.id, parsed.source)
    const result = await startUpscale(service, user.id, ref, parsed.target, parsed.shownCents, parsed.choice, parsed.upscaleId)
    if (result.kind === 'price_changed') {
      return NextResponse.json(
        { error: 'The price changed. Check the new price and confirm again.', code: 'price_changed', cents: result.quote.cents },
        { status: 409 },
      )
    }
    if (result.kind === 'insufficient') {
      return NextResponse.json({ error: 'Insufficient credits', required: result.required }, { status: 402 })
    }
    return NextResponse.json({ id: result.id, status: result.status, cents: result.cents }, { status: 202 })
  } catch (error) {
    return upscaleErrorResponse(error, 'start')
  }
}
