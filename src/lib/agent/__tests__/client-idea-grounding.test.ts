// @vitest-environment node
/**
 * ENG-1528 — "turn this idea into a script": the server reads the idea off THIS workspace's shelf by id,
 * only for the owner or staff, only as a text piece, and grounds it as own copy with no news support.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

let via: 'owner' | 'staff' | 'allowlist' | null = 'owner'
let capability = 'none'
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => (via ? { ok: true, via } : { ok: false, reason: 'not_authorized' })),
}))
vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities: vi.fn(async () => ({ kind: capability, workspaceIds: [] })) }))
vi.mock('@/lib/content/operator-brief', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/content/operator-brief')>()),
  loadOperatorWords: vi.fn(async () => ({ brief: 'A 60-second script for parents', context: null, plannedHeadline: null, readFailed: false })),
}))

import { decideClientIdea } from '../own-copy-grounding'
import { readOwnCopyArticle, isClientIdeaArticle } from '@/lib/content/own-copy'

const WS = '11111111-1111-4111-8111-111111111111'
const IDEA = '22222222-2222-4222-8222-222222222222'
let rows: Array<Record<string, unknown>>
const filters: Array<[string, unknown]> = []

const client = {
  from: () => {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (col: string, val: unknown) => { filters.push([col, val]); return q },
      maybeSingle: async () => ({ data: rows.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null, error: null }),
    }
    return q
  },
} as never

const input = (over: Record<string, unknown> = {}) => ({ actorUserId: 'u1', workspaceId: WS, conversationId: 'conv-1', taskId: 'task-1', ideaId: IDEA, modality: 'text', ...over })

beforeEach(() => {
  via = 'owner'
  capability = 'none'
  filters.length = 0
  rows = [{ id: IDEA, client_workspace_id: WS, kind: 'idea', is_enabled: true, updated_at: '2026-10-21T10:00:00Z', title: 'Lantern repairs', sections: [{ label: 'idea', text: 'A script on who repairs a lantern when it breaks.' }] }]
})

describe('decideClientIdea', () => {
  it('grounds the shelf idea as own copy with no support, marked as a client idea, with the operator\'s brief', async () => {
    const decision = await decideClientIdea(client, input())
    expect(decision.kind).toBe('own_copy')
    if (decision.kind !== 'own_copy') return
    expect(decision.plan.sources).toEqual([])
    expect(decision.plan.supportingArticleId).toBeNull()
    const article = readOwnCopyArticle({ source_type: 'operator_copy', article_detail_json: decision.plan.fields.article_detail_json })
    expect(article?.draft).toBe('A script on who repairs a lantern when it breaks.')
    expect(isClientIdeaArticle(article)).toBe(true)
    // Staging 142034af — the subject (the run's protected topic) is the idea's first sentence, not three of its words.
    expect(decision.plan.fields.title).toBe('Client idea: A script on who repairs a lantern when it breaks')
    expect(decision.plan.fields.search_keyword).toBe('A script on who repairs a lantern when it breaks')
    expect(decision.plan.fields.deep_research_article).toMatch(/none of its facts or figures has been checked/)
    expect(decision.plan.fields.deep_research_article).toMatch(/never mentions checking, verifying or confirming anything/)
    expect(decision.operator?.brief).toBe('A 60-second script for parents')
    // Read from THIS workspace only.
    expect(filters).toContainEqual(['client_workspace_id', WS])
  })

  it('refuses a review-only guest and an external user', async () => {
    via = 'allowlist'
    expect((await decideClientIdea(client, input())).kind).toBe('refused')
    via = 'owner'
    capability = 'external'
    expect((await decideClientIdea(client, input())).kind).toBe('refused')
  })

  it('refuses another workspace\'s idea, a note, a switched-off idea, and a carousel', async () => {
    expect((await decideClientIdea(client, input({ workspaceId: '33333333-3333-4333-8333-333333333333' }))).kind).toBe('refused')
    rows[0].kind = 'note'
    expect((await decideClientIdea(client, input())).kind).toBe('refused')
    rows[0].kind = 'idea'
    rows[0].is_enabled = false
    expect((await decideClientIdea(client, input())).kind).toBe('refused')
    rows[0].is_enabled = true
    expect((await decideClientIdea(client, input({ modality: 'carousel' }))).kind).toBe('refused')
  })

  it('an edited idea is a new row (the key moves with updated_at)', async () => {
    const first = await decideClientIdea(client, input())
    rows[0].updated_at = '2026-10-21T11:00:00Z'
    const second = await decideClientIdea(client, input())
    const key = (d: typeof first) => (d.kind === 'own_copy' ? d.plan.fields.article_detail_json.own_copy.key : null)
    expect(key(first)).not.toBe(key(second))
  })
})
