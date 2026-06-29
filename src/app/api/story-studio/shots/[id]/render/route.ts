import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { submitShotRender } from '@/lib/story-studio/submit-shot-render'
import { isStoryRenderModel } from '@/lib/story-studio/model-routing'

// 300s (platform max): a shot render auto-generates its motion board first
// (GPT Image 2, ~2–3 min) BEFORE the provider submit, so 120s timed out mid-board
// and orphaned the shot in `rendering`. Matches the keyframe routes' 300s budget.
export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Submit one shot for rendering (interactive path). Auth + UUID guard here; the
 * actual submit (concurrency budget, CAS claim, charge, provider hand-off) lives
 * in submitShotRender(), shared with the queue-drain cron so a closed tab never
 * strands queued shots.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // optional model override ({ model }); ignored if absent/invalid → auto-route
  const body = await req.json().catch(() => null)
  const modelOverride = isStoryRenderModel(body?.model) ? body.model : null

  const serviceClient = await createServiceClient()
  const result = await submitShotRender(serviceClient, user.id, id, modelOverride)
  return NextResponse.json(result.body, { status: result.status })
}
