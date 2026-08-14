import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { StoryStudioLanding } from '@/components/story-studio/StoryStudioLanding'
import { LowCreditBanner } from '@/components/shared/LowCreditBanner'

export const metadata = {
  title: 'Story Studio | A47 Media Workbench',
}

export default async function StoryStudioPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { data: projects } = await supabase
    .from('story_projects')
    // `aspect_ratio` feeds the list's sequence player, which is the only place a phone
    // user can watch a story now that the editing surfaces hand off (ENG-303 U12).
    .select('id, name, genre, aspect_ratio, created_at, updated_at, story_episodes(id, episode_number, current_step)')
    .eq('publisher_id', user.id)
    .order('updated_at', { ascending: false })

  return (
    <>
      <LowCreditBanner />
      <StoryStudioLanding initialProjects={projects ?? []} />
    </>
  )
}
