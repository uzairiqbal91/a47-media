/**
 * U11 (R14) — key-set PARITY between the status route's payload and the `get_video_assembly` tool
 * payload. Both consume `serializeVideoStatus`, so the shared shape cannot drift; this test asserts
 * EQUALITY of the shared keys (scenes + item-level status block), not overlap — the drift alarm.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

let currentUser: { id: string } | null = { id: 'human-1' }
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(),
}))

import { GET as statusGET } from '@/app/api/w/[workspaceId]/video/[id]/status/route'
import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'

const WS = 'ws-1'
const CO = 'co-1'
const SCENE_1 = '00000000-0000-4000-8000-000000000001'
const SCENE_2 = '00000000-0000-4000-8000-000000000002'

const SECTIONS = [
  { scene_id: SCENE_1, title: 'S1', duration: 6, narration: 'one', image_prompt: 'p1', render_status: 'completed', clip_url: 'https://perm/1.mp4', narration_url: 'https://perm/1.wav' },
  { scene_id: SCENE_2, title: 'S2', duration: 5, narration: '', image_prompt: 'p2', render_status: 'failed', clip_url: null, error: 'provider moderation: face detected' },
]

const RUN = {
  id: 'run-1',
  storyboard: { assembly_version: 4, sections: SECTIONS },
  metadata: { agent_video: { partialAccept: { droppedIndexes: [1], acceptedBy: 'human-1', acceptedAt: '2026-07-19T00:00:00Z', via: 'route' } } },
  news: { title: 'A story' },
  format_specs: { spec_name: 'video' },
  publisher_id: 'owner-1',
}

const CO_ROW = {
  id: CO,
  review_status: 'approved',
  video_status: 'rendered',
  video_stage: 'awaiting retry or stitch',
  video_url: null,
  content: { kind: AGENT_VIDEO_STORYBOARD_KIND },
  runs: RUN,
}

function roClient() {
  function builder(table: string) {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = () => b
    b.maybeSingle = async () => ({ data: table === 'content_outputs' ? CO_ROW : null, error: null })
    b.single = async () => {
      if (table === 'content_outputs') return { data: CO_ROW, error: null }
      if (table === 'client_workspaces') return { data: { agent_config: {} }, error: null }
      return { data: null, error: null }
    }
    return b
  }
  return { from: (t: string) => builder(t) } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-1' }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: roClient(),
    actorUserId: 'human-1',
    workspaceId: WS,
    via: 'owner',
    workspace: { id: WS, created_by: 'human-1' },
  } as never)
})

describe('scene-status parity (status route ↔ get_video_assembly)', () => {
  it('the tool payload carries EXACTLY the status route payload keys (assert equality, not overlap)', async () => {
    const routeRes = await statusGET({} as never, { params: Promise.resolve({ workspaceId: WS, id: CO }) })
    const routePayload = await (routeRes as Response).json()

    const toolRes = await executeAgentTool('get_video_assembly', { content_output_id: CO }, WS, 'human-1', roClient())
    expect(toolRes.success).toBe(true)
    const toolPayload = toolRes.data as Record<string, unknown>
    expect(toolPayload.assemblyId).toBe(CO)
    expect(toolPayload.version).toBe(4)
    expect((toolPayload.scenes as Array<{ sceneId: string }>).map((scene) => scene.sceneId)).toEqual([
      SCENE_1,
      SCENE_2,
    ])

    // Item-level: every status-route key must exist in the tool payload with the SAME value.
    for (const key of Object.keys(routePayload)) {
      expect(toolPayload).toHaveProperty(key)
      expect(toolPayload[key]).toEqual(routePayload[key])
    }

    // Scene-level: the per-scene key sets are IDENTICAL.
    const routeScene = (routePayload.scenes as Array<Record<string, unknown>>)[0]
    const toolScene = (toolPayload.scenes as Array<Record<string, unknown>>)[0]
    expect(Object.keys(toolScene).sort()).toEqual(Object.keys(routeScene).sort())
  })

  it('review F8: a LEGACY graphic_structure item makes NO per-scene render claims', async () => {
    // Legacy authoring sections carry no render_status/clip_url — pushing them through the modern
    // serializer would report every scene "pending" forever on a completed video.
    const legacyRun = {
      ...RUN,
      storyboard: {
        assembly_version: 1,
        graphic_structure: {
          sections: [
            { scene_id: SCENE_1, heading: 'Intro', estimated_duration: 10 },
            { scene_id: SCENE_2, heading: 'Body', estimated_duration: 20 },
          ],
        },
      },
      metadata: null,
    }
    const legacyCo = { ...CO_ROW, runs: legacyRun, video_status: 'completed', video_stage: null, content: { kind: 'video' } }
    const client = (() => {
      const b = (table: string) => ({
        select: () => b(table),
        eq: () => b(table),
        maybeSingle: async () => ({ data: table === 'content_outputs' ? legacyCo : null, error: null }),
        single: async () => {
          if (table === 'content_outputs') return { data: legacyCo, error: null }
          if (table === 'client_workspaces') return { data: { agent_config: {} }, error: null }
          return { data: null, error: null }
        },
      })
      return { from: (t: string) => b(t) } as unknown as SupabaseClient
    })()
    // The executor reads through the ACTOR's client — point it at the legacy fixture.
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      client,
      actorUserId: 'human-1',
      workspaceId: WS,
      via: 'owner',
      workspace: { id: WS, created_by: 'human-1' },
    } as never)

    const toolRes = await executeAgentTool('get_video_assembly', { content_output_id: CO }, WS, 'human-1', client)
    expect(toolRes.success).toBe(true)
    const payload = toolRes.data as Record<string, unknown>
    // assemblyState derives purely from video_status; no counts block, no false pending claims
    expect(payload.assemblyState).toBe('completed')
    expect(payload.counts).toBeUndefined()
    const scenes = payload.scenes as Array<Record<string, unknown>>
    expect(scenes).toHaveLength(2)
    expect(scenes[0]).toEqual({ index: 0, sceneId: SCENE_1, title: 'Intro', duration: 10 })
    expect(Object.keys(scenes[0])).not.toContain('renderStatus')
  })

  it('both surfaces expose partial_held explicitly, the verbatim error, and the partialAccept marker', async () => {
    const routeRes = await statusGET({} as never, { params: Promise.resolve({ workspaceId: WS, id: CO }) })
    const routePayload = await (routeRes as Response).json()
    const toolRes = await executeAgentTool('get_video_assembly', { content_output_id: CO }, WS, 'human-1', roClient())
    const toolPayload = toolRes.data as Record<string, unknown>

    for (const p of [routePayload, toolPayload]) {
      expect(p.assemblyState).toBe('partial_held')
      expect((p.scenes as Array<{ error: string | null }>)[1].error).toBe('provider moderation: face detected')
      expect((p.partialAccept as { droppedIndexes: number[] }).droppedIndexes).toEqual([1])
      expect(p.counts).toEqual({ completed: 1, failed: 1, pending: 0 })
    }
  })
})
