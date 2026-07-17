/**
 * U3 cross-workspace read isolation (security P2 — the RAG-leak class).
 *
 * `list_avatars`, `get_avatar_status`, and `delete_avatar` must filter `ai_avatar_generations` by
 * BOTH `publisher_id` and `client_workspace_id`, so a staff actor authorized for many workspaces,
 * acting inside workspace A, can never read or mutate a generation linked to workspace B.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: {},
  })),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'

const USER = 'user-1'
const WS = 'ws-A'

/** Records every `.eq(col, val)` grouped by table so we can assert the workspace filter. */
function capturingClient(avatarRow: Record<string, unknown> | null) {
  const eqByTable: Array<{ table: string; col: string; val: unknown }> = []

  function builder(table: string) {
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.order = () => b
    b.limit = () => b
    b.or = () => b
    b.eq = (col: string, val: unknown) => {
      eqByTable.push({ table, col, val })
      return b
    }
    b.single = async () => {
      if (table === 'client_workspaces') return { data: { agent_config: {} }, error: null }
      return { data: null, error: null }
    }
    b.maybeSingle = async () => {
      if (table === 'video_voices') return { data: { slug: 'v' }, error: null }
      if (table === 'ai_avatar_generations') return { data: avatarRow, error: null }
      return { data: null, error: null }
    }
    b.delete = () => b
    // list_avatars awaits the builder directly (…​.limit(n) is thenable).
    b.then = (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
      resolve({ data: avatarRow ? [avatarRow] : [], error: null })
    return b
  }

  const client = { from: (t: string) => builder(t) } as unknown as SupabaseClient
  return { client, eqByTable }
}

function avatarEqs(eqs: Array<{ table: string; col: string; val: unknown }>) {
  return eqs.filter((e) => e.table === 'ai_avatar_generations')
}

beforeEach(() => vi.clearAllMocks())

describe('avatar read executors are workspace-scoped', () => {
  it('list_avatars filters by client_workspace_id = workspace', async () => {
    const { client, eqByTable } = capturingClient({ id: 'a1', status: 'completed' })
    const res = await executeAgentTool('list_avatars', {}, WS, USER, client)
    expect(res.success).toBe(true)
    const eqs = avatarEqs(eqByTable)
    expect(eqs).toContainEqual({ table: 'ai_avatar_generations', col: 'publisher_id', val: USER })
    expect(eqs).toContainEqual({ table: 'ai_avatar_generations', col: 'client_workspace_id', val: WS })
  })

  it('get_avatar_status filters by client_workspace_id = workspace', async () => {
    const { client, eqByTable } = capturingClient({ id: 'a1', status: 'completed' })
    const res = await executeAgentTool('get_avatar_status', { avatar_id: 'a1' }, WS, USER, client)
    expect(res.success).toBe(true)
    const eqs = avatarEqs(eqByTable)
    expect(eqs).toContainEqual({ table: 'ai_avatar_generations', col: 'client_workspace_id', val: WS })
  })

  it('a generation linked to a SIBLING workspace is invisible (row not found)', async () => {
    // The workspace filter yields no row → the executor reports not-found, never leaks the row.
    const { client } = capturingClient(null)
    const res = await executeAgentTool('get_avatar_status', { avatar_id: 'a1' }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/not found/i)
  })

  it('delete_avatar filters by client_workspace_id = workspace', async () => {
    const { client, eqByTable } = capturingClient({ id: 'a1', status: 'completed', credits_charged: 5 })
    await executeAgentTool('delete_avatar', { avatar_id: 'a1' }, WS, USER, client)
    const eqs = avatarEqs(eqByTable)
    expect(eqs).toContainEqual({ table: 'ai_avatar_generations', col: 'client_workspace_id', val: WS })
  })
})
