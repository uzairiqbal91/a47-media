import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { SmartAssembly } from '@/components/video-assembly/SmartAssembly'

export default async function VideoAssemblyPage({
  params,
}: {
  params: Promise<{ workspaceId: string; id: string }>
}) {
  const { workspaceId, id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/auth/login')

  // Fetch assembly data via API
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'

  // Fetch directly from DB instead of internal API call (Server Component)
  const { data: contentOutput, error } = await supabase
    .from('content_outputs')
    .select(`
      id, content, video_url, video_status,
      runs!inner (
        id, storyboard,
        news (title)
      )
    `)
    .eq('id', id)
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .single()

  if (error || !contentOutput) notFound()

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const news = Array.isArray(run?.news) ? run.news[0] : run?.news
  const storyboard = run?.storyboard as any

  // Extract scenes
  const sections = storyboard?.sections || storyboard?.graphic_structure?.sections || []
  let currentTime = 0
  const scenes = sections.length > 0
    ? sections.map((section: any, i: number) => {
        const duration = section.duration || section.estimated_duration || 12
        const scene = {
          index: i,
          title: section.title || section.heading || `Scene ${i + 1}`,
          duration,
          startTime: currentTime,
          caption: section.script || section.narration || section.caption || '',
          clipUrl: section.clip_url || null,
          thumbnailUrl: section.thumbnail_url || null,
          confidence: section.confidence || null,
        }
        currentTime += duration
        return scene
      })
    : [{
        index: 0,
        title: 'Full Video',
        duration: 60,
        startTime: 0,
        caption: (contentOutput.content as any)?.script || '',
        clipUrl: null,
        thumbnailUrl: null,
        confidence: null,
      }]

  return (
    <SmartAssembly
      contentOutputId={id}
      workspaceId={workspaceId}
      title={news?.title ?? 'Untitled Video'}
      scenes={scenes}
      videoUrl={contentOutput.video_url}
      totalDuration={currentTime || 60}
    />
  )
}
