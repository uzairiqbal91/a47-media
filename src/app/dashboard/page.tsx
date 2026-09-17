import { DashboardCreatorHome } from '@/components/dashboard/DashboardCreatorHome'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'

export const metadata = { title: 'Home | A47 Media Workbench' }

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  const audioFeature = getAudioSceneFeature()
  return (
    <DashboardCreatorHome
      soundSceneEnabled={audioFeature.soundScene}
      soundSceneTimingEnabled={audioFeature.timing}
    />
  )
}
