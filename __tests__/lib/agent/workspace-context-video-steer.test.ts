/**
 * U5 — the agent system prompt steers a "make a video" request to generate_video (not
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
  it('names generate_video as the way to produce an actual video', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(WORKSPACE))
    expect(prompt).toContain('generate_video')
    // and tells the model to prefer it over the text pipeline for videos
    expect(prompt).toMatch(/actual VIDEO[\s\S]*generate_video/)
    expect(prompt).toMatch(/NEVER generate_full_pipeline/)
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

  it('carries a video honesty/approval clause (storyboard pending review, nothing charged)', async () => {
    const prompt = await buildAgentSystemPrompt('ws-1', 'u1', makeClient(WORKSPACE))
    expect(prompt).toContain('VIDEO HONESTY')
    expect(prompt).toMatch(/storyboard/i)
    expect(prompt).toMatch(/approv/i)
    expect(prompt).toMatch(/nothing .* rendered or charged|nothing is rendered or charged|nothing has been rendered or charged/i)
    expect(prompt).toMatch(/auto-routes to a single scene or a reviewable multi-scene STORYBOARD/)
    expect(prompt).not.toMatch(/talking-head AVATAR/)
    expect(prompt).toMatch(/NEVER say a video has been created|never claim a finished video|Do not describe a script or a storyboard as a completed video/i)
  })
})
