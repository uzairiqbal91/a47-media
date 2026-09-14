import type { SupabaseClient } from '@supabase/supabase-js'
import { MISSION_CONTROL_PREVIEW_MODEL } from '@/lib/mission-control/preview/agent-model'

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
const workspacePolicy = Object.freeze({ modelId: 'anthropic/claude-sonnet-4.5', historyLimit: 20, stepLimit: 15, maxOutputTokensPerCall: 4096, maxTurnOutputTokens: null, cachePrompt: true, allowAttachments: true, generateTitle: true, distillPreferences: true })
const previewPolicy = Object.freeze({ modelId: MISSION_CONTROL_PREVIEW_MODEL, historyLimit: 8, stepLimit: 5, maxOutputTokensPerCall: 1024, maxTurnOutputTokens: 1024, cachePrompt: false, allowAttachments: false, generateTitle: false, distillPreferences: false })

export function executionPolicyFor(profile: AgentExecutionProfile): Readonly<AgentExecutionPolicy> {
  if (profile === 'workspace') return workspacePolicy
  if (profile === 'mission_control_preview') return previewPolicy
  throw new Error('INVALID_AGENT_EXECUTION_PROFILE')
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
