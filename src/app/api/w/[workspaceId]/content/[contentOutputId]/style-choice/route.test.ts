/**
 * ENG-1547 — POST queues a switch and starts the painter. The old 409-while-flag-off gate stays
 * only as a belt if STYLE_SWITCH_RENDERS is ever flipped back.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const switchPieceStyle = vi.fn()
const keepPieceLook = vi.fn()
const renderQueuedStyleSwitch = vi.fn()
const after = vi.fn((work: () => unknown) => { void work() })

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return { ...actual, after: (work: () => unknown) => after(work) }
})
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-1' } } }) } }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => ({ kind: 'service' }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true, client: {} }),
  isStaffActor: async () => true,
  workspaceActorErrorResponse: () => new Response(null, { status: 404 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/content/render-style-switch', () => ({
  renderQueuedStyleSwitch: (...args: unknown[]) => renderQueuedStyleSwitch(...args),
}))
vi.mock('@/lib/brand/style-choice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/style-choice')>()),
  switchPieceStyle: (...args: unknown[]) => switchPieceStyle(...args),
  keepPieceLook: (...args: unknown[]) => keepPieceLook(...args),
}))

import { POST, maxDuration } from './route'
import { STYLE_SWITCH_RENDERS } from '@/lib/brand/style-choice'

const params = Promise.resolve({
  workspaceId: '55555555-5555-4555-8555-555555555555',
  contentOutputId: '77777777-7777-4777-8777-777777777777',
})

describe('POST style-choice', () => {
  beforeEach(() => {
    switchPieceStyle.mockReset()
    renderQueuedStyleSwitch.mockReset()
    after.mockClear()
    renderQueuedStyleSwitch.mockResolvedValue({ ok: true, selected: true })
  })

  it('ENG-1893 { keep: true } saves the copied look and paints nothing', async () => {
    keepPieceLook.mockReset()
    keepPieceLook.mockResolvedValue({ choice: { setId: 'set-copied', canKeep: false }, sets: [], switchesUsed: 0, switchCap: 3 })
    const res = await POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ keep: true }) }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ choice: { setId: 'set-copied', canKeep: false } })
    expect(keepPieceLook).toHaveBeenCalledWith({}, '55555555-5555-4555-8555-555555555555', '77777777-7777-4777-8777-777777777777')
    expect(switchPieceStyle).not.toHaveBeenCalled()
    expect(after).not.toHaveBeenCalled()
  })

  it('queues the switch and starts the painter when the renderer is on', async () => {
    expect(STYLE_SWITCH_RENDERS).toBe(true)
    switchPieceStyle.mockResolvedValue({
      choice: { setId: 'set-1', name: 'Sports desk', source: 'switch' },
      previousVariantId: 'old',
      variantId: 'new',
      keptPrevious: true,
    })
    const res = await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ setId: 'set-1' }) }),
      { params },
    )
    expect(res.status).toBe(200)
    expect(switchPieceStyle).toHaveBeenCalledWith(
      { kind: 'service' },
      expect.objectContaining({ setId: 'set-1' }),
    )
    expect(after).toHaveBeenCalledOnce()
    expect(renderQueuedStyleSwitch).toHaveBeenCalledWith(expect.objectContaining({
      variantId: 'new',
      contentOutputId: '77777777-7777-4777-8777-777777777777',
      // The log credits the staff member who switched, not "The agent".
      actorUserId: 'staff-1',
    }))
  })

  it('gives the paint in after() the route\'s full time, and tells it when that ends', async () => {
    // A 6–7 slide painted deck takes ~290 s; the 300 s default killed it mid-paint.
    expect(maxDuration).toBe(600)
    switchPieceStyle.mockResolvedValue({ choice: {}, previousVariantId: 'old', variantId: 'new', keptPrevious: true })
    const before = Date.now()
    await POST(
      new Request('http://x', { method: 'POST', body: JSON.stringify({ setId: 'set-1' }) }),
      { params },
    )
    const { deadlineAt } = renderQueuedStyleSwitch.mock.calls[0][0] as { deadlineAt: number }
    expect(deadlineAt).toBeGreaterThanOrEqual(before + 600_000)
    expect(deadlineAt).toBeLessThanOrEqual(Date.now() + 600_000)
  })
})
