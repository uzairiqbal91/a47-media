import { redirect, notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export const metadata = {
  title: 'Story Studio | A47 Media Workbench',
}

export default async function StoryProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth')

  const { data: project } = await supabase
    .from('story_projects')
    .select('id, name, genre, idea_text, story_episodes(id, episode_number, current_step, beat_sheet)')
    .eq('id', projectId)
    .eq('publisher_id', user.id)
    .single()
  if (!project) notFound()

  // Wizard (StoryWizard) lands here in Phase 2.
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <h1 className="font-serif text-2xl text-foreground">{project.name}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Wizard coming next — current step: {project.story_episodes[0]?.current_step ?? 'idea'}
      </p>
    </div>
  )
}
