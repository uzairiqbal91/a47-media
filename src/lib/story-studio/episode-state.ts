import type {
  BeatSheet, StoryReferenceAsset, StorySceneWithMeta, ShotWithMeta, WizardStep,
} from '@/types/story-studio'
import type { ShotRefLink } from './build-graph'
import type { CanvasPositions } from './canvas-types'

// Live episode state for re-hydrating a surface on mount (fixes "in-session
// generations disappear when toggling Wizard⇄Canvas or navigating back").
export interface EpisodeState {
  currentStep: WizardStep
  beatSheet: BeatSheet | null
  positions: CanvasPositions | null
  scenes: StorySceneWithMeta[]
  references: StoryReferenceAsset[]
  shots: ShotWithMeta[]
  shotRefs: ShotRefLink[]
}

/** Fetch the current DB state for an episode. Returns null on any failure (the
 *  caller keeps its existing state — re-hydration is best-effort). */
export async function fetchEpisodeState(episodeId: string): Promise<EpisodeState | null> {
  try {
    const res = await fetch(`/api/story-studio/episodes/${episodeId}/state`)
    if (!res.ok) return null
    return (await res.json()) as EpisodeState
  } catch {
    return null
  }
}
