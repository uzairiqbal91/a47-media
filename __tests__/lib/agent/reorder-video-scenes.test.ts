import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/workspace/mc-capabilities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/workspace/mc-capabilities')>()
  return { ...actual, canUserGenerate: vi.fn(async () => true) }
})
vi.mock('@/lib/agent/tool-policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => undefined) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { assertToolEnabled } from '@/lib/agent/tool-policy'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WORKSPACE_ID = '10000000-0000-4000-8000-000000000001'
const ACTOR_ID = '20000000-0000-4000-8000-000000000002'
const ASSEMBLY_ID = '30000000-0000-4000-8000-000000000003'

function clientWithRpc(result: { data: unknown; error: { message: string } | null }) {
  const rpc = vi.fn(async () => result)
  const client = { rpc } as unknown as SupabaseClient
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    via: 'owner',
    workspace: { id: WORKSPACE_ID, onboarding_status: 'onboarded' },
    client,
  } as never)
  return { client, rpc }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('reorder_video_scenes', () => {
  it('validates stable IDs and delegates one atomic CAS to Postgres', async () => {
    const { client, rpc } = clientWithRpc({
      data: {
        assemblyId: ASSEMBLY_ID,
        previousVersion: 4,
        version: 5,
        orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
      },
      error: null,
    })

    const result = await executeAgentTool(
      'reorder_video_scenes',
      {
        assemblyId: ASSEMBLY_ID,
        expectedVersion: 4,
        orderedSceneIds: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
      },
      WORKSPACE_ID,
      ACTOR_ID,
      client,
    )

    expect(result).toMatchObject({ success: true, data: { version: 5 } })
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc).toHaveBeenCalledWith('reorder_agent_video_scenes', {
      p_assembly_id: ASSEMBLY_ID,
      p_workspace_id: WORKSPACE_ID,
      p_expected_version: 4,
      p_ordered_scene_ids: ['00000000-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'],
    })
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(
      WORKSPACE_ID,
      ACTOR_ID,
      client,
      { requireOnboarded: true },
    )
    expect(assertToolEnabled).toHaveBeenCalledWith('reorder_video_scenes', WORKSPACE_ID, client)
  })

  it('rejects duplicate scene IDs before database mutation', async () => {
    const { client, rpc } = clientWithRpc({ data: null, error: null })

    const result = await executeAgentTool(
      'reorder_video_scenes',
      {
        assemblyId: ASSEMBLY_ID,
        expectedVersion: 2,
        orderedSceneIds: ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000a'],
      },
      WORKSPACE_ID,
      ACTOR_ID,
      client,
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/duplicate|unique/i)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('surfaces a stale-version refusal without a fallback write', async () => {
    const { client, rpc } = clientWithRpc({
      data: null,
      error: { message: 'stale assembly version: expected 3, current 4' },
    })

    const result = await executeAgentTool(
      'reorder_video_scenes',
      {
        assemblyId: ASSEMBLY_ID,
        expectedVersion: 3,
        orderedSceneIds: ['00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000a'],
      },
      WORKSPACE_ID,
      ACTOR_ID,
      client,
    )

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/stale assembly version/i)
    expect(rpc).toHaveBeenCalledOnce()
  })

  it('rejects the retired index-only input shape', async () => {
    const { client, rpc } = clientWithRpc({ data: null, error: null })
    const result = await executeAgentTool(
      'reorder_video_scenes',
      { content_output_id: ASSEMBLY_ID, order: [1, 0] },
      WORKSPACE_ID,
      ACTOR_ID,
      client,
    )

    expect(result.success).toBe(false)
    expect(rpc).not.toHaveBeenCalled()
  })
})
