import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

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

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'

const USER_ID = 'user-123'
const WORKSPACE_ID = 'ws-456'

/**
 * Minimal chainable Supabase mock. `agentConfig` is the workspace's tool policy,
 * which `executeAgentTool` re-reads on every call to decide whether the tool is
 * enabled at all (U1's gate).
 */
function makeServiceClient(
  opts: {
    agentConfig?: Record<string, unknown>
    policyError?: { message: string } | null
  } = {},
) {
  const { agentConfig = {}, policyError = null } = opts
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
      builder.maybeSingle = () => Promise.resolve({ data: null, error: null })
      return builder
    },
    _calls: calls,
  } as unknown as SupabaseClient & { _calls: { table: string }[] }
}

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
        b.in = chain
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
