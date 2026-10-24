/**
 * ENG-1609 — a chat or automation turn's local tool runs inside the task's cost attribution, so a
 * search, a read or a scan it makes is recorded against the workspace, the agent task and the user
 * even when the call site passes none. (Effect tools get the same scope from the effect executor;
 * see `agent-effects/__tests__/route.test.ts`.)
 */
import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'
import type { AgentToolName } from '@/lib/agent/tool-registry'

const WS = '11111111-1111-4111-8111-111111111111'
const TASK = '33333333-3333-4333-8333-333333333333'
const USER = '66666666-6666-4666-8666-666666666666'

describe('executeAgentTool', () => {
  it('runs the tool inside the task\'s cost attribution', async () => {
    const seen: unknown[] = []
    const client = {
      from: (table: string) => {
        seen.push({ table, attribution: currentCostAttribution() })
        const query: Record<string, unknown> = {}
        Object.assign(query, {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { execution_profile: 'workspace' }, error: null }),
        })
        return query
      },
    }

    const result = await executeAgentTool(
      'no_such_tool' as AgentToolName,
      {},
      WS,
      USER,
      client as never,
      null,
      { agentTaskId: TASK } as never,
    )

    expect(result.success).toBe(false)
    expect(seen).toEqual([{ table: 'agent_tasks', attribution: { workspaceId: WS, taskId: TASK, publisherId: USER } }])
    expect(currentCostAttribution()).toBeNull()
  })
})
