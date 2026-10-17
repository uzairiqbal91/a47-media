import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  isStaff: false,
  promoteToPublishedShowcase: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    rpc: async () => ({ data: mocks.isStaff }),
  })),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/dashboard/showcase-manual-promote', () => ({
  promoteToPublishedShowcase: mocks.promoteToPublishedShowcase,
}))

import { promoteToShowcaseAction } from '../actions'

function libraryForm() {
  const formData = new FormData()
  formData.set('generationId', 'gen-1')
  formData.set('modelKey', 'topaz-proteus')
  return formData
}

describe('promoteToShowcaseAction (ENG-1350)', () => {
  beforeEach(() => {
    mocks.promoteToPublishedShowcase.mockReset()
    mocks.user = { id: 'staff-1', email: 'ken@a47.ae' }
    mocks.isStaff = true
  })

  it('returns a readable reason when the logo worker fails, instead of throwing', async () => {
    mocks.promoteToPublishedShowcase.mockRejectedValue(new Error('ffmpeg is not available for the showcase logo'))

    await expect(promoteToShowcaseAction(libraryForm())).resolves.toEqual({
      ok: false,
      error: 'Could not put this video into the showcase: ffmpeg is not available for the showcase logo',
    })
  })

  it('still requires a showcase reviewer and never dispatches for anyone else', async () => {
    mocks.user = { id: 'user-2', email: 'someone@gmail.com' }
    mocks.isStaff = false

    await expect(promoteToShowcaseAction(libraryForm())).resolves.toEqual({
      ok: false,
      error: 'Only showcase reviewers can put videos into the showcase.',
    })
    expect(mocks.promoteToPublishedShowcase).not.toHaveBeenCalled()
  })

  it('passes the signed-in reviewer to the promote and reports success', async () => {
    mocks.promoteToPublishedShowcase.mockResolvedValue({ success: true, id: 'showcase-1', title: 'Morning Coffee', modelKey: 'topaz-proteus' })

    await expect(promoteToShowcaseAction(libraryForm())).resolves.toEqual({ ok: true, id: 'showcase-1', title: 'Morning Coffee' })
    expect(mocks.promoteToPublishedShowcase).toHaveBeenCalledWith(expect.objectContaining({
      actorId: 'staff-1',
      actorEmail: 'ken@a47.ae',
      actorIsStaff: true,
      generationId: 'gen-1',
    }))
  })
})
