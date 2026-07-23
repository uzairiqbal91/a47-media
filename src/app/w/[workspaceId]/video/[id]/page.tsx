import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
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

  // Read via the canonical owner-OR-staff gate (the same one the /scene, /approve-render and /status
  // routes use), NOT the raw user RLS client. content_outputs_select_own is publisher_id=auth.uid()
  // with no is_staff arm, so a staff member routed here from the (service-role-rendered) feed would
  // 404 on their colleague's storyboard — the list-vs-detail access split the workspace rule forbids.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) notFound()
  const { client } = actor

  // Fetch directly from DB instead of internal API call (Server Component)
  const { data: contentOutput, error } = await client
    .from('content_outputs')
    .select(`
      id, content, video_url, video_status, video_stage, review_status,
      runs!inner (
        id, storyboard, metadata,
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
  const contentTitle = (contentOutput.content as any)?.title as string | undefined

  // Extract scenes
  const sections = storyboard?.sections || storyboard?.graphic_structure?.sections || []
  const sceneIds = sections.map((section: { scene_id?: unknown }) => section.scene_id)
  if (
    sections.length > 0
    && (
      sceneIds.some((sceneId: unknown) => typeof sceneId !== 'string' || !sceneId)
      || new Set(sceneIds).size !== sceneIds.length
    )
  ) {
    notFound()
  }
  let currentTime = 0
  const scenes = sections.length > 0
    ? sections.map((section: any, i: number) => {
        const duration = section.duration || section.estimated_duration || 12
        const scene = {
          sceneId: section.scene_id,
          index: i,
          title: section.title || section.heading || `Scene ${i + 1}`,
          duration,
          startTime: currentTime,
          caption: section.narration || section.script || section.caption || '',
          narration: section.narration || section.script || section.caption || '',
          imagePrompt: section.image_prompt || '',
          renderStatus: section.render_status || null,
          clipUrl: section.clip_url || null,
          narrationUrl: section.narration_url || null,
          thumbnailUrl: section.thumbnail_url || null,
          confidence: section.confidence || null,
        }
        currentTime += duration
        return scene
      })
    : [{
        sceneId: `${id}:full-video`,
        index: 0,
        title: 'Full Video',
        duration: 60,
        startTime: 0,
        caption: (contentOutput.content as any)?.script || '',
        narration: '',
        imagePrompt: '',
        renderStatus: null,
        clipUrl: null,
        narrationUrl: null,
        thumbnailUrl: null,
        confidence: null,
      }]

  const partialAccept =
    ((run?.metadata as { agent_video?: { partialAccept?: { droppedIndexes: number[]; acceptedAt: string } | null } } | null)
      ?.agent_video?.partialAccept ?? null)

  return (
    <SmartAssembly
      contentOutputId={id}
      initialVersion={
        Number.isInteger(storyboard?.assembly_version) && Number(storyboard?.assembly_version) >= 1
          ? Number(storyboard.assembly_version)
          : 1
      }
      workspaceId={workspaceId}
      title={contentTitle ?? news?.title ?? 'Untitled Video'}
      scenes={scenes}
      videoUrl={contentOutput.video_url}
      videoStatus={contentOutput.video_status}
      videoStage={(contentOutput as { video_stage?: string | null }).video_stage ?? null}
      reviewStatus={contentOutput.review_status}
      totalDuration={currentTime || 60}
      partialAccept={partialAccept}
    />
  )
}
