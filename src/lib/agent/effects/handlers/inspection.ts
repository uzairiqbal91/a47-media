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
  type PersistedAgentTurnState,
} from '@/lib/agent/durable/turn-state-store'

async function settleInspection(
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

/**
 * Load the turn state, run the inspection against it, and save the state back WHATEVER happens.
 *
 * ENG-1216 (ENG-575 item 3) — a paid tool counts its charge against the turn's ceiling the moment
 * the charge lands (`watchVideoCalls`, "whatever happens next"). The save used to run only after the
 * whole inspection returned, so a throw AFTER the vendor call — `markSucceeded` or `finalize`
 * failing on a ledger blip — dropped the increment and handed the turn a free extra paid watch. A
 * save that fails on the throw path is logged and never replaces the original error.
 */
async function runInspection(
  context: AgentEffectHandlerContext,
  execute: (
    client: ReturnType<typeof clientForAgentEffectHandler>,
    state: PersistedAgentTurnState,
  ) => ReturnType<typeof executeReadImageUrl>,
): Promise<AgentEffectHandlerOutcome> {
  const client = clientForAgentEffectHandler(context)
  const state = await loadAgentTurnState(client, context.task.id, context.workspaceId)
  let outcome: AgentEffectHandlerOutcome
  try {
    outcome = await settleInspection(context, () => execute(client, state))
  } catch (error) {
    try {
      await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
    } catch (saveError) {
      console.warn('[agent-effects] turn state not saved after a failed inspection', {
        taskId: context.task.id,
        error: saveError instanceof Error ? saveError.message : String(saveError),
      })
    }
    throw error
  }
  await saveAgentTurnState(client, context.task.id, context.workspaceId, state)
  return outcome
}

export const INSPECTION_EFFECT_HANDLERS = Object.freeze({
  read_image_url: async (context) => {
    if (context.operationKey !== 'analyze_image') {
      throw new Error(`Unsupported read_image_url operation: ${context.operationKey}`)
    }
    return await runInspection(context, (client, state) => executeReadImageUrl(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
  },
  read_attachment: async (context) => {
    if (context.operationKey !== 'analyze_attachment') {
      throw new Error(`Unsupported read_attachment operation: ${context.operationKey}`)
    }
    return await runInspection(context, (client, state) => executeReadAttachment(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
  },
  watch_video: async (context) => {
    if (context.operationKey !== 'analyze_video') {
      throw new Error(`Unsupported watch_video operation: ${context.operationKey}`)
    }
    return await runInspection(context, (client, state) => executeWatchVideo(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
  },
  // ENG-482 — a trend scan is an inspection: paid, read-only, persists nothing. Same shape as the
  // three above, and here for the same reason — the credit is taken before the vendor call.
  scan_trending: async (context) => {
    if (context.operationKey !== 'scan_social') {
      throw new Error(`Unsupported scan_trending operation: ${context.operationKey}`)
    }
    return await runInspection(context, (client, state) => executeScanTrending(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
  },
  // ENG-577 — an account listing is an inspection for the same reason a scan is: a paid, read-only
  // vendor call that persists nothing, whose credit is taken BEFORE the call.
  read_social_account: async (context) => {
    if (context.operationKey !== 'read_account_posts') {
      throw new Error(`Unsupported read_social_account operation: ${context.operationKey}`)
    }
    return await runInspection(context, (client, state) => executeReadSocialAccount(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      agentToolContextFromTurnState(context.task.id, state),
    ))
  },
}) satisfies Readonly<Partial<Record<
  'read_image_url' | 'read_attachment' | 'watch_video' | 'scan_trending' | 'read_social_account',
  AgentEffectHandler
>>>
