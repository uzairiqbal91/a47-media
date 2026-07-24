import { describe, expect, it, vi } from 'vitest'
import { blockedByApprovalGate } from '../verify-ownership'

/**
 * The editorial approval gate for live social publishing.
 *
 * Round 1 of this review shipped this gate keyed on the client-supplied
 * `workspaceId` request field, which made it bypassable by omitting one key. It
 * had no tests, so nothing caught it. These lock the contract down:
 *
 *   - it keys on the SERVER-owned `client_workspace_id` of the output,
 *   - self-serve (NULL workspace) content is never blocked,
 *   - regulated workspaces defer to the compliance chokepoint instead.
 */

const supabase = {} as never
const neverRegulated = vi.fn(async () => false)
const alwaysRegulated = vi.fn(async () => true)

describe('blockedByApprovalGate', () => {
  it('blocks a draft client piece', async () => {
    const reason = await blockedByApprovalGate(
      supabase,
      { client_workspace_id: 'ws-1', review_status: 'draft' },
      neverRegulated,
    )
    expect(reason).toMatch(/must be approved/)
  })

  it('blocks a pending_review client piece', async () => {
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: 'ws-1', review_status: 'pending_review' },
        neverRegulated,
      ),
    ).toMatch(/must be approved/)
  })

  it('blocks an explicitly REJECTED client piece', async () => {
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: 'ws-1', review_status: 'rejected' },
        neverRegulated,
      ),
    ).toMatch(/must be approved/)
  })

  it('blocks when review_status is missing entirely (fail closed)', async () => {
    expect(
      await blockedByApprovalGate(supabase, { client_workspace_id: 'ws-1' }, neverRegulated),
    ).toMatch(/must be approved/)
  })

  it('allows an approved client piece', async () => {
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: 'ws-1', review_status: 'approved' },
        neverRegulated,
      ),
    ).toBeNull()
  })

  it('allows an already-published client piece (re-post to another platform)', async () => {
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: 'ws-1', review_status: 'published' },
        neverRegulated,
      ),
    ).toBeNull()
  })

  it('never blocks self-serve content, which has no review workflow', async () => {
    // Regression guard: an unconditional gate would brick the entire self-serve
    // library -- every workspace-less content_output in prod is review_status 'draft'.
    const probe = vi.fn(async () => false)
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: null, review_status: 'draft' },
        probe,
      ),
    ).toBeNull()
    // Short-circuits before the workspace lookup: self-serve pays nothing.
    expect(probe).not.toHaveBeenCalled()
  })

  it('defers a regulated workspace to the compliance chokepoint instead of blocking', async () => {
    // A regulated workspace's approval is recorded through the compliance gate,
    // which never writes review_status -- blocking here would make regulated
    // publishing unreachable before assertPublishAllowed can authorize it.
    expect(
      await blockedByApprovalGate(
        supabase,
        { client_workspace_id: 'ws-regulated', review_status: 'pending_review' },
        alwaysRegulated,
      ),
    ).toBeNull()
    expect(alwaysRegulated).toHaveBeenCalledWith('ws-regulated')
  })

  it('does not consult the regulated lookup when the piece is already approved', async () => {
    const probe = vi.fn(async () => false)
    await blockedByApprovalGate(
      supabase,
      { client_workspace_id: 'ws-1', review_status: 'approved' },
      probe,
    )
    expect(probe).not.toHaveBeenCalled()
  })
})
