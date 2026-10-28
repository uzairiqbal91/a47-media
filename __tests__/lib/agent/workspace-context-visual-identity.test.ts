/**
 * buildAgentSystemPrompt → Visual Identity block + Content language (O7).
 *
 * The scrape extracts a client's visual identity (palette, mood, photography) onto
 * `brand_kits.visual_identity`. This is the agent's most concrete picture of how the client's
 * content LOOKS, so the brief must carry it. O7 adds a content-language directive read off the
 * workspace row (`content_language`).
 *
 * `buildAgentSystemPrompt` reads the NON-brand fields (name, agent_config, content_language) off
 * the resolved `actor.workspace`, and the brand fields through the client it is handed (via
 * loadBrandIdentity). So the actor mock must supply a workspace row, and the client mock supplies
 * the brand join.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'

/** A minimal chainable client whose `client_workspaces` row is the one workspace under test. */
function makeClient(workspace: Record<string, unknown>): SupabaseClient {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.or = chain
      b.order = chain
      b.is = chain
      b.in = chain
      // terminal for content_outputs / video_voices reads
      b.limit = () => Promise.resolve({ data: [], error: null })
      b.single = () =>
        Promise.resolve({ data: table === 'client_workspaces' ? workspace : null, error: null })
      b.maybeSingle = () =>
        Promise.resolve({
          data: table === 'client_workspaces' ? workspace : null,
          error: null,
        })
      return b
    },
  } as unknown as SupabaseClient
}

const BASE_WORKSPACE = {
  id: 'ws-1',
  name: 'berita ks',
  slug: 'berita-ks',
  agent_config: {},
  lens_id: null,
  brand_kit_id: 'kit-1',
  lenses: null,
  brand_kits: {
    id: 'kit-1',
    colors: null,
    guidelines: null,
    avatar_url: null,
    visual_identity: {
      palette: ['#000000', '#ff0000', '#ffffff', '#ffa500'],
      mood: 'serious and professional tone, conveying urgency',
      typography: 'bold sans-serif',
      composition: 'subjects centered, text overlays at bottom',
      photography_style: 'high-contrast, dynamic lighting',
      subjects: ['politicians', 'crowds'],
    },
  },
}

/** Point resolveWorkspaceActor at a workspace row (the NON-brand fields the builder reads). */
function mockActor(overrides: Record<string, unknown> = {}) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: {
      id: 'ws-1',
      name: 'berita ks',
      slug: 'berita-ks',
      created_by: 'u1',
      lens_id: null,
      brand_kit_id: 'kit-1',
      agent_config: {},
      archived_at: null,
      onboarding_status: 'onboarded',
      content_language: null,
      ...overrides,
    },
    client: {} as never,
    workspaceId: 'ws-1',
    actorUserId: 'u1',
    via: 'staff',
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockActor()
})

describe('buildAgentSystemPrompt — Visual Identity', () => {
  it('renders the scraped visual identity into the agent brief', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))

    expect(prompt).toContain('Visual Identity')
    expect(prompt).toContain('#ff0000') // palette reaches the agent
    expect(prompt).toContain('serious and professional')
    expect(prompt).toContain('high-contrast, dynamic lighting')
    expect(prompt).toContain('politicians')
  })

  it('omits the Visual Identity block when the kit has none (nothing scraped yet)', async () => {
    const noIdentity = {
      ...BASE_WORKSPACE,
      brand_kits: { ...BASE_WORKSPACE.brand_kits, visual_identity: null },
    }
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(noIdentity))

    expect(prompt).not.toContain('## Visual Identity')
    // the rest of the brand kit still renders
    expect(prompt).toContain('## Brand Kit')
  })
})

describe('buildAgentSystemPrompt — Content language (O7 · ENG-404 U3)', () => {
  // Rewritten for ENG-404, not merely re-pinned. The old contract was one directive — "WRITE IN
  // <main language>" — applied to every piece. KD1/KD2 replaced it: a client has a MENU, each piece
  // is written in exactly one of those languages, pipeline pieces use the main language, and pieces
  // the operator asks for in chat are English unless they name another. So a Malay client with a
  // menu no longer gets "WRITE IN MALAY" for everything, and asserting that it does would be
  // asserting the bug.

  it('an English-only client still gets a plain WRITE-IN directive', async () => {
    // The only single-language shape R2 permits: English is always in the menu, so any client whose
    // main language is NOT English necessarily has two or more and takes the branch below.
    mockActor({ content_language: 'en', content_languages: ['en'] })
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))

    expect(prompt).toContain('Content language')
    expect(prompt).toContain('WRITE IN ENGLISH')
    expect(prompt).toContain('(en)')
    expect(prompt).not.toContain('ONE LANGUAGE PER PIECE')
  })

  it('falls back to the raw code for a main language this system does not offer', async () => {
    mockActor({ content_language: 'sw', content_languages: null })
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))
    expect(prompt).toContain('WRITE IN SW')
  })

  it('a multi-language client is told the menu, the split, and to announce the language', async () => {
    mockActor({ content_language: 'ms', content_languages: ['ms', 'en'] })
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))

    expect(prompt).toContain('ONE LANGUAGE PER PIECE')
    expect(prompt).toContain('Malay (ms)')
    expect(prompt).toContain('English (en)')
    expect(prompt).toMatch(/automated pipeline produces are written in Malay/)
    expect(prompt).toMatch(/YOU generate are written in English/)
    expect(prompt).toMatch(/STATE the language you are about to write in/)
  })

  it('a legacy row with a main language but no menu is treated as {main, English}', async () => {
    // U1's backfill writes {ms, en} for exactly this row; until it is applied the prompt must
    // already describe the same two languages rather than claiming Malay-only.
    mockActor({ content_language: 'ms', content_languages: null })
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))
    expect(prompt).toContain('ONE LANGUAGE PER PIECE')
    expect(prompt).toContain('Malay (ms)')
  })

  it('omits the language block entirely for a grandfathered client (null content_language)', async () => {
    // The frozen case: no menu, no main, NO section. Not "write in English" — that would change
    // live output for every client nobody has touched.
    mockActor({ content_language: null, content_languages: null })
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(BASE_WORKSPACE))
    expect(prompt).not.toContain('## Content language')
    expect(prompt).not.toContain('ONE LANGUAGE PER PIECE')
  })
})
