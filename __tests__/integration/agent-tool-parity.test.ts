import { describe, expect, it } from 'vitest'

import {
  AGENT_TOOL_REGISTRY,
  EXPECTED_AGENT_TOOLS,
  type AgentToolName,
} from '@/lib/agent/tool-registry'
import { DEFAULT_AGENT_EFFECT_HANDLERS } from '@/lib/agent/effects/handlers/default'
import { createWorkflowToolAdapters } from '@/workflows/agent-tool-adapters'

const LOCAL_EXECUTION_CLASSES = new Set(['read', 'local_cas', 'control'])

describe('WorkflowAgent tool parity', () => {
  it('keeps the exact 17-tool registry as the public contract', () => {
    expect(EXPECTED_AGENT_TOOLS).toEqual([
      'research_topic',
      'search_articles',
      'generate_full_pipeline',
      'get_workspace_status',
      'review_content',
      'list_content_feed',
      'publish_content',
      'get_video_assembly',
      'reorder_video_scenes',
      'render_video',
      'generate_video',
      'generate_avatar',
      'get_avatar_status',
      'list_avatars',
      'delete_avatar',
      'resolve_partial_video',
      'complete_task',
    ])
    expect(AGENT_TOOL_REGISTRY.map((tool) => tool.name)).toEqual(EXPECTED_AGENT_TOOLS)
    expect(new Set(AGENT_TOOL_REGISTRY.map((tool) => tool.name))).toHaveProperty('size', 17)
  })

  it('builds one Workflow adapter for every registry tool and no extras', () => {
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

    expect(Object.keys(adapters).sort()).toEqual([...EXPECTED_AGENT_TOOLS].sort())
  })

  it('has executor handlers for every effect tool and only effect tools', () => {
    const handlerNames = Object.keys(DEFAULT_AGENT_EFFECT_HANDLERS).sort() as AgentToolName[]
    const expectedHandlers = AGENT_TOOL_REGISTRY
      .filter((tool) => !LOCAL_EXECUTION_CLASSES.has(tool.executionClass))
      .map((tool) => tool.name)
      .sort()
    const allowedMissing = AGENT_TOOL_REGISTRY
      .filter((tool) => LOCAL_EXECUTION_CLASSES.has(tool.executionClass))
      .map((tool) => tool.name)

    expect(handlerNames).toEqual(expectedHandlers)
    expect(allowedMissing.sort()).toEqual([
      'complete_task',
      'get_avatar_status',
      'get_video_assembly',
      'get_workspace_status',
      'list_avatars',
      'list_content_feed',
      'reorder_video_scenes',
      'review_content',
      'search_articles',
    ].sort())
  })
})
