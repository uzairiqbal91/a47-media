import { resolveAgentEffectApprovalAction } from './approval-actions'
import type { AgentEffectSuccessResponse } from './command-contracts'
import { executeAgentEffectCommand } from './executor'
import { DEFAULT_AGENT_EFFECT_HANDLERS } from './handlers/default'

export async function executeDefaultAgentEffectCommand(
  input: unknown,
): Promise<AgentEffectSuccessResponse> {
  return executeAgentEffectCommand(input, {
    handlers: DEFAULT_AGENT_EFFECT_HANDLERS,
    resolveCurrentApprovalAction: resolveAgentEffectApprovalAction,
  })
}
