/**
 * ENG-1182 — `make_reel` in the effect executor: one operation, `start_reel`. It charges, records the
 * chat reel and hands it to the background; the submission begins before the charge, so a step that
 * dies after contact is observed, never blindly retried or refunded (critical-invariants).
 */
import type { AgentEffectHandler, AgentEffectHandlerContext, AgentEffectHandlerOutcome } from '@/lib/agent/effects/executor'
import { clientForAgentEffectHandler } from '@/lib/agent/effects/executor'
import { executeMakeReel, executeMakeSlideshow } from '@/lib/agent/make-reel-tool'

async function startReel(context: AgentEffectHandlerContext): Promise<AgentEffectHandlerOutcome> {
  if (context.operationKey !== 'start_reel') throw new Error(`Unsupported make_reel operation: ${context.operationKey}`)
  const client = clientForAgentEffectHandler(context)
  await context.effects.beginSubmission()
  try {
    const result = await executeMakeReel(
      context.command.args,
      { workspaceId: context.workspaceId, actorUserId: context.actorUserId },
      client,
      context.effect.providerIdempotencyKey,
      context.task.conversationId ?? null,
      context.task.id,
    )
    await context.effects.markSucceeded({ completed: true })
    await context.effects.finalize(result)
    return { state: 'succeeded', result }
  } catch (error) {
    await context.effects.markFailed(error)
    throw error
  }
}

async function startSlideshow(context: AgentEffectHandlerContext): Promise<AgentEffectHandlerOutcome> {
  if (context.operationKey !== 'start_slideshow') throw new Error(`Unsupported make_slideshow operation: ${context.operationKey}`)
  const client = clientForAgentEffectHandler(context)
  await context.effects.beginSubmission()
  try {
    const result = await executeMakeSlideshow(context.command.args, { workspaceId: context.workspaceId }, client, context.task.conversationId ?? null)
    await context.effects.markSucceeded({ completed: true })
    await context.effects.finalize(result)
    return { state: 'succeeded', result }
  } catch (error) {
    await context.effects.markFailed(error)
    throw error
  }
}

export const REEL_EFFECT_HANDLERS = Object.freeze({
  make_reel: startReel,
  make_slideshow: startSlideshow,
}) satisfies Readonly<Record<string, AgentEffectHandler>>
