/**
 * Tests for the AI Avatar agent tools (U9 / #273).
 *
 * Covers the agent surface for talking-avatar generation:
 *  - generate_avatar with a valid preset + voice slug → calls the shared submit
 *    pipeline and returns {id, status}
 *  - generate_avatar with avatarSource:'upload' → rejected (consent-gated, human-only)
 *  - generate_avatar with an unknown preset id / inactive voice slug → validation
 *    error, no submit
 *  - get_avatar_status → returns the row state
 *  - buildAgentSystemPrompt → includes the avatar capability + a preset id + a voice slug
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// ── Mocks ──
// The shared submit pipeline is mocked so we assert the agent calls it (and respects
// the upload/validation gates) without hitting TTS / HeyGen / credits.
const submitMock = vi.fn()
vi.mock('@/lib/ai/avatar-submit', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/avatar-submit')>('@/lib/ai/avatar-submit')
  return {
    ...actual,
    submitAvatarGeneration: (...args: unknown[]) => submitMock(...args),
  }
})

// Workspace-scoped client (re-verifies ownership) — not exercised by avatar tools, but
// executeAgentTool constructs one up front, so it must resolve.
vi.mock('@/lib/workspace/workspace-scoped-client', () => ({
  createWorkspaceScopedClient: vi.fn(async (workspaceId: string) => ({
    workspaceId,
    client: {},
  })),
}))

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'

const USER_ID = 'user-123'
const WORKSPACE_ID = 'ws-456'
const VALID_PRESET = PRESET_AVATARS[0].id
const VALID_VOICE = 'narrator-en'

/**
 * Minimal chainable Supabase mock. `voiceActive` controls whether the
 * video_voices lookup resolves an active voice; `avatarRow` is what
 * ai_avatar_generations selects return.
 */
function makeServiceClient(opts: { voiceActive?: boolean; avatarRow?: Record<string, unknown> | null } = {}) {
  const { voiceActive = true, avatarRow = null } = opts
  const calls: { table: string }[] = []

  return {
    from(table: string) {
      calls.push({ table })
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.or = chain
      builder.order = chain
      builder.limit = chain
      builder.maybeSingle = () => {
        if (table === 'video_voices') {
          return Promise.resolve({ data: voiceActive ? { slug: VALID_VOICE } : null, error: null })
        }
        if (table === 'ai_avatar_generations') {
          return Promise.resolve({ data: avatarRow, error: avatarRow ? null : null })
        }
        return Promise.resolve({ data: null, error: null })
      }
      return builder
    },
    _calls: calls,
  } as unknown as SupabaseClient & { _calls: { table: string }[] }
}

describe('AGENT_TOOL_DEFINITIONS', () => {
  it('exposes the avatar tools', () => {
    const names = AGENT_TOOL_DEFINITIONS.map((t) => t.function.name)
    expect(names).toContain('generate_avatar')
    expect(names).toContain('get_avatar_status')
    expect(names).toContain('list_avatars')
    expect(names).toContain('delete_avatar')
  })

  it('generate_avatar restricts avatar_source to preset/generated (no upload)', () => {
    const def = AGENT_TOOL_DEFINITIONS.find((t) => t.function.name === 'generate_avatar')!
    const sourceEnum = (def.function.parameters.properties as Record<string, { enum?: string[] }>).avatar_source.enum
    expect(sourceEnum).toEqual(['preset', 'generated'])
    expect(sourceEnum).not.toContain('upload')
  })
})

describe('generate_avatar executor', () => {
  beforeEach(() => {
    submitMock.mockReset()
  })

  it('submits a valid preset + voice and returns {id, status}', async () => {
    submitMock.mockResolvedValue({ id: 'gen-1', status: 'processing' })
    const service = makeServiceClient({ voiceActive: true })

    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'preset', preset_id: VALID_PRESET, script: 'Hello world', voice_slug: VALID_VOICE },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(true)
    expect(result.data).toEqual({ id: 'gen-1', status: 'processing' })
    expect(submitMock).toHaveBeenCalledTimes(1)
    const [, calledUserId, input] = submitMock.mock.calls[0]
    expect(calledUserId).toBe(USER_ID)
    expect(input).toMatchObject({ avatarSource: 'preset', presetId: VALID_PRESET, voiceSlug: VALID_VOICE })
    // consent must never be forwarded by the agent path
    expect((input as Record<string, unknown>).consent).toBeUndefined()
  })

  it('rejects avatar_source:"upload" (consent-gated, human-only) and never submits', async () => {
    const service = makeServiceClient({ voiceActive: true })

    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'upload', script: 'Hello', voice_slug: VALID_VOICE, uploadPath: `${USER_ID}/x.jpg` },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not available to the agent|consent/i)
    expect(submitMock).not.toHaveBeenCalled()
  })

  it('rejects an unknown preset id with no submit', async () => {
    const service = makeServiceClient({ voiceActive: true })

    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'preset', preset_id: 'not-a-real-preset', script: 'Hi', voice_slug: VALID_VOICE },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/unknown preset/i)
    expect(submitMock).not.toHaveBeenCalled()
  })

  it('rejects an inactive/unknown voice slug with no submit', async () => {
    const service = makeServiceClient({ voiceActive: false })

    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'preset', preset_id: VALID_PRESET, script: 'Hi', voice_slug: 'ghost-voice' },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not an active|voice/i)
    expect(submitMock).not.toHaveBeenCalled()
  })
})

describe('get_avatar_status executor', () => {
  it('returns the avatar row state for the user', async () => {
    const service = makeServiceClient({
      avatarRow: {
        id: 'gen-9',
        status: 'completed',
        avatar_source: 'preset',
        preset_id: VALID_PRESET,
        voice_slug: VALID_VOICE,
        video_url: 'https://example.com/v.mp4',
        thumbnail_url: null,
        final_duration_sec: 12,
        error_code: null,
        error_message: null,
        created_at: '2026-06-24T00:00:00Z',
        completed_at: '2026-06-24T00:05:00Z',
      },
    })

    const result = await executeAgentTool(
      'get_avatar_status',
      { avatar_id: 'gen-9' },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(true)
    expect(result.data).toMatchObject({
      id: 'gen-9',
      status: 'completed',
      videoUrl: 'https://example.com/v.mp4',
      durationSec: 12,
    })
  })

  it('returns not-found when the row does not belong to the user', async () => {
    const service = makeServiceClient({ avatarRow: null })

    const result = await executeAgentTool(
      'get_avatar_status',
      { avatar_id: 'gen-missing' },
      WORKSPACE_ID,
      USER_ID,
      service
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not found/i)
  })
})

describe('buildAgentSystemPrompt avatar capability', () => {
  it('includes the avatar capability + at least one preset id and voice slug', async () => {
    // Chainable client that returns the workspace, a couple of avatar voices, and no
    // compliance config / lens / brand kit / recent content (minimal happy path).
    const client = {
      from(table: string) {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.is = chain
        builder.or = chain
        builder.order = chain
        builder.limit = () => {
          if (table === 'video_voices') {
            return Promise.resolve({ data: [{ slug: 'vincent', display_name: 'Vincent' }], error: null })
          }
          // content_outputs recent history → empty
          return Promise.resolve({ data: [], error: null })
        }
        builder.maybeSingle = () => Promise.resolve({ data: null, error: null })
        builder.single = () => {
          if (table === 'client_workspaces') {
            return Promise.resolve({
              data: { id: 'ws-1', name: 'Acme', slug: 'acme', agent_config: null, lens_id: null, brand_kit_id: null, lenses: null, brand_kits: null },
              error: null,
            })
          }
          return Promise.resolve({ data: null, error: null })
        }
        return builder
      },
    } as unknown as SupabaseClient

    const prompt = await buildAgentSystemPrompt('ws-1', USER_ID, client)

    expect(prompt).toMatch(/Avatar Studio/i)
    expect(prompt).toContain(PRESET_AVATARS[0].id)
    expect(prompt).toContain('vincent')
  })
})
