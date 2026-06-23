import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateStoryImage, StoryImageError } from '@/lib/story-studio/generate-image'
import { buildReferenceImagePrompt } from '@/lib/ai/story-studio/prompts'
import type { VisualStyle } from '@/types/story-studio'
import { z } from 'zod'

export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const patchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().min(1).max(2000).optional(),
}).refine(b => b.name !== undefined || b.description !== undefined, { message: 'Nothing to update' })

/** Edit name/description (client-editable columns only — image/status are trigger-protected). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid input' }, { status: 400 })

  const { data, error } = await supabase
    .from('story_reference_assets')
    .update(parsed.data)
    .eq('id', id)
    .eq('publisher_id', user.id)
    .select('id, kind, name, description, image_url, status')
    .single()
  if (error || !data) return NextResponse.json({ error: 'Reference not found' }, { status: 404 })
  return NextResponse.json({ reference: data })
}

/** Generate (or regenerate) the reference image — 1 credit. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ownership via RLS client; values re-read server-side (never trust the client)
  const { data: asset } = await supabase
    .from('story_reference_assets')
    .select('id, kind, name, description, status, story_projects(visual_style, aspect_ratio)')
    .eq('id', id)
    .eq('publisher_id', user.id)
    .single()
  if (!asset) return NextResponse.json({ error: 'Reference not found' }, { status: 404 })
  const proj = Array.isArray(asset.story_projects) ? asset.story_projects[0] : asset.story_projects
  const visualStyle = (proj?.visual_style ?? null) as VisualStyle | null
  const aspectRatio = ((proj as { aspect_ratio?: string } | null)?.aspect_ratio ?? '9:16') as '9:16' | '16:9' | '1:1'

  const serviceClient = await createServiceClient()

  // CAS pending|ready|failed → generating (double-click ≠ double-charge)
  const { data: claimed } = await serviceClient
    .from('story_reference_assets')
    .update({ status: 'generating' })
    .eq('id', id)
    .in('status', ['pending', 'ready', 'failed'])
    .select('id')
    .maybeSingle()
  if (!claimed) {
    return NextResponse.json({ error: 'Already generating' }, { status: 409 })
  }

  try {
    const prompt = buildReferenceImagePrompt(asset.kind, asset.name, asset.description, visualStyle)
    const result = await generateStoryImage({
      userId: user.id,
      prompt,
      description: `Story Studio reference: ${asset.name}`,
      aspectRatio,
      supabase,
      serviceClient,
    })
    const { data: updated, error: updateError } = await serviceClient
      .from('story_reference_assets')
      .update({ status: 'ready', image_url: result.imageUrl, storage_path: result.storagePath })
      .eq('id', id)
      .select('id, kind, name, description, image_url, status')
      .single()
    if (updateError || !updated) throw new StoryImageError('Failed to save reference image', 500)

    // Shots that already CONSUMED this reference (have a keyframe/render) are now
    // inconsistent with the new image. Flag them stale + dequeue any queued render
    // so the user is prompted to regenerate; not-yet-keyframed shots will naturally
    // pick up the new reference when they're generated, so they're left alone.
    const { data: linked } = await serviceClient
      .from('story_shot_references')
      .select('shot_id')
      .eq('reference_asset_id', id)
    const shotIds = Array.from(new Set((linked ?? []).map(r => r.shot_id as string)))
    let affectedShots = 0
    if (shotIds.length > 0) {
      const { data: staled } = await serviceClient
        .from('story_shots')
        .update({ stale: true })
        .in('id', shotIds)
        .neq('keyframe_status', 'none')
        .select('id')
      affectedShots = staled?.length ?? 0
      if (affectedShots > 0) {
        await serviceClient
          .from('story_shots')
          .update({ video_status: 'none' })
          .in('id', shotIds)
          .eq('video_status', 'queued')
      }
    }

    return NextResponse.json({ reference: updated, affectedShots })
  } catch (err) {
    await serviceClient.from('story_reference_assets').update({ status: 'failed' }).eq('id', id)
    if (err instanceof StoryImageError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    console.error('[story-studio] reference generation failed:', err)
    return NextResponse.json({ error: 'Generation failed — credit refunded, please retry' }, { status: 502 })
  }
}
