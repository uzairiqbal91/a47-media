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

function unavailable(name: string): never {
  throw new Error(`${name} social capability is not wired yet.`)
}

export function createDefaultSocialEffectCapabilities(): SocialEffectCapabilities {
  return {
    publishPlatform: async () => unavailable('publishPlatform'),
    finalizePublish: async () => unavailable('finalizePublish'),
  }
}

export const SOCIAL_EFFECT_HANDLERS = createSocialEffectHandlers(
  createDefaultSocialEffectCapabilities(),
)
