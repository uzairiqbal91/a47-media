import { redirect } from 'next/navigation'
import { loadSavedRecreation } from '@/lib/dashboard/saved-recreation-server'
import { createClient, createServiceClient, getRequestUser } from '@/lib/supabase/server'
import { AiImageStudio } from '@/components/ai-images/AiImageStudio'
import { CreationModeNav } from '@/components/creation/CreationModeNav'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import { mergeAiImageMetadata, type AiImageMetadataRow } from '@/lib/ai/ai-image-metadata'
import { withStudioImagePlayback } from '@/lib/storage/studio-signed-playback'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = {
  title: 'AI Images | A47 Media Workbench',
}

async function loadImageGallery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: { id: string },
): Promise<AiImageGeneration[]> {
  const { data: images } = await supabase
    .from('ai_image_generations')
    .select('*')
    .eq('publisher_id', user.id)
    .neq('status', 'failed')
    .is('deleted_at', null)
    .is('source', null) // Story Studio keyframes/references live in their own project view
    .order('created_at', { ascending: false })
    .limit(50)

  let imageRows = (images ?? []) as AiImageGeneration[]
  imageRows = await withStudioImagePlayback(await createServiceClient(), user, imageRows)
  const imageIds = imageRows.map(image => image.id)
  const { data: metadataRows } = imageIds.length
    ? await (supabase.from('media_asset_metadata' as never) as any)
      .select('generation_id,display_name,is_favorite')
      .eq('publisher_id', user.id)
      .eq('media_type', 'image')
      .in('generation_id', imageIds)
    : { data: [] }

  return mergeAiImageMetadata(imageRows, (metadataRows ?? []) as AiImageMetadataRow[])
}

export default async function AiImagesPage({ searchParams }: { searchParams?: Promise<{ recreate?: string }> }) {
  const supabase = await createClient()
  const { data: { user } } = await getRequestUser()
  if (!user) redirect('/auth')

  const { recreation, error: recreationError } = await loadSavedRecreation(supabase, user, 'image', (await searchParams)?.recreate)

  const galleryPromise = loadImageGallery(supabase, user)
  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_IMAGES ?? '4', 10) || 4

  // No extra scroll wrapper here — the other five studio pages have none, and this one's
  // `flex-1 overflow-auto` div was inert anyway (`<main>` is not a flex container, so
  // `flex-1` did nothing, and an auto-height box never overflows itself). Keeping it
  // would have put a second scroll container between `<main>` and the phone layout.
  const newDirection = isCreatorNewDirectionEnabled()
  return (
    <div className={newDirection
      ? 'theme-creator theme-a47 flex h-full min-h-0 flex-col'
      : 'lg:flex lg:h-full lg:min-h-0 lg:flex-col'}>
      {newDirection ? <div className="bg-card lg:hidden"><CreationModeNav /></div> : <CreationModeNav />}
      {recreationError && <p role="alert" className="p-4 text-sm text-destructive">{recreationError}</p>}
      <AiImageStudio
        galleryPromise={galleryPromise}
        initialRecreation={recreation?.kind === 'image' ? recreation : undefined}
        maxConcurrent={maxConcurrent}
        newDirection={newDirection}
      />
    </div>
  )
}
