/**
 * ENG-1552 — "find my fonts" is staff only, one run at a time, and runs after a 202.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const isStaff = vi.fn()
const claim = vi.fn()
const run = vi.fn()
const read = vi.fn()
const afterJobs: Array<() => unknown> = []
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (job: () => unknown) => { afterJobs.push(job) } }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } }),
}))
const external = vi.fn()
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: (...args: unknown[]) => external(...args) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({
    ok: true,
    client: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { brand_kit_id: 'kit-1' } }) }) }) }) },
  }),
  workspaceActorErrorResponse: () => new Response(null, { status: 403 }),
  isStaffActor: (...args: unknown[]) => isStaff(...args),
}))
vi.mock('@/lib/brand/font-suggestions', () => ({
  claimFontSuggestions: (...args: unknown[]) => claim(...args),
  runFontSuggestions: (...args: unknown[]) => run(...args),
  readFontSuggestions: (...args: unknown[]) => read(...args),
}))

import { GET, POST } from './route'

const params = { params: Promise.resolve({ workspaceId: 'ws-1' }) }

describe('font suggestions route', () => {
  beforeEach(() => {
    for (const fn of [isStaff, claim, run, read, external]) fn.mockReset()
    external.mockResolvedValue(null)
    afterJobs.length = 0
  })

  it('refuses an external user before anything else', async () => {
    external.mockResolvedValue(new Response(null, { status: 403 }))
    expect((await POST(new Request('http://x', { method: 'POST' }) as never, params)).status).toBe(403)
    expect(isStaff).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
  })

  it('refuses anyone who is not staff', async () => {
    isStaff.mockResolvedValue(false)
    expect((await POST(new Request('http://x', { method: 'POST' }) as never, params)).status).toBe(403)
    expect((await GET(new Request('http://x') as never, params)).status).toBe(403)
    expect(claim).not.toHaveBeenCalled()
  })

  it('starts a run in the background and answers 202', async () => {
    isStaff.mockResolvedValue(true)
    claim.mockResolvedValue(true)
    const res = await POST(new Request('http://x', { method: 'POST' }) as never, params)
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ status: 'running' })
    expect(claim).toHaveBeenCalledWith(expect.anything(), { workspaceId: 'ws-1', brandKitId: 'kit-1', actorUserId: 'user-1' })
    expect(run).not.toHaveBeenCalled()
    await afterJobs[0]!()
    expect(run).toHaveBeenCalledWith(expect.anything(), { workspaceId: 'ws-1', brandKitId: 'kit-1' })
  })

  it('answers 409 while a run is going, and starts nothing', async () => {
    isStaff.mockResolvedValue(true)
    claim.mockResolvedValue(false)
    expect((await POST(new Request('http://x', { method: 'POST' }) as never, params)).status).toBe(409)
    expect(afterJobs).toHaveLength(0)
  })

  it('reads the last run', async () => {
    isStaff.mockResolvedValue(true)
    read.mockResolvedValue({ status: 'none', roles: { heading: null, body: null } })
    const res = await GET(new Request('http://x') as never, params)
    expect(await res.json()).toMatchObject({ status: 'none' })
  })
})
