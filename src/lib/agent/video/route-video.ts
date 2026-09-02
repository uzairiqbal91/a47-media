/** Route supported video requests before a storyboard exists. */

/** Above this requested length, a single clip won't hold the content → multi-scene. Also the upper
 *  bound of the single-scene duration clamp (see submit-single-scene MAX_SCENE_SECONDS). */
export const SINGLE_CLIP_MAX_SECONDS = 10

export type VideoRoute = 'single_scene' | 'multi_scene'

export interface DecideVideoRouteInput {
  /** Requested/needed length in seconds, when the request specifies it. */
  requestedSeconds?: number | null
}

export interface VideoRouteDecision {
  route: VideoRoute
  reason: string
}

export function decideVideoRoute(input: DecideVideoRouteInput): VideoRouteDecision {
  return lengthRoute(input.requestedSeconds)
}

function lengthRoute(requestedSeconds: number | null | undefined): VideoRouteDecision {
  if (requestedSeconds != null && requestedSeconds > 0 && requestedSeconds <= SINGLE_CLIP_MAX_SECONDS) {
    return { route: 'single_scene', reason: `${requestedSeconds}s fits a single clip` }
  }
  return { route: 'multi_scene', reason: 'non-trivial request requires storyboard review' }
}
