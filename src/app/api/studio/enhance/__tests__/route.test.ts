/**
 * ENG-829 — Enhance receives the attached pictures, not two yes/no flags, and hands the vision
 * model a signed URL for each, in the order the model endpoint will receive them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireStudioStaff: vi.fn(),
  enhancePrompt: vi.fn(),
  signPaths: vi.fn(),
}))
vi.mock('@/lib/studio/auth', () => ({ requireStudioStaff: mocks.requireStudioStaff }))
vi.mock('@/lib/studio/enhance', () => ({ enhancePrompt: mocks.enhancePrompt }))
vi.mock('@/lib/studio/storage', () => ({ signPaths: mocks.signPaths }))

const DRESS = '11111111-1111-1111-1111-111111111111'
const PERSON = '22222222-2222-2222-2222-222222222222'
const CLIP = '33333333-3333-3333-3333-333333333333'
const ASSETS: { id: string; kind: string; storage_path: string; thumbnail_path?: string | null; duration_seconds?: number | null }[] = [
  { id: DRESS, kind: 'image', storage_path: 'uploads/dress.png' },
  { id: PERSON, kind: 'image', storage_path: 'uploads/person.png' },
  { id: CLIP, kind: 'video', storage_path: 'uploads/clip.mp4', thumbnail_path: 'uploads/clip.thumb.webp', duration_seconds: 6 },
]

function actor(rows: typeof ASSETS | null = ASSETS, readError: { message: string } | null = null) {
  return {
    actor: { isAdmin: false, user: { id: 'u1' }, service: { from: () => ({ select: () => ({ in: async () => ({ data: rows, error: readError }) }) }) } },
    error: null,
  }
}

function post(body: unknown) {
  return new NextRequest('https://a47media.com/api/studio/enhance', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('POST /api/studio/enhance', () => {
  beforeEach(() => {
    mocks.requireStudioStaff.mockReset().mockResolvedValue(actor())
    mocks.enhancePrompt.mockReset().mockResolvedValue({ prompt: 'rewritten', note: 'noted' })
    mocks.signPaths.mockReset().mockResolvedValue(new Map([['uploads/dress.png', 'https://signed/dress'], ['uploads/person.png', 'https://signed/person']]))
  })

  it('passes each picture, signed, with its role, in the order it was attached', async () => {
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'kling-3.0', prompt: 'the person wearing the dress', options: {}, inputs: [{ assetId: PERSON, role: 'reference' }, { assetId: DRESS, role: 'reference' }] }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ prompt: 'rewritten', note: 'noted' })
    expect(mocks.enhancePrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        inputs: [
          { role: 'reference', kind: 'image', durationSeconds: null, url: 'https://signed/person' },
          { role: 'reference', kind: 'image', durationSeconds: null, url: 'https://signed/dress' },
        ],
      }),
    )
  })

  it('hands back Grok’s rewrite with each picture tag shown as the picture’s name', async () => {
    mocks.enhancePrompt.mockResolvedValue({ prompt: 'Keep the earbuds from <IMAGE_0> exactly the same, on the desk in <IMAGE_1>.', note: 'Earbuds = picture 1.' })
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'grok-imagine-2.0', prompt: 'earbuds on the desk', inputs: [{ assetId: DRESS, role: 'reference' }, { assetId: PERSON, role: 'reference' }] }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ prompt: 'Keep the earbuds from Picture 1 exactly the same, on the desk in Picture 2.', note: 'Earbuds = picture 1.' })
  })

  it('refuses to enhance around a picture it cannot open, instead of silently leaving it out', async () => {
    mocks.requireStudioStaff.mockResolvedValue(actor([ASSETS[0]]))
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'kling-3.0', prompt: 'the person wearing the dress', inputs: [{ assetId: PERSON, role: 'reference' }] }))
    expect(res.status).toBe(400)
    expect(mocks.enhancePrompt).not.toHaveBeenCalled()
  })

  it('refuses inputs the chosen model would never receive, as Generate does', async () => {
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'grok-imagine-2.0', prompt: 'she dances like the clip', inputs: [{ assetId: CLIP, role: 'reference' }] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('Grok Imagine 2.0 does not take video clips.')
    expect(mocks.enhancePrompt).not.toHaveBeenCalled()
  })

  it('shows Seedance a video clip by its frame, with its kind and length (ENG-831)', async () => {
    mocks.signPaths.mockResolvedValue(new Map([['uploads/dress.png', 'https://signed/dress'], ['uploads/clip.thumb.webp', 'https://signed/clip-frame']]))
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'seedance-2.5', prompt: 'she wears the dress and moves like the clip', inputs: [{ assetId: DRESS, role: 'reference' }, { assetId: CLIP, role: 'reference' }] }))
    expect(res.status).toBe(200)
    expect(mocks.enhancePrompt).toHaveBeenCalledWith(expect.objectContaining({
      inputs: [
        expect.objectContaining({ role: 'reference', kind: 'image', url: 'https://signed/dress' }),
        expect.objectContaining({ role: 'reference', kind: 'video', durationSeconds: 6, url: 'https://signed/clip-frame' }),
      ],
    }))
  })

  it('says "try again" for a database hiccup, not "remove your picture"', async () => {
    mocks.requireStudioStaff.mockResolvedValue(actor(null, { message: 'connection reset' }))
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'kling-3.0', prompt: 'the person wearing the dress', inputs: [{ assetId: DRESS, role: 'reference' }] }))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/Try again/)
  })

  it('signs pictures for minutes, not the week the gallery uses', async () => {
    const { POST } = await import('../route')
    await POST(post({ modelId: 'kling-3.0', prompt: 'the dress', inputs: [{ assetId: DRESS, role: 'reference' }] }))
    expect(mocks.signPaths).toHaveBeenCalledWith(expect.anything(), expect.arrayContaining(['uploads/dress.png']), 300)
  })

  it('rejects an input with an unknown role', async () => {
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'kling-3.0', prompt: 'a kite', inputs: [{ assetId: DRESS, role: 'background' }] }))
    expect(res.status).toBe(400)
  })
})
