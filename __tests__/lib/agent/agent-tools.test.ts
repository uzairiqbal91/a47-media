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
 *  - buildAgentSystemPrompt → does not advertise Avatar Studio while the tool is catalog-hidden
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

// The shared actor predicate (created_by = actor OR is_staff(actor)) — not exercised by the
// avatar tools, but executeAgentTool re-verifies authorization before every tool call, so it
// must resolve. Its own behaviour is covered in resolve-workspace-actor.test.ts.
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

import { executeAgentTool, AGENT_TOOL_DEFINITIONS } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'
import { AvatarSubmitError } from '@/lib/ai/avatar-submit'

const USER_ID = 'user-123'
const WORKSPACE_ID = 'ws-456'
const VALID_PRESET = PRESET_AVATARS[0].id
const VALID_VOICE = 'narrator-en'

/**
 * Minimal chainable Supabase mock. `voiceActive` controls whether the
 * video_voices lookup resolves an active voice; `avatarRow` is what
 * ai_avatar_generations selects return; `agentConfig` is the workspace's tool policy,
 * which `executeAgentTool` re-reads on every call to decide whether the tool is
 * enabled at all (U1's gate).
 */
function makeServiceClient(
  opts: {
    voiceActive?: boolean
    avatarRow?: Record<string, unknown> | null
    agentConfig?: Record<string, unknown>
    policyError?: { message: string } | null
  } = {},
) {
  const { voiceActive = true, avatarRow = null, agentConfig = {}, policyError = null } = opts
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
      builder.single = () => {
        if (table === 'client_workspaces') {
          return Promise.resolve({
            data: policyError ? null : { agent_config: agentConfig },
            error: policyError,
          })
        }
        return Promise.resolve({ data: null, error: null })
      }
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
  it('does not advertise Avatar Studio while generate_avatar is catalog-hidden', async () => {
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

    expect(prompt).not.toMatch(/Avatar Studio/i)
    expect(prompt).not.toContain('generate_avatar / get_avatar_status')
    expect(prompt).not.toMatch(/talking-head AVATAR/i)
    expect(prompt).not.toContain('generate_avatar')
  })
})

describe('buildAgentSystemPrompt — brand context enrichment (Stage 1)', () => {
  function clientWith(opts: {
    guidelineApproved: boolean
    guidelineMarkdown: string
    guidelineReadErrorAt?: 'guideline' | 'version'
    masterLensReadError?: boolean
    workspaceBrandReadError?: boolean
    recent: Array<{
      review_status: string
      content: unknown
      rejection_reason?: string | null
      regeneration_feedback?: string | null
    }>
  }): SupabaseClient {
    return {
      from(table: string) {
        const b: Record<string, unknown> = {}
        const chain = () => b
        b.select = chain
        b.eq = chain
        b.is = chain
        b.or = chain
        b.order = chain
        b.limit = () =>
          Promise.resolve({
            data: table === 'content_outputs' ? opts.recent : [],
            error: null,
          })
        b.maybeSingle = () => {
          if (table === 'client_workspaces' && opts.workspaceBrandReadError) {
            return Promise.resolve({ data: null, error: { message: 'workspace database offline' } })
          }
          if (table === 'lenses') {
            return Promise.resolve(opts.masterLensReadError
              ? { data: null, error: { message: 'database offline' } }
              : { data: null, error: null })
          }
          if (table === 'editorial_guidelines') {
            if (opts.guidelineReadErrorAt === 'guideline') {
              return Promise.resolve({ data: null, error: { message: 'database offline' } })
            }
            return Promise.resolve({ data: { id: 'eg-1' }, error: null })
          }
          if (table === 'editorial_guideline_versions') {
            if (opts.guidelineReadErrorAt === 'version') {
              return Promise.resolve({ data: null, error: { message: 'database offline' } })
            }
            // The real query requires `is_approved = true`; an unapproved guideline therefore
            // returns NO row. Model exactly that — it is the whole point of the guard.
            return Promise.resolve({
              data: opts.guidelineApproved
                ? {
                    id: 'egv-1',
                    rendered_markdown: opts.guidelineMarkdown,
                    // The generation view is what the loader serves. It is no longer null-with-a-
                    // fallback-to-the-full-render: a null view is now COMPUTED from json_payload,
                    // which for this fixture's absent payload is empty. The fixture states what it
                    // means — this row's guideline text is what reaches the prompt.
                    rendered_generation_markdown: opts.guidelineMarkdown,
                  }
                : null,
              error: null,
            })
          }
          return Promise.resolve({ data: null, error: null }) // compliance_workspace_config, etc.
        }
        b.single = () => {
          if (table === 'client_workspaces') {
            return Promise.resolve({
              data: {
                id: 'ws-1',
                name: 'berita ks',
                slug: 'berita-ks',
                created_by: USER_ID, // owner arm of resolveWorkspaceActor — no is_staff RPC needed
                archived_at: null,
                agent_config: null,
                lens_id: null,
                brand_kit_id: null,
                lenses: null,
                brand_kits: null,
              },
              error: null,
            })
          }
          return Promise.resolve({ data: null, error: null })
        }
        return b
      },
    } as unknown as SupabaseClient
  }

  it('feeds an APPROVED editorial guideline into the prompt', async () => {
    const client = clientWith({
      guidelineApproved: true,
      guidelineMarkdown: '## Voice\nPunchy, numbers-first, Malay headlines.',
      recent: [],
    })
    const prompt = await buildAgentSystemPrompt('ws-1', USER_ID, client)
    expect(prompt).toContain('Editorial Guideline')
    expect(prompt).toContain('numbers-first, Malay headlines')
  })

  it('does NOT feed an UNAPPROVED guideline — never brief the agent with a draft', async () => {
    const client = clientWith({
      guidelineApproved: false,
      guidelineMarkdown: 'DRAFT — do not use',
      recent: [],
    })
    const prompt = await buildAgentSystemPrompt('ws-1', USER_ID, client)
    expect(prompt).not.toContain('DRAFT — do not use')
  })

  it.each(['guideline', 'version'] as const)(
    'fails the agent prompt when the approved-guideline %s query fails',
    async (guidelineReadErrorAt) => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const client = clientWith({
        guidelineApproved: false,
        guidelineMarkdown: '',
        guidelineReadErrorAt,
        recent: [],
      })

      await expect(buildAgentSystemPrompt('ws-1', USER_ID, client))
        .rejects.toThrow(/guideline.*retry/i)

      errorSpy.mockRestore()
    },
  )

  it('fails the agent prompt when the canonical Master Lens lookup fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = clientWith({
      guidelineApproved: false,
      guidelineMarkdown: '',
      masterLensReadError: true,
      recent: [],
    })

    await expect(buildAgentSystemPrompt('ws-1', USER_ID, client))
      .rejects.toThrow(/Master Lens.*retry/i)

    errorSpy.mockRestore()
  })

  it('fails the agent prompt when its workspace brand-context read fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const client = clientWith({
      guidelineApproved: false,
      guidelineMarkdown: '',
      workspaceBrandReadError: true,
      recent: [],
    })

    await expect(buildAgentSystemPrompt('ws-1', USER_ID, client))
      .rejects.toThrow(/Master Lens.*retry/i)

    errorSpy.mockRestore()
  })

  it('tells the model to classify every new text request with text_kind', async () => {
    const client = clientWith({
      guidelineApproved: false,
      guidelineMarkdown: '',
      recent: [],
    })

    const prompt = await buildAgentSystemPrompt('ws-1', USER_ID, client)

    expect(prompt).toContain('MUST pass text_kind="article"')
    expect(prompt).toContain('text_kind="non_article"')
  })

  it('surfaces past feedback so the agent learns from corrections', async () => {
    const client = clientWith({
      guidelineApproved: false,
      guidelineMarkdown: '',
      recent: [
        {
          review_status: 'rejected',
          content: { content: 'A too-formal tweet about rates' },
          rejection_reason: 'Too formal, and it buried the number',
        },
        { review_status: 'approved', content: { content: 'A punchy approved one' } },
      ],
    })
    const prompt = await buildAgentSystemPrompt('ws-1', USER_ID, client)
    expect(prompt).toMatch(/feedback/i)
    expect(prompt).toContain('Too formal, and it buried the number')
    expect(prompt).toContain('A too-formal tweet about rates')
  })
})

describe('tool policy gate (U1)', () => {
  it.each(['research_topic', 'complete_task'] as const)(
    'fails closed before executing %s when the authoritative policy read fails',
    async (toolName) => {
      const client = makeServiceClient({ policyError: { message: 'offline' } })
      const result = await executeAgentTool(
        toolName,
        toolName === 'research_topic' ? { topic: 'current news' } : { summary: 'done' },
        WORKSPACE_ID,
        USER_ID,
        client,
      )
      expect(result).toMatchObject({
        success: false,
        error: expect.stringMatching(/reference/i),
        errorId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      })
      expect(result.completed).toBeUndefined()
    },
  )

  it('refuses publish_content by default, even when the model calls it unprompted', async () => {
    // Filtering the definitions keeps the tool out of the model's context — but a model
    // can emit a call for a name it was never offered, so the executor is the real gate.
    const client = makeServiceClient()

    const result = await executeAgentTool(
      'publish_content',
      { content_output_id: 'co-1', platforms: ['linkedin'] },
      WORKSPACE_ID,
      USER_ID,
      client,
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not enabled/i)
  })

  it('refuses a tool the operator left out of a non-empty allowlist', async () => {
    const client = makeServiceClient({ agentConfig: { enabledTools: ['search_articles'] } })

    const result = await executeAgentTool(
      'review_content',
      { content_output_id: 'co-1', action: 'approve' },
      WORKSPACE_ID,
      USER_ID,
      client,
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/not enabled/i)
  })

  it('lets publish_content through once a human has enabled it', async () => {
    const client = makeServiceClient({ agentConfig: { enabledTools: ['publish_content'] } })

    const result = await executeAgentTool(
      'publish_content',
      { content_output_id: 'co-1', platforms: ['linkedin'] },
      WORKSPACE_ID,
      USER_ID,
      client,
    )

    // It will still fail against this stub client — but on the publish path, not on the gate.
    expect(result.error ?? '').not.toMatch(/not enabled/i)
  })
})

describe('registered output boundary', () => {
  it('normalizes nullable database review status to a stable model-facing value', async () => {
    const scopedClient = {
      from(table: string) {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.order = chain
        builder.single = async () => ({
          data: table === 'workspace_content_stats' ? {} : null,
          error: null,
        })
        builder.limit = async () => ({
          data: table === 'content_outputs'
            ? [{
                id: 'co-null',
                review_status: null,
                created_at: '2026-07-23T00:00:00Z',
                runs: { format_specs: { spec_name: 'text' }, news: { title: 'Draft' } },
              }]
            : [],
          error: null,
        })
        return builder
      },
    }
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: true,
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
      via: 'owner',
      workspace: { id: WORKSPACE_ID, created_by: USER_ID },
      client: scopedClient,
    } as never)
    const result = await executeAgentTool(
      'get_workspace_status',
      {},
      WORKSPACE_ID,
      USER_ID,
      makeServiceClient(),
    )
    expect(result.success).toBe(true)
    expect((result.data as { recentContent: Array<{ status: string }> }).recentContent[0].status)
      .toBe('unknown')
  })

  it('replaces a malformed handler success with an opaque contract error', async () => {
    const policyClient = makeServiceClient()
    const malformedScopedClient = {
      from(table: string) {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.order = chain
        builder.limit = async () => ({ data: [], error: null })
        builder.single = async () => ({
          data: table === 'workspace_content_stats'
            ? { nested_secret: { token: 'must-not-render' } }
            : null,
          error: null,
        })
        return builder
      },
    }
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: true,
      workspaceId: WORKSPACE_ID,
      actorUserId: USER_ID,
      via: 'owner',
      workspace: { id: WORKSPACE_ID, created_by: USER_ID },
      client: malformedScopedClient,
    } as never)

    const result = await executeAgentTool(
      'get_workspace_status',
      {},
      WORKSPACE_ID,
      USER_ID,
      policyClient,
    )
    expect(result).toMatchObject({
      success: false,
      error: expect.stringMatching(/reference/i),
      errorId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
    })
    expect(JSON.stringify(result)).not.toContain('must-not-render')
  })

  it('never exposes exception text and returns a bounded opaque reference', async () => {
    const secret = `provider-secret-${'x'.repeat(40_000)}`
    const client = makeServiceClient({ policyError: { message: secret } })
    const result = await executeAgentTool(
      'complete_task',
      { summary: 'done' },
      WORKSPACE_ID,
      USER_ID,
      client,
    )

    expect(result).toMatchObject({
      success: false,
      errorId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      error: expect.stringMatching(/reference/i),
    })
    expect(JSON.stringify(result)).not.toContain('provider-secret')
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThan(1_000)
  })

  it('does not expose a secret-bearing handler failure result', async () => {
    submitMock.mockRejectedValue(
      new AvatarSubmitError(`provider-secret-${'x'.repeat(20_000)}`, 502),
    )
    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'preset', preset_id: VALID_PRESET, script: 'Hello', voice_slug: VALID_VOICE },
      WORKSPACE_ID,
      USER_ID,
      makeServiceClient(),
    )
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/^Avatar generation failed Reference: /)
    expect(JSON.stringify(result)).not.toContain('provider-secret')
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThan(1_000)
  })

  it('keeps an oversized completed effect successful after safe truncation', async () => {
    submitMock.mockReset()
    submitMock.mockResolvedValue({
      id: 'x'.repeat(80_000),
      status: 'processing',
      apiKey: 'must-not-render',
    })
    const result = await executeAgentTool(
      'generate_avatar',
      { avatar_source: 'preset', preset_id: VALID_PRESET, script: 'Hello', voice_slug: VALID_VOICE },
      WORKSPACE_ID,
      USER_ID,
      makeServiceClient(),
    )

    expect(result.success).toBe(true)
    expect((result.data as { id: string }).id.length).toBeLessThanOrEqual(8_000)
    expect(JSON.stringify(result)).not.toContain('must-not-render')
    expect(submitMock).toHaveBeenCalledTimes(1)
  })

  it('bounds unknown runtime tool failures behind the same opaque envelope', async () => {
    const result = await executeAgentTool(
      'not_registered' as never,
      { injected: 'secret' },
      WORKSPACE_ID,
      USER_ID,
      makeServiceClient(),
    )
    expect(result).toMatchObject({
      success: false,
      errorId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      error: expect.stringMatching(/reference/i),
    })
    expect(JSON.stringify(result)).not.toContain('not_registered')
  })
})

describe('per-call authorization (U3)', () => {
  it('re-verifies on every tool call, so a revoked staff flag is refused at the next call', async () => {
    // Authorizing once at claim time would widen the revocation window from a single tool
    // call to the whole turn plus queue latency. The first call is authorized; the flag is
    // then revoked; the second call must be rejected.
    const client = makeServiceClient()

    vi.mocked(resolveWorkspaceActor)
      .mockClear()
      .mockResolvedValueOnce({
        ok: true,
        workspaceId: WORKSPACE_ID,
        actorUserId: USER_ID,
        via: 'staff',
        workspace: { id: WORKSPACE_ID, created_by: 'someone-else' },
        client: {},
      } as never)
      .mockResolvedValueOnce({ ok: false, reason: 'not_authorized' } as never)

    const first = await executeAgentTool('get_workspace_status', {}, WORKSPACE_ID, USER_ID, client)
    const second = await executeAgentTool('get_workspace_status', {}, WORKSPACE_ID, USER_ID, client)

    expect(resolveWorkspaceActor).toHaveBeenCalledTimes(2)
    expect(first.error ?? '').not.toMatch(/access denied/i)
    expect(second.success).toBe(false)
    expect(second.error).toMatch(/not found or access denied/i)
  })

  it('surfaces an infra failure as retryable, not as a permission denial', async () => {
    const client = makeServiceClient()
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: false,
      reason: 'infra_error',
      error: 'connection reset',
    } as never)

    const result = await executeAgentTool('get_workspace_status', {}, WORKSPACE_ID, USER_ID, client)

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/try again/i)
  })
})
