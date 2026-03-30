import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'
import { HackathonWelcomeOverlay } from '@/components/ai-videos/HackathonWelcomeOverlay'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

export const metadata = {
  title: 'AI Videos | A47 Media Workbench',
}

export default async function AiVideosPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const [{ data: videos }, { data: publisher }, { data: credits }] = await Promise.all([
    supabase
      .from('ai_video_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('publishers')
      .select('full_platform_access')
      .eq('id', user.id)
      .single(),
    supabase
      .from('credits')
      .select('balance')
      .eq('publisher_id', user.id)
      .single(),
  ])

  const isUnlocked = publisher?.full_platform_access ?? false
  const creditBalance = credits?.balance ?? null
  const maxConcurrent = parseInt(process.env.MAX_USER_CONCURRENT_JOBS ?? '2', 10) || 2

  return (
    <>
      {!isUnlocked && <HackathonWelcomeOverlay />}
      <LowCreditBanner creditBalance={creditBalance} />
      <AiVideoStudio
        initialVideos={(videos ?? []) as AiVideoGeneration[]}
        maxConcurrent={maxConcurrent}
        creditBalance={creditBalance}
      />
    </>
  )
}
