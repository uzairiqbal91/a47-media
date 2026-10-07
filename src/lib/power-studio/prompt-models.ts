import { PROMPT_CHAT_HOLD_COST_USD, usageCents } from '@/lib/usage/prices'

/**
 * Allowlisted OpenRouter models for Power Studio prompt chat.
 * ENG-1142: `credits` is the usage HELD per message, in US cents (standard / top tier ceilings);
 * the route settles each message to its exact OpenRouter cost × 2.25 afterwards.
 */
const STANDARD_HOLD = usageCents(PROMPT_CHAT_HOLD_COST_USD.standard)
const TOP_HOLD = usageCents(PROMPT_CHAT_HOLD_COST_USD.top)

export type PromptChatModelId =
  | 'anthropic/claude-opus-5.5'
  | 'openai/gpt-6-sol'
  | 'anthropic/claude-sonnet-5'
  | 'google/gemini-3.5-flash-lite'
  | 'openai/gpt-6-astra'
  | 'anthropic/claude-fable-5.1'

export type PromptChatModel = {
  id: PromptChatModelId
  label: string
  credits: number
  /** ProviderMark id (openai / anthropic / google). */
  provider: 'openai' | 'anthropic' | 'google'
  /** Short picker hint */
  hint: string
}

export const PROMPT_CHAT_MODELS: readonly PromptChatModel[] = [
  {
    id: 'anthropic/claude-opus-5.5',
    label: 'Claude Opus 5.5',
    credits: TOP_HOLD,
    provider: 'anthropic',
    hint: 'Default — strongest everyday rewriter',
  },
  {
    id: 'openai/gpt-6-sol',
    label: 'GPT-6 Sol',
    credits: STANDARD_HOLD,
    provider: 'openai',
    hint: 'Fast, solid chat quality',
  },
  {
    id: 'anthropic/claude-sonnet-5',
    label: 'Claude Sonnet 5',
    credits: STANDARD_HOLD,
    provider: 'anthropic',
    hint: 'Balanced mid-tier',
  },
  {
    id: 'google/gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    credits: STANDARD_HOLD,
    provider: 'google',
    hint: 'Cheapest option',
  },
  {
    id: 'openai/gpt-6-astra',
    label: 'GPT-6 Astra',
    credits: TOP_HOLD,
    provider: 'openai',
    hint: 'Top tier — dearer per message',
  },
  {
    id: 'anthropic/claude-fable-5.1',
    label: 'Claude Fable 5.1',
    credits: TOP_HOLD,
    provider: 'anthropic',
    hint: 'Top tier — dearer per message',
  },
] as const

export const DEFAULT_PROMPT_CHAT_MODEL_ID: PromptChatModelId = 'anthropic/claude-opus-5.5'

const BY_ID = new Map(PROMPT_CHAT_MODELS.map(model => [model.id, model]))

export function isPromptChatModelId(value: string): value is PromptChatModelId {
  return BY_ID.has(value as PromptChatModelId)
}

export function getPromptChatModel(id: string | null | undefined): PromptChatModel {
  if (id && isPromptChatModelId(id)) return BY_ID.get(id)!
  return BY_ID.get(DEFAULT_PROMPT_CHAT_MODEL_ID)!
}

export function creditsForPromptChatModel(id: string | null | undefined): number {
  return getPromptChatModel(id).credits
}
