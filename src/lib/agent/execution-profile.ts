import type { SupabaseClient } from '@supabase/supabase-js'
import { MISSION_CONTROL_PREVIEW_MODEL } from '@/lib/mission-control/preview/agent-model'
import type { OpenRouterReasoning } from '@/lib/ai/openrouter'
import { CHAT_AGENT_SETTINGS } from '@/lib/ai/text-models'

export const AGENT_EXECUTION_PROFILES = ['workspace', 'mission_control_preview'] as const
export type AgentExecutionProfile = typeof AGENT_EXECUTION_PROFILES[number]
export interface AgentExecutionPolicy {
  modelId: string | null
  historyLimit: number
  stepLimit: number
  maxOutputTokensPerCall: number
  maxTurnOutputTokens: number | null
  cachePrompt: boolean
  allowAttachments: boolean
  generateTitle: boolean
  distillPreferences: boolean
}
// `modelId` here is the UNATTENDED model (automation, cron): a chat turn is moved off it by
// `agentModelFor` below (ENG-848). Kept on the policy so a trigger nobody measured stays on Sonnet.
const workspacePolicy = Object.freeze({ modelId: 'anthropic/claude-sonnet-4.5', historyLimit: 20, stepLimit: 15, maxOutputTokensPerCall: 4096, maxTurnOutputTokens: null, cachePrompt: true, allowAttachments: true, generateTitle: true, distillPreferences: true })
const previewPolicy = Object.freeze({ modelId: MISSION_CONTROL_PREVIEW_MODEL, historyLimit: 8, stepLimit: 5, maxOutputTokensPerCall: 1024, maxTurnOutputTokens: 1024, cachePrompt: false, allowAttachments: false, generateTitle: false, distillPreferences: false })

export function executionPolicyFor(profile: AgentExecutionProfile): Readonly<AgentExecutionPolicy> {
  if (profile === 'workspace') return workspacePolicy
  if (profile === 'mission_control_preview') return previewPolicy
  throw new Error('INVALID_AGENT_EXECUTION_PROFILE')
}
/**
 * ENG-848 — the model one agent turn runs on, and its thinking switch.
 *
 * Only a workspace CHAT turn takes {@link CHAT_AGENT_SETTINGS} (its own switch; see its note for
 * why it is still Sonnet). The morning routine (`automation`) and scheduled runs (`cron`) go through
 * the same loop and keep the policy's model: GPT-6 Sol was measured on the routine too and widened a
 * search its brief forbade on 12 of 12 steps. The cut is
 * `triggerType`, the same signal `meterTagFor` records, so the meter's `agent.chat` bucket is
 * exactly the set of turns that moved. A preview turn keeps its own evaluated model.
 */
export function agentModelFor(task: { executionProfile?: AgentExecutionProfile; triggerType: string }): {
  modelId: string | null
  reasoning?: OpenRouterReasoning
} {
  const profile = task.executionProfile ?? 'workspace'
  const policy = executionPolicyFor(profile)
  if (profile === 'workspace' && task.triggerType === 'chat') {
    return CHAT_AGENT_SETTINGS.reasoning
      ? { modelId: CHAT_AGENT_SETTINGS.model, reasoning: CHAT_AGENT_SETTINGS.reasoning }
      : { modelId: CHAT_AGENT_SETTINGS.model }
  }
  return { modelId: policy.modelId }
}
export function meterTagFor(task: { executionProfile?: AgentExecutionProfile; triggerType: string }): string {
  return task.executionProfile === 'mission_control_preview' ? 'agent.preview' : `agent.${task.triggerType}`
}
export function previewStepBudget(steps: readonly { usage: { outputTokens?: number } }[]) {
  // Unknown usage must not grant another full call's budget.
  const used = steps.reduce((sum, step) => sum + (typeof step.usage.outputTokens === 'number' && Number.isFinite(step.usage.outputTokens) && step.usage.outputTokens >= 0 ? step.usage.outputTokens : 1024), 0)
  return { maxOutputTokens: Math.max(0, 1024 - used), stop: used >= 1024 || steps.length >= 5 }
}
export async function assertWorkspaceExecutionTask(client: SupabaseClient, taskId: string): Promise<void> {
  const { data, error } = await client.from('agent_tasks').select('execution_profile').eq('id', taskId).maybeSingle()
  if (error || !data || data.execution_profile !== 'workspace') throw new Error('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
}
