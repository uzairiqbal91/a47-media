import { DashboardCreatorHome } from '@/components/dashboard/DashboardCreatorHome'
import { CreatorNewDirectionHome } from '@/components/dashboard/CreatorNewDirectionHome'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { loadPublishedShowcaseCards, type PublishedShowcaseCard } from '@/lib/dashboard/showcase-intake-store'
import { isCreatorNewDirectionEnabled } from '@/lib/dashboard/creator-new-direction'

export const metadata = { title: 'Home | A47 Media Workbench' }

export default async function DashboardPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')
  const audioFeature = getAudioSceneFeature()
  const publishedCardsPromise = loadPublishedShowcaseCards().catch(() => [] as PublishedShowcaseCard[])
  if (isCreatorNewDirectionEnabled()) {
    return (
      <CreatorNewDirectionHome
        soundSceneEnabled={audioFeature.soundScene}
        soundSceneTimingEnabled={audioFeature.timing}
        publishedCardsPromise={publishedCardsPromise}
      />
    )
  }
  return (
    <DashboardCreatorHome
      soundSceneEnabled={audioFeature.soundScene}
      soundSceneTimingEnabled={audioFeature.timing}
      publishedCardsPromise={publishedCardsPromise}
    />
  )
}
