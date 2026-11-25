import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { parseRemovalBody, removalErrorResponse } from '@/lib/background-removal/removal-request'
import { backgroundRemovalEnabled, resolveRemovalSource, startRemoval } from '@/lib/background-removal/removal-service'

export const maxDuration = 120

// POST /api/v1/background-removals — re-price on the server, charge that price, submit to fal.
export async function POST(request: Request) {
  if (!backgroundRemovalEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const denial = await forbidIfExternal(service, user.id, 'own_account')
  if (denial) return denial

  const parsed = parseRemovalBody(await request.json().catch(() => null))
  if (!parsed || parsed.shownCents == null) {
    return NextResponse.json({ error: 'Get a price first' }, { status: 400 })
  }

  try {
    const ref = await resolveRemovalSource(service, user.id, parsed.source)
    const result = await startRemoval(service, user.id, ref, parsed.choice, parsed.shownCents, parsed.removalId)
    if (result.kind === 'price_changed') {
      return NextResponse.json(
        { error: 'The price changed. Check the new price and confirm again.', code: 'price_changed', cents: result.cents },
        { status: 409 },
      )
    }
    if (result.kind === 'insufficient') {
      return NextResponse.json({ error: 'Insufficient credits', required: result.required }, { status: 402 })
    }
    return NextResponse.json({ id: result.id, status: result.status, cents: result.cents }, { status: 202 })
  } catch (error) {
    return removalErrorResponse(error, 'start')
  }
}
