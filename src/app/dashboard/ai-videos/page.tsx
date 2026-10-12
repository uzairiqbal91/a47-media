import { redirect } from 'next/navigation'
import { loadSavedRecreation } from '@/lib/dashboard/saved-recreation-server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { AiVideoStudio, type VideoGalleryPayload } from '@/components/ai-videos/AiVideoStudio'
import { CreationModeNav } from '@/components/creation/CreationModeNav'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { mergeAiVideoMetadata, type AiVideoMetadataRow } from '@/lib/ai/ai-video-metadata'
import { withPortraitReferencePreviews } from '@/lib/ai/byteplus-library'
import { withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = {
  title: 'AI Videos | A47 Media Workbench',
}

async function loadVideoGallery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: { id: string },
): Promise<VideoGalleryPayload> {
  const PAGE_SIZE = 50
  const { data: videos, count: totalCount } = await supabase
    .from('ai_video_generations')
    .select('*', { count: 'exact' })
    .eq('publisher_id', user.id)
    .is('source', null) // Story Studio clips live in their own project view
    .neq('status', 'failed')
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE)

  let videoRows = (videos ?? []) as AiVideoGeneration[]
  const service = await createServiceClient()
  videoRows = await withStudioVideoPlayback(service, user, videoRows)
  videoRows = await withPortraitReferencePreviews(service, videoRows)
  const videoIds = videoRows.map(video => video.id)
  const { data: metadataRows } = videoIds.length
    ? await (supabase.from('media_asset_metadata' as never) as any)
      .select('generation_id,display_name,is_favorite')
      .eq('publisher_id', user.id)
      .eq('media_type', 'video')
      .in('generation_id', videoIds)
    : { data: [] }

  return {
    videos: mergeAiVideoMetadata(videoRows, (metadataRows ?? []) as AiVideoMetadataRow[]),
    hasMore: (totalCount ?? 0) > PAGE_SIZE,
    totalCount: totalCount ?? 0,
  }
}

export default async function AiVideosPage({ searchParams }: { searchParams?: Promise<{ recreate?: string }> } = {}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { recreation, error: recreationError } = await loadSavedRecreation(supabase, user, 'video', (await searchParams)?.recreate)

  const galleryPromise = loadVideoGallery(supabase, user)
  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

  // Creator New Direction (ENG-871/874): server-only flag; off on staging and production unless set.
  const newDirection = isCreatorNewDirectionEnabled()
  return (
    <div className={newDirection
      ? 'theme-creator theme-a47 flex h-full min-h-0 flex-col'
      : 'lg:flex lg:h-full lg:min-h-0 lg:flex-col'}>
      {newDirection ? <div className="bg-card lg:hidden"><CreationModeNav /></div> : <CreationModeNav />}
      {recreationError && <p role="alert" className="p-4 text-sm text-destructive">{recreationError}</p>}
      <AiVideoStudio
        autoRouterEnabled={process.env.AI_VIDEO_AUTO_ROUTER_ENABLED === 'true'}
        galleryPromise={galleryPromise}
        initialRecreation={recreation?.kind === 'video' ? recreation : undefined}
        maxConcurrent={maxConcurrent}
        {...(newDirection ? { newDirection } : {})}
      />
    </div>
  )
}
