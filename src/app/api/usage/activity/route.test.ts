import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { user, loadUsageActivity, loadWeekBreakdown, hasAgentActivity } = vi.hoisted(() => ({
  user: { value: { id: 'user-1' } as { id: string } | null },
  loadUsageActivity: vi.fn(),
  loadWeekBreakdown: vi.fn(),
  hasAgentActivity: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: user.value } }) } }),
  createServiceClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { weekly_limit_cents: 375 } }) }) }) }),
  }),
}))
vi.mock('@/lib/usage/load-usage-activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/usage/load-usage-activity')>()),
  loadUsageActivity,
  loadWeekBreakdown,
  hasAgentActivity,
}))

import { GET } from './route'

const job = {
  id: 'mr:1', at: '2026-10-24T08:29:00.000Z', kind: 'job', category: 'video', title: 'Seedance 2.5 video', detail: '5s @ 480p',
  weeklyCents: 68, extraCents: 0, unsplitCents: 0, returnedInFull: false, resultHref: null, ledgerId: 'l1', hasRequestDetails: false,
}

beforeEach(() => {
  user.value = { id: 'user-1' }
  loadUsageActivity.mockReset().mockResolvedValue({ items: [job], nextBefore: null })
  loadWeekBreakdown.mockReset().mockResolvedValue({ rows: [], extraSpentCents: 0 })
  hasAgentActivity.mockReset().mockResolvedValue(false)
})

describe('GET /api/usage/activity', () => {
  it('needs a signed-in person and reads only their own usage', async () => {
    user.value = null
    expect((await GET(new NextRequest('http://x/api/usage/activity'))).status).toBe(401)
    user.value = { id: 'user-1' }
    const res = await GET(new NextRequest('http://x/api/usage/activity?type=video'))
    expect(res.status).toBe(200)
    expect(loadUsageActivity).toHaveBeenCalledWith(expect.anything(), 'user-1', { before: null, limit: 20, category: 'video' })
    // A filtered page carries no week breakdown (the page ignores it).
    expect(await res.json()).toMatchObject({ items: [job], week: null })
    expect(loadWeekBreakdown).not.toHaveBeenCalled()
    expect(await (await GET(new NextRequest('http://x/api/usage/activity'))).json()).toMatchObject({ week: { rows: [] } })
  })

  it('refuses a bad cursor and ignores an unknown type', async () => {
    expect((await GET(new NextRequest('http://x/api/usage/activity?before=nope'))).status).toBe(400)
    expect((await GET(new NextRequest('http://x/api/usage/activity?before=2026-10-24T08:00:00.000Z'))).status).toBe(400)
    await GET(new NextRequest('http://x/api/usage/activity?type=everything'))
    expect(loadUsageActivity).toHaveBeenCalledWith(expect.anything(), 'user-1', expect.objectContaining({ category: null }))
  })

  it('says on the first unfiltered page only whether there is any Mission Control activity (ENG-1654)', async () => {
    hasAgentActivity.mockResolvedValue(true)
    expect(await (await GET(new NextRequest('http://x/api/usage/activity'))).json()).toMatchObject({ hasAgentActivity: true })
    expect(hasAgentActivity).toHaveBeenCalledWith(expect.anything(), 'user-1')
    hasAgentActivity.mockClear()
    expect(await (await GET(new NextRequest('http://x/api/usage/activity?type=video'))).json()).not.toHaveProperty('hasAgentActivity')
    expect(hasAgentActivity).not.toHaveBeenCalled()
  })

  it('still loads the page when the Mission Control check fails, without its filter', async () => {
    hasAgentActivity.mockRejectedValue(new Error('db down'))
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(new NextRequest('http://x/api/usage/activity'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ items: [job], hasAgentActivity: false })
    errors.mockRestore()
  })

  it('skips the week breakdown after the first page', async () => {
    const res = await GET(new NextRequest('http://x/api/usage/activity?before=2026-10-24T08:00:00.000Z~11111111-1111-4111-8111-111111111111'))
    expect(loadUsageActivity).toHaveBeenCalledWith(expect.anything(), 'user-1', expect.objectContaining({ before: { at: '2026-10-24T08:00:00.000Z', id: '11111111-1111-4111-8111-111111111111' } }))
    expect(loadWeekBreakdown).not.toHaveBeenCalled()
    expect((await res.json()).week).toBeNull()
  })

  it('downloads the activity as CSV with shares of the week, not weekly dollars', async () => {
    const res = await GET(new NextRequest('http://x/api/usage/activity?format=csv'))
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toContain('a47-usage.csv')
    const body = await res.text()
    expect(body).toContain('18% of week')
    expect(body).not.toContain('$0.68')
  })
})
