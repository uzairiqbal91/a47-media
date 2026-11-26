/**
 * ENG-2338 — `beginPublishing` refuses a piece whose approval was withdrawn between the publish
 * guard and the start of publishing, instead of returning quietly and letting the post go out.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../audit-store', () => ({ appendAuditAndTransition: vi.fn(async () => ({})) }))
vi.mock('@/lib/social/platform-delete', () => ({ deletePlatformPost: vi.fn() }))

import { appendAuditAndTransition } from '../audit-store'
import { beginPublishing } from '../publish-state'
import { PublishBlockedError, publishBlockedToHttp } from '../publish-guard'

function clientWith(piece: Record<string, unknown> | null) {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: piece, error: null }),
  }
  return { from: vi.fn(() => query) }
}

const PIECE = {
  id: 'piece-1',
  client_workspace_id: 'ws-1',
  content_output_id: 'co-1',
  created_by: 'writer',
  last_editor_id: 'writer',
  language: 'en',
  version: 7,
  current_approval_id: 'appr-1',
}

describe('beginPublishing', () => {
  beforeEach(() => vi.mocked(appendAuditAndTransition).mockClear())

  it('content that is not a regulated piece: null, nothing written', async () => {
    expect(await beginPublishing(clientWith(null) as never, 'co-1', 'actor')).toBeNull()
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
  })

  it.each(['approved', 'partially_published', 'publish_failed', 'published'])('%s moves to publishing, audited', async (status) => {
    const result = await beginPublishing(clientWith({ ...PIECE, status }) as never, 'co-1', 'actor')
    expect(result).toMatchObject({ status: 'publishing', version: 8 })
    expect(appendAuditAndTransition).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      compliancePieceId: 'piece-1',
      expectedVersion: 7,
      newStatus: 'publishing',
      action: 'publish_start',
      detail: { from: status },
    }))
  })

  it('already publishing: returned as is, nothing written', async () => {
    const result = await beginPublishing(clientWith({ ...PIECE, status: 'publishing' }) as never, 'co-1', 'actor')
    expect(result).toMatchObject({ status: 'publishing', version: 7 })
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
  })

  it.each(['draft', 'in_approval_queue', 'rejected', 'retracted'])(
    'an approval withdrawn after the guard passed (%s): refused with not_approved, nothing written',
    async (status) => {
      const run = beginPublishing(clientWith({ ...PIECE, status }) as never, 'co-1', 'actor')
      await expect(run).rejects.toBeInstanceOf(PublishBlockedError)
      await expect(run).rejects.toMatchObject({ code: 'not_approved' })
      expect(appendAuditAndTransition).not.toHaveBeenCalled()
    },
  )

  it('the refusal reaches the caller as the same 409 a missing approval gives', async () => {
    const error = await beginPublishing(clientWith({ ...PIECE, status: 'draft' }) as never, 'co-1', 'actor').catch((e) => e)
    expect(publishBlockedToHttp(error)).toMatchObject({ status: 409, body: { code: 'not_approved' } })
    expect(String(error.message)).toMatch(/withdrawn before publishing started/)
  })

  it('the approval the guard checked was replaced (withdrawn and approved again): refused, nothing written', async () => {
    const run = beginPublishing(clientWith({ ...PIECE, status: 'approved' }) as never, 'co-1', 'actor', { current_approval_id: 'appr-0' })
    await expect(run).rejects.toMatchObject({ code: 'not_approved' })
    expect(appendAuditAndTransition).not.toHaveBeenCalled()
  })

  it('the same approval the guard checked: moves to publishing', async () => {
    const result = await beginPublishing(clientWith({ ...PIECE, status: 'approved' }) as never, 'co-1', 'actor', { current_approval_id: 'appr-1' })
    expect(result).toMatchObject({ status: 'publishing' })
  })

  it('withdrawn between the read and the transition (stale version): the same not_approved refusal', async () => {
    vi.mocked(appendAuditAndTransition).mockRejectedValueOnce(
      new Error('append_compliance_audit_and_transition failed: stale compliance piece (expected version 7, got 8)'),
    )
    const error = await beginPublishing(clientWith({ ...PIECE, status: 'approved' }) as never, 'co-1', 'actor').catch((e) => e)
    expect(error).toBeInstanceOf(PublishBlockedError)
    expect(publishBlockedToHttp(error)).toMatchObject({ status: 409, body: { code: 'not_approved' } })
  })

  it('any other failure of the transition is not dressed up as a refusal', async () => {
    vi.mocked(appendAuditAndTransition).mockRejectedValueOnce(new Error('append_compliance_audit_and_transition failed: connection reset'))
    const error = await beginPublishing(clientWith({ ...PIECE, status: 'approved' }) as never, 'co-1', 'actor').catch((e) => e)
    expect(error).not.toBeInstanceOf(PublishBlockedError)
  })
})
