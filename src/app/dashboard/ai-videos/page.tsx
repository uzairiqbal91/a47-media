import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

export const metadata = {
  title: 'AI Videos | A47 Media Workbench',
}

export default async function AiVideosPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { data: videos } = await supabase
    .from('ai_video_generations')
    .select('*')
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50)

  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

  return (
    <AiVideoStudio
      initialVideos={(videos ?? []) as AiVideoGeneration[]}
      maxConcurrent={maxConcurrent}
    />
  )
}
