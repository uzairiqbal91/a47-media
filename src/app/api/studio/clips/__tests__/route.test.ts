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
  saveIncomingReference: vi.fn(),
  removeIncomingClip: vi.fn(),
  signPaths: vi.fn(),
  createSignedUploadUrl: vi.fn(),
}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/storage', () => ({
  STUDIO_BUCKET: 'studio',
  saveUploadedClip: mocks.saveUploadedClip,
  saveIncomingReference: mocks.saveIncomingReference,
  removeIncomingClip: mocks.removeIncomingClip,
  signPaths: mocks.signPaths,
}))

import { ClipRefused } from '@/lib/studio/clips'
import { HEIC_TOO_BIG_MESSAGE } from '@/lib/media/heic-shared'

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

  it('hands a picture over 4 MB a slot too, under its own extension (ENG-838)', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    const { POST } = await import('../route')
    const res = await POST(post('/api/studio/clips', { contentType: 'image/jpeg', bytes: 9 * 1048576 }))
    expect(res.status).toBe(200)
    expect((await res.json()).path).toMatch(new RegExp(`^incoming/${USER}/[0-9a-f-]{36}\\.jpg$`))
    // An older browser's label for the same thing.
    const pjpeg = await POST(post('/api/studio/clips', { contentType: 'image/pjpeg', bytes: 9 * 1048576 }))
    expect((await pjpeg.json()).path).toMatch(/\.jpg$/)
  })

  it('refuses a picture over 25 MB, and a picture type Studio does not keep, in picture words', async () => {
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null) }, error: null })
    const { POST } = await import('../route')
    // Just over the limit reads as over it, never as the limit itself.
    const big = await POST(post('/api/studio/clips', { contentType: 'image/png', bytes: 25.3 * 1048576 }))
    expect(big.status).toBe(413)
    expect((await big.json()).error).toBe('That file is 26 MB. Pictures can be up to 25 MB.')
    const avif = await POST(post('/api/studio/clips', { contentType: 'image/avif', bytes: 9 * 1048576 }))
    expect(avif.status).toBe(400)
    expect((await avif.json()).error).toBe('Please upload a JPEG, PNG or WebP picture.')
    // ENG-1117: storage never takes HEIC; a HEIC photo up to 4 MB goes as a form and is kept as JPEG.
    const heic = await POST(post('/api/studio/clips', { contentType: 'image/heic', bytes: 9 * 1048576 }))
    expect(heic.status).toBe(413)
    expect((await heic.json()).error).toBe(HEIC_TOO_BIG_MESSAGE)
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it.each([
    ['a GIF', { contentType: 'image/gif', bytes: 9 * 1048576 }, 400],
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
  it('keeps a big picture as a picture, checked but not converted, and removes the upload (ENG-838)', async () => {
    const svc = service(null)
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: svc }, error: null })
    mocks.saveIncomingReference.mockResolvedValue({
      kind: 'image',
      storagePath: `uploads/${USER}/${ID}.jpg`,
      thumbnailPath: `uploads/${USER}/${ID}.thumb.webp`,
      mimeType: 'image/jpeg',
      width: 4096,
      height: 2731,
      durationSeconds: null,
      bytes: 1_900_000,
    })
    const incoming = `incoming/${USER}/${ID}.jpg`
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: incoming }))
    expect(res.status).toBe(201)
    expect(mocks.saveIncomingReference).toHaveBeenCalledWith(svc, { userId: USER, incomingPath: incoming, id: ID })
    expect(mocks.saveUploadedClip).not.toHaveBeenCalled()
    expect(svc.inserted[0]).toMatchObject({ kind: 'image', source: 'upload', duration_seconds: null, mime_type: 'image/jpeg', width: 4096 })
    expect(mocks.removeIncomingClip).toHaveBeenCalledWith(svc, incoming)
  })

  it.each([
    ['refused', new ClipRefused('That upload didn’t finish. Add the picture again.')],
    ['failed on the vanished file', new Error('Could not fetch the finished file: the file host answered 400')],
  ])('answers a retry %s because the first finalize already took the upload with the saved picture', async (_label, failure) => {
    const winner = { id: 'asset-0', kind: 'image', source: 'upload', storage_path: `uploads/${USER}/${ID}.jpg`, thumbnail_path: null, duration_seconds: null, provider_url: null, link_meta: null }
    mocks.requireStudioStaff.mockResolvedValue({ actor: { user: { id: USER }, service: service(null, { raceWinner: winner }) }, error: null })
    mocks.saveIncomingReference.mockRejectedValue(failure)
    const { POST } = await import('../finalize/route')
    const res = await POST(post('/api/studio/clips/finalize', { path: `incoming/${USER}/${ID}.jpg` }))
    expect(res.status).toBe(200)
    expect((await res.json()).asset).toMatchObject({ id: 'asset-0' })
  })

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
