import { createClient } from '@/lib/supabase/server'
import { redirect, notFound } from 'next/navigation'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { SmartAssembly } from '@/components/video-assembly/SmartAssembly'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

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
  // Read-only: an external Mission Control viewer may look (ENG-914).
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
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

  const sections = storyboard?.sections || storyboard?.graphic_structure?.sections || []
  if (!Number.isInteger(storyboard?.assembly_version) || Number(storyboard.assembly_version) < 1) {
    notFound()
  }
  if (sections.length === 0) notFound()
  const sceneIds = sections.map((section: { scene_id?: unknown }) => section.scene_id)
  if (
    sceneIds.some((sceneId: unknown) =>
      typeof sceneId !== 'string' || sceneId !== sceneId.trim() || !UUID_RE.test(sceneId))
    || new Set(sceneIds).size !== sceneIds.length
  ) {
    notFound()
  }
  let currentTime = 0
  const scenes = sections.map((section: any, i: number) => {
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

  const partialAccept =
    ((run?.metadata as { agent_video?: { partialAccept?: { droppedIndexes: number[]; acceptedAt: string } | null } } | null)
      ?.agent_video?.partialAccept ?? null)

  return (
    <DesktopOnly
      title="Reviewing a storyboard needs a bigger screen"
      body="A storyboard is reviewed shot by shot — reordering scenes, retiming them and checking each against the last. It is a drag-and-drop surface built for a mouse, and it is the one thing in this client a phone genuinely cannot do yet."
      resumeHref={`/w/${workspaceId}/video/${id}`}
    >
      <SmartAssembly
        contentOutputId={id}
        initialVersion={Number(storyboard.assembly_version)}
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
    </DesktopOnly>
  )
}
