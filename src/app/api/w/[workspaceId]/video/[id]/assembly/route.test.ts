import { beforeEach, describe, expect, it, vi } from 'vitest'

let currentUser: { id: string } | null = { id: 'human-1' }
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { GET } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = '00000000-0000-4000-8000-000000000001'
const CO = '00000000-0000-4000-8000-000000000002'
const SCENE = '00000000-0000-4000-8000-000000000003'

function client(sections: Array<Record<string, unknown>> = [{
  scene_id: SCENE,
  title: 'Opening',
  duration: 5,
  narration: 'Line',
  image_prompt: 'Frame',
}]) {
  const query: Record<string, unknown> = {}
  query.from = () => query
  query.select = () => query
  query.eq = () => query
  query.single = async () => ({
    data: {
      id: CO,
      content: { kind: 'agent_video_storyboard' },
      video_url: null,
      video_status: 'storyboarding',
      video_stage: null,
      review_status: 'pending_review',
      runs: {
        id: 'run-1',
        format_spec_id: null,
        news_id: null,
        metadata: { agent_video: { storyboard: true } },
        storyboard: {
          assembly_version: 7,
          sections,
        },
        news: { title: 'Story' },
        format_specs: { spec_name: 'Video' },
      },
    },
    error: null,
  })
  return query as never
}

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-1' }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: client(),
    actorUserId: 'human-1',
    workspaceId: WS,
  } as never)
})

describe('GET assembly CAS contract', () => {
  it('returns the assembly identity/version and stable scene IDs as the primary scene shape', async () => {
    const response = await GET({} as never, {
      params: Promise.resolve({ workspaceId: WS, id: CO }),
    })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({
      id: CO,
      assemblyId: CO,
      version: 7,
      scenes: [{
        sceneId: SCENE,
        narration: 'Line',
        imagePrompt: 'Frame',
      }],
    })
  })

  it('fails closed instead of inventing a position-derived ID for an invalid stored storyboard', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: true,
      client: client([{ title: 'Missing ID', duration: 5 }]),
      actorUserId: 'human-1',
      workspaceId: WS,
    } as never)
    const response = await GET({} as never, {
      params: Promise.resolve({ workspaceId: WS, id: CO }),
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/stable scene id/i) })
  })

  it('fails closed for invalid stored scene UUIDs and assembly versions', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: true,
      client: client([{ scene_id: ' not-a-uuid ', title: 'Invalid' }]),
      actorUserId: 'human-1',
      workspaceId: WS,
    } as never)
    const invalidId = await GET({} as never, {
      params: Promise.resolve({ workspaceId: WS, id: CO }),
    })
    expect(invalidId.status).toBe(409)

    const invalidVersionClient = client()
    const originalSingle = (invalidVersionClient as never as { single: () => Promise<{ data: any }> }).single
    ;(invalidVersionClient as never as { single: () => Promise<{ data: any }> }).single = async () => {
      const value = await originalSingle()
      value.data.runs.storyboard.assembly_version = 0
      return value
    }
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({
      ok: true,
      client: invalidVersionClient,
      actorUserId: 'human-1',
      workspaceId: WS,
    } as never)
    const invalidVersion = await GET({} as never, {
      params: Promise.resolve({ workspaceId: WS, id: CO }),
    })
    expect(invalidVersion.status).toBe(409)
  })
})
