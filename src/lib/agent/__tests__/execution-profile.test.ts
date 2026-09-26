import { describe, expect, it } from 'vitest'
import { CHAT_AGENT_SETTINGS } from '@/lib/ai/text-models'
import { agentModelFor, executionPolicyFor, meterTagFor, previewStepBudget, assertWorkspaceExecutionTask } from '../execution-profile'

describe('persisted execution policies', () => {
  it('keeps production call limits and trigger-derived metering', () => {
    expect(executionPolicyFor('workspace')).toEqual({ modelId: 'anthropic/claude-sonnet-4.5', historyLimit: 20, stepLimit: 15, maxOutputTokensPerCall: 4096, maxTurnOutputTokens: null, cachePrompt: true, allowAttachments: true, generateTitle: true, distillPreferences: true })
    for (const triggerType of ['chat', 'cron', 'automation']) expect(meterTagFor({ executionProfile: 'workspace', triggerType })).toBe(`agent.${triggerType}`)
  })
  it('ENG-848 — a workspace CHAT turn takes the chat setting (Sonnet until the widen guard lands)', () => {
    expect(agentModelFor({ executionProfile: 'workspace', triggerType: 'chat' })).toEqual({ modelId: CHAT_AGENT_SETTINGS.model, ...(CHAT_AGENT_SETTINGS.reasoning ? { reasoning: CHAT_AGENT_SETTINGS.reasoning } : {}) })
    // A task row with no profile is a workspace task (agent-turn defaults it the same way).
    expect(agentModelFor({ triggerType: 'chat' }).modelId).toBe(CHAT_AGENT_SETTINGS.model)
    expect(agentModelFor({ triggerType: 'chat' })).toEqual({ modelId: 'anthropic/claude-sonnet-4.5' })
    expect(agentModelFor({ triggerType: 'chat' })).not.toHaveProperty('reasoning')
  })
  it('ENG-848 — the morning routine and scheduled runs stay on Sonnet 4.5 with no reasoning field', () => {
    for (const triggerType of ['automation', 'cron']) {
      const model = agentModelFor({ executionProfile: 'workspace', triggerType })
      expect(model).toEqual({ modelId: 'anthropic/claude-sonnet-4.5' })
      expect(model).not.toHaveProperty('reasoning')
    }
  })
  it('ENG-848 — a preview chat keeps its own evaluated model', () => {
    expect(agentModelFor({ executionProfile: 'mission_control_preview', triggerType: 'chat' })).toEqual({ modelId: 'google/gemini-3.5-flash-lite' })
  })
  it('fails closed on unknown profiles and uses only the evaluated preview model', () => {
    expect(() => executionPolicyFor('forged' as 'workspace')).toThrow()
    expect(executionPolicyFor('mission_control_preview')).toEqual({ modelId: 'google/gemini-3.5-flash-lite', historyLimit: 8, stepLimit: 5, maxOutputTokensPerCall: 1024, maxTurnOutputTokens: 1024, cachePrompt: false, allowAttachments: false, generateTitle: false, distillPreferences: false })
    expect(meterTagFor({ executionProfile: 'mission_control_preview', triggerType: 'chat' })).toBe('agent.preview')
  })
  it('subtracts every prior output from the turn budget and stops at either bound', () => {
    expect(previewStepBudget([{ usage: { outputTokens: 600 } }, { usage: { outputTokens: 400 } }])).toEqual({ maxOutputTokens: 24, stop: false })
    expect(previewStepBudget([{ usage: { outputTokens: 1024 } }]).stop).toBe(true)
    expect(previewStepBudget(Array.from({ length: 5 }, () => ({ usage: { outputTokens: 1 } }))).stop).toBe(true)
  })
  it('rejects a persisted preview task before production dispatch', async () => {
    const client = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { execution_profile: 'mission_control_preview' }, error: null }) }) }) }) }
    await expect(assertWorkspaceExecutionTask(client as never, 'task')).rejects.toThrow('PREVIEW_PRODUCTION_DISPATCH_FORBIDDEN')
  })
})
