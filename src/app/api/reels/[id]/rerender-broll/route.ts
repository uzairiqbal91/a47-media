import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { regenerateReelBrollClip } from '@/lib/ai/reel/generate-broll'
import type { ReelSpec } from '@/lib/ai/reel/reel-models'

// Re-render ONE failed b-roll clip (e.g. a face-rejected clip showing as a held frame).
// Regenerates the position-th b-roll segment via the credit-safe per-clip path, then swaps the
// new id into broll_generation_ids so the progressive preview picks it up. Runs in the
// background (after()) so the request returns fast.
export const maxDuration = 300

const bodySchema = z.object({
  // 0-based slot position = index among the reel's b-roll segments (matches the preview order).
  position: z.number().int().min(0),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const { position } = parsed.data

  const serviceClient = await createServiceClient()
  const { data: reel } = await serviceClient
    .from('ugc_reels')
    .select('id, reel_format, reel_spec, broll_generation_ids, product_image_url, status')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (!reel) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // Paper-explainer reels store a PaperCutSheet (cuts, not segments) and render Seedance clips
  // through their own path — casting their spec as ReelSpec below would crash on `.segments`.
  if (reel.reel_format === 'paper_explainer') {
    return NextResponse.json({ error: 'Re-render is not supported for paper explainers' }, { status: 400 })
  }

  const spec = reel.reel_spec as ReelSpec | null
  const brollCount = spec?.segments.filter((s) => s.kind === 'broll').length ?? 0
  if (!spec || position >= brollCount) {
    return NextResponse.json({ error: 'No such b-roll clip' }, { status: 400 })
  }

  after(async () => {
    try {
      const newId = await regenerateReelBrollClip({
        reelSpec: spec,
        brollSegmentIndex: position,
        publisherId: user.id,
        productImageUrl: reel.product_image_url ?? undefined,
        serviceClient,
      })
      // Re-read broll_generation_ids immediately before writing (never trust the request-time
      // snapshot) so a concurrent re-render on another slot isn't clobbered. Pad to the b-roll
      // segment count so `ids[position] = newId` can never create a sparse hole (a NULL element
      // would read back as a permanently-pending clip). Slots stay 1:1 with b-roll segments.
      const { data: fresh } = await serviceClient
        .from('ugc_reels')
        .select('broll_generation_ids')
        .eq('id', id)
        .maybeSingle()
      const current = Array.isArray(fresh?.broll_generation_ids) ? [...fresh.broll_generation_ids] : []
      while (current.length < brollCount) current.push(null)
      current[position] = newId
      await serviceClient
        .from('ugc_reels')
        .update({ broll_generation_ids: current, status: 'generating_assets', completed_at: null })
        .eq('id', id)
    } catch (err) {
      console.error('[reels/rerender-broll] failed:', err instanceof Error ? err.message : err)
    }
  })

  return NextResponse.json({ ok: true }, { status: 202 })
}
