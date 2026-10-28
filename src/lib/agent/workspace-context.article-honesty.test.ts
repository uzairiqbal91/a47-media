import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '33333333-3333-4333-8333-333333333333'

function makeClient() {
  function from() {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      // ENG-1449 hides removed desk habits with `.is('removed_at', null)`; the fake must answer it.
      is: vi.fn(() => query),
      in: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(async () => ({ data: [], error: null })),
      maybeSingle: vi.fn(async () => ({ data: null, error: null })),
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
    // ENG-404 U6 — the versioned identities the prompt assembled from. Modelled here because the
    // manifest reads them at assembly time; `loadBrandIdentity` always supplies this in production.
    provenance: {
      lensVersionId: null,
      lensVersionNumber: null,
      lensVersionSavedAt: null,
      guidelineVersionId: null,
    },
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

describe('agent system prompt — article + failure honesty (ENG-314 U1)', () => {
  it('carries both rules for a PERSONAL workspace (no lens, no brand kit)', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())

    expect(prompt).toContain('ARTICLE HONESTY')
    expect(prompt).toContain('FAILURE HONESTY')
  })

  it('carries both rules for a CLIENT workspace (lens + brand kit) — the rule is universal', async () => {
    mocks.loadBrandIdentity.mockResolvedValue(
      brandIdentity({
        lensName: 'House Lens',
        lensMarkdown: '## Voice\nDirect, verified, no filler.',
        hasBrandKit: true,
        colors: { primary: '#111111' },
        guidelines: 'Lead with the number.',
      }),
    )

    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())

    expect(prompt).toContain('ARTICLE HONESTY')
    expect(prompt).toContain('FAILURE HONESTY')
    expect(prompt).toContain('House Lens')
  })

  it('names generate_full_pipeline as the only route to an article body', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'ARTICLE HONESTY')

    expect(rule).toContain('generate_full_pipeline')
    expect(rule).toMatch(/do NOT write articles in chat/i)
  })

  it('instructs an OFFER TO RETRY on a failed generation rather than authored prose', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'ARTICLE HONESTY')

    expect(rule).toMatch(/OFFER TO RETRY/i)
    expect(rule).toMatch(/never fill the gap with prose of your own/i)
  })

  it('binds SHAPE, not label — research notes and drafts count as authoring (KD2)', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'ARTICLE HONESTY')

    expect(rule).toMatch(/SHAPE of what you write, not the label/i)
    expect(rule).toContain('research notes')
  })

  it('carries the quoting carve-out so short citation stays legitimate (R5)', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'ARTICLE HONESTY')

    expect(rule).toMatch(/Quoting is still fine/i)
    expect(rule).toContain('list source titles')
  })

  it('forbids asserting an unverified cause, naming "a backend issue" (R3)', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'FAILURE HONESTY')

    expect(rule).toMatch(/never assert a cause for a failure you have not verified/i)
    expect(rule).toContain('a backend issue')
    expect(rule).toMatch(/say the cause is unknown/i)
  })

  it('does not retry generate_full_pipeline when the failure notice says the piece was saved', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const failureRule = ruleLine(prompt, 'FAILURE HONESTY')
    const articleRule = ruleLine(prompt, 'ARTICLE HONESTY')

    expect(failureRule).toMatch(/do NOT call generate_full_pipeline again/i)
    expect(failureRule).toMatch(/draft is in the feed/i)
    expect(failureRule).toMatch(/do NOT offer that retry/i)
    expect(articleRule).toMatch(/retry offer does not apply when the failure notice says the piece was already saved/i)
  })

  /**
   * ENG-427 Defect 2. The data half of this fix (`fromThisConversation` on every feed row) is inert
   * unless the prompt tells the agent what the field licenses. On 2026-08-27 the agent answered a
   * failed generation by naming a neighbouring chat's carousel as "created ... just now".
   */
  it('forbids claiming a feed item as this turn\'s output without the authorship flag', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())
    const rule = ruleLine(prompt, 'AUTHORSHIP HONESTY')

    expect(rule).toMatch(/fromThisConversation/)
    expect(rule).toMatch(/workspace-wide/i)
    // The permission is affirmative and narrow: TRUE licenses the claim, nothing else does.
    expect(rule).toMatch(/you may only describe an item as something you just made/i)
    expect(rule).toMatch(/when that field is TRUE/)
    expect(rule).toMatch(/when it is false or missing.{0,80}someone else's work/i)
    // And the specific wrong inference the incident turned on.
    expect(rule).toMatch(/not a correction|is not evidence/i)
  })

  it('sits in the Important rules block beside VIDEO HONESTY (R4 house style)', async () => {
    const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())

    const important = prompt.indexOf('## Important rules:')
    expect(important).toBeGreaterThan(-1)
    for (const label of ['VIDEO HONESTY', 'ARTICLE HONESTY', 'FAILURE HONESTY', 'AUTHORSHIP HONESTY']) {
      expect(prompt.indexOf(`- ${label}:`)).toBeGreaterThan(important)
    }
  })
})

/**
 * ENG-1217 — the chat agent's AI video (generate_video → storyboard → scenes → stitch) was dropped on
 * 10 Oct 2026. The prompt must never promise one again, and must steer a video request to a reel or a
 * slideshow (or an honest "I can't") whether or not chat reels are switched on.
 */
describe('agent system prompt — no AI video (ENG-1217)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  for (const reels of ['true', 'false'] as const) {
    it(`never advertises generate_video or a storyboard (CHAT_REELS_ENABLED=${reels})`, async () => {
      vi.stubEnv('CHAT_REELS_ENABLED', reels)
      const prompt = await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient())

      for (const banned of ['generate_video', 'resolve_partial_video', 'render_video', 'reorder_video_scenes', 'get_video_assembly', 'STORYBOARD', 'scene-based']) {
        expect(prompt).not.toContain(banned)
      }
      const rule = ruleLine(prompt, 'VIDEO REQUESTS')
      expect(rule).toMatch(/cannot make an AI-generated video/)
      expect(rule).toContain('make_reel')
      expect(rule).toContain('make_slideshow')
      expect(rule).toMatch(/say plainly that you cannot make videos/)
    })
  }

  it('lists the reel capability only where chat reels are switched on', async () => {
    vi.stubEnv('CHAT_REELS_ENABLED', 'true')
    expect(await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient()))
      .toContain('- Make a REEL of real footage about a news story (make_reel)')
    vi.stubEnv('CHAT_REELS_ENABLED', 'false')
    expect(await buildAgentSystemPrompt(WORKSPACE_ID, ACTOR_ID, makeClient()))
      .not.toContain('- Make a REEL of real footage')
  })
})

/** The single `- LABEL: …` bullet, so an assertion cannot pass on text from a different rule. */
function ruleLine(prompt: string, label: string): string {
  const line = prompt.split('\n').find((candidate) => candidate.startsWith(`- ${label}:`))
  expect(line, `no "- ${label}:" bullet in the built prompt`).toBeTruthy()
  return line as string
}
