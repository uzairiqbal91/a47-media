// Seedance 2.0 reference binding (src/lib/ai/prompt-assets/seedance-2.0-prompt-guide.md).
// Seedance requires the prompt to explicitly map each reference image to its
// subject via `@Image N` syntax — "It is strictly forbidden to only use
// character names." We attach the references but the storyboard writes the
// motion prompt model-agnostically, so we bind them here, at render, only for
// Seedance R2V (DashScope models bind through their media array instead).
//
// Deterministic (no LLM call — render-path latency): we PREPEND a reference map
// + append the guide's anti-distortion fallback. The map ties each @Image N to
// the subject the prompt already names (our asset names are descriptive — "ICE
// QUEEN CEO", "GENTLE JANITOR" — so they bind to the prompt's "the CEO/janitor").

import { VIDEO_PROMPT_MAX_CHARS } from '@/types/story-studio'

export interface ImageRef { label: string; kind: 'first_frame' | 'last_frame' | 'motion_board' | 'character' | 'environment' | 'style' }

/** Order MUST match routeShot's reference order: keyframe, then options.references. */
export function bindSeedanceReferences(videoPrompt: string, imageRefs: ImageRef[]): string {
  const lines = imageRefs.map((r, i) => {
    const n = i + 1
    switch (r.kind) {
      case 'first_frame': return `@Image ${n} = the opening keyframe — use as the shot's first frame.`
      case 'last_frame': return `@Image ${n} = the closing frame — the shot must END exactly on this image (it's the next shot's opening, for a continuous cut).`
      case 'motion_board': return `@Image ${n} = motion board (storyboard pose-sheet) — follow its staging and movement; ignore its sketch styling and render in the production's style.`
      case 'character': return `@Image ${n} (${r.label}) = a character — keep this exact person (face, hair, wardrobe, build) identical throughout.`
      case 'environment': return `@Image ${n} (${r.label}) = the environment — keep this location's layout and look consistent.`
      default: return `@Image ${n} (${r.label}) = a style/reference asset.`
    }
  })
  const map = `REFERENCE MAP — bind the subjects described below to these images and keep each identity exactly:\n${lines.join('\n')}`
  const fallback = 'Each subject must match its @Image reference; faces stable and undistorted, features clear, no clipping through objects. High detail.'
  const bound = `${map}\n\n${videoPrompt}\n\n${fallback}`
  // ai_video_generations.prompt has a 5000-char DB CHECK; keep headroom.
  return bound.length > VIDEO_PROMPT_MAX_CHARS ? bound.slice(0, VIDEO_PROMPT_MAX_CHARS) : bound
}
