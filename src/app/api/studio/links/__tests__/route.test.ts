/**
 * ENG-829 — POST /api/studio/links returns the link's picture as a reference asset, or the plain
 * reason it could not be read (422), never a guess.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  readLink: vi.fn(),
  saveLinkPicture: vi.fn(),
  signPaths: vi.fn(),
}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/link-reader', () => ({ readLink: mocks.readLink, saveLinkPicture: mocks.saveLinkPicture }))
vi.mock('@/lib/studio/storage', () => ({ signPaths: mocks.signPaths }))

const ROW = {
  id: '33333333-3333-3333-3333-333333333333',
  kind: 'image',
  source: 'link',
  storage_path: 'uploads/u1/dress.jpg',
  thumbnail_path: null,
  width: 1500,
  height: 1500,
  duration_seconds: null,
  bytes: 1000,
  mime_type: 'image/jpeg',
  provider_url: 'https://www.amazon.com/dp/B0TEST',
  link_meta: { url: 'https://www.amazon.com/dp/B0TEST', site: 'amazon.com', title: 'Linen Midi Dress', details: [] },
}

function post(body: unknown) {
  return new NextRequest('https://a47media.com/api/studio/links', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('POST /api/studio/links', () => {
  beforeEach(() => {
    mocks.requireStudioStaff.mockReset().mockResolvedValue({ actor: { user: { id: 'u1' }, service: {} }, error: null })
    mocks.readLink.mockReset()
    mocks.saveLinkPicture.mockReset()
    mocks.signPaths.mockReset().mockResolvedValue(new Map([['uploads/u1/dress.jpg', 'https://signed/dress']]))
  })

  it('returns the picture, labelled with where it came from', async () => {
    const facts = { url: ROW.provider_url, site: 'amazon.com', title: 'Linen Midi Dress', details: [] }
    mocks.readLink.mockResolvedValue({ ok: true, imageUrls: ['https://m.media-amazon.com/dress.jpg'], facts })
    mocks.saveLinkPicture.mockResolvedValue({ ok: true, row: ROW })
    const { POST } = await import('../route')
    const res = await POST(post({ url: ROW.provider_url }))
    expect(res.status).toBe(201)
    expect((await res.json()).asset).toMatchObject({ source: 'link', sourceUrl: ROW.provider_url, linkTitle: 'Linen Midi Dress', url: 'https://signed/dress' })
  })

  it('answers 422 with the plain reason when the link cannot be read', async () => {
    mocks.readLink.mockResolvedValue({ ok: false, reason: 'blocked', message: 'shop.example didn’t let Studio read that page. Upload a screenshot of the item instead.' })
    const { POST } = await import('../route')
    const res = await POST(post({ url: 'https://shop.example/bag' }))
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ reason: 'blocked', error: expect.stringContaining('screenshot') })
    expect(mocks.saveLinkPicture).not.toHaveBeenCalled()
  })

  it('ENG-843 — passes the cost sink: service client, no workspace (Studio has none), the staff member as actor', async () => {
    const service = { tag: 'service' }
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: 'u1' }, service }, error: null })
    mocks.readLink.mockResolvedValue({ ok: false, reason: 'blocked', message: 'no' })
    const { POST } = await import('../route')
    await POST(post({ url: 'https://www.amazon.com/dp/B0TEST' }))
    expect(mocks.readLink).toHaveBeenCalledWith('https://www.amazon.com/dp/B0TEST', { service, workspaceId: null, actorUserId: 'u1' })
  })
})
