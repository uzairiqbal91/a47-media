import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '../executor'
import { clientForAgentEffectHandler } from '../executor'

export type PublishPlatform = 'youtube' | 'tiktok' | 'facebook' | 'instagram' | 'linkedin' | 'x'
export type PublishPlatformStatus = 'published' | 'already_published' | 'skipped'

export interface PublishPlatformResult {
  platform: PublishPlatform
  status: PublishPlatformStatus
  postId?: string | null
  errorId?: string
}

export interface SocialEffectCapabilities {
  executeTool?: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<unknown>
  publishPlatform: (
    input: {
      platform: PublishPlatform
      contentOutputId: string
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{
    checkpoint: {
      platform: PublishPlatform
      status: PublishPlatformStatus
      postId?: string | null
    }
    result: PublishPlatformResult
  }>
  finalizePublish: (
    input: {
      contentOutputId: string
      results: PublishPlatformResult[]
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<unknown>
}

const PUBLISH_OPERATIONS: readonly PublishPlatform[] = [
  'youtube',
  'tiktok',
  'facebook',
  'instagram',
  'linkedin',
  'x',
]

function serviceClientFromContext(context: AgentEffectHandlerContext): SupabaseClient {
  try {
    return clientForAgentEffectHandler(context)
  } catch {
    return {} as SupabaseClient
  }
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key]
  return typeof value === 'string' ? value.trim() : ''
}

function platformFromOperation(operationKey: string): PublishPlatform {
  if (PUBLISH_OPERATIONS.includes(operationKey as PublishPlatform)) {
    return operationKey as PublishPlatform
  }
  throw new Error(`Unsupported publish_content operation: ${operationKey}`)
}

function requestedPlatforms(context: AgentEffectHandlerContext): Set<string> {
  const value = context.command.args.platforms
  if (!Array.isArray(value)) return new Set()
  return new Set(value.map(String))
}

function isFinalPublishOperation(operationKey: string): boolean {
  return operationKey === PUBLISH_OPERATIONS[PUBLISH_OPERATIONS.length - 1]
}

export function createSocialEffectHandlers(
  capabilities: SocialEffectCapabilities,
): Partial<Record<'publish_content', AgentEffectHandler>> {
  return {
    async publish_content(context): Promise<AgentEffectHandlerOutcome> {
      const client = serviceClientFromContext(context)
      const platform = platformFromOperation(context.operationKey)
      const contentOutputId = stringArg(context.command.args, 'content_output_id')
      const platforms = requestedPlatforms(context)
      let publishResult: PublishPlatformResult

      try {
        // ENG-536 — the short-circuit STAYS, and here is the measured reason. The per-operation
        // path calls `finalizePublish` only on the LAST operation key ('x'), with
        // `results: [publishResult]` — the current operation's result alone. It has no way to see
        // the other five platforms' checkpoints, so a six-platform publish would report exactly one
        // platform in its tool result. Removing the short-circuit before `finalizePublish` can read
        // prior checkpoints would break the six-platform contract, not fix it. What DID change is
        // the other side of the branch: `executeTool` reaches `executePublishContent`, which now
        // publishes through `publishContentOutputHeadless` instead of writing a row the CHECK
        // constraint rejects and calling the piece published.
        if (capabilities.executeTool) {
          if (context.operationKey === PUBLISH_OPERATIONS[0]) {
            await context.effects.beginSubmission()
            const result = await capabilities.executeTool({ client, context })
            const status: PublishPlatformStatus = platforms.has(platform) ? 'published' : 'skipped'
            await context.effects.markSucceeded({ platform, status })
            await context.effects.finalize(result)
            return { state: 'succeeded', result }
          }
          // EVERY OTHER OPERATION KEY IS A NO-OP while `executeTool` owns the publish.
          //
          // This early return is the ENG-536 review's finding, and it was a live defect the moment
          // `publishPlatform` stopped being a `throw`. The executor dispatches all six operation
          // keys. Only key 0 was short-circuited, so keys 1-5 fell through to the branch below —
          // and for a REQUESTED platform that called `publishPlatform`, a SECOND publish attempt
          // for a piece operation 0 had already submitted. (`try_claim_post_upload` would have
          // refused it, so no second live post, but the attempt is still wrong.) Worse, the LAST
          // key ('x') then called `finalizePublish` with only its own result and
          // `effects.finalize()`d it OVER operation 0's correct one, so a one-platform publish
          // reported the wrong platform and the wrong outcome.
          //
          // The checkpoint says `skipped` because the closed enum has no word for "another
          // operation owns this". That is the same value this handler has always recorded for a
          // platform the caller did not request, and operation 0's checkpoint plus the finalized
          // tool result carry the real per-platform outcome.
          await context.effects.markSucceeded({ platform, status: 'skipped' })
          return { state: 'succeeded', result: { platform, status: 'skipped' } }
        }
        if (!platforms.has(platform)) {
          publishResult = { platform, status: 'skipped' }
          await context.effects.markSucceeded({
            platform,
            status: 'skipped',
          })
        } else {
          await context.effects.beginSubmission()
          const published = await capabilities.publishPlatform({
            platform,
            contentOutputId,
            client,
            context,
          })
          publishResult = published.result
          await context.effects.markSucceeded(published.checkpoint)
        }
      } catch (error) {
        await context.effects.markFailed(error)
        throw error
      }

      if (isFinalPublishOperation(context.operationKey)) {
        const final = await capabilities.finalizePublish({
          contentOutputId,
          results: [publishResult],
          client,
          context,
        })
        await context.effects.finalize(final)
      }

      return { state: 'succeeded', result: publishResult }
    },
  }
}

async function executeSocialTool(
  input: { client: SupabaseClient; context: AgentEffectHandlerContext },
): Promise<unknown> {
  const { executeAgentEffectTool } = await import('../../agent-tools')
  const {
    agentToolContextFromTurnState,
    loadAgentTurnState,
    saveAgentTurnState,
  } = await import('../../durable/turn-state-store')
  const state = await loadAgentTurnState(
    input.client,
    input.context.task.id,
    input.context.workspaceId,
  )
  const result = await executeAgentEffectTool(
    'publish_content',
    input.context.command.args,
    input.context.workspaceId,
    input.context.actorUserId,
    input.client,
    input.context.task.conversationId,
    agentToolContextFromTurnState(input.context.task.id, state),
  )
  await saveAgentTurnState(
    input.client,
    input.context.task.id,
    input.context.workspaceId,
    state,
  )
  return result
}

/**
 * ENG-536 — the per-platform capability, through the ONE server-side publisher.
 *
 * It replaces a placeholder that threw (`stagedCapabilityOnly`), so nothing that used to work
 * stops working; what changes is that the six-operation path now HAS an implementation instead of
 * a stub, and that implementation is the same `publishContentOutputHeadless` the HTTP route and the
 * daily-routine cron use. There is exactly one gate stack.
 *
 * REACHABILITY, stated plainly. `createDefaultSocialEffectCapabilities` still supplies
 * `executeTool`, so the default handler short-circuits on the first operation key and runs the tool
 * once — see the note on that branch below for why removing it would break the six-platform
 * contract. These capabilities are therefore live for a caller that INJECTS them without
 * `executeTool` (the staged path, and the handler tests), and are the implementation the
 * short-circuit would be removed in favour of once `finalizePublish` can see every platform's
 * checkpoint rather than only the last operation's result.
 *
 * Dynamic import, not static: `publish-headless` signs Supabase Storage URLs, and this module sits
 * close enough to the workflow runtime that a static edge would be a build failure `tsc` and vitest
 * cannot see.
 */
async function publishOnePlatform(input: {
  platform: PublishPlatform
  contentOutputId: string
  client: SupabaseClient
  context: AgentEffectHandlerContext
}): Promise<{
  checkpoint: { platform: PublishPlatform; status: PublishPlatformStatus; postId?: string | null }
  result: PublishPlatformResult
}> {
  const { platform, contentOutputId, client, context } = input

  if (platform !== 'instagram') {
    // Not a refusal and not a failure: the other five destinations have no headless publisher
    // wired yet, and saying "skipped" with a reason is the honest report. Inventing a success here
    // would put a piece in the operator's "published" list that never left the building — the exact
    // false record this unit removed from `executePublishContent`.
    const result: PublishPlatformResult = { platform, status: 'skipped', errorId: 'platform_not_wired' }
    return { checkpoint: { platform, status: 'skipped' }, result }
  }

  const { publishContentOutputHeadless } = await import('@/lib/social/publish-headless')
  const outcome = await publishContentOutputHeadless(client, {
    contentOutputId,
    workspaceId: context.workspaceId,
    platform: 'instagram',
    actorUserId: context.actorUserId,
    publisherUserId: context.actorUserId,
    reason: {
      kind: 'agent_tool',
      taskId: context.task.id,
      approvalId: context.command.toolCallId,
    },
  })

  if (outcome.ok) {
    return {
      checkpoint: { platform, status: 'published', postId: outcome.externalId },
      result: { platform, status: 'published', postId: outcome.externalId },
    }
  }

  // A LOST provider response is indeterminate, never failed. Throwing would mark the effect failed
  // and invite the executor to run it again, which is the double-publish. The closed checkpoint
  // enum has no word for "maybe", so it records the only non-success value it has and the reason
  // travels on `errorId`, which is what `finalizePublish` turns into a sentence a person reads.
  const errorId = outcome.submitted === 'unknown' ? 'submitted_unknown' : outcome.refusal.code
  return {
    checkpoint: { platform, status: 'skipped' },
    result: { platform, status: 'skipped', errorId },
  }
}

/** Turn the per-platform results into the tool's existing output-contract shape. */
async function finalizeSocialPublish(input: {
  contentOutputId: string
  results: PublishPlatformResult[]
  client: SupabaseClient
  context: AgentEffectHandlerContext
}): Promise<unknown> {
  const published = input.results.filter((r) => r.status !== 'skipped').map((r) => r.platform)
  const skipped = input.results.filter((r) => r.status === 'skipped')

  if (skipped.length > 0) {
    const went = published.length > 0 ? `Submitted to ${published.join(', ')}. ` : ''
    const detail = skipped
      .map((r) =>
        r.errorId === 'submitted_unknown'
          ? `${r.platform}: submitted, but the provider response was lost — it may have published. Do not retry; check the account.`
          : `${r.platform}: not published (${r.errorId ?? 'refused'}).`,
      )
      .join(' ')
    return { success: false, error: `${went}${detail}` }
  }

  return {
    success: true,
    data: {
      contentOutputId: input.contentOutputId,
      platforms: published,
      // NOT 'published'. The post is with the provider; settlement (webhook / poll cron) is what
      // makes the piece published.
      status: 'uploading',
    },
  }
}

export function createDefaultSocialEffectCapabilities(): SocialEffectCapabilities {
  return {
    executeTool: executeSocialTool,
    publishPlatform: publishOnePlatform,
    finalizePublish: finalizeSocialPublish,
  }
}

export const SOCIAL_EFFECT_HANDLERS = createSocialEffectHandlers(
  createDefaultSocialEffectCapabilities(),
)
