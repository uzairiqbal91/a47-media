import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  AgentEffectHandler,
  AgentEffectHandlerContext,
  AgentEffectHandlerOutcome,
} from '../executor'
import { clientForAgentEffectHandler } from '../executor'

type VideoRoute = 'multi_scene' | 'avatar' | 'single_scene'
type PartialAction = 'retry_failed' | 'accept_partial'

export interface MediaEffectCapabilities {
  submitRender: (
    input: { contentOutputId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ resourceId: string }>
  observeRender: (
    input: { resourceId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ checkpoint: { resourceId: string }; result: unknown }>
  routeVideo: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ route: VideoRoute }>
  submitVideo: (
    input: {
      route: VideoRoute
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ resourceId: string }>
  observeVideo: (
    input: { resourceId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ checkpoint: { resourceId: string }; result: unknown }>
  synthesizeVoice: (
    input: { client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ resourceId: string }>
  submitAvatar: (
    input: {
      voiceResourceId: string
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ resourceId: string }>
  observeAvatar: (
    input: { resourceId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ checkpoint: { resourceId: string }; result: unknown }>
  cancelProvider: (
    input: { resourceId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{ resourceId: string; cancelled: boolean }>
  refund: (
    input: {
      resourceId: string
      cancelled: boolean
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ resourceId: string; refundedCredits: number }>
  deleteAsset: (
    input: {
      resourceId: string
      refundedCredits: number
      client: SupabaseClient
      context: AgentEffectHandlerContext
    },
  ) => Promise<{ checkpoint: { resourceId: string; deleted: boolean }; result: unknown }>
  retryPartial: (
    input: { contentOutputId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{
    checkpoint: { contentOutputId: string; action: 'retry_failed' }
    result: unknown
  }>
  acceptPartial: (
    input: { contentOutputId: string; client: SupabaseClient; context: AgentEffectHandlerContext },
  ) => Promise<{
    checkpoint: { contentOutputId: string; action: 'accept_partial' }
    result: unknown
  }>
}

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

function requireStringCheckpoint(
  checkpoint: Record<string, unknown>,
  key: string,
): string {
  const value = checkpoint[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Prior checkpoint is missing ${key}.`)
  }
  return value
}

function requireRoute(checkpoint: Record<string, unknown>): VideoRoute {
  const route = checkpoint.route
  if (route === 'multi_scene' || route === 'avatar' || route === 'single_scene') return route
  throw new Error('Prior checkpoint is missing route.')
}

async function runCheckpointed<T extends Record<string, unknown>>(
  context: AgentEffectHandlerContext,
  input: {
    submitted?: boolean
    run: () => Promise<T>
  },
): Promise<AgentEffectHandlerOutcome> {
  try {
    if (input.submitted) await context.effects.beginSubmission()
    const checkpoint = await input.run()
    await context.effects.markSucceeded(checkpoint)
    return { state: 'succeeded', result: checkpoint }
  } catch (error) {
    await context.effects.markFailed(error)
    throw error
  }
}

async function finalizeCheckpoint<T extends Record<string, unknown>>(
  context: AgentEffectHandlerContext,
  input: {
    run: () => Promise<{ checkpoint: T; result: unknown }>
  },
): Promise<AgentEffectHandlerOutcome> {
  const output = await input.run()
  await context.effects.markSucceeded(output.checkpoint)
  await context.effects.finalize(output.result)
  return { state: 'succeeded', result: output.result }
}

export function createMediaEffectHandlers(
  capabilities: MediaEffectCapabilities,
): Partial<Record<
  'render_video' | 'generate_video' | 'generate_avatar' | 'delete_avatar' | 'resolve_partial_video',
  AgentEffectHandler
>> {
  return {
    async render_video(context) {
      const client = serviceClientFromContext(context)
      if (context.operationKey === 'submit_render') {
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.submitRender({
            contentOutputId: stringArg(context.command.args, 'content_output_id'),
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'observe_render') {
        const submitted = await context.effects.getPriorCheckpoint('submit_render')
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.observeRender({
            resourceId: requireStringCheckpoint(submitted, 'resourceId'),
            client,
            context,
          }),
        })
      }
      throw new Error(`Unsupported render_video operation: ${context.operationKey}`)
    },

    async generate_video(context) {
      const client = serviceClientFromContext(context)
      if (context.operationKey === 'route') {
        return await runCheckpointed(context, {
          run: async () => await capabilities.routeVideo({ client, context }),
        })
      }
      if (context.operationKey === 'submit_generation') {
        const route = await context.effects.getPriorCheckpoint('route')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.submitVideo({
            route: requireRoute(route),
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'observe_generation') {
        const submitted = await context.effects.getPriorCheckpoint('submit_generation')
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.observeVideo({
            resourceId: requireStringCheckpoint(submitted, 'resourceId'),
            client,
            context,
          }),
        })
      }
      throw new Error(`Unsupported generate_video operation: ${context.operationKey}`)
    },

    async generate_avatar(context) {
      const client = serviceClientFromContext(context)
      if (context.operationKey === 'synthesize_voice') {
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.synthesizeVoice({ client, context }),
        })
      }
      if (context.operationKey === 'submit_avatar') {
        const voice = await context.effects.getPriorCheckpoint('synthesize_voice')
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.submitAvatar({
            voiceResourceId: requireStringCheckpoint(voice, 'resourceId'),
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'observe_avatar') {
        const submitted = await context.effects.getPriorCheckpoint('submit_avatar')
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.observeAvatar({
            resourceId: requireStringCheckpoint(submitted, 'resourceId'),
            client,
            context,
          }),
        })
      }
      throw new Error(`Unsupported generate_avatar operation: ${context.operationKey}`)
    },

    async delete_avatar(context) {
      const client = serviceClientFromContext(context)
      if (context.operationKey === 'cancel_provider') {
        return await runCheckpointed(context, {
          submitted: true,
          run: async () => await capabilities.cancelProvider({
            resourceId: stringArg(context.command.args, 'avatar_id'),
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'refund') {
        const cancelled = await context.effects.getPriorCheckpoint('cancel_provider')
        return await runCheckpointed(context, {
          run: async () => await capabilities.refund({
            resourceId: requireStringCheckpoint(cancelled, 'resourceId'),
            cancelled: cancelled.cancelled === true,
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'delete_asset') {
        const refunded = await context.effects.getPriorCheckpoint('refund')
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.deleteAsset({
            resourceId: requireStringCheckpoint(refunded, 'resourceId'),
            refundedCredits: Number(refunded.refundedCredits ?? 0),
            client,
            context,
          }),
        })
      }
      throw new Error(`Unsupported delete_avatar operation: ${context.operationKey}`)
    },

    async resolve_partial_video(context) {
      const client = serviceClientFromContext(context)
      const action = stringArg(context.command.args, 'action') as PartialAction
      const contentOutputId = stringArg(context.command.args, 'content_output_id')
      if (context.operationKey === 'retry_failed_scenes') {
        if (action !== 'retry_failed') {
          throw new Error('retry_failed_scenes requires action=retry_failed.')
        }
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.retryPartial({
            contentOutputId,
            client,
            context,
          }),
        })
      }
      if (context.operationKey === 'accept_partial_stitch') {
        if (action !== 'accept_partial') {
          throw new Error('accept_partial_stitch requires action=accept_partial.')
        }
        return await finalizeCheckpoint(context, {
          run: async () => await capabilities.acceptPartial({
            contentOutputId,
            client,
            context,
          }),
        })
      }
      throw new Error(`Unsupported resolve_partial_video operation: ${context.operationKey}`)
    },
  }
}

function unavailable(name: string): never {
  throw new Error(`${name} media capability is not wired yet.`)
}

export function createDefaultMediaEffectCapabilities(): MediaEffectCapabilities {
  return {
    submitRender: async () => unavailable('submitRender'),
    observeRender: async () => unavailable('observeRender'),
    routeVideo: async () => unavailable('routeVideo'),
    submitVideo: async () => unavailable('submitVideo'),
    observeVideo: async () => unavailable('observeVideo'),
    synthesizeVoice: async () => unavailable('synthesizeVoice'),
    submitAvatar: async () => unavailable('submitAvatar'),
    observeAvatar: async () => unavailable('observeAvatar'),
    cancelProvider: async () => unavailable('cancelProvider'),
    refund: async () => unavailable('refund'),
    deleteAsset: async () => unavailable('deleteAsset'),
    retryPartial: async () => unavailable('retryPartial'),
    acceptPartial: async () => unavailable('acceptPartial'),
  }
}

export const MEDIA_EFFECT_HANDLERS = createMediaEffectHandlers(
  createDefaultMediaEffectCapabilities(),
)
