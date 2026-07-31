import { describe, expect, it, vi } from 'vitest'

import {
  assertExecutedRouteMatches,
  persistRouteDecision,
  recordRouteDecisionOutcome,
  toProductionVideoRoute,
} from '../decision-store'
import {
  buildVideoRouteDecision,
  decideVideoRoutingInputFromToolArgs,
} from '../video-decision-adapter'

describe('toProductionVideoRoute', () => {
  it('maps Phase A storyboard name onto production multi_scene', () => {
    expect(toProductionVideoRoute('multi_scene_storyboard')).toBe('multi_scene')
    expect(toProductionVideoRoute('avatar')).toBe('avatar')
    expect(toProductionVideoRoute(null)).toBeNull()
  })
})

describe('video decision adapter', () => {
  it('builds a schema-valid decision from tool-like args', () => {
    const { decision, productionRoute, policy } = buildVideoRouteDecision({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      conversationId: '00000000-0000-4000-8000-000000000002',
      toolCallId: 'call_1',
      routingInput: decideVideoRoutingInputFromToolArgs({
        prompt: 'Deliver this short update',
        script: 'Hello team',
        wantsAvatar: true,
        presenterConfigured: true,
      }),
    })

    expect(productionRoute).toBe('avatar')
    expect(policy.selectedRoute).toBe('avatar')
    expect(decision.decisionType).toBe('video_route')
    expect(decision.clarificationRequired).toBe(false)
  })

  it('requires a script for avatar when only a presenter is configured', () => {
    const { productionRoute, policy } = buildVideoRouteDecision({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      conversationId: '00000000-0000-4000-8000-000000000002',
      routingInput: decideVideoRoutingInputFromToolArgs({
        prompt: 'Product update',
        script: null,
        requestedSeconds: 40,
        presenterConfigured: true,
      }),
    })

    expect(policy.selectedRoute).toBe('multi_scene_storyboard')
    expect(productionRoute).toBe('multi_scene')
    expect(policy.reasonCodes).toContain('avatar_script_missing')
  })
})

describe('decision-store', () => {
  it('persists a Ken-schema decision row', async () => {
    const { decision } = buildVideoRouteDecision({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      conversationId: '00000000-0000-4000-8000-000000000002',
      toolCallId: 'call_generate_video_1',
      routingInput: decideVideoRoutingInputFromToolArgs({
        prompt: 'Hello',
        script: 'Hello',
        presenterConfigured: true,
      }),
    })
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: 'decision-1' }, error: null }),
      }),
    })
    const client = { from: vi.fn().mockReturnValue({ insert }) }

    const persisted = await persistRouteDecision(client as never, {
      workspaceId: '00000000-0000-4000-8000-000000000001',
      taskId: '00000000-0000-4000-8000-000000000003',
      conversationId: '00000000-0000-4000-8000-000000000002',
      toolCallId: 'call_generate_video_1',
      decision,
      decisionInput: { scriptLength: 5 },
      latencyMs: 3,
    })

    expect(persisted.id).toBe('decision-1')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      selected_route: 'avatar',
      tool_call_id: 'call_generate_video_1',
    }))
  })

  it('records execution outcome', async () => {
    const update = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    })
    const client = { from: vi.fn().mockReturnValue({ update }) }

    await recordRouteDecisionOutcome(client as never, {
      decisionId: 'decision-1',
      outcome: 'succeeded',
      outcomeRoute: 'avatar',
    })

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'succeeded',
      outcome_route: 'avatar',
    }))
  })

  it('asserts executed route matches selected production route', () => {
    expect(() => assertExecutedRouteMatches('avatar', 'multi_scene')).toThrow(/Route mismatch/)
  })
})
