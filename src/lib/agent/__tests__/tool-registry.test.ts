import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  AGENT_TOOL_REGISTRY,
  EXPECTED_AGENT_TOOLS,
  getAgentToolRegistration,
} from '@/lib/agent/tool-registry'
import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-definitions'

describe('production agent tool registry', () => {
  it('is the exact duplicate-free 17-tool inventory', () => {
    const names = AGENT_TOOL_REGISTRY.map((tool) => tool.name)

    expect(names).toEqual(EXPECTED_AGENT_TOOLS)
    expect(new Set(names).size).toBe(EXPECTED_AGENT_TOOLS.length)
  })

  it('declares versioned validation, approval, effect, retry, limits, and redaction metadata', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      expect(tool.version).toBeGreaterThanOrEqual(1)
      expect(tool.inputSchema).toBeInstanceOf(z.ZodType)
      expect(tool.outputSchema).toBeInstanceOf(z.ZodType)
      expect(['read', 'local_cas', 'external_effect', 'async_effect', 'control']).toContain(tool.executionClass)
      expect(['never', 'publish_exact_action', 'destructive_external', 'accept_partial']).toContain(tool.approval)
      expect(['bounded_read', 'proven_pre_submit_only', 'observe_existing', 'none']).toContain(tool.retry)
      expect(tool.maxCredits).toBeGreaterThanOrEqual(0)
      expect(tool.timeoutMs).toBeGreaterThan(0)
      expect(Array.isArray(tool.operationKeys)).toBe(true)
      expect(tool.privateArgAllowedFields).toEqual([])
      expect(typeof tool.renderSafeResult).toBe('function')
    }
  })

  it('generates the model definitions from the same schemas', () => {
    expect(AGENT_TOOL_DEFINITIONS.map((definition) => definition.function.name)).toEqual(
      EXPECTED_AGENT_TOOLS,
    )

    const reorder = AGENT_TOOL_DEFINITIONS.find(
      (definition) => definition.function.name === 'reorder_video_scenes',
    )
    expect(reorder?.function.parameters).toMatchObject({
      type: 'object',
      required: ['assemblyId', 'expectedVersion', 'orderedSceneIds'],
      properties: {
        assemblyId: { type: 'string' },
        expectedVersion: { type: 'integer' },
        orderedSceneIds: { type: 'array' },
      },
    })
  })

  it('looks up only registered names and strips sensitive result fields', () => {
    expect(getAgentToolRegistration('not_a_tool')).toBeUndefined()
    const research = getAgentToolRegistration('research_topic')
    expect(research).toBeDefined()
    expect(
      research?.renderSafeResult({
        article_id: 'article-1',
        title: 'Safe title',
        apiKey: 'must-not-survive',
      }),
    ).toEqual({ article_id: 'article-1', title: 'Safe title' })
  })

  it('classifies effect retries without granting blind post-contact reclaim', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      if (tool.executionClass === 'external_effect' || tool.executionClass === 'async_effect') {
        expect(['proven_pre_submit_only', 'observe_existing']).toContain(tool.retry)
      }
    }
  })
})
