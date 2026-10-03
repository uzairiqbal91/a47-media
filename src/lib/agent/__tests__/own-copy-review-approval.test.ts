/**
 * ENG-893 — the agent paths around an own-copy piece:
 *  - `review_content` never approves the client's own copy with a claim no source supports, on ANY
 *    turn (a person approves it, in the workspace); a reject stays allowed.
 *  - a research call clears the turn's latest research on every non-verified exit, so an earlier
 *    verified research never backs a later draft.
 *  - a reel made from an own-copy grounding row is own copy too (the media class), not factual.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: vi.fn() }))
vi.mock('@/lib/agent/durable/task-event-store', () => ({ appendTaskEvent: vi.fn(async () => ({})) }))

import {
  createTurnResearchState,
  createTurnUrlState,
  executeAgentTool,
  latestVerifiedResearchArticleId,
  recordLatestResearch,
  resolveArticleSources,
} from '@/lib/agent/agent-tools'
import { buildOwnCopyArticle } from '@/lib/content/own-copy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { AURUM_DRAFT } from '@/lib/content/__tests__/fixtures/eng890-operator-requests'

const USER = 'user-1'
const WS = 'ws-1'
const OUTPUT = 'co-1'

function harness(options: { contentClass: string }) {
  const updates: Array<Record<string, unknown>> = []
  const scoped = {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.single = async () => ({
        data: table === 'content_outputs'
          ? { id: OUTPUT, review_status: 'pending_review', client_workspace_id: WS, content: 'CAROUSEL_FORMAT', hero_image: null, content_class: options.contentClass }
          : null,
        error: null,
      })
      builder.update = (payload: Record<string, unknown>) => {
        updates.push(payload)
        return { eq: async () => ({ error: null }) }
      }
      return builder
    },
  }
  const service = {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      const chain = () => builder
      builder.select = chain
      builder.eq = chain
      builder.single = async () => ({ data: table === 'client_workspaces' ? { agent_config: {} } : null, error: null })
      builder.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { trigger_type: 'chat', execution_profile: 'workspace' } : null, error: null })
      return builder
    },
  }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    actorUserId: USER,
    via: 'owner',
    workspace: { id: WS, created_by: USER, onboarding_status: 'onboarded' },
    client: scoped,
  } as never)
  return { service: service as unknown as SupabaseClient, updates }
}

describe('review_content — the agent never approves own copy with a flagged claim', () => {
  it('refused on every turn, attended chat included; nothing is written', async () => {
    const { service, updates } = harness({ contentClass: 'own_copy_unsupported' })
    const result = await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'approve' }, WS, USER, service, null, { agentTaskId: 'task-1' })
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/only a person may approve it, in the workspace/)
    expect(updates).toHaveLength(0)
  })

  it('a reject is never refused, and other classes are untouched', async () => {
    const reject = harness({ contentClass: 'own_copy_unsupported' })
    expect((await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'reject', reason: 'no' }, WS, USER, reject.service, null, { agentTaskId: 'task-1' })).success).toBe(true)
    const clean = harness({ contentClass: 'own_copy' })
    expect((await executeAgentTool('review_content', { content_output_id: OUTPUT, action: 'approve' }, WS, USER, clean.service, null, { agentTaskId: 'task-1' })).success).toBe(true)
  })
})

describe('the latest research, not the sticky outcome, backs own copy', () => {
  function verifiedResearch() {
    const state = createTurnResearchState()
    state.outcome = 'factual'
    state.articleId = 'article-A'
    recordLatestResearch(state, { articleId: 'article-A', verified: true })
    return state
  }

  it('research A verified, then research B found nothing → nothing backs the draft; the media rule\'s stickiness stands', () => {
    const state = verifiedResearch()
    expect(latestVerifiedResearchArticleId(state)).toBe('article-A')
    recordLatestResearch(state, null)
    expect(state.outcome).toBe('factual')
    expect(latestVerifiedResearchArticleId(state)).toBeNull()
  })

  it('a social-only research backs nothing', () => {
    const state = createTurnResearchState()
    recordLatestResearch(state, { articleId: 'article-S', verified: false })
    expect(latestVerifiedResearchArticleId(state)).toBeNull()
  })

  it('an invalid (too short) topic clears it', async () => {
    const { service } = harness({ contentClass: 'factual' })
    const research = verifiedResearch()
    await executeAgentTool('research_topic', { topic: 'ab' }, WS, USER, service, null, { agentTaskId: 'task-1', research })
    expect(latestVerifiedResearchArticleId(research)).toBeNull()
  })

  it('a refusal before any fetch clears it', async () => {
    const { service } = harness({ contentClass: 'factual' })
    const research = verifiedResearch()
    const urls = createTurnUrlState('')
    urls.urls.push({ url: 'https://example.com/a', state: 'asked' })
    const result = await executeAgentTool('research_topic', { topic: 'Malaysia listings', source_urls: ['https://example.com/a'] }, WS, USER, service, null, { agentTaskId: 'task-1', research, urls })
    expect(result.success).toBe(false)
    expect(latestVerifiedResearchArticleId(research)).toBeNull()
  })
})

describe('a reel made from an own-copy row is own copy (the media class)', () => {
  function newsClient(row: Record<string, unknown>) {
    return {
      from() {
        const builder: Record<string, unknown> = {}
        const chain = () => builder
        builder.select = chain
        builder.eq = chain
        builder.or = chain
        builder.not = chain
        builder.order = chain
        builder.limit = chain
        // Every read (the conversation carry's `runs` read included) lands on the own-copy row.
        builder.maybeSingle = async () => ({ data: row, error: null })
        return builder
      },
    } as unknown as SupabaseClient
  }

  it('flagged claims → own_copy_unsupported, never factual; no sources → not research-derived', async () => {
    const article = buildOwnCopyArticle(AURUM_DRAFT, null, { key: 'k', conversation: 'c' })
    const row = { news_id: 'own-1', source_type: 'operator_copy', publisher_id: USER, sources: [], ...article }
    const resolved = await resolveArticleSources(newsClient(row), 'own-1', USER, { outcome: 'factual', articleId: 'research-1' })
    expect(resolved.contentClass).toBe('own_copy_unsupported')
    expect(resolved.researchDerived).toBe(false)
    expect(resolved.sources).toEqual([])
  })

  // ENG-980 — no superlative: "the best" is a claim a source must back now.
  const draft = 'We believe good stories start small. We have seen it again and again. That is why we tell them.'
  const source = { url: 'https://theedgemalaysia.com/node/1', title: 'A story', excerpt: 'text', excerpt_v: 2 }
  const backedRow = () => ({
    news_id: 'own-2',
    source_type: 'operator_copy',
    publisher_id: USER,
    sources: [source],
    ...buildOwnCopyArticle(draft, { articleId: 'research-1', research: 'x', sources: [source] }, { key: 'k', conversation: 'c' }),
  })

  it('every claim backed by THIS turn\'s own verified research → own_copy, with its sources cited', async () => {
    const turn = { outcome: 'factual' as const, articleId: 'research-1', latest: { articleId: 'research-1', verified: true } }
    const resolved = await resolveArticleSources(newsClient(backedRow()), 'own-2', USER, turn)
    expect(resolved.contentClass).toBe('own_copy')
    expect(resolved.researchDerived).toBe(true)
  })

  it('review round 3, finding 1 — a video carried onto the row with no research this turn is own_copy_unsupported (held), never clean', async () => {
    // The conversation carry: no article_id, nothing researched this turn.
    const carried = await resolveArticleSources(newsClient(backedRow()), '', USER, null, { toolName: 'generate_video', conversationId: 'c' })
    expect(carried.contentClass).toBe('own_copy_unsupported')
    expect(carried.sources).toEqual([source])
    // Research this turn that verified a DIFFERENT article, or verified nothing, does not back it either.
    const other = { outcome: 'factual' as const, articleId: 'research-9', latest: { articleId: 'research-9', verified: true } }
    expect((await resolveArticleSources(newsClient(backedRow()), 'own-2', USER, other)).contentClass).toBe('own_copy_unsupported')
    const unverified = { outcome: 'unverified' as const, articleId: 'research-1', latest: { articleId: 'research-1', verified: false } }
    expect((await resolveArticleSources(newsClient(backedRow()), 'own-2', USER, unverified)).contentClass).toBe('own_copy_unsupported')
  })
})
