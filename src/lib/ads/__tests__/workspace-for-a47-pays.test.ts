// @vitest-environment node
/** ENG-2470: the route's waiver for an automation reads the workspace's payer again, fail closed. */
import { describe, expect, it, vi } from 'vitest'

const resolve = vi.hoisted(() => vi.fn())
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveWorkspaceBilling: resolve,
}))

import { workspaceForA47Pays } from '@/lib/ads/a47-pays-remake'

describe('workspaceForA47Pays', () => {
  it('true only when the workspace is A47-paid for this account', async () => {
    resolve.mockResolvedValueOnce({ paidBy: 'a47' })
    expect(await workspaceForA47Pays({} as never, 'ws-1', 'owner-1')).toBe(true)
    expect(resolve).toHaveBeenLastCalledWith(expect.anything(), { workspaceId: 'ws-1', actorUserId: 'owner-1' })
    resolve.mockResolvedValueOnce({ paidBy: 'client' })
    expect(await workspaceForA47Pays({} as never, 'ws-1', 'owner-1')).toBe(false)
  })

  it('null when the payer cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    resolve.mockRejectedValueOnce(new Error('down'))
    expect(await workspaceForA47Pays({} as never, 'ws-1', 'owner-1')).toBeNull()
  })
})
