import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  isStaff: false,
  promoteToPublishedShowcase: vi.fn(),
  listed: [] as Array<{ name: string; metadata: Record<string, unknown> }>,
  removed: [] as string[][],
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    rpc: async () => ({ data: mocks.isStaff }),
  })),
  createServiceClient: vi.fn(async () => ({
    storage: {
      from: () => ({
        list: async () => ({ data: mocks.listed, error: null }),
        remove: async (paths: string[]) => { mocks.removed.push(paths); return { data: [], error: null } },
      }),
    },
  })),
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

  describe('uploaded files (ENG-1316)', () => {
    const REVIEWER = '11111111-1111-4111-8111-111111111111'
    const FILE = '22222222-2222-4222-8222-222222222222'
    const path = `showcase/incoming/${REVIEWER}/${FILE}.mp4`

    function uploadForm(uploadedPath: string) {
      const formData = new FormData()
      formData.set('uploadedVideoPath', uploadedPath)
      formData.set('prompt', 'A pour of iced coffee')
      formData.set('useCase', 'product')
      return formData
    }

    beforeEach(() => {
      mocks.user = { id: REVIEWER, email: 'ken@a47.ae' }
      mocks.listed = []
      mocks.removed = []
    })

    it('publishes from storage with the label, for a 50 MB upload', async () => {
      mocks.listed = [{ name: `${FILE}.mp4`, metadata: { size: 50 * 1024 * 1024, mimetype: 'video/mp4' } }]
      mocks.promoteToPublishedShowcase.mockResolvedValue({ success: true, id: 'showcase-2', title: 'Iced Pour', modelKey: 'seedance-2-5' })

      await expect(promoteToShowcaseAction(uploadForm(path))).resolves.toEqual({ ok: true, id: 'showcase-2', title: 'Iced Pour' })
      expect(mocks.promoteToPublishedShowcase).toHaveBeenCalledWith(expect.objectContaining({
        videoUrl: expect.stringMatching(new RegExp(`/storage/v1/object/public/ai_videos/${path}$`)),
        useCase: 'product',
      }))
      expect(mocks.promoteToPublishedShowcase.mock.calls[0][0]).not.toHaveProperty('videoBuffer')
    })

    it('refuses and removes an upload over 50 MB', async () => {
      mocks.listed = [{ name: `${FILE}.mp4`, metadata: { size: 50 * 1024 * 1024 + 1, mimetype: 'video/mp4' } }]

      await expect(promoteToShowcaseAction(uploadForm(path))).resolves.toEqual({
        ok: false,
        error: 'That video is 51 MB. Videos can be up to 50 MB.',
      })
      expect(mocks.removed).toEqual([[path]])
      expect(mocks.promoteToPublishedShowcase).not.toHaveBeenCalled()
    })

    it("refuses someone else's upload path and an upload that never arrived", async () => {
      const other = `showcase/incoming/33333333-3333-4333-8333-333333333333/${FILE}.mp4`
      await expect(promoteToShowcaseAction(uploadForm(other))).resolves.toMatchObject({ ok: false })
      await expect(promoteToShowcaseAction(uploadForm(path))).resolves.toEqual({
        ok: false,
        error: 'The upload didn’t finish. Add the file again.',
      })
      expect(mocks.promoteToPublishedShowcase).not.toHaveBeenCalled()
    })
  })
})
