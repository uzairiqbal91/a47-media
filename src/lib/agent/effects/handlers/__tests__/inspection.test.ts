import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AgentEffectHandlerContext, AgentEffectHandlerEffects } from '../../executor'

/**
 * ENG-1216 (ENG-575 item 3) — the per-turn watch counter must survive a throw that lands AFTER the
 * paid call. `executeWatchVideo` bumps `watchVideoCalls` the moment its charge lands; the handler
 * used to save the turn state only after `markSucceeded` and `finalize` returned, so a ledger blip
 * there dropped the increment and gave the turn a free extra paid watch.
 */

const saved: unknown[] = []
const store = vi.hoisted(() => ({
  state: null as null | { urls: { urls: unknown[]; watchVideoCalls?: number } },
  saveFails: false,
}))

vi.mock('@/lib/agent/durable/turn-state-store', () => ({
  loadAgentTurnState: vi.fn(async () => store.state),
  saveAgentTurnState: vi.fn(async (_client: unknown, _task: string, _ws: string, state: unknown) => {
    if (store.saveFails) throw new Error('Agent turn state could not be saved.')
    saved.push(JSON.parse(JSON.stringify(state)))
  }),
  agentToolContextFromTurnState: vi.fn((_taskId: string, state: { urls: unknown }) => ({ urls: state.urls })),
}))

vi.mock('@/lib/agent/agent-tools', () => {
  const watch = vi.fn(async (_args: unknown, _scope: unknown, _client: unknown, _key: unknown, ctx: { urls: { watchVideoCalls?: number } }) => {
    // The real tool's order: the charge lands, then the counter, then the vendor call.
    ctx.urls.watchVideoCalls = (ctx.urls.watchVideoCalls ?? 0) + 1
    return { success: true, data: { transcript: 'words' } }
  })
  return {
    executeWatchVideo: watch,
    executeReadImageUrl: vi.fn(),
    executeReadAttachment: vi.fn(),
    executeScanTrending: vi.fn(),
    executeReadSocialAccount: vi.fn(),
  }
})

vi.mock('@/lib/agent/effects/executor', () => ({
  clientForAgentEffectHandler: vi.fn(() => ({ fake: 'client' })),
}))

const { INSPECTION_EFFECT_HANDLERS } = await import('../inspection')

function effects(overrides: Partial<AgentEffectHandlerEffects> = {}): AgentEffectHandlerEffects {
  return {
    beginSubmission: vi.fn(async () => undefined),
    markSubmitted: vi.fn(async () => undefined),
    markSucceeded: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    markCancelled: vi.fn(async () => undefined),
    finalize: vi.fn(async () => undefined),
    getPriorCheckpoint: vi.fn(async () => ({})),
    ...overrides,
  }
}

function context(effectApi: AgentEffectHandlerEffects): AgentEffectHandlerContext {
  return {
    command: {
      version: 1,
      taskId: 'task-1',
      toolCallId: 'call-1',
      toolName: 'watch_video',
      toolVersion: 1,
      operationKey: 'analyze_video',
      args: { url: 'https://www.tiktok.com/@a/video/1' },
    },
    task: {
      id: 'task-1',
      workspaceId: 'ws-1',
      actorUserId: 'user-1',
      conversationId: 'conv-1',
      runtime: 'workflow-agent-v1',
      status: 'running',
      cancelRequestedAt: null,
    },
    workspaceId: 'ws-1',
    actorUserId: 'user-1',
    operationKey: 'analyze_video',
    canonicalArgsHash: 'hash',
    maxCredits: 10,
    privateArgAllowedFields: [],
    effect: { id: 'effect-1', providerIdempotencyKey: 'provider-key' },
    operation: { id: 'op-1', operationKey: 'analyze_video', state: 'claimed', externalId: null },
    effects: effectApi,
  } as unknown as AgentEffectHandlerContext
}

describe('ENG-1216 — the watch counter is saved even when the inspection throws late', () => {
  beforeEach(() => {
    saved.length = 0
    store.state = { urls: { urls: [], watchVideoCalls: 1 } }
    store.saveFails = false
  })

  it('saves the increment on success, as before', async () => {
    const outcome = await INSPECTION_EFFECT_HANDLERS.watch_video(context(effects()))
    expect(outcome).toMatchObject({ state: 'succeeded' })
    expect(saved).toEqual([expect.objectContaining({ urls: expect.objectContaining({ watchVideoCalls: 2 }) })])
  })

  it('saves the increment when markSucceeded throws after the paid watch, and still throws', async () => {
    const api = effects({ markSucceeded: vi.fn(async () => { throw new Error('ledger blip') }) })
    await expect(INSPECTION_EFFECT_HANDLERS.watch_video(context(api))).rejects.toThrow('ledger blip')
    expect(api.markFailed).toHaveBeenCalled()
    expect(saved).toEqual([expect.objectContaining({ urls: expect.objectContaining({ watchVideoCalls: 2 }) })])
  })

  it('a failing save on the throw path never replaces the original error', async () => {
    store.saveFails = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const api = effects({ finalize: vi.fn(async () => { throw new Error('finalize blip') }) })
    await expect(INSPECTION_EFFECT_HANDLERS.watch_video(context(api))).rejects.toThrow('finalize blip')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
