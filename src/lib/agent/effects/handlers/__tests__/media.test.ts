import { describe, expect, it, vi } from 'vitest'

import {
  createMediaEffectHandlers,
  type MediaEffectCapabilities,
} from '../media'
import type {
  AgentEffectHandlerContext,
  AgentEffectHandlerEffects,
} from '../../executor'
import type { AgentToolName } from '@/lib/agent/tool-registry'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const RESOURCE_ID = '30000000-0000-4000-8000-000000000003'

function effects(
  prior: Record<string, Record<string, unknown>> = {},
): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async (_externalId) => undefined),
    markSucceeded: vi.fn(async (_value) => undefined),
    markFailed: vi.fn(async (_value) => undefined),
    markCancelled: vi.fn(async (_value) => undefined),
    finalize: vi.fn(async (_value) => undefined),
    getPriorCheckpoint: vi.fn(async (key) => {
      const checkpoint = prior[key]
      if (!checkpoint) throw new Error(`missing ${key}`)
      return checkpoint
    }),
  }
}

function context(
  toolName: AgentToolName,
  operationKey: string,
  args: Record<string, unknown>,
  effectApi: AgentEffectHandlerEffects,
): AgentEffectHandlerContext {
  return {
    command: {
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'call-1',
      toolName,
      toolVersion: 1,
      operationKey,
      args,
    },
    task: {
      id: TASK_ID,
      workspaceId: '50000000-0000-4000-8000-000000000005',
      actorUserId: '60000000-0000-4000-8000-000000000006',
      conversationId: '70000000-0000-4000-8000-000000000007',
      runtime: 'workflow-agent-v1',
      status: 'running',
      cancelRequestedAt: null,
    },
    workspaceId: '50000000-0000-4000-8000-000000000005',
    actorUserId: '60000000-0000-4000-8000-000000000006',
    operationKey,
    canonicalArgsHash: 'hash',
    maxCredits: 10,
    privateArgAllowedFields: [],
    effect: { id: EFFECT_ID, providerIdempotencyKey: 'provider-key' },
    operation: {
      id: '80000000-0000-4000-8000-000000000008',
      operationKey,
      state: 'claimed',
      externalId: null,
    },
    effects: effectApi,
  }
}

function capabilities(): MediaEffectCapabilities {
  return {
    submitRender: vi.fn(async () => ({ resourceId: RESOURCE_ID })),
    observeRender: vi.fn(async () => ({
      checkpoint: { resourceId: RESOURCE_ID },
      result: { success: true as const, data: { contentOutputId: RESOURCE_ID, status: 'rendered' } },
    })),
    routeVideo: vi.fn(async () => ({ route: 'single_scene' as const })),
    submitVideo: vi.fn(async () => ({ resourceId: RESOURCE_ID })),
    observeVideo: vi.fn(async () => ({
      checkpoint: { resourceId: RESOURCE_ID },
      result: { success: true as const, data: { route: 'single_scene', id: RESOURCE_ID, status: 'completed' } },
    })),
    synthesizeVoice: vi.fn(async () => ({ resourceId: RESOURCE_ID })),
    submitAvatar: vi.fn(async () => ({ resourceId: RESOURCE_ID })),
    observeAvatar: vi.fn(async () => ({
      checkpoint: { resourceId: RESOURCE_ID },
      result: { success: true as const, data: { id: RESOURCE_ID, status: 'completed' } },
    })),
    cancelProvider: vi.fn(async () => ({ resourceId: RESOURCE_ID, cancelled: true })),
    refund: vi.fn(async () => ({ resourceId: RESOURCE_ID, refundedCredits: 4 })),
    deleteAsset: vi.fn(async () => ({
      checkpoint: { resourceId: RESOURCE_ID, deleted: true },
      result: { success: true as const, data: { id: RESOURCE_ID, deleted: true } },
    })),
    retryPartial: vi.fn(async () => ({
      checkpoint: { contentOutputId: RESOURCE_ID, action: 'retry_failed' as const },
      result: { success: true as const, data: { contentOutputId: RESOURCE_ID, action: 'retry_failed' } },
    })),
    acceptPartial: vi.fn(async () => ({
      checkpoint: { contentOutputId: RESOURCE_ID, action: 'accept_partial' as const },
      result: { success: true as const, data: { contentOutputId: RESOURCE_ID, action: 'accept_partial' } },
    })),
  }
}

describe('media effect handlers', () => {
  it('submits and observes render_video through stable resource checkpoints', async () => {
    const caps = capabilities()
    const handlers = createMediaEffectHandlers(caps)
    const submitApi = effects()
    await handlers.render_video!(context(
      'render_video',
      'submit_render',
      { content_output_id: RESOURCE_ID },
      submitApi,
    ))
    expect(submitApi.beginSubmission).toHaveBeenCalledTimes(1)
    expect(submitApi.markSucceeded).toHaveBeenCalledWith({ resourceId: RESOURCE_ID })

    const observeApi = effects({ submit_render: { resourceId: RESOURCE_ID } })
    await handlers.render_video!(context(
      'render_video',
      'observe_render',
      { content_output_id: RESOURCE_ID },
      observeApi,
    ))
    expect(caps.observeRender).toHaveBeenCalledWith(expect.objectContaining({ resourceId: RESOURCE_ID }))
    expect(observeApi.finalize).toHaveBeenCalledTimes(1)
  })

  it('keeps generate_video route, submit, and observe as separate operations', async () => {
    const caps = capabilities()
    const handlers = createMediaEffectHandlers(caps)
    const routeApi = effects()
    await handlers.generate_video!(context('generate_video', 'route', { prompt: 'make a clip' }, routeApi))
    expect(routeApi.beginSubmission).not.toHaveBeenCalled()
    expect(routeApi.markSucceeded).toHaveBeenCalledWith({ route: 'single_scene' })

    const submitApi = effects({ route: { route: 'single_scene' } })
    await handlers.generate_video!(context('generate_video', 'submit_generation', { prompt: 'make a clip' }, submitApi))
    expect(submitApi.beginSubmission).toHaveBeenCalledTimes(1)
    expect(submitApi.markSucceeded).toHaveBeenCalledWith({ resourceId: RESOURCE_ID })

    const observeApi = effects({ submit_generation: { resourceId: RESOURCE_ID } })
    await handlers.generate_video!(context('generate_video', 'observe_generation', { prompt: 'make a clip' }, observeApi))
    expect(observeApi.finalize).toHaveBeenCalledTimes(1)
  })

  it('splits avatar generation into voice, provider submit, and observation', async () => {
    const caps = capabilities()
    const handlers = createMediaEffectHandlers(caps)
    const voiceApi = effects()
    await handlers.generate_avatar!(context('generate_avatar', 'synthesize_voice', {
      avatar_source: 'preset',
      preset_id: 'presenter',
      script: 'hello',
      voice_slug: 'aiden',
    }, voiceApi))
    expect(voiceApi.beginSubmission).toHaveBeenCalledTimes(1)
    expect(voiceApi.markSucceeded).toHaveBeenCalledWith({ resourceId: RESOURCE_ID })

    const submitApi = effects({ synthesize_voice: { resourceId: RESOURCE_ID } })
    await handlers.generate_avatar!(context('generate_avatar', 'submit_avatar', {
      avatar_source: 'preset',
      preset_id: 'presenter',
      script: 'hello',
      voice_slug: 'aiden',
    }, submitApi))
    expect(caps.submitAvatar).toHaveBeenCalledWith(expect.objectContaining({ voiceResourceId: RESOURCE_ID }))
  })

  it('settles delete_avatar cancellation, refund, and deletion independently', async () => {
    const caps = capabilities()
    const handlers = createMediaEffectHandlers(caps)
    const cancelApi = effects()
    await handlers.delete_avatar!(context('delete_avatar', 'cancel_provider', { avatar_id: RESOURCE_ID }, cancelApi))
    expect(cancelApi.markSucceeded).toHaveBeenCalledWith({ resourceId: RESOURCE_ID, cancelled: true })

    const refundApi = effects({ cancel_provider: { resourceId: RESOURCE_ID, cancelled: true } })
    await handlers.delete_avatar!(context('delete_avatar', 'refund', { avatar_id: RESOURCE_ID }, refundApi))
    expect(refundApi.markSucceeded).toHaveBeenCalledWith({ resourceId: RESOURCE_ID, refundedCredits: 4 })

    const deleteApi = effects({ refund: { resourceId: RESOURCE_ID, refundedCredits: 4 } })
    await handlers.delete_avatar!(context('delete_avatar', 'delete_asset', { avatar_id: RESOURCE_ID }, deleteApi))
    expect(deleteApi.finalize).toHaveBeenCalledTimes(1)
  })

  it('routes partial-video retry and accept actions to distinct terminal operations', async () => {
    const caps = capabilities()
    const handlers = createMediaEffectHandlers(caps)
    const retryApi = effects()
    await handlers.resolve_partial_video!(context('resolve_partial_video', 'retry_failed_scenes', {
      content_output_id: RESOURCE_ID,
      action: 'retry_failed',
      confirm: true,
    }, retryApi))
    expect(caps.retryPartial).toHaveBeenCalledTimes(1)
    expect(retryApi.finalize).toHaveBeenCalledTimes(1)

    const acceptApi = effects()
    await handlers.resolve_partial_video!(context('resolve_partial_video', 'accept_partial_stitch', {
      content_output_id: RESOURCE_ID,
      action: 'accept_partial',
      confirm: true,
    }, acceptApi))
    expect(caps.acceptPartial).toHaveBeenCalledTimes(1)
    expect(acceptApi.finalize).toHaveBeenCalledTimes(1)
  })

  it('marks submit failures after the pre-submit fence instead of returning a duplicate resource', async () => {
    const caps = capabilities()
    vi.mocked(caps.submitVideo).mockRejectedValueOnce(new Error('accepted response lost'))
    const api = effects({ route: { route: 'single_scene' } })

    await expect(createMediaEffectHandlers(caps).generate_video!(
      context('generate_video', 'submit_generation', { prompt: 'make a clip' }, api),
    )).rejects.toThrow('accepted response lost')

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(api.markFailed).toHaveBeenCalledTimes(1)
    expect(api.markSucceeded).not.toHaveBeenCalled()
  })
})
