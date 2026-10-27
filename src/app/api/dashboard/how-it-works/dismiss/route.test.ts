import { beforeEach, describe, expect, it, vi } from 'vitest'

const { getUser, from, updates } = vi.hoisted(() => ({
  getUser: vi.fn(), from: vi.fn(), updates: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, from }),
}))
import { POST } from './route'

let timestamp: string | null
let profileExists: boolean
let updateError: boolean
let readError: boolean
let concurrentDismissal: boolean
let scopes: Array<[string, unknown]>

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  timestamp = null
  profileExists = true
  updateError = false
  readError = false
  concurrentDismissal = false
  scopes = []
  getUser.mockResolvedValue({ data: { user: { id: 'account-a' } }, error: null })
  from.mockImplementation((table: string) => {
    expect(table).toBe('publishers')
    let changes: Record<string, unknown> | undefined
    let onlyUnseen = false
    const query = {
      select: vi.fn(() => query),
      update: vi.fn((value: Record<string, unknown>) => { changes = value; updates(value); return query }),
      eq: vi.fn((column: string, value: unknown) => { scopes.push([column, value]); return query }),
      is: vi.fn((column: string, value: unknown) => {
        expect(column).toBe('dashboard_how_it_works_dismissed_at')
        expect(value).toBeNull()
        onlyUnseen = true
        return query
      }),
      maybeSingle: vi.fn(async () => {
        if (changes) {
          if (updateError) return { data: null, error: { message: 'write failed' } }
          expect(onlyUnseen).toBe(true)
          if (concurrentDismissal) timestamp = '2026-10-25T00:00:00.000Z'
          if (!profileExists || timestamp) return { data: null, error: null }
          timestamp = changes.dashboard_how_it_works_dismissed_at as string
        } else if (readError) return { data: null, error: { message: 'read failed' } }
        return { data: profileExists ? { dashboard_how_it_works_dismissed_at: timestamp } : null, error: null }
      }),
    }
    return query
  })
})

describe('POST /api/dashboard/how-it-works/dismiss', () => {
  it('saves only the verified account dismissal with a server timestamp', async () => {
    const before = Date.now()
    const response = await POST()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    expect(scopes).toEqual([['id', 'account-a']])
    expect(updates).toHaveBeenCalledWith({ dashboard_how_it_works_dismissed_at: expect.any(String) })
    expect(Date.parse(timestamp!)).toBeGreaterThanOrEqual(before)
    expect(Date.parse(timestamp!)).toBeLessThanOrEqual(Date.now())
  })

  it.each([false, true])('refuses missing/invalid authentication (auth error: %s)', async (authError) => {
    getUser.mockResolvedValue({ data: { user: authError ? { id: 'account-a' } : null }, error: authError ? new Error('invalid session') : null })
    expect((await POST()).status).toBe(401)
    expect(from).not.toHaveBeenCalled()
  })

  it('ignores a forged target account and timestamp in the request', async () => {
    const request = new Request('https://example.com/api/dashboard/how-it-works/dismiss', {
      method: 'POST', body: JSON.stringify({ userId: 'account-b', dashboard_how_it_works_dismissed_at: 'forged' }),
    })
    const response = await Reflect.apply(POST, undefined, [request])
    expect(response.status).toBe(200)
    expect(scopes).toEqual([['id', 'account-a']])
    expect(timestamp).not.toBe('forged')
  })

  it.each([false, true])('preserves an existing dismissal including a concurrent save (%s)', async (concurrent) => {
    concurrentDismissal = concurrent
    if (!concurrent) timestamp = '2026-10-25T00:00:00.000Z'
    expect((await POST()).status).toBe(200)
    expect(timestamp).toBe('2026-10-25T00:00:00.000Z')
    expect(scopes.every(([column, value]) => column === 'id' && value === 'account-a')).toBe(true)
  })

  it('does not report a missing profile as saved', async () => {
    profileExists = false
    expect((await POST()).status).toBe(404)
  })

  it.each(['update', 'read', 'throw'])('does not report %s errors as saved', async (failure) => {
    updateError = failure === 'update'
    if (failure === 'read') { timestamp = '2026-10-25T00:00:00.000Z'; readError = true }
    if (failure === 'throw') from.mockImplementation(() => { throw new Error('offline') })
    expect((await POST()).status).toBe(500)
  })
})
