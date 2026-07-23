import { describe, expect, it, vi } from 'vitest'

import {
  createSocialEffectHandlers,
  type PublishPlatformResult,
  type SocialEffectCapabilities,
} from '../social'
import type {
  AgentEffectHandlerContext,
  AgentEffectHandlerEffects,
} from '../../executor'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const EFFECT_ID = '20000000-0000-4000-8000-000000000002'
const CONTENT_ID = '30000000-0000-4000-8000-000000000003'

function effects(): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async (_externalId) => undefined),
    markSucceeded: vi.fn(async (_value) => undefined),
    markFailed: vi.fn(async (_value) => undefined),
    markCancelled: vi.fn(async (_value) => undefined),
    finalize: vi.fn(async (_value) => undefined),
    getPriorCheckpoint: vi.fn(async () => {
      throw new Error('unexpected prior checkpoint')
    }),
  }
}

function context(
  operationKey: string,
  effectApi: AgentEffectHandlerEffects,
): AgentEffectHandlerContext {
  return {
    command: {
      version: 1,
      taskId: TASK_ID,
      toolCallId: 'call-1',
      toolName: 'publish_content',
      toolVersion: 1,
      operationKey,
      args: {
        content_output_id: CONTENT_ID,
        platforms: ['linkedin', 'x'],
      },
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
    maxCredits: 0,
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

function capabilities(): SocialEffectCapabilities {
  return {
    publishPlatform: vi.fn(async ({ platform }) => ({
      checkpoint: {
        platform,
        status: 'published' as const,
        postId: `${platform}-post`,
      },
      result: {
        platform,
        status: 'published' as const,
        postId: `${platform}-post`,
      },
    })),
    finalizePublish: vi.fn(async ({ results }) => ({
      success: true as const,
      data: {
        contentOutputId: CONTENT_ID,
        platforms: results.map((result: PublishPlatformResult) => result.platform),
        status: 'published',
      },
    })),
  }
}

describe('social effect handlers', () => {
  it('publishes one operation per platform and finalizes a bounded rollup', async () => {
    const caps = capabilities()
    const api = effects()

    await createSocialEffectHandlers(caps).publish_content!(
      context('linkedin', api),
    )

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(caps.publishPlatform).toHaveBeenCalledWith(expect.objectContaining({
      platform: 'linkedin',
      contentOutputId: CONTENT_ID,
    }))
    expect(api.markSucceeded).toHaveBeenCalledWith({
      platform: 'linkedin',
      status: 'published',
      postId: 'linkedin-post',
    })
    expect(api.finalize).not.toHaveBeenCalled()
  })

  it('records platform refusal as a normal tool result', async () => {
    const caps = capabilities()
    vi.mocked(caps.publishPlatform).mockResolvedValueOnce({
      checkpoint: {
        platform: 'x',
        status: 'skipped',
      },
      result: {
        platform: 'x',
        status: 'skipped',
        errorId: 'policy-refusal',
      },
    })
    vi.mocked(caps.finalizePublish).mockResolvedValueOnce({
      success: false,
      error: 'Publishing was refused for this platform.',
    })
    const api = effects()

    await createSocialEffectHandlers(caps).publish_content!(context('x', api))

    expect(api.markSucceeded).toHaveBeenCalledWith({
      platform: 'x',
      status: 'skipped',
    })
    expect(api.finalize).toHaveBeenCalledWith({
      success: false,
      error: 'Publishing was refused for this platform.',
    })
  })

  it('marks provider errors after the pre-submit fence', async () => {
    const caps = capabilities()
    vi.mocked(caps.publishPlatform).mockRejectedValueOnce(new Error('accepted response lost'))
    const api = effects()

    await expect(createSocialEffectHandlers(caps).publish_content!(
      context('linkedin', api),
    )).rejects.toThrow('accepted response lost')

    expect(api.beginSubmission).toHaveBeenCalledTimes(1)
    expect(api.markFailed).toHaveBeenCalledTimes(1)
    expect(api.markSucceeded).not.toHaveBeenCalled()
  })
})
