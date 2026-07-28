import type { VideoConfig } from '@/lib/brand/video-config'

import type { DecideVideoRouteInput } from '@/lib/agent/video/route-video'

export interface RoutingCorpusCase {
  id: string
  description: string
  input: {
    videoConfig: Pick<VideoConfig, 'presenterAvatarId' | 'voiceSlug'>
    script?: string | null
    requestedSeconds?: number | null
    explicitFormat?: 'auto' | 'avatar' | 'scene' | null
    wantsAvatar?: boolean
  }
  expectedRoute: 'avatar' | 'single_scene' | 'multi_scene'
  acceptableRoutes?: Array<'avatar' | 'single_scene' | 'multi_scene'>
  expectsClarification?: boolean
  requiredReasonCodes?: string[]
  evidenceSignals?: string[]
}

export const VIDEO_ROUTING_CORPUS_V1: RoutingCorpusCase[] = [
  {
    id: 'avatar-presenter-short-script',
    description: 'Configured presenter with a short direct-address script',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: 'Quick product update for our subscribers.',
    },
    expectedRoute: 'avatar',
    requiredReasonCodes: ['avatar_feasible'],
    evidenceSignals: ['brand_kit_presenter_and_voice_configured'],
  },
  {
    id: 'avatar-explicit-wants',
    description: 'Operator explicitly asks for avatar with feasible script',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: 'Hello team.',
      wantsAvatar: true,
    },
    expectedRoute: 'avatar',
  },
  {
    id: 'avatar-script-over-cap',
    description: 'Avatar requested but script exceeds HeyGen cap',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: 'x'.repeat(901),
      wantsAvatar: true,
    },
    expectedRoute: 'multi_scene',
    requiredReasonCodes: ['script_over_avatar_cap'],
  },
  {
    id: 'avatar-no-presenter-short-length',
    description: 'Avatar requested without presenter falls to single scene when short',
    input: {
      videoConfig: { presenterAvatarId: null, voiceSlug: null },
      script: 'Hello',
      wantsAvatar: true,
      requestedSeconds: 8,
    },
    expectedRoute: 'single_scene',
  },
  {
    id: 'explicit-scene-overrides-presenter',
    description: 'Explicit scene format skips avatar even with presenter',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: 'Hi',
      explicitFormat: 'scene',
      requestedSeconds: 8,
    },
    expectedRoute: 'single_scene',
    requiredReasonCodes: ['explicit_scene_format'],
  },
  {
    id: 'single-scene-short-no-presenter',
    description: 'Short explicit length without presenter',
    input: {
      videoConfig: { presenterAvatarId: null, voiceSlug: null },
      requestedSeconds: 10,
    },
    expectedRoute: 'single_scene',
  },
  {
    id: 'multi-scene-default',
    description: 'Non-trivial request with no presenter or length',
    input: {
      videoConfig: { presenterAvatarId: null, voiceSlug: null },
    },
    expectedRoute: 'multi_scene',
    expectsClarification: true,
  },
  {
    id: 'multi-scene-long-request',
    description: 'Long requested duration routes to storyboard review',
    input: {
      videoConfig: { presenterAvatarId: null, voiceSlug: null },
      requestedSeconds: 45,
    },
    expectedRoute: 'multi_scene',
  },
  {
    id: 'presenter-no-script',
    description: 'Presenter configured but no spoken script is not avatar-feasible',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      requestedSeconds: 40,
    },
    expectedRoute: 'multi_scene',
    expectsClarification: true,
    requiredReasonCodes: ['no_script_for_avatar'],
  },
  {
    id: 'ambiguous-format-intent',
    description: 'Vague request should flag missing format intent',
    input: {
      videoConfig: { presenterAvatarId: 'preset-1', voiceSlug: 'ali' },
      script: null,
      explicitFormat: 'auto',
    },
    expectedRoute: 'multi_scene',
    expectsClarification: true,
  },
]

export function corpusCaseToPolicyInput(caseInput: RoutingCorpusCase['input']): DecideVideoRouteInput {
  return {
    videoConfig: caseInput.videoConfig,
    script: caseInput.script,
    requestedSeconds: caseInput.requestedSeconds,
    explicitFormat: caseInput.explicitFormat,
    wantsAvatar: caseInput.wantsAvatar,
  }
}
