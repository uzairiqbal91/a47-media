import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { CreatorSocialError, loadCreatorVideoSource } from '@/lib/social/creator-video-social'
import { CreatorVideoCropError, cropCreatorVideo } from '@/lib/social/creator-video-crop'

export const runtime = 'nodejs'
export const maxDuration = 300

/** CPU crop of the caller's finished media. No AI generation and no usage debit. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isCreatorSocialPostingEnabled()) return NextResponse.json({ error: 'Video posting is not enabled yet.' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const service = await createServiceClient()
  const denied = await forbidIfExternal(service, user.id)
  if (denied) return denied
  try {
    const { id } = await params
    const source = await loadCreatorVideoSource(service, id, user.id)
    const vertical = await cropCreatorVideo(service, source)
    // A partial upsert preserves the current caption, cover and destination settings.
    const { error } = await service.from('creator_video_social_drafts')
      .upsert({ generation_id: id, publisher_id: user.id, vertical_path: vertical.vertical_path }, { onConflict: 'generation_id' })
    if (error) {
      // A delete can finish while the CPU crop is running. Do not leave a derivative orphan.
      if (error.code === '23503') {
        await service.storage.from('ai_videos').remove([vertical.vertical_path])
        return NextResponse.json({ error: 'This video was deleted while its vertical version was being made.' }, { status: 404 })
      }
      return NextResponse.json({ error: 'The vertical video was made, but its draft could not be saved. Please try again.' }, { status: 503 })
    }
    return NextResponse.json(vertical)
  } catch (error) {
    if (error instanceof CreatorSocialError || error instanceof CreatorVideoCropError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error('[creator-social-crop] failed:', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ error: 'The vertical video could not be made. Please try again.' }, { status: 503 })
  }
}
