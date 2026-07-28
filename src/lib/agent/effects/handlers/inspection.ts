import {
  executeReadImageUrl,
  executeWatchVideo,
} from '@/lib/agent/agent-tools'
import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '@/lib/agent/effects/executor'
import { clientForAgentEffectHandler } from '@/lib/agent/effects/executor'
import {
  agentToolContextFromTurnState,
  loadAgentTurnState,
  saveAgentTurnState,
} from '@/lib/agent/durable/turn-state-store'

async function runInspection(
  context: AgentEffectHandlerContext,
  execute: () => ReturnType<typeof executeReadImageUrl>,
): Promise<AgentEffectHandlerOutcome> {
  await context.effects.beginSubmission()
  try {
    const result = await execute()
    const checkpoint = { completed: true as const }
    await context.effects.markSucceeded(checkpoint)
    await context.effects.finalize(result)
    return { state: 'succeeded', result }
  } catch (error) {
    await context.effects.markFailed(error)
    throw error
  }
}

function requireClient(context: AgentEffectHandlerContext) {
  return clientForAgentEffectHandler(context)
}

export const INSPECTION_EFFECT_HANDLERS = Object.freeze({
  read_image_url: async (context) => {
    if (context.operationKey !== 'analyze_image') {
      throw new Error(`Unsupported read_image_url operation: ${context.operationKey}`)
    }
    const client = requireClient(context)
    const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    const result = await runInspection(context, () => executeReadImageUrl(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
    await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
    return result
  },
  watch_video: async (context) => {
    if (context.operationKey !== 'analyze_video') {
      throw new Error(`Unsupported watch_video operation: ${context.operationKey}`)
    }
    const client = requireClient(context)
    const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    const result = await runInspection(context, () => executeWatchVideo(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
    await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
    return result
  },
}) satisfies Readonly<Partial<Record<'read_image_url' | 'watch_video', AgentEffectHandler>>>
