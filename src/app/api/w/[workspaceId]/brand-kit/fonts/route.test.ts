/**
 * ENG-1552 — a font picked from "find my fonts" is saved as the detector's pick, with the run's own
 * confidence; a font the run did not suggest is refused. A plain pick stays manual.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const suggested = vi.fn()
const upserts: Array<Record<string, unknown>> = []
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/brand/font-suggestions', () => ({ suggestedMatch: (...args: unknown[]) => suggested(...args) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({
    ok: true,
    client: {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const op of ['select', 'eq']) chain[op] = () => chain
        chain.single = async () => ({ data: { brand_kit_id: 'kit-1' } })
        chain.maybeSingle = async () => ({ data: { id: table } })
        chain.upsert = async (row: Record<string, unknown>) => { upserts.push(row); return { error: null } }
        return chain
      },
    },
  }),
  workspaceActorErrorResponse: () => new Response(null, { status: 403 }),
}))

import { PUT } from './route'

const params = { params: Promise.resolve({ workspaceId: 'ws-1' }) }
// The route's handlers are typed `Response | undefined` (its `'response' in auth` narrowing).
const put = async (body: unknown) => (await PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify(body) }) as never, params))!

describe('PUT fonts', () => {
  beforeEach(() => {
    suggested.mockReset()
    upserts.length = 0
  })

  it('saves a suggested pick as the detector, with the stored confidence, never the request', async () => {
    suggested.mockResolvedValue({ match: { kind: 'catalog', confidence: 0.89, closeness: 'closest' }, rank: 1, samples: ['asset-1'] })
    const res = await put({ role: 'heading', systemFontId: 'cat-anton', fromSuggestion: true, confidence: 1 })
    expect(res.status).toBe(200)
    expect(suggested).toHaveBeenCalledWith(expect.anything(), { workspaceId: 'ws-1', brandKitId: 'kit-1', role: 'heading', fontId: 'cat-anton' })
    expect(upserts[0]).toMatchObject({ role: 'heading', system_font_id: 'cat-anton', selection_source: 'detector', match_confidence: 0.89, detection_metadata: { rank: 1, closeness: 'closest', samples: ['asset-1'] } })
  })

  it('refuses a font the run did not suggest, or a catalog id for an uploaded suggestion', async () => {
    suggested.mockResolvedValueOnce(null)
    expect((await put({ role: 'body', systemFontId: 'cat-inter', fromSuggestion: true })).status).toBe(409)
    suggested.mockResolvedValueOnce({ match: { kind: 'upload', confidence: 0.5, closeness: 'loose' }, rank: 2, samples: [] })
    expect((await put({ role: 'body', systemFontId: 'up-1', fromSuggestion: true })).status).toBe(409)
    expect((await put({ role: 'accent', systemFontId: 'cat-inter', fromSuggestion: true })).status).toBe(400)
    expect(upserts).toHaveLength(0)
  })

  it('keeps a plain pick manual', async () => {
    expect((await put({ role: 'body', systemFontId: 'cat-inter' })).status).toBe(200)
    expect(suggested).not.toHaveBeenCalled()
    expect(upserts[0]).toMatchObject({ selection_source: 'manual', match_confidence: 1, detection_metadata: {} })
  })
})
