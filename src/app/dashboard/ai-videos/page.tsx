import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import { CreationModeNav } from '@/components/creation/CreationModeNav'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

export const metadata = {
  title: 'AI Videos | A47 Media Workbench',
}

export default async function AiVideosPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const PAGE_SIZE = 50
  const { data: videos, count: totalCount } = await supabase
    .from('ai_video_generations')
    .select('*', { count: 'exact' })
    .eq('publisher_id', user.id)
    .neq('status', 'failed')
    .is('source', null) // Story Studio clips live in their own project view
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE)

  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

  return (
    <div className="lg:flex lg:h-full lg:min-h-0 lg:flex-col">
      <CreationModeNav />
      <LowCreditBanner />
      <AiVideoStudio
        initialVideos={(videos ?? []) as AiVideoGeneration[]}
        initialHasMore={(totalCount ?? 0) > PAGE_SIZE}
        initialTotalCount={totalCount ?? 0}
        maxConcurrent={maxConcurrent}
      />
    </div>
  )
}
