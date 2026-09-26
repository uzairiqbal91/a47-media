import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { loadResolvedRuleset } from '@/lib/compliance/ruleset-store'
import { GET } from '@/app/api/v1/workspaces/[id]/feed/route'
import {
  VALID_TOKEN,
  WORKSPACE_ID,
  ACTOR_ID,
  CLUSTER_ID,
  CARD_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/compliance/ruleset-store', () => ({
  loadResolvedRuleset: vi.fn(),
}))

vi.mock('@/lib/compliance/check', () => ({
  runAdvisoryCheck: vi.fn(() => ({ status: 'pass', flags: [] })),
}))

const PASSING_RULESET = {
  jurisdiction: 'AE',
  rules: [],
  baselineRulesetId: 'baseline',
  overrideRulesetId: null,
}

function feedUrl(query = `actorId=${ACTOR_ID}`) {
  return `http://localhost/api/v1/workspaces/${WORKSPACE_ID}/feed?${query}`
}

function setFeed(opts: {
  staff?: boolean
  approver?: boolean
  jurisdiction?: string | null
  cards?: unknown[]
  pubError?: unknown
}) {
  const publishers = makeChain({
    data: { is_staff: opts.staff !== false },
    error: opts.pubError ?? null,
  } as Resolved)
  const approvers = makeChain({
    data: opts.approver ? { id: ACTOR_ID } : null,
    error: null,
  })
  const config = makeChain({
    data: { jurisdiction: opts.jurisdiction === undefined ? 'AE' : opts.jurisdiction },
    error: null,
  })
  const cards = makeChain({
    data: opts.cards ?? [],
    error: null,
  })
  const from = vi.fn((table: string) => {
    switch (table) {
      case 'publishers':
        return publishers
      case 'compliance_workspace_approvers':
        return approvers
      case 'compliance_workspace_config':
        return config
      case 'feed_idea_cards':
        return cards
      default:
        throw new Error(`unexpected table ${table}`)
    }
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({ from }) as never)
  return { from, publishers, approvers, config, cards }
}

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
  vi.mocked(loadResolvedRuleset).mockResolvedValue(PASSING_RULESET)
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/workspaces/:id/feed — auth', () => {
  it('returns 401 when Bearer is missing even with a cookie session', async () => {
    const res = await GET(makeRequest({ Cookie: 'sb-access-token=session' }, feedUrl()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('returns 401 for a bad token', async () => {
    const res = await GET(
      makeRequest({ Authorization: 'Bearer not-the-token-not-the-token' }, feedUrl()),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns 403 when actorId is missing', async () => {
    setFeed({ staff: true })
    const res = await GET(makeRequest(bearerHeaders(), 'http://localhost/api/v1/workspaces/feed'), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
  })

  it('returns 403 for a non-staff non-approver actor', async () => {
    const { publishers, approvers } = setFeed({ staff: false, approver: false })
    const res = await GET(makeRequest(bearerHeaders(), feedUrl()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Forbidden' })
    expect(publishers.eq).toHaveBeenCalledWith('id', ACTOR_ID)
    expect(approvers.eq).toHaveBeenCalledWith('approver_id', ACTOR_ID)
    expect(approvers.is).toHaveBeenCalledWith('revoked_at', null)
  })

  it('returns the same 404 body for an invalid workspace id', async () => {
    const res = await GET(makeRequest(bearerHeaders(), feedUrl()), PARAMS('not-a-uuid'))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/workspaces/:id/feed — reads', () => {
  const card = {
    id: CARD_ID,
    client_workspace_id: WORKSPACE_ID,
    cluster_id: CLUSTER_ID,
    lane: 'trending',
    score: 0.9,
    relevance_reasoning: 'Local festival this week',
    trend_signal: 'Rising',
    credibility: 0.8,
    compliance_flag: 'clear',
    localized_angle: 'Dubai weekend angle',
    for_date: '2026-09-23',
    created_at: '2026-09-23T00:00:00Z',
  }

  it('returns a gated ok payload for a staff actor', async () => {
    setFeed({ staff: true, cards: [card], jurisdiction: 'AE' })
    const res = await GET(
      makeRequest(bearerHeaders(), feedUrl(`actorId=${ACTOR_ID}&date=2026-09-23`)),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      state: 'ok',
      workspaceId: WORKSPACE_ID,
      forDate: '2026-09-23',
      filteredCount: 0,
      lanes: {
        trending: [
          {
            id: CARD_ID,
            clusterId: CLUSTER_ID,
            lane: 'trending',
            score: 0.9,
            relevanceReasoning: 'Local festival this week',
            trendSignal: 'Rising',
            credibility: 0.8,
            complianceFlag: 'clear',
            localizedAngle: 'Dubai weekend angle',
          },
        ],
        local_angle: [],
        calendar: [],
        evergreen: [],
      },
    })
  })

  it('returns no_source when jurisdiction is missing', async () => {
    setFeed({ staff: true, jurisdiction: null, cards: [card] })
    const res = await GET(makeRequest(bearerHeaders(), feedUrl()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.state).toBe('no_source')
    expect(body.message).toMatch(/no source/i)
    expect(body.lanes.trending).toEqual([])
  })

  it('returns empty when the day has no cards', async () => {
    setFeed({ staff: true, jurisdiction: 'AE', cards: [] })
    const res = await GET(
      makeRequest(bearerHeaders(), feedUrl(`actorId=${ACTOR_ID}&date=2026-09-23`)),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.state).toBe('empty')
    expect(body.message).toMatch(/No ideas/)
  })

  it('returns all_filtered when every card is hard-gated', async () => {
    setFeed({
      staff: true,
      jurisdiction: 'AE',
      cards: [{ ...card, compliance_flag: 'hard_gated' }],
    })
    const res = await GET(
      makeRequest(bearerHeaders(), feedUrl(`actorId=${ACTOR_ID}&date=2026-09-23`)),
      PARAMS(WORKSPACE_ID),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.state).toBe('all_filtered')
    expect(body.filteredCount).toBe(1)
    expect(body.lanes.trending).toEqual([])
  })
})
