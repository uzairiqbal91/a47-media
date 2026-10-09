/**
 * Client fetch for Power Studio prompt chat.
 */

import {
  creditsForPromptChatModel,
  DEFAULT_PROMPT_CHAT_MODEL_ID,
  type PromptChatModelId,
} from '@/lib/power-studio/prompt-models'
import {
  extractSuggestedPrompt,
  type PromptChatMessage,
  type PromptChatTarget,
} from '@/lib/power-studio/prompt-chat'
import { formatUsageDollars } from '@/lib/usage/prices'

export type PromptChatSendResult =
  | { ok: true; reply: string; creditsCharged: number; suggestedPrompt: string | null }
  | { ok: false; message: string; status?: number }

export async function sendPromptChatTurn(args: {
  modelId: PromptChatModelId
  messages: PromptChatMessage[]
  currentPrompt: string
  target: PromptChatTarget
  fetchImpl?: typeof fetch
}): Promise<PromptChatSendResult> {
  const fetchFn = args.fetchImpl ?? fetch
  const res = await fetchFn('/api/power-studio/prompt-chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      modelId: args.modelId,
      messages: args.messages,
      currentPrompt: args.currentPrompt,
      targetKind: args.target.kind,
      targetModelId: args.target.modelId,
      options: args.target.options ?? {},
      references: args.target.references.map(ref => ({
        token: ref.token,
        kind: ref.kind,
        label: ref.label,
        previewUrl: ref.previewUrl,
      })),
    }),
  })
  const body = (await res.json().catch(() => null)) as {
    error?: string
    reply?: string
    creditsCharged?: number
    suggestedPrompt?: string | null
  } | null
  if (!res.ok) {
    return {
      ok: false,
      message: body?.error ?? 'Prompt chat failed',
      status: res.status,
    }
  }
  const reply = body?.reply?.trim()
  if (!reply) return { ok: false, message: 'Empty reply from the model' }
  return {
    ok: true,
    reply,
    creditsCharged: body?.creditsCharged ?? creditsForPromptChatModel(args.modelId),
    suggestedPrompt: body?.suggestedPrompt ?? extractSuggestedPrompt(reply),
  }
}

export function promptChatSendLabel(modelId: PromptChatModelId | string, busy: boolean): string {
  if (busy) return 'Sending…'
  // ENG-1142: the per-message HOLD in usage cents; the charge settles to the exact cost.
  return `Send · up to ${formatUsageDollars(creditsForPromptChatModel(modelId))}`
}

export { DEFAULT_PROMPT_CHAT_MODEL_ID } from '@/lib/power-studio/prompt-models'
export { extractSuggestedPrompt, resolvePromptChatTarget } from '@/lib/power-studio/prompt-chat'
export type { PromptChatMessage, PromptChatTarget } from '@/lib/power-studio/prompt-chat'
