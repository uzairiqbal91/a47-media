import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { approvePaperExplainerStills } from '@/lib/reel/process-paper-explainer'

// Approve the paper-explainer contact sheet (H-checkpoint): move an `awaiting_review` reel into
// phase B — generate the Seedance hero clips. Returns 202; the status route drives it to ready.
export const maxDuration = 300

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const { data: reel } = await serviceClient
    .from('ugc_reels')
    .select('status, reel_format')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (!reel) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (reel.reel_format !== 'paper_explainer') {
    return NextResponse.json({ error: 'Not a paper explainer' }, { status: 400 })
  }
  if (reel.status !== 'awaiting_review') {
    return NextResponse.json({ error: 'This reel is not awaiting review', status: reel.status }, { status: 409 })
  }

  after(async () => { await approvePaperExplainerStills(id, user.id, serviceClient) })
  return NextResponse.json({ ok: true }, { status: 202 })
}
