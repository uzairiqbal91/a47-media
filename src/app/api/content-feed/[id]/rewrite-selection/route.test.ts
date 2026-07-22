/**
 * U6 (ENG-33): the rewrite-selection route — a stateless, auth-gated transform. LLM spend is
 * gated by the same workspace-actor check as every side-effecting route, and it runs BEFORE the
 * model call. The route never writes content.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

let currentUser: { id: string } | null = { id: 'user-1' }
let actorOk = true
let contentRow: Record<string, unknown> | null = { id: 'co-1', client_workspace_id: 'ws-1' }
const llmCalls: Array<{ system: string; user: string; opts: unknown }> = []
let llmResult: string | Error = 'A punchier sentence.'

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
  createServiceClient: async () => ({
    from: () => {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.single = async () => ({ data: contentRow, error: contentRow ? null : { code: 'PGRST116' } })
      return b
    },
  }),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return {
    ...actual,
    resolveWorkspaceActor: async (workspaceId: string, userId: string) =>
      actorOk
        ? { ok: true, workspace: { id: workspaceId }, workspaceId, actorUserId: userId, via: 'owner' }
        : { ok: false, reason: 'not_authorized' },
  }
})

vi.mock('@/lib/ai', () => ({
  callOpenRouter: async (system: string, user: string, opts: unknown) => {
    llmCalls.push({ system, user, opts })
    if (llmResult instanceof Error) throw llmResult
    return llmResult
  },
}))

import { POST } from './route'

const ctx = { params: Promise.resolve({ id: 'co-1' }) }
const req = (payload: unknown) => ({ json: async () => payload }) as never
const validBody = { selectionText: 'A very long and wordy sentence.', instruction: 'make this punchier' }

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'user-1' }
  actorOk = true
  contentRow = { id: 'co-1', client_workspace_id: 'ws-1' }
  llmCalls.length = 0
  llmResult = 'A punchier sentence.'
})

describe('POST content-feed/[id]/rewrite-selection (U6)', () => {
  it('returns rewritten text for a valid selection + instruction', async () => {
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ rewritten: 'A punchier sentence.' })
    expect(llmCalls).toHaveLength(1)
    // The prompt carries the passage and instruction; the default model (Sonnet 4.5) applies.
    expect(llmCalls[0].user).toContain('A very long and wordy sentence.')
    expect(llmCalls[0].user).toContain('make this punchier')
  })

  it('401 when unauthenticated — and no model call', async () => {
    currentUser = null
    expect((await POST(req(validBody), ctx)).status).toBe(401)
    expect(llmCalls).toHaveLength(0)
  })

  it('400 on empty selection or instruction — before any data load or model call', async () => {
    expect((await POST(req({ selectionText: '  ', instruction: 'x' }), ctx)).status).toBe(400)
    expect((await POST(req({ selectionText: 'x', instruction: '' }), ctx)).status).toBe(400)
    expect(llmCalls).toHaveLength(0)
  })

  it('404 when the content row does not exist', async () => {
    contentRow = null
    expect((await POST(req(validBody), ctx)).status).toBe(404)
    expect(llmCalls).toHaveLength(0)
  })

  it('a caller failing resolveWorkspaceActor gets 403 and NO callOpenRouter call (spend is gated)', async () => {
    actorOk = false
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('Workspace not found or access denied')
    expect(llmCalls).toHaveLength(0)
  })

  it('an OpenRouter failure surfaces as a handled 502 (the popover shows Retry)', async () => {
    llmResult = new Error('OpenRouter API error 429: rate limited')
    const res = await POST(req(validBody), ctx)
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/try again/i)
  })

  it('an empty model response is a 502, not a silent empty rewrite', async () => {
    llmResult = '   '
    expect((await POST(req(validBody), ctx)).status).toBe(502)
  })

  it('400 on an oversized selection or instruction — before any model call', async () => {
    expect((await POST(req({ selectionText: 'x'.repeat(10_001), instruction: 'go' }), ctx)).status).toBe(400)
    expect((await POST(req({ selectionText: 'ok', instruction: 'x'.repeat(501) }), ctx)).status).toBe(400)
    expect(llmCalls).toHaveLength(0)
  })

  it('caps the model call under maxDuration=60 (explicit timeout + single attempt)', async () => {
    await POST(req(validBody), ctx)
    const opts = llmCalls[0].opts as { timeout?: number; maxRetries?: number }
    // Default is 180s x 3 retries, which Vercel would kill at maxDuration=60. Must be bounded.
    expect(opts.timeout).toBeLessThanOrEqual(50_000)
    expect(opts.maxRetries).toBe(1)
  })
})
