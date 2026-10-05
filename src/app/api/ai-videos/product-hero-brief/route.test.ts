import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetRateLimitForTests } from '@/lib/api/rate-limit'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

const readLink = vi.fn()
const fetchExternalImageBytes = vi.fn()
const upload = vi.fn()
const createSignedUrls = vi.fn()
const service = {
  storage: { from: () => ({ upload, createSignedUrls }) },
}

vi.mock('@/lib/studio/link-reader', () => ({
  readLink: (...args: unknown[]) => readLink(...args),
}))

vi.mock('@/lib/agent/read-image-url', () => ({
  fetchExternalImageBytes: (...args: unknown[]) => fetchExternalImageBytes(...args),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-hero-brief' } } }) },
  }),
  createServiceClient: async () => service,
}))

import { POST } from './route'

const SHOP = 'https://shop.example/soap'
const BLOCKED = 'Allbirds didn’t let Studio read that page. Take the link out of your idea and upload a screenshot of the item instead.'
const UNFINISHED = 'Studio didn’t finish reading that Amazon page in time, so it stopped rather than guess. Take the link out of your idea and upload a screenshot of the item instead.'

function post(url: string) {
  return POST(new NextRequest('http://localhost/api/ai-videos/product-hero-brief', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  }))
}

function readablePage() {
  return {
    ok: true as const,
    imageUrls: ['https://cdn.example/soap.jpg'],
    facts: {
      url: SHOP,
      site: 'shop.example',
      title: 'Rush soap',
      details: ['Material: olive oil'],
    },
  }
}

describe('product hero brief route', () => {
  beforeEach(() => {
    __resetRateLimitForTests()
    readLink.mockReset()
    fetchExternalImageBytes.mockReset()
    upload.mockReset()
    createSignedUrls.mockReset()
    readLink.mockResolvedValue(readablePage())
    fetchExternalImageBytes.mockResolvedValue({
      buffer: Buffer.from('jpeg'),
      mime: 'image/jpeg',
      ext: 'jpg',
    })
    upload.mockResolvedValue({ error: null })
    createSignedUrls.mockImplementation(async (paths: string[]) => ({
      data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}`, error: null })),
      error: null,
    }))
  })

  it('refuses a social page before any read', async () => {
    for (const url of ['https://x.com/nasa/status/1', 'https://twitter.com/nasa/status/1', 'https://www.threads.net/@nasa/post/1']) {
      const response = await post(url)
      expect(response.status).toBe(422)
      await expect(response.json()).resolves.toEqual({ error: 'This page could not be opened.' })
    }
    expect(readLink).not.toHaveBeenCalled()
    expect(upload).not.toHaveBeenCalled()
  })

  it('blocks the ninth read in a minute', async () => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await post(SHOP)
      expect(response.status).not.toBe(429)
    }
    const blocked = await post(SHOP)
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBeTruthy()
    expect(readLink).toHaveBeenCalledTimes(8)
  })

  it('returns the shot plan and a stored product photo', async () => {
    const response = await post(SHOP)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.productName).toBe('Rush soap')
    expect(body.prompt).toContain('product hero')
    expect(body.productPhotoUrl).toMatch(/^https:\/\/signed\.test\/user-hero-brief\/uploads\/product-\d+\.jpg$/)
    expect(body.productPhotoError).toBeNull()
    expect(readLink).toHaveBeenCalledWith(SHOP, {
      service,
      workspaceId: null,
      actorUserId: 'user-hero-brief',
    })
    expect(fetchExternalImageBytes).toHaveBeenCalledWith('https://cdn.example/soap.jpg', { connectTimeIpCheck: true })
    expect(upload).toHaveBeenCalledWith(
      expect.stringMatching(/^user-hero-brief\/uploads\/product-\d+\.jpg$/),
      expect.any(Buffer),
      { contentType: 'image/jpeg', upsert: false },
    )
  })

  it('skips a GIF and stores the next JPEG', async () => {
    readLink.mockResolvedValue({
      ...readablePage(),
      imageUrls: ['https://cdn.example/soap.gif', 'https://cdn.example/soap.jpg'],
    })
    fetchExternalImageBytes
      .mockResolvedValueOnce({ buffer: Buffer.from('gif'), mime: 'image/gif', ext: 'gif' })
      .mockResolvedValueOnce({ buffer: Buffer.from('jpeg'), mime: 'image/jpeg', ext: 'jpg' })

    const response = await post(SHOP)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.productPhotoUrl).toMatch(/\.jpg$/)
    expect(upload).toHaveBeenCalledTimes(1)
    expect(fetchExternalImageBytes).toHaveBeenCalledTimes(2)
  })

  it('returns the shot plan when every photo fails to download', async () => {
    fetchExternalImageBytes.mockRejectedValue(new Error('blocked'))
    const response = await post(SHOP)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.productName).toBe('Rush soap')
    expect(body.productPhotoUrl).toBeNull()
    expect(body.productPhotoError).toBe('This page has no product photo we can save.')
    expect(upload).not.toHaveBeenCalled()
  })

  it('uses the starter plan when the page has a photo but almost no text', async () => {
    readLink.mockResolvedValue({
      ok: true,
      imageUrls: ['https://cdn.example/hat.jpg'],
      facts: { url: SHOP, site: 'shop.example', title: 'Hat', details: [] },
    })
    const response = await post(SHOP)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.productName).toBe('the product')
    expect(body.productPhotoUrl).toMatch(/\.jpg$/)
  })

  it('passes a blocked-shop message through and does not store a photo', async () => {
    readLink.mockResolvedValue({ ok: false, reason: 'blocked', message: BLOCKED })
    const response = await post('https://www.allbirds.com/products/runner')
    expect(response.status).toBe(422)
    await expect(response.json()).resolves.toEqual({ error: BLOCKED })
    expect(readLink).toHaveBeenCalledTimes(1)
    expect(fetchExternalImageBytes).not.toHaveBeenCalled()
  })

  it('returns an unfinished read once and does not invite a retry', async () => {
    readLink.mockResolvedValue({ ok: false, reason: 'unfinished', message: UNFINISHED })
    const response = await post('https://www.amazon.com/dp/B0TEST1234')
    expect(response.status).toBe(422)
    const body = await response.json()
    expect(body.error).toBe(UNFINISHED)
    expect(body.error).not.toMatch(/try again/i)
    expect(readLink).toHaveBeenCalledTimes(1)
  })
})
