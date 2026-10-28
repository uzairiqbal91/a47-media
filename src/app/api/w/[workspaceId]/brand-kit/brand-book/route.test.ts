/**
 * ENG-1551 — the brand book routes: staff only, one reading at a time, read after a 202, and a
 * decision's refusal shown in plain words.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const access = vi.fn()
const start = vi.fn()
const run = vi.fn()
const read = vi.fn()
const decide = vi.fn()
const afterJobs: Array<() => unknown> = []
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (job: () => unknown) => { afterJobs.push(job) } }))
vi.mock('@/lib/brand/brand-book-access', () => ({ brandBookAccess: (...args: unknown[]) => access(...args) }))
vi.mock('@/lib/brand/brand-book', async (orig) => ({
  ...(await orig<typeof import('@/lib/brand/brand-book')>()),
  startBrandBookReading: (...args: unknown[]) => start(...args),
  runBrandBookReading: (...args: unknown[]) => run(...args),
  readLatestBrandBook: (...args: unknown[]) => read(...args),
  decideBrandBookValue: (...args: unknown[]) => decide(...args),
}))

import { BrandBookError } from '@/lib/brand/brand-book'
import { GET, POST } from './route'
import { PATCH } from './[readingId]/values/[valueId]/route'

const params = { params: Promise.resolve({ workspaceId: 'ws-1' }) }
const post = (body: unknown) => POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never, params)
const patch = (body: unknown) => PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify(body) }) as never, { params: Promise.resolve({ workspaceId: 'ws-1', readingId: 'r-1', valueId: 'colour-0' }) })

describe('brand book routes', () => {
  beforeEach(() => {
    for (const fn of [access, start, run, read, decide]) fn.mockReset()
    access.mockResolvedValue({ ok: true, client: {}, userId: 'staff-1', brandKitId: 'kit-1' })
    afterJobs.length = 0
  })

  it('refuses whoever the access check refuses', async () => {
    access.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) })
    expect((await post({ knowledgeItemId: 'item-1' })).status).toBe(403)
    expect((await GET(new Request('http://x') as never, params)).status).toBe(403)
    expect((await patch({ action: 'accept' })).status).toBe(403)
    expect(start).not.toHaveBeenCalled()
  })

  it('starts a reading of a shelf PDF and reads it after the 202', async () => {
    start.mockResolvedValue({ readingId: 'r-1' })
    const res = await post({ knowledgeItemId: 'item-1' })
    expect(res.status).toBe(202)
    expect(await res.json()).toEqual({ readingId: 'r-1', status: 'running' })
    expect(start).toHaveBeenCalledWith({}, { workspaceId: 'ws-1', brandKitId: 'kit-1', knowledgeItemId: 'item-1', actorUserId: 'staff-1' })
    await afterJobs[0]!()
    expect(run).toHaveBeenCalledWith({}, { workspaceId: 'ws-1', brandKitId: 'kit-1', knowledgeItemId: 'item-1', readingId: 'r-1' })
  })

  it('answers 409 while a reading runs, and 400 with no shelf item or not a PDF', async () => {
    start.mockResolvedValueOnce(null)
    expect((await post({ knowledgeItemId: 'item-1' })).status).toBe(409)
    expect((await post({})).status).toBe(400)
    start.mockRejectedValueOnce(new BrandBookError('Choose a PDF from this brand\'s knowledge shelf.', 400))
    const res = await post({ knowledgeItemId: 'doc-1' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('PDF')
    expect(afterJobs).toHaveLength(0)
  })

  it('passes a decision through and shows its refusal', async () => {
    decide.mockResolvedValueOnce({ id: 'colour-0', decision: { state: 'accepted' } })
    expect(await (await patch({ action: 'accept', colourRole: 'primary' })).json()).toMatchObject({ decision: { state: 'accepted' } })
    expect(decide.mock.calls[0]![1]).toMatchObject({ readingId: 'r-1', valueId: 'colour-0', decision: { action: 'accept', colourRole: 'primary' }, actorUserId: 'staff-1' })
    decide.mockRejectedValueOnce(new BrandBookError('Tone goes through the House Lens review', 400))
    const refused = await patch({ action: 'accept' })
    expect([refused.status, (await refused.json()).error]).toEqual([400, 'Tone goes through the House Lens review'])
    expect((await patch({ action: 'approve' })).status).toBe(400)
  })
})
