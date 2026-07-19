/**
 * `generate_video` executor (U4) — routing + no-stitch paths, exercised through executeAgentTool.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'
import { defaultVideoConfig, type VideoConfig } from '@/lib/brand/video-config'

const submitAvatarMock = vi.fn()
vi.mock('@/lib/ai/avatar-submit', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/avatar-submit')>('@/lib/ai/avatar-submit')
  return { ...actual, submitAvatarGeneration: (...a: unknown[]) => submitAvatarMock(...a) }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: {},
  })),
}))
const loadBrandIdentityMock = vi.fn()
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: (...a: unknown[]) => loadBrandIdentityMock(...a),
  // #343 — the avatar tool now resolves the workspace's configured voice slug for validation.
  resolveWorkspaceVoiceSlug: vi.fn(async () => null),
}))
const submitSingleSceneMock = vi.fn()
vi.mock('@/lib/agent/video/submit-single-scene', () => ({
  AGENT_VIDEO_SOURCE: 'agent-video',
  submitSingleScene: (...a: unknown[]) => submitSingleSceneMock(...a),
}))
// Multi-scene route builds a storyboard then persists it; mock both (no LLM call, no DB).
const buildStoryboardMock = vi.fn()
vi.mock('@/lib/agent/video/build-storyboard', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agent/video/build-storyboard')>('@/lib/agent/video/build-storyboard')
  return { ...actual, buildAgentStoryboard: (...a: unknown[]) => buildStoryboardMock(...a) }
})
const createStoryboardFeedItemMock = vi.fn()
// Avatar route calls linkGenerationToWorkspace; multi-scene calls createStoryboardFeedItem.
vi.mock('@/lib/agent/media-bridge', () => ({
  linkGenerationToWorkspace: vi.fn(async () => ({ linked: true })),
  createStoryboardFeedItem: (...a: unknown[]) => createStoryboardFeedItemMock(...a),
}))

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { resolveEnabledTools } from '@/lib/agent/tool-policy'

const USER = 'user-1'
const WS = 'ws-1'
const PRESET = PRESET_AVATARS[0].id

function identity(video: Partial<VideoConfig>) {
  return { video: { ...defaultVideoConfig(), ...video } }
}

/** Minimal service client: agent_config for the policy gate + an active voice for avatar validation. */
function serviceClient(agentConfig: Record<string, unknown> = {}) {
  return {
    from() {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.or = chain
      b.order = chain
      b.limit = chain
      b.single = async () => ({ data: { agent_config: agentConfig }, error: null })
      b.maybeSingle = async () => ({ data: { slug: 'ali' }, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  submitAvatarMock.mockResolvedValue({ id: 'avatar-1', status: 'processing' })
  submitSingleSceneMock.mockResolvedValue({ status: 202, body: { generationId: 'gen-1', creditCost: 5, durationSec: 5 } })
  buildStoryboardMock.mockResolvedValue({
    sections: [
      { title: 'Scene 1', duration: 6, narration: 'Line one.', image_prompt: 'A city skyline at dawn.' },
      { title: 'Scene 2', duration: 6, narration: 'Line two.', image_prompt: 'A close-up of a coffee cup.' },
    ],
  })
  createStoryboardFeedItemMock.mockResolvedValue({ ok: true, contentOutputId: 'co-1', runId: 'run-1' })
})

describe('generate_video tool registration', () => {
  it('is defined and in the DEFAULT tool set (not gated)', () => {
    expect(AGENT_TOOL_DEFINITIONS.map((t) => t.function.name)).toContain('generate_video')
    // Empty enabledTools ⇒ default set = every tool minus the gated ones.
    const enabled = resolveEnabledTools({})
    expect(enabled.has('generate_video')).toBe(true)
    expect(enabled.has('publish_content')).toBe(false) // still gated
  })
})

describe('executeGenerateVideo routing', () => {
  it('avatar: configured presenter + short script → routes avatar, delegates to submitAvatarGeneration', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({ presenterAvatarId: PRESET, voiceSlug: 'ali' }))
    const res = await executeAgentTool(
      'generate_video',
      { prompt: 'Weekly update', script: 'Here is your weekly update.' },
      WS,
      USER,
      serviceClient(),
    )
    expect(res.success).toBe(true)
    expect((res.data as Record<string, unknown>).route).toBe('avatar')
    expect(submitAvatarMock).toHaveBeenCalledTimes(1)
    expect(submitSingleSceneMock).not.toHaveBeenCalled()
  })

  it('single_scene: no presenter + short length → routes single scene', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({}))
    const res = await executeAgentTool(
      'generate_video',
      { prompt: 'A quick skyline clip', length_seconds: 6 },
      WS,
      USER,
      serviceClient(),
    )
    expect(res.success).toBe(true)
    expect((res.data as Record<string, unknown>).route).toBe('single_scene')
    expect(submitSingleSceneMock).toHaveBeenCalledTimes(1)
    expect(submitAvatarMock).not.toHaveBeenCalled()
  })

  it('multi_scene: non-trivial → reviewable storyboard persisted, NO render/spend', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({}))
    const res = await executeAgentTool('generate_video', { prompt: 'A 45-second brand film', length_seconds: 45 }, WS, USER, serviceClient())
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.route).toBe('multi_scene')
    expect(data.needsReview).toBe(true)
    expect(data.contentOutputId).toBe('co-1')
    expect(data.sceneCount).toBe(2)
    // A storyboard is generated + persisted, but NO paid render/avatar/scene fires.
    expect(buildStoryboardMock).toHaveBeenCalledTimes(1)
    expect(createStoryboardFeedItemMock).toHaveBeenCalledTimes(1)
    expect(submitAvatarMock).not.toHaveBeenCalled()
    expect(submitSingleSceneMock).not.toHaveBeenCalled()
  })

  it('multi_scene: a storyboard build failure surfaces an error and persists nothing', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({}))
    const { StoryboardError } = await vi.importActual<typeof import('@/lib/agent/video/build-storyboard')>('@/lib/agent/video/build-storyboard')
    buildStoryboardMock.mockRejectedValueOnce(new StoryboardError('Failed to generate a storyboard: malformed storyboard JSON'))
    const res = await executeAgentTool('generate_video', { prompt: 'A 45-second brand film', length_seconds: 45 }, WS, USER, serviceClient())
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/storyboard/i)
    expect(createStoryboardFeedItemMock).not.toHaveBeenCalled()
  })

  it('a script over the HeyGen cap does NOT route to avatar (no HeyGen spend)', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({ presenterAvatarId: PRESET, voiceSlug: 'ali' }))
    const res = await executeAgentTool(
      'generate_video',
      { prompt: 'Long explainer', script: 'x'.repeat(1200), use_avatar: true, length_seconds: 8 },
      WS,
      USER,
      serviceClient(),
    )
    expect(res.success).toBe(true)
    expect((res.data as Record<string, unknown>).route).not.toBe('avatar')
    expect(submitAvatarMock).not.toHaveBeenCalled()
  })

  it('empty prompt → failure, nothing submitted', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({}))
    const res = await executeAgentTool('generate_video', { prompt: '  ' }, WS, USER, serviceClient())
    expect(res.success).toBe(false)
    expect(submitAvatarMock).not.toHaveBeenCalled()
    expect(submitSingleSceneMock).not.toHaveBeenCalled()
  })

  it('surfaces a single-scene submission failure (e.g. insufficient credits)', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({}))
    submitSingleSceneMock.mockResolvedValue({ status: 402, body: { error: 'Insufficient credits — this clip needs 5' } })
    const res = await executeAgentTool('generate_video', { prompt: 'A clip', length_seconds: 5 }, WS, USER, serviceClient())
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/insufficient/i)
  })

  it('single_scene: forwards prompt, the chat aspect-ratio override, style and actor to the submitter', async () => {
    loadBrandIdentityMock.mockResolvedValue(identity({ visualStyle: 'anime', aspectRatio: '9:16' }))
    await executeAgentTool(
      'generate_video',
      { prompt: 'A neon skyline', length_seconds: 6, aspect_ratio: '16:9' },
      WS,
      USER,
      serviceClient(),
    )
    expect(submitSingleSceneMock).toHaveBeenCalledTimes(1)
    const arg = submitSingleSceneMock.mock.calls[0][0] as Record<string, unknown>
    expect(arg.prompt).toBe('A neon skyline')
    expect(arg.aspectRatio).toBe('16:9') // chat override beats the Brand Kit 9:16 default
    expect(arg.visualStyle).toBe('anime')
    expect(arg.workspaceId).toBe(WS)
    expect(arg.actorUserId).toBe(USER) // executes as the human actor, not the workspace creator
  })

  it('avatar route is policy-gated: generate_video cannot reach generate_avatar when it is disabled', async () => {
    // enabledTools allowlists generate_video but omits generate_avatar → the delegated avatar call
    // must be refused (no HeyGen spend), not slip past the policy via the router.
    loadBrandIdentityMock.mockResolvedValue(identity({ presenterAvatarId: PRESET, voiceSlug: 'ali' }))
    const res = await executeAgentTool(
      'generate_video',
      { prompt: 'Weekly update', script: 'Here is your weekly update.' },
      WS,
      USER,
      serviceClient({ enabledTools: ['generate_video'] }),
    )
    expect(res.success).toBe(false)
    expect(submitAvatarMock).not.toHaveBeenCalled()
  })
})
