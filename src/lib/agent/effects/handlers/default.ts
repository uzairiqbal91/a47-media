import type { AgentToolName } from '@/lib/agent/tool-registry'
import type { AgentEffectHandler } from '@/lib/agent/effects/executor'

import { CONTENT_EFFECT_HANDLERS } from './content'
import { MEDIA_EFFECT_HANDLERS } from './media'
import { SOCIAL_EFFECT_HANDLERS } from './social'
import { INSPECTION_EFFECT_HANDLERS } from './inspection'
import { REEL_EFFECT_HANDLERS } from './reel'

const { review_content: _reviewContentLocalCas, ...EXECUTOR_CONTENT_EFFECT_HANDLERS } = CONTENT_EFFECT_HANDLERS

export const DEFAULT_AGENT_EFFECT_HANDLERS = Object.freeze({
  ...EXECUTOR_CONTENT_EFFECT_HANDLERS,
  ...MEDIA_EFFECT_HANDLERS,
  ...SOCIAL_EFFECT_HANDLERS,
  ...INSPECTION_EFFECT_HANDLERS,
  ...REEL_EFFECT_HANDLERS,
}) satisfies Readonly<Partial<Record<AgentToolName, AgentEffectHandler>>>
