/**
 * ENG-365 — the request-bound pipeline writes the review status and nothing else.
 *
 * This is the twin of the durable finalize handler (`effects/handlers/content.ts`), and until this
 * file existed nobody pinned the row it writes — only the `reviewStatus` it reports back. That gap
 * is exactly how a scorer gets wired to `content_outputs` again without a test going red: the
 * returned payload can stay honest while the update quietly carries a second column.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const prepareRunMock = vi.fn()
const routeByFormatMock = vi.fn()
vi.mock('@/lib/automation/orchestrator', () => ({
  prepareRun: (...a: unknown[]) => prepareRunMock(...a),
  routeByFormat: (...a: unknown[]) => routeByFormatMock(...a),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const RUN_ID = '30000000-0000-4000-8000-000000000003'

function makeClient(updates: Array<Record<string, unknown>>) {
  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => { table = t; return b }
  b.select = () => b
  b.update = (payload: Record<string, unknown>) => {
    if (table === 'content_outputs') updates.push(payload)
    return b
  }
  b.eq = () => b
  b.is = () => b
  b.or = () => b
  b.order = () => b
  b.limit = () => b
  b.single = async () => (
    table === 'client_workspaces'
      ? { data: { lens_id: 'lens-1', agent_config: {} }, error: null }
      : { data: null, error: null }
  )
  b.maybeSingle = async () => (
    table === 'format_specs'
      ? { data: { id: 'text-spec-id' }, error: null }
      : table === 'lenses'
        ? { data: { id: 'lens-1', name: 'Canonical Master' }, error: null }
        : table === 'news'
          ? { data: { news_id: 'news-1' }, error: null }
          : { data: null, error: null }
  )
  return b as never
}

beforeEach(() => {
  vi.clearAllMocks()
  prepareRunMock.mockResolvedValue({
    skipped: false,
    runId: RUN_ID,
    lensMarkdown: '# Lens',
    lensVersion: 1,
    article: { title: 'Port fees rise' },
  })
  routeByFormatMock.mockResolvedValue({
    format: 'Text',
    contentData: { headline: 'Port fees rise' },
    gatedForApproval: false,
    isGraphicQueued: false,
  })
})

describe('executeGenerateFullPipeline — ENG-267 / ENG-365 review status', () => {
  it('updates content_outputs with exactly { review_status: pending_review }', async () => {
    const updates: Array<Record<string, unknown>> = []
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, client: makeClient(updates), actorUserId: USER, workspaceId: WS,
    } as never)

    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'text', text_kind: 'non_article', format_description: 'a short brief' },
      WS,
      USER,
      makeClient(updates),
    )

    expect(res.error).toBeUndefined()
    expect(res.success).toBe(true)
    expect(updates).toEqual([{ review_status: 'pending_review' }])
  })

  it('reports pending_review to the agent and narrates no confidence score', async () => {
    const updates: Array<Record<string, unknown>> = []
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, client: makeClient(updates), actorUserId: USER, workspaceId: WS,
    } as never)

    const res = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'news-1', modality: 'text', text_kind: 'non_article', format_description: 'a short brief' },
      WS,
      USER,
      makeClient(updates),
    ) as { success: true; data: Record<string, unknown> }

    expect(res.data.reviewStatus).toBe('pending_review')
    expect(res.data).not.toHaveProperty('confidenceScore')
    expect(res.data.runId).toBe(RUN_ID)
    expect(res.data.article).toBe('Port fees rise')
  })
})
