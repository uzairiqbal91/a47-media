/**
 * ENG-1217 — agent AI video was dropped on 10 Oct 2026: the prompt now steers a video request to a
 * reel (make_reel) or a photo slideshow (make_slideshow), or an honest "I can't", and never names
 * generate_video or a storyboard.
 *
 * U5 (history) — the agent system prompt steered a "make a video" request to generate_video (not
 * generate_full_pipeline(video)), removes 'video' from the generate_full_pipeline modality guidance,
 * and carries a honesty rule so the agent narrates a storyboard-pending-review as such (never a
 * finished video). Prompt-content assertions mirror workspace-context-visual-identity.test.ts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { buildAgentSystemPrompt } from '@/lib/agent/workspace-context'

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
      b.limit = () => Promise.resolve({ data: [], error: null })
      b.single = () => Promise.resolve({ data: table === 'client_workspaces' ? workspace : null, error: null })
      b.maybeSingle = () => Promise.resolve({ data: table === 'client_workspaces' ? workspace : null, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

const WORKSPACE = { id: 'ws-1', name: 'berita ks', slug: 'berita-ks', agent_config: {}, lens_id: null, brand_kit_id: 'kit-1', lenses: null, brand_kits: null }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: {
      id: 'ws-1', name: 'berita ks', slug: 'berita-ks', created_by: 'u1', lens_id: null, brand_kit_id: 'kit-1',
      agent_config: {}, archived_at: null, onboarding_status: 'onboarded', content_language: null,
    },
    client: {} as never,
    workspaceId: 'ws-1',
    actorUserId: 'u1',
    via: 'staff',
  } as never)
})

describe('buildAgentSystemPrompt — video steering (U5)', () => {
  it('never offers an AI video: no generate_video, steers to a reel or slideshow instead (ENG-1217)', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(WORKSPACE))
    expect(prompt).not.toContain('generate_video')
    expect(prompt).toMatch(/You cannot make an AI-generated video/)
    expect(prompt).toMatch(/VIDEO REQUESTS:[^\n]*make_reel[^\n]*make_slideshow/)
  })

  it('does NOT instruct passing modality "video" to generate_full_pipeline', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(WORKSPACE))
    // The old guidance listed video as a modality and told the model to use "video" for media.
    expect(prompt).not.toContain('text / carousel / video')
    expect(prompt).not.toContain('"video"/"audio"')
    // ENG-343 restated this list as `text | carousel | image | audio` so the prompt, the tool
    // description and the serialized schema state the modality set in ONE form. The old
    // slash-separated assertion is kept above as a negative and re-stated below in the new form —
    // dropping the positive one entirely would leave only negatives, which pass just as happily
    // when the list is missing altogether.
    expect(prompt).toContain('text | carousel | image | audio')
    expect(prompt).not.toMatch(/text \| carousel \| video/)
    expect(prompt).toContain('generate_full_pipeline does NOT make videos')
  })

  it('carries a video honesty clause and no storyboard promise (ENG-1217)', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(WORKSPACE))
    expect(prompt).toContain('VIDEO HONESTY')
    expect(prompt).not.toMatch(/storyboard/i)
    expect(prompt).not.toMatch(/auto-routes to a single scene/)
    expect(prompt).not.toMatch(/talking-head AVATAR/)
    expect(prompt).toMatch(/NEVER say a video has been created or is finished/)
    expect(prompt).toMatch(/do not describe a script as a completed video/i)
  })
})
