import {
  executeReadAttachment,
  executeReadImageUrl,
  executeReadSocialAccount,
  executeScanTrending,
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
  read_attachment: async (context) => {
    if (context.operationKey !== 'analyze_attachment') {
      throw new Error(`Unsupported read_attachment operation: ${context.operationKey}`)
    }
    const client = requireClient(context)
    const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    const result = await runInspection(context, () => executeReadAttachment(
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
  // ENG-482 — a trend scan is an inspection: paid, read-only, persists nothing. Same shape as the
  // three above, and here for the same reason — the credit is taken before the vendor call.
  scan_trending: async (context) => {
    if (context.operationKey !== 'scan_social') {
      throw new Error(`Unsupported scan_trending operation: ${context.operationKey}`)
    }
    const client = requireClient(context)
    const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    const result = await runInspection(context, () => executeScanTrending(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
    await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
    return result
  },
  // ENG-577 — an account listing is an inspection for the same reason a scan is: a paid, read-only
  // vendor call that persists nothing, whose credit is taken BEFORE the call.
  read_social_account: async (context) => {
    if (context.operationKey !== 'read_account_posts') {
      throw new Error(`Unsupported read_social_account operation: ${context.operationKey}`)
    }
    const client = requireClient(context)
    const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
    const result = await runInspection(context, () => executeReadSocialAccount(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
    await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
    return result
  },
}) satisfies Readonly<Partial<Record<
  'read_image_url' | 'read_attachment' | 'watch_video' | 'scan_trending' | 'read_social_account',
  AgentEffectHandler
>>>
