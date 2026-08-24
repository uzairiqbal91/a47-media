import { describe, expect, it, vi } from 'vitest'

import {
  assertExecutedRouteMatches,
  persistRouteDecision,
  recordRouteDecisionOutcome,
  toProductionVideoRoute,
} from '../decision-store'
import { buildVideoRouteDecision, decideVideoRoutingInputFromToolArgs } from '../video-decision-adapter'

describe('scene-based video decision storage', () => {
  it('maps supported routes to production names', () => {
    expect(toProductionVideoRoute('multi_scene_storyboard')).toBe('multi_scene')
    expect(toProductionVideoRoute('single_scene')).toBe('single_scene')
    expect(toProductionVideoRoute(null)).toBeNull()
  })

  it('persists a scene-based decision row', async () => {
    const { decision, productionRoute } = buildVideoRouteDecision({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      conversationId: '00000000-0000-4000-8000-000000000002',
      toolCallId: 'call_generate_video_1',
      routingInput: decideVideoRoutingInputFromToolArgs({ prompt: 'Hello' }),
    })
    const insert = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: { id: 'decision-1' }, error: null }),
      }),
    })
    const client = { from: vi.fn().mockReturnValue({ insert }) }
    const persisted = await persistRouteDecision(client as never, {
      workspaceId: '00000000-0000-4000-8000-000000000001',
      conversationId: '00000000-0000-4000-8000-000000000002',
      toolCallId: 'call_generate_video_1',
      decision,
      decisionInput: {},
    })
    expect(productionRoute).toBe('multi_scene')
    expect(persisted.id).toBe('decision-1')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ selected_route: 'multi_scene_storyboard' }))
  })

  it('records execution outcome and rejects a route mismatch', async () => {
    const update = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) })
    const client = { from: vi.fn().mockReturnValue({ update }) }
    await recordRouteDecisionOutcome(client as never, {
      decisionId: 'decision-1', outcome: 'succeeded', outcomeRoute: 'multi_scene',
    })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ outcome_route: 'multi_scene' }))
    expect(() => assertExecutedRouteMatches('single_scene', 'multi_scene')).toThrow(/Route mismatch/)
  })
})
