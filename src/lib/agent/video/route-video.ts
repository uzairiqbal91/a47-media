/**
 * Route an agent video request to one of three paths BEFORE any storyboard exists, so the decision
 * can only key on explicit request signals — never on post-storyboard "beats" (that would be circular,
 * adversarial F4). `multi_scene` is the default for anything non-trivial; single→multi is a cheap
 * promotion, whereas a wrong `avatar` guess costs a full paid re-spend, so when ambiguous we prefer
 * the cheap-to-review storyboard path over a paid avatar guess.
 *
 * Avatar gate ("suits a talking-head"): a configured presenter + a short, direct-address SCRIPT that
 * fits HeyGen's ~900-char cap. A script over the cap can NEVER route to avatar (it would fail the
 * HeyGen submit and burn the spend).
 */

import type { VideoConfig } from '@/lib/brand/video-config'

/** HeyGen avatar script hard cap (CLAUDE.md — a longer script can't route to avatar). */
export const HEYGEN_SCRIPT_CAP = 900

/** Above this requested length, a single clip won't hold the content → multi-scene. */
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
  /** Explicit "use a presenter/avatar" ask (chat override beats Brand Kit default). */
  wantsAvatar?: boolean
  /** Explicit "just a quick clip" ask. */
  wantsQuickClip?: boolean
}

export interface VideoRouteDecision {
  route: VideoRoute
  reason: string
}

export function decideVideoRoute(input: DecideVideoRouteInput): VideoRouteDecision {
  const { videoConfig, script, requestedSeconds, explicitFormat, wantsAvatar, wantsQuickClip } = input

  const trimmedScript = script?.trim() ?? ''
  const presenterConfigured = Boolean(videoConfig.presenterAvatarId && videoConfig.voiceSlug)
  // Avatar needs BOTH a configured presenter+voice AND a spoken script within HeyGen's cap.
  const avatarFeasible =
    presenterConfigured && trimmedScript.length > 0 && trimmedScript.length <= HEYGEN_SCRIPT_CAP

  const scriptOverCap = trimmedScript.length > HEYGEN_SCRIPT_CAP

  // Avatar path — unless the caller explicitly asked for a scene.
  if (explicitFormat !== 'scene') {
    if (avatarFeasible && (wantsAvatar || explicitFormat === 'avatar' || presenterConfigured)) {
      return { route: 'avatar', reason: 'configured presenter + a short direct-address script' }
    }
    if ((wantsAvatar || explicitFormat === 'avatar') && scriptOverCap) {
      // Asked for an avatar but the script is too long for HeyGen — fall to scene-based rather than
      // burning a spend on a submit that would reject.
      return lengthRoute(requestedSeconds, wantsQuickClip, `script exceeds the ${HEYGEN_SCRIPT_CAP}-char avatar cap`)
    }
    if ((wantsAvatar || explicitFormat === 'avatar') && !presenterConfigured) {
      return lengthRoute(requestedSeconds, wantsQuickClip, 'avatar requested but no presenter/voice configured')
    }
  }

  return lengthRoute(requestedSeconds, wantsQuickClip, 'no avatar route')
}

/** Length-driven fallback: quick clip / short length → single scene; otherwise multi-scene. */
function lengthRoute(
  requestedSeconds: number | null | undefined,
  wantsQuickClip: boolean | undefined,
  why: string,
): VideoRouteDecision {
  if (wantsQuickClip) {
    return { route: 'single_scene', reason: `${why}; explicit quick-clip request` }
  }
  if (requestedSeconds != null && requestedSeconds > 0 && requestedSeconds <= SINGLE_CLIP_MAX_SECONDS) {
    return { route: 'single_scene', reason: `${why}; ${requestedSeconds}s fits a single clip` }
  }
  return { route: 'multi_scene', reason: `${why}; non-trivial → storyboard review` }
}
