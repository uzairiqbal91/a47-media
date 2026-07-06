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
    .select('id, reel_spec, broll_generation_ids, product_image_url, status')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .maybeSingle()
  if (!reel) return NextResponse.json({ error: 'Not found' }, { status: 404 })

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
      // Swap the new clip id into place; the reel goes back to generating_assets so the poll
      // re-flips it to ready once the fresh clip completes.
      const ids = Array.isArray(reel.broll_generation_ids) ? [...reel.broll_generation_ids] : []
      ids[position] = newId
      await serviceClient
        .from('ugc_reels')
        .update({ broll_generation_ids: ids, status: 'generating_assets', completed_at: null })
        .eq('id', id)
    } catch (err) {
      console.error('[reels/rerender-broll] failed:', err instanceof Error ? err.message : err)
    }
  })

  return NextResponse.json({ ok: true }, { status: 202 })
}
