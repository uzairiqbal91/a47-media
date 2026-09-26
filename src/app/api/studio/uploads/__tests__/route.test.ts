// @vitest-environment node
/**
 * ENG-838 — the form upload of a picture of 4 MB or less: the picture's own faults are refused in the
 * person's words with their status; anything else is ours, logged, and a 500.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ requireStudioStaff: vi.fn(), saveUploadedReference: vi.fn(), signPaths: vi.fn() }))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/storage', () => ({ saveUploadedReference: mocks.saveUploadedReference, signPaths: mocks.signPaths }))

import { ClipRefused } from '@/lib/studio/clips'

function upload() {
  const form = new FormData()
  form.append('file', new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' }))
  return new NextRequest('https://a47media.com/api/studio/uploads', { method: 'POST', body: form })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service: {} }, error: null })
})

describe('POST /api/studio/uploads', () => {
  it.each([
    [new ClipRefused('That picture is over 25 MB. Please use a smaller file.', 413), 413],
    [new ClipRefused('Please upload a JPEG, PNG or WebP picture.'), 400],
  ])('refuses the picture’s own fault in its words: %s', async (refusal, status) => {
    mocks.saveUploadedReference.mockRejectedValue(refusal)
    const { POST } = await import('../route')
    const res = await POST(upload())
    expect(res.status).toBe(status)
    expect((await res.json()).error).toBe(refusal.message)
  })

  it('keeps its own failures its own', async () => {
    mocks.saveUploadedReference.mockRejectedValue(new Error('Could not store uploads/u1/x.jpg: timeout'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { POST } = await import('../route')
    const res = await POST(upload())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Could not save that picture.')
    expect(spy).toHaveBeenCalled()
  })
})
