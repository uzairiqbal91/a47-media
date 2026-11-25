import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { parseRemovalBody, removalErrorResponse } from '@/lib/background-removal/removal-request'
import {
  assertRemovalVendorReachable,
  backgroundRemovalEnabled,
  inspectRemovalSource,
  quoteRemovalCents,
  resolveRemovalSource,
} from '@/lib/background-removal/removal-service'
import { quoteUsageLeftCents } from '@/lib/video-upscale/upscale-request'

export const maxDuration = 90

// POST /api/v1/background-removals/quote — checks the photo or video against the limits and
// returns its price in usage cents, plus usage left. Free: nothing is charged or sent to fal.
export async function POST(request: Request) {
  if (!backgroundRemovalEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const denial = await forbidIfExternal(service, user.id, 'own_account')
  if (denial) return denial

  const parsed = parseRemovalBody(await request.json().catch(() => null))
  if (!parsed) return NextResponse.json({ error: 'Wire in a photo or a video' }, { status: 400 })

  try {
    assertRemovalVendorReachable()
    const ref = await resolveRemovalSource(service, user.id, parsed.source)
    const [source, usageLeftCents] = await Promise.all([
      inspectRemovalSource(service, ref),
      quoteUsageLeftCents(service, user.id),
    ])
    return NextResponse.json({
      cents: quoteRemovalCents(ref.kind, parsed.choice.quality, source),
      kind: ref.kind,
      quality: parsed.choice.quality,
      subject: parsed.choice.subject,
      width: source.width,
      height: source.height,
      durationSec: source.durationSec,
      frameRate: source.frameRate,
      usageLeftCents,
    })
  } catch (error) {
    return removalErrorResponse(error, 'quote')
  }
}
