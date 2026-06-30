import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { beatSheetSchema, ensureBeatIds, MAX_EPISODE_SECONDS, WIZARD_STEPS } from '@/types/story-studio'
import { restaleEpisode } from '@/lib/story-studio/restale-episode'
import { z } from 'zod'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Canvas node positions: { nodeKey: {x,y} }. Capped to bound the episode row
// (it's on the hot poll path); ~50 nodes max in an episode, allow headroom.
const positionsSchema = z.record(z.string().max(80), z.object({ x: z.number(), y: z.number() }))
const MAX_POSITION_KEYS = 200

const patchSchema = z.object({
  beatSheet: beatSheetSchema.optional(),
  currentStep: z.enum(WIZARD_STEPS).optional(),
  positions: positionsSchema.optional(),
}).refine(
  b => b.beatSheet !== undefined || b.currentStep !== undefined || b.positions !== undefined,
  { message: 'Nothing to update' },
)

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 })
  }

  const update: Record<string, unknown> = {}
  if (parsed.data.beatSheet) {
    const totalSec = parsed.data.beatSheet.beats.reduce((s, b) => s + b.durationSec, 0)
    if (totalSec > MAX_EPISODE_SECONDS) {
      return NextResponse.json(
        { error: `Total beat duration ${totalSec}s exceeds the ${MAX_EPISODE_SECONDS}s episode cap` },
        { status: 400 }
      )
    }
    update.beat_sheet = ensureBeatIds(parsed.data.beatSheet)
  }
  if (parsed.data.currentStep) update.current_step = parsed.data.currentStep
  if (parsed.data.positions) {
    if (Object.keys(parsed.data.positions).length > MAX_POSITION_KEYS) {
      return NextResponse.json({ error: 'Too many node positions' }, { status: 400 })
    }
    update.positions = parsed.data.positions
  }

  const { data, error } = await supabase
    .from('story_episodes')
    .update(update)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id, current_step, beat_sheet, updated_at')
    .single()
  if (error || !data) return NextResponse.json({ error: 'Episode not found' }, { status: 404 })

  // Coarse staleness (B5): re-approving an edited beat sheet marks everything
  // downstream stale — never deletes, never refunds. Queued shots are dequeued
  // so outdated content can't spend credits; rendering shots finish as-is.
  // (Narration is intentionally NOT reset here — a manual beat edit doesn't rewrite
  // the spoken scripts; only a brief re-shape via POST /beats resets narration.)
  let staled = { scenes: 0, shots: 0 }
  if (parsed.data.beatSheet) {
    const serviceClient = await createServiceClient()
    const counts = await restaleEpisode(serviceClient, id)
    staled = { scenes: counts.scenes, shots: counts.shots }
  }

  return NextResponse.json({ episode: data, staled })
}
