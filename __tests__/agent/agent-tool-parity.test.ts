import { describe, expect, it } from 'vitest'

import {
  AGENT_TOOL_REGISTRY,
  EXPECTED_AGENT_TOOLS,
  offeredAgentTools,
  type AgentToolName,
} from '@/lib/agent/tool-registry'
import { DEFAULT_AGENT_EFFECT_HANDLERS } from '@/lib/agent/effects/handlers/default'
import { createWorkflowToolAdapters } from '@/workflows/agent-tool-adapters'

const LOCAL_EXECUTION_CLASSES = new Set(['read', 'local_cas', 'control'])

describe('WorkflowAgent tool parity', () => {
  it(`keeps the exact ${EXPECTED_AGENT_TOOLS.length}-tool registry as the public contract`, () => {
    expect(AGENT_TOOL_REGISTRY.map((tool) => tool.name)).toEqual(EXPECTED_AGENT_TOOLS)
    expect(new Set(AGENT_TOOL_REGISTRY.map((tool) => tool.name))).toHaveProperty(
      'size',
      EXPECTED_AGENT_TOOLS.length,
    )
  })

  it('builds one Workflow adapter for every catalog-active tool and no extras', () => {
    const adapters = createWorkflowToolAdapters({
      task: {
        id: 'task-1',
        workspaceId: 'workspace-1',
        actorUserId: 'actor-1',
        conversationId: 'conversation-1',
      },
      executeLocalTool: async () => ({ success: true, data: {} }),
      sendEffectCommand: async () => ({
        version: 1,
        ok: true,
        state: 'succeeded',
        effectId: 'effect-1',
        replayed: false,
        result: { success: true, data: {} },
      }),
    })

    expect(Object.keys(adapters).sort()).toEqual([...offeredAgentTools()].sort())
    expect(Object.keys(adapters)).not.toContain('generate_avatar')
  })

  it('has executor handlers for every effect tool and only effect tools', () => {
    const handlerNames = Object.keys(DEFAULT_AGENT_EFFECT_HANDLERS).sort() as AgentToolName[]
    const expectedHandlers = AGENT_TOOL_REGISTRY
      .filter((tool) => !LOCAL_EXECUTION_CLASSES.has(tool.executionClass))
      .map((tool) => tool.name)
      .sort()
    const localTools = AGENT_TOOL_REGISTRY
      .filter((tool) => LOCAL_EXECUTION_CLASSES.has(tool.executionClass))
      .map((tool) => tool.name)
      .sort()

    expect(handlerNames).toEqual(expectedHandlers)
    // Partition: every registry tool is either an effect handler or a local/control tool.
    expect([...handlerNames, ...localTools].sort()).toEqual([...EXPECTED_AGENT_TOOLS].sort())
    expect(handlerNames.filter((name) => localTools.includes(name))).toEqual([])
  })
})
