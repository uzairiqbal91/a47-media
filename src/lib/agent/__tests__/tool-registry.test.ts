import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  AGENT_TOOL_REGISTRY,
  EXPECTED_AGENT_TOOLS,
  getAgentToolRegistration,
} from '@/lib/agent/tool-registry'
import { AGENT_TOOL_DEFINITIONS } from '@/lib/agent/tool-definitions'
import {
  calculateAvatarCreditCost,
  MAX_AVATAR_DURATION_SECONDS,
} from '@/lib/ai/ai-avatar-models'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { MAX_SCENES, MAX_SCENE_SECONDS } from '@/lib/agent/video/build-storyboard'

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
        success: true,
        data: {
          article_id: 'article-1',
          title: 'Safe title',
          summary: 'Safe summary',
          source_count: 0,
          sources: [],
          apiKey: 'must-not-survive',
        },
      }),
    ).toEqual({
      success: true,
      data: {
        article_id: 'article-1',
        title: 'Safe title',
        summary: 'Safe summary',
        source_count: 0,
        sources: [],
      },
    })
  })

  it('classifies effect retries without granting blind post-contact reclaim', () => {
    for (const tool of AGENT_TOOL_REGISTRY) {
      if (tool.executionClass === 'external_effect' || tool.executionClass === 'async_effect') {
        expect(['proven_pre_submit_only', 'observe_existing']).toContain(tool.retry)
      }
    }
  })

  it('declares the exact replay checkpoints Task 6 will implement', () => {
    expect(getAgentToolRegistration('generate_full_pipeline')?.operationKeys).toEqual([
      'prepare',
      'generate-angles',
      'select-angle',
      'build-storyboard',
      'generate-content',
      'run-compliance',
      'render-carousel',
      'synthesize-audio',
      'finalize',
    ])
  })

  it('uses a distinct, meaningful output contract for every tool', () => {
    const schemas = AGENT_TOOL_REGISTRY.map((tool) => z.toJSONSchema(tool.outputSchema))
    expect(schemas.every((schema) => JSON.stringify(schema).includes('"success"'))).toBe(true)
    expect(new Set(schemas.map((schema) => JSON.stringify(schema))).size).toBe(EXPECTED_AGENT_TOOLS.length)

    for (const tool of AGENT_TOOL_REGISTRY) {
      expect(tool.outputSchema.safeParse({}).success).toBe(false)
      expect(tool.outputSchema.safeParse({ success: false, error: 'safe refusal' }).success).toBe(true)
      expect(tool.renderSafeResult({ apiKey: 'secret' } as never)).toEqual({
        success: false,
        error: 'Tool result did not match its registered output contract.',
      })
    }
  })

  it('validates representative success and invalid success results for all 17 tools', () => {
    const successData: Record<string, unknown> = {
      research_topic: { article_id: 'a', title: 't', summary: 's', source_count: 0, sources: [] },
      search_articles: { articles: [], count: 0 },
      generate_full_pipeline: { runId: 'r', format: 'text', reviewStatus: 'draft', confidenceScore: 1, article: 'a', gatedForApproval: false },
      get_workspace_status: { stats: {}, recentContent: [] },
      review_content: { contentOutputId: 'c', action: 'approve', newStatus: 'approved', reason: null },
      list_content_feed: { items: [], count: 0 },
      publish_content: { contentOutputId: 'c', platforms: ['x'], status: 'published' },
      get_video_assembly: { id: 'c', assemblyId: 'c', version: 1, title: 't', format: 'video', videoUrl: null, totalDuration: 0, sceneCount: 0, reviewStatus: 'draft', videoStatus: 'storyboarding', videoStage: null, assemblyState: 'storyboarding', scenes: [], sceneDetails: [] },
      reorder_video_scenes: { assemblyId: '00000000-0000-4000-8000-000000000001', previousVersion: 1, version: 2, orderedSceneIds: ['00000000-0000-4000-8000-000000000003'] },
      render_video: { contentOutputId: 'c', status: 'rendering' },
      generate_video: { route: 'single_scene', generationId: 'g' },
      generate_avatar: { id: 'a', status: 'pending' },
      get_avatar_status: { id: 'a', status: 'pending' },
      list_avatars: { avatars: [], count: 0 },
      delete_avatar: { id: 'a', deleted: true },
      resolve_partial_video: { contentOutputId: 'c', action: 'retry_failed' },
      complete_task: { summary: 'done' },
    }
    for (const tool of AGENT_TOOL_REGISTRY) {
      const envelope = {
        success: true,
        ...(tool.name === 'complete_task' ? { completed: true } : {}),
        data: successData[tool.name],
      }
      expect(tool.outputSchema.safeParse(envelope).success, tool.name).toBe(true)
      expect(tool.outputSchema.safeParse({ success: true, data: { wrong: true } }).success, tool.name).toBe(false)
    }
  })

  it('derives media credit ceilings from enforced domain constants', () => {
    const avatarCap = calculateAvatarCreditCost(MAX_AVATAR_DURATION_SECONDS)
    const storyboardCap = calculateVideoCreditCost(
      'seedance-2-0',
      MAX_SCENES * MAX_SCENE_SECONDS,
      '720p',
    )
    expect(getAgentToolRegistration('generate_avatar')?.maxCredits).toBe(avatarCap)
    expect(getAgentToolRegistration('generate_video')?.maxCredits).toBe(
      Math.max(avatarCap, storyboardCap),
    )
    expect(getAgentToolRegistration('resolve_partial_video')?.maxCredits).toBe(
      storyboardCap,
    )
    expect(getAgentToolRegistration('render_video')?.maxCredits).toBe(0)
  })

  it('requires canonical UUID scene identities in reorder and assembly contracts', () => {
    const reorder = getAgentToolRegistration('reorder_video_scenes')!
    expect(reorder.inputSchema.safeParse({
      assemblyId: '00000000-0000-4000-8000-000000000001',
      expectedVersion: 1,
      orderedSceneIds: [' scene-a '],
    }).success).toBe(false)

    const assembly = getAgentToolRegistration('get_video_assembly')!
    expect(assembly.outputSchema.safeParse({
      success: true,
      data: {
        id: 'c',
        assemblyId: '00000000-0000-4000-8000-000000000002',
        version: 1,
        title: 't',
        format: 'video',
        videoUrl: null,
        totalDuration: 1,
        sceneCount: 1,
        reviewStatus: null,
        videoStatus: 'storyboarding',
        videoStage: null,
        assemblyState: 'storyboarding',
        scenes: [{ index: 0, sceneId: 'not-a-uuid' }],
        sceneDetails: [{ index: 0, sceneId: 'not-a-uuid' }],
      },
    }).success).toBe(false)
  })

  it('keeps oversized successful results successful while bounding and redacting them', () => {
    const registration = getAgentToolRegistration('generate_video')!
    const secret = 'should-never-reach-the-model'
    const rendered = registration.renderSafeResult({
      success: true,
      data: {
        route: 'single_scene',
        diagnostics: 'x'.repeat(80_000),
        apiKey: secret,
      },
    }) as Record<string, unknown>

    expect(rendered.success).toBe(true)
    expect(JSON.stringify(rendered)).not.toContain(secret)
    expect(Buffer.byteLength(JSON.stringify(rendered), 'utf8')).toBeLessThanOrEqual(32 * 1024)
  })
})
