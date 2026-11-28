import { CreatorNewDirectionHome } from '@/components/dashboard/CreatorNewDirectionHome'
import { redirect } from 'next/navigation'
import { createClient, getRequestUser } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { loadPublishedShowcasePage, type PublishedShowcasePage } from '@/lib/dashboard/showcase-intake-store'
import { HowItWorksDialog } from '@/components/dashboard/HowItWorksDialog'

export const metadata = { title: 'Home | A47 Media Workbench' }

export default async function DashboardPage() {
  // ENG-1316: the same per-request user the dashboard layout already read, not a second Auth call.
  const { data: { user } } = await getRequestUser()
  if (!user) redirect('/auth/login')
  const supabase = await createClient()
  const guide = await supabase
    .from('publishers')
    .select('dashboard_how_it_works_dismissed_at')
    .eq('id', user.id)
    .maybeSingle()
  if (guide.error || !guide.data) {
    console.error('[dashboard-guide] failed to read dismissal state', {
      userId: user.id,
      error: guide.error?.message ?? 'Publisher not found',
    })
  }
  const showGuide = !guide.error && guide.data?.dashboard_how_it_works_dismissed_at === null
  const audioFeature = getAudioSceneFeature()
  const publishedPagePromise = loadPublishedShowcasePage(0).catch((): PublishedShowcasePage => ({ cards: [], hasMore: false }))
  return (
    <div id="dashboard-home" tabIndex={-1} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <CreatorNewDirectionHome
        soundSceneEnabled={audioFeature.soundScene}
        soundSceneTimingEnabled={audioFeature.timing}
        publishedPagePromise={publishedPagePromise}
      />
      {showGuide && <HowItWorksDialog key={user.id} />}
    </div>
  )
}
