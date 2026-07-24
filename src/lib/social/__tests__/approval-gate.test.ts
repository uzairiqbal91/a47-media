import { describe, expect, it, vi } from 'vitest'
import { blockedByApprovalGate } from '../verify-ownership'

/**
 * The editorial approval gate for live social / WordPress publishing.
 *
 * Round 1 of this review shipped this gate keyed on the client-supplied
 * `workspaceId` request field, which made it bypassable by omitting one key. It
 * had no tests, so nothing caught it. These lock the contract down:
 *
 *   - it keys on the SERVER-owned `client_workspace_id` of the output,
 *   - self-serve (NULL workspace) content is never blocked,
 *   - a regulated workspace is deferred to the compliance chokepoint, and that
 *     deferral is reported back so the caller can fail closed if the compliance
 *     guard disagrees.
 *
 * The route WIRING (that each publishing route actually calls this) is asserted
 * structurally in __tests__/lib/content/publish-surface-coverage.test.ts — a unit
 * test here cannot catch a route that never calls the helper.
 */

const neverRegulated = () => vi.fn(async () => false)
const alwaysRegulated = () => vi.fn(async () => true)

describe('blockedByApprovalGate', () => {
  it('blocks a draft client piece', async () => {
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-1', review_status: 'draft' },
      neverRegulated(),
    )
    expect(result.blocked).toMatch(/must be approved/)
    expect(result.exemptedAsRegulated).toBe(false)
  })

  it('blocks a pending_review client piece', async () => {
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-1', review_status: 'pending_review' },
      neverRegulated(),
    )
    expect(result.blocked).toMatch(/must be approved/)
  })

  it('blocks an explicitly REJECTED client piece', async () => {
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-1', review_status: 'rejected' },
      neverRegulated(),
    )
    expect(result.blocked).toMatch(/must be approved/)
  })

  it('blocks when review_status is missing entirely (fail closed)', async () => {
    const result = await blockedByApprovalGate({ client_workspace_id: 'ws-1' }, neverRegulated())
    expect(result.blocked).toMatch(/must be approved/)
  })

  it('allows an approved client piece', async () => {
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-1', review_status: 'approved' },
      neverRegulated(),
    )
    expect(result.blocked).toBeNull()
    expect(result.exemptedAsRegulated).toBe(false)
  })

  it('allows an already-published client piece (re-post to another platform)', async () => {
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-1', review_status: 'published' },
      neverRegulated(),
    )
    expect(result.blocked).toBeNull()
  })

  it('never blocks self-serve content, which has no review workflow', async () => {
    // Regression guard: an unconditional gate would brick the entire self-serve
    // library -- every workspace-less content_output in prod is review_status 'draft'.
    const probe = neverRegulated()
    const result = await blockedByApprovalGate(
      { client_workspace_id: null, review_status: 'draft' },
      probe,
    )
    expect(result.blocked).toBeNull()
    // Short-circuits before the workspace lookup: self-serve pays nothing.
    expect(probe).not.toHaveBeenCalled()
  })

  it('defers a regulated workspace and REPORTS the exemption so the caller can verify it', async () => {
    // A regulated workspace's approval is recorded through the compliance gate,
    // which never writes review_status -- blocking here would make regulated
    // publishing unreachable before assertPublishAllowed can authorize it.
    // exemptedAsRegulated is what lets the caller fail closed when the compliance
    // guard resolves a DIFFERENT workspace and disagrees.
    const probe = alwaysRegulated()
    const result = await blockedByApprovalGate(
      { client_workspace_id: 'ws-regulated', review_status: 'pending_review' },
      probe,
    )
    expect(result.blocked).toBeNull()
    expect(result.exemptedAsRegulated).toBe(true)
    expect(probe).toHaveBeenCalledWith('ws-regulated')
  })

  it('does not consult the regulated lookup when the piece is already approved', async () => {
    const probe = neverRegulated()
    await blockedByApprovalGate({ client_workspace_id: 'ws-1', review_status: 'approved' }, probe)
    expect(probe).not.toHaveBeenCalled()
  })
})
