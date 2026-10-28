import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  resolveWorkspaceActor: vi.fn(),
  loadBrandIdentity: vi.fn(),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
}))

vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: mocks.loadBrandIdentity,
}))

import { buildAgentSystemPrompt } from './workspace-context'

const WORKSPACE_A_ID = '11111111-1111-4111-8111-111111111111'
const WORKSPACE_B_ID = '22222222-2222-4222-8222-222222222222'

interface LearningRuleFixture {
  id: string
  client_workspace_id: string
  status: string
  rule_text: string
  failure_signature: string
}

interface ChatPreferenceFixture {
  client_workspace_id: string
  rule_text: string
  signature: string
}

interface TestState {
  workspaceRules: LearningRuleFixture[]
  platformSignals: Array<Record<string, unknown>>
  chatPreferences: ChatPreferenceFixture[]
}

interface QueryRecord {
  table: string
  filters: Record<string, unknown>
}

function makeClient(state: TestState) {
  const queries: QueryRecord[] = []

  function rowsFor(table: string, filters: Record<string, unknown>): unknown[] {
    if (table === 'workspace_learning_rules') {
      return state.workspaceRules.filter(
        (row) =>
          row.client_workspace_id === filters.client_workspace_id &&
          row.status === filters.status,
      )
    }
    if (table === 'workspace_chat_preferences') {
      return state.chatPreferences.filter(
        (row) => row.client_workspace_id === filters.client_workspace_id,
      )
    }
    if (table === 'platform_learning_signals') return state.platformSignals
    return []
  }

  function from(table: string) {
    const filters: Record<string, unknown> = {}
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((column: string, value: unknown) => {
        filters[column] = value
        return query
      }),
      // ENG-1449 hides removed desk habits with `.is('removed_at', null)`; the fake must answer it.
      is: vi.fn(() => query),
      in: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(async () => {
        queries.push({ table, filters: { ...filters } })
        return { data: rowsFor(table, filters), error: null }
      }),
      // The lesson loader pages every active lesson (ENG-892); one page answers here.
      range: vi.fn(async () => {
        queries.push({ table, filters: { ...filters } })
        return { data: rowsFor(table, filters), error: null }
      }),
      maybeSingle: vi.fn(async () => {
        queries.push({ table, filters: { ...filters } })
        const rows = rowsFor(table, filters)
        return { data: rows[0] ?? null, error: null }
      }),
    }
    return query
  }

  return { client: { from } as never, queries }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    workspace: {
      id: WORKSPACE_B_ID,
      name: 'Workspace B',
      slug: 'workspace-b',
      created_by: '33333333-3333-4333-8333-333333333333',
      lens_id: null,
      brand_kit_id: null,
      agent_config: {},
      archived_at: null,
      onboarding_status: 'onboarded',
      content_language: null,
    },
  })
  mocks.loadBrandIdentity.mockResolvedValue({
    workspaceId: WORKSPACE_B_ID,
    name: 'Workspace B',
    lensName: null,
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: false,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    editorialGuidelineResult: { outcome: 'none', guideline: null },
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    video: { voiceSlug: null },
    voice: { tts: null, narrationSlug: null },
  })
})

describe('workspace agent context platform-learning isolation', () => {
  it('leaves workspace B context unchanged when workspace A gains a platform signal', async () => {
    const state: TestState = {
      workspaceRules: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          client_workspace_id: WORKSPACE_B_ID,
          status: 'applied',
          rule_text: 'Lead with the verified number.',
          failure_signature: 'buried_lead_number',
        },
      ],
      platformSignals: [],
      chatPreferences: [],
    }
    const { client, queries } = makeClient(state)

    const before = await buildAgentSystemPrompt(WORKSPACE_B_ID, 'actor-1', client)

    state.platformSignals.push({
      signal_type: 'content_rejection',
      failure_signature: 'workspace_a_private_cadence',
      source_workspace_id: WORKSPACE_A_ID,
    })

    const after = await buildAgentSystemPrompt(WORKSPACE_B_ID, 'actor-1', client)

    expect(after).toBe(before)
    // ENG-892 — the chat reads the same lessons block the pipeline writer does, tagged by target.
    expect(after).toContain("## LESSONS FROM THIS CLIENT'S REJECTIONS (client preferences)")
    expect(after).toContain('- "Lead with the verified number." (copy)')
    expect(after).not.toContain('workspace_a_private_cadence')

    const learningQueries = queries.filter((query) => query.table === 'workspace_learning_rules')
    expect(learningQueries).toHaveLength(2)
    expect(
      learningQueries.every(
        (query) => query.filters.client_workspace_id === WORKSPACE_B_ID,
      ),
    ).toBe(true)
  })

  it('does not inject another workspace’s chat preferences into this prompt', async () => {
    const state: TestState = {
      workspaceRules: [],
      platformSignals: [],
      chatPreferences: [
        {
          client_workspace_id: WORKSPACE_A_ID,
          rule_text: 'Always default to LinkedIn carousel.',
          signature: 'default_format_linkedin',
        },
      ],
    }
    const { client, queries } = makeClient(state)
    const prompt = await buildAgentSystemPrompt(WORKSPACE_B_ID, 'actor-1', client)

    expect(prompt).not.toContain('Always default to LinkedIn carousel.')
    expect(prompt).toContain('remember_desk_habit')
    expect(prompt).toContain('Never say you cannot remember between conversations')
    const prefQueries = queries.filter((query) => query.table === 'workspace_chat_preferences')
    expect(prefQueries.length).toBeGreaterThan(0)
    expect(
      prefQueries.every((query) => query.filters.client_workspace_id === WORKSPACE_B_ID),
    ).toBe(true)
  })
})
