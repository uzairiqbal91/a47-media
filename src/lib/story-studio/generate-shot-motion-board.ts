import type { SupabaseClient } from '@supabase/supabase-js'
import { buildMotionBoardPrompt } from '@/lib/ai/story-studio/prompts'
import { generateMotionBoard } from '@/lib/story-studio/generate-motion-board'
import { StoryImageError } from '@/lib/story-studio/generate-image'
import { cameraPhrase } from '@/lib/ai/seedance-prompt-kit'
import type { VisualStyle } from '@/types/story-studio'

// Shared per-shot motion-board generation. Used by the motion-board route AND by
// submitShotRender (auto-generate-on-render: a shot always renders WITH a board).
// Service client + explicit publisher_id = same ownership guarantee as the route.

// Split one shot's motion prompt into ordered panel beats (timecoded first, else
// grouped sentences, else even word chunks) — the board's pose progression.
const TARGET_PANELS = 4
function chunk<T>(arr: T[], n: number): T[][] {
  const per = Math.max(1, Math.ceil(arr.length / n))
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += per) out.push(arr.slice(i, i + per))
  return out
}
export function toPanels(motion: string): string[] {
  const clean = motion.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const byTime = clean
    .split(/(?=\b\d+(?:\.\d+)?\s*[–-]\s*\d+(?:\.\d+)?\s*s\b)/i)
    .map(s => s.trim()).filter(Boolean)
  if (byTime.length >= 2) return byTime.slice(0, 6).map(p => p.slice(0, 120))
  const sentences = clean.split(/(?<=[.;!?])\s+/).map(s => s.trim()).filter(Boolean)
  if (sentences.length >= 2) {
    return chunk(sentences, Math.min(TARGET_PANELS, sentences.length)).map(g => g.join(' ').slice(0, 120))
  }
  const words = clean.split(' ')
  if (words.length <= 8) return [clean.slice(0, 120)]
  return chunk(words, TARGET_PANELS).map(g => g.join(' ').slice(0, 120))
}

/** Generate + store this shot's motion board (1 credit). Throws StoryImageError. */
export async function generateShotMotionBoard(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  serviceClient: SupabaseClient<any>,
  userId: string,
  shotId: string,
  timestamp: number,
): Promise<{ imageUrl: string; storagePath: string }> {
  const { data: shot } = await serviceClient
    .from('story_shots')
    .select('id, shot_number, video_prompt, camera_move, keyframe_url, story_episodes(project_id, story_projects(name, visual_style))')
    .eq('id', shotId)
    .eq('publisher_id', userId)
    .single()
  if (!shot) throw new StoryImageError('Shot not found', 404)
  if (!shot.video_prompt) throw new StoryImageError('This shot has no motion prompt yet', 409)

  const ep = Array.isArray(shot.story_episodes) ? shot.story_episodes[0] : shot.story_episodes
  const project = ep && (Array.isArray(ep.story_projects) ? ep.story_projects[0] : ep.story_projects)
  const projectId = (ep as { project_id?: string } | null)?.project_id

  const { data: refs } = await serviceClient
    .from('story_reference_assets')
    .select('kind, name, description, image_url, status')
    .eq('project_id', projectId ?? '')
  const ready = (refs ?? []).filter((r: { status: string; image_url: string | null }) => r.status === 'ready' && r.image_url)
  const characters = ready.filter((r: { kind: string }) => r.kind === 'character').map((r: { name: string; description: string }) => ({ name: r.name, description: r.description }))
  const environments = ready.filter((r: { kind: string }) => r.kind === 'environment').map((r: { name: string; description: string }) => ({ name: r.name, description: r.description }))

  const prompt = buildMotionBoardPrompt({
    title: `${(project as { name?: string } | null)?.name ?? 'Shot'} — Shot ${shot.shot_number} motion`,
    premise: (shot.video_prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, 240),
    visualStyle: ((project as { visual_style?: string | null } | null)?.visual_style ?? null) as VisualStyle | null,
    characters,
    environments,
    beats: toPanels(shot.video_prompt),
    cameraPhrase: cameraPhrase((shot as { camera_move?: string | null }).camera_move ?? '') ?? null,
  })

  const referenceUrls = [
    ...(shot.keyframe_url ? [shot.keyframe_url] : []),
    ...ready.filter((r: { kind: string }) => r.kind === 'character').map((r: { image_url: string }) => r.image_url),
    ...ready.filter((r: { kind: string }) => r.kind === 'environment').map((r: { image_url: string }) => r.image_url),
  ]

  // CAS-claim in-flight so the UI can show progress AND concurrent callers
  // (button pool / double-click) can't both fall through and double-charge: the
  // credit deduct lives inside generateMotionBoard below. Mirrors the end-keyframe
  // route's claim. A lost race → 409 (the other caller is already generating).
  const { data: claimed } = await serviceClient
    .from('story_shots')
    .update({ motion_board_status: 'generating' })
    .eq('id', shotId)
    .in('motion_board_status', ['none', 'ready', 'failed'])
    .select('id')
    .maybeSingle()
  if (!claimed) throw new StoryImageError('Motion board already generating', 409)
  try {
    const { imageUrl, storagePath } = await generateMotionBoard({ userId, subjectId: shotId, prompt, referenceUrls, serviceClient, timestamp })
    await serviceClient.from('story_shots')
      .update({ motion_board_url: imageUrl, motion_board_path: storagePath, motion_board_status: 'ready' })
      .eq('id', shotId)
    return { imageUrl, storagePath }
  } catch (err) {
    await serviceClient.from('story_shots').update({ motion_board_status: 'failed' }).eq('id', shotId)
    throw err
  }
}
