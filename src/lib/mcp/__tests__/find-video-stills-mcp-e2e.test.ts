/**
 * @vitest-environment node
 *
 * ENG-2358 — `find_video_stills` on MCP, end to end through the REAL tool registration and its output
 * contract: the MCP call, the saved `mcp_watch_results` row, then `get_stills_result`, which must come
 * back with signed links. On production (27 Nov) the contract dropped the stills' paths before the
 * row was saved, so every reply said "could not be opened". Only the vendor, the charge and the
 * workspace check are stubbed.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const m = vi.hoisted(() => ({
  charge: vi.fn(),
  refund: vi.fn(async () => undefined),
  findClip: vi.fn(),
}))
vi.mock('@/lib/usage/workspace-billing', async (orig) => ({ ...(await orig<object>()), chargeAgentTool: m.charge }))
vi.mock('@/lib/ops/report-refund-failure', async (orig) => ({ ...(await orig<object>()), refundCreditsOrReport: m.refund }))
vi.mock('@/lib/content/chat-video-stills', async (orig) => ({ ...(await orig<object>()), findClipStills: m.findClip }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => ({ ...(await orig<object>()), resolveWorkspaceActor: vi.fn() }))
vi.mock('@/lib/agent/tool-policy', async (orig) => ({ ...(await orig<object>()), assertToolEnabled: vi.fn(async () => {}) }))

const { runDeskTool, runWatchResult } = await import('@/lib/mcp/desk-tools')
const { executeAgentTool } = await import('@/lib/agent/agent-tools')
const { resolveWorkspaceActor } = await import('@/lib/workspace/resolve-workspace-actor')

const WORKSPACE = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'
const REEL = 'https://www.instagram.com/reel/DgAzn7OMYYY/'
const still = (at: number) => ({ path: `chat-stills/${WORKSPACE}/abcdef0123456789/still-${at}.jpg`, at })

type Row = { id: string; workspace_id: string; request_key: string; tool: string; state: string; result: unknown; error: string | null; created_at: string; expires_at: string }

/** Just enough of `mcp_watch_results` and of Storage's `createSignedUrls` for one kept run. */
function fakeService() {
  const rows: Row[] = []
  const signed = vi.fn(async (paths: string[], seconds: number) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}?ttl=${seconds}` })),
    error: null,
  }))
  const from = () => {
    const filters: Array<(row: Row) => boolean> = []
    let action: 'select' | 'update' | 'delete' = 'select'
    let patch: Partial<Row> = {}
    let inserted: Row | null = null
    const matches = () => rows.filter((row) => filters.every((filter) => filter(row)))
    const builder = {
      select: () => builder,
      insert: (values: Partial<Row>) => {
        const now = Date.now()
        inserted = {
          id: `00000000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`,
          workspace_id: String(values.workspace_id),
          request_key: String(values.request_key),
          tool: String(values.tool),
          state: 'running',
          result: null,
          error: null,
          created_at: new Date(now).toISOString(),
          expires_at: new Date(now + 24 * 3600_000).toISOString(),
        }
        rows.push(inserted)
        return builder
      },
      update: (values: Partial<Row>) => { action = 'update'; patch = values; return builder },
      delete: () => { action = 'delete'; return builder },
      eq: (column: keyof Row, value: unknown) => { filters.push((row) => row[column] === value); return builder },
      in: (column: keyof Row, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder },
      lt: (column: keyof Row, value: string) => { filters.push((row) => String(row[column]) < value); return builder },
      single: async () => ({ data: inserted ? { ...inserted } : null, error: null }),
      maybeSingle: async () => ({ data: matches()[0] ? { ...matches()[0] } : null, error: null }),
      then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
        const found = matches()
        if (action === 'update') for (const row of found) Object.assign(row, patch)
        if (action === 'delete') for (const row of found) rows.splice(rows.indexOf(row), 1)
        return Promise.resolve({ data: found.map((row) => ({ id: row.id })), error: null }).then(resolve)
      },
    }
    return builder
  }
  const service = { from, storage: { from: () => ({ createSignedUrls: signed }) } } as unknown as SupabaseClient
  return { rows, signed, service }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.charge.mockResolvedValue({ ok: true, charge: { cents: 45, chargedTo: ACTOR } })
  m.findClip.mockResolvedValue({ stills: [still(2), still(6), still(10)], requested: 3, moments: [2, 6, 10], failures: [], shotMap: { status: 'mapped', ms: 1 } })
})

describe('ENG-2358: MCP find_video_stills through the real output contract', () => {
  it('saves the stills, answers with signed links, and get_stills_result gives them again', async () => {
    const { rows, signed, service } = fakeService()
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: service, actorUserId: ACTOR, workspaceId: WORKSPACE, via: 'owner' } as never)
    const deps = {
      externalSpendRefused: async () => false,
      serviceClient: service,
      toolActor: { role: 'staff' as const },
      canUseWorkspace: async () => ({ ok: true as const }),
      schedule: () => {},
      stillsEnabled: () => true,
    }

    const first = await runDeskTool('find_video_stills', { workspace_id: WORKSPACE, url: REEL, count: 3 }, { publisherId: ACTOR, canSpend: true }, deps)
    const answer = JSON.parse(first.content[0]?.text ?? '{}')
    expect(m.charge).toHaveBeenCalledTimes(1)
    expect(answer.stills).toBe(3)
    expect(answer.links).toEqual([2, 6, 10].map((at) => ({ atSeconds: at, url: `https://signed.example/${still(at).path}?ttl=3600` })))

    // The saved row keeps the paths, so a later read can sign fresh links.
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ tool: 'find_video_stills', state: 'succeeded' })
    expect((rows[0]?.result as { paths?: unknown[] }).paths).toHaveLength(3)

    const again = await runWatchResult({ stills_id: rows[0]?.id }, { publisherId: ACTOR, canSpend: false }, deps, 'find_video_stills')
    const kept = JSON.parse(again.content[0]?.text ?? '{}')
    expect(kept).toMatchObject({ stills_id: rows[0]?.id, stills: 3, requested: 3, refunded: false })
    expect(kept.links).toHaveLength(3)
    expect(signed).toHaveBeenCalledTimes(2)
    expect(m.charge).toHaveBeenCalledTimes(1)
    // Links only: a storage path never appears on its own.
    expect(again.content[0]?.text).not.toContain('"path"')
  })

  it('the model never gets the paths: a chat call of the same tool still answers without them', async () => {
    const { service } = fakeService()
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: service, actorUserId: ACTOR, workspaceId: WORKSPACE, via: 'owner' } as never)
    const result = await executeAgentTool('find_video_stills', { url: REEL, count: 3 }, WORKSPACE, ACTOR, service, null, {
      urls: { urls: [{ url: REEL, state: 'unresolved' }] },
    } as never)
    expect(result).toMatchObject({ success: true, data: { stills: 3, moments: [2, 6, 10] } })
    expect(JSON.stringify(result)).not.toContain('chat-stills/')
  })
})
