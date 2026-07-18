/**
 * Route an agent video request to one of three paths BEFORE any storyboard exists, so the decision
 * can only key on explicit request signals — never on post-storyboard "beats" (that would be circular,
 * adversarial F4). `multi_scene` is the default for anything non-trivial; single→multi is a cheap
 * promotion, whereas a wrong `avatar` guess costs a full paid re-spend, so when ambiguous we prefer
 * the cheap-to-review storyboard path over a paid avatar guess.
 *
 * Avatar gate ("suits a talking-head"): the SOLE precondition is `avatarFeasible` — a configured
 * presenter + voice AND a short, direct-address SCRIPT within HeyGen's ~900-char cap. Because a
 * configured presenter is the operator's standing "front this presenter" intent, a feasible request
 * auto-routes to avatar unless the caller explicitly asks for a scene (`explicitFormat==='scene'`).
 * `wantsAvatar`/`explicitFormat==='avatar'` only matter when the request is NOT feasible (script over
 * cap, or no presenter) — they decide whether to fall back to a scene rather than silently no-op. A
 * script over the cap can NEVER route to avatar (the HeyGen submit would reject and burn the spend).
 *
 * Reachability note (Phase 1a): the single_scene render fires only for a short, EXPLICIT length in
 * (0, SINGLE_CLIP_MAX_SECONDS]; a request with no length/no presenter falls to `multi_scene`, which
 * the executor returns as a no-spend "needs storyboard" signal (multi-scene render is later work).
 */

import type { VideoConfig } from '@/lib/brand/video-config'

/** HeyGen avatar script hard cap (CLAUDE.md — a longer script can't route to avatar). */
export const HEYGEN_SCRIPT_CAP = 900

/** Above this requested length, a single clip won't hold the content → multi-scene. Also the upper
 *  bound of the single-scene duration clamp (see submit-single-scene MAX_SCENE_SECONDS). */
export const SINGLE_CLIP_MAX_SECONDS = 10

export type VideoRoute = 'avatar' | 'single_scene' | 'multi_scene'

export interface DecideVideoRouteInput {
  /** The workspace's resolved video config (only presenter + voice matter to routing). */
  videoConfig: Pick<VideoConfig, 'presenterAvatarId' | 'voiceSlug'>
  /** The spoken script, when the request carries one (required to route to avatar). */
  script?: string | null
  /** Requested/needed length in seconds, when the request specifies it. */
  requestedSeconds?: number | null
  /** An explicit chat override of the format ("use a presenter" / "just a scene"). */
  explicitFormat?: 'auto' | 'avatar' | 'scene' | null
  /** Explicit "use a presenter/avatar" ask (chat override beats Brand Kit default). Only consulted
   *  when the request is NOT avatar-feasible, to decide the fallback. */
  wantsAvatar?: boolean
}

export interface VideoRouteDecision {
  route: VideoRoute
  reason: string
}

export function decideVideoRoute(input: DecideVideoRouteInput): VideoRouteDecision {
  const { videoConfig, script, requestedSeconds, explicitFormat, wantsAvatar } = input

  const trimmedScript = script?.trim() ?? ''
  const presenterConfigured = Boolean(videoConfig.presenterAvatarId && videoConfig.voiceSlug)
  // Avatar needs BOTH a configured presenter+voice AND a spoken script within HeyGen's cap.
  const avatarFeasible =
    presenterConfigured && trimmedScript.length > 0 && trimmedScript.length <= HEYGEN_SCRIPT_CAP

  const scriptOverCap = trimmedScript.length > HEYGEN_SCRIPT_CAP

  // Avatar path — unless the caller explicitly asked for a scene. `avatarFeasible` already implies a
  // configured presenter, so a feasible request auto-fronts the presenter (the operator's standing
  // intent). The wantsAvatar/explicitFormat terms below only shape the FALLBACK when NOT feasible.
  if (explicitFormat !== 'scene') {
    if (avatarFeasible) {
      return { route: 'avatar', reason: 'configured presenter + a short direct-address script' }
    }
    if ((wantsAvatar || explicitFormat === 'avatar') && scriptOverCap) {
      // Asked for an avatar but the script is too long for HeyGen — fall to scene-based rather than
      // burning a spend on a submit that would reject.
      return lengthRoute(requestedSeconds, `script exceeds the ${HEYGEN_SCRIPT_CAP}-char avatar cap`)
    }
    if ((wantsAvatar || explicitFormat === 'avatar') && !presenterConfigured) {
      return lengthRoute(requestedSeconds, 'avatar requested but no presenter/voice configured')
    }
  }

  return lengthRoute(requestedSeconds, 'no avatar route')
}

/** Length-driven fallback: a short EXPLICIT length → single scene; otherwise multi-scene (no spend). */
function lengthRoute(
  requestedSeconds: number | null | undefined,
  why: string,
): VideoRouteDecision {
  if (requestedSeconds != null && requestedSeconds > 0 && requestedSeconds <= SINGLE_CLIP_MAX_SECONDS) {
    return { route: 'single_scene', reason: `${why}; ${requestedSeconds}s fits a single clip` }
  }
  return { route: 'multi_scene', reason: `${why}; non-trivial → storyboard review` }
}
