/**
 * ENG-298 U3 / R7 (AE8) + R3 (AE3) — an unsourced editorial article cannot start NEW media work,
 * and the provenance that already works keeps working.
 *
 * The audited incident: live research failed twice in 47 seconds, the agent fell back to the
 * library, and a publishable piece asserting a checkable claim came out with no sources and no
 * signal that a fallback had happened. Cutting the by-ID lane is what makes that outage stop at a
 * refusal instead of degrading into a finished piece.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const submitAvatarMock = vi.fn()
vi.mock('@/lib/ai/avatar-submit', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/avatar-submit')>('@/lib/ai/avatar-submit')
  return { ...actual, submitAvatarGeneration: (...args: unknown[]) => submitAvatarMock(...args) }
})

const linkToWorkspaceMock = vi.fn(async (_input: Record<string, unknown>) => ({ linked: true }))
vi.mock('@/lib/agent/media-bridge', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agent/media-bridge')>('@/lib/agent/media-bridge')
  return {
    ...actual,
    linkGenerationToWorkspace: (input: Record<string, unknown>) => linkToWorkspaceMock(input),
  }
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

import { executeAgentTool, resolveArticleSources } from '@/lib/agent/agent-tools'
import { PRESET_AVATARS } from '@/lib/ai/ai-avatar-models'

const USER_ID = 'user-298'
const WORKSPACE_ID = 'ws-298'
const ARTICLE_ID = '11111111-1111-4111-8111-111111111111'
const SOURCED = [{ url: 'https://reuters.com/story', source_name: 'Reuters' }]

type Article = { news_id: string; source_type: string; sources: unknown } | null

/**
 * A `news`-shaped client. `article` is what BOTH the rescue probe and the provenance read resolve —
 * null means the id matches nothing this actor may use.
 */
function makeClient(article: Article, extra: { agentConfig?: Record<string, unknown> } = {}) {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = self
      chain.or = self
      chain.order = self
      chain.limit = self
      chain.single = () =>
        table === 'client_workspaces'
          ? Promise.resolve({ data: { agent_config: extra.agentConfig ?? {} }, error: null })
          : Promise.resolve({ data: null, error: null })
      chain.maybeSingle = () => {
        if (table === 'news') return Promise.resolve({ data: article, error: null })
        if (table === 'video_voices') return Promise.resolve({ data: { slug: 'narrator-en' }, error: null })
        return Promise.resolve({ data: null, error: null })
      }
      return chain
    },
  } as unknown as SupabaseClient
}

describe('resolveArticleSources — unsourced editorial refusal (ENG-298 R7)', () => {
  it('refuses an editorial article whose sources are empty', async () => {
    const result = await resolveArticleSources(
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: [] }),
      ARTICLE_ID,
      USER_ID,
    )
    expect(result.unsourcedRefusal).toContain(ARTICLE_ID)
    expect(result.unsourcedRefusal).toMatch(/carries no sources/i)
  })

  it('AE3: a SOURCED editorial article resolves normally — sources attached, class not creative', async () => {
    const result = await resolveArticleSources(
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: SOURCED }),
      ARTICLE_ID,
      USER_ID,
    )
    expect(result.unsourcedRefusal).toBeNull()
    expect(result.sources.map((s) => s.url)).toEqual(['https://reuters.com/story'])
    expect(result.researchDerived).toBe(true)
    expect(result.contentClass).not.toBe('creative')
  })

  it('does not refuse a legacy bare-URL string row', async () => {
    const result = await resolveArticleSources(
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: 'https://bloomberg.com/x' }),
      ARTICLE_ID,
      USER_ID,
    )
    expect(result.unsourcedRefusal).toBeNull()
  })

  it('leaves the research lane alone — a source-less user_topic article is not refused', async () => {
    // A research turn that verified nothing must still land factual_unverified (AE6), never a
    // refusal: that is a different failure with a different remedy.
    const result = await resolveArticleSources(
      makeClient({ news_id: ARTICLE_ID, source_type: 'user_topic', sources: [] }),
      ARTICLE_ID,
      USER_ID,
      { articleId: ARTICLE_ID, outcome: 'unverified' } as never,
    )
    expect(result.unsourcedRefusal).toBeNull()
    expect(result.contentClass).toBe('factual_unverified')
  })

  it('an id that matches nothing keeps its pre-existing silent path, not a sourcing refusal', async () => {
    // Blaming sourcing for a typo would send the operator looking for the wrong problem.
    const result = await resolveArticleSources(makeClient(null), ARTICLE_ID, USER_ID)
    expect(result.unsourcedRefusal).toBeNull()
    expect(result.sources).toEqual([])
  })

  it('no article id at all → the creative lane is unchanged', async () => {
    const result = await resolveArticleSources(makeClient(null), '', USER_ID)
    expect(result.unsourcedRefusal).toBeNull()
    expect(result.researchDerived).toBe(false)
    expect(result.contentClass).toBe('creative')
  })
})

describe('AE8 — the by-ID refusal reaches the media tools before anything is spent', () => {
  beforeEach(() => {
    submitAvatarMock.mockReset()
    linkToWorkspaceMock.mockClear()
  })

  it('generate_video refuses an unsourced editorial article with an actionable message', async () => {
    const result = await executeAgentTool(
      'generate_video',
      { prompt: 'A 20s explainer', article_id: ARTICLE_ID },
      WORKSPACE_ID,
      USER_ID,
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: [] }),
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/carries no sources/i)
    // The two ways forward, named — AE8's whole requirement.
    expect(result.error).toMatch(/search_articles/)
    expect(result.error).toMatch(/research_topic/)
    // And the thing the incident got wrong: it must not read as an outage worth retrying.
    expect(result.error).toMatch(/not an outage/i)
    // Nothing was created: no feed link, so no content_output row.
    expect(linkToWorkspaceMock).not.toHaveBeenCalled()
  })

  it('generate_avatar refuses BEFORE the credit-bearing submit', async () => {
    const result = await executeAgentTool(
      'generate_avatar',
      {
        avatar_source: 'preset',
        preset_id: PRESET_AVATARS[0].id,
        script: 'Hello',
        voice_slug: 'narrator-en',
        article_id: ARTICLE_ID,
      },
      WORKSPACE_ID,
      USER_ID,
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: [] }),
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/carries no sources/i)
    // The credit gate: the avatar is billed inside submitAvatarGeneration. If this ever fires, the
    // refusal has drifted back below the spend.
    expect(submitAvatarMock).not.toHaveBeenCalled()
    expect(linkToWorkspaceMock).not.toHaveBeenCalled()
  })

  it('generate_avatar still submits for a SOURCED editorial article', async () => {
    submitAvatarMock.mockResolvedValue({ id: 'gen-1', status: 'processing' })
    const result = await executeAgentTool(
      'generate_avatar',
      {
        avatar_source: 'preset',
        preset_id: PRESET_AVATARS[0].id,
        script: 'Hello',
        voice_slug: 'narrator-en',
        article_id: ARTICLE_ID,
      },
      WORKSPACE_ID,
      USER_ID,
      makeClient({ news_id: ARTICLE_ID, source_type: 'editorial', sources: SOURCED }),
    )

    expect(result.success).toBe(true)
    expect(submitAvatarMock).toHaveBeenCalledTimes(1)
    // AE3 at the bridge: the output inherits the article's sources, and is not creative.
    const linked = linkToWorkspaceMock.mock.calls[0][0] as unknown as {
      sources: { url: string }[]
      contentClass: string
    }
    expect(linked.sources.map((s) => s.url)).toEqual(['https://reuters.com/story'])
    expect(linked.contentClass).not.toBe('creative')
  })
})
