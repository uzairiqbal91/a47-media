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
const ASSETS = [
  { id: DRESS, kind: 'image', storage_path: 'uploads/dress.png' },
  { id: PERSON, kind: 'image', storage_path: 'uploads/person.png' },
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
      expect.objectContaining({ inputs: [{ role: 'reference', url: 'https://signed/person' }, { role: 'reference', url: 'https://signed/dress' }] }),
    )
  })

  it('refuses to enhance around a picture it cannot open, instead of silently leaving it out', async () => {
    mocks.requireStudioStaff.mockResolvedValue(actor([ASSETS[0]]))
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'kling-3.0', prompt: 'the person wearing the dress', inputs: [{ assetId: PERSON, role: 'reference' }] }))
    expect(res.status).toBe(400)
    expect(mocks.enhancePrompt).not.toHaveBeenCalled()
  })

  it('refuses pictures the chosen model would never receive, as Generate does', async () => {
    const { POST } = await import('../route')
    const res = await POST(post({ modelId: 'seedance-2.5', prompt: 'the person wearing the dress', inputs: [{ assetId: DRESS, role: 'reference' }] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/does not take reference pictures/)
    expect(mocks.enhancePrompt).not.toHaveBeenCalled()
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
