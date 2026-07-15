/**
 * buildAgentSystemPrompt → Visual Identity block.
 *
 * The scrape extracts a client's visual identity (palette, mood, photography) onto
 * `brand_kits.visual_identity`. This is the agent's most concrete picture of how the client's
 * content LOOKS, so the brief must carry it — otherwise "produce on-brand content" has nothing to
 * match. Guards that the block renders when an identity exists and is absent when it doesn't.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  // buildAgentSystemPrompt reads through the CLIENT it is handed; the actor call only gates.
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true })),
}))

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
      // terminal for content_outputs / video_voices reads
      b.limit = () => Promise.resolve({ data: [], error: null })
      b.single = () =>
        Promise.resolve({ data: table === 'client_workspaces' ? workspace : null, error: null })
      b.maybeSingle = () => Promise.resolve({ data: null, error: null })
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
