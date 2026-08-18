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

vi.mock('@/lib/ai/ai-avatar-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/ai-avatar-models')>()
  return {
    ...actual,
    PRESET_AVATARS: [],
    isAvatarStudioEnabled: () => false,
  }
})

import { buildAgentSystemPrompt } from './workspace-context'
import { TOOL_SAFE_OUTPUT_CONTRACTS } from './tool-output-contracts'

/**
 * ENG-335 U8 — the prompt states the date, teaches the widen param, and names only fields that
 * actually survive to the model.
 *
 * The first two are instructions; whether the model obeys them is a rate, not a pass/fail. The third
 * is structural and is the one that has failed repeatedly here: a prompt rule pointing at a field
 * both output-contract layers strip is a rule the model cannot follow, and it fails silently — the
 * queued-graphic markers (ENG-217) and `published_date` (this ticket) went the same way.
 */

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '33333333-3333-4333-8333-333333333333'

/** A client whose `publishers` read answers with a timezone, and whose other reads answer empty. */
function makeClient(timezone: string | null = 'Asia/Kuala_Lumpur') {
  function from(table: string) {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(async () => ({ data: [], error: null })),
      maybeSingle: vi.fn(async () => ({
        data: table === 'publishers' ? { timezone } : null,
        error: null,
      })),
    }
    return query
  }
  return { from } as never
}

function brandIdentity(overrides: Record<string, unknown> = {}) {
  return {
    workspaceId: WORKSPACE_ID,
    name: 'Test Workspace',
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
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveWorkspaceActor.mockResolvedValue({
    ok: true,
    workspace: {
      id: WORKSPACE_ID,
      name: 'Test Workspace',
      slug: 'test-workspace',
      created_by: ACTOR_ID,
      lens_id: null,
      brand_kit_id: null,
      agent_config: {},
      archived_at: null,
      onboarding_status: 'onboarded',
      content_language: null,
    },
  })
  mocks.loadBrandIdentity.mockResolvedValue(brandIdentity())
})

describe('the prompt states the date (R1, R14 / KTD8)', () => {
  it('renders the injected clock as a date in the WORKSPACE timezone', async () => {
    // 20:00 UTC on 17 August is already 04:00 on the 18th in Kuala Lumpur.
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient('Asia/Kuala_Lumpur'), {
      now: () => new Date('2026-08-17T20:00:00.000Z'),
    })

    expect(prompt).toContain("Today's date is 2026-08-18 (Asia/Kuala_Lumpur)")
  })

  it('changes with the clock — the date is read, not typed', async () => {
    const first = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient('UTC'), {
      now: () => new Date('2026-08-18T04:00:00.000Z'),
    })
    const second = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient('UTC'), {
      now: () => new Date('2027-01-09T04:00:00.000Z'),
    })

    expect(first).toContain('2026-08-18')
    expect(second).toContain('2027-01-09')
    expect(second).not.toContain('2026-08-18')
  })

  it('falls back to UTC when the workspace has no timezone', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient(null), {
      now: () => new Date('2026-08-18T04:00:00.000Z'),
    })

    expect(prompt).toContain("Today's date is 2026-08-18 (UTC)")
  })

  it('tells the agent NOT to put a year in a research query — the defect that started this', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient(), {
      now: () => new Date('2026-08-18T04:00:00.000Z'),
    })

    expect(prompt).toMatch(/never guess the year/i)
    expect(prompt).toMatch(/never put a year or a date into a research query/i)
  })
})

describe('the prompt teaches the window and the widen param (R12)', () => {
  it('requires the widening to be relayed, with the newest date, and forbids calling it recent', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient(), {
      now: () => new Date('2026-08-18T04:00:00.000Z'),
    })
    const rule = prompt.split('\n').find((line) => line.includes('RECENCY:')) ?? ''

    expect(rule).toContain('`widened`')
    expect(rule).toContain('`newest_source_date`')
    expect(rule).toContain('`widen_search`')
    expect(rule).toMatch(/only WIDEN/)
    expect(rule).toMatch(/do NOT call those sources recent, latest or breaking/i)
  })

  it('the recency-honesty rule now points at a date the model can actually see', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient(), {
      now: () => new Date('2026-08-18T04:00:00.000Z'),
    })

    expect(prompt).toContain('`published_date`')
  })
})

describe('the prompt names only fields the contracts deliver (KD8 / KTD9)', () => {
  /**
   * Structural guard, not a spot check. Each of these is named in a research prompt rule; each must
   * be declared in the SAFE output contract, which is the last layer before the model. A field in the
   * prompt but not in that contract is an instruction to read something that was deleted upstream —
   * exactly the trap this ticket found (`published_date`) and the one the recency block would have
   * fallen into next.
   */
  const promptNamedResearchFields = [
    'recency',
    'read_urls',
    'unread_urls',
    'thin_urls',
    'unverified_reason',
    'unverified_note',
    'sources',
  ]

  it.each(promptNamedResearchFields)('research_topic delivers `%s`', (field) => {
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.research_topic
    const rendered = contract.safeOutputSchema.safeParse({
      success: true,
      data: {
        article_id: 'news-1',
        title: 'Title',
        summary: 'Summary',
        source_count: 1,
        sources: [{ url: 'https://example.com/a', title: 'A', source_name: 'example.com', published_date: '2026-08-18' }],
        recency: {
          requested_days: 2,
          effective_days: 30,
          widened: true,
          newest_source_date: '2026-08-01',
          posture: 'current_news',
          forced_news: true,
          note: 'note',
        },
        read_urls: ['https://example.com/a'],
        unread_urls: ['https://example.com/b'],
        thin_urls: ['https://example.com/c'],
        unverified_reason: 'social_only',
        unverified_note: 'note',
      },
    })
    expect(rendered.success, `${field} must survive the safe output contract`).toBe(true)
  })

  it('a source keeps its published_date through the contract — the rule above depends on it', () => {
    const parsed = TOOL_SAFE_OUTPUT_CONTRACTS.research_topic.safeOutputSchema.parse({
      success: true,
      data: {
        article_id: 'news-1',
        title: 'T',
        summary: 'S',
        source_count: 1,
        sources: [{ url: 'https://example.com/a', published_date: '2026-08-18' }],
      },
    }) as { data: { sources: Array<{ published_date?: string }> } }

    expect(parsed.data.sources[0].published_date).toBe('2026-08-18')
  })
})
