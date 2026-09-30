/**
 * U7 (#382) — route-level auth/gate tests for POST scene (per-scene edit, review-gated).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'human-1' }
let requestBody: unknown = {}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  // ENG-912 external gates (forbidIfExternal / assertCanGenerate) ask for a service client. A bare
  // stub has no `rpc`, so getMcCapabilities reports kind 'none': a regular creator, not external.
  createServiceClient: async () => ({}),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const CO = 'co-1'

function makeClient(co: Record<string, unknown> | null) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
  const b: Record<string, unknown> = {}
  b.rpc = async (name: string, args: Record<string, unknown>) => {
    rpcCalls.push({ name, args })
    return { data: co, error: null }
  }
  return { client: b as never, rpcCalls }
}

function co(sections: unknown[] = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p' }]) {
  return { assemblyId: CO, previousVersion: 4, version: 5, sceneId: 'scene-1', scene: sections[0] }
}

function authorize(client: never) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: 'human-1', workspaceId: WS } as never)
}

const req = () => ({ json: async () => requestBody }) as never
const ctx = { params: Promise.resolve({ workspaceId: WS, id: CO }) }

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-1' }
  requestBody = { expectedVersion: 4, sceneId: 'scene-1', narration: 'new narration' }
})

describe('POST scene', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    expect((await POST(req(), ctx)).status).toBe(401)
  })

  it('403 when not authorized', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await POST(req(), ctx)).status).toBe(403)
  })

  it('400 when sceneId is missing', async () => {
    requestBody = { narration: 'x' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('400 when nothing to update', async () => {
    requestBody = { expectedVersion: 4, sceneId: 'scene-1' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('400 when image_prompt is empty/whitespace', async () => {
    requestBody = { expectedVersion: 4, sceneId: 'scene-1', image_prompt: '   ' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('200 delegates a stable-ID edit to the service-role CAS RPC', async () => {
    requestBody = { expectedVersion: 4, sceneId: 'scene-1', narration: 'updated line' }
    const { client, rpcCalls } = makeClient(co())
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    expect(rpcCalls).toEqual([{
      name: 'edit_agent_video_scene',
      args: {
        p_assembly_id: CO,
        p_workspace_id: WS,
        p_expected_version: 4,
        p_scene_id: 'scene-1',
        p_narration: 'updated line',
        p_image_prompt: null,
      },
    }])
    expect(await res.json()).toMatchObject({ version: 5, sceneId: 'scene-1' })
  })
})
