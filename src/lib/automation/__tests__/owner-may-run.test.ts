import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanGenerate: vi.fn() }))

import { ownerMayRun } from '@/lib/automation/owner-may-run'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

const OWNER = 'owner-1'
const client = (answer: unknown) => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => answer }
  return { from: () => query } as never
}
const row = (created_by: string, billing_publisher_id: string | null = null) => ({ data: { created_by, billing_publisher_id }, error: null })

beforeEach(() => {
  vi.clearAllMocks()
  // Everyone here is allowlisted on some other workspace, which the general check calls review-only.
  vi.mocked(assertCanGenerate).mockResolvedValue(new Response(null, { status: 403 }) as never)
})

describe('ownerMayRun (ENG-2377)', () => {
  it.each([
    ['created the workspace', row(OWNER)],
    ['pays for the workspace', row('someone', OWNER)],
  ])('a customer who %s may run, whatever else they review', async (_name, answer) => {
    expect(await ownerMayRun(client(answer), OWNER, 'ws')).toBe('yes')
    expect(assertCanGenerate).not.toHaveBeenCalled()
  })

  it('a review-only person in somebody else\'s workspace may not', async () => {
    expect(await ownerMayRun(client(row('someone', 'payer')), OWNER, 'ws')).toBe('review_only')
  })

  it('anyone else the general check lets through may', async () => {
    vi.mocked(assertCanGenerate).mockResolvedValue(null)
    expect(await ownerMayRun(client(row('someone')), OWNER, 'ws')).toBe('yes')
  })

  it.each([
    ['the workspace read fails', { data: null, error: { message: 'down' } }, 200],
    ['the access read fails', row('someone'), 503],
  ])('is unreadable, never a yes, when %s', async (_name, answer, status) => {
    if (status === 503) vi.mocked(assertCanGenerate).mockResolvedValue(new Response(null, { status }) as never)
    expect(await ownerMayRun(client(answer), OWNER, 'ws')).toBe('unreadable')
  })

  it('is unreadable when a read throws', async () => {
    expect(await ownerMayRun({ from: () => { throw new Error('down') } } as never, OWNER, 'ws')).toBe('unreadable')
  })
})
