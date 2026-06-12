import { redirect, notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { StoryWizard } from '@/components/story-studio/StoryWizard'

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

  const episode = project.story_episodes[0]
  if (!episode) notFound()

  const [{ data: scenes }, { data: references }, { data: shots }] = await Promise.all([
    supabase
      .from('story_scenes')
      .select('id, episode_id, scene_number, description, script_text, stale, updated_at')
      .eq('episode_id', episode.id)
      .order('scene_number'),
    supabase
      .from('story_reference_assets')
      .select('id, project_id, kind, name, description, image_url, status')
      .eq('project_id', project.id)
      .order('created_at'),
    supabase
      .from('story_shots')
      .select('id, scene_id, episode_id, shot_number, vin_role, duration_sec, image_prompt, video_prompt, keyframe_url, keyframe_status, video_generation_id, video_status, video_url, stale, error_message, updated_at')
      .eq('episode_id', episode.id)
      .order('shot_number'),
  ])

  return (
    <StoryWizard
      project={{ id: project.id, name: project.name, genre: project.genre, idea_text: project.idea_text }}
      episode={episode}
      initialScenes={scenes ?? []}
      initialReferences={references ?? []}
      initialShots={shots ?? []}
    />
  )
}
