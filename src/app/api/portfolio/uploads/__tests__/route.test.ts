/**
 * ENG-1783 — an upload slot for a showcase piece: staff only, videos and pictures only, within the
 * size limits, and always under the asking person's own `incoming/` folder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({ requireStudioStaff: vi.fn(), createSignedUploadUrl: vi.fn() }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))

import { POST } from '../route'

const USER = '44444444-4444-4444-8444-444444444444'

function post(body: unknown) {
  return new NextRequest('https://a47media.com/api/portfolio/uploads', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('POST /api/portfolio/uploads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.createSignedUploadUrl.mockResolvedValue({ data: { token: 'tok' }, error: null })
    mocks.requireStudioStaff.mockResolvedValue({
      actor: { user: { id: USER }, service: { storage: { from: () => ({ createSignedUploadUrl: mocks.createSignedUploadUrl }) } } },
      error: null,
    })
  })

  it('answers a non-staff caller with the staff check’s own refusal', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: null, error: NextResponse.json({ error: 'Studio is for the A47 team only.' }, { status: 403 }) })
    const res = await POST(post({ contentType: 'video/mp4', bytes: 5_000_000 }))
    expect(res.status).toBe(403)
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('refuses files that are not videos or pictures', async () => {
    const res = await POST(post({ contentType: 'application/zip', bytes: 5_000_000 }))
    expect(res.status).toBe(400)
  })

  it('refuses a video over 200 MB, saying its size', async () => {
    const res = await POST(post({ contentType: 'video/quicktime', bytes: 250 * 1048576 }))
    expect(res.status).toBe(413)
    expect((await res.json()).error).toBe('That file is 250 MB. Videos can be up to 200 MB.')
  })

  it('gives a slot in the person’s own incoming folder', async () => {
    const res = await POST(post({ contentType: 'video/quicktime', bytes: 150 * 1048576 }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.bucket).toBe('portfolio')
    expect(body.path).toMatch(new RegExp(`^incoming/${USER}/[0-9a-f-]{36}\\.mov$`))
    expect(body.token).toBe('tok')
  })
})
