import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lens-draft-promotion', () => ({ promoteDraftAndRegen: vi.fn() }))

import { promoteDraftAndRegen } from '../lens-draft-promotion'
import { applyVoiceDraftWithoutReview } from '../voice-draft-apply'

const current = { lensId: 'lens-1', versionId: 'v-5', versionNumber: 5 }
const base = { workspaceId: 'ws-1', live: true, askedVersionId: 'v-5', current, actorUserId: 'staff-1' }

beforeEach(() => vi.mocked(promoteDraftAndRegen).mockReset())

describe('applyVoiceDraftWithoutReview (ENG-2131, shared by the Brand screen and chat)', () => {
  it('promotes the current draft and rebuilds the rules', async () => {
    vi.mocked(promoteDraftAndRegen).mockResolvedValue({ status: 'promoted', regenStarted: true })
    await expect(applyVoiceDraftWithoutReview({} as never, base)).resolves.toEqual({ status: 'promoted', regenStarted: true })
    expect(promoteDraftAndRegen).toHaveBeenCalledWith({}, { workspaceId: 'ws-1', lensId: 'lens-1', versionId: 'v-5', actorUserId: 'staff-1' })
  })

  it('never on a workspace still onboarding, and never a version other than the current one', async () => {
    await expect(applyVoiceDraftWithoutReview({} as never, { ...base, live: false })).resolves.toEqual({ status: 'not_live' })
    await expect(applyVoiceDraftWithoutReview({} as never, { ...base, askedVersionId: 'v-4' })).resolves.toEqual({ status: 'changed', currentVersion: 5 })
    await expect(applyVoiceDraftWithoutReview({} as never, { ...base, askedVersionId: null })).resolves.toEqual({ status: 'changed', currentVersion: 5 })
    expect(promoteDraftAndRegen).not.toHaveBeenCalled()
  })

  it('passes the RPC\'s refusal on', async () => {
    vi.mocked(promoteDraftAndRegen).mockResolvedValue({ status: 'no_am' })
    await expect(applyVoiceDraftWithoutReview({} as never, base)).resolves.toEqual({ status: 'refused', reason: 'no_am' })
  })
})
