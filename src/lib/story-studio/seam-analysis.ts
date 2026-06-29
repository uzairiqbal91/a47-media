import { isSeamCapableModel, type StoryRenderModel } from '@/lib/story-studio/model-routing'

// Seam readiness for Step 6 (#9+#10). A shot's render ENDS on the NEXT shot's
// transition (successor-driven first+last; see submit-shot-render.ts):
//   • `continuous` → this shot pins the NEXT shot's opening keyframe as its last
//     frame (shared boundary).
//   • `match_cut`  → this shot pins its OWN ending keyframe.
// The chain is dropped SILENTLY when (a) the render model can't chain (HappyHorse
// is DashScope-i2v first_frame-only) or (b) the required keyframe isn't approved.
// This computes, over narrative order (matching the server's successor lookup),
// what won't chain so Step 6 can warn before a "seamless" join renders as a hard cut.

export interface SeamShot {
  id: string
  sceneNumber: number
  shot_number: number
  transition: string | null
  keyframe_status: string
  end_keyframe_status: string
}

export interface SeamAnalysis {
  /** Total continuous/match_cut joins declared across the episode. */
  declaredSeams: number
  /** True when the chosen model can't chain AND ≥1 seam is declared (every seam drops). */
  modelCantChain: boolean
  /** predecessor shot id → why its seam won't chain. Only populated when the model
   *  CAN chain (otherwise modelCantChain covers every seam) and a keyframe is missing. */
  frameNotReady: Map<string, string>
}

export function analyzeSeams(shots: SeamShot[], renderModel: StoryRenderModel): SeamAnalysis {
  const seamCapable = isSeamCapableModel(renderModel)
  const ordered = shots.slice().sort((a, b) => a.sceneNumber - b.sceneNumber || a.shot_number - b.shot_number)
  let declaredSeams = 0
  const frameNotReady = new Map<string, string>()
  for (let i = 0; i < ordered.length - 1; i++) {
    const cur = ordered[i], next = ordered[i + 1]
    const t = next.transition
    if (t !== 'continuous' && t !== 'match_cut') continue
    declaredSeams++
    if (!seamCapable) continue // every seam is covered by modelCantChain
    if (t === 'continuous' && next.keyframe_status !== 'approved') {
      frameNotReady.set(cur.id, `Seamless join into Scene ${next.sceneNumber} · Shot ${next.shot_number} needs that shot's keyframe approved — until then this renders as a hard cut.`)
    } else if (t === 'match_cut' && cur.end_keyframe_status !== 'approved') {
      frameNotReady.set(cur.id, `Match-cut needs this shot's ending keyframe approved (in the storyboard step) — until then it renders as a hard cut.`)
    }
  }
  return { declaredSeams, modelCantChain: !seamCapable && declaredSeams > 0, frameNotReady }
}
