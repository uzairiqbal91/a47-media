/**
 * ENG-1936 step 2 — the stills' gallery is its own agent message, written by the effect handler under
 * an event key from the effect's key (a replay never writes a second), with only this workspace's paths.
 */
import { describe, expect, it, vi } from 'vitest'

import type { AgentEffectHandlerContext, AgentEffectHandlerEffects } from '../../executor'
import { agentMessageMetadataSchema } from '@/lib/agent/durable/message-store'

const WS = '11111111-2222-4333-8444-555555555555'
const OTHER = '99999999-2222-4333-8444-555555555555'
const upserts = vi.hoisted(() => [] as Array<Record<string, unknown>>)

vi.mock('@/lib/agent/durable/turn-state-store', () => ({
  loadAgentTurnState: vi.fn(async () => ({ urls: { urls: [] } })),
  saveAgentTurnState: vi.fn(async () => undefined),
  agentToolContextFromTurnState: vi.fn((_t: string, state: { urls: unknown }) => ({ urls: state.urls })),
}))
vi.mock('@/lib/agent/agent-tools', () => ({
  executeFindVideoStills: vi.fn(async () => ({
    success: true,
    data: {
      stills: 2, requested: 6, moments: [90, 1190], refunded: true, note: 'n',
      paths: [
        { path: `chat-stills/${WS}/abcdef0123456789/still-90.jpg`, at: 90 },
        { path: `chat-stills/${OTHER}/abcdef0123456789/still-1190.jpg`, at: 1190 },
      ],
    },
  })),
  executeWatchVideo: vi.fn(), executeReadImageUrl: vi.fn(), executeReadAttachment: vi.fn(), executeScanTrending: vi.fn(), executeReadSocialAccount: vi.fn(),
}))
vi.mock('@/lib/agent/effects/executor', () => ({ clientForAgentEffectHandler: vi.fn(() => ({ fake: 'client' })) }))
vi.mock('@/lib/agent/durable/message-store', async (orig) => ({
  ...(await orig<object>()),
  createMessageStore: () => ({ upsertTaskMessage: vi.fn(async (input: Record<string, unknown>) => { upserts.push(input); return input }) }),
}))

const { INSPECTION_EFFECT_HANDLERS } = await import('../inspection')

const effects = (): AgentEffectHandlerEffects => ({
  beginSubmission: vi.fn(async () => undefined), markSubmitted: vi.fn(async () => undefined), markSucceeded: vi.fn(async () => undefined),
  markFailed: vi.fn(async () => undefined), markCancelled: vi.fn(async () => undefined), finalize: vi.fn(async () => undefined), getPriorCheckpoint: vi.fn(async () => ({})),
})
const context = (key: string) => ({
  operationKey: 'extract_stills',
  workspaceId: WS,
  actorUserId: 'u',
  task: { id: '33333333-2222-4333-8444-555555555555', conversationId: '44444444-2222-4333-8444-555555555555' },
  command: { args: { url: 'https://www.youtube.com/watch?v=D76BdIPTfGw' } },
  effect: { providerIdempotencyKey: key },
  effects: effects(),
}) as unknown as AgentEffectHandlerContext

describe('find_video_stills gallery', () => {
  it('one agent message, keyed on the effect, with only this workspace\'s stills; the same key on a replay', async () => {
    await INSPECTION_EFFECT_HANDLERS.find_video_stills!(context('effect-key-1'))
    await INSPECTION_EFFECT_HANDLERS.find_video_stills!(context('effect-key-1'))
    expect(upserts).toHaveLength(2)
    expect(upserts[0].eventKey).toBe(upserts[1].eventKey)
    expect(String(upserts[0].eventKey)).toMatch(/^video-stills:[0-9a-f]{32}$/)
    const metadata = upserts[0].metadata as { videoStills: Array<{ path: string }> }
    expect(metadata.videoStills).toEqual([{ path: `chat-stills/${WS}/abcdef0123456789/still-90.jpg`, at: 90 }])
    // The strict schema accepts it (an undeclared key would hang chat), and rejects a bad path.
    expect(agentMessageMetadataSchema.safeParse(metadata).success).toBe(true)
    expect(agentMessageMetadataSchema.safeParse({ videoStills: [{ path: 'https://evil/x.jpg', at: 1 }] }).success).toBe(false)
  })
})
