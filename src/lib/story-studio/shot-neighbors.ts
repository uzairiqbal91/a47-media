import type { SupabaseClient } from '@supabase/supabase-js'

// Narrative-order shot neighbours — shared by the render pin (submit-shot-render:
// successor-driven first+last) and the match_cut composition echo (keyframe
// route: predecessor's ending frame). Episodes are small (a few scenes × few
// shots) so a single unfiltered fetch + in-memory sort is cheap and avoids
// PostgREST's inability to ORDER BY a joined column.

export interface NeighborShot {
  id: string
  shot_number: number
  sceneNumber: number
  transition: string | null
  keyframe_status: string
  keyframe_storage_path: string | null
  end_keyframe_status: string
  end_keyframe_url: string | null
  end_keyframe_storage_path: string | null
}

/** All shots in an episode, sorted in narrative order (scene_number, shot_number). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function orderedEpisodeShots(serviceClient: SupabaseClient<any>, episodeId: string): Promise<NeighborShot[]> {
  const { data } = await serviceClient
    .from('story_shots')
    .select('id, shot_number, transition, keyframe_status, keyframe_storage_path, end_keyframe_status, end_keyframe_url, end_keyframe_storage_path, story_scenes(scene_number)')
    .eq('episode_id', episodeId)
  return (data ?? [])
    .map(s => {
      const sc = Array.isArray(s.story_scenes) ? s.story_scenes[0] : s.story_scenes
      return { ...s, sceneNumber: (sc as { scene_number?: number } | null)?.scene_number ?? 0 } as NeighborShot
    })
    .sort((a, b) => a.sceneNumber - b.sceneNumber || a.shot_number - b.shot_number)
}

/** The shot immediately before `shotId` in narrative order (null if first). */
export function predecessorOf(ordered: NeighborShot[], shotId: string): NeighborShot | null {
  const idx = ordered.findIndex(s => s.id === shotId)
  return idx > 0 ? ordered[idx - 1] : null
}

/** The shot immediately after `shotId` in narrative order (null if last). */
export function successorOf(ordered: NeighborShot[], shotId: string): NeighborShot | null {
  const idx = ordered.findIndex(s => s.id === shotId)
  return idx >= 0 && idx + 1 < ordered.length ? ordered[idx + 1] : null
}
