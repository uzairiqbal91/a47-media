import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildHandoverPrompt, type HandoverShot, type HandoverScene } from '@/lib/story-studio/build-handover'

export const maxDuration = 30

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Emit the per-episode agent-handover assembly prompt (markdown). The client
 *  runs it on their own laptop with a coding agent + ffmpeg — no server render. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // episode → project (ownership + name/aspect for the prompt)
  const { data: ep } = await supabase
    .from('story_episodes')
    .select('id, story_projects!inner(publisher_id, name, aspect_ratio, generate_audio)')
    .eq('id', id)
    .single()
  const proj = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects) as
    { publisher_id?: string; name?: string; aspect_ratio?: string | null; generate_audio?: boolean } | undefined
  if (!proj || proj.publisher_id !== user.id) {
    return NextResponse.json({ error: 'Episode not found' }, { status: 404 })
  }

  // completed shots in narrative order + scene narration
  const [{ data: shots, error: shotsErr }, { data: scenes, error: scenesErr }] = await Promise.all([
    supabase
      .from('story_shots')
      .select('shot_number, duration_sec, transition, video_url, video_storage_path, story_scenes(scene_number)')
      .eq('episode_id', id)
      .eq('publisher_id', user.id)
      .eq('video_status', 'completed')
      .not('video_url', 'is', null),
    supabase
      .from('story_scenes')
      .select('scene_number, narration_audio_url, narration_status')
      .eq('episode_id', id)
      .order('scene_number'),
  ])

  // Distinguish a real DB failure from "genuinely no shots" — both otherwise
  // collapse to an empty array and a misleading 400.
  if (shotsErr || scenesErr) {
    console.error('[story-studio] handover query failed:', shotsErr ?? scenesErr)
    return NextResponse.json({ error: 'Could not load the episode — please retry' }, { status: 502 })
  }

  // CDN-expiry guard: story_shots.video_url is a denorm that starts as an
  // EXPIRING provider CDN URL (DashScope OSS ~24h TTL) and is only swapped to a
  // permanent Supabase URL once the reupload cron sets video_storage_path. The
  // handover prompt is run on the client's laptop later (minutes-to-days), so
  // embedding a not-yet-archived CDN URL produces clips that 404. Block until
  // every completed clip has a permanent URL rather than emit expiring links.
  // See docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md
  const stillArchiving = (shots ?? []).filter(s => !s.video_storage_path).length
  if (stillArchiving > 0) {
    return NextResponse.json(
      { error: `${stillArchiving} clip${stillArchiving === 1 ? ' is' : 's are'} still being archived to permanent storage — wait a minute and try again` },
      { status: 409 }
    )
  }

  const orderedShots: HandoverShot[] = (shots ?? [])
    .map(s => {
      const sc = Array.isArray(s.story_scenes) ? s.story_scenes[0] : s.story_scenes
      return {
        sceneNumber: (sc as { scene_number?: number } | null)?.scene_number ?? 0,
        shotNumber: s.shot_number,
        durationSec: s.duration_sec,
        transition: s.transition,
        videoUrl: s.video_url as string,
      }
    })
    .sort((a, b) => a.sceneNumber - b.sceneNumber || a.shotNumber - b.shotNumber)

  if (orderedShots.length === 0) {
    return NextResponse.json({ error: 'No completed shots yet — render shots before exporting the assembly prompt' }, { status: 400 })
  }

  // Only ship narration that is currently 'ready'. A scene whose status was
  // reset (e.g. a shot-duration/storyboard change invalidated the fit) may still
  // carry a stale narration_audio_url — that WAV no longer matches the video, so
  // treat the scene as un-voiced (silent) until it's re-voiced.
  const handoverScenes: HandoverScene[] = (scenes ?? []).map(s => ({
    sceneNumber: s.scene_number,
    narrationUrl: s.narration_status === 'ready' ? (s.narration_audio_url ?? null) : null,
  }))

  const prompt = buildHandoverPrompt({
    projectName: proj.name ?? 'Story',
    aspectRatio: proj.aspect_ratio ?? null,
    shots: orderedShots,
    scenes: handoverScenes,
    keepAmbient: proj.generate_audio ?? true,
  })

  // returned as plain text for the client to preview + copy to clipboard
  return new NextResponse(prompt, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
}
