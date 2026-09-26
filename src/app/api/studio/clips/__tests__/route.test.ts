/**
 * ENG-831 — a clip upload: a one-time storage slot under the person's own `incoming/` folder, then a
 * finalize that keeps the converted clip as an asset, is safe to repeat, and never touches a file
 * it did not just receive.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  saveUploadedClip: vi.fn(),
  removeIncomingClip: vi.fn(),
  signPaths: vi.fn(),
  createSignedUploadUrl: vi.fn(),
}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/storage', () => ({ STUDIO_BUCKET: 'studio', saveUploadedClip: mocks.saveUploadedClip, removeIncomingClip: mocks.removeIncomingClip, signPaths: mocks.signPaths }))

import { ClipRefused } from '@/lib/studio/clips'

const USER = '11111111-2222-3333-4444-555555555555'
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
const INCOMING = `incoming/${USER}/${ID}.mov`

type Row = Record<string, unknown>

function service(existing: Row | null, opts: { lookupError?: boolean; raceWinner?: Row } = {}) {
  const inserted: Row[] = []
  let lookups = 0
  return {
    inserted,
    storage: { from: () => ({ createSignedUploadUrl: mocks.createSignedUploadUrl }) },
    from: () => ({
      select: () => {
        const chain = {
          eq: () => chain,
          in: () => chain,
          maybeSingle: async () => {
            lookups += 1
            if (opts.lookupError) return { data: null, error: { message: 'connection reset' } }
            return { data: lookups > 1 && opts.raceWinner ? opts.raceWinner : existing, error: null }
          },
        }
        return chain
      },
      insert: (row: Row) => {
        inserted.push(row)
        if (opts.raceWinner) return { select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate' } }) }) }
        return { select: () => ({ single: async () => ({ data: { id: 'asset-1', source: 'upload', provider_url: null, link_meta: null, ...row }, error: null }) }) }
      },
    }),
  }
}

function post(url: string, body: unknown) {
  return new NextRequest(`https://a47media.com${url}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.signPaths.mockResolvedValue(new Map([[`uploads/${USER}/${ID}.mp4`, 'https://signed/clip.mp4']]))
  mocks.createSignedUploadUrl.mockResolvedValue({ data: { token: 'tok', signedUrl: 'https://x' }, error: null })
})

describe('POST /api/studio/clips (upload slot)', () => {
  it('hands out a slot in the person’s own incoming folder, for a clip type it knows', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    const { POST } = await import('../route')
    const res = await POST(post('/api/studio/clips', { contentType: 'video/quicktime', bytes: 12_000_000 }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ bucket: 'studio', path: expect.stringMatching(new RegExp(`^incoming/${USER}/[0-9a-f-]{36}\\.mov$`)), token: 'tok' })
  })

  it.each([
    ['a picture', { contentType: 'image/png', bytes: 5_000 }, 400],
    ['a video over 50 MB', { contentType: 'video/mp4', bytes: 60 * 1048576 }, 413],
    ['a sound file over 25 MB', { contentType: 'audio/mpeg', bytes: 30 * 1048576 }, 413],
  ])('refuses %s before any upload starts', async (_label, body, status) => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    const { POST } = await import('../route')
    const res = await POST(post('/api/studio/clips', body))
    expect(res.status).toBe(status)
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })
})

describe('POST /api/studio/clips/finalize', () => {
  it('keeps the converted clip as an asset of its kind, with its measured length', async () => {
    const svc = service(null)
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: svc }, error: null })
    mocks.saveUploadedClip.mockResolvedValue({
      kind: 'video',
      storagePath: `uploads/${USER}/${ID}.mp4`,
      thumbnailPath: null,
      mimeType: 'video/mp4',
      width: 720,
      height: 1280,
      durationSeconds: 6.2,
      bytes: 2_000_000,
    })
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: INCOMING }))
    expect(res.status).toBe(201)
    expect(mocks.saveUploadedClip).toHaveBeenCalledWith(svc, { userId: USER, incomingPath: INCOMING, id: ID })
    expect(svc.inserted[0]).toMatchObject({ kind: 'video', source: 'upload', duration_seconds: 6.2, mime_type: 'video/mp4' })
    expect((await res.json()).asset).toMatchObject({ kind: 'video', durationSeconds: 6.2, url: 'https://signed/clip.mp4' })
    // Only once the asset exists is the upload removed.
    expect(mocks.removeIncomingClip).toHaveBeenCalledWith(svc, INCOMING)
  })

  it('answers two finalizes at once with the first one’s asset', async () => {
    const winner = { id: 'asset-0', kind: 'video', source: 'upload', storage_path: `uploads/${USER}/${ID}.mp4`, thumbnail_path: null, duration_seconds: 6, provider_url: null, link_meta: null }
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null, { raceWinner: winner }) }, error: null })
    mocks.saveUploadedClip.mockResolvedValue({ kind: 'video', storagePath: `uploads/${USER}/${ID}.mp4`, thumbnailPath: null, mimeType: 'video/mp4', width: 720, height: 1280, durationSeconds: 6, bytes: 1 })
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: INCOMING }))
    expect(res.status).toBe(200)
    expect((await res.json()).asset).toMatchObject({ id: 'asset-0' })
  })

  it('says a database hiccup is worth a retry, without touching the upload', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null, { lookupError: true }) }, error: null })
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: INCOMING }))
    expect(res.status).toBe(502)
    expect(mocks.saveUploadedClip).not.toHaveBeenCalled()
    expect(mocks.removeIncomingClip).not.toHaveBeenCalled()
  })

  it('answers a repeated finalize with the clip it already saved, without converting again', async () => {
    const saved = { id: 'asset-1', kind: 'audio', source: 'upload', storage_path: `uploads/${USER}/${ID}.wav`, thumbnail_path: null, duration_seconds: 12, provider_url: null, link_meta: null }
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(saved) }, error: null })
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: INCOMING }))
    expect(res.status).toBe(200)
    expect((await res.json()).asset).toMatchObject({ id: 'asset-1', kind: 'audio' })
    expect(mocks.saveUploadedClip).not.toHaveBeenCalled()
  })

  it('refuses a path that is not this person’s fresh upload, without touching it', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: `uploads/${USER}/${ID}.mp4` }))
    expect(res.status).toBe(400)
    expect(mocks.saveUploadedClip).not.toHaveBeenCalled()
  })

  it('passes a refusal on in the person’s words', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    mocks.saveUploadedClip.mockRejectedValue(new ClipRefused('That clip is 42 s long. Studio takes clips of up to 30 s, so trim it and add it again.'))
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: INCOMING }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/42 s long/)
  })
})
