import {
  executeFindVideoStills,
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
  claimTurnWatchVideoSlot,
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
      {
        ...agentToolContextFromTurnState(context.task.id, state),
        // ENG-1928 — parallel watches in one message each run here with their own `state`; the
        // ceiling is claimed against the stored count so at most three are charged.
        claimWatchVideoSlot: (max) => claimTurnWatchVideoSlot(
          client,
          context.task.id,
          context.workspaceId,
          max,
          context.effect.providerIdempotencyKey,
        ),
      },
    ))
  },
  // ENG-1936 — stills from a pasted video: an inspection's shape (charged first, settled once). The
  // stills are shown as their own agent message, written here where the conversation is known, under
  // an event key from the effect's own key so a replay never writes a second gallery.
  find_video_stills: async (context) => {
    if (context.operationKey !== 'extract_stills') {
      throw new Error(`Unsupported find_video_stills operation: ${context.operationKey}`)
    }
    return await runInspection(context, async (client, state) => {
      const result = await executeFindVideoStills(
        context.command.args,
        { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
        client,
        context.effect.providerIdempotencyKey,
        agentToolContextFromTurnState(context.task.id, state),
      )
      await writeStillsGallery(context, client, result).catch((error) => {
        console.error('[agent-effects] stills gallery not written', { taskId: context.task.id, error: error instanceof Error ? error.message : String(error) })
      })
      return result
    })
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
  'read_image_url' | 'read_attachment' | 'watch_video' | 'find_video_stills' | 'scan_trending' | 'read_social_account',
  AgentEffectHandler
>>>

/**
 * ENG-1936 — the stills' gallery: one agent message whose metadata names the stored stills (signed
 * on every history read, `messages/route.ts`). Only paths under this workspace's own prefix are
 * written; a result with none writes nothing.
 */
async function writeStillsGallery(
  context: AgentEffectHandlerContext,
  client: ReturnType<typeof clientForAgentEffectHandler>,
  result: Awaited<ReturnType<typeof executeFindVideoStills>>,
): Promise<void> {
  const conversationId = context.task.conversationId
  if (!result.success || !conversationId) return
  const { isChatStillPath } = await import('@/lib/content/chat-video-stills')
  const raw = (result.data as { paths?: Array<{ path?: unknown; at?: unknown }> } | undefined)?.paths ?? []
  const stills = raw
    .filter((still): still is { path: string; at: number } => isChatStillPath(still.path, context.workspaceId) && typeof still.at === 'number')
    .slice(0, 6)
    .map((still) => ({ path: still.path, at: Math.max(0, Math.floor(still.at)) }))
  if (stills.length === 0) return
  const { createMessageStore } = await import('@/lib/agent/durable/message-store')
  const { createHash } = await import('node:crypto')
  const key = createHash('sha256').update(context.effect.providerIdempotencyKey).digest('hex').slice(0, 32)
  await createMessageStore(client as never).upsertTaskMessage({
    taskId: context.task.id,
    workspaceId: context.workspaceId,
    conversationId,
    eventKey: `video-stills:${key}`,
    role: 'agent',
    content: `${stills.length} still${stills.length === 1 ? '' : 's'} from the video`,
    metadata: { taskId: context.task.id, videoStills: stills },
  })
}
